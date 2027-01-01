import { randomBytes } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { verifyPassword } from 'better-auth/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SqlDb } from '../src/db/pgRepo.js';
import { harness, pglite, type Harness } from './harness.js';
import { dumpRows, LEGACY, seedLegacy } from './legacyData.js';

const AT = new Date('2026-12-16T10:00:00.000Z');
const key = randomBytes(32);
const input = { at: AT, chatKey: { id: 'k1', key }, password: randomBytes(12).toString('hex') };

const account = (id: string, verified: boolean, providers: string) =>
  `(SELECT email_verified = ${verified} AND coalesce((SELECT string_agg(provider_id || CASE WHEN password IS NULL THEN '' ELSE '+password' END, ',' ORDER BY provider_id) FROM accounts a WHERE a.user_id = u.id), '') = '${providers}' FROM users u WHERE id = '${id}')`;
const some = (from: string) => `EXISTS (SELECT 1 FROM ${from})`;
const liveAndDeleted = (table: string) => `${some(`${table} WHERE deleted_at IS NULL`)} AND ${some(`${table} WHERE deleted_at IS NOT NULL`)}`;
const taken = `'${LEGACY.takenBack}'`;
const ended = `'${LEGACY.endedRoom}'`;
const running = `'${LEGACY.runningRoom}'`;
/** The other account's receipt that holds the meeting as it was while it was shared. */
const wholeMeeting = (status: string, more: string) =>
  some(`push_receipts r JOIN meetings m ON m.id = r.result->'serverRecord'->>'id' WHERE m.id = ${taken} AND r.user_id = 'user-paul' AND r.result->>'status' = '${status}' AND r.result->'serverRecord'->>'visibility' = 'shared'
    AND r.result->'serverRecord'->'transcript' = m.transcript AND r.result->'serverRecord'->'attendees' = m.attendees AND r.result->'serverRecord'->'calendarEvent' = m.calendar_event AND ${more}`);

