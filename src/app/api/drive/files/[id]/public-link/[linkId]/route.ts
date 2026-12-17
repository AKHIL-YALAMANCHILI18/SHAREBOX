import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getCurrentUser, recordAuditLog } from '@/lib/security/user-auth';
import { getDriveFileAccess } from '@/lib/drive/permissions';
import { getClientIp } from '@/lib/security/rate-limit';
import type { ApiError } from '@/types';

interface RouteParams {
  params: Promise<{ id: string; linkId: string }>;
}

/** Revoke a public link at any time (Owner only). */
export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id, linkId } = await params;
    const supabase = getSupabaseAdmin();
    const access = await getDriveFileAccess(supabase, id, user.id);

    if (!access.file || !access.canManagePermissions) {
      return NextResponse.json<ApiError>(
        { error: 'Only the file owner can revoke public links.' },
        { status: 403 }
      );
    }

    const { data: revoked, error } = await supabase
      .from('public_links')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', linkId)
      .eq('file_id', id)
      .is('revoked_at', null)
      .select()
      .maybeSingle();

    if (error) {
      return NextResponse.json<ApiError>({ error: 'Failed to revoke public link.' }, { status: 500 });
    }

    if (!revoked) {
      return NextResponse.json<ApiError>({ error: 'Active public link not found.' }, { status: 404 });
    }

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'drive.public_link_revoked',
      targetType: 'public_link',
      targetId: linkId,
      details: { fileId: id, fileName: access.file.original_name },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Error revoking public link:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to revoke public link.' }, { status: 500 });
  }
}
