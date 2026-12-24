import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const REQUIRED_SERVER_ENV_VARS = [
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
] as const;

let cachedAdminClient: SupabaseClient | null = null;
let cachedAuthClient: SupabaseClient | null = null;
let overrideAdminClient: any = null;
let overrideAuthClient: any = null;

export function findMissingRequiredEnvVars(): string[] {
  return REQUIRED_SERVER_ENV_VARS.filter((name) => {
    const val = process.env[name];
    return !val || val.trim().length === 0;
  });
}

export function assertRequiredSupabaseEnv(): void {
  if (overrideAdminClient && overrideAuthClient) return;
  const missing = findMissingRequiredEnvVars();
  if (missing.length > 0) {
    throw new Error(
      `Missing required Supabase environment variable(s): ${missing.join(', ')}. Set them in .env before starting the server.`
    );
  }
}

export function setSupabaseClientsForTesting(clients: {
  admin?: any;
  auth?: any;
}): void {
  if ('admin' in clients) overrideAdminClient = clients.admin ?? null;
  if ('auth' in clients) overrideAuthClient = clients.auth ?? null;
}

export function resetSupabaseClientsForTesting(): void {
  overrideAdminClient = null;
  overrideAuthClient = null;
  cachedAdminClient = null;
  cachedAuthClient = null;
}

export function getAdminClient(): SupabaseClient {
  if (overrideAdminClient) return overrideAdminClient as SupabaseClient;
  if (!cachedAdminClient) {
    assertRequiredSupabaseEnv();
    const url = process.env.SUPABASE_URL!.trim();
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    cachedAdminClient = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedAdminClient;
}

export function getAuthClient(): SupabaseClient {
  if (overrideAuthClient) return overrideAuthClient as SupabaseClient;
  if (!cachedAuthClient) {
    assertRequiredSupabaseEnv();
    const url = process.env.SUPABASE_URL!.trim();
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY!.trim();
    cachedAuthClient = createClient(url, publishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedAuthClient;
}
