/* ─── Domain types ─── */

export interface Room {
  id: string;
  code: string;
  created_at: string;
  expires_at: string;
  is_active: boolean;
}

export interface Participant {
  id: string;
  room_id: string;
  display_name: string;
  session_token_hash: string;
  joined_at: string;
  is_active: boolean;
}

export interface FileRecord {
  id: string;
  room_id: string;
  participant_id: string;
  original_name: string;
  sanitized_name: string;
  storage_path: string;
  mime_type: string;
  size: number;
  status: 'pending' | 'uploading' | 'completed' | 'failed';
  uploaded_at: string;
  uploader_name?: string;
}

export interface UploadSession {
  id: string;
  file_id: string;
  room_id: string;
  participant_id: string;
  upload_token: string;
  expires_at: string;
  created_at: string;
}

/* ─── API request / response types ─── */

export interface CreateRoomRequest {
  displayName?: string;
  codeType?: 'random' | 'custom';
  customCode?: string;
}

export interface CreateRoomResponse {
  room: Room;
  sessionToken: string;
  participant: { id: string; display_name: string };
}

export interface PresenceParticipant {
  id: string;
  display_name: string;
  online: boolean;
}

export interface JoinRoomRequest {
  code: string;
  displayName?: string;
}

export interface JoinRoomResponse {
  room: Room;
  sessionToken: string;
  participant: { id: string; display_name: string };
  files: FileRecord[];
  participants?: PresenceParticipant[];
}

export interface UploadInitRequest {
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export interface UploadInitResponse {
  file: FileRecord;
  signedUrl: string;
  token: string;
}

export interface UploadConfirmRequest {
  fileId: string;
}

export interface ApiError {
  error: string;
  code?: string;
}

/* ─── Realtime event types ─── */

export interface RealtimeFileEvent {
  type: 'file_added' | 'file_removed' | 'file_completed';
  file: FileRecord;
}

export interface RealtimeParticipantEvent {
  type: 'participant_joined' | 'participant_left';
  participant: { id: string; display_name: string };
}

/* ─── Component props ─── */

export interface RoomContextValue {
  room: Room;
  participant: Participant;
  files: FileRecord[];
  participants: { id: string; display_name: string; online: boolean }[];
  isExpired: boolean;
  uploadFile: (file: File) => Promise<void>;
  deleteFile: (fileId: string) => Promise<void>;
  downloadFile: (fileId: string, fileName: string) => Promise<void>;
  downloadAll: () => Promise<void>;
}

/* ─── Product 10B: Sharing & Access Control types ─── */

export type ShareRole = 'viewer' | 'editor';
export type DriveScope = 'mine' | 'shared' | 'team';

export interface AppUser {
  id: string;
  username: string;
  display_name: string;
  team_role: string;
  created_at?: string;
}

export interface FileShareRecord {
  id: string;
  file_id: string;
  shared_with_user_id: string;
  shared_with_username?: string;
  shared_with_display_name?: string;
  shared_by_user_id: string;
  shared_by_username?: string;
  role: ShareRole;
  revoked_at: string | null;
  created_at: string;
}

export interface PublicLinkRecord {
  id: string;
  file_id: string;
  token: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface DriveFile {
  id: string;
  owner_id: string;
  owner_username?: string;
  owner_display_name?: string;
  folder_id: string | null;
  is_team_file?: boolean;
  original_name: string;
  sanitized_name: string;
  storage_path: string;
  mime_type: string;
  size: number;
  notes: string;
  version: number;
  status: 'pending' | 'completed' | 'failed';
  created_at: string;
  updated_at: string;
  my_role?: 'owner' | ShareRole;
  shared_by?: string;
  shares?: FileShareRecord[];
  public_links?: PublicLinkRecord[];
}

export interface AuditLogRecord {
  id: string;
  actor_user_id: string | null;
  actor_username?: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, any>;
  ip_address: string | null;
  created_at: string;
}
