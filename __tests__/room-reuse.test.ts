/**
 * @jest-environment node
 */
import { resolveRoomByCode, deactivateExpiredRoom } from '@/lib/rooms/lookup';
import { POST as createRoom } from '@/app/api/rooms/route';
import { GET as getRoomDetails } from '@/app/api/rooms/[code]/route';
import { POST as joinRoom } from '@/app/api/rooms/[code]/join/route';

// In-memory simulation of Supabase tables & query builder
interface MockRow {
  [key: string]: any;
}

class InMemoryQuery {
  private table: string;
  private db: Record<string, MockRow[]>;
  private filters: ((row: MockRow) => boolean)[] = [];
  private orderField: string | null = null;
  private orderAsc = true;
  private limitCount: number | null = null;
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private payload: any = null;
  private returnSelect = false;

  constructor(table: string, db: Record<string, MockRow[]>) {
    this.table = table;
    this.db = db;
  }

  select(_cols?: string) {
    if (this.op === 'insert' || this.op === 'update') {
      this.returnSelect = true;
    } else {
      this.op = 'select';
    }
    return this;
  }

  insert(data: MockRow) {
    this.op = 'insert';
    this.payload = data;
    return this;
  }

  update(data: MockRow) {
    this.op = 'update';
    this.payload = data;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(field: string, value: any) {
    this.filters.push((r) => r[field] === value);
    return this;
  }

  neq(field: string, value: any) {
    this.filters.push((r) => r[field] !== value);
    return this;
  }

  gt(field: string, value: any) {
    this.filters.push((r) => r[field] > value);
    return this;
  }

  lt(field: string, value: any) {
    this.filters.push((r) => r[field] < value);
    return this;
  }

  order(field: string, opts?: { ascending?: boolean }) {
    this.orderField = field;
    this.orderAsc = opts?.ascending ?? true;
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  private executeRows(): { data: MockRow[]; error: any } {
    const rows = this.db[this.table] || [];

    if (this.op === 'insert') {
      // Simulate partial unique index idx_rooms_active_code
      if (this.table === 'rooms' && this.payload.is_active === true) {
        const conflict = rows.find(
          (r) => r.code === this.payload.code && r.is_active === true
        );
        if (conflict) {
          return {
            data: [],
            error: { code: '23505', message: 'duplicate key value violates unique constraint "idx_rooms_active_code"' },
          };
        }
      }

      const newRow: MockRow = {
        id: this.payload.id || `${this.table}-${rows.length + 1}-${Math.random().toString(36).slice(2, 6)}`,
        created_at: this.payload.created_at || new Date().toISOString(),
        joined_at: this.payload.joined_at || new Date().toISOString(),
        uploaded_at: this.payload.uploaded_at || new Date().toISOString(),
        ...this.payload,
      };
      rows.push(newRow);
      return { data: [newRow], error: null };
    }

    if (this.op === 'update') {
      const matched = rows.filter((r) => this.filters.every((fn) => fn(r)));
      matched.forEach((r) => Object.assign(r, this.payload));
      return { data: matched, error: null };
    }

    if (this.op === 'delete') {
      const remaining = rows.filter((r) => !this.filters.every((fn) => fn(r)));
      this.db[this.table] = remaining;
      return { data: [], error: null };
    }

    // select
    let result = rows.filter((r) => this.filters.every((fn) => fn(r)));
    if (this.orderField) {
      const field = this.orderField;
      result = [...result].sort((a, b) => {
        if (a[field] < b[field]) return this.orderAsc ? -1 : 1;
        if (a[field] > b[field]) return this.orderAsc ? 1 : -1;
        return 0;
      });
    }
    if (this.limitCount !== null) {
      result = result.slice(0, this.limitCount);
    }

    // Attach joined participant display_name if files table
    if (this.table === 'files') {
      result = result.map((f) => {
        const part = (this.db.participants || []).find((p) => p.id === f.participant_id);
        return {
          ...f,
          participants: part ? { display_name: part.display_name } : null,
        };
      });
    }

    return { data: result, error: null };
  }

  async single() {
    const { data, error } = this.executeRows();
    if (error) return { data: null, error };
    if (data.length !== 1) {
      return {
        data: null,
        error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
      };
    }
    return { data: data[0], error: null };
  }

  async maybeSingle() {
    const { data, error } = this.executeRows();
    if (error) return { data: null, error };
    if (data.length > 1) {
      return {
        data: null,
        error: { code: 'PGRST116', message: 'JSON object requested, multiple rows returned' },
      };
    }
    return { data: data[0] ?? null, error: null };
  }

  then(resolve: any, reject?: any) {
    try {
      const res = this.executeRows();
      return Promise.resolve(res).then(resolve, reject);
    } catch (err) {
      return Promise.reject(err).then(resolve, reject);
    }
  }
}

function createMockSupabase(db: Record<string, MockRow[]>) {
  return {
    from: (table: string) => new InMemoryQuery(table, db),
    channel: () => ({
      send: jest.fn().mockResolvedValue('ok'),
    }),
  } as any;
}

const mockCookies: Record<string, string> = {};
let currentDb: Record<string, MockRow[]> = {
  rooms: [],
  participants: [],
  files: [],
  upload_sessions: [],
};

jest.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => createMockSupabase(currentDb),
}));

