import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getStorageAdapter } from '@/lib/storage/supabase-storage';
import { getCurrentUser, recordAuditLog } from '@/lib/security/user-auth';
import { getOrCreateTeamFolder, isPublicLinkValid } from '@/lib/drive/permissions';
import { sanitizeFilename, validateFileSize, validateMimeType } from '@/lib/security/sanitize';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { generateId } from '@/lib/security/hash';
import { MAX_FILE_SIZE, RATE_LIMITS } from '@/lib/constants';
import type { ApiError, DriveFile, DriveScope } from '@/types';

export async function GET(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const url = new URL(request.url);
    const scope = (url.searchParams.get('scope') || 'mine') as DriveScope;
    const supabase = getSupabaseAdmin();

    if (scope === 'shared') {
      // Files shared directly with this user (active, non-revoked)
      const { data: shares, error } = await supabase
        .from('file_shares')
        .select(
          `
          id,
          role,
          created_at,
          sharer:app_users!file_shares_shared_by_user_id_fkey(username, display_name),
          file:drive_files!file_shares_file_id_fkey(
            *,
            owner:app_users!drive_files_owner_id_fkey(username, display_name)
          )
        `
        )
        .eq('shared_with_user_id', user.id)
        .is('revoked_at', null)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error listing shared files:', error);
        return NextResponse.json<ApiError>({ error: 'Failed to load shared files.' }, { status: 500 });
      }

      const files: DriveFile[] = (shares || [])
        .map((row: any) => {
          const f = Array.isArray(row.file) ? row.file[0] : row.file;
          if (!f || f.status !== 'completed') return null;
          const owner = Array.isArray(f.owner) ? f.owner[0] : f.owner;
          const sharer = Array.isArray(row.sharer) ? row.sharer[0] : row.sharer;
          return {
            id: f.id,
            owner_id: f.owner_id,
            owner_username: owner?.username,
            owner_display_name: owner?.display_name,
            folder_id: f.folder_id,
            original_name: f.original_name,
            sanitized_name: f.sanitized_name,
            storage_path: f.storage_path,
            mime_type: f.mime_type,
            size: Number(f.size),
            notes: f.notes || '',
            version: Number(f.version || 1),
            status: f.status,
            created_at: f.created_at,
            updated_at: f.updated_at,
            my_role: row.role,
            shared_by: sharer?.display_name || sharer?.username || owner?.display_name,
          } as DriveFile;
        })
        .filter((f): f is DriveFile => f !== null);

      return NextResponse.json({ files });
    }

    if (scope === 'team') {
      // Shared Customer Shifts Team folder (SA-04)
      const teamFolder = await getOrCreateTeamFolder(supabase);
      const { data: teamFiles, error } = await supabase
        .from('drive_files')
        .select(
          `
          *,
          owner:app_users!drive_files_owner_id_fkey(username, display_name)
        `
        )
        .eq('folder_id', teamFolder.id)
        .eq('status', 'completed')
        .order('updated_at', { ascending: false });

      if (error) {
        console.error('Error listing team files:', error);
        return NextResponse.json<ApiError>({ error: 'Failed to load team folder.' }, { status: 500 });
      }

      const files: DriveFile[] = (teamFiles || []).map((f: any) => {
        const owner = Array.isArray(f.owner) ? f.owner[0] : f.owner;
        return {
          id: f.id,
          owner_id: f.owner_id,
          owner_username: owner?.username,
          owner_display_name: owner?.display_name,
          folder_id: f.folder_id,
          is_team_file: true,
          original_name: f.original_name,
          sanitized_name: f.sanitized_name,
          storage_path: f.storage_path,
          mime_type: f.mime_type,
          size: Number(f.size),
          notes: f.notes || '',
          version: Number(f.version || 1),
          status: f.status,
          created_at: f.created_at,
          updated_at: f.updated_at,
          my_role: f.owner_id === user.id ? 'owner' : 'editor',
        };
      });

      return NextResponse.json({ files, folder: teamFolder });
    }

    // Default: 'mine' (personal files owned by current user, excluding team folder unless owned, actually include all user's files or personal files)
    const { data: ownFiles, error } = await supabase
      .from('drive_files')
      .select(
        `
        *,
        folder:drive_folders!drive_files_folder_id_fkey(id, name, slug, is_shared_team),
        shares:file_shares(
          id, file_id, shared_with_user_id, shared_by_user_id, role, revoked_at, created_at,
          recipient:app_users!file_shares_shared_with_user_id_fkey(username, display_name)
        ),
        links:public_links(id, file_id, token, expires_at, revoked_at, created_at)
      `
      )
      .eq('owner_id', user.id)
      .eq('status', 'completed')
      .order('updated_at', { ascending: false });

    if (error) {
      console.error('Error listing own files:', error);
      return NextResponse.json<ApiError>({ error: 'Failed to load files.' }, { status: 500 });
    }

    const files: DriveFile[] = (ownFiles || []).map((f: any) => {
      const folder = Array.isArray(f.folder) ? f.folder[0] : f.folder;
      const activeShares = (f.shares || [])
        .filter((s: any) => !s.revoked_at)
        .map((s: any) => {
          const recipient = Array.isArray(s.recipient) ? s.recipient[0] : s.recipient;
          return {
            id: s.id,
            file_id: s.file_id,
            shared_with_user_id: s.shared_with_user_id,
            shared_with_username: recipient?.username,
            shared_with_display_name: recipient?.display_name,
            shared_by_user_id: s.shared_by_user_id,
            role: s.role,
            revoked_at: s.revoked_at,
            created_at: s.created_at,
          };
        });

      const activeLinks = (f.links || []).filter((l: any) => isPublicLinkValid(l));

      return {
        id: f.id,
        owner_id: f.owner_id,
        owner_username: user.username,
        owner_display_name: user.display_name,
        folder_id: f.folder_id,
        is_team_file: Boolean(folder?.is_shared_team),
        original_name: f.original_name,
        sanitized_name: f.sanitized_name,
        storage_path: f.storage_path,
        mime_type: f.mime_type,
        size: Number(f.size),
        notes: f.notes || '',
        version: Number(f.version || 1),
        status: f.status,
        created_at: f.created_at,
        updated_at: f.updated_at,
        my_role: 'owner',
        shares: activeShares,
        public_links: activeLinks,
      };
    });

    return NextResponse.json({ files });
  } catch (err) {
    console.error('Unhandled error in GET /api/drive/files:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to load files.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const ip = getClientIp(request);
    const rate = checkRateLimit(`drive_upload:${user.id}`, RATE_LIMITS.uploadFile);
    if (!rate.allowed) {
      return NextResponse.json<ApiError>(
        { error: 'Upload rate limit reached. Please wait a moment.' },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || !body.fileName || typeof body.fileName !== 'string') {
      return NextResponse.json<ApiError>({ error: 'Valid fileName is required.' }, { status: 400 });
    }

    if (!validateFileSize(body.fileSize, MAX_FILE_SIZE)) {
      return NextResponse.json<ApiError>(
        { error: `File size must be between 1 byte and ${MAX_FILE_SIZE / (1024 * 1024)} MB.` },
        { status: 400 }
      );
    }

    const sanitizedName = sanitizeFilename(body.fileName);
    const mimeType = validateMimeType(body.mimeType || 'application/octet-stream');
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
    const isTeamTarget = body.target === 'team';

    const supabase = getSupabaseAdmin();
    let folderId: string | null = null;
    if (isTeamTarget) {
      const teamFolder = await getOrCreateTeamFolder(supabase);
      folderId = teamFolder.id;
    }

    const fileId = generateId();
    const storagePath = `drive/${user.id}/${fileId}/${sanitizedName}`;

    const { data: fileRow, error: insertError } = await supabase
      .from('drive_files')
      .insert({
        id: fileId,
        owner_id: user.id,
        folder_id: folderId,
        original_name: body.fileName.trim().slice(0, 255),
        sanitized_name: sanitizedName,
        storage_path: storagePath,
        mime_type: mimeType,
        size: body.fileSize,
        notes,
        version: 1,
        status: 'pending',
      })
      .select()
      .single();

    if (insertError || !fileRow) {
      console.error('Drive file insert error:', insertError);
      return NextResponse.json<ApiError>({ error: 'Failed to create file record.' }, { status: 500 });
    }

    const storage = getStorageAdapter();
    const upload = await storage.createSignedUploadUrl(storagePath);

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: isTeamTarget ? 'team_folder.upload_init' : 'drive.upload_init',
      targetType: 'drive_file',
      targetId: fileId,
      details: { fileName: sanitizedName, size: body.fileSize, isTeamTarget },
      ipAddress: ip,
    });

    return NextResponse.json(
      {
        file: fileRow,
        signedUrl: upload.signedUrl,
        token: upload.token,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('Unhandled error in POST /api/drive/files:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to initiate upload.' }, { status: 500 });
  }
}
