import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getCurrentUser } from '@/lib/security/user-auth';
import type { ApiError } from '@/types';

export async function GET(request: Request) {
  const currentUser = await getCurrentUser(request);
  if (!currentUser) {
    return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
  }

  const url = new URL(request.url);
  const query = (url.searchParams.get('q') || '').trim().toLowerCase();

  const supabase = getSupabaseAdmin();
  let dbQuery = supabase
    .from('app_users')
    .select('id, username, display_name, team_role')
    .neq('id', currentUser.id)
    .order('username', { ascending: true })
    .limit(20);

  if (query) {
    dbQuery = dbQuery.or(`username.ilike.%${query}%,display_name.ilike.%${query}%`);
  }

  const { data, error } = await dbQuery;
  if (error) {
    console.error('Error searching users:', error);
    return NextResponse.json<ApiError>({ error: 'Failed to search users.' }, { status: 500 });
  }

  return NextResponse.json({ users: data || [] });
}
