import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type Harness, type TestUser } from './harness.js';

const EVENT = { icalUid: 'evt-weekly@calendar', recurrenceStartUtc: '2026-12-16T09:00:00Z' };

describe.each(REPO_KINDS)('sync engine [%s]', (kind) => {
  let h: Harness;
  let ana: TestUser;
  let ben: TestUser;
  let cleo: TestUser;
  let org: string;

  beforeEach(async () => {
    h = await harness(kind);
    ana = await h.user('Ana');
    ben = await h.user('Ben');
    cleo = await h.user('Cleo');
    org = await h.team(ana, [
      [ben, 'editor'],
      [cleo, 'editor'],
    ]);
  });
  afterEach(() => h.close());

  const meeting = (id: string, data: Record<string, unknown>, baseVersion: number | null = null) => ({ mutationId: uid('mu'), type: 'meeting', id, baseVersion, data });
  const notes = (meetingId: string, kind: 'mine' | 'summary', markdown: string, baseVersion: number | null) => ({ mutationId: uid('mu'), type: 'notes', meetingId, kind, markdown, baseVersion });

  describe('optimistic concurrency', () => {
    it('stale summary edit returns conflict and keeps the client text as a conflict note', async () => {
      const m = uid('m');
      await h.push(ana, org, [meeting(m, { title: 'Weekly', visibility: 'shared', ...EVENT, attendees: [{ email: ben.email }] })]);
      const [v1] = await h.push(ana, org, [notes(m, 'summary', '# Summary v1', null)]);
      expect(v1.status).toBe('ok');
      expect(v1.record.version).toBe(1);

      // Ben (auto-shared participant) edits from version 1 → version 2.
      const [benEdit] = await h.push(ben, org, [notes(m, 'summary', '# Ben edit', 1)]);
      expect(benEdit.status).toBe('ok');
      expect(benEdit.record.version).toBe(2);

      // Ana's offline device still thinks it is at version 1.
      const [stale] = await h.push(ana, org, [notes(m, 'summary', '# Ana offline edit', 1)]);
      expect(stale.status).toBe('conflict');
      expect(stale.serverRecord.markdown).toBe('# Ben edit');
      expect(stale.conflictNoteId).toBeTruthy();

      const detail = await h.call('GET', `/v1/meetings/${m}`, { as: ana, org });
      const conflict = detail.json.notes.find((n: any) => n.id === stale.conflictNoteId);
      expect(conflict).toMatchObject({ kind: 'conflict', markdown: '# Ana offline edit', userId: ana.id });
      // The summary itself was not overwritten.
      expect(detail.json.notes.find((n: any) => n.kind === 'summary').markdown).toBe('# Ben edit');
      // Ana's conflict copy is hers: Ben does not see it.
      const benView = await h.call('GET', `/v1/meetings/${m}`, { as: ben, org });
      expect(benView.json.notes.some((n: any) => n.kind === 'conflict')).toBe(false);
    });

    it('re-sending identical text on a stale base is not a conflict', async () => {
      const m = uid('m');
      await h.push(ana, org, [meeting(m, { title: 'Solo' })]);
      await h.push(ana, org, [notes(m, 'summary', 'same', null)]);
      const [again] = await h.push(ana, org, [notes(m, 'summary', 'same', null)]);
      expect(again.status).toBe('ok');
      expect(again.record.version).toBe(1);
    });

    it('stale meeting version returns conflict with server record and conflict note', async () => {
      const m = uid('m');
      await h.push(ana, org, [meeting(m, { title: 'Draft' })]);
      const [ok] = await h.push(ana, org, [meeting(m, { title: 'Renamed' }, 1)]);
      expect(ok.status).toBe('ok');
      expect(ok.record.version).toBe(2);
      const [stale] = await h.push(ana, org, [meeting(m, { title: 'Other device title' }, 1)]);
      expect(stale.status).toBe('conflict');
      expect(stale.serverRecord).toMatchObject({ title: 'Renamed', version: 2 });
      const detail = await h.call('GET', `/v1/meetings/${m}`, { as: ana, org });
      expect(detail.json.notes.find((n: any) => n.id === stale.conflictNoteId).markdown).toContain('Other device title');
    });

    it('stale task version returns conflict without applying', async () => {
      const t = uid('t');
      await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: t, baseVersion: null, data: { text: 'Draft deck' } }]);
      await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: t, baseVersion: 1, data: { done: true } }]);
      const [stale] = await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: t, baseVersion: 1, data: { text: 'Lost?' } }]);
      expect(stale.status).toBe('conflict');
      expect(stale.serverRecord).toMatchObject({ text: 'Draft deck', done: true, version: 2 });
    });
  });

  it('push is idempotent per mutationId', async () => {
    const m = uid('m');
    const mut = meeting(m, { title: 'Once' });
    const [first] = await h.push(ana, org, [mut]);
    const [replay] = await h.push(ana, org, [mut]);
    expect(replay).toEqual(first);
    const list = await h.call('GET', '/v1/meetings', { as: ana, org });
    expect(list.json.meetings.filter((x: any) => x.id === m)).toHaveLength(1);
    expect(list.json.meetings.find((x: any) => x.id === m).version).toBe(1);
  });

  describe('canonical (ical_uid, recurrence_start_utc) dedupe and auto-sharing', () => {
    it('shares a calendar meeting with org members on the invite', async () => {
      const m = uid('m');
      const [r] = await h.push(ana, org, [
        meeting(m, {
          title: 'Planning',
          visibility: 'shared',
          ...EVENT,
          attendees: [{ email: 'BEN@example.com', name: 'Ben' }, { email: 'outsider@elsewhere.com' }, { email: ana.email }],
        }),
      ]);
      expect(r.status).toBe('ok');
      const detail = await h.call('GET', `/v1/meetings/${m}`, { as: ben, org });
      expect(detail.status).toBe(200);
      expect(detail.json.participants.map((p: any) => p.userId)).toEqual([ben.id]);
      expect(detail.json.participants[0]).toMatchObject({ role: 'editor', autoShared: true });
      // Cleo was not invited.
      expect((await h.call('GET', `/v1/meetings/${m}`, { as: cleo, org })).status).toBe(404);
    });

    it('a second push of the same occurrence merges into the canonical meeting', async () => {
      const m1 = uid('m');
      await h.push(ana, org, [meeting(m1, { title: 'Planning', visibility: 'shared', ...EVENT, attendees: [{ email: ben.email }] })]);
      const m2 = uid('m');
      // Same instant, different offset formatting: still the same occurrence.
      const [r] = await h.push(ben, org, [
        meeting(m2, { title: 'Planning (Ben)', visibility: 'shared', icalUid: EVENT.icalUid, recurrenceStartUtc: '2026-12-16T10:00:00+01:00', transcript: { segments: [] } }),
      ]);
      expect(r.status).toBe('merged');
      expect(r.canonicalId).toBe(m1);
      expect(r.conflictNoteId).toBeTruthy();
      expect((await h.call('GET', `/v1/meetings/${m2}`, { as: ben, org })).status).toBe(404);
    });

    it('rejects a duplicate occurrence the pusher cannot see', async () => {
      await h.push(ana, org, [meeting(uid('m'), { title: 'Private 1:1', ...EVENT })]);
      const [r] = await h.push(cleo, org, [meeting(uid('m'), { title: 'Mine too', ...EVENT })]);
      expect(r).toMatchObject({ status: 'rejected', reason: 'event_recorded_by_someone_else' });
    });

    it('a deleted meeting frees its occurrence', async () => {
      const m1 = uid('m');
      await h.push(ana, org, [meeting(m1, { title: 'Old', ...EVENT })]);
      await h.push(ana, org, [meeting(m1, { deleted: true }, 1)]);
      const [r] = await h.push(cleo, org, [meeting(uid('m'), { title: 'New', ...EVENT })]);
      expect(r.status).toBe('ok');
    });
  });

  describe('task assignment', () => {
    it('matches owner_label to an attendee and proposes; the assignee accepts or declines', async () => {
      const m = uid('m');
      await h.push(ana, org, [meeting(m, { title: 'Ops', visibility: 'shared', ...EVENT, attendees: [{ email: ben.email, name: 'Ben' }, { email: cleo.email, name: 'Cleo' }] })]);
      const t1 = uid('t');
      const t2 = uid('t');
      const t3 = uid('t');
      const results = await h.push(ana, org, [
        { mutationId: uid('mu'), type: 'task', id: t1, baseVersion: null, data: { meetingId: m, text: 'Send recap', ownerLabel: 'ben' } },
        { mutationId: uid('mu'), type: 'task', id: t2, baseVersion: null, data: { meetingId: m, text: 'Book room', ownerLabel: cleo.email } },
        { mutationId: uid('mu'), type: 'task', id: t3, baseVersion: null, data: { meetingId: m, text: 'Self', ownerLabel: 'Ana' } },
      ]);
      expect(results.map((r) => r.status)).toEqual(['ok', 'ok', 'ok']);
      expect(results[0].record).toMatchObject({ assigneeUserId: ben.id, assignmentStatus: 'proposed' });
      expect(results[1].record).toMatchObject({ assigneeUserId: cleo.id, assignmentStatus: 'proposed' });
      expect(results[2].record).toMatchObject({ assigneeUserId: ana.id, assignmentStatus: 'accepted' });

      // Only the assignee decides.
      expect((await h.call('POST', `/v1/tasks/${t1}/assignment`, { as: cleo, org, body: { decision: 'accept' } })).status).toBe(403);
      const acc = await h.call('POST', `/v1/tasks/${t1}/assignment`, { as: ben, org, body: { decision: 'accept' } });
      expect(acc.status).toBe(200);
      expect(acc.json.task.assignmentStatus).toBe('accepted');
      const dec = await h.call('POST', `/v1/tasks/${t2}/assignment`, { as: cleo, org, body: { decision: 'decline' } });
      expect(dec.json.task).toMatchObject({ assignmentStatus: 'declined', assigneeUserId: cleo.id });
      expect((await h.call('POST', `/v1/tasks/${uid('t')}/assignment`, { as: ben, org, body: { decision: 'accept' } })).status).toBe(404);
    });

    it('clients cannot set assignment fields directly', async () => {
      const t = uid('t');
      const r = await h.call('POST', '/v1/sync/push', {
        as: ana,
        org,
        body: { mutations: [{ mutationId: uid('mu'), type: 'task', id: t, baseVersion: null, data: { text: 'x', assignmentStatus: 'accepted', assigneeUserId: ben.id } }] },
      });
      expect(r.json.results[0].record).toMatchObject({ assigneeUserId: null, assignmentStatus: 'accepted' });
    });
  });

  describe('pull', () => {
    it('returns changes after the cursor, pages with more, and carries tombstones', async () => {
      const ids = [uid('m'), uid('m'), uid('m')];
      for (const id of ids) await h.push(ana, org, [meeting(id, { title: id })]);
      const p1 = await h.call('GET', '/v1/sync/pull?cursor=0&limit=2', { as: ana, org });
      expect(p1.json).toMatchObject({ more: true });
      expect(typeof p1.json.epoch).toBe('string');
      expect(p1.json.serverTime).toBe('2026-12-16T10:00:00.000Z');
      expect(p1.json.changes.map((c: any) => c.id)).toEqual(ids.slice(0, 2));
      const p2 = await h.call('GET', `/v1/sync/pull?cursor=${p1.json.cursor}&limit=2`, { as: ana, org });
      expect(p2.json.changes.map((c: any) => c.id)).toEqual([ids[2]]);
      expect(p2.json.more).toBe(false);

      await h.push(ana, org, [meeting(ids[0]!, { deleted: true }, 1)]);
      const p3 = await h.call('GET', `/v1/sync/pull?cursor=${p2.json.cursor}`, { as: ana, org });
      expect(p3.json.changes).toHaveLength(1);
      expect(p3.json.changes[0]).toMatchObject({ entity: 'meeting', id: ids[0], deleted: true });
    });

    it("never returns another user's private meeting, personal notes or time entries", async () => {
      const m = uid('m');
      await h.push(ana, org, [meeting(m, { title: 'Ana private' }), notes(m, 'mine', 'secret', null)]);
      await h.push(ana, org, [{ mutationId: uid('mu'), type: 'time_entry', id: uid('te'), data: { label: 'Focus', startedAt: '2026-12-16T08:00:00Z', source: 'timer' } }]);
      const benPull = await h.call('GET', '/v1/sync/pull?cursor=0', { as: ben, org });
      expect(benPull.json.changes).toEqual([]);
      const anaPull = await h.call('GET', '/v1/sync/pull?cursor=0', { as: ana, org });
      expect(anaPull.json.changes.map((c: any) => c.entity).sort()).toEqual(['meeting', 'note', 'time_entry']);
    });

    it("keeps each participant's 'mine' notes private on a shared meeting", async () => {
      const m = uid('m');
      await h.push(ana, org, [meeting(m, { title: 'Shared', visibility: 'shared', ...EVENT, attendees: [{ email: ben.email }] })]);
      await h.push(ana, org, [notes(m, 'mine', 'ana only', null)]);
      const [benMine] = await h.push(ben, org, [notes(m, 'mine', 'ben only', null)]);
      expect(benMine.status).toBe('ok');
      const benView = await h.call('GET', `/v1/meetings/${m}`, { as: ben, org });
      expect(benView.json.notes.map((n: any) => n.markdown)).toEqual(['ben only']);
    });
  });

  describe('pull after access is granted later', () => {
    const cursorOf = async (u: TestUser) => (await h.call('GET', '/v1/sync/pull?cursor=0&limit=1000', { as: u, org })).json.cursor as number;

    it('delivers existing folder content to a member added after it was written', async () => {
      const folder = uid('f');
      const m = uid('m');
      const t = uid('t');
      await h.push(ana, org, [
        { mutationId: uid('mu'), type: 'folder', id: folder, data: { name: 'Board' } },
        meeting(m, { title: 'Q4 board', visibility: 'shared', folderId: folder }),
        notes(m, 'summary', 'Q4 summary', null),
        { mutationId: uid('mu'), type: 'task', id: t, baseVersion: null, data: { meetingId: m, text: 'Prep numbers' } },
      ]);
      const cursor = await cursorOf(ben);
      expect((await h.call('GET', `/v1/sync/pull?cursor=${cursor}`, { as: ben, org })).json.changes).toEqual([]);

      expect((await h.call('POST', `/v1/folders/${folder}/members`, { as: ana, org, body: { email: ben.email, role: 'viewer' } })).status).toBe(201);
      const after = await h.call('GET', `/v1/sync/pull?cursor=${cursor}`, { as: ben, org });
      const got = after.json.changes.map((c: any) => `${c.entity}:${c.entity === 'note' ? c.data.markdown : c.id}`).sort();
      expect(got).toEqual([`folder:${folder}`, `meeting:${m}`, 'note:Q4 summary', `task:${t}`].sort());
    });

    it('delivers a meeting and its notes and tasks when it flips from private to shared', async () => {
      const m = uid('m');
      const t = uid('t');
      await h.push(ana, org, [
        meeting(m, { title: '1:1', visibility: 'private', icalUid: 'flip@cal', recurrenceStartUtc: '2026-12-16T09:00:00Z', attendees: [{ email: ben.email }] }),
        notes(m, 'summary', 'agenda', null),
        { mutationId: uid('mu'), type: 'task', id: t, baseVersion: null, data: { meetingId: m, text: 'Follow-up' } },
      ]);
      const cursor = await cursorOf(ben);
      const [flip] = await h.push(ana, org, [meeting(m, { visibility: 'shared' }, 1)]);
      expect(flip.status).toBe('ok');
      const after = await h.call('GET', `/v1/sync/pull?cursor=${cursor}`, { as: ben, org });
      expect(after.json.changes.map((c: any) => c.entity).sort()).toEqual(['meeting', 'note', 'task']);
    });
  });

  it('agent lists page by (updatedAt, id) without skipping rows that share a timestamp', async () => {
    // The test clock is frozen, so all five tasks get the same updatedAt.
    const ids = Array.from({ length: 5 }, () => uid('t'));
    await h.push(ana, org, ids.map((id) => ({ mutationId: uid('mu'), type: 'task', id, baseVersion: null, data: { text: id } })));
    const seen: string[] = [];
    let q = '';
    for (let page = 0; page < 5; page++) {
      const r = await h.call('GET', `/v1/tasks?limit=2${q}`, { as: ana, org });
      seen.push(...r.json.tasks.map((t: any) => t.id));
      if (!r.json.next) break;
      q = `&since=${encodeURIComponent(r.json.next.since)}&after=${encodeURIComponent(r.json.next.after)}`;
    }
    expect(seen.sort()).toEqual([...ids].sort());
  });

  it('stores timeline items pushed with a meeting', async () => {
    const m = uid('m');
    await h.push(ana, org, [meeting(m, { title: 'T', timeline: [{ id: uid('tl'), label: 'Decision', atText: '12:30', kind: 'decision' }] })]);
    const r = await h.call('GET', `/v1/timeline?meetingId=${m}`, { as: ana, org });
    expect(r.json.timeline).toHaveLength(1);
    expect(r.json.timeline[0]).toMatchObject({ label: 'Decision', atText: '12:30' });
  });

  describe('ideation notes and structured tasks', () => {
    const task = (id: string, data: Record<string, unknown>, baseVersion: number | null = null) => ({ mutationId: uid('mu'), type: 'task', id, baseVersion, data });
    const pulled = async (entity: string, id: string) => {
      const r = await h.call('GET', '/v1/sync/pull?cursor=0&limit=500', { as: ana, org });
      return r.json.changes.filter((c: any) => c.entity === entity && c.id === id).at(-1).data;
    };

    it('round-trips noteKind and ideationFramework, defaulting to a plain meeting', async () => {
      const plain = uid('m');
      const idea = uid('m');
      const [p] = await h.push(ana, org, [meeting(plain, { title: 'Standup' })]);
      expect(p.record).toMatchObject({ noteKind: 'meeting', ideationFramework: null });

      await h.push(ana, org, [meeting(idea, { title: 'Brainstorm', noteKind: 'ideation', ideationFramework: 'scamper' })]);
      expect(await pulled('meeting', idea)).toMatchObject({ noteKind: 'ideation', ideationFramework: 'scamper' });

      const [u] = await h.push(ana, org, [meeting(idea, { ideationFramework: 'six_hats' }, 1)]);
      expect(u.record).toMatchObject({ noteKind: 'ideation', ideationFramework: 'six_hats', version: 2 });
      await h.push(ana, org, [meeting(idea, { ideationFramework: null }, 2)]);
      expect(await pulled('meeting', idea)).toMatchObject({ noteKind: 'ideation', ideationFramework: null, version: 3 });
      expect(await pulled('meeting', plain)).toMatchObject({ noteKind: 'meeting', ideationFramework: null });
    });

    it('round-trips subtasks, source quote and urgency on tasks', async () => {
      const t = uid('t');
      const plain = uid('t');
      const subtasks = [
        { id: 's1', text: 'Draft outline', done: false },
        { id: 's2', text: 'Review with Ben', done: true, nested: { estimate: 15 } },
      ];
      await h.push(ana, org, [task(plain, { text: 'Plain' })]);
      expect(await pulled('task', plain)).toMatchObject({ subtasks: null, sourceQuote: null, sourceSpeaker: null, sourceTsMs: null, urgency: null, urgencyReason: null });

      const [ins] = await h.push(ana, org, [
        task(t, {
          text: 'Write the launch post',
          subtasks,
          sourceQuote: 'Can you write the launch post by Friday?',
          sourceSpeaker: 'Ben',
          sourceTsMs: 754_321,
          urgency: 'high',
          urgencyReason: 'Launch is Monday',
        }),
      ]);
      expect(ins.status).toBe('ok');
      const got = await pulled('task', t);
      expect(got.subtasks).toEqual(subtasks);
      expect(got).toMatchObject({ sourceQuote: 'Can you write the launch post by Friday?', sourceSpeaker: 'Ben', sourceTsMs: 754_321, urgency: 'high', urgencyReason: 'Launch is Monday' });

      const next = [{ id: 's1', text: 'Draft outline', done: true }];
      const [upd] = await h.push(ana, org, [task(t, { subtasks: next, urgency: 'low', urgencyReason: null }, 1)]);
      expect(upd.status).toBe('ok');
      const after = await pulled('task', t);
      expect(after.subtasks).toEqual(next);
      expect(after).toMatchObject({ urgency: 'low', urgencyReason: null, sourceQuote: 'Can you write the launch post by Friday?', sourceTsMs: 754_321, version: 2 });

      await h.push(ana, org, [task(t, { subtasks: null }, 2)]);
      expect((await pulled('task', t)).subtasks).toBeNull();
    });

    it('rejects an out-of-range sourceTsMs instead of failing in the database', async () => {
      const r = await h.call('POST', '/v1/sync/push', { as: ana, org, body: { mutations: [task(uid('t'), { text: 'x', sourceTsMs: Date.now() })] } });
      expect(r.status).toBe(400);
    });
  });

  it('validates the push body', async () => {
    const r = await h.call('POST', '/v1/sync/push', { as: ana, org, body: { mutations: [{ type: 'meeting' }] } });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('invalid_request');
  });
});
