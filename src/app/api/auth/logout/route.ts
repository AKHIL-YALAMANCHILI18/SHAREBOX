import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { hashSessionToken } from '@/lib/security/session';
import { getClientIp } from '@/lib/security/rate-limit';
import {
  readAuthToken,
  clearAuthCookie,
  getCurrentUser,
  recordAuditLog,
} from '@/lib/security/user-auth';

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    const token = await readAuthToken(request);
    const supabase = getSupabaseAdmin();

    if (token) {
      await supabase
        .from('auth_sessions')
        .delete()
        .eq('token_hash', hashSessionToken(token));
    }

    await clearAuthCookie();

    if (user) {
      await recordAuditLog(supabase, {
        actorUserId: user.id,
        action: 'auth.logout',
        targetType: 'user',
        targetId: user.id,
        ipAddress: getClientIp(request),
      });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Logout error:', err);
    await clearAuthCookie();
    return NextResponse.json({ success: true });
  }
}
