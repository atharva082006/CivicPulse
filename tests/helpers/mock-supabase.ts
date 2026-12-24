import crypto from 'node:crypto';

interface FakeUserRecord {
  id: string;
  email: string;
  password: string;
  user_metadata: Record<string, any>;
}

class FakeQueryBuilder {
  private tableName: string;
  private store: Map<string, any[]>;
  private mode: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private payload: any = null;
  private onConflict: string | null = null;
  private filters: Array<(row: any) => boolean> = [];
  private sortCol: string | null = null;
  private sortAsc = true;
  private rangeStart: number | null = null;
  private rangeEnd: number | null = null;
  private expectSingle: 'none' | 'single' | 'maybe' = 'none';

  constructor(tableName: string, store: Map<string, any[]>) {
    this.tableName = tableName;
    this.store = store;
  }

  private getRows(): any[] {
    if (!this.store.has(this.tableName)) {
      this.store.set(this.tableName, []);
    }
    return this.store.get(this.tableName)!;
  }

  select(_cols?: string) {
    return this;
  }

  insert(values: any) {
    this.mode = 'insert';
    this.payload = values;
    return this;
  }

  upsert(values: any, opts?: { onConflict?: string }) {
    this.mode = 'upsert';
    this.payload = values;
    this.onConflict = opts?.onConflict ?? 'id';
    return this;
  }

  update(values: any) {
    this.mode = 'update';
    this.payload = values;
    return this;
  }

  delete() {
    this.mode = 'delete';
    return this;
  }

  eq(col: string, val: any) {
    this.filters.push((row) => row[col] === val);
    return this;
  }

  neq(col: string, val: any) {
    this.filters.push((row) => row[col] !== val);
    return this;
  }

  gte(col: string, val: any) {
    this.filters.push((row) => row[col] >= val);
    return this;
  }

  lte(col: string, val: any) {
    this.filters.push((row) => row[col] <= val);
    return this;
  }

  in(col: string, vals: any[]) {
    const set = new Set(vals);
    this.filters.push((row) => set.has(row[col]));
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.sortCol = col;
    this.sortAsc = opts?.ascending ?? true;
    return this;
  }

  range(from: number, to: number) {
    this.rangeStart = from;
    this.rangeEnd = to;
    return this;
  }

  single() {
    this.expectSingle = 'single';
    return this.execute();
  }

  maybeSingle() {
    this.expectSingle = 'maybe';
    return this.execute();
  }

  then(resolve: (value: any) => any, reject?: (reason: any) => any) {
    return this.execute().then(resolve, reject);
  }

  private getConflictCols(): string[] {
    if (this.onConflict) {
      return this.onConflict.split(',').map((s) => s.trim());
    }
    return this.tableName === 'affected_confirmations' ? ['issue_id', 'user_id'] : ['id'];
  }

  private matchesAll(row: any): boolean {
    return this.filters.every((fn) => fn(row));
  }

  private async execute(): Promise<{ data: any; error: any }> {
    const rows = this.getRows();

    if (this.mode === 'insert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload];
      const inserted: any[] = [];
      for (const item of items) {
        const clone = structuredClone(item);
        if (this.tableName === 'affected_confirmations') {
          const dup = rows.some(
            (r) => r.issue_id === clone.issue_id && r.user_id === clone.user_id
          );
          if (dup) {
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            };
          }
        } else if (clone.id && rows.some((r) => r.id === clone.id)) {
          return {
            data: null,
            error: { code: '23505', message: 'duplicate key value violates unique constraint' },
          };
        }
        rows.push(clone);
        inserted.push(structuredClone(clone));
      }
      if (this.expectSingle === 'single' || this.expectSingle === 'maybe') {
        return { data: inserted[0] ?? null, error: null };
      }
      return { data: inserted, error: null };
    }

    if (this.mode === 'upsert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload];
      const keys = this.getConflictCols();
      const upserted: any[] = [];
      for (const item of items) {
        const clone = structuredClone(item);
        const existingIdx = rows.findIndex((r) => keys.every((k) => r[k] === clone[k]));
        if (existingIdx >= 0) {
          rows[existingIdx] = { ...rows[existingIdx], ...clone };
          upserted.push(structuredClone(rows[existingIdx]));
        } else {
          rows.push(clone);
          upserted.push(structuredClone(clone));
        }
      }
      if (this.expectSingle === 'single' || this.expectSingle === 'maybe') {
        return { data: upserted[0] ?? null, error: null };
      }
      return { data: upserted, error: null };
    }

    if (this.mode === 'update') {
      const updated: any[] = [];
      for (let i = 0; i < rows.length; i += 1) {
        if (this.matchesAll(rows[i])) {
          rows[i] = { ...rows[i], ...structuredClone(this.payload) };
          updated.push(structuredClone(rows[i]));
        }
      }
      if (this.expectSingle === 'single') {
        return updated[0]
          ? { data: updated[0], error: null }
          : { data: null, error: { message: 'Row not found' } };
      }
      if (this.expectSingle === 'maybe') {
        return { data: updated[0] ?? null, error: null };
      }
      return { data: updated, error: null };
    }

