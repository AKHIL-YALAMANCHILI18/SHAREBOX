import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { getCurrentUser, recordAuditLog } from '@/lib/security/user-auth';
import { getDriveFileAccess } from '@/lib/drive/permissions';
import { getClientIp } from '@/lib/security/rate-limit';
import type { ApiError } from '@/types';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json<ApiError>({ error: 'Authentication required.' }, { status: 401 });
    }

    const { id } = await params;
    const supabase = getSupabaseAdmin();
    const access = await getDriveFileAccess(supabase, id, user.id);

    if (!access.file || !access.canEdit) {
      return NextResponse.json<ApiError>({ error: 'Forbidden or file not found.' }, { status: 403 });
    }

    const { data: updated, error } = await supabase
      .from('drive_files')
      .update({
        status: 'completed',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error || !updated) {
      return NextResponse.json<ApiError>({ error: 'Failed to confirm upload.' }, { status: 500 });
    }

    await recordAuditLog(supabase, {
      actorUserId: user.id,
      action: access.file.is_team_file ? 'team_folder.file_added' : 'drive.upload_completed',
      targetType: 'drive_file',
      targetId: id,
      details: { fileName: updated.original_name },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({ file: updated });
  } catch (err) {
    console.error('Error confirming drive file:', err);
    return NextResponse.json<ApiError>({ error: 'Failed to confirm upload.' }, { status: 500 });
  }
}
