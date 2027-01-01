import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type TestUser } from './harness.js';
import { dumpRows, LEGACY, seedLegacy } from './legacyData.js';
import { canRun, SERVER_KINDS, startServer } from './liveServer.js';

// docs/contracts/team-sync.md, "Repeating a change", rule 1: a stored answer only comes out through the team it belongs to.
// Rules 2 to 4, access inside the same team, are not built yet (PLAN.md, 1-03b-2 and 1-03b-3): nothing here says they hold.

type Change = { mutationId: string; [field: string]: unknown };
const noAccess = (changes: Change[]) => changes.map(({ mutationId }) => ({ mutationId, status: 'forbidden', reason: 'no_access' }));
const MARK = 'Salary round';
const EVENT = { icalUid: 'evt@calendar', recurrenceStartUtc: '2026-12-16T09:00:00Z' };
const change = (type: string, fields: Record<string, unknown>): Change => ({ mutationId: uid('mu'), type, ...fields });
const meeting = (id: string, data: object, baseVersion: number | null = null) => change('meeting', { id, baseVersion, data });
const notes = (meetingId: string, kind: 'mine' | 'summary', baseVersion: number | null = null) => change('notes', { meetingId, kind, baseVersion, markdown: `${MARK} ${kind}` });
const task = (id: string, data: object, baseVersion: number | null = null) => change('task', { id, baseVersion, data });

for (const kind of SERVER_KINDS) {
  describe.runIf(canRun(kind))(`a stored answer and the team it belongs to [${kind}]`, () => {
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
      // the refusals did not take the place of the answers
      expect(await h.push(paul, north, changes)).toEqual(answers);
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
  });
}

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
