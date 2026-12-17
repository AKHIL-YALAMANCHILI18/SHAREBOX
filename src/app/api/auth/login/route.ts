import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { RATE_LIMITS } from '@/lib/constants';
import {
  normalizeUsername,
  verifyPassword,
  createAuthSession,
  recordAuditLog,
} from '@/lib/security/user-auth';
import type { ApiError } from '@/types';

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rate = checkRateLimit(`auth_login:${ip}`, RATE_LIMITS.auth);
    if (!rate.allowed) {
      return NextResponse.json<ApiError>(
        { error: 'Too many login attempts. Please wait a minute and try again.' },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      return NextResponse.json<ApiError>(
        { error: 'Username and password are required.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: userRecord, error } = await supabase
      .from('app_users')
      .select('id, username, display_name, password_hash, team_role, created_at')
      .ilike('username', username)
      .maybeSingle();

    if (error || !userRecord || !verifyPassword(password, userRecord.password_hash)) {
      await recordAuditLog(supabase, {
        actorUserId: userRecord?.id ?? null,
        action: 'auth.login_failed',
        targetType: 'user',
        targetId: userRecord?.id,
        details: { username },
        ipAddress: ip,
      });
      return NextResponse.json<ApiError>(
        { error: 'Invalid username or password.' },
        { status: 401 }
      );
    }

    await createAuthSession(supabase, userRecord.id);
    await recordAuditLog(supabase, {
      actorUserId: userRecord.id,
      action: 'auth.login',
      targetType: 'user',
      targetId: userRecord.id,
      details: { username: userRecord.username },
      ipAddress: ip,
    });

    return NextResponse.json({
      user: {
        id: userRecord.id,
        username: userRecord.username,
        display_name: userRecord.display_name,
        team_role: userRecord.team_role,
        created_at: userRecord.created_at,
      },
    });
  } catch (err) {
    console.error('Unhandled error in POST /api/auth/login:', err);
    return NextResponse.json<ApiError>({ error: 'Authentication failed.' }, { status: 500 });
  }
}
