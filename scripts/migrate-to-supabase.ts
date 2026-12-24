import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import type { UserRole } from '../src/types.ts';

export const DEMO_PASSWORD = process.env.CIVICPULSE_DEMO_PASSWORD?.trim() || 'CivicPulseDemo!2026';

export const DEMO_ACCOUNTS: Array<{
  email: string;
  full_name: string;
  role: UserRole;
}> = [
  { email: 'citizen@demo.com', full_name: 'Demo Citizen', role: 'citizen' },
  { email: 'officer@demo.com', full_name: 'Demo Officer', role: 'officer' },
  { email: 'admin@demo.com', full_name: 'Demo Admin', role: 'admin' },
];

interface LocalStoreData {
  users?: Array<{ id: string; name: string; email: string; role: UserRole }>;
  issues?: Array<any>;
  reports?: Array<any>;
  timelines?: Record<string, Array<{ status: string; note: string; at: string; by: string }>>;
  affected_by_user?: Record<string, string[]>;
}

export interface MigrationSummaryRow {
  table: string;
  read: number;
  written: number;
}

export interface MigrationResult {
  summary: MigrationSummaryRow[];
  mustReRegister: Array<{ email: string; role: string }>;
  demoUsers: Record<string, string>;
}

function deterministicTimelineId(issueId: string, index: number, at: string, note: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${issueId}|${index}|${at}|${note}`)
    .digest('hex')
    .slice(0, 10);
  return `tl-${issueId}-${index}-${hash}`;
}

async function listAllAuthUsers(admin: any): Promise<Map<string, string>> {
  const byEmail = new Map<string, string>();
  let page = 1;
  const perPage = 200;
  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list Supabase Auth users: ${error.message}`);
    }
    const users = data?.users ?? [];
    for (const u of users) {
      if (u.email && u.id) {
        byEmail.set(u.email.toLowerCase(), u.id);
      }
    }
    if (users.length < perPage) break;
    page += 1;
  }
  return byEmail;
}

