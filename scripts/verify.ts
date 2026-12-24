import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { createApiRouter } from '../server.ts';
import { DEMO_PASSWORD } from './migrate-to-supabase.ts';

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    console.error('FAIL  SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.');
    process.exit(1);
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Start the Express API router on a free spare port (never touching 3000/8000)
  const app = express();
  app.use('/api', createApiRouter({ disableRateLimit: true }));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(Number(process.env.VERIFY_PORT) || 0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const createdIssueIds: string[] = [];
  const createdUserIds: string[] = [];
  let passed = 0;
  let failed = 0;

  async function step(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      passed += 1;
      console.log(`PASS  ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL  ${name} — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function apiJson(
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

  const testEmail = `civicpulse-verify-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const testPassword = `VerifyPass!${crypto.randomInt(1000, 9999)}`;
  let testToken = '';
  let testUserId = '';
  let testIssueId = '';
  let officerToken = '';

  try {
    // Load local data snapshot count for migrated-data comparison
    const localDataPath = path.resolve(process.cwd(), 'data', 'civicpulse.json');
    const localData = fs.existsSync(localDataPath)
      ? JSON.parse(fs.readFileSync(localDataPath, 'utf8'))
      : null;

    await step('Reject invalid email on registration', async () => {
      const r = await apiJson('POST', '/api/auth/register', {
        body: { name: 'Bad Email User', email: 'not-an-email', password: testPassword },
      });
      assert.equal(r.status, 400);
    });

    await step('Reject short password on registration', async () => {
      const r = await apiJson('POST', '/api/auth/register', {
        body: { name: 'Short Pass User', email: `short-${crypto.randomUUID().slice(0, 6)}@example.com`, password: '123' },
      });
      assert.equal(r.status, 400);
    });

    await step('Register unique citizen user (role "admin" ignored -> citizen)', async () => {
      const r = await apiJson('POST', '/api/auth/register', {
        body: {
          name: 'Verify Test Citizen',
          email: testEmail,
          password: testPassword,
          role: 'admin',
        },
      });
      assert.equal(r.status, 201, `Expected 201, got ${r.status}: ${JSON.stringify(r.data)}`);
      assert.equal(r.data.user.role, 'citizen');
      testUserId = r.data.user.id;
      createdUserIds.push(testUserId);

      if (r.data.token) {
        testToken = r.data.token;
      } else {
        console.log('INFO  Email confirmation is enabled; confirming test user via admin API.');
        await admin.auth.admin.updateUserById(testUserId, { email_confirm: true });
      }
    });

    await step('Officer registration disabled when OFFICER_SIGNUP_CODE is unset', async () => {
      const prevCode = process.env.OFFICER_SIGNUP_CODE;
      delete process.env.OFFICER_SIGNUP_CODE;
      try {
        const r = await apiJson('POST', '/api/auth/register', {
          body: {
            name: 'Verify Officer Disabled',
            email: `civicpulse-off-dis-${crypto.randomUUID().slice(0, 8)}@example.com`,
            password: testPassword,
            role: 'officer',
            officerCode: 'any-code',
          },
        });
        assert.equal(r.status, 403);
        assert.equal(r.data.detail, 'Officer sign-up is not enabled.');
      } finally {
        if (prevCode === undefined) delete process.env.OFFICER_SIGNUP_CODE;
        else process.env.OFFICER_SIGNUP_CODE = prevCode;
      }
    });

    await step('Officer registration rejects missing/wrong code and accepts valid code', async () => {
      const prevCode = process.env.OFFICER_SIGNUP_CODE;
      const ephemeralCode = `verify-off-${crypto.randomUUID()}`;
      process.env.OFFICER_SIGNUP_CODE = ephemeralCode;
      try {
        const missing = await apiJson('POST', '/api/auth/register', {
          body: {
            name: 'Verify Officer Missing',
            email: `civicpulse-off-miss-${crypto.randomUUID().slice(0, 8)}@example.com`,
            password: testPassword,
            role: 'officer',
          },
        });
        assert.equal(missing.status, 403);
        assert.equal(missing.data.detail, 'Invalid officer access code.');

        const wrong = await apiJson('POST', '/api/auth/register', {
          body: {
            name: 'Verify Officer Wrong',
            email: `civicpulse-off-bad-${crypto.randomUUID().slice(0, 8)}@example.com`,
            password: testPassword,
            role: 'officer',
            officerCode: 'wrong-access-code',
          },
        });
        assert.equal(wrong.status, 403);
        assert.equal(wrong.data.detail, 'Invalid officer access code.');

        const valid = await apiJson('POST', '/api/auth/register', {
          body: {
            name: 'Verify Officer Valid',
            email: `civicpulse-off-ok-${crypto.randomUUID().slice(0, 8)}@example.com`,
            password: testPassword,
            role: 'officer',
            officerCode: ephemeralCode,
          },
        });
        assert.equal(valid.status, 201, `Expected 201, got ${valid.status}: ${JSON.stringify(valid.data)}`);
        assert.equal(valid.data.user.role, 'officer');
        createdUserIds.push(valid.data.user.id);
      } finally {
        if (prevCode === undefined) delete process.env.OFFICER_SIGNUP_CODE;
        else process.env.OFFICER_SIGNUP_CODE = prevCode;
      }
    });

    await step('Login success for test user', async () => {
      const r = await apiJson('POST', '/api/auth/login', {
        body: { email: testEmail, password: testPassword },
      });
      assert.equal(r.status, 200, `Expected 200, got ${r.status}: ${JSON.stringify(r.data)}`);
      assert(r.data.token);
      assert.equal(r.data.user.role, 'citizen');
      testToken = r.data.token;
    });

    await step('Login failure returns generic 401 message', async () => {
      const r = await apiJson('POST', '/api/auth/login', {
        body: { email: testEmail, password: 'WrongPassword!123' },
      });
      assert.equal(r.status, 401);
      assert.equal(r.data.detail, 'Invalid email or password.');
    });

    await step('GET /api/auth/me works with token and fails without it', async () => {
      const unauth = await apiJson('GET', '/api/auth/me');
      assert.equal(unauth.status, 401);
      const auth = await apiJson('GET', '/api/auth/me', { token: testToken });
      assert.equal(auth.status, 200);
      assert.equal(auth.data.user.id, testUserId);
      assert.equal(auth.data.user.role, 'citizen');
    });

    // Use isolated coordinates far from Kolhapur seed data so merging is deterministic
    const testLat = 16.51234;
    const testLng = 74.01234;

    await step('Submit report #1 creates a new issue', async () => {
      const form = new FormData();
      form.append('description', 'Verification test streetlight outage at remote pole');
      form.append('category', 'streetlight');
      form.append('lat', String(testLat));
      form.append('lng', String(testLng));
      const r = await apiJson('POST', '/api/reports', { formData: form, token: testToken });
      assert.equal(r.status, 201, `Expected 201, got ${r.status}: ${JSON.stringify(r.data)}`);
      assert.equal(r.data.merged, false);
      testIssueId = r.data.issue.id;
      createdIssueIds.push(testIssueId);
    });

    await step('Submit report #2 a few meters away merges into same issue', async () => {
      const form = new FormData();
      form.append('description', 'Second verification report for same streetlight outage');
      form.append('category', 'streetlight');
      form.append('lat', String(testLat + 0.0002));
      form.append('lng', String(testLng + 0.0002));
      const r = await apiJson('POST', '/api/reports', { formData: form, token: testToken });
      assert.equal(r.status, 201, `Expected 201, got ${r.status}: ${JSON.stringify(r.data)}`);
      assert.equal(r.data.merged, true);
      assert.equal(r.data.issue.id, testIssueId);
      assert.equal(r.data.issue.report_count, 2);
    });

    await step('"I\'m affected too" works once and second call does not increment', async () => {
      const first = await apiJson('POST', `/api/issues/${testIssueId}/affected`, { token: testToken });
      assert.equal(first.status, 200);
      assert.equal(first.data.already_affected, false);
      const countAfterFirst = first.data.issue.affected_count;

      const second = await apiJson('POST', `/api/issues/${testIssueId}/affected`, { token: testToken });
      assert.equal(second.status, 200);
      assert.equal(second.data.already_affected, true);
      assert.equal(second.data.issue.affected_count, countAfterFirst);
    });

    await step('Citizen cannot access officer endpoints', async () => {
      const statusRes = await apiJson('PATCH', `/api/issues/${testIssueId}/status`, {
        token: testToken,
        body: { status: 'resolved', note: 'Should fail' },
      });
      assert.equal(statusRes.status, 403);

      const analyticsRes = await apiJson('GET', '/api/analytics/officer', { token: testToken });
      assert.equal(analyticsRes.status, 403);
    });

    await step('officer@demo.com can login, assign department, and update status', async () => {
      const login = await apiJson('POST', '/api/auth/login', {
        body: { email: 'officer@demo.com', password: DEMO_PASSWORD },
      });
      assert.equal(login.status, 200, `Officer login failed: ${JSON.stringify(login.data)}`);
      assert.equal(login.data.user.role, 'officer');
      officerToken = login.data.token;

      const assign = await apiJson('POST', `/api/issues/${testIssueId}/assign`, {
        token: officerToken,
        body: { department: 'Electrical', assigned_to: 'Verify Crew' },
      });
      assert.equal(assign.status, 200);
      assert.equal(assign.data.issue.department, 'Electrical');
      assert.equal(assign.data.issue.status, 'assigned');

      const update = await apiJson('PATCH', `/api/issues/${testIssueId}/status`, {
        token: officerToken,
        body: { status: 'resolved', note: 'Resolved during verify script' },
      });
      assert.equal(update.status, 200);
      assert.equal(update.data.issue.status, 'resolved');
    });

    await step('Resolved issues list includes resolved test issue', async () => {
      const r = await apiJson('GET', '/api/issues?status=resolved');
      assert.equal(r.status, 200);
      assert(r.data.items.some((i: any) => i.id === testIssueId));
    });

    await step('GET /api/issues and /api/stats/public include migrated data', async () => {
      const issuesRes = await apiJson('GET', '/api/issues');
      assert.equal(issuesRes.status, 200);
      const statsRes = await apiJson('GET', '/api/stats/public');
      assert.equal(statsRes.status, 200);
      if (localData?.issues) {
        assert(
          issuesRes.data.total >= localData.issues.length,
          `Expected at least ${localData.issues.length} issues, got ${issuesRes.data.total}`
        );
        assert.equal(statsRes.data.total_issues, issuesRes.data.total);
      }
    });
  } finally {
    // Clean up test rows & test auth user
    for (const issueId of createdIssueIds) {
      await admin.from('issues').delete().eq('id', issueId);
    }
    for (const uid of createdUserIds) {
      await admin.auth.admin.deleteUser(uid).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nVerify summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('FAIL  Verify script error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
