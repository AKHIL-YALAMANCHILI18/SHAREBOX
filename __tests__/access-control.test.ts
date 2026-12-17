/**
 * @jest-environment node
 */
import { hashPassword, verifyPassword, normalizeUsername } from '@/lib/security/user-auth';
import { computePublicLinkExpiry, isPublicLinkValid } from '@/lib/drive/permissions';
import { POST as registerUser } from '@/app/api/auth/register/route';
import { POST as loginUser } from '@/app/api/auth/login/route';
import { GET as listDriveFiles, POST as initDriveUpload } from '@/app/api/drive/files/route';
import { POST as confirmDriveUpload } from '@/app/api/drive/files/[id]/confirm/route';
import {
  GET as downloadDriveFile,
  PATCH as editDriveFile,
  DELETE as deleteDriveFile,
} from '@/app/api/drive/files/[id]/route';
import { POST as shareFileWithUser, GET as getFilePermissions } from '@/app/api/drive/files/[id]/shares/route';
import { DELETE as revokeUserShare } from '@/app/api/drive/files/[id]/shares/[shareId]/route';
import { POST as createPublicLink } from '@/app/api/drive/files/[id]/public-link/route';
import { DELETE as revokePublicLink } from '@/app/api/drive/files/[id]/public-link/[linkId]/route';
import { GET as accessPublicLink } from '@/app/api/public-links/[token]/route';
import { GET as getAuditLogs } from '@/app/api/drive/audit/route';

interface Row {
  [key: string]: any;
}

class InMemorySupabaseQuery {
  private table: string;
  private db: Record<string, Row[]>;
  private filters: ((r: Row) => boolean)[] = [];
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private payload: any = null;
  private orderField: string | null = null;
  private orderAsc = true;
  private limitNum: number | null = null;

  constructor(table: string, db: Record<string, Row[]>) {
    this.table = table;
    this.db = db;
  }

  select(_cols?: string) {
    if (this.op !== 'insert' && this.op !== 'update') {
      this.op = 'select';
    }
    return this;
  }

  insert(data: Row) {
    this.op = 'insert';
    this.payload = data;
    return this;
  }

