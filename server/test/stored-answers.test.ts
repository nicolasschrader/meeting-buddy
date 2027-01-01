import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type TestUser } from './harness.js';
import { dumpRows, LEGACY, seedLegacy } from './legacyData.js';
import { canRun, SERVER_KINDS, startServer } from './liveServer.js';

// docs/contracts/team-sync.md, "Repeating a change": rule 1 for every answer, rules 2 and 4 for meetings, own notes and summaries.
// Access to tasks, time entries and folders inside the same team is not built yet (PLAN.md, 1-03b-3): nothing here says it holds.

type Change = { mutationId: string; [field: string]: unknown };
const noAccess = (changes: Change[]) => changes.map(({ mutationId }) => ({ mutationId, status: 'forbidden', reason: 'no_access' }));
const MARK = 'Salary round';
const EVENT = { icalUid: 'evt@calendar', recurrenceStartUtc: '2026-12-16T09:00:00Z' };
const change = (type: string, fields: Record<string, unknown>): Change => ({ mutationId: uid('mu'), type, ...fields });
const meeting = (id: string, data: object, baseVersion: number | null = null) => change('meeting', { id, baseVersion, data });
const notes = (meetingId: string, kind: 'mine' | 'summary', baseVersion: number | null = null) => change('notes', { meetingId, kind, baseVersion, markdown: `${MARK} ${kind}` });
const task = (id: string, data: object, baseVersion: number | null = null) => change('task', { id, baseVersion, data });

