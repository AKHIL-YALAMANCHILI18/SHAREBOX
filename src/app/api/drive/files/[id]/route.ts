import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getStorageAdapter } from '@/lib/storage/supabase-storage';
import { getCurrentUser, recordAuditLog } from '@/lib/security/user-auth';
import { getDriveFileAccess } from '@/lib/drive/permissions';
import { sanitizeFilename } from '@/lib/security/sanitize';
import { getClientIp } from '@/lib/security/rate-limit';
import type { ApiError } from '@/types';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Generate signed download URL for owner, viewer, editor, or team member. */
export async function GET(request: Request, { params }: RouteParams) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id } = await params;
    const supabase = getSupabaseAdmin();
    const access = await getDriveFileAccess(supabase, id, user.id);

    if (!access.file || !access.canView) {
      return NextResponse.json<ApiError>(
        { error: 'You do not have access to this file.' },
        { status: 403 }
      );
    }

    const storage = getStorageAdapter();
    const downloadUrl = await storage.createSignedDownloadUrl(access.file.storage_path, 300);

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'drive.download',
      targetType: 'drive_file',
      targetId: id,
      details: { role: access.role, fileName: access.file.original_name },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({
      downloadUrl,
      fileName: access.file.original_name,
      mimeType: access.file.mime_type,
      size: access.file.size,
      role: access.role,
    });
  } catch (err) {
    console.error('Error downloading drive file:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to prepare download.' }, { status: 500 });
  }
}

/** Edit file metadata/notes (Owner, Editor share, or Team member ONLY — blocked for Viewers). */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id } = await params;
    const supabase = getSupabaseAdmin();
    const access = await getDriveFileAccess(supabase, id, user.id);

    if (!access.file) {
      return NextResponse.json<ApiError>({ error: 'File not found or access denied.' }, { status: 404 });
    }

    if (!access.canEdit) {
      await recordAuditLog(supabase, {
        actorUserId: user.id,
        action: 'drive.edit_denied',
        targetType: 'drive_file',
        targetId: id,
        details: { role: access.role },
        ipAddress: getClientIp(request),
      });
      return NextResponse.json<ApiError>(
        { error: 'Viewers cannot modify files. Editor permission is required.' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
      version: access.file.version + 1,
    };

    if (typeof body.name === 'string' && body.name.trim()) {
      const cleanName = body.name.trim().slice(0, 255);
      updates.original_name = cleanName;
      updates.sanitized_name = sanitizeFilename(cleanName);
    }

    if (typeof body.notes === 'string') {
      updates.notes = body.notes.trim().slice(0, 500);
    }

    const { data: updated, error } = await supabase
      .from('drive_files')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error || !updated) {
      return NextResponse.json<ApiError>({ error: 'Failed to update file.' }, { status: 500 });
    }

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'drive.file_edited',
      targetType: 'drive_file',
      targetId: id,
      details: { role: access.role, version: updated.version, name: updated.original_name },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({ file: updated });
  } catch (err) {
    console.error('Error updating drive file:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to update file.' }, { status: 500 });
  }
}

/** Delete file & storage object (Owner only). */
export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id } = await params;
    const supabase = getSupabaseAdmin();
    const access = await getDriveFileAccess(supabase, id, user.id);

    if (!access.file || !access.canDelete) {
      return NextResponse.json<ApiError>(
        { error: 'Only the file owner can delete this file.' },
        { status: 403 }
      );
    }

    const storage = getStorageAdapter();
    try {
      await storage.deleteFile(access.file.storage_path);
    } catch (storageErr) {
      console.warn('Storage delete warning:', storageErr);
    }

    const { error } = await supabase.from('drive_files').delete().eq('id', id);
    if (error) {
      return NextResponse.json<ApiError>({ error: 'Failed to delete file.' }, { status: 500 });
    }

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'drive.file_deleted',
      targetType: 'drive_file',
      targetId: id,
      details: { fileName: access.file.original_name },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Error deleting drive file:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to delete file.' }, { status: 500 });
  }
}