/** What PLAN.md 1-02 asks for, each line asked of the database and not of the generator. */
const CONTENT: Array<[line: string, holds: string]> = [
  ['account: verified, with a password', account('user-vera', true, 'credential+password')],
  ['account: unverified, with a password', account('user-paul', false, 'credential+password')],
  ['account: link only, no row in accounts', account('user-lina', true, '')],
  ['account: Google only', account('user-gina', true, 'google')],
  ['account: Google only, which Google calls unverified', account('user-gero', false, 'google')],
  ['account: password and Google', account('user-kim', true, 'credential+password,google')],
  ['account: password and Google, still unverified', account('user-kai', false, 'credential+password,google')],
  ['account: unverified only admin, of a team with other members', `${account('user-omar', false, 'credential+password')} AND (SELECT count(*) > 1 AND string_agg(user_id, ',') FILTER (WHERE role = 'admin') = 'user-omar' FROM org_members WHERE org_id = '${LEGACY.south}')`],
  ['account: removed member, whose meeting and contributions stay', `${account('user-remo', true, 'credential+password')} AND NOT ${some(`org_members WHERE user_id = 'user-remo'`)} AND NOT ${some(`folder_members WHERE user_id = 'user-remo'`)} AND ${some(`meetings WHERE owner_user_id = 'user-remo' AND deleted_at IS NULL`)} AND ${some(`meeting_participants WHERE user_id = 'user-remo'`)} AND ${some(`audit_log WHERE action = 'org.member.remove' AND target_id = 'user-remo'`)}`],
  ['two teams, each with a shared and a private folder', `(SELECT count(*) = 2 AND bool_and(${some('folders f WHERE f.org_id = o.id AND f.is_shared AND f.deleted_at IS NULL')} AND ${some('folders f WHERE f.org_id = o.id AND NOT f.is_shared AND f.deleted_at IS NULL')}) FROM orgs o)`],
  ['folders, live and deleted', liveAndDeleted('folders')],
  ['meetings, live and deleted', liveAndDeleted('meetings')],
  ['tasks, live and deleted', liveAndDeleted('meeting_tasks')],
  ['a task without a meeting', some('meeting_tasks WHERE meeting_id IS NULL')],
  ['time entries, live and deleted', liveAndDeleted('time_entries')],
  // notes and timeline rows have no deleted_at: they only go with their meeting
  ['notes of all three kinds on a live meeting, and one on a deleted meeting', `(SELECT count(DISTINCT n.kind) FILTER (WHERE m.deleted_at IS NULL) = 3 AND count(*) FILTER (WHERE m.deleted_at IS NOT NULL) > 0 FROM meeting_notes n JOIN meetings m ON m.id = n.meeting_id)`],
  ['timeline rows on a live and on a deleted meeting', `(SELECT count(DISTINCT m.deleted_at IS NULL) = 2 FROM meeting_timeline t JOIN meetings m ON m.id = t.meeting_id)`],
  ['every such row is in the change log of its team, with its folder and its owner', `${some('sync_log')} AND NOT EXISTS (
      SELECT 'folder' AS entity, id, org_id, deleted_at IS NOT NULL, id AS folder, NULL AS owner FROM folders
      UNION ALL SELECT 'meeting', id, org_id, deleted_at IS NOT NULL, folder_id, owner_user_id FROM meetings
      UNION ALL SELECT 'task', id, org_id, deleted_at IS NOT NULL, NULL, NULL FROM meeting_tasks UNION ALL SELECT 'time_entry', id, org_id, deleted_at IS NOT NULL, NULL, user_id FROM time_entries
      UNION ALL SELECT 'note', n.id, m.org_id, false, NULL, CASE WHEN n.kind <> 'summary' THEN n.user_id END FROM meeting_notes n JOIN meetings m ON m.id = n.meeting_id
      UNION ALL SELECT 'timeline', t.id, m.org_id, false, NULL, NULL FROM meeting_timeline t JOIN meetings m ON m.id = t.meeting_id
      EXCEPT SELECT entity, entity_id, org_id, deleted, folder_id, owner_user_id FROM sync_log)`],
  ['taken back: in the change log from the time it was shared and from taking it back', `(SELECT count(*) = 2 FROM sync_log WHERE entity_id = ${taken})`],
  ['taken back: a timeline row', some(`meeting_timeline WHERE meeting_id = ${taken}`)],
  ['taken back: private, its text, attendees and calendar event still here', some(`meetings WHERE id = ${taken} AND visibility = 'private' AND deleted_at IS NULL AND jsonb_array_length(transcript) > 0 AND jsonb_array_length(attendees) > 1 AND calendar_event IS NOT NULL AND ical_uid IS NOT NULL AND recurrence_start_utc IS NOT NULL`)],
  ['taken back: participants', some(`meeting_participants WHERE meeting_id = ${taken}`)],
  ['taken back: two audio references, the older one only in the audit log', `(SELECT count(DISTINCT a.meta->>'key') = 2 AND count(*) FILTER (WHERE a.meta->>'key' = m.audio_object_key) = 1 FROM meetings m JOIN audit_log a ON a.target_id = m.id AND a.action = 'audio.presign_upload' WHERE m.id = ${taken})`],
  ['taken back: receipts, from the time it was shared and of taking it back', `(SELECT count(DISTINCT result->'record'->>'visibility') = 2 AND bool_and(jsonb_array_length(result->'record'->'transcript') > 0) FROM push_receipts WHERE result->'record'->>'id' = ${taken})`],
  ['taken back: note, conflict copy, accepted task and receipt of someone else', `(SELECT count(DISTINCT kind) = 2 FROM meeting_notes WHERE meeting_id = ${taken} AND user_id = 'user-paul') AND ${some(`meeting_tasks WHERE meeting_id = ${taken} AND assignee_user_id = 'user-paul' AND assignment_status = 'accepted'`)} AND ${some(`push_receipts r JOIN meeting_notes n ON n.id = r.result->'record'->>'id' WHERE r.user_id = 'user-paul' AND n.meeting_id = ${taken}`)}`],
  ['taken back: receipt of someone else who edited an old version (conflict), with the whole meeting and the conflict copy it made', wholeMeeting('conflict', `EXISTS (SELECT 1 FROM meeting_notes n WHERE n.id = r.result->>'conflictNoteId' AND n.meeting_id = m.id AND n.user_id = r.user_id AND n.kind = 'conflict')`)],
  ['taken back: receipt of someone else who recorded the same event (merged), with the whole meeting', wholeMeeting('merged', `r.result->>'canonicalId' = m.id`)],
  ['taken back: receipts of someone else for a task and for a time entry of it', `${some(`push_receipts r JOIN meeting_tasks t ON t.id = r.result->'record'->>'id' WHERE r.user_id = 'user-paul' AND t.meeting_id = ${taken}`)} AND ${some(`push_receipts r JOIN time_entries t ON t.id = r.result->'record'->>'id' WHERE r.user_id = 'user-paul' AND t.meeting_id = ${taken}`)}`],
  ['a receipt of a refused change, which holds no content', some(`push_receipts WHERE result->>'status' = 'forbidden' AND NOT result ?| ARRAY['record', 'serverRecord']`)],
  ['taken back: time entries carrying its title, of the owner and of someone else', `(SELECT count(DISTINCT t.user_id) = 2 FROM time_entries t JOIN meetings m ON m.id = t.meeting_id AND m.title = t.label WHERE m.id = ${taken} AND t.source = 'meeting')`],
  ['taken back: something someone else saved in its chat', some(`chat_saved_items i JOIN chat_rooms r ON r.id = i.room_id WHERE r.meeting_id = ${taken} AND i.creator_user_id = 'user-paul'`)],
  ['a number missing in the change log', `(SELECT max(seq) > count(*) FROM sync_log)`],
  ['ended room: as the server leaves it, with what was saved and its file', `${some(`chat_rooms WHERE id = ${ended} AND state = 'ended' AND ended_at IS NOT NULL AND num_nulls(host_user_id, host_device_id, code_mac, code_enc, occurrence_mac) = 5`)} AND (SELECT count(DISTINCT kind) = 3 FROM chat_saved_items WHERE room_id = ${ended}) AND ${some(`chat_saved_attachments s JOIN chat_attachments a ON a.id = s.attachment_id WHERE a.room_id = ${ended} AND a.message_id IS NULL`)} AND NOT ${some(`chat_messages WHERE room_id = ${ended}`)} AND NOT ${some(`chat_devices WHERE room_id = ${ended}`)} AND NOT ${some(`chat_room_users WHERE room_id = ${ended}`)} AND NOT ${some(`chat_memberships WHERE room_id = ${ended} AND to_seq IS NULL`)}`],
  ['running room: host, code, reservation, messages, reaction, file and something saved', `${some(`chat_rooms r JOIN recording_leases l ON l.meeting_id = r.meeting_id AND l.holder_user_id = r.host_user_id WHERE r.id = ${running} AND r.state = 'active' AND r.ended_at IS NULL AND num_nulls(r.code_mac, r.code_enc, r.occurrence_mac) = 0`)} AND ${some(`chat_reactions x JOIN chat_messages m ON m.id = x.message_id JOIN chat_attachments a ON a.message_id = m.id WHERE m.room_id = ${running}`)} AND ${some(`chat_saved_items WHERE room_id = ${running}`)}`],
  ['running room: someone inside, someone only invited, someone removed', `(SELECT count(*) = 2 FROM chat_memberships WHERE room_id = ${running} AND to_seq IS NULL AND NOT revoked) AND ${some(`chat_room_users u WHERE room_id = ${running} AND invited AND NOT EXISTS (SELECT 1 FROM chat_memberships m WHERE m.room_id = u.room_id AND m.user_id = u.user_id)`)} AND ${some(`chat_room_users u JOIN chat_memberships m USING (room_id, user_id) WHERE room_id = ${running} AND user_id = 'user-remo' AND u.removed AND m.revoked`)}`],
];