for (const kind of SERVER_KINDS) {
  describe.runIf(canRun(kind))(`a stored answer and who may read it today [${kind}]`, () => {
    let h: Awaited<ReturnType<typeof startServer>>;
    let vera: TestUser;
    let paul: TestUser;
    let omar: TestUser;
    let north: string;
    let south: string;

    beforeAll(async () => {
      h = await startServer(kind);
      [vera, paul, omar] = [await h.user('Vera'), await h.user('Paul'), await h.user('Omar')];
    });
    afterAll(() => h?.close());
    beforeEach(async () => {
      north = await h.team(vera, [[paul, 'editor']]);
      south = await h.team(omar, [[paul, 'editor']]);
    });

    /** Everything the accounts can pull in both teams, with the positions in the change log, and every row where the test holds the database. */
    const state = async () => {
      const pulls = [];
      for (const [as, org] of [[vera, north], [paul, north], [paul, south], [omar, south]] as const) {
        const { status, json } = await h.call('GET', '/v1/sync/pull?limit=1000', { as, org });
        pulls.push({ status, ...json, serverTime: null });
      }
      return { pulls, rows: h.db && (await dumpRows(h.db)) };
    };

    /** Paul's changes in the north team, one for every kind of answer the server stores, and what he got for them. */
    async function paulsAnswers() {
      const [shared, own, gone, veras] = [uid('m'), uid('m'), uid('m'), uid('t')];
      const other = { ...EVENT, recurrenceStartUtc: '2026-12-17T09:00:00Z' };
      await h.push(vera, north, [
        meeting(shared, { title: MARK, visibility: 'shared', ...EVENT, attendees: [{ email: paul.email }], transcript: [{ text: MARK }] }),
        notes(shared, 'summary'),
        task(veras, { meetingId: shared, text: MARK, sourceQuote: MARK }),
        meeting(uid('m'), { title: 'Only Vera', ...other }),
      ]);
      const expected: Array<[string, Change]> = [
        ['ok', meeting(own, { title: MARK })],
        ['ok', meeting(gone, { title: MARK })],
        ['ok', meeting(gone, { deleted: true }, 1)],
        ['conflict', meeting(shared, { title: 'Old title' }, 7)],
        ['merged', meeting(uid('m'), { title: 'Same event', ...EVENT })],
        ['ok', notes(shared, 'mine')],
        ['conflict', notes(shared, 'mine', 7)],
        ['ok', notes(own, 'summary')],
        ['conflict', { ...notes(shared, 'summary', 7), markdown: 'Another text' }],
        ['ok', task(uid('t'), { meetingId: shared, text: MARK })],
        ['conflict', task(veras, { text: 'Old text' }, 7)],
        ['ok', change('time_entry', { id: uid('te'), data: { label: MARK, startedAt: '2026-12-16T09:00:00Z', source: 'meeting', meetingId: shared } })],
        ['ok', change('folder', { id: uid('f'), data: { name: MARK } })],
        ['rejected', meeting(uid('m'), { title: 'Same event as hers', ...other })],
        ['forbidden', meeting(uid('m'), { title: 'Elsewhere', folderId: uid('f') })],
      ];
      // A different text for the second own note, or the server takes it for the same one.
      expected[6]![1].markdown = 'Another note';
      const changes = expected.map(([, c]) => c);
      const answers = await h.push(paul, north, changes);
      expect(answers.map((a) => a.status)).toEqual(expected.map(([status]) => status));
      for (const a of answers) if (a.record ?? a.serverRecord) expect(JSON.stringify(a)).toContain(MARK);
      expect(answers[4]).toMatchObject({ canonicalId: shared, conflictNoteId: expect.any(String) });
      return { changes, answers };
    }

    it('member of both teams: the other team gives nothing away and applies nothing, however often', async () => {
      const { changes, answers } = await paulsAnswers();
      const before = await state();
      for (let i = 0; i < 3; i++) expect(await h.push(paul, south, changes)).toEqual(noAccess(changes));
      const atOnce = await Promise.all([1, 2, 3].map(() => h.push(paul, south, [...changes, ...changes])));
      for (const results of atOnce) expect(results).toEqual(noAccess([...changes, ...changes]));
      expect(await state()).toEqual(before);
      // The refusals did not take the place of the answers. He deleted one meeting himself: only the answer to that is left of it.
      expect(await h.push(paul, north, changes)).toEqual(answers.with(1, noAccess(changes)[1]));
      expect(await state()).toEqual(before);
    });

    it('removed from the team: neither that team nor the other one hands anything out', async () => {
      const { changes } = await paulsAnswers();
      expect((await h.call('DELETE', `/v1/orgs/members/${paul.id}`, { as: vera, org: north })).status).toBe(200);
      const before = await state();
      const direct = await h.call('POST', '/v1/sync/push', { as: paul, org: north, body: { mutations: changes } });
      expect(direct).toMatchObject({ status: 403, json: { error: expect.anything() } });
      expect(JSON.stringify(direct.json)).not.toContain(MARK);
      for (let i = 0; i < 2; i++) expect(await h.push(paul, south, changes)).toEqual(noAccess(changes));
      expect(await state()).toEqual(before);
    });

    it('a used id stays used for another change, and the rest of the batch goes on', async () => {
      const first = task(uid('t'), { text: MARK });
      const [answer] = await h.push(paul, north, [first]);
      const before = await state();
      const reused = { ...task(uid('t'), { text: 'Something else' }), mutationId: first.mutationId };
      expect(await h.push(paul, south, [reused])).toEqual(noAccess([first]));
      expect(await state()).toEqual(before);

      const fresh = task(uid('t'), { text: 'New in the south' });
      const results = await h.push(paul, south, [reused, fresh, first]);
      expect(results).toEqual([noAccess([first])[0], { mutationId: fresh.mutationId, status: 'ok', record: expect.objectContaining({ id: fresh.id, orgId: south, version: 1 }) }, noAccess([first])[0]]);
      // the other way round, and both teams still answer for their own
      expect(await h.push(paul, north, [fresh, first])).toEqual([noAccess([fresh])[0], answer]);
      expect(await h.push(paul, south, [fresh])).toEqual([results[1]]);
    });

    it('the same id from another account is a change of its own, in either team', async () => {
      const first = task(uid('t'), { text: MARK });
      await h.push(paul, north, [first]);
      for (const [as, org] of [[vera, north], [omar, south]] as const) {
        const own: Change = { ...task(uid('t'), { text: `By ${as.name}` }), mutationId: first.mutationId };
        const [answer] = await h.push(as, org, [own]);
        expect(answer).toMatchObject({ status: 'ok', record: { id: own.id, orgId: org, text: `By ${as.name}` } });
        expect(await h.push(as, org, [own])).toEqual([answer]);
      }
    });

    const accepted = async (...changes: Change[]) => {
      for (const a of await h.push(vera, north, changes)) expect(a.status).toBe('ok');
    };
    const allowed = async (method: string, path: string, body?: object) => expect((await h.call(method, path, { as: vera, org: north, body })).status).toBeLessThan(300);

    /** Vera's shared meeting in her folder. Paul reads it only through the folder: as its member, or as an admin of the team. */
    async function veraShares(paulIs: 'folder member' | 'team admin') {
      if (paulIs === 'team admin') north = await h.team(vera, [[paul, 'admin']]);
      const [folder, shared] = [uid('f'), uid('m')];
      await accepted(change('folder', { id: folder, data: { name: 'Sales', isShared: true } }), meeting(shared, { title: MARK, visibility: 'shared', folderId: folder, ...EVENT, transcript: [{ text: MARK }] }));
      if (paulIs === 'folder member') await allowed('POST', `/v1/folders/${folder}/members`, { email: paul.email, role: 'editor' });
      return { folder, shared };
    }

    type At = { folder: string; shared: string };
    const edit = (data: object) => async ({ shared }: At) => {
      const { json } = await h.call('GET', `/v1/meetings/${shared}`, { as: vera, org: north });
      await accepted(meeting(shared, data, json.meeting.version));
    };
    const folderSet = (data: object) => ({ folder }: At) => accepted(change('folder', { id: folder, data }));
    const teamRole = (role: string) => () => allowed('POST', '/v1/orgs/members', { email: paul.email, role });
    const losses: Array<[cause: string, paulIs: 'folder member' | 'team admin', lose: (at: At) => Promise<unknown>, giveBack: (at: At) => Promise<unknown>]> = [
      ['the meeting is taken back', 'folder member', edit({ visibility: 'private' }), edit({ visibility: 'shared' })],
      ['the meeting is deleted', 'folder member', edit({ deleted: true }), edit({ deleted: false })],
      ['he is removed from the folder', 'folder member', ({ folder }) => allowed('DELETE', `/v1/folders/${folder}/members/${paul.id}`), ({ folder }) => allowed('POST', `/v1/folders/${folder}/members`, { email: paul.email, role: 'viewer' })],
      ['the folder is deleted', 'folder member', folderSet({ deleted: true }), folderSet({ deleted: false })],
      [
        'the meeting moves to another folder',
        'folder member',
        async (at) => {
          const other = uid('f');
          await accepted(change('folder', { id: other, data: { name: 'Only Vera', isShared: true } }));
          await edit({ folderId: other })(at);
        },
        (at) => edit({ folderId: at.folder })(at),
      ],
      ['he is no longer an admin of the team', 'team admin', teamRole('editor'), teamRole('admin')],
      ['the folder is no longer shared', 'team admin', folderSet({ isShared: false }), folderSet({ isShared: true })],
    ];

    it.each(losses)('%s: meeting, own note and summary stay in, and come out again with the access', async (_, paulIs, lose, giveBack) => {
      const at = await veraShares(paulIs);
      const { shared } = at;
      const own = meeting(uid('m'), { title: MARK });
      const expected: Array<[string, Change]> = [
        // nobody wrote a summary yet: this answer names the conflict copy only, not the meeting
        ['conflict', notes(shared, 'summary', 7)],
        ['ok', meeting(shared, { title: `${MARK}, second` }, 1)],
        ['conflict', meeting(shared, { title: 'Old title' }, 7)],
        ['merged', meeting(uid('m'), { title: 'Same event', ...EVENT })],
        ['ok', notes(shared, 'mine')],
        ['conflict', { ...notes(shared, 'mine', 7), markdown: 'Another note' }],
        ['ok', notes(shared, 'summary')],
        ['conflict', { ...notes(shared, 'summary', 7), markdown: 'Another text' }],
        ['ok', own],
      ];
      const changes = expected.map(([, c]) => c);
      const answers = await h.push(paul, north, changes);
      expect(answers.map((a) => a.status)).toEqual(expected.map(([status]) => status));
      expect(answers[0]).toMatchObject({ serverRecord: null, conflictNoteId: expect.any(String) });
      expect(answers[3]).toMatchObject({ canonicalId: shared, conflictNoteId: expect.any(String) });
      expect(await h.push(paul, north, changes)).toEqual(answers);

      await lose(at);
      const before = await state();
      // his own meeting, which he can still read, in the same batch
      const without = noAccess(changes).with(-1, answers.at(-1));
      for (let i = 0; i < 2; i++) expect(await h.push(paul, north, changes)).toEqual(without);
      // what the request names doesn't count, also when he can read that
      const pointedElsewhere = changes.flatMap(({ mutationId }) => [{ ...own, mutationId }, { ...notes(String(own.id), 'mine'), mutationId }, { ...meeting(shared, { deleted: true }), mutationId }]);
      expect(await h.push(paul, north, pointedElsewhere)).toEqual(without.flatMap((a) => [a, a, a]));
      expect(await state()).toEqual(before);

      await giveBack(at);
      expect(await h.push(paul, north, changes)).toEqual(answers);
    });

    it('of a deleted meeting only the answer to the deletion comes out, and only while access has not ended otherwise', async () => {
      const at = await veraShares('folder member');
      const changes = [meeting(at.shared, { title: `${MARK}, second` }, 1), meeting(at.shared, { deleted: true }, 2), meeting(at.shared, { title: `${MARK}, after the end` }, 3), meeting(at.shared, { title: 'Old title' }, 1)];
      const answers: any[] = [];
      for (const c of changes) {
        answers.push(...(await h.push(paul, north, [c])));
        h.advance?.(1000);
      }
      expect(answers.map((a) => [a.status, !!(a.record ?? a.serverRecord).deletedAt])).toEqual([['ok', false], ['ok', true], ['ok', true], ['conflict', true]]);
      const before = await state();
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes).with(1, answers[1]));
      expect(await state()).toEqual(before);

      await edit({ visibility: 'private' })(at);
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
      await edit({ visibility: 'shared' })(at);
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes).with(1, answers[1]));
      await edit({ deleted: false })(at);
      expect(await h.push(paul, north, changes)).toEqual(answers);
    });

    it('the owner gets the answer to sharing unchanged, also when only the take-back is sent under its id', async () => {
      const share = meeting(uid('m'), { title: MARK, visibility: 'shared', transcript: [{ text: MARK }] });
      const [answer] = await h.push(vera, north, [share]);
      const before = await state();
      expect(await h.push(vera, north, [{ ...share, data: { visibility: 'private' } }])).toEqual([answer]);
      expect(await state()).toEqual(before);
      const takeBack = meeting(String(share.id), { visibility: 'private' }, 1);
      const [second] = await h.push(vera, north, [takeBack]);
      expect(second).toMatchObject({ status: 'ok', record: { visibility: 'private' } });
      expect(await h.push(vera, north, [share, takeBack])).toEqual([answer, second]);
    });
  });
}

