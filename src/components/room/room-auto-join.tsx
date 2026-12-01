'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Spinner } from '@/components/ui/spinner';
import { Button } from '@/components/ui/button';
import { RoomHeader } from './room-header';
import type { Room } from '@/types';

export interface RoomAutoJoinProps {
  room: Room;
  requestedName?: string | null;
}

/**
 * Automatically establishes a valid httpOnly room session via the /join Route Handler
 * when a user opens /room/[code] directly (via shared link or with a stale cookie from
 * an expired previous room that shared the same code).
 */
export function RoomAutoJoin({ room, requestedName }: RoomAutoJoinProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function establishSession() {
      let displayName = requestedName || undefined;
      if (!displayName) {
        try {
          const saved = localStorage.getItem('sharebox_user_name');
          if (saved && saved.trim()) {
            displayName = saved.trim().slice(0, 50);
          }
        } catch {
          // Ignore storage errors
        }
      }

      try {
        const res = await fetch(`/api/rooms/${room.code}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to join room');
        }

        if (!cancelled) {
          router.refresh();
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to join room');
        }
      }
    }

    establishSession();

    return () => {
      cancelled = true;
    };
  }, [room.code, requestedName, router]);

  return (
    <div className="flex-1 flex flex-col bg-background">
      <RoomHeader room={room} participantCount={0} />
      <main className="container-tight py-16 flex-1 flex items-center justify-center">
        <div className="max-w-sm w-full text-center space-y-4 p-8 rounded-2xl border border-sb-border bg-surface shadow-card">
          {error ? (
            <>
              <p className="text-sm font-medium text-error">{error}</p>
              <Link href="/">
                <Button variant="secondary" fullWidth>
                  Back to Home
                </Button>
              </Link>
            </>
          ) : (
            <>
              <div className="flex justify-center text-accent">
                <Spinner size="lg" />
              </div>
              <p className="text-sm font-medium text-primary-text">Joining room #{room.code}...</p>
              <p className="text-xs text-secondary-text">Setting up your secure room session</p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
