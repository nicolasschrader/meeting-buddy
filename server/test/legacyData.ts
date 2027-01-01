import { createCipheriv, createHash, createHmac, scryptSync } from 'node:crypto';
import { audioObjectKey } from '../src/audio/s3.js';
import { Keyring, roomTag, type ChatKey } from '../src/chat/crypto.js';
import type { SqlDb } from '../src/db/pgRepo.js';

/**
 * The made-up data of an installation that has been in use, for every test of an upgrade or of existing data.
 * What is in it: the list in legacyData.test.ts (PLAN.md, part 1-02). The rows are written as they are and not through
 * the server's write paths, so that they stay old when those change. Nothing here is random and no column is left to a
 * default that is: the same input gives the same rows.
 */
export const LEGACY = { north: 'org-north', south: 'org-south', takenBack: 'meeting-taken-back', endedRoom: 'room-ended', runningRoom: 'room-running' };
const { north, south, takenBack, endedRoom, runningRoom } = LEGACY;

type Row = Record<string, unknown>;
const hash = (text: string) => createHash('sha256').update(text).digest();
const bytea = (b: Buffer) => `\\x${b.toString('hex')}`;
/** A row as the server answers it: the same fields, in camelCase. */
const record = (row: Row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_(.)/g, (_, c: string) => c.toUpperCase()), v]));

/** better-auth's format, with a salt that is not random. */
function passwordHash(userId: string, password: string): string {
  const salt = hash(userId).toString('hex').slice(0, 32);
  return `${salt}:${scryptSync(password.normalize('NFKC'), salt, 64, { N: 16384, r: 16, p: 1, maxmem: 2 ** 26 }).toString('hex')}`;
}

/** The chat key of one room, and seal() of src/chat/crypto.ts for it, with nonces that are not random. Each `aad` is used once. */
function roomCrypto(roomId: string, master: ChatKey) {
  const key = createHmac('sha256', master.key).update(roomId).digest();
  const sealWith = (k: Buffer, aad: string, plain: string | Buffer) => {
    const iv = hash(aad).subarray(0, 12);
    const cipher = createCipheriv('aes-256-gcm', k, iv).setAAD(Buffer.from(aad));
    const body = Buffer.concat([cipher.update(plain as Buffer), cipher.final()]);
    return bytea(Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]));
  };
  return {
    key,
    wrapped: sealWith(master.key, `${roomId}|room-key`, key),
    seal: (what: string, plain: string | Buffer | object) => sealWith(key, `${roomId}|${what}`, typeof plain === 'string' || Buffer.isBuffer(plain) ? plain : JSON.stringify(plain)),
  };
}