it('only the push reads stored answers, in one place', () => {
  const src = new URL('../src/', import.meta.url);
  const found = (pattern: RegExp) =>
    (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) => (readFileSync(new URL(f, src), 'utf8').match(pattern) ?? []).map(() => f))
      .sort();
  expect(found(/\.getReceipt\b/g)).toEqual(['services/sync.ts']);
  expect(found(/\b(FROM|JOIN)\s+push_receipts\b/gi)).toEqual(['db/pgRepo.ts']);
});

it.each(REPO_KINDS)('the first team of a receipt stays, also when a second answer arrives late [%s]', async (kind) => {
  const h = await harness(kind);
  const paul = await h.user('Paul');
  const [north, south] = [await h.team(paul), await h.team(paul)];
  await h.repo.saveReceipt({ userId: paul.id, orgId: north }, 'mu', { first: true });
  await h.repo.saveReceipt({ userId: paul.id, orgId: south }, 'mu', { first: false });
  for (const orgId of [north, south]) expect(await h.repo.getReceipt({ userId: paul.id, orgId }, 'mu')).toEqual({ orgId: north, result: { first: true } });
  await h.close();
});

it('receipts of an installation in use: a removed member gets nothing through the other team', async () => {
  const h = await harness('postgres');
  await seedLegacy(h.db, { at: h.now(), chatKey: { id: 'k1', key: randomBytes(32) }, password: randomBytes(12).toString('hex') });
  await h.db.transaction(async (c) => {
    await c.query(`DELETE FROM org_members WHERE org_id = $1 AND user_id = 'user-paul'`, [LEGACY.north]);
    await c.query(`INSERT INTO org_members (org_id, user_id, role) VALUES ($1, 'user-paul', 'editor')`, [LEGACY.south]);
  });
  const paul = (await h.repo.getUser('user-paul'))!;
  const changes = ['mut-note', 'mut-task', 'mut-time', 'mut-merged', 'mut-conflict'].map((mutationId) => ({ ...task(uid('t'), { text: 'Again' }), mutationId }));
  const before = await dumpRows(h.db);
  expect(await h.push(paul, LEGACY.south, changes)).toEqual(noAccess(changes));
  expect(await dumpRows(h.db)).toEqual(before);
  await h.close();
});