  update(data: Row) {
    this.op = 'update';
    this.payload = data;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(field: string, val: any) {
    this.filters.push((r) => r[field] === val);
    return this;
  }

  neq(field: string, val: any) {
    this.filters.push((r) => r[field] !== val);
    return this;
  }

  ilike(field: string, val: string) {
    const clean = val.replace(/%/g, '').toLowerCase();
    this.filters.push((r) => String(r[field] || '').toLowerCase().includes(clean));
    return this;
  }

  is(field: string, val: any) {
    this.filters.push((r) => (val === null ? r[field] === null || r[field] === undefined : r[field] === val));
    return this;
  }

  gt(field: string, val: any) {
    this.filters.push((r) => r[field] > val);
    return this;
  }

  or(_expr: string) {
    return this;
  }

  order(field: string, opts?: { ascending?: boolean }) {
    this.orderField = field;
    this.orderAsc = opts?.ascending ?? true;
    return this;
  }

  limit(n: number) {
    this.limitNum = n;
    return this;
  }

  private hydrateRow(row: Row): Row {
    if (this.table === 'auth_sessions') {
      const user = (this.db.app_users || []).find((u) => u.id === row.user_id) || null;
      return { ...row, app_users: user };
    }
    if (this.table === 'drive_files') {
      const owner = (this.db.app_users || []).find((u) => u.id === row.owner_id) || null;
      const folder = (this.db.drive_folders || []).find((f) => f.id === row.folder_id) || null;
      const shares = (this.db.file_shares || [])
        .filter((s) => s.file_id === row.id)
        .map((s) => ({
          ...s,
          recipient: (this.db.app_users || []).find((u) => u.id === s.shared_with_user_id) || null,
        }));
      const links = (this.db.public_links || []).filter((l) => l.file_id === row.id);
      return { ...row, owner, folder, shares, links };
    }
    if (this.table === 'file_shares') {
      const recipient = (this.db.app_users || []).find((u) => u.id === row.shared_with_user_id) || null;
      const sharer = (this.db.app_users || []).find((u) => u.id === row.shared_by_user_id) || null;
      const rawFile = (this.db.drive_files || []).find((f) => f.id === row.file_id) || null;
      const file = rawFile
        ? {
            ...rawFile,
            owner: (this.db.app_users || []).find((u) => u.id === rawFile.owner_id) || null,
          }
        : null;
      return { ...row, recipient, sharer, file };
    }
    if (this.table === 'public_links') {
      const rawFile = (this.db.drive_files || []).find((f) => f.id === row.file_id) || null;
      const file = rawFile
        ? {
            ...rawFile,
            owner: (this.db.app_users || []).find((u) => u.id === rawFile.owner_id) || null,
          }
        : null;
      return { ...row, file };
    }
    if (this.table === 'audit_logs') {
      const actor = (this.db.app_users || []).find((u) => u.id === row.actor_user_id) || null;
      return { ...row, actor };
    }
    return row;
  }

  private exec(): { data: Row[]; error: any } {
    const rows = this.db[this.table] || [];

    if (this.op === 'insert') {
      const newRow: Row = {
        id: this.payload.id || `${this.table}-${rows.length + 1}`,
        created_at: this.payload.created_at || new Date().toISOString(),
        updated_at: this.payload.updated_at || new Date().toISOString(),
        revoked_at: null,
        ...this.payload,
      };
      rows.push(newRow);
      return { data: [this.hydrateRow(newRow)], error: null };
    }

    if (this.op === 'update') {
      const matched = rows.filter((r) => this.filters.every((fn) => fn(r)));
      matched.forEach((r) => Object.assign(r, this.payload));
      return { data: matched.map((r) => this.hydrateRow(r)), error: null };
    }

    if (this.op === 'delete') {
      this.db[this.table] = rows.filter((r) => !this.filters.every((fn) => fn(r)));
      return { data: [], error: null };
    }

    let result = rows.filter((r) => this.filters.every((fn) => fn(r)));
    if (this.orderField) {
      const f = this.orderField;
      result = [...result].sort((a, b) => {
        if (a[f] < b[f]) return this.orderAsc ? -1 : 1;
        if (a[f] > b[f]) return this.orderAsc ? 1 : -1;
        return 0;
      });
    }
    if (this.limitNum !== null) {
      result = result.slice(0, this.limitNum);
    }

    return { data: result.map((r) => this.hydrateRow(r)), error: null };
  }

  async single() {
    const { data, error } = this.exec();
    if (error) return { data: null, error };
    if (data.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'Not single row' } };
    return { data: data[0], error: null };
  }

  async maybeSingle() {
    const { data, error } = this.exec();
    if (error) return { data: null, error };
    return { data: data[0] ?? null, error: null };
  }

  then(resolve: any, reject?: any) {
    return Promise.resolve(this.exec()).then(resolve, reject);
  }
}

let testDb: Record<string, Row[]> = {};
let authCookieJar = '';

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => new InMemorySupabaseQuery(table, testDb),
  }),
}));

jest.mock('@/lib/storage/supabase-storage', () => ({
  getStorageAdapter: () => ({
    createSignedUploadUrl: jest.fn(async (path: string) => ({
      signedUrl: `https://storage.mock/upload/${path}`,
      token: 'mock-upload-token',
      path,
    })),
    createSignedDownloadUrl: jest.fn(async (path: string) => `https://storage.mock/download/${path}`),
    deleteFile: jest.fn(async () => {}),
    deleteFiles: jest.fn(async () => {}),
  }),
}));

jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      if (name === 'sb_auth_session' && authCookieJar) {
        return { value: authCookieJar };
      }
      return undefined;
    },
    set: (_name: string, val: string) => {
      authCookieJar = val;
    },
    delete: () => {
      authCookieJar = '';
    },
  }),
}));

