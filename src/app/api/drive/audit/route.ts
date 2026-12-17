import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getCurrentUser } from '@/lib/security/user-auth';
import type { ApiError } from '@/types';

/** Return recent regulatory/security audit log events for the authenticated user (SA-01). */
export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) {
    return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  const { data: logs, error } = await supabase
    .from('audit_logs')
    .select('id, actor_user_id, action, target_type, target_id, details, ip_address, created_at, actor:app_users!audit_logs_actor_user_id_fkey(username)')
    .eq('actor_user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(40);

  if (error) {
    console.error('Audit logs query error:', error);
    return NextResponse.json<ApiError>({ error: 'Failed to fetch audit logs.' }, { status: 500 });
  }

  const formatted = (logs || []).map((l: any) => {
    const actor = Array.isArray(l.actor) ? l.actor[0] : l.actor;
    return {
      id: l.id,
      actor_user_id: l.actor_user_id,
      actor_username: actor?.username || user.username,
      action: l.action,
      target_type: l.target_type,
      target_id: l.target_id,
      details: l.details || {},
      ip_address: l.ip_address,
      created_at: l.created_at,
    };
  });

  return NextResponse.json({ logs: formatted });
}