/** Every row by table, in the order the foreign keys need. `at` is the moment the running room is in. */
function legacyRows({ at, chatKey, password }: { at: Date; chatKey: ChatKey; password: string }) {
  const t = (days: number, minutes = 0) => new Date(at.getTime() + (days * 1440 + minutes) * 60_000).toISOString();

  // ---- accounts: what the check of 2026-12-29 found possible ----
  const people: Array<[name: string, verified: boolean, ...providers: string[]]> = [
    ['Vera', true, 'credential'],
    ['Paul', false, 'credential'],
    ['Lina', true], // signs in by link only: no row in accounts
    ['Gina', true, 'google'],
    ['Gero', false, 'google'],
    ['Kim', true, 'credential', 'google'],
    ['Kai', false, 'credential', 'google'], // linked Google while signed in, but has not signed in with it yet
    ['Omar', false, 'credential'],
    ['Remo', true, 'credential'],
  ];
  const id = (name: string) => `user-${name.toLowerCase()}`;
  const mail = (name: string) => `${name.toLowerCase()}@example.test`;
  const users = people.map(([name, verified]) => ({ id: id(name), name, email: mail(name), email_verified: verified, created_at: t(-90), updated_at: t(-90) }));
  const accounts = people.flatMap(([name, , ...providers], i) =>
    providers.map((provider) => ({
      id: `account-${provider}-${name.toLowerCase()}`, account_id: provider === 'google' ? `10000000000000000000${i}` : id(name), provider_id: provider, user_id: id(name),
      password: provider === 'credential' ? passwordHash(id(name), password) : null, created_at: t(-90), updated_at: t(-90),
    })),
  );

  // ---- teams and folders ----
  const orgs = [{ id: north, name: 'North', slug: 'north', created_at: t(-80) }, { id: south, name: 'South', slug: 'south', created_at: t(-70) }];
  const member = (org: string, name: string, role: string) => ({ org_id: org, user_id: id(name), role, joined_at: t(-60) });
  const orgMembers = [
    member(north, 'Vera', 'admin'), member(north, 'Paul', 'editor'), member(north, 'Lina', 'viewer'), member(north, 'Gina', 'editor'), member(north, 'Gero', 'viewer'),
    member(north, 'Kai', 'editor'), member(north, 'Remo', 'editor'), member(south, 'Omar', 'admin'), member(south, 'Kim', 'editor'), member(south, 'Gina', 'viewer'),
  ];
  const folder = (folderId: string, org: string, name: string, more: Row = {}) => ({
    id: folderId, org_id: org, name, is_shared: true, audio_sync_enabled: false, audio_retention_days: 30, created_at: t(-50), updated_at: t(-50), deleted_at: null, ...more,
  });
  const folders = [
    folder('folder-sales', north, 'Sales', { audio_sync_enabled: true }),
    folder('folder-vera', north, 'Only Vera', { is_shared: false }),
    folder('folder-deleted', north, 'Old project', { updated_at: t(-40), deleted_at: t(-40) }),
    folder('folder-south', south, 'Projects'),
    folder('folder-omar', south, 'Only Omar', { is_shared: false }),
  ];
  const folderMember = (folderId: string, name: string, role: string) => ({ folder_id: folderId, user_id: id(name), role, added_at: t(-50) });
  const folderMembers = [
    folderMember('folder-sales', 'Vera', 'admin'), folderMember('folder-sales', 'Paul', 'editor'), folderMember('folder-sales', 'Remo', 'editor'), folderMember('folder-vera', 'Vera', 'admin'),
    folderMember('folder-deleted', 'Vera', 'admin'), folderMember('folder-south', 'Omar', 'admin'), folderMember('folder-south', 'Kim', 'editor'), folderMember('folder-omar', 'Omar', 'admin'),
  ];

  // ---- meetings and what hangs on them ----
  const meeting = (meetingId: string, org: string, owner: string, title: string, start: string, updated: string, more: Row = {}) => ({
    id: meetingId, org_id: org, owner_user_id: id(owner), recorded_by_user_id: id(owner), folder_id: org === north ? 'folder-sales' : 'folder-south', visibility: 'shared',
    ical_uid: null, recurrence_start_utc: null, title, started_at: start, ended_at: updated, attendees: [], calendar_event: null,
    transcript: [{ track: 'me', startMs: 0, endMs: 1500, text: `${title}: made-up words`, speaker: owner }],
    audio_object_key: null, note_kind: 'meeting', ideation_framework: null, version: 1, updated_at: updated, deleted_at: null, ...more,
  });
  const audio = ['recording-1', 'recording-2'].map((fileId) => audioObjectKey({ retentionDays: 30, orgId: north, meetingId: takenBack, fileId, ext: 'm4a' }));
  // Shared for four days, two uploads (versions 2 and 3), then taken back: the app only sent visibility 'private'.
  const shared = meeting(takenBack, north, 'Vera', 'Salary round', t(-6), t(-6, 45), {
    ical_uid: 'salary@example.test', recurrence_start_utc: t(-6), calendar_event: { id: 'event-salary', title: 'Salary round', location: 'Room 2' },
    attendees: [{ name: 'Vera', email: mail('Vera') }, { name: 'Paul', email: mail('Paul') }, { name: 'Guest', email: 'guest@example.test' }],
  });
  const uploaded = { ...shared, audio_object_key: audio[1], version: 3, updated_at: t(-6, 55) };
  const private_ = { ...uploaded, visibility: 'private', version: 4, updated_at: t(-2) };
  const meetings = [
    meeting('meeting-live', north, 'Vera', 'Weekly', t(-3), t(-3, 30)),
    meeting('meeting-deleted', north, 'Vera', 'Mistake', t(-9), t(-8), { deleted_at: t(-8) }),
    meeting('meeting-remo', north, 'Remo', 'Handover', t(-10), t(-10, 30)),
    meeting('meeting-missed', north, 'Paul', 'Missed by a device', t(0, -90), t(0, -60)),
    meeting('meeting-south', south, 'Omar', 'Kick-off', t(-4), t(-4, 30)),
    private_,
  ];
  const participant = (meetingId: string, name: string, auto: boolean, added: string) => ({ meeting_id: meetingId, user_id: id(name), role: 'editor', auto_shared: auto, added_at: added });
  const participants = [participant('meeting-live', 'Lina', false, t(-3, 31)), participant('meeting-live', 'Remo', false, t(-3, 31)), participant(takenBack, 'Paul', true, t(-6, 45))];
  const note = (noteId: string, meetingId: string, name: string, kind: string, updated: string) => ({ id: noteId, meeting_id: meetingId, user_id: id(name), kind, markdown: `${kind} by ${name}`, version: 1, updated_at: updated });
  const paulsNote = note('note-taken-back-paul', takenBack, 'Paul', 'mine', t(-5));
  const notes = [
    note('note-summary', 'meeting-live', 'Vera', 'summary', t(-3, 32)), note('note-mine', 'meeting-live', 'Vera', 'mine', t(-3, 33)), note('note-conflict', 'meeting-live', 'Paul', 'conflict', t(-3, 34)),
    note('note-deleted', 'meeting-deleted', 'Vera', 'summary', t(-9, 30)), note('note-taken-back', takenBack, 'Vera', 'summary', t(-6, 46)),
    paulsNote, note('note-taken-back-conflict', takenBack, 'Paul', 'conflict', t(-5, 1)),
  ];
  const task = (taskId: string, org: string, meetingId: string | null, creator: string, updated: string, more: Row = {}) => ({
    id: taskId, org_id: org, meeting_id: meetingId, creator_user_id: id(creator), assignee_user_id: null, assignment_status: 'accepted', text: `Made-up ${taskId}`, owner_label: null, due_at: null, has_due_time: false,
    priority: null, estimated_minutes: null, scheduled_start: null, scheduled_end: null, scheduled_tz: null, google_event_id: null, subtasks: null, source_quote: null, source_speaker: null, source_ts_ms: null,
    urgency: null, urgency_reason: null, done: false, version: 1, updated_at: updated, deleted_at: null, ...more,
  });
  // Paul accepted it (version 2) and ticked it off (version 3).
  const paulsTask = task('task-taken-back', north, takenBack, 'Vera', t(-5, 2), { assignee_user_id: id('Paul'), owner_label: 'Paul', done: true, version: 3 });
  const tasks = [
    task('task-proposed', north, 'meeting-live', 'Vera', t(-3, 35), { assignee_user_id: id('Paul'), assignment_status: 'proposed', owner_label: 'Paul' }),
    task('task-deleted', north, 'meeting-live', 'Vera', t(-3, 36), { deleted_at: t(-3, 36) }),
    task('task-alone', south, null, 'Kim', t(-4, 40)),
    paulsTask,
    task('task-after-missed', north, null, 'Vera', t(0, -59)),
    task('task-after-pull', north, null, 'Vera', t(0, -30)),
  ];
  const timeline = ['meeting-live', 'meeting-deleted', takenBack].map((m, i) => ({ id: `timeline-${m}`, meeting_id: m, label: 'Decision', detail: 'Made up', kind: 'decision', at_text: '00:01', created_at: t(-9, 31 + i) }));
  const entry = (entryId: string, name: string, more: Row) => ({
    id: entryId, org_id: north, user_id: id(name), task_id: null, meeting_id: null, workspace_id: null, label: 'Focus', started_at: t(-3), ended_at: t(-3, 20), source: 'timer', note: null, updated_at: t(-3, 20), deleted_at: null, ...more,
  });
  const ofTakenBack = { meeting_id: takenBack, label: shared.title, started_at: t(-6), ended_at: t(-6, 45), source: 'meeting', updated_at: t(-6, 47) };
  const paulsTime = entry('time-taken-back-paul', 'Paul', ofTakenBack);
  const timeEntries = [entry('time-live', 'Vera', {}), entry('time-deleted', 'Vera', { deleted_at: t(-3, 21), updated_at: t(-3, 21) }), entry('time-taken-back', 'Vera', ofTakenBack), paulsTime];

  // ---- change log: one entry per row in the order of time, and the first one of the meeting that was taken back ----
  const orgOf = (meetingId: unknown) => meetings.find((m) => m.id === meetingId)!.org_id;
  const log = (entity: string, r: Row, more: Row = {}) => ({ org_id: r.org_id ?? orgOf(r.meeting_id), entity, entity_id: r.id, folder_id: null, owner_user_id: null, deleted: r.deleted_at != null, updated_at: String(r.updated_at ?? r.created_at), ...more });
  const logMeeting = (m: Row) => log('meeting', m, { folder_id: m.folder_id, owner_user_id: m.owner_user_id });
  const entries = [
    ...folders.map((f) => log('folder', f, { folder_id: f.id })), logMeeting(shared), ...meetings.map(logMeeting), ...notes.map((n) => log('note', n, { owner_user_id: n.kind === 'summary' ? null : n.user_id })),
    ...tasks.map((x) => log('task', x)), ...timeline.map((x) => log('timeline', x)), ...timeEntries.map((e) => log('time_entry', e, { owner_user_id: e.user_id })),
  ].sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  const missedAt = entries.findIndex((e) => e.entity_id === 'meeting-missed');
  // The number after the next entry is missing: its transaction was rolled back.
  const syncLog = entries.map((e, i) => ({ seq: i + (i > missedAt + 1 ? 2 : 1), ...e }));
  // The missed entry got its number first but was committed last. In between this device pulled the entry after it.
  const device = { userId: id('Vera'), cursor: syncLog[missedAt + 1]!.seq, missed: 'meeting-missed' };

  const receipt = (mutationId: string, name: string, created: string, result: Row) => ({ user_id: id(name), mutation_id: mutationId, org_id: north, result: { mutationId, ...result }, created_at: created });
  const receipts = [
    receipt('mut-share', 'Vera', t(-6, 45), { status: 'ok', record: record(shared) }),
    receipt('mut-take-back', 'Vera', t(-2), { status: 'ok', record: record(private_) }),
    receipt('mut-note', 'Paul', t(-5), { status: 'ok', record: record(paulsNote) }),
    receipt('mut-task', 'Paul', t(-5, 2), { status: 'ok', record: record(paulsTask) }),
    receipt('mut-time', 'Paul', t(-6, 47), { status: 'ok', record: record(paulsTime) }),
    // Paul's device recorded the same event too, and a day later it edited the version from before the uploads. Both answers carry the whole meeting.
    receipt('mut-merged', 'Paul', t(-6, 48), { status: 'merged', canonicalId: takenBack, serverRecord: record(shared), conflictNoteId: null }),
    receipt('mut-conflict', 'Paul', t(-5, 1), { status: 'conflict', serverRecord: record(uploaded), conflictNoteId: 'note-taken-back-conflict' }),
    receipt('mut-refused', 'Lina', t(-3, 40), { status: 'forbidden', reason: 'meeting_read_only' }),
  ];
  const audit = [
    { actor: 'Vera', action: 'audio.presign_upload', target_type: 'meeting', target_id: takenBack, meta: { key: audio[0] }, created_at: t(-6, 50) },
    { actor: 'Vera', action: 'audio.presign_upload', target_type: 'meeting', target_id: takenBack, meta: { key: audio[1] }, created_at: t(-6, 55) },
    { actor: 'Vera', action: 'org.member.remove', target_type: 'user', target_id: id('Remo'), meta: {}, created_at: t(0, -10) },
  ].map(({ actor, ...a }, i) => ({ id: i + 1, org_id: north, actor_user_id: id(actor), ...a }));

  // ---- chat ----
  const keyring = new Keyring([chatKey]);
  const old = roomCrypto(endedRoom, chatKey);
  const now = roomCrypto(runningRoom, chatKey);
  const occurrence = { icalUid: 'pricing@example.test', recurrenceStartUtc: t(0, -20) };
  const rooms = [
    {
      id: endedRoom, org_id: north, meeting_id: takenBack, key_id: chatKey.id, wrapped_key: old.wrapped, meta_enc: old.seal('meta', { title: shared.title, occurrence: null }),
      state: 'ended', host_seen_at: t(-6, 45), last_seq: 4, rev: 9, started_at: t(-6), ended_at: t(-6, 45),
    },
    {
      id: runningRoom, org_id: north, meeting_id: 'meeting-running', key_id: chatKey.id, wrapped_key: now.wrapped, meta_enc: now.seal('meta', { title: 'Pricing call', occurrence }),
      occurrence_mac: bytea(keyring.lookups('occurrence', JSON.stringify([north, occurrence.icalUid, occurrence.recurrenceStartUtc]))[0]!),
      code_mac: bytea(keyring.lookups('code', `${north}|042017`)[0]!), code_enc: now.seal('code', '042017'),
      state: 'active', host_user_id: id('Vera'), host_device_id: 'mac-vera', host_seen_at: at.toISOString(), last_seq: 5, rev: 12, started_at: t(0, -20), ended_at: null,
    },
  ];
  const leases = [{ org_id: north, ical_uid: occurrence.icalUid, recurrence_start_utc: occurrence.recurrenceStartUtc, meeting_id: 'meeting-running', holder_user_id: id('Vera'), holder_name: 'Vera', expires_at: t(0, 0.5), updated_at: at.toISOString() }];
  const roomUser = (name: string, more: Row) => ({ room_id: runningRoom, user_id: id(name), ...more });
  const roomUsers = [roomUser('Vera', { was_host: true, last_read_seq: 3 }), roomUser('Paul', { invited: true, last_read_seq: 3 }), roomUser('Lina', { invited: true }), roomUser('Remo', { invited: true })];
  const memberships = [
    { room_id: endedRoom, user_id: id('Vera'), from_seq: 0, to_seq: 4, joined_at: t(-6) },
    { room_id: endedRoom, user_id: id('Paul'), from_seq: 0, to_seq: 4, joined_at: t(-6, 1) },
    { room_id: runningRoom, user_id: id('Vera'), from_seq: 0, to_seq: null, joined_at: t(0, -20) },
    { room_id: runningRoom, user_id: id('Paul'), from_seq: 0, to_seq: null, joined_at: t(0, -19) },
    { room_id: runningRoom, user_id: id('Remo'), from_seq: 0, to_seq: 2, joined_at: t(0, -18) },
  ].map((m, i) => ({ id: i + 1, ...m }));
  const devices = [['Vera', 'mac-vera'], ['Paul', 'iphone-paul']].map(([name, device_id]) => ({ room_id: runningRoom, user_id: id(name!), device_id, can_host: name === 'Vera', last_seen_at: at.toISOString() }));
  const message = (seq: number, name: string, text: string, sent: string, more: Row = {}) => ({
    id: `message-${seq}`, room_id: runningRoom, seq, author_user_id: id(name), client_id: `client-${seq}`, text_enc: now.seal(`message|message-${seq}`, text), sent_at: sent, ...more,
  });
  const messages = [
    message(1, 'Vera', 'Welcome everyone', t(0, -17)), message(2, 'Remo', 'I have to leave early', t(0, -16)),
    message(3, 'Paul', 'Here is the plan', t(0, -9), { reply_to_id: 'message-1', mentions: [id('Vera')] }),
  ];
  const reactions = [{ message_id: 'message-3', user_id: id('Vera'), emoji_tag: roomTag(now.key, `message-3|${id('Vera')}|👍`), emoji_enc: now.seal(`reaction|message-3|${id('Vera')}`, '👍'), seq: 4, created_at: t(0, -8) }];
  const file = (room: typeof old, roomId: string, fileId: string, created: string, more: Row) => ({
    id: fileId, room_id: roomId, uploader_user_id: id('Paul'), meta_enc: room.seal(`file-meta|${fileId}`, { name: 'plan.txt', mimeType: 'text/plain', kind: 'file' }),
    data_enc: room.seal(`file|${fileId}`, Buffer.from('made-up file')), size_bytes: 12, created_at: created, ...more,
  });
  // The message of the old file is gone with its room, the file stays for the pin.
  const attachments = [file(old, endedRoom, 'file-old', t(-6, 5), { message_id: null, seq: 1 }), file(now, runningRoom, 'file-now', t(0, -9), { message_id: 'message-3', seq: 3 })];
  const saved = (room: typeof old, roomId: string, itemId: string, kind: string, name: string, text: string, seqs: number[], created: string, more: Row = {}, source: object | null = null) => ({
    id: itemId, org_id: north, room_id: roomId, kind, seqs, creator_user_id: id(name), body_enc: room.seal(`saved|${itemId}`, { text, source }), created_at: created, updated_at: created, ...more,
  });
  const savedItems = [
    saved(old, endedRoom, 'saved-pin', 'pin', 'Vera', 'Budget is 40k', [1, 2], t(-6, 10), { message_id: 'message-old' }, { messageId: 'message-old', author: { userId: id('Paul'), name: 'Paul' }, sentAt: t(-6, 5) }),
    saved(old, endedRoom, 'saved-note', 'note', 'Paul', 'Ask about the discount', [3], t(-6, 11)),
    saved(old, endedRoom, 'saved-task', 'task', 'Vera', 'Send the offer', [4], t(-6, 12), { assignee_user_id: id('Paul'), due_at: t(3) }),
    saved(now, runningRoom, 'saved-now', 'note', 'Paul', 'Check the numbers', [5], t(0, -7)),
  ];

  const tables: Array<[table: string, rows: Row[]]> = [
    ['users', users], ['accounts', accounts], ['orgs', orgs], ['org_members', orgMembers], ['folders', folders], ['folder_members', folderMembers], ['meetings', meetings], ['meeting_participants', participants],
    ['meeting_notes', notes], ['meeting_tasks', tasks], ['meeting_timeline', timeline], ['time_entries', timeEntries], ['sync_log', syncLog], ['push_receipts', receipts], ['audit_log', audit],
    ['recording_leases', leases], ['chat_rooms', rooms], ['chat_room_users', roomUsers], ['chat_memberships', memberships], ['chat_devices', devices], ['chat_messages', messages], ['chat_reactions', reactions],
    ['chat_attachments', attachments], ['chat_saved_items', savedItems], ['chat_saved_attachments', [{ item_id: 'saved-pin', attachment_id: 'file-old' }]],
  ];
  return { tables, device };
}