describe('Product 10B: Sharing & Access Control (SA-01 – SA-04)', () => {
  beforeEach(() => {
    authCookieJar = '';
    testDb = {
      app_users: [],
      auth_sessions: [],
      drive_folders: [
        {
          id: 'folder-team-1',
          name: 'Customer Shifts Team',
          slug: 'customer-shifts-team',
          is_shared_team: true,
        },
      ],
      drive_files: [],
      file_shares: [],
      public_links: [],
      audit_logs: [],
    };
  });

  test('SA-01 / SA-02: hashes passwords securely with scrypt and enforces username/password login', async () => {
    const hash = hashPassword('MySecretPass123');
    expect(hash).toContain(':');
    expect(verifyPassword('MySecretPass123', hash)).toBe(true);
    expect(verifyPassword('WrongPassword', hash)).toBe(false);
    expect(normalizeUsername('  Akhil.Y  ')).toBe('akhil.y');
    expect(normalizeUsername('a')).toBeNull();

    // Unauthenticated access to Drive files is rejected (401)
    const unauthRes = await listDriveFiles(new Request('http://localhost/api/drive/files?scope=mine'));
    expect(unauthRes.status).toBe(401);

    // Register user
    const regRes = await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.1.1.1' },
        body: JSON.stringify({ username: 'akhil', password: 'Password123', displayName: 'Akhil Y' }),
      })
    );
    expect(regRes.status).toBe(201);
    const regData = await regRes.json();
    expect(regData.user.username).toBe('akhil');

    // Wrong password rejected (401)
    const badLogin = await loginUser(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.1.1.2' },
        body: JSON.stringify({ username: 'akhil', password: 'wrong' }),
      })
    );
    expect(badLogin.status).toBe(401);

    // Valid password succeeds (200)
    const okLogin = await loginUser(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.1.1.3' },
        body: JSON.stringify({ username: 'akhil', password: 'Password123' }),
      })
    );
    expect(okLogin.status).toBe(200);
  });

  test('Base Requirements: Viewer vs Editor permissions, Shared with me view, and Access Revocation', async () => {
    // Register Owner (alice), Viewer (bob), Editor (carol)
    await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '2.2.2.1' },
        body: JSON.stringify({ username: 'alice', password: 'Password123', displayName: 'Alice' }),
      })
    );
    const aliceToken = authCookieJar;

    await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '2.2.2.2' },
        body: JSON.stringify({ username: 'bob', password: 'Password123', displayName: 'Bob' }),
      })
    );
    const bobToken = authCookieJar;

    await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '2.2.2.3' },
        body: JSON.stringify({ username: 'carol', password: 'Password123', displayName: 'Carol' }),
      })
    );
    const carolToken = authCookieJar;

    // Switch back to Alice to upload and share a file
    authCookieJar = aliceToken;
    const uploadRes = await initDriveUpload(
      new Request('http://localhost/api/drive/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'shift-roster.xlsx', fileSize: 2048, mimeType: 'application/vnd.ms-excel' }),
      })
    );
    expect(uploadRes.status).toBe(201);
    const { file } = await uploadRes.json();

    await confirmDriveUpload(new Request(`http://localhost/api/drive/files/${file.id}/confirm`, { method: 'POST' }), {
      params: Promise.resolve({ id: file.id }),
    });

    // Share with Bob as Viewer and Carol as Editor
    const shareBob = await shareFileWithUser(
      new Request(`http://localhost/api/drive/files/${file.id}/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bob', role: 'viewer' }),
      }),
      { params: Promise.resolve({ id: file.id }) }
    );
    expect(shareBob.status).toBe(201);
    const bobShareData = await shareBob.json();

    const shareCarol = await shareFileWithUser(
      new Request(`http://localhost/api/drive/files/${file.id}/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'carol', role: 'editor' }),
      }),
      { params: Promise.resolve({ id: file.id }) }
    );
    expect(shareCarol.status).toBe(201);

    // Bob (Viewer): sees file in Shared with me, can download, CANNOT edit (403) or delete (403)
    authCookieJar = bobToken;
    const bobSharedRes = await listDriveFiles(new Request('http://localhost/api/drive/files?scope=shared'));
    const bobSharedData = await bobSharedRes.json();
    expect(bobSharedData.files).toHaveLength(1);
    expect(bobSharedData.files[0].my_role).toBe('viewer');

    const bobDl = await downloadDriveFile(new Request(`http://localhost/api/drive/files/${file.id}`), {
      params: Promise.resolve({ id: file.id }),
    });
    expect(bobDl.status).toBe(200);

    const bobEdit = await editDriveFile(
      new Request(`http://localhost/api/drive/files/${file.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Unauthorized edit attempt' }),
      }),
      { params: Promise.resolve({ id: file.id }) }
    );
    expect(bobEdit.status).toBe(403);

    const bobDel = await deleteDriveFile(new Request(`http://localhost/api/drive/files/${file.id}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: file.id }),
    });
    expect(bobDel.status).toBe(403);

    // Carol (Editor): sees file in Shared with me as editor, CAN edit (200), CANNOT delete (403)
    authCookieJar = carolToken;
    const carolSharedRes = await listDriveFiles(new Request('http://localhost/api/drive/files?scope=shared'));
    const carolSharedData = await carolSharedRes.json();
    expect(carolSharedData.files[0].my_role).toBe('editor');

    const carolEdit = await editDriveFile(
      new Request(`http://localhost/api/drive/files/${file.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Updated shift roster by Carol' }),
      }),
      { params: Promise.resolve({ id: file.id }) }
    );
    expect(carolEdit.status).toBe(200);
    const carolEdited = await carolEdit.json();
    expect(carolEdited.file.notes).toBe('Updated shift roster by Carol');
    expect(carolEdited.file.version).toBe(2);

    // Alice revokes Bob's access anytime
    authCookieJar = aliceToken;
    const revokeRes = await revokeUserShare(
      new Request(`http://localhost/api/drive/files/${file.id}/shares/${bobShareData.share.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: file.id, shareId: bobShareData.share.id }) }
    );
    expect(revokeRes.status).toBe(200);

    // Bob immediately loses access
    authCookieJar = bobToken;
    const bobSharedAfter = await (await listDriveFiles(new Request('http://localhost/api/drive/files?scope=shared'))).json();
    expect(bobSharedAfter.files).toHaveLength(0);

    const bobDlAfter = await downloadDriveFile(new Request(`http://localhost/api/drive/files/${file.id}`), {
      params: Promise.resolve({ id: file.id }),
    });
    expect(bobDlAfter.status).toBe(403);
  });

  test('SA-03: Public links expire automatically after 7 days and can be revoked anytime', async () => {
    // 7-day expiry calculation check
    const baseMs = Date.UTC(2026, 11, 17, 10, 0, 0);
    const expIso = computePublicLinkExpiry(baseMs);
    const diffDays = (new Date(expIso).getTime() - baseMs) / (1000 * 60 * 60 * 24);
    expect(diffDays).toBe(7);
    expect(isPublicLinkValid({ revoked_at: null, expires_at: new Date(Date.now() + 86400000).toISOString() })).toBe(true);
    expect(isPublicLinkValid({ revoked_at: null, expires_at: new Date(Date.now() - 1000).toISOString() })).toBe(false);
    expect(isPublicLinkValid({ revoked_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString() })).toBe(false);

    // Register owner & upload file
    await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '3.3.3.1' },
        body: JSON.stringify({ username: 'linkowner', password: 'Password123' }),
      })
    );
    const ownerToken = authCookieJar;

    const up = await (
      await initDriveUpload(
        new Request('http://localhost/api/drive/files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: 'public-handbook.pdf', fileSize: 4096, mimeType: 'application/pdf' }),
        })
      )
    ).json();
    await confirmDriveUpload(new Request(`http://localhost/api/drive/files/${up.file.id}/confirm`, { method: 'POST' }), {
      params: Promise.resolve({ id: up.file.id }),
    });

    // Create 7-day public link
    const linkRes = await createPublicLink(
      new Request(`http://localhost/api/drive/files/${up.file.id}/public-link`, { method: 'POST' }),
      { params: Promise.resolve({ id: up.file.id }) }
    );
    expect(linkRes.status).toBe(201);
    const { link } = await linkRes.json();

    const hoursRemaining = (new Date(link.expires_at).getTime() - Date.now()) / (1000 * 60 * 60);
    expect(hoursRemaining).toBeGreaterThan(167);
    expect(hoursRemaining).toBeLessThanOrEqual(168.1);

    // Public user (no auth cookie) can download via public link while valid
    authCookieJar = '';
    const pubGet = await accessPublicLink(new Request(`http://localhost/api/public-links/${link.token}`), {
      params: Promise.resolve({ token: link.token }),
    });
    expect(pubGet.status).toBe(200);
    const pubData = await pubGet.json();
    expect(pubData.downloadUrl).toContain('https://storage.mock/download/');

    // Simulate >7 days passing -> returns 410 Gone
    const linkRow = testDb.public_links.find((l) => l.id === link.id)!;
    linkRow.expires_at = new Date(Date.now() - 1000).toISOString();
    const expiredGet = await accessPublicLink(new Request(`http://localhost/api/public-links/${link.token}`), {
      params: Promise.resolve({ token: link.token }),
    });
    expect(expiredGet.status).toBe(410);

    // Restore future expiry, then revoke link via owner API -> returns 410 Gone
    linkRow.expires_at = computePublicLinkExpiry();
    authCookieJar = ownerToken;
    const revokeLinkRes = await revokePublicLink(
      new Request(`http://localhost/api/drive/files/${up.file.id}/public-link/${link.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: up.file.id, linkId: link.id }) }
    );
    expect(revokeLinkRes.status).toBe(200);

    authCookieJar = '';
    const revokedGet = await accessPublicLink(new Request(`http://localhost/api/public-links/${link.token}`), {
      params: Promise.resolve({ token: link.token }),
    });
    expect(revokedGet.status).toBe(410);
  });

  test('SA-04 & SA-01: Customer Shifts Team shared folder lets all members add files and logs audit trail', async () => {
    await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '4.4.4.1' },
        body: JSON.stringify({ username: 'shiftlead', password: 'Password123', displayName: 'Shift Lead' }),
      })
    );
    const leadToken = authCookieJar;

    await registerUser(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '4.4.4.2' },
        body: JSON.stringify({ username: 'shiftmember', password: 'Password123', displayName: 'Shift Member' }),
      })
    );
    const memberToken = authCookieJar;

    // Shift member adds file to Customer Shifts Team folder
    const addRes = await initDriveUpload(
      new Request('http://localhost/api/drive/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'handover-notes.txt', fileSize: 512, mimeType: 'text/plain', target: 'team' }),
      })
    );
    expect(addRes.status).toBe(201);
    const { file } = await addRes.json();
    await confirmDriveUpload(new Request(`http://localhost/api/drive/files/${file.id}/confirm`, { method: 'POST' }), {
      params: Promise.resolve({ id: file.id }),
    });

    // Shift lead sees the file in Customer Shifts Team folder & can download/edit it
    authCookieJar = leadToken;
    const teamRes = await listDriveFiles(new Request('http://localhost/api/drive/files?scope=team'));
    expect(teamRes.status).toBe(200);
    const teamData = await teamRes.json();
    expect(teamData.files).toHaveLength(1);
    expect(teamData.files[0].original_name).toBe('handover-notes.txt');
    expect(teamData.files[0].is_team_file).toBe(true);

    const leadEdit = await editDriveFile(
      new Request(`http://localhost/api/drive/files/${file.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Reviewed by shift lead' }),
      }),
      { params: Promise.resolve({ id: file.id }) }
    );
    expect(leadEdit.status).toBe(200);

    // Audit log reflects member's upload and lead's actions
    authCookieJar = memberToken;
    const auditRes = await getAuditLogs(new Request('http://localhost/api/drive/audit'));
    expect(auditRes.status).toBe(200);
    const auditData = await auditRes.json();
    expect(auditData.logs.some((l: any) => l.action === 'team_folder.file_added')).toBe(true);
  });
});
