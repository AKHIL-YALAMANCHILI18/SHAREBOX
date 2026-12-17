import type { SupabaseClient } from '@supabase/supabase-js';
import { PUBLIC_LINK_EXPIRY_DAYS, TEAM_FOLDER_SLUG } from '@/lib/constants';
import type { DriveFile, PublicLinkRecord, ShareRole } from '@/types';

export interface FileAccessResult {
  file: DriveFile | null;
  role: 'owner' | ShareRole | null;
  canView: boolean;
  canEdit: boolean;
  canManagePermissions: boolean;
  canDelete: boolean;
}

/** Compute strict 7-day expiration timestamp for public links (SA-03). */
export function computePublicLinkExpiry(fromMs: number = Date.now()): string {
  return new Date(fromMs + PUBLIC_LINK_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Verify a public link is neither revoked nor past its 7-day expiry. */
export function isPublicLinkValid(link: Pick<PublicLinkRecord, 'revoked_at' | 'expires_at'>): boolean {
  if (link.revoked_at) return false;
  return new Date(link.expires_at).getTime() > Date.now();
}

/** Resolve (or lazily initialize) the shared Customer Shifts Team folder (SA-04). */
export async function getOrCreateTeamFolder(supabase: SupabaseClient) {
  const { data: existing } = await supabase
    .from('drive_folders')
    .select('*')
    .eq('slug', TEAM_FOLDER_SLUG)
    .maybeSingle();

  if (existing) return existing;

  const { data: created, error } = await supabase
    .from('drive_folders')
    .insert({
      name: 'Customer Shifts Team',
      slug: TEAM_FOLDER_SLUG,
      is_shared_team: true,
    })
    .select()
    .single();

  if (error) throw error;
  return created;
}

/**
 * Evaluate a user's effective permissions for a DriveFile:
 * - Owner: full view, edit, share/revoke, delete
 * - Shared Editor or Team Folder Member: view & edit
 * - Shared Viewer: read-only view & download
 */
export async function getDriveFileAccess(
  supabase: SupabaseClient,
  fileId: string,
  userId: string
): Promise<FileAccessResult> {
  const { data: rawFile, error } = await supabase
    .from('drive_files')
    .select(
      `
      *,
      owner:app_users!drive_files_owner_id_fkey(id, username, display_name),
      folder:drive_folders!drive_files_folder_id_fkey(id, name, slug, is_shared_team)
    `
    )
    .eq('id', fileId)
    .maybeSingle();

  if (error || !rawFile) {
    return {
      file: null,
      role: null,
      canView: false,
      canEdit: false,
      canManagePermissions: false,
      canDelete: false,
    };
  }

  const folder = Array.isArray(rawFile.folder) ? rawFile.folder[0] : rawFile.folder;
  const owner = Array.isArray(rawFile.owner) ? rawFile.owner[0] : rawFile.owner;
  const isTeamFile = Boolean(folder?.is_shared_team);

  const file: DriveFile = {
    id: rawFile.id,
    owner_id: rawFile.owner_id,
    owner_username: owner?.username,
    owner_display_name: owner?.display_name,
    folder_id: rawFile.folder_id,
    is_team_file: isTeamFile,
    original_name: rawFile.original_name,
    sanitized_name: rawFile.sanitized_name,
    storage_path: rawFile.storage_path,
    mime_type: rawFile.mime_type,
    size: Number(rawFile.size),
    notes: rawFile.notes || '',
    version: Number(rawFile.version || 1),
    status: rawFile.status,
    created_at: rawFile.created_at,
    updated_at: rawFile.updated_at,
  };

  if (rawFile.owner_id === userId) {
    file.my_role = 'owner';
    return {
      file,
      role: 'owner',
      canView: true,
      canEdit: true,
      canManagePermissions: true,
      canDelete: true,
    };
  }

  // Check active user share
  const { data: share } = await supabase
    .from('file_shares')
    .select('id, role')
    .eq('file_id', fileId)
    .eq('shared_with_user_id', userId)
    .is('revoked_at', null)
    .maybeSingle();

  if (share) {
    const shareRole = share.role as ShareRole;
    file.my_role = shareRole;
    return {
      file,
      role: shareRole,
      canView: true,
      canEdit: shareRole === 'editor',
      canManagePermissions: false,
      canDelete: false,
    };
  }

  // Shared Team Folder (SA-04): all authenticated team members can view and edit team files
  if (isTeamFile) {
    file.my_role = 'editor';
    return {
      file,
      role: 'editor',
      canView: true,
      canEdit: true,
      canManagePermissions: false,
      canDelete: false,
    };
  }

  return {
    file: null,
    role: null,
    canView: false,
    canEdit: false,
    canManagePermissions: false,
    canDelete: false,
  };
}
