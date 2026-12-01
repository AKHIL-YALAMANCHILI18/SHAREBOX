import type { SupabaseClient } from '@supabase/supabase-js';
import type { Room } from '@/types';

export type RoomLookupResult =
  | { status: 'active'; room: Room }
  | { status: 'expired'; room: Room }
  | { status: 'not_found'; room: null };

/**
 * Resolves a room by its numeric code, always prioritizing the currently active,
 * non-expired room. Expired or inactive historical records never shadow a newly
 * created room reusing the same code.
 */
export async function resolveRoomByCode(
  supabase: SupabaseClient,
  code: string
): Promise<RoomLookupResult> {
  const nowIso = new Date().toISOString();

  // 1. Always look up the currently active, non-expired room for this code
  const { data: activeRoom, error: activeError } = await supabase
    .from('rooms')
    .select('*')
    .eq('code', code)
    .eq('is_active', true)
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (activeError) {
    throw activeError;
  }

  if (activeRoom) {
    return { status: 'active', room: activeRoom as Room };
  }

  // 2. If no active non-expired room exists, check if a historical expired/inactive record exists
  const { data: latestRoom, error: latestError } = await supabase
    .from('rooms')
    .select('*')
    .eq('code', code)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestError) {
    throw latestError;
  }

  if (latestRoom) {
    return { status: 'expired', room: latestRoom as Room };
  }

  return { status: 'not_found', room: null };
}

/**
 * Safely deactivates an expired room and its active participants/upload sessions
 * so its code can be reclaimed immediately without waiting for the cleanup cron.
 */
export async function deactivateExpiredRoom(
  supabase: SupabaseClient,
  roomId: string
): Promise<void> {
  await supabase
    .from('rooms')
    .update({ is_active: false })
    .eq('id', roomId);

  await supabase
    .from('participants')
    .update({ is_active: false })
    .eq('room_id', roomId);

  await supabase
    .from('upload_sessions')
    .delete()
    .eq('room_id', roomId);
}
