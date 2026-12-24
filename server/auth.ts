import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { User, UserRole } from '../src/types.ts';
import { getProfile } from './db.ts';
import { getAdminClient } from './supabase.ts';

export const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  if (email.includes('..')) return false;
  return EMAIL_REGEX.test(email);
}

export function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'Password must be between 8 and 72 characters.';
  if (raw.length < 8 || raw.length > 72) {
    return 'Password must be between 8 and 72 characters.';
  }
  if (/^\d+$/.test(raw)) {
    return 'Password cannot contain only digits.';
  }
  return null;
}

export function validateFullName(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'Full name must be between 2 and 120 characters.';
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    return 'Full name must be between 2 and 120 characters.';
  }
  return null;
}

export function isOpenRoleSignupEnabled(): boolean {
  return process.env.ALLOW_OPEN_ROLE_SIGNUP === 'true';
}

export function verifyOfficerSignupCode(
  provided: unknown
): 'ok' | 'disabled' | 'invalid' {
  const expected = process.env.OFFICER_SIGNUP_CODE?.trim() ?? '';
  if (!expected) {
    return 'disabled';
  }
  if (typeof provided !== 'string' || provided.length === 0) {
    return 'invalid';
  }
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return 'invalid';
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf) ? 'ok' : 'invalid';
}

export interface AuthenticatedRequest extends Request {
  user?: User;
  accessToken?: string;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Verifies a Supabase access token using the admin client and loads name/role
 * strictly from the profiles table (never trusting user_metadata).
 */
export async function verifySupabaseToken(token: string): Promise<User | null> {
  try {
    const admin = getAdminClient();
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) {
      return null;
    }

    const authUser = data.user;
    const profile = await getProfile(authUser.id);
    if (!profile) {
      return null;
    }

    return {
      id: authUser.id,
      name: profile.full_name,
      email: authUser.email ?? '',
      role: profile.role,
    };
  } catch {
    return null;
  }
}

export async function authenticateOptional(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (token) {
    const user = await verifySupabaseToken(token);
    if (user) {
      req.user = user;
      req.accessToken = token;
    }
  }
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ detail: 'Authentication required' });
      return;
    }
    const user = await verifySupabaseToken(token);
    if (!user) {
      res.status(401).json({ detail: 'Invalid or expired authentication token' });
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      res.status(403).json({
        detail: `Requires ${allowedRoles.join(' or ')} role privileges`,
      });
      return;
    }
    req.user = user;
    req.accessToken = token;
    next();
  };
}
