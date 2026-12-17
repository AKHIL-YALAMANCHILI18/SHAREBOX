import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/security/user-auth';
import type { ApiError } from '@/types';

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) {
    return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
  }
  return NextResponse.json({ user });
}