export async function runMigration(params: {
  dataFilePath: string;
  adminClient: any;
  demoPassword?: string;
}): Promise<MigrationResult> {
  if (!fs.existsSync(params.dataFilePath)) {
    throw new Error(`Data file not found: ${params.dataFilePath}`);
  }
  const raw = fs.readFileSync(params.dataFilePath, 'utf8');
  const data = JSON.parse(raw) as LocalStoreData;
  const admin = params.adminClient;
  const password = params.demoPassword ?? DEMO_PASSWORD;

  // 1) Ensure the 3 demo accounts exist and upsert their profiles
  const existingUsersByEmail = await listAllAuthUsers(admin);
  const demoUsersByEmail: Record<string, string> = {};
  const demoUsersByRole: Record<UserRole, string> = {} as Record<UserRole, string>;

  for (const acct of DEMO_ACCOUNTS) {
    const emailLower = acct.email.toLowerCase();
    let userId = existingUsersByEmail.get(emailLower);
    if (!userId) {
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: emailLower,
        password,
        email_confirm: true,
        user_metadata: { full_name: acct.full_name },
      });
      if (createErr || !created?.user?.id) {
        throw new Error(`Failed to create demo user ${acct.email}: ${createErr?.message ?? 'unknown error'}`);
      }
      userId = created.user.id;
    }

    const { error: profErr } = await admin
      .from('profiles')
      .upsert(
        {
          id: userId,
          full_name: acct.full_name,
          role: acct.role,
        },
        { onConflict: 'id' }
      );
    if (profErr) {
      throw new Error(`Failed to upsert profile for ${acct.email}: ${profErr.message}`);
    }
    const resolvedUserId = userId;
    if (!resolvedUserId) {
      throw new Error(`Could not resolve user id for demo account ${acct.email}`);
    }
    demoUsersByEmail[emailLower] = resolvedUserId;
    demoUsersByRole[acct.role] = resolvedUserId;
  }

  // Map local user ids -> new Supabase auth user ids (only for matching demo emails)
  const localIdToAuthId = new Map<string, string>();
  const mustReRegister: Array<{ email: string; role: string }> = [];
  const demoEmailSet = new Set(DEMO_ACCOUNTS.map((a) => a.email.toLowerCase()));

  for (const localUser of data.users ?? []) {
    const emailLower = (localUser.email ?? '').toLowerCase();
    if (demoEmailSet.has(emailLower) && demoUsersByEmail[emailLower]) {
      localIdToAuthId.set(localUser.id, demoUsersByEmail[emailLower]);
    } else if (emailLower) {
      mustReRegister.push({ email: emailLower, role: localUser.role ?? 'citizen' });
    }
  }

  // 2) Migrate issues
  const localIssues = data.issues ?? [];
  const issueRows = localIssues.map((iss) => ({
    id: iss.id,
    title: iss.title,
    category: iss.category,
    status: iss.status,
    latitude: Number(iss.lat),
    longitude: Number(iss.lng),
    address_hint: iss.address_hint,
    severity_score: Math.max(0, Math.min(100, Math.round(Number(iss.severity_score ?? 0)))),
    severity_label: iss.severity_label,
    report_count: Number(iss.report_count ?? 1),
    affected_count: Number(iss.affected_count ?? 1),
    department: iss.department,
    assigned_to: iss.assigned_to ?? null,
    escalation_level: Math.max(0, Math.min(3, Math.round(Number(iss.escalation_level ?? 0)))),
    age_days: Number(iss.age_days ?? 0),
    cover_image_url: iss.cover_image_url ?? null,
    created_at: iss.created_at,
    updated_at: iss.updated_at,
  }));

  let issuesWritten = 0;
  if (issueRows.length > 0) {
    const { data: upserted, error } = await admin
      .from('issues')
      .upsert(issueRows, { onConflict: 'id' })
      .select('id');
    if (error) {
      throw new Error(`Failed to migrate issues: ${error.message}`);
    }
    issuesWritten = (upserted ?? []).length;
  }

  // 3) Migrate reports
  const localReports = data.reports ?? [];
  const reportRows = localReports.map((rep) => {
    const urls = Array.isArray(rep.image_urls)
      ? rep.image_urls
      : rep.image_url
      ? [rep.image_url]
      : [];
    const paths = Array.isArray(rep.image_paths) ? rep.image_paths : [];
    const reporterId = rep.reporter_id ? localIdToAuthId.get(rep.reporter_id) ?? null : null;
    return {
      id: rep.id,
      issue_id: rep.issue_id,
      description: rep.description,
      category: rep.category,
      latitude: Number(rep.lat),
      longitude: Number(rep.lng),
      image_url: rep.image_url ?? urls[0] ?? null,
      image_urls: urls,
      image_paths: paths,
      reporter_user_id: reporterId,
      created_at: rep.created_at,
    };
  });

  let reportsWritten = 0;
  if (reportRows.length > 0) {
    const { data: upserted, error } = await admin
      .from('reports')
      .upsert(reportRows, { onConflict: 'id' })
      .select('id');
    if (error) {
      throw new Error(`Failed to migrate reports: ${error.message}`);
    }
    reportsWritten = (upserted ?? []).length;
  }

  // 4) Migrate timeline events (deterministic ids for idempotency)
  const timelineRows: Array<any> = [];
  for (const [issueId, events] of Object.entries(data.timelines ?? {})) {
    events.forEach((ev, idx) => {
      const actorName = ev.by || 'System';
      const lowerActor = actorName.toLowerCase();
      let actorUserId: string | null = null;
      if (lowerActor.includes('officer') || lowerActor.includes('deshmukh') || lowerActor.includes('supervisor')) {
        actorUserId = demoUsersByRole.officer ?? null;
      } else if (lowerActor.includes('admin')) {
        actorUserId = demoUsersByRole.admin ?? null;
      }
      timelineRows.push({
        id: deterministicTimelineId(issueId, idx, ev.at, ev.note),
        issue_id: issueId,
        status: ev.status,
        note: ev.note,
        actor_name: actorName,
        actor_user_id: actorUserId,
        created_at: ev.at,
      });
    });
  }

  let timelinesWritten = 0;
  if (timelineRows.length > 0) {
    const { data: upserted, error } = await admin
      .from('timeline_events')
      .upsert(timelineRows, { onConflict: 'id' })
      .select('id');
    if (error) {
      throw new Error(`Failed to migrate timeline_events: ${error.message}`);
    }
    timelinesWritten = (upserted ?? []).length;
  }

  // 5) Migrate affected confirmations (remap known demo users only; skip unmapped local ids)
  const affectedReadRows: Array<{ issue_id: string; user_id: string }> = [];
  const affectedSkippedLocalUsers = new Set<string>();
  for (const [issueId, userIds] of Object.entries(data.affected_by_user ?? {})) {
    for (const localUid of userIds ?? []) {
      const mapped = localIdToAuthId.get(localUid);
      if (mapped) {
        affectedReadRows.push({ issue_id: issueId, user_id: mapped });
      } else {
        affectedSkippedLocalUsers.add(localUid);
      }
    }
  }

  let affectedWritten = 0;
  if (affectedReadRows.length > 0) {
    const { data: upserted, error } = await admin
      .from('affected_confirmations')
      .upsert(affectedReadRows, { onConflict: 'issue_id,user_id' })
      .select('issue_id, user_id');
    if (error) {
      throw new Error(`Failed to migrate affected_confirmations: ${error.message}`);
    }
    affectedWritten = (upserted ?? []).length;
  }

  if (affectedSkippedLocalUsers.size > 0) {
    console.log(
      `INFO  Skipped ${affectedSkippedLocalUsers.size} affected confirmation user reference(s) for non-migrated local users.`
    );
  }

  const summary: MigrationSummaryRow[] = [
    { table: 'profiles (demo)', read: DEMO_ACCOUNTS.length, written: Object.keys(demoUsersByEmail).length },
    { table: 'issues', read: issueRows.length, written: issuesWritten },
    { table: 'reports', read: reportRows.length, written: reportsWritten },
    { table: 'timeline_events', read: timelineRows.length, written: timelinesWritten },
    { table: 'affected_confirmations', read: affectedReadRows.length, written: affectedWritten },
  ];

  return { summary, mustReRegister, demoUsers: demoUsersByEmail };
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    console.error('FAIL  SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.');
    process.exit(1);
  }

  const dataFilePath = path.resolve(
    process.cwd(),
    process.env.CIVICPULSE_DATA_FILE || path.join('data', 'civicpulse.json')
  );

  const adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const result = await runMigration({ dataFilePath, adminClient });

  console.log('\nMigration Summary (data/civicpulse.json -> Supabase):');
  console.table(result.summary);

  const mismatch = result.summary.find((row) => row.read !== row.written);
  if (mismatch) {
    console.error(
      `FAIL  Row count mismatch for "${mismatch.table}": read=${mismatch.read}, written=${mismatch.written}`
    );
    process.exit(1);
  }

  console.log('Demo accounts ensured (email_confirm=true): citizen@demo.com, officer@demo.com, admin@demo.com');
  console.log('Demo password is set via CIVICPULSE_DEMO_PASSWORD (or documented default in README.md).');

  if (result.mustReRegister.length > 0) {
    console.log('\nLocal users that must re-register (passwords cannot be migrated):');
    for (const u of result.mustReRegister) {
      console.log(`  - ${u.email} (previous role: ${u.role}) — must re-register`);
    }
  }

  console.log('\nPASS  Migration completed with zero mismatches.');
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMain) {
  main().catch((err) => {
    console.error('FAIL  Migration error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