    if (this.mode === 'delete') {
      const kept: any[] = [];
      const removed: any[] = [];
      for (const row of rows) {
        if (this.matchesAll(row)) removed.push(row);
        else kept.push(row);
      }
      this.store.set(this.tableName, kept);
      return { data: removed, error: null };
    }

    // select
    let matched = rows.filter((r) => this.matchesAll(r)).map((r) => structuredClone(r));
    if (this.sortCol) {
      const col = this.sortCol;
      const dir = this.sortAsc ? 1 : -1;
      matched.sort((a, b) => {
        if (a[col] < b[col]) return -1 * dir;
        if (a[col] > b[col]) return 1 * dir;
        return 0;
      });
    }
    if (this.rangeStart !== null && this.rangeEnd !== null) {
      matched = matched.slice(this.rangeStart, this.rangeEnd + 1);
    }
    if (this.expectSingle === 'single') {
      return matched[0]
        ? { data: matched[0], error: null }
        : { data: null, error: { message: 'Row not found' } };
    }
    if (this.expectSingle === 'maybe') {
      return { data: matched[0] ?? null, error: null };
    }
    return { data: matched, error: null };
  }
}

export function createMockSupabaseEnvironment(options?: {
  requireEmailConfirm?: boolean;
}) {
  const tables = new Map<string, any[]>();
  const authUsers = new Map<string, FakeUserRecord>();
  const tokens = new Map<string, string>(); // access_token -> user_id
  const refreshTokens = new Map<string, string>(); // refresh_token -> user_id

  function issueSession(userId: string) {
    const access_token = `fake-access-${crypto.randomUUID()}`;
    const refresh_token = `fake-refresh-${crypto.randomUUID()}`;
    tokens.set(access_token, userId);
    refreshTokens.set(refresh_token, userId);
    return {
      access_token,
      refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    };
  }

  function publicUser(rec: FakeUserRecord) {
    return {
      id: rec.id,
      email: rec.email,
      user_metadata: rec.user_metadata,
    };
  }

  const admin = {
    from(tableName: string) {
      return new FakeQueryBuilder(tableName, tables);
    },
    auth: {
      async getUser(token: string) {
        const uid = tokens.get(token);
        if (!uid) return { data: { user: null }, error: { message: 'Invalid token' } };
        const rec = authUsers.get(uid);
        if (!rec) return { data: { user: null }, error: { message: 'User not found' } };
        return { data: { user: publicUser(rec) }, error: null };
      },
      admin: {
        async listUsers({ page = 1, perPage = 200 } = {}) {
          const all = Array.from(authUsers.values()).map(publicUser);
          const start = (page - 1) * perPage;
          return { data: { users: all.slice(start, start + perPage) }, error: null };
        },
        async createUser({ email, password, user_metadata = {} }: any) {
          const lower = email.toLowerCase();
          for (const rec of authUsers.values()) {
            if (rec.email === lower) {
              return { data: { user: null }, error: { message: 'User already registered' } };
            }
          }
          const id = crypto.randomUUID();
          const rec: FakeUserRecord = { id, email: lower, password, user_metadata };
          authUsers.set(id, rec);
          return { data: { user: publicUser(rec) }, error: null };
        },
        async updateUserById(id: string) {
          const rec = authUsers.get(id);
          if (!rec) return { data: { user: null }, error: { message: 'Not found' } };
          return { data: { user: publicUser(rec) }, error: null };
        },
        async deleteUser(id: string) {
          authUsers.delete(id);
          return { data: {}, error: null };
        },
        async signOut(token: string) {
          tokens.delete(token);
          return { data: {}, error: null };
        },
      },
    },
  };

  const auth = {
    auth: {
      async signUp({ email, password, options: signOpts }: any) {
        const lower = email.toLowerCase();
        for (const rec of authUsers.values()) {
          if (rec.email === lower) {
            return { data: { user: null, session: null }, error: { message: 'User already registered' } };
          }
        }
        const id = crypto.randomUUID();
        const rec: FakeUserRecord = {
          id,
          email: lower,
          password,
          user_metadata: signOpts?.data ?? {},
        };
        authUsers.set(id, rec);
        const session = options?.requireEmailConfirm ? null : issueSession(id);
        return { data: { user: publicUser(rec), session }, error: null };
      },
      async signInWithPassword({ email, password }: any) {
        const lower = email.toLowerCase();
        const rec = Array.from(authUsers.values()).find(
          (u) => u.email === lower && u.password === password
        );
        if (!rec) {
          return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
        }
        return { data: { user: publicUser(rec), session: issueSession(rec.id) }, error: null };
      },
      async refreshSession({ refresh_token }: any) {
        const uid = refreshTokens.get(refresh_token);
        if (!uid) {
          return { data: { user: null, session: null }, error: { message: 'Invalid refresh token' } };
        }
        const rec = authUsers.get(uid);
        if (!rec) {
          return { data: { user: null, session: null }, error: { message: 'User not found' } };
        }
        return { data: { user: publicUser(rec), session: issueSession(uid) }, error: null };
      },
    },
  };

  return { admin, auth, tables, authUsers, tokens, refreshTokens };
}
