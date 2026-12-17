import crypto from 'crypto';
import { cookies } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { AUTH_SESSION_DAYS } from '@/lib/constants';
import { generateSessionToken, hashSessionToken } from './session';
import type { AppUser } from '@/types';

const AUTH_COOKIE_NAME = 'sb_auth_session';
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;

/** Normalize and validate a username (3–32 chars, letters/digits/._-). */
export function normalizeUsername(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!USERNAME_REGEX.test(trimmed)) return null;
  return trimmed;
}

/** Validate password strength (minimum 6 characters, maximum 128). */
export function validatePassword(password?: string | null): string | null {
  if (!password || typeof password !== 'string') {
    return 'Password is required.';
  }
  if (password.length < 6) {
    return 'Password must be at least 6 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  return null;
}

/** Hash password using per-user 16-byte salt and Node scrypt. */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

/** Verify a password against stored salt:hash using timing-safe comparison. */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/** Set httpOnly authentication session cookie. */
export async function setAuthCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: AUTH_SESSION_DAYS * 24 * 60 * 60,
    path: '/',
  });
}

/** Clear authentication session cookie. */
export async function clearAuthCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(AUTH_COOKIE_NAME);
}

/** Extract session token from cookies or optional Request headers. */
export async function readAuthToken(request?: Request): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const fromStore = cookieStore.get(AUTH_COOKIE_NAME)?.value;
    if (fromStore) return fromStore;
  } catch {
    // Fallback when running outside Next request cookie store (e.g. unit tests)
  }

  if (request) {
    const authHeader = request.headers.get('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.substring(7).trim();
    }
    const cookieHeader = request.headers.get('cookie') || '';
    const match = cookieHeader.match(new RegExp(`(?:^|; )${AUTH_COOKIE_NAME}=([^;]*)`));
    if (match) return decodeURIComponent(match[1]);
  }

  return null;
}

/** Create a persistent session in auth_sessions and set the cookie. */
export async function createAuthSession(
  supabase: SupabaseClient,
  userId: string
): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + AUTH_SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { error } = await supabase.from('auth_sessions').insert({
    user_id: userId,
    token_hash: tokenHash,
    expires_at: expiresAt,
  });

  if (error) {
    throw error;
  }

  await setAuthCookie(token);
  return token;
}

/** Resolve the currently authenticated user from cookie/header, or null if unauthenticated. */
export async function getCurrentUser(request?: Request): Promise<AppUser | null> {
  try {
    const token = await readAuthToken(request);
    if (!token) return null;

    const tokenHash = hashSessionToken(token);
    const supabase = getSupabaseAdmin();

    const { data: session, error } = await supabase
      .from('auth_sessions')
      .select('id, expires_at, app_users(id, username, display_name, team_role, created_at)')
      .eq('token_hash', tokenHash)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (error || !session || !session.app_users) {
      return null;
    }

    const user = Array.isArray(session.app_users)
      ? session.app_users[0]
      : session.app_users;

    if (!user) return null;

    return {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      team_role: user.team_role,
      created_at: user.created_at,
    };
  } catch (err) {
    console.error('getCurrentUser error:', err);
    return null;
  }
}

/** Record a regulatory/security audit event (SA-01). */
export async function recordAuditLog(
  supabase: SupabaseClient,
  params: {
    actorUserId: string | null;
    action: string;
    targetType?: string;
    targetId?: string;
    details?: Record<string, any>;
    ipAddress?: string;
  }
): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      actor_user_id: params.actorUserId,
      action: params.action,
      target_type: params.targetType ?? null,
      target_id: params.targetId ?? null,
      details: params.details ?? {},
      ip_address: params.ipAddress ?? null,
    });
  } catch (err) {
    console.warn('Audit log write warning:', err);
  }
}
