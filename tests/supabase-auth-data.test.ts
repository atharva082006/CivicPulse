import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { createApiRouter } from '../server.ts';
import {
  resetSupabaseClientsForTesting,
  setSupabaseClientsForTesting,
} from '../server/supabase.ts';
import { DEMO_PASSWORD, runMigration } from '../scripts/migrate-to-supabase.ts';
import { getRoleSignupUiState } from '../src/utils/roleSignup.ts';
import { createMockSupabaseEnvironment } from './helpers/mock-supabase.ts';

async function apiReq(
  baseUrl: string,
  method: string,
  route: string,
  opts?: { body?: unknown; token?: string; formData?: FormData }
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: BodyInit | undefined;
  if (opts?.formData) {
    body = opts.formData;
  } else if (opts?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${route}`, { method, headers, body });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe('Supabase auth, roles, clustering, affected-once, and migration', () => {
  let server: http.Server;
  let baseUrl: string;
  let mock: ReturnType<typeof createMockSupabaseEnvironment>;

  before(async () => {
    const app = express();
    app.use('/api', createApiRouter({ disableRateLimit: true }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    resetSupabaseClientsForTesting();
    mock = createMockSupabaseEnvironment();
    setSupabaseClientsForTesting({ admin: mock.admin, auth: mock.auth });
    delete process.env.OFFICER_SIGNUP_CODE;
    delete process.env.ALLOW_OPEN_ROLE_SIGNUP;
  });

  after(() => {
    delete process.env.OFFICER_SIGNUP_CODE;
    delete process.env.ALLOW_OPEN_ROLE_SIGNUP;
    resetSupabaseClientsForTesting();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/config/public returns only { open_role_signup: boolean }', async () => {
    delete process.env.ALLOW_OPEN_ROLE_SIGNUP;
    const offRes = await apiReq(baseUrl, 'GET', '/api/config/public');
    assert.equal(offRes.status, 200);
    assert.deepEqual(Object.keys(offRes.data), ['open_role_signup']);
    assert.equal(offRes.data.open_role_signup, false);

    process.env.ALLOW_OPEN_ROLE_SIGNUP = 'yes';
    const nonExactRes = await apiReq(baseUrl, 'GET', '/api/config/public');
    assert.equal(nonExactRes.status, 200);
    assert.deepEqual(nonExactRes.data, { open_role_signup: false });

    process.env.ALLOW_OPEN_ROLE_SIGNUP = 'true';
    const onRes = await apiReq(baseUrl, 'GET', '/api/config/public');
    assert.equal(onRes.status, 200);
    assert.deepEqual(Object.keys(onRes.data), ['open_role_signup']);
    assert.equal(onRes.data.open_role_signup, true);
  });

  it('ALLOW_OPEN_ROLE_SIGNUP=true allows citizen, officer, admin without code and downgrades unknown roles', async () => {
    process.env.ALLOW_OPEN_ROLE_SIGNUP = 'true';
    delete process.env.OFFICER_SIGNUP_CODE;

    for (const [role, expected] of [
      ['citizen', 'citizen'],
      ['officer', 'officer'],
      ['admin', 'admin'],
      ['superuser', 'citizen'],
    ] as const) {
      const res = await apiReq(baseUrl, 'POST', '/api/auth/register', {
        body: {
          name: `Open ${role}`,
          email: `open-${role}@example.com`,
          password: 'StrongPassword!1',
          role,
        },
      });
      assert.equal(res.status, 201);
      assert.equal(res.data.user.role, expected);
    }

    // UI state check for open mode
    const openOfficer = getRoleSignupUiState(true, 'officer');
    assert.deepEqual(
      openOfficer.availableRoles.map((r) => r.value),
      ['citizen', 'officer', 'admin']
    );
    assert.equal(openOfficer.showOfficerCode, false);

    // UI state check for safe mode
    const safeOfficer = getRoleSignupUiState(false, 'officer');
    assert.deepEqual(
      safeOfficer.availableRoles.map((r) => r.value),
      ['citizen', 'officer']
    );
    assert.equal(safeOfficer.showOfficerCode, true);
    assert.equal(getRoleSignupUiState(false, 'citizen').showOfficerCode, false);
  });

  it('registers citizen normally and ignores role="admin" (becomes citizen)', async () => {
    const citizenRes = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Aarti Deshpande',
        email: '  Aarti@Example.COM ',
        password: 'StrongPassword!1',
        role: 'citizen',
      },
    });
    assert.equal(citizenRes.status, 201);
    assert.equal(citizenRes.data.user.role, 'citizen');
    assert.equal(citizenRes.data.user.email, 'aarti@example.com');
    assert(citizenRes.data.token);
    assert(citizenRes.data.refresh_token);

    const adminAttempt = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Admin Attempt',
        email: 'admin-attempt@example.com',
        password: 'StrongPassword!1',
        role: 'admin',
      },
    });
    assert.equal(adminAttempt.status, 201);
    assert.equal(adminAttempt.data.user.role, 'citizen');
  });

  it('enforces OFFICER_SIGNUP_CODE for officer registration (disabled, missing, wrong, valid)', async () => {
    const beforeUsers = mock.authUsers.size;
    const beforeProfiles = (mock.tables.get('profiles') ?? []).length;

    // 1) Disabled when env var is not set
    const disabledRes = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Officer Disabled',
        email: 'officer-disabled@example.com',
        password: 'StrongPassword!1',
        role: 'officer',
        officerCode: 'anything',
      },
    });
    assert.equal(disabledRes.status, 403);
    assert.equal(disabledRes.data.detail, 'Officer sign-up is not enabled.');
    assert.equal(mock.authUsers.size, beforeUsers);
    assert.equal((mock.tables.get('profiles') ?? []).length, beforeProfiles);

    // 2) Missing code when enabled
    process.env.OFFICER_SIGNUP_CODE = 'mock-officer-code-1234';
    const missingRes = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Officer Missing',
        email: 'officer-missing@example.com',
        password: 'StrongPassword!1',
        role: 'officer',
      },
    });
    assert.equal(missingRes.status, 403);
    assert.equal(missingRes.data.detail, 'Invalid officer access code.');
    assert.equal(mock.authUsers.size, beforeUsers);
    assert.equal((mock.tables.get('profiles') ?? []).length, beforeProfiles);

    // 3) Wrong code when enabled
    const wrongRes = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Officer Wrong',
        email: 'officer-wrong@example.com',
        password: 'StrongPassword!1',
        role: 'officer',
        officerCode: 'wrong-code',
      },
    });
    assert.equal(wrongRes.status, 403);
    assert.equal(wrongRes.data.detail, 'Invalid officer access code.');
    assert.equal(mock.authUsers.size, beforeUsers);
    assert.equal((mock.tables.get('profiles') ?? []).length, beforeProfiles);

    // 4) Correct code -> officer role assigned
    const okRes = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Officer Valid',
        email: 'officer-valid@example.com',
        password: 'StrongPassword!1',
        role: 'officer',
        officerCode: 'mock-officer-code-1234',
      },
    });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.data.user.role, 'officer');
    assert.equal(mock.authUsers.size, beforeUsers + 1);
    assert.equal((mock.tables.get('profiles') ?? []).length, beforeProfiles + 1);
  });

  it('validates registration name, email, and password rules', async () => {
    const badName = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'A', email: 'a@example.com', password: 'StrongPassword!1' },
    });
    assert.equal(badName.status, 400);

    const badEmail = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Valid Name', email: 'not-valid', password: 'StrongPassword!1' },
    });
    assert.equal(badEmail.status, 400);

    const shortPass = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Valid Name', email: 'v@example.com', password: 'short' },
    });
    assert.equal(shortPass.status, 400);

    const numericPass = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Valid Name', email: 'v@example.com', password: '1234567890' },
    });
    assert.equal(numericPass.status, 400);
  });

  it('handles login, generic failure message, /auth/me, and /auth/refresh', async () => {
    await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Ravi Patil',
        email: 'ravi@example.com',
        password: 'SafePassword!9',
      },
    });

    const badLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'ravi@example.com', password: 'wrong' },
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.data.detail, 'Invalid email or password.');

    const okLogin = await apiReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'RAVI@example.com', password: 'SafePassword!9' },
    });
    assert.equal(okLogin.status, 200);
    assert(okLogin.data.token);
    assert(okLogin.data.refresh_token);

    const noTokenMe = await apiReq(baseUrl, 'GET', '/api/auth/me');
    assert.equal(noTokenMe.status, 401);

    const okMe = await apiReq(baseUrl, 'GET', '/api/auth/me', {
      token: okLogin.data.token,
    });
    assert.equal(okMe.status, 200);
    assert.equal(okMe.data.user.email, 'ravi@example.com');
    assert.equal(okMe.data.user.role, 'citizen');

    const refreshed = await apiReq(baseUrl, 'POST', '/api/auth/refresh', {
      body: { refresh_token: okLogin.data.refresh_token },
    });
    assert.equal(refreshed.status, 200);
    assert(refreshed.data.token);
    assert.notEqual(refreshed.data.token, okLogin.data.token);
  });

  it('enforces role checks using profiles table (never user_metadata)', async () => {
    const reg = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Citizen User',
        email: 'citizen@example.com',
        password: 'SafePassword!9',
        role: 'admin',
      },
    });
    assert.equal(reg.data.user.role, 'citizen');
    const citizenToken = reg.data.token;

    // Even if user_metadata were tampered to officer, profiles table still says citizen
    const authUser = mock.authUsers.get(reg.data.user.id)!;
    authUser.user_metadata.role = 'officer';

    const deniedAnalytics = await apiReq(baseUrl, 'GET', '/api/analytics/officer', {
      token: citizenToken,
    });
    assert.equal(deniedAnalytics.status, 403);

    // Promote in profiles table -> now allowed
    await mock.admin.from('profiles').update({ role: 'officer' }).eq('id', reg.data.user.id);
    const allowedAnalytics = await apiReq(baseUrl, 'GET', '/api/analytics/officer', {
      token: citizenToken,
    });
    assert.equal(allowedAnalytics.status, 200);
  });

  it('merges nearby same-category reports and enforces affected-once rule', async () => {
    const reg = await apiReq(baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Reporter One',
        email: 'reporter@example.com',
        password: 'SafePassword!9',
      },
    });
    const token = reg.data.token;

    const form1 = new FormData();
    form1.append('description', 'Large water pipe burst flooding road junction');
    form1.append('category', 'water_leak');
    form1.append('lat', '16.705');
    form1.append('lng', '74.243');
    const r1 = await apiReq(baseUrl, 'POST', '/api/reports', { formData: form1, token });
    assert.equal(r1.status, 201);
    assert.equal(r1.data.merged, false);
    const issueId = r1.data.issue.id;

    const form2 = new FormData();
    form2.append('description', 'Same water leak still gushing near junction');
    form2.append('category', 'water_leak');
    form2.append('lat', '16.7052');
    form2.append('lng', '74.2432');
    const r2 = await apiReq(baseUrl, 'POST', '/api/reports', { formData: form2, token });
    assert.equal(r2.status, 201);
    assert.equal(r2.data.merged, true);
    assert.equal(r2.data.issue.id, issueId);
    assert.equal(r2.data.issue.report_count, 2);

    const a1 = await apiReq(baseUrl, 'POST', `/api/issues/${issueId}/affected`, { token });
    assert.equal(a1.status, 200);
    assert.equal(a1.data.already_affected, false);
    const countAfterFirst = a1.data.issue.affected_count;

    const a2 = await apiReq(baseUrl, 'POST', `/api/issues/${issueId}/affected`, { token });
    assert.equal(a2.status, 200);
    assert.equal(a2.data.already_affected, true);
    assert.equal(a2.data.issue.affected_count, countAfterFirst);
  });

  it('migration script is idempotent when run twice', async () => {
    const dataFilePath = path.resolve(process.cwd(), 'data', 'civicpulse.json');

    const run1 = await runMigration({
      dataFilePath,
      adminClient: mock.admin,
      demoPassword: DEMO_PASSWORD,
    });
    const countsAfterRun1 = {
      profiles: (mock.tables.get('profiles') ?? []).length,
      issues: (mock.tables.get('issues') ?? []).length,
      reports: (mock.tables.get('reports') ?? []).length,
      timeline_events: (mock.tables.get('timeline_events') ?? []).length,
    };

    const run2 = await runMigration({
      dataFilePath,
      adminClient: mock.admin,
      demoPassword: DEMO_PASSWORD,
    });
    const countsAfterRun2 = {
      profiles: (mock.tables.get('profiles') ?? []).length,
      issues: (mock.tables.get('issues') ?? []).length,
      reports: (mock.tables.get('reports') ?? []).length,
      timeline_events: (mock.tables.get('timeline_events') ?? []).length,
    };

    assert.deepEqual(countsAfterRun2, countsAfterRun1);
    assert.equal(countsAfterRun1.profiles, 3);
    assert.equal(run1.summary.every((r) => r.read === r.written), true);
    assert.equal(run2.summary.every((r) => r.read === r.written), true);
  });
});