it('receipts of an installation in use: what was taken back stays in, its owner still gets her answers', async () => {
  const h = await harness('postgres');
  await seedLegacy(h.db, { at: h.now(), chatKey: { id: 'k1', key: randomBytes(32) }, password: randomBytes(12).toString('hex') });
  const [paul, vera] = [(await h.repo.getUser('user-paul'))!, (await h.repo.getUser('user-vera'))!];
  const again = (ids: string[]) => ids.map((mutationId) => ({ ...meeting(uid('m'), { title: 'Again' }), mutationId }));
  const before = await dumpRows(h.db);
  const pauls = again(['mut-conflict', 'mut-merged', 'mut-note']);
  expect(await h.push(paul, LEGACY.north, pauls)).toEqual(noAccess(pauls));
  const answers = await h.push(vera, LEGACY.north, again(['mut-share', 'mut-take-back']));
  expect(answers).toMatchObject(['shared', 'private'].map((visibility) => ({ status: 'ok', record: { id: LEGACY.takenBack, visibility, transcript: [expect.anything()] } })));
  const stored = await Promise.all(['mut-share', 'mut-take-back'].map((id) => h.repo.getReceipt({ userId: vera.id, orgId: LEGACY.north }, id)));
  expect(answers).toEqual(stored.map((r) => r!.result));
  expect(await dumpRows(h.db)).toEqual(before);
  await h.close();
});