describe('synthetic legacy data', () => {
  let db: SqlDb;
  let raw: PGlite;
  let h: Harness;
  let seeded: Awaited<ReturnType<typeof seedLegacy>>;
  const north = LEGACY.north;
  const as = (id: string) => `session:${id}`;
  const get = async (user: string, path: string) => {
    const r = await h.call('GET', path, { as: as(user), org: north });
    expect(r.status, `${path}: ${JSON.stringify(r.json)}`).toBe(200);
    return r.json;
  };

  beforeAll(async () => {
    ({ db, raw } = await pglite());
    seeded = await seedLegacy(db, input);
    h = await harness('postgres', { db, startAt: AT, env: { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `k1:${key.toString('base64')}` } });
  });
  afterAll(() => h.close());

  it.each(CONTENT)('has %s', async (_line, holds) => {
    expect((await raw.query(`SELECT coalesce((${holds}), false) AS holds`)).rows).toEqual([{ holds: true }]);
  });

  it('gives the same rows twice, in every table', async () => {
    const second = (await pglite()).db;
    expect(await seedLegacy(second, input)).toEqual(seeded);
    const rows = await dumpRows(db);
    expect(Object.values(rows).flat().length).toBeGreaterThan(100);
    expect(await dumpRows(second)).toEqual(rows);
    await second.close();
  });

  it('refuses a database that has accounts, and leaves it as it was', async () => {
    const other = await pglite();
    await other.raw.exec(`INSERT INTO users (id, name, email) VALUES ('u', 'U', 'u@example.test')`);
    const before = await dumpRows(other.db);
    await expect(seedLegacy(other.db, input)).rejects.toThrow('only fills an empty database');
    expect(await dumpRows(other.db)).toEqual(before);
    await other.db.close();
  });

  it('has passwords that better-auth accepts', async () => {
    const hashes = (await raw.query<{ password: string }>(`SELECT password FROM accounts WHERE provider_id = 'credential'`)).rows;
    expect(hashes).toHaveLength(6);
    for (const { password } of hashes) expect(await verifyPassword({ hash: password, password: input.password })).toBe(true);
  });

  it('has a device that has pulled past a row it never got', async () => {
    const { userId, cursor, missed } = seeded.device;
    const ids = async (from: number) => (await get(userId, `/v1/sync/pull?limit=500&cursor=${from}`)).changes.map((c: { id: string }) => c.id);
    expect(await ids(cursor)).not.toContain(missed);
    expect(await ids(cursor)).not.toHaveLength(0);
    expect(await ids(0)).toContain(missed);
    const around = await raw.query(`SELECT (seq - ${cursor})::int AS at, entity_id AS id FROM sync_log WHERE seq BETWEEN ${cursor - 1} AND ${cursor + 2} ORDER BY seq`);
    expect(around.rows).toEqual([{ at: -1, id: missed }, { at: 0, id: 'task-after-missed' }, { at: 2, id: 'task-after-pull' }]);
  });

  it('has receipts as the server writes them, and a taken-back meeting only its owner can read', async () => {
    const vera = { userId: 'user-vera', orgId: north };
    const paul = { userId: 'user-paul', orgId: north };
    const receipts = (await raw.query<{ id: string; result: Record<string, unknown> }>(`SELECT mutation_id AS id, result FROM push_receipts`)).rows;
    const answer = (id: string) => receipts.find((r) => r.id === id)?.result;
    const meeting = await h.repo.getMeeting(vera, LEGACY.takenBack);
    expect(answer('mut-take-back')).toEqual({ mutationId: 'mut-take-back', status: 'ok', record: meeting });
    expect(await h.repo.getMeeting(paul, LEGACY.takenBack)).toBeNull();
    // What the other account was answered: the meeting of that moment, before and after the two uploads (versions 2 and 3).
    const then = { ...meeting, visibility: 'shared' };
    expect(answer('mut-merged')).toEqual({ mutationId: 'mut-merged', status: 'merged', canonicalId: LEGACY.takenBack, conflictNoteId: null, serverRecord: { ...then, audioObjectKey: null, version: 1, updatedAt: '2026-12-10T10:45:00.000Z' } });
    expect(answer('mut-conflict')).toEqual({ mutationId: 'mut-conflict', status: 'conflict', conflictNoteId: 'note-taken-back-conflict', serverRecord: { ...then, version: 3, updatedAt: '2026-12-10T10:55:00.000Z' } });
    expect(answer('mut-task')).toEqual({ mutationId: 'mut-task', status: 'ok', record: await h.repo.getTask(paul, 'task-taken-back') });
    expect(answer('mut-time')).toEqual({ mutationId: 'mut-time', status: 'ok', record: (await h.repo.listTimeEntries(paul)).find((e) => e.id === 'time-taken-back-paul') });
  });

  it('has chat rooms that today\'s server can read and that stay as they are at that time', async () => {
    const before = await dumpRows(db);
    await h.chat.sweep();
    expect(await dumpRows(db)).toEqual(before);
    const { messages } = await get('user-paul', `/v1/chat/rooms/${LEGACY.runningRoom}/messages`);
    expect(messages.map((m: { text: string }) => m.text)).toEqual(['Welcome everyone', 'I have to leave early', 'Here is the plan']);
    expect(messages[2].reactions).toHaveLength(1);
    expect(messages[2].attachments).toHaveLength(1);
    const { room } = await get('user-vera', `/v1/chat/rooms/${LEGACY.runningRoom}`);
    expect([room.title, room.member.code.code, room.member.invitees.length]).toEqual(['Pricing call', '042017', 2]);
    const saved = await get('user-paul', `/v1/chat/saved?roomId=${LEGACY.endedRoom}`);
    expect(saved.items.map((i: { text: string }) => i.text)).toEqual(['Budget is 40k', 'Ask about the discount', 'Send the offer']);
    const file = await h.app.request(`/v1/chat/attachments/${saved.items[0].attachments[0].id}/content`, { headers: { authorization: `Bearer ${as('user-paul')}`, 'x-mb-org': north } });
    expect(await file.text()).toBe('made-up file');
  });

  // last: it writes
  it('can be written on like any database: the counters go on after the seeded rows', async () => {
    const top = async () => Number((await raw.query<{ n: string }>(`SELECT max(seq) AS n FROM sync_log`)).rows[0]!.n);
    const before = await top();
    const vera = { id: 'user-vera', email: 'vera@example.test', name: 'Vera' };
    const [r] = await h.push(vera, north, [{ mutationId: 'mut-new', type: 'task', id: 'task-new', data: { text: 'New' } }]);
    expect(r.status).toBe('ok');
    expect(await top()).toBe(before + 1);
    await h.repo.audit({ userId: 'user-vera', orgId: north }, 'test', 'org', north);
    const joined = await h.call('POST', `/v1/chat/rooms/${LEGACY.runningRoom}/join`, { as: as('user-lina'), org: north, body: { deviceId: 'phone-lina' } });
    expect(joined.status).toBe(200);
  });
});
