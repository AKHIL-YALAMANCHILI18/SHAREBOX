import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getStorageAdapter } from '@/lib/storage/supabase-storage';
import { isPublicLinkValid } from '@/lib/drive/permissions';
import { recordAuditLog } from '@/lib/security/user-auth';
import { getClientIp } from '@/lib/security/rate-limit';
import type { ApiError } from '@/types';

interface RouteParams {
  params: Promise<{ token: string }>;
}

/** Resolve a public link and issue a short-lived signed download URL unless revoked or expired (SA-03). */
export async function GET(request: Request, { params }: RouteParams) {
  try {
    const { token } = await params;
    if (!token || !/^[a-f0-9]{32,64}$/i.test(token)) {
      return NextResponse.json<ApiError>({ error: 'Invalid link token.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: link, error } = await supabase
      .from('public_links')
      .select(
        `
        id, file_id, token, expires_at, revoked_at, created_at,
        file:drive_files!public_links_file_id_fkey(
          id, original_name, storage_path, mime_type, size, status,
          owner:app_users!drive_files_owner_id_fkey(username, display_name)
        )
      `
      )
      .eq('token', token)
      .maybeSingle();

    if (error || !link) {
      return NextResponse.json<ApiError>({ error: 'Public link not found.' }, { status: 404 });
    }

    if (!isPublicLinkValid(link)) {
      return NextResponse.json<ApiError>(
        { error: link.revoked_at ? 'This public link has been revoked by the owner.' : 'This public link has expired (7-day limit).' },
        { status: 410 }
      );
    }

    const file = Array.isArray(link.file) ? link.file[0] : link.file;
    if (!file || file.status !== 'completed') {
      return NextResponse.json<ApiError>({ error: 'Shared file is no longer available.' }, { status: 404 });
    }

    const owner = Array.isArray(file.owner) ? file.owner[0] : file.owner;
    const storage = getStorageAdapter();
    const downloadUrl = await storage.createSignedDownloadUrl(file.storage_path, 300);

    await recordAuditLog(supabase, {
      actorUserId: null,
      action: 'public_link.accessed',
      targetType: 'public_link',
      targetId: link.id,
      details: { fileId: file.id, fileName: file.original_name },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({
      file: {
        id: file.id,
        name: file.original_name,
        mimeType: file.mime_type,
        size: Number(file.size),
        ownerName: owner?.display_name || owner?.username || 'SHAREBOX User',
      },
      expiresAt: link.expires_at,
      downloadUrl,
    });
  } catch (err) {
    console.error('Error accessing public link:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to load shared file.' }, { status: 500 });
  }
}
