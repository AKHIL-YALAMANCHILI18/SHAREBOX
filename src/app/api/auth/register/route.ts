import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { RATE_LIMITS, sanitizeDisplayName } from '@/lib/constants';
import {
  normalizeUsername,
  validatePassword,
  hashPassword,
  createAuthSession,
  recordAuditLog,
} from '@/lib/security/user-auth';
import type { ApiError } from '@/types';

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rate = checkRateLimit(`auth_register:${ip}`, RATE_LIMITS.auth);
    if (!rate.allowed) {
      return NextResponse.json<ApiError>(
        { error: 'Too many registration attempts. Please try again shortly.' },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const username = normalizeUsername(body.username);
    if (!username) {
      return NextResponse.json<ApiError>(
        { error: 'Username must be 3-32 characters using letters, numbers, dots, underscores, or hyphens.' },
        { status: 400 }
      );
    }

    const pwError = validatePassword(body.password);
    if (pwError) {
      return NextResponse.json<ApiError>({ error: pwError }, { status: 400 });
    }

    const displayName = sanitizeDisplayName(body.displayName) || username;
    const supabase = getSupabaseAdmin();

    // Check username availability
    const { data: existing } = await supabase
      .from('app_users')
      .select('id')
      .ilike('username', username)
      .maybeSingle();

    if (existing) {
      return NextResponse.json<ApiError>(
        { error: 'That username is already taken. Please sign in or choose another.' },
        { status: 409 }
      );
    }

    const passwordHash = hashPassword(body.password);
    const { data: user, error: insertError } = await supabase
      .from('app_users')
      .insert({
        username,
        display_name: displayName,
        password_hash: passwordHash,
        team_role: 'customer_shifts',
      })
      .select('id, username, display_name, team_role, created_at')
      .single();

    if (insertError || !user) {
      if (insertError?.code === '23505') {
        return NextResponse.json<ApiError>(
          { error: 'That username is already taken.' },
          { status: 409 }
        );
      }
      console.error('Register DB error:', insertError);
      return NextResponse.json<ApiError>({ error: 'Failed to create account.' }, { status: 500 });
    }

    await createAuthSession(supabase, user.id);
    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'auth.register',
      targetType: 'user',
      targetId: user.id,
      details: { username: user.username },
      ipAddress: ip,
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    console.error('Unhandled error in POST /api/auth/register:', err);
    return NextResponse.json<ApiError>({ error: 'Registration failed.' }, { status: 500 });
  }
}
