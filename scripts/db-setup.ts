import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';

async function main(): Promise<void> {
  const dbUrl = process.env.SUPABASE_DB_URL?.trim();
  if (!dbUrl) {
    console.error('FAIL  SUPABASE_DB_URL is not set in .env.');
    process.exit(1);
  }

  const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    console.error(`FAIL  Schema file not found at ${schemaPath}`);
    process.exit(1);
  }
  const sql = fs.readFileSync(schemaPath, 'utf8');

  const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15_000,
  });

  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');

    const { rows } = await client.query<{ tablename: string }>(
      `select tablename
         from pg_tables
        where schemaname = 'public'
          and tablename in ('profiles', 'issues', 'reports', 'timeline_events', 'affected_confirmations')
        order by tablename;`
    );

    console.log('PASS  supabase/schema.sql executed inside a transaction.');
    console.log('Tables present in public schema:');
    for (const r of rows) {
      console.log(`  - ${r.tablename}`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    const msg = err instanceof Error ? err.message : String(err);
    console.error('FAIL  db:setup failed:', msg.replace(/postgres(ql)?:\/\/\S+/gi, '<redacted>'));
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }
}

main();
