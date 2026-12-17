import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getCurrentUser, recordAuditLog } from '@/lib/security/user-auth';
import { computePublicLinkExpiry, getDriveFileAccess } from '@/lib/drive/permissions';
import { getClientIp } from '@/lib/security/rate-limit';
import { PUBLIC_LINK_EXPIRY_DAYS } from '@/lib/constants';
import type { ApiError } from '@/types';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Create a public link for a file with strict 7-day automatic expiration (SA-03). */
export async function POST(request: Request, { params }: RouteParams) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id } = await params;
    const supabase = getSupabaseAdmin();
    const access = await getDriveFileAccess(supabase, id, user.id);

    if (!access.file || !access.canManagePermissions) {
      return NextResponse.json<ApiError>(
        { error: 'Only the file owner can create public links.' },
        { status: 403 }
      );
    }

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = computePublicLinkExpiry();

    const { data: link, error } = await supabase
      .from('public_links')
      .insert({
        file_id: id,
        created_by_user_id: user.id,
        token,
        expires_at: expiresAt,
      })
      .select('id, file_id, token, expires_at, revoked_at, created_at')
      .single();

    if (error || !link) {
      console.error('Public link insert error:', error);
      return NextResponse.json<ApiError>({ error: 'Failed to create public link.' }, { status: 500 });
    }

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'drive.public_link_created',
      targetType: 'public_link',
      targetId: link.id,
      details: {
        fileId: id,
        fileName: access.file.original_name,
        expiryDays: PUBLIC_LINK_EXPIRY_DAYS,
        expiresAt,
      },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({ link }, { status: 201 });
  } catch (err) {
    console.error('Error creating public link:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to create public link.' }, { status: 500 });
  }
}
