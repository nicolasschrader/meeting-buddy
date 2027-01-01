import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCHEMA_SQL } from '../src/db/migrate.js';
import type { SqlDb } from '../src/db/pgRepo.js';
import { pglite } from './harness.js';
import { dumpRows } from './legacyData.js';

/**
 * Executes schema.sql in real Postgres (PGlite) and checks the policies with raw SQL as mb_app,
 * with no application code in between.
 */
describe('schema.sql + row-level security', () => {
  let db: PGlite;

  /** Runs statements as `userId` in `orgId`, exactly as PgRepo does. Returns the last result's rows. */
  async function as(userId: string | null, orgId: string | null, sql: string, params: unknown[] = []) {
    return db.transaction(async (tx) => {
      if (userId) await tx.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
      if (orgId) await tx.query(`SELECT set_config('app.current_org_id', $1, true)`, [orgId]);
      await tx.query('SET LOCAL ROLE mb_app');
      return (await tx.query<Record<string, unknown>>(sql, params)).rows;
    });
  }
  const errCode = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (e) {
      return (e as { code?: string }).code ?? String(e);
    }
  };

  beforeAll(async () => {
    db = (await pglite()).raw;
    // Seed as the owner (bypasses RLS, like migrations and better-auth do).
    await db.exec(`
      INSERT INTO users (id, name, email) VALUES ('ana','Ana','ana@x.com'), ('ben','Ben','ben@x.com'), ('vic','Vic','vic@x.com'), ('eve','Eve','eve@y.com');
      INSERT INTO orgs (id, name, slug) VALUES ('o1','One','one'), ('o2','Two','two');
      INSERT INTO org_members (org_id, user_id, role) VALUES ('o1','ana','admin'), ('o1','ben','editor'), ('o1','vic','editor'), ('o2','eve','admin');
      INSERT INTO folders (id, org_id, name, is_shared) VALUES ('f1','o1','Sales', true);
      INSERT INTO folder_members (folder_id, user_id, role) VALUES ('f1','ana','admin'), ('f1','vic','viewer');
      INSERT INTO meetings (id, org_id, owner_user_id, visibility, title) VALUES ('m_private','o1','ana','private','Private 1:1');
      INSERT INTO meetings (id, org_id, owner_user_id, visibility, title, folder_id) VALUES ('m_folder','o1','ana','shared','Pipeline', 'f1');
      INSERT INTO meetings (id, org_id, owner_user_id, visibility, title) VALUES ('m_invite','o1','ana','shared','Invite only');
      INSERT INTO meeting_participants (meeting_id, user_id, role) VALUES ('m_invite','ben','editor');
      INSERT INTO meeting_notes (id, meeting_id, user_id, kind, markdown) VALUES ('n_sum','m_folder','ana','summary','S'), ('n_mine','m_folder','ana','mine','ana private');
      INSERT INTO meeting_tasks (id, org_id, meeting_id, creator_user_id, text) VALUES ('t1','o1','m_private','ana','secret task');
      INSERT INTO time_entries (id, org_id, user_id, label, started_at, source) VALUES ('te1','o1','ana','Focus', now(), 'timer');
      INSERT INTO personal_access_tokens (id, org_id, user_id, name, secret_hash, scopes) VALUES ('p1','o1','ana','bot', decode(repeat('ab',32),'hex'), ARRAY['meetings:read']);
      INSERT INTO recording_leases (org_id, ical_uid, recurrence_start_utc, holder_user_id, holder_name, expires_at) VALUES ('o1','e1','2026-12-16T09:00:00Z','ana','Ana', now() + interval '1 hour');
      INSERT INTO sync_log (org_id, entity, entity_id) VALUES ('o2','meeting','other');
    `);
  });
  afterAll(() => db.close());

  it('is idempotent (runs again cleanly)', async () => {
    await db.exec(SCHEMA_SQL);
    expect((await db.query(`SELECT count(*)::int AS n FROM meetings`)).rows[0]).toEqual({ n: 3 });
  });

  it('upgrades a database created before the ideation/structured-task columns, keeping its rows', async () => {
    await db.exec(`
      ALTER TABLE meetings DROP COLUMN note_kind, DROP COLUMN ideation_framework;
      ALTER TABLE meeting_tasks DROP COLUMN subtasks, DROP COLUMN source_quote, DROP COLUMN source_speaker,
        DROP COLUMN source_ts_ms, DROP COLUMN urgency, DROP COLUMN urgency_reason;
    `);
    await db.exec(SCHEMA_SQL);
    await db.exec(SCHEMA_SQL);
    const meetings = (await db.query(`SELECT id, title, note_kind, ideation_framework FROM meetings ORDER BY id`)).rows;
    expect(meetings).toEqual([
      { id: 'm_folder', title: 'Pipeline', note_kind: 'meeting', ideation_framework: null },
      { id: 'm_invite', title: 'Invite only', note_kind: 'meeting', ideation_framework: null },
      { id: 'm_private', title: 'Private 1:1', note_kind: 'meeting', ideation_framework: null },
    ]);
    expect((await db.query(`SELECT id, text, subtasks, source_quote, source_speaker, source_ts_ms, urgency, urgency_reason FROM meeting_tasks`)).rows).toEqual([
      { id: 't1', text: 'secret task', subtasks: null, source_quote: null, source_speaker: null, source_ts_ms: null, urgency: null, urgency_reason: null },
    ]);
  });

  it('creates every table and enables RLS where required', async () => {
    const tables = (await db.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace`,
    )).rows;
    const byName = new Map(tables.map((t) => [t.relname, t.relrowsecurity]));
    for (const t of ['users', 'sessions', 'accounts', 'verifications', 'orgs', 'org_members', 'folders', 'folder_members', 'meetings', 'meeting_participants', 'meeting_notes', 'meeting_tasks', 'meeting_timeline', 'time_entries', 'recording_leases', 'personal_access_tokens', 'sync_log', 'audit_log']) {
      expect(byName.has(t), t).toBe(true);
    }
    for (const t of ['folders', 'meetings', 'meeting_notes', 'meeting_tasks', 'time_entries', 'recording_leases', 'personal_access_tokens']) {
      expect(byName.get(t), `RLS on ${t}`).toBe(true);
    }
    const role = (await db.query<{ rolsuper: boolean; rolbypassrls: boolean; rolcanlogin: boolean }>(`SELECT rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'mb_app'`)).rows[0];
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcanlogin: false });
  });

  it('has the canonical partial unique index on (org_id, ical_uid, recurrence_start_utc)', async () => {
    const idx = (await db.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE indexname = 'meetings_canonical_event_idx'`)).rows[0]!.indexdef;
    expect(idx).toContain('UNIQUE INDEX');
    expect(idx).toContain('(org_id, ical_uid, recurrence_start_utc)');
    expect(idx).toMatch(/WHERE \(\(ical_uid IS NOT NULL\) AND \(deleted_at IS NULL\)\)/);
    await db.exec(`INSERT INTO meetings (id, org_id, owner_user_id, ical_uid, recurrence_start_utc) VALUES ('d1','o1','ana','uid','2026-01-01T00:00:00Z')`);
    expect(await errCode(db.exec(`INSERT INTO meetings (id, org_id, owner_user_id, ical_uid, recurrence_start_utc) VALUES ('d2','o1','ben','uid','2026-01-01T01:00:00+01:00')`))).toBe('23505');
    await db.exec(`UPDATE meetings SET deleted_at = now() WHERE id = 'd1'; INSERT INTO meetings (id, org_id, owner_user_id, ical_uid, recurrence_start_utc) VALUES ('d3','o1','ben','uid','2026-01-01T00:00:00Z'); DELETE FROM meetings WHERE id IN ('d1','d3');`);
  });

  it('fails closed without context', async () => {
    expect(await as(null, null, `SELECT id FROM meetings`)).toEqual([]);
    expect(await as(null, null, `SELECT id FROM personal_access_tokens`)).toEqual([]);
    // A user id without the org (or the wrong org) sees nothing either.
    expect(await as('ana', null, `SELECT id FROM meetings`)).toEqual([]);
    expect(await as('ana', 'o2', `SELECT id FROM meetings`)).toEqual([]);
  });

  it('meetings: owner sees all, participants and folder members see shared only', async () => {
    const ids = async (u: string) => (await as(u, 'o1', `SELECT id FROM meetings ORDER BY id`)).map((r) => r.id);
    expect(await ids('ana')).toEqual(['m_folder', 'm_invite', 'm_private']);
    expect(await ids('ben')).toEqual(['m_invite']);
    expect(await ids('vic')).toEqual(['m_folder']);
    expect(await as('eve', 'o1', `SELECT id FROM meetings`)).toEqual([]);
  });

  it('viewer cannot mutate; editor participant can', async () => {
    expect(await as('vic', 'o1', `UPDATE meetings SET title = 'x' WHERE id = 'm_folder' RETURNING id`)).toEqual([]);
    expect(await errCode(as('vic', 'o1', `INSERT INTO meeting_notes (id, meeting_id, user_id, kind, markdown) VALUES ('nv','m_folder','vic','summary','x')`))).toBe('42501');
    expect(await as('vic', 'o1', `UPDATE meeting_notes SET markdown = 'x', user_id = 'vic' WHERE id = 'n_sum' RETURNING id`)).toEqual([]);
    expect(await errCode(as('vic', 'o1', `INSERT INTO meeting_tasks (id, org_id, meeting_id, creator_user_id, text) VALUES ('tv','o1','m_folder','vic','x')`))).toBe('42501');
    expect(await as('ben', 'o1', `UPDATE meetings SET title = 'Edited' WHERE id = 'm_invite' RETURNING title`)).toEqual([{ title: 'Edited' }]);
  });

  it("notes: 'mine' is private to its author, summary follows the meeting", async () => {
    expect((await as('vic', 'o1', `SELECT id FROM meeting_notes ORDER BY id`)).map((r) => r.id)).toEqual(['n_sum']);
    expect((await as('ana', 'o1', `SELECT id FROM meeting_notes ORDER BY id`)).map((r) => r.id)).toEqual(['n_mine', 'n_sum']);
  });

  /** Ben's shared meeting in f1, where he has no role, and a folder of Ana's alone. Undone by the caller's rollback. */
  const inFolder = `INSERT INTO meetings (id, org_id, owner_user_id, visibility, title, folder_id) VALUES ('m_ben','o1','ben','shared','Ben''s', 'f1');
    INSERT INTO meeting_participants (meeting_id, user_id, role) VALUES ('m_folder','ben','editor');
    INSERT INTO folders (id, org_id, name) VALUES ('f_ana','o1','Only Ana');`;
  const outOfFolder = `DELETE FROM meetings WHERE id = 'm_ben'; DELETE FROM meeting_participants WHERE meeting_id = 'm_folder'; DELETE FROM folders WHERE id = 'f_ana';`;
  const titles = `UPDATE meetings SET title = title || '!' WHERE id = ANY($1) RETURNING id`;

  it('a meeting stays in its folder without a role there, but nobody without one puts it into a folder', async () => {
    await db.exec(inFolder);
    try {
      expect(await as('ben', 'o1', `UPDATE meetings SET visibility = 'private' WHERE id = 'm_ben' RETURNING folder_id`)).toEqual([{ folder_id: 'f1' }]);
      expect(await as('ben', 'o1', `UPDATE meetings SET deleted_at = now(), folder_id = 'f1' WHERE id = 'm_ben' RETURNING folder_id`)).toEqual([{ folder_id: 'f1' }]);
      expect(await as('ben', 'o1', titles, [['m_folder']])).toEqual([{ id: 'm_folder' }]);
      for (const m of ['m_ben', 'm_folder', 'm_invite']) {
        const before = (await db.query(`SELECT * FROM meetings WHERE id = $1`, [m])).rows;
        for (const f of m === 'm_invite' ? ['f1', 'f_ana', 'f_none'] : ['f_ana', 'f_none']) expect(await errCode(as('ben', 'o1', `UPDATE meetings SET folder_id = $2 WHERE id = $1`, [m, f])), `${m} into ${f}`).toBe('42501');
        expect((await db.query(`SELECT * FROM meetings WHERE id = $1`, [m])).rows).toEqual(before);
      }
      // two connections can't be tested here: as STABLE it would miss a move committed while the statement waits
      expect((await db.query(`SELECT provolatile FROM pg_proc WHERE proname = 'mb_meeting_in_folder'`)).rows).toEqual([{ provolatile: 'v' }]);
      // one statement for two meetings: each counts for itself
      expect(await errCode(as('ben', 'o1', `UPDATE meetings SET folder_id = 'f1' WHERE id IN ('m_ben', 'm_invite')`))).toBe('42501');
      // out of the folder, and then it is no longer the one it is in
      expect(await as('ben', 'o1', `UPDATE meetings SET folder_id = NULL WHERE id = 'm_ben' RETURNING id`)).toEqual([{ id: 'm_ben' }]);
      expect(await errCode(as('ben', 'o1', `UPDATE meetings SET folder_id = 'f1' WHERE id = 'm_ben'`))).toBe('42501');
    } finally {
      await db.exec(outOfFolder);
    }
  });

  it("only the owner moves a meeting, and the record of where it was shared last is the database's own", async () => {
    await db.exec(`${inFolder} INSERT INTO meetings (id, org_id, owner_user_id, title, folder_id) VALUES ('m_filed','o1','ben','Never shared','f1');`);
    const recorded = async () => (await db.query(`SELECT shared_folder_id AS f FROM meetings WHERE id = 'm_ben'`)).rows[0];
    try {
      // ana is an admin of the folder and of the team
      for (const to of ['NULL', `'f_ana'`]) expect(await errCode(as('ana', 'o1', `UPDATE meetings SET folder_id = ${to} WHERE id = 'm_ben'`))).toBe('42501');
      for (const more of ['', `, shared_folder_id = 'f1'`]) expect(await errCode(as('ben', 'o1', `UPDATE meetings SET visibility = 'shared'${more} WHERE id = 'm_filed'`))).toBe('42501');
      // vic only reads in the folder
      await db.exec(`UPDATE meetings SET owner_user_id = 'vic' WHERE id = 'm_filed'`);
      expect(await errCode(as('vic', 'o1', `UPDATE meetings SET visibility = 'shared' WHERE id = 'm_filed'`))).toBe('42501');
      expect(await as('vic', 'o1', `UPDATE meetings SET folder_id = NULL WHERE id = 'm_filed' RETURNING id`)).toEqual([{ id: 'm_filed' }]);
      expect(await errCode(as('vic', 'o1', `UPDATE meetings SET folder_id = 'f1' WHERE id = 'm_filed'`))).toBe('42501');

      for (const [set, f] of [
        [`title = 'x', shared_folder_id = 'f_ana'`, null],
        [`visibility = 'private', shared_folder_id = 'f_ana'`, 'f1'],
        [`title = 'y', shared_folder_id = NULL`, 'f1'],
        [`visibility = 'shared'`, 'f1'],
        [`folder_id = NULL, shared_folder_id = 'f1'`, null],
      ]) {
        expect(await as('ben', 'o1', `UPDATE meetings SET ${set} WHERE id = 'm_ben' RETURNING id`)).toEqual([{ id: 'm_ben' }]);
        expect(await recorded()).toEqual({ f });
      }
      await as('ben', 'o1', `INSERT INTO meetings (id, org_id, owner_user_id, title, shared_folder_id) VALUES ('m_forged','o1','ben','x','f_ana')`);
      expect(await errCode(as('ben', 'o1', `UPDATE meetings SET folder_id = 'f_ana' WHERE id = 'm_forged'`))).toBe('42501');
    } finally {
      await db.exec(`${outOfFolder} DELETE FROM meetings WHERE id IN ('m_filed', 'm_forged');`);
    }
  });

  it('an invited editor changes the content of a meeting and no other column, a new one neither', async () => {
    await db.exec(inFolder);
    const content = ['title', 'started_at', 'ended_at', 'transcript', 'note_kind', 'ideation_framework', 'audio_object_key'];
    // the database counts these itself, or ignores what is sent
    const own = ['version', 'updated_at', 'shared_folder_id'];
    const value: Record<string, string> = { deleted_at: 'now()', attendees: `'[{"email":"vic@x.com"}]'`, calendar_event: `'{}'`, recurrence_start_utc: 'now()', transcript: `'[]'`, started_at: 'now()', ended_at: 'now()', visibility: `'private'`, org_id: `'o2'`, folder_id: 'NULL', version: 'version + 1', updated_at: 'now()' };
    try {
      const columns = (await db.query<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'meetings' ORDER BY 1`)).rows.map((r) => r.name);
      for (const column of columns) {
        const change = as('ben', 'o1', `UPDATE meetings SET ${column} = ${value[column] ?? `'ben'`} WHERE id = 'm_folder'`);
        expect(await errCode(change), column).toBe([...content, ...own].includes(column) ? 'ok' : '42501');
      }
      // ana writes in the folder, the meeting is ben's
      for (const set of ['deleted_at = now()', `attendees = '[]'`]) expect(await as('ana', 'o1', `UPDATE meetings SET ${set} WHERE id = 'm_ben' RETURNING id`)).toEqual([{ id: 'm_ben' }]);
    } finally {
      await db.exec(outOfFolder);
      await db.exec(`UPDATE meetings SET title = 'Pipeline', transcript = NULL WHERE id = 'm_folder'`);
    }
  });

  it('an installation with the former rule for changing a meeting gets the new one at the next start, and keeps every row', async () => {
    await db.exec(inFolder);
    try {
      await db.exec(`DROP POLICY mb_meetings_update ON meetings;
        DROP FUNCTION IF EXISTS mb_meeting_in_folder(TEXT, TEXT);
        DROP TRIGGER IF EXISTS mb_meeting_change ON meetings;
        ALTER TABLE meetings DROP COLUMN IF EXISTS shared_folder_id;
        CREATE POLICY mb_meetings_update ON meetings FOR UPDATE TO mb_app
          USING (org_id = mb_org() AND mb_can_write(mb_meeting_role(id)))
          WITH CHECK (org_id = mb_org() AND (folder_id IS NULL OR mb_folder_role(folder_id) IS NOT NULL));`);
      expect(await errCode(as('ben', 'o1', titles, [['m_ben']]))).toBe('42501');
      const sql: SqlDb = { transaction: (fn) => db.transaction((tx) => fn(tx as never)), close: async () => undefined };
      const before = await dumpRows(sql);
      await db.exec(SCHEMA_SQL);
      const after = await dumpRows(sql);
      // the one new column is empty: what is shared today is recorded when it is taken back
      const newColumn = ', "shared_folder_id": null';
      expect(after.meetings!.every((row) => row.includes(newColumn))).toBe(true);
      expect({ ...after, meetings: after.meetings!.map((row) => row.replace(newColumn, '')) }).toEqual(before);
      expect(await as('ben', 'o1', titles, [['m_ben']])).toEqual([{ id: 'm_ben' }]);
      expect(await errCode(as('ben', 'o1', `UPDATE meetings SET folder_id = 'f_ana' WHERE id = 'm_ben'`))).toBe('42501');
      expect(await as('ben', 'o1', `UPDATE meetings SET visibility = 'private' WHERE id = 'm_ben' RETURNING id`)).toEqual([{ id: 'm_ben' }]);
      expect(await as('ben', 'o1', `UPDATE meetings SET visibility = 'shared' WHERE id = 'm_ben' RETURNING id`)).toEqual([{ id: 'm_ben' }]);
    } finally {
      await db.exec(outOfFolder);
    }
  });

  it('nobody can insert rows owned by someone else', async () => {
    expect(await errCode(as('ben', 'o1', `INSERT INTO meetings (id, org_id, owner_user_id, title) VALUES ('fake','o1','ana','x')`))).toBe('42501');
    expect(await errCode(as('ben', 'o1', `INSERT INTO meetings (id, org_id, owner_user_id, title) VALUES ('fake','o2','ben','x')`))).toBe('42501');
    expect(await errCode(as('ben', 'o1', `INSERT INTO time_entries (id, org_id, user_id, label, started_at, source) VALUES ('x','o1','ana','x',now(),'timer')`))).toBe('42501');
    expect(await errCode(as('ben', 'o1', `INSERT INTO recording_leases (org_id, ical_uid, recurrence_start_utc, holder_user_id, holder_name, expires_at) VALUES ('o1','e2',now(),'ana','Ana',now())`))).toBe('42501');
    expect(await errCode(as('vic', 'o1', `INSERT INTO meetings (id, org_id, owner_user_id, title, folder_id) VALUES ('vf','o1','vic','x','f1')`))).toBe('42501');
  });

  it('personal data stays personal: tasks, time entries, tokens', async () => {
    expect(await as('ben', 'o1', `SELECT id FROM meeting_tasks`)).toEqual([]);
    expect(await as('ben', 'o1', `SELECT id FROM time_entries`)).toEqual([]);
    expect(await as('ben', 'o1', `SELECT id FROM personal_access_tokens`)).toEqual([]);
    expect(await as('ben', 'o1', `UPDATE personal_access_tokens SET revoked_at = now() RETURNING id`)).toEqual([]);
    expect((await as('ana', 'o1', `SELECT id FROM personal_access_tokens`)).map((r) => r.id)).toEqual(['p1']);
    // The pre-auth lookup is owner-only.
    expect(await errCode(as('ana', 'o1', `SELECT * FROM mb_pat_lookup('p1')`))).toBe('42501');
    expect((await db.query(`SELECT id FROM mb_pat_lookup('p1')`)).rows).toEqual([{ id: 'p1' }]);
  });

  it('leases: org sees the holder; only you can be the holder; only the holder deletes', async () => {
    expect((await as('ben', 'o1', `SELECT holder_name FROM recording_leases`))).toEqual([{ holder_name: 'Ana' }]);
    expect(await as('eve', 'o2', `SELECT holder_name FROM recording_leases`)).toEqual([]);
    expect(await as('ben', 'o1', `DELETE FROM recording_leases RETURNING ical_uid`)).toEqual([]);
    expect(await errCode(as('ben', 'o1', `UPDATE recording_leases SET holder_name = 'x'`))).toBe('42501');
  });

  it('nobody can grant themselves membership (org, folder, meeting)', async () => {
    expect(await errCode(as('ben', 'o2', `INSERT INTO org_members (org_id, user_id, role) VALUES ('o2','ben','admin')`))).toBe('42501');
    // Non-admin updates match no rows (USING filters them out), so nothing changes.
    expect(await as('ben', 'o1', `UPDATE org_members SET role = 'admin' WHERE user_id = 'ben' RETURNING role`)).toEqual([]);
    expect(await errCode(as('ben', 'o1', `INSERT INTO folder_members (folder_id, user_id, role) VALUES ('f1','ben','admin')`))).toBe('42501');
    expect(await as('vic', 'o1', `UPDATE folder_members SET role = 'admin' WHERE user_id = 'vic' RETURNING role`)).toEqual([]);
    expect((await db.query(`SELECT role FROM org_members WHERE user_id = 'ben'`)).rows).toEqual([{ role: 'editor' }]);
    expect((await db.query(`SELECT role FROM folder_members WHERE user_id = 'vic'`)).rows).toEqual([{ role: 'viewer' }]);
    expect(await errCode(as('vic', 'o1', `INSERT INTO meeting_participants (meeting_id, user_id, role) VALUES ('m_folder','vic','editor')`))).toBe('42501');
    expect(await errCode(as('ben', 'o1', `INSERT INTO meeting_participants (meeting_id, user_id, role) VALUES ('m_invite','ben','admin')`))).toBe('42501');
    expect(await errCode(as('ben', 'o1', `INSERT INTO meeting_participants (meeting_id, user_id, role) VALUES ('m_invite','eve','editor')`))).toBe('42501');
    expect(await errCode(as('ben', 'o1', `DELETE FROM meeting_participants WHERE meeting_id = 'm_invite'`))).toBe('ok');
    expect(await as('ana', 'o1', `SELECT user_id FROM meeting_participants WHERE meeting_id = 'm_invite'`)).toEqual([{ user_id: 'ben' }]);
    // Who is only invited invites nobody else. The owner does.
    const inviteVic = `INSERT INTO meeting_participants (meeting_id, user_id, role) VALUES ('m_invite','vic','editor') RETURNING user_id`;
    expect(await errCode(as('ben', 'o1', inviteVic))).toBe('42501');
    expect(await as('ana', 'o1', inviteVic)).toEqual([{ user_id: 'vic' }]);
    await db.exec(`DELETE FROM meeting_participants WHERE meeting_id = 'm_invite' AND user_id = 'vic'`);
    // Org roster is readable by members only.
    expect((await as('ben', 'o1', `SELECT user_id FROM org_members ORDER BY user_id`)).map((r) => r.user_id)).toEqual(['ana', 'ben', 'vic']);
    expect(await as('eve', 'o1', `SELECT user_id FROM org_members`)).toEqual([]);
  });

  it('the creator becomes admin of a folder made in the same transaction, but cannot claim an orphaned one', async () => {
    const created = await db.transaction(async (tx) => {
      await tx.query(`SELECT set_config('app.current_user_id', 'ben', true), set_config('app.current_org_id', 'o1', true)`);
      await tx.query('SET LOCAL ROLE mb_app');
      await tx.query(`INSERT INTO folders (id, org_id, name) VALUES ('f_ben','o1','Ben')`);
      await tx.query(`INSERT INTO folder_members (folder_id, user_id, role) VALUES ('f_ben','ben','admin')`);
      return (await tx.query(`SELECT mb_folder_role('f_ben') AS r`)).rows[0];
    });
    expect(created).toEqual({ r: 'admin' });
    await db.exec(`INSERT INTO folders (id, org_id, name) VALUES ('f_orphan','o1','Orphan')`);
    expect(await errCode(as('ben', 'o1', `INSERT INTO folder_members (folder_id, user_id, role) VALUES ('f_orphan','ben','admin')`))).toBe('42501');
  });

  it('sync_log is org-scoped', async () => {
    expect(await as('ana', 'o1', `SELECT entity_id FROM sync_log`)).toEqual([]);
    expect(await as('eve', 'o2', `SELECT entity_id FROM sync_log`)).toEqual([{ entity_id: 'other' }]);
  });
});
