import 'dotenv/config';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';

const REQUIRED_ENV = [
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_BUCKET',
  'SUPABASE_DB_URL',
] as const;

let failed = false;

function pass(label: string, detail?: string): void {
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label: string, fix: string): void {
  failed = true;
  console.log(`FAIL  ${label}\n      Fix: ${fix}`);
}

function warn(label: string, note: string): void {
  console.log(`INFO  ${label} — ${note}`);
}

function checkPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, '0.0.0.0');
  });
}

function findPidHoldingPort(port: number): string | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)`,
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
      return out || null;
    }
  } catch {
    return null;
  }
  return null;
}

function explainPgError(err: unknown, dbUrl: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('password authentication failed')) {
    return 'Database password is incorrect. Reset it in Supabase Dashboard -> Settings -> Database and update SUPABASE_DB_URL in .env.';
  }
  if (
    lower.includes('enetunreach') ||
    lower.includes('enotfound') ||
    (dbUrl.includes('.supabase.co') && !dbUrl.includes('pooler.supabase.com'))
  ) {
    return 'Looks like a direct connection string (which requires IPv6) or unreachable host. Use the Session Pooler URI (host *.pooler.supabase.com, port 5432) from Supabase Dashboard -> Connect -> Session pooler.';
  }
  if (lower.includes('invalid') && lower.includes('url')) {
    return 'SUPABASE_DB_URL could not be parsed. URL-encode special characters in the password (e.g. @ -> %40, # -> %23, ? -> %3F).';
  }
  if (lower.includes('timeout')) {
    return 'Connection timed out. Verify network access and that SUPABASE_DB_URL uses the Session Pooler URI (port 5432).';
  }
  return `Database connection error (${msg.replace(/postgres(ql)?:\/\/\S+/gi, '<redacted>')}). Check SUPABASE_DB_URL in .env (Session pooler, URL-encoded password).`;
}

async function main(): Promise<void> {
  console.log('CivicPulse Supabase Preflight\n');

  // 1) Check required environment variables (names only, never values)
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    fail(
      `Environment variables missing: ${missing.join(', ')}`,
      'Fill all 5 variables in .env (see .env.example) and re-run npm run preflight.'
    );
  } else {
    pass('All 5 required environment variables are set', REQUIRED_ENV.join(', '));
  }

  const url = process.env.SUPABASE_URL?.trim() ?? '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const bucketName = process.env.SUPABASE_BUCKET?.trim() ?? '';
  const dbUrl = process.env.SUPABASE_DB_URL?.trim() ?? '';

  // 2) SUPABASE_URL reachable + admin client listUsers(limit 1)
  if (url && serviceRoleKey) {
    try {
      const admin = createClient(url, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
      if (error) {
        fail(
          'Admin Auth API check (listUsers)',
          `Verify SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env (${error.message}).`
        );
      } else {
        pass('SUPABASE_URL reachable and admin client can list users');
      }

      // 4) Storage bucket check (auto-create if missing)
      if (bucketName) {
        const { data: buckets, error: listErr } = await admin.storage.listBuckets();
        if (listErr) {
          fail(
            `Storage bucket check (${bucketName})`,
            `Could not list storage buckets (${listErr.message}). Check service role permissions.`
          );
        } else {
          const exists = (buckets ?? []).some((b) => b.name === bucketName || b.id === bucketName);
          if (exists) {
            pass(`Storage bucket "${bucketName}" exists`);
          } else {
            const { error: createErr } = await admin.storage.createBucket(bucketName, {
              public: true,
              fileSizeLimit: 2 * 1024 * 1024,
              allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
            });
            if (createErr) {
              fail(
                `Storage bucket "${bucketName}" missing and auto-create failed`,
                `Create a public bucket named "${bucketName}" in Supabase Dashboard -> Storage (2 MB limit, image/jpeg, image/png, image/webp). Error: ${createErr.message}`
              );
            } else {
              pass(`Storage bucket "${bucketName}" created (public, 2 MB, JPEG/PNG/WebP)`);
            }
          }
        }
      }
    } catch (err) {
      fail(
        'SUPABASE_URL connectivity check',
        `Verify SUPABASE_URL is reachable and valid (${err instanceof Error ? err.message : 'network error'}).`
      );
    }
  } else {
    fail('Admin Auth API check', 'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.');
  }

  // 3) SUPABASE_DB_URL connects with pg
  if (dbUrl) {
    let pgClient: Client | null = null;
    try {
      new URL(dbUrl);
      pgClient = new Client({
        connectionString: dbUrl,
        ssl: { rejectUnauthorized: false },
        connectionTimeoutMillis: 10_000,
      });
      await pgClient.connect();
      await pgClient.query('select 1');
      pass('SUPABASE_DB_URL connected successfully with pg');
    } catch (err) {
      fail('SUPABASE_DB_URL connection', explainPgError(err, dbUrl));
    } finally {
      await pgClient?.end().catch(() => {});
    }
  } else {
    fail('SUPABASE_DB_URL connection', 'Set SUPABASE_DB_URL (Session pooler URI) in .env.');
  }

  // 5) Check ports 3000 and 8000
  for (const port of [3000, 8000]) {
    const isFree = await checkPortFree(port);
    if (isFree) {
      pass(`Port ${port} is free`);
    } else {
      const pid = findPidHoldingPort(port);
      const fix = pid
        ? `Stop the process holding port ${port}: taskkill /PID ${pid} /F`
        : `Port ${port} is in use. Run: Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object OwningProcess and then taskkill /PID <PID> /F`;
      fail(`Port ${port} is already in use${pid ? ` (PID ${pid})` : ''}`, fix);
    }
  }

  // 6) Email confirmation reminder
  warn(
    'Confirm email setting',
    'Cannot be read through the Supabase Admin API. In Supabase Dashboard -> Authentication -> Providers -> Email, check whether "Confirm email" is enabled (turn it OFF for frictionless local demo sign-up).'
  );

  if (failed) {
    console.log('\nPreflight finished with failures. Fix the items above and re-run.');
    process.exit(1);
  }
  console.log('\nAll preflight checks passed.');
}

main().catch((err) => {
  console.error('Preflight error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