jest.mock('@/lib/security/session', () => {
  const actual = jest.requireActual('@/lib/security/session');
  return {
    ...actual,
    setSessionCookie: jest.fn(async (token: string, roomCode: string) => {
      mockCookies[`sb_session_${roomCode}`] = token;
    }),
    getSessionToken: jest.fn(async (roomCode: string) => {
      return mockCookies[`sb_session_${roomCode}`] ?? null;
    }),
    clearSessionCookie: jest.fn(async (roomCode: string) => {
      delete mockCookies[`sb_session_${roomCode}`];
    }),
  };
});

let mockAuthenticatedUser: any = {
  id: 'user-auth-1',
  username: 'tester',
  display_name: 'Tester',
  team_role: 'customer_shifts',
};

jest.mock('@/lib/security/user-auth', () => ({
  getCurrentUser: jest.fn(async () => mockAuthenticatedUser),
}));

describe('Expired Custom Room Code Reuse Regression Tests', () => {
  beforeEach(() => {
    currentDb = {
      rooms: [],
      participants: [],
      files: [],
      upload_sessions: [],
    };
    Object.keys(mockCookies).forEach((k) => delete mockCookies[k]);
  });

  test('reuses custom code 583121 after expiration without cron and isolates old files & participants', async () => {
    const supabase = createMockSupabase(currentDb);

    // 1. Create Room 1 with custom code 583121
    const req1 = new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
      body: JSON.stringify({ codeType: 'custom', customCode: '583121', displayName: 'OldHost' }),
    });
    const res1 = await createRoom(req1);
    expect(res1.status).toBe(201);
    const data1 = await res1.json();
    const room1Id = data1.room.id;
    expect(data1.room.code).toBe('583121');

    // Add a file to Room 1
    currentDb.files.push({
      id: 'file-old-1',
      room_id: room1Id,
      participant_id: data1.participant.id,
      original_name: 'old_secret.pdf',
      sanitized_name: 'old_secret.pdf',
      storage_path: `rooms/${room1Id}/file-old-1/old_secret.pdf`,
      mime_type: 'application/pdf',
      size: 1024,
      status: 'completed',
      uploaded_at: new Date().toISOString(),
    });

    // 2. Simulate 24 hours passing (cron hasn't run yet: is_active is still true, expires_at is in the past)
    const oldRoomRecord = currentDb.rooms.find((r) => r.id === room1Id)!;
    oldRoomRecord.created_at = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    oldRoomRecord.expires_at = new Date(Date.now() - 1 * 3600 * 1000).toISOString();

    // Verify expired room without replacement resolves to 'expired'
    const expiredLookup = await resolveRoomByCode(supabase, '583121');
    expect(expiredLookup.status).toBe('expired');
    expect(expiredLookup.room?.id).toBe(room1Id);

    const getExpiredRes = await getRoomDetails(
      new Request('http://localhost/api/rooms/583121'),
      { params: Promise.resolve({ code: '583121' }) }
    );
    expect(getExpiredRes.status).toBe(410);

    // 3. Create Room 2 with the same custom code 583121
    const req2 = new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
      body: JSON.stringify({ codeType: 'custom', customCode: '583121', displayName: 'NewHost' }),
    });
    const res2 = await createRoom(req2);
    expect(res2.status).toBe(201);
    const data2 = await res2.json();
    const room2Id = data2.room.id;
    expect(data2.room.code).toBe('583121');
    expect(room2Id).not.toBe(room1Id);

    // Old room should now be deactivated
    expect(oldRoomRecord.is_active).toBe(false);

    // 4. Lookup /room/583121 must resolve strictly to Room 2 (never PGRST116 / Not Found)
    const activeLookup = await resolveRoomByCode(supabase, '583121');
    expect(activeLookup.status).toBe('active');
    expect(activeLookup.room?.id).toBe(room2Id);

    // 5. GET /api/rooms/583121 must return Room 2 and zero old files or old participants
    const getNewRes = await getRoomDetails(
      new Request('http://localhost/api/rooms/583121'),
      { params: Promise.resolve({ code: '583121' }) }
    );
    expect(getNewRes.status).toBe(200);
    const getNewData = await getNewRes.json();
    expect(getNewData.room.id).toBe(room2Id);
    expect(getNewData.files).toHaveLength(0);
    expect(getNewData.participants.map((p: any) => p.display_name)).toEqual(['NewHost']);

    // 6. Joining 583121 must join Room 2 cleanly
    // Clear cookie to simulate a second user
    delete mockCookies['sb_session_583121'];
    const joinRes = await joinRoom(
      new Request('http://localhost/api/rooms/583121/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
        body: JSON.stringify({ displayName: 'NewPeer' }),
      }),
      { params: Promise.resolve({ code: '583121' }) }
    );
    expect(joinRes.status).toBe(200);
    const joinData = await joinRes.json();
    expect(joinData.room.id).toBe(room2Id);
    expect(joinData.files).toHaveLength(0);
    expect(joinData.participants.map((p: any) => p.display_name)).toEqual(['NewHost', 'NewPeer']);
  });

  test('reuses custom code 583121 when cleanup cron already deactivated the old room', async () => {
    const supabase = createMockSupabase(currentDb);

    // Seed an already-deactivated expired room from 2 days ago
    currentDb.rooms.push({
      id: 'room-historical-1',
      code: '583121',
      created_at: new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
      expires_at: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
      is_active: false,
    });

    // Create new active room with same code 583121
    const req = new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.10' },
      body: JSON.stringify({ codeType: 'custom', customCode: '583121', displayName: 'Akhil' }),
    });
    const res = await createRoom(req);
    expect(res.status).toBe(201);
    const created = await res.json();

    // Lookup must resolve to new active room, not fail due to 2 rows with same code
    const lookup = await resolveRoomByCode(supabase, '583121');
    expect(lookup.status).toBe('active');
    expect(lookup.room?.id).toBe(created.room.id);
  });

  test('prevents duplicate active custom room codes while room is active and non-expired', async () => {
    const req1 = new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.20' },
      body: JSON.stringify({ codeType: 'custom', customCode: '583121', displayName: 'UserA' }),
    });
    const res1 = await createRoom(req1);
    expect(res1.status).toBe(201);

    // Second attempt while room 1 is still active
    const req2 = new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.21' },
      body: JSON.stringify({ codeType: 'custom', customCode: '583121', displayName: 'UserB' }),
    });
    const res2 = await createRoom(req2);
    expect(res2.status).toBe(409);
    const errData = await res2.json();
    expect(errData.code).toBe('CODE_ALREADY_EXISTS');
  });

  test('returns not_found for non-existent codes and works for random room creation', async () => {
    const supabase = createMockSupabase(currentDb);

    const missing = await resolveRoomByCode(supabase, '999999');
    expect(missing.status).toBe('not_found');
    expect(missing.room).toBeNull();

    const randReq = new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.30' },
      body: JSON.stringify({ codeType: 'random', displayName: 'RandomUser' }),
    });
    const randRes = await createRoom(randReq);
    expect(randRes.status).toBe(201);
    const randData = await randRes.json();
    expect(randData.room.code).toMatch(/^\d{6}$/);

    const lookup = await resolveRoomByCode(supabase, randData.room.code);
    expect(lookup.status).toBe('active');
    expect(lookup.room?.id).toBe(randData.room.id);
  });

  test('deactivateExpiredRoom deactivates target room, participants, and upload sessions without affecting other rooms', async () => {
    const supabase = createMockSupabase(currentDb);

    currentDb.rooms.push(
      { id: 'r-old', code: '583121', is_active: true, expires_at: new Date(Date.now() - 1000).toISOString(), created_at: new Date(Date.now() - 90000000).toISOString() },
      { id: 'r-other', code: '654321', is_active: true, expires_at: new Date(Date.now() + 86400000).toISOString(), created_at: new Date().toISOString() }
    );
    currentDb.participants.push(
      { id: 'p-old', room_id: 'r-old', is_active: true, display_name: 'Old' },
      { id: 'p-other', room_id: 'r-other', is_active: true, display_name: 'Other' }
    );
    currentDb.upload_sessions.push(
      { id: 'u-old', room_id: 'r-old' },
      { id: 'u-other', room_id: 'r-other' }
    );

    await deactivateExpiredRoom(supabase, 'r-old');

    expect(currentDb.rooms.find((r) => r.id === 'r-old')?.is_active).toBe(false);
    expect(currentDb.participants.find((p) => p.id === 'p-old')?.is_active).toBe(false);
    expect(currentDb.upload_sessions.find((u) => u.id === 'u-old')).toBeUndefined();

    // Unrelated room untouched
    expect(currentDb.rooms.find((r) => r.id === 'r-other')?.is_active).toBe(true);
    expect(currentDb.participants.find((p) => p.id === 'p-other')?.is_active).toBe(true);
    expect(currentDb.upload_sessions.find((u) => u.id === 'u-other')).toBeDefined();
  });
});