/**
 * Fills an empty database that has the schema. Key and password are the caller's, made for the run: none is in the repo.
 * `device` is a Mac that has pulled up to `cursor` and never got the entry `missed`. The server keeps no list of devices.
 */
export async function seedLegacy(db: SqlDb, input: { at: Date; chatKey: ChatKey; password: string }) {
  const { tables, device } = legacyRows(input);
  await db.transaction(async (c) => {
    if ((await c.query('SELECT 1 FROM users LIMIT 1')).rows.length) throw new Error('seedLegacy only fills an empty database, and this one has accounts');
    await c.query(`UPDATE server_meta SET value = 'legacy-epoch' WHERE key = 'epoch'`);
    for (const [table, rows] of tables) {
      for (const row of rows) {
        const columns = Object.keys(row).join(', ');
        await c.query(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`, [JSON.stringify(row)]);
      }
    }
    // Removed as the server does it, so that the database's own trigger closes the chat for them.
    for (const table of ['folder_members', 'org_members']) await c.query(`DELETE FROM ${table} WHERE user_id = 'user-remo'`);
    for (const [table, column] of [['sync_log', 'seq'], ['audit_log', 'id'], ['chat_memberships', 'id']]) await c.query(`SELECT setval(pg_get_serial_sequence('${table}', '${column}'), (SELECT max(${column}) FROM ${table}))`);
  });
  return { device };
}

/** Every row of every table as text, in a fixed order: two databases are the same when this is. */
export async function dumpRows(db: SqlDb): Promise<Record<string, string[]>> {
  return db.transaction(async (c) => {
    const tables = (await c.query(`SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY relname`)).rows;
    const out: Record<string, string[]> = {};
    for (const { relname } of tables) out[String(relname)] = (await c.query(`SELECT to_jsonb(t)::text COLLATE "C" AS row FROM "${relname}" t ORDER BY 1`)).rows.map((r) => String(r.row));
    return out;
  });
}
