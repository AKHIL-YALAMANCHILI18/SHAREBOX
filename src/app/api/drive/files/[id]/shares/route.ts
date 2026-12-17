import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getCurrentUser, normalizeUsername, recordAuditLog } from '@/lib/security/user-auth';
import { getDriveFileAccess, isPublicLinkValid } from '@/lib/drive/permissions';
import { getClientIp } from '@/lib/security/rate-limit';
import type { ApiError, ShareRole } from '@/types';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** List active user shares and valid public links for a file (Owner only). */
export async function GET(request: Request, { params }: RouteParams) {
  const user = await getCurrentUser(request);
  if (!user) {
    return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
  }

  const { id } = await params;
  const supabase = getSupabaseAdmin();
  const access = await getDriveFileAccess(supabase, id, user.id);

  if (!access.file || !access.canManagePermissions) {
    return NextResponse.json<ApiError>({ error: 'Only the file owner can manage access.' }, { status: 403 });
  }

  const [{ data: shares }, { data: links }] = await Promise.all([
    supabase
      .from('file_shares')
      .select(
        `
        id, file_id, shared_with_user_id, shared_by_user_id, role, revoked_at, created_at,
        recipient:app_users!file_shares_shared_with_user_id_fkey(username, display_name)
      `
      )
      .eq('file_id', id)
      .is('revoked_at', null)
      .order('created_at', { ascending: false }),
    supabase
      .from('public_links')
      .select('id, file_id, token, expires_at, revoked_at, created_at')
      .eq('file_id', id)
      .is('revoked_at', null)
      .order('created_at', { ascending: false }),
  ]);

  const formattedShares = (shares || []).map((s: any) => {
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

  const validLinks = (links || []).filter((l: any) => isPublicLinkValid(l));

  return NextResponse.json({
    shares: formattedShares,
    publicLinks: validLinks,
  });
}

/** Share a file with another registered user as viewer or editor. */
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
      return NextResponse.json<ApiError>({ error: 'Only the file owner can share this file.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const targetUsername = normalizeUsername(body.username);
    const role = body.role as ShareRole;

    if (!targetUsername) {
      return NextResponse.json<ApiError>({ error: 'A valid target username is required.' }, { status: 400 });
    }

    if (role !== 'viewer' && role !== 'editor') {
      return NextResponse.json<ApiError>({ error: 'Role must be viewer or editor.' }, { status: 400 });
    }

    const { data: targetUser } = await supabase
      .from('app_users')
      .select('id, username, display_name')
      .ilike('username', targetUsername)
      .maybeSingle();

    if (!targetUser) {
      return NextResponse.json<ApiError>(
        { error: `User "${targetUsername}" was not found.` },
        { status: 404 }
      );
    }

    if (targetUser.id === user.id) {
      return NextResponse.json<ApiError>(
        { error: 'You already own this file.' },
        { status: 400 }
      );
    }

    // Check if an active share already exists; update role if so
    const { data: existingShare } = await supabase
      .from('file_shares')
      .select('id, role')
      .eq('file_id', id)
      .eq('shared_with_user_id', targetUser.id)
      .is('revoked_at', null)
      .maybeSingle();

    let savedShare;
    if (existingShare) {
      const { data: updated, error } = await supabase
        .from('file_shares')
        .update({ role })
        .eq('id', existingShare.id)
        .select()
        .single();
      if (error) throw error;
      savedShare = updated;
    } else {
      const { data: inserted, error } = await supabase
        .from('file_shares')
        .insert({
          file_id: id,
          shared_with_user_id: targetUser.id,
          shared_by_user_id: user.id,
          role,
        })
        .select()
        .single();
      if (error) throw error;
      savedShare = inserted;
    }

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: 'drive.share_granted',
      targetType: 'file_share',
      targetId: savedShare.id,
      details: {
        fileId: id,
        fileName: access.file.original_name,
        sharedWith: targetUser.username,
        role,
      },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json(
      {
        share: {
          ...savedShare,
          shared_with_username: targetUser.username,
          shared_with_display_name: targetUser.display_name,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('Error sharing file:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to share file.' }, { status: 500 });
  }
}
