import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import {
  getSessionToken,
  hashSessionToken,
} from '@/lib/security/session';
import { sanitizeDisplayName } from '@/lib/constants';
import { resolveRoomByCode } from '@/lib/rooms/lookup';
import { getCurrentUser } from '@/lib/security/user-auth';
import { RoomClient } from '@/components/room/room-client';
import { RoomAutoJoin } from '@/components/room/room-auto-join';
import { RoomExpired } from '@/components/room/room-expired';
import { RoomHeader } from '@/components/room/room-header';
import type { Room, Participant, FileRecord } from '@/types';

export const dynamic = 'force-dynamic';

interface RoomPageProps {
  params: Promise<{ code: string }>;
  searchParams?: Promise<{ name?: string }>;
}

export async function generateMetadata({ params }: RoomPageProps): Promise<Metadata> {
  const { code } = await params;
  return {
    title: `Room #${code}`,
    description: `Active file sharing room #${code}. Transfer files securely with real-time peer sync on SHAREBOX.`,
  };
}

export default async function RoomPage({ params, searchParams }: RoomPageProps) {
  const authUser = await getCurrentUser();
  const { code } = await params;

  if (!authUser) {
    redirect(`/?next=${encodeURIComponent(`/room/${code}`)}`);
  }

  const rawQueryName = (await searchParams)?.name;
  const requestedName = sanitizeDisplayName(rawQueryName);

  // Validate numeric room code format (6 digits, supporting legacy 8 digits)
  if (!code || !/^\d{6,8}$/.test(code)) {
    notFound();
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    console.error('Database connection error:', err);
    notFound();
  }

  // 1. Fetch active room from database (ignore older expired records when code is reused)
  let lookup;
  try {
    lookup = await resolveRoomByCode(supabase, code);
  } catch (err) {
    console.error('Error resolving room by code:', err);
    notFound();
  }

  if (lookup.status === 'not_found') {
    notFound();
  }

  const room = lookup.room;

  // 2. Check if room is expired or inactive (when no active replacement exists)
  if (lookup.status === 'expired' || !room.is_active || new Date(room.expires_at).getTime() <= Date.now()) {
    return (
      <div className="flex-1 flex flex-col bg-background">
        <RoomHeader room={room} participantCount={0} />
        <main className="container-tight py-12 flex-1">
          <RoomExpired />
        </main>
      </div>
    );
  }

  // 3. Resolve participant session
  let participant: Participant | null = null;
  const existingToken = await getSessionToken(code);

  if (existingToken) {
    const tokenHash = hashSessionToken(existingToken);
    const { data: partData } = await supabase
      .from('participants')
      .select('*')
      .eq('room_id', room.id)
      .eq('session_token_hash', tokenHash)
      .eq('is_active', true)
      .maybeSingle();

    if (partData) {
      participant = partData as Participant;
      // If user explicitly provided a new name and it differs, update it
      if (requestedName && participant.display_name !== requestedName) {
        await supabase
          .from('participants')
          .update({ display_name: requestedName })
          .eq('id', participant.id);
        participant.display_name = requestedName;
      }
    }
  }

  // If no existing active session for this room (e.g. joined via shared direct URL or stale expired cookie),
  // establish a fresh httpOnly session via the /join Route Handler.
  if (!participant) {
    return <RoomAutoJoin room={room} requestedName={requestedName} />;
  }

  // 4. Fetch existing files for room
  const { data: filesData } = await supabase
    .from('files')
    .select('*')
    .eq('room_id', room.id)
    .order('uploaded_at', { ascending: false });

  const files = (filesData || []) as FileRecord[];

  // 5. Fetch all active participants for room
  const { data: participantsData } = await supabase
    .from('participants')
    .select('id, display_name, is_active, joined_at')
    .eq('room_id', room.id)
    .eq('is_active', true)
    .order('joined_at', { ascending: true });

  const initialParticipants = (participantsData || []).map((p: any) => ({
    id: p.id,
    display_name: p.display_name,
    online: true,
  }));

  // Ensure current participant is always present
  if (participant && !initialParticipants.some((p) => p.id === participant.id)) {
    initialParticipants.push({
      id: participant.id,
      display_name: participant.display_name,
      online: true,
    });
  }

  return (
    <RoomClient
      initialRoom={room}
      initialParticipant={participant}
      initialFiles={files}
      initialParticipants={initialParticipants}
    />
  );
}
