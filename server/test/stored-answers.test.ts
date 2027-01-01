import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type TestUser } from './harness.js';
import { RECORD_FIELDS } from '../src/db/pgRepo.js';
import { MARKS } from '../src/services/sync.js';
import { dumpRows, LEGACY, seedLegacy } from './legacyData.js';
import { canRun, SERVER_KINDS, startServer } from './liveServer.js';

// docs/contracts/team-sync.md, "Repeating a change": rules 1 to 4 for every kind of answer.

type Change = { mutationId: string; [field: string]: unknown };
const noAccess = (changes: Change[]) => changes.map(({ mutationId }) => ({ mutationId, status: 'forbidden', reason: 'no_access' }));
const MARK = 'Salary round';
const EVENT = { icalUid: 'evt@calendar', recurrenceStartUtc: '2026-12-16T09:00:00Z' };
const change = (type: string, fields: Record<string, unknown>): Change => ({ mutationId: uid('mu'), type, ...fields });
const meeting = (id: string, data: object, baseVersion: number | null = null) => change('meeting', { id, baseVersion, data });
const notes = (meetingId: string, kind: 'mine' | 'summary', baseVersion: number | null = null) => change('notes', { meetingId, kind, baseVersion, markdown: `${MARK} ${kind}` });
const task = (id: string, data: object, baseVersion: number | null = null) => change('task', { id, baseVersion, data });
/** A stored answer names its change. What is no object stays as it is. */
const named = (answer: unknown, { mutationId }: Change) => (typeof answer === 'object' && answer && !Array.isArray(answer) ? { mutationId, ...answer } : answer);
const entry = (data: object, id = uid('te')) => change('time_entry', { id, data: { label: MARK, startedAt: '2026-12-16T09:00:00Z', source: 'meeting', ...data } });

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
        ['ok', entry({ meetingId: shared })],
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

    it.each(losses)('%s: what belongs to the meeting stays in, and comes out again with the access', async (cause, paulIs, lose, giveBack) => {
      const at = await veraShares(paulIs);
      const { shared } = at;
      const veras = uid('t');
      await accepted(task(veras, { meetingId: shared, text: MARK, sourceQuote: MARK }));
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
        // his own he could still pull without the meeting, hers only through it
        ['ok', task(uid('t'), { meetingId: shared, text: MARK })],
        ['ok', task(veras, { done: true }, 1)],
        ['conflict', task(veras, { text: 'Old text' }, 7)],
        ['ok', entry({ meetingId: shared })],
        ['ok', change('folder', { id: at.folder, data: { name: MARK } })],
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
      // what only happens to the meeting leaves him the folder
      if (cause.startsWith('the meeting')) without[changes.length - 2] = answers.at(-2);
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
      const changes = [meeting(at.shared, { title: `${MARK}, second` }, 1), meeting(at.shared, { deleted: true }, 2), meeting(at.shared, { title: 'Old title' }, 1), meeting(at.shared, { title: `${MARK}, after the end` }, 3)];
      const answers: any[] = [];
      for (const c of changes) {
        answers.push(...(await h.push(paul, north, [c])));
        h.advance?.(1000);
      }
      expect(answers.map((a) => [a.status, !!(a.record ?? a.serverRecord).deletedAt])).toEqual([['ok', false], ['ok', true], ['conflict', true], ['ok', true]]);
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

    it('two meetings count, the one in the answer and the one of today: taking a task or a time entry out of a lost one opens nothing', async () => {
      const at = await veraShares('folder member');
      const [veras, pauls] = [uid('m'), uid('m')];
      await accepted(meeting(veras, { title: 'Only Vera' }));
      const [tasks, entries] = [[1, 2, 3].map(() => task(uid('t'), { meetingId: at.shared, text: MARK })), [1, 2, 3].map(() => entry({ meetingId: at.shared }))];
      const [moved, pointed] = [tasks[2]!, entry({ meetingId: null })];
      const changes = [...tasks.slice(0, 2), ...entries, moved, pointed];
      const point = (e: Change, meetingId: string | null) => entry({ meetingId }, String(e.id));
      const byPaul = async (...own: Change[]) => {
        for (const a of await h.push(paul, north, own)) expect(a.status).toBe('ok');
      };
      await byPaul(meeting(pauls, { title: 'Only Paul' }));
      const answers = await h.push(paul, north, changes);
      expect(answers.map((a) => a.status)).toEqual(changes.map(() => 'ok'));
      expect(await h.push(paul, north, changes)).toEqual(answers);

      // today they belong to a meeting only Vera reads, although the one in the answer is still open to him
      await accepted(task(String(moved.id), { meetingId: veras }, 1));
      await byPaul(point(pointed, veras));
      const withoutTwo = [...answers.slice(0, -2), ...noAccess([moved, pointed])];
      expect(await h.push(paul, north, changes)).toEqual(withoutTwo);

      await edit({ visibility: 'private' })(at);
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
      await byPaul(task(String(tasks[0]!.id), { meetingId: null }, 1), task(String(tasks[1]!.id), { meetingId: pauls }, 1), point(entries[0]!, null), point(entries[1]!, pauls), point(entries[2]!, uid('m')));
      const before = await state();
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
      expect(await state()).toEqual(before);

      await edit({ visibility: 'shared' })(at);
      expect(await h.push(paul, north, changes)).toEqual(withoutTwo);
      await accepted(task(String(moved.id), { meetingId: at.shared }, 2));
      await byPaul(point(pointed, null));
      expect(await h.push(paul, north, changes)).toEqual(answers);
    });

    it('a conflict over a task that was put into another meeting: the meeting in the answer and the one of today both count', async () => {
      const at = await veraShares('folder member');
      const [other, veras, id] = [uid('m'), uid('m'), uid('t')];
      // assigned to him, so that he can pull it wherever it is
      await accepted(meeting(other, { title: 'Also shared', visibility: 'shared', folderId: at.folder }), meeting(veras, { title: 'Only Vera' }), task(id, { meetingId: at.shared, text: MARK, ownerLabel: paul.email }));
      let version = 1;
      const moveTo = (meetingId: string) => accepted(task(id, { meetingId }, version++));
      const changes = [task(id, { text: 'Old text' }, 7), task(id, { text: 'Old text' }, 7)];
      const [first] = await h.push(paul, north, [changes[0]!]);
      await moveTo(other);
      const [again, second] = await h.push(paul, north, changes);
      expect([first, second]).toMatchObject([at.shared, other].map((meetingId) => ({ status: 'conflict', serverRecord: { id, meetingId, text: MARK } })));
      expect(again).toEqual(first);

      await moveTo(veras);
      const before = await state();
      expect(before.pulls[1].changes).toContainEqual(expect.objectContaining({ id }));
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
      expect(await state()).toEqual(before);
      await moveTo(at.shared);
      expect(await h.push(paul, north, changes)).toEqual([first, second]);
      await moveTo(other);
      await edit({ visibility: 'private' })(at);
      expect(await h.push(paul, north, changes)).toEqual([noAccess(changes)[0], second]);
    });

    it('a task: only while it is his to read, and never without its meeting', async () => {
      const [his, inHers, veras] = [uid('t'), uid('t'), uid('m')];
      await accepted(meeting(veras, { title: 'Only Vera' }), task(his, { text: MARK, ownerLabel: paul.email }), task(inHers, { meetingId: veras, text: MARK, ownerLabel: paul.email }));
      const changes = [task(his, { done: true }, 1), task(his, { text: 'Old text' }, 7), task(inHers, { done: true }, 1)];
      const answers = await h.push(paul, north, changes);
      expect(answers.map((a) => a.status)).toEqual(['ok', 'conflict', 'ok']);
      const withoutHers = answers.with(2, noAccess(changes)[2]);
      expect(await h.push(paul, north, changes)).toEqual(withoutHers);
      await accepted(task(his, { ownerLabel: vera.email }, 2));
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
      await accepted(task(his, { ownerLabel: paul.email }, 3));
      expect(await h.push(paul, north, changes)).toEqual(withoutHers);
    });

    it('his time entry about a meeting this team never had comes unchanged, and opens nothing about one it has', async () => {
      const [unknown, omars, veras] = [uid('m'), uid('m'), uid('m')];
      await accepted(meeting(veras, { title: 'Only Vera' }));
      expect((await h.push(omar, south, [meeting(omars, { title: 'Only Omar' })]))[0].status).toBe('ok');
      const changes = [entry({ meetingId: unknown }), entry({ meetingId: omars }), entry({ meetingId: veras }), entry({ meetingId: unknown })];
      const answers = await h.push(paul, north, changes);
      const [, , hers, later] = noAccess(changes);
      expect(await h.push(paul, north, changes)).toEqual(answers.with(2, hers));
      await h.push(paul, north, [entry({ meetingId: veras }, String(changes[3]!.id)), entry({ meetingId: unknown }, String(changes[2]!.id))]);
      expect(await h.push(paul, north, changes)).toEqual([answers[0], answers[1], hers, later]);
      // the team that has Omar's meeting does check it
      const inSouth = [entry({ meetingId: omars })];
      expect((await h.push(paul, south, inSouth))[0].status).toBe('ok');
      expect(await h.push(paul, south, inSouth)).toEqual(noAccess(inSouth));
    });

    it.each(['meeting', 'task', 'folder', 'time_entry'])('%s: once deleted, only the answers to deleting it come out, also to deleting it again', async (type) => {
      const at = await veraShares('folder member');
      const folderAdmin = () => allowed('POST', `/v1/folders/${at.folder}/members`, { email: paul.email, role: 'admin' });
      await folderAdmin();
      const id = { meeting: at.shared, folder: at.folder }[type] ?? uid('x');
      if (type === 'task') await accepted(task(id, { meetingId: at.shared, text: MARK }));
      const words = { [{ meeting: 'title', task: 'text', folder: 'name' }[type] ?? 'note']: `${MARK}, second` };
      let baseVersion = 1;
      const set = (data: object) => (type === 'time_entry' ? entry({ meetingId: at.shared, ...data }, id) : change(type, { id, baseVersion, data }));
      // Every change of a time entry that doesn't delete it brings it back, so there the other change stands between two deletions.
      const steps: Array<[as: TestUser, data: object, comesAgain: boolean]> =
        type === 'time_entry'
          ? [[paul, {}, false], [paul, { deleted: true }, true], [paul, words, false], [paul, { deleted: true, ...words }, true]]
          : [[paul, words, false], [paul, { deleted: true }, true], [vera, { deleted: true }, false], [paul, { deleted: true, ...words }, true], [paul, words, false]];
      const [changes, answers, left]: [Change[], any[], any[]] = [[], [], []];
      for (const [as, data, comesAgain] of steps) {
        const sent = set(data);
        const [answer] = await h.push(as, north, [sent]);
        expect(answer.status).toBe('ok');
        baseVersion = answer.record.version;
        h.advance?.(1000);
        if (as !== paul) continue;
        changes.push(sent);
        answers.push(answer);
        left.push(comesAgain ? answer : noAccess([sent])[0]);
      }
      const before = await state();
      expect(await h.push(paul, north, changes)).toEqual(left);
      expect(await state()).toEqual(before);

      await (type === 'folder' ? allowed('DELETE', `/v1/folders/${at.folder}/members/${paul.id}`) : edit({ visibility: 'private' })(at));
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
      await (type === 'folder' ? folderAdmin() : edit({ visibility: 'shared' })(at));
      expect(await h.push(paul, north, changes)).toEqual(left);
      if (type === 'task' || type === 'time_entry') {
        await edit({ deleted: true })(at);
        expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
        await edit({ deleted: false })(at);
      }
      if (type === 'meeting') await edit({ deleted: false })(at);
      else expect((await h.push(paul, north, [set({ deleted: false })]))[0].status).toBe('ok');
      expect(await h.push(paul, north, changes)).toEqual(answers);
    });

    it.runIf(kind !== 'postgres 16')('limit: another change in the same millisecond as a deletion counts as one, and needs the access too', async () => {
      const at = await veraShares('folder member');
      const changes = [meeting(at.shared, { title: 'Before' }, 1), meeting(at.shared, { deleted: true }, 2), meeting(at.shared, { title: 'In the same moment' }, 3)];
      const answers = await h.push(paul, north, changes);
      h.advance!(1);
      const later = meeting(at.shared, { title: 'One millisecond later' }, 4);
      expect((await h.push(paul, north, [later]))[0].status).toBe('ok');
      expect(await h.push(paul, north, [...changes, later])).toEqual([noAccess(changes)[0], answers[1], answers[2], noAccess([later])[0]]);
      await edit({ visibility: 'private' })(at);
      expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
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
  // the interface, its two stores, and the one caller
  expect(found(/\bgetReceipt\b/g)).toEqual(['db/memRepo.ts', 'db/pgRepo.ts', 'db/repo.ts', 'services/sync.ts']);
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

it.each(REPO_KINDS)('an answer that is emptied or not recognised gives nothing, also to who may read everything, and the batch goes on [%s]', async (kind) => {
  const h = await harness(kind);
  const paul = await h.user('Paul');
  const north = await h.team(paul);
  const m = uid('m');
  const [aMeeting, aTask, anEntry, aFolder, aNote] = (
    await h.push(paul, north, [meeting(m, { title: MARK }), task(uid('t'), { meetingId: m, text: MARK }), entry({ meetingId: m }), change('folder', { id: uid('f'), data: { name: MARK } }), notes(m, 'mine')])
  ).map((a) => a.record);
  const without = (record: object, ...fields: string[]) => Object.fromEntries(Object.entries(record).filter(([k]) => !fields.includes(k)));
  const ok = (record: unknown) => ({ status: 'ok', record });
  const merged = (canonicalId: unknown, serverRecord: unknown) => ({ status: 'merged', canonicalId, serverRecord, conflictNoteId: null });
  const store = async (answers: unknown[]) => {
    const changes = answers.map(() => task(uid('t'), { text: 'Again' }));
    for (const [i, a] of answers.entries()) await h.repo.saveReceipt({ userId: paul.id, orgId: north }, changes[i]!.mutationId, named(a, changes[i]!));
    return changes;
  };
  const broken = await store([
    ...[null, MARK, 7, [], [MARK], {}, { record: aMeeting }, { status: 'gone', record: aMeeting }, { status: 'ok' }, { status: 'rejected' }, { status: 'forbidden', reason: null }],
    ...[null, MARK, 7, [], [aMeeting], {}].map(ok),
    ...[without(aMeeting, 'transcript'), without(aMeeting, 'id'), without(aTask, 'creatorUserId'), without(aTask, 'id'), without(aTask, 'meetingId'), without(anEntry, 'workspaceId')].map(ok),
    ...[without(anEntry, 'meetingId'), without(aFolder, 'isShared'), without(aFolder, 'id'), without(aNote, 'markdown'), without(aNote, 'meetingId')].map(ok),
    // only a time entry may name a meeting the team never had
    ...[ok({ ...aTask, meetingId: uid('m') }), merged(uid('m'), aMeeting), merged(m, null), merged(m, {}), merged(m, { ...aMeeting, id: uid('m') }), merged(undefined, aMeeting)],
    ...[{ status: 'conflict', serverRecord: null, conflictNoteId: null }, { status: 'conflict', conflictNoteId: aNote.id }, { status: 'conflict', serverRecord: MARK, conflictNoteId: null }],
  ]);
  const fresh = task(uid('t'), { text: 'Goes on' });
  const { status, json } = await h.call('POST', '/v1/sync/push', { as: paul, org: north, body: { mutations: [...broken, fresh] } });
  expect({ status, results: json.results }).toEqual({ status: 200, results: [...noAccess(broken), expect.objectContaining({ mutationId: fresh.mutationId, status: 'ok' })] });

  // Without time stamps an answer is never the one to a deletion.
  const stampless = [ok(without(aMeeting, 'updatedAt', 'deletedAt')), ok({ ...aMeeting, updatedAt: null, deletedAt: null }), ok({ ...aMeeting, updatedAt: '', deletedAt: '' })];
  const changes = await store(stampless);
  expect(await h.push(paul, north, changes)).toEqual(stampless.map((a, i) => named(a, changes[i]!)));
  expect((await h.push(paul, north, [meeting(m, { deleted: true }, 1)]))[0].status).toBe('ok');
  expect(await h.push(paul, north, changes)).toEqual(noAccess(changes));
  await h.close();
});

/** What an answer stored by hand can be made of. Paul reads Vera's meeting until she takes it back. */
interface Parts {
  hers: any;
  herNote: any;
  herCopyRecord: any;
  herSummary: any;
  his: any;
  hisNote: any;
  hisSummary: any;
  hisCopyRecord: any;
  /** His own note in her meeting. */
  hisNoteInHers: any;
  hisTask: any;
  hisEntry: any;
  hisFolder: any;
  /** The ids of his conflict copies, one in each meeting. */
  copyInHers: string;
  copyInHis: string;
  /** Her own conflict copy, in her meeting. */
  herCopy: string;
}
const alone = { conflictNoteId: null };
const asHis = (p: Parts) => ({ userId: p.hisNote.userId });
const inHis = (p: Parts) => ({ meetingId: p.his.id });
/** Forms no server ever wrote: twelve from the security review of part 1-03b-3, then those about whose note or copy it is. */
const MIXED: Record<string, (p: Parts) => object> = {
  'forbidden that carries a record': (p) => ({ status: 'forbidden', reason: 'x', record: p.hers }),
  'rejected that carries a serverRecord': (p) => ({ status: 'rejected', reason: 'x', serverRecord: p.hers }),
  'ok: his time entry, her meeting beside it': (p) => ({ status: 'ok', record: p.hisEntry, serverRecord: p.hers }),
  'ok: her meeting, marked as a note of his meeting too': (p) => ({ status: 'ok', record: { ...p.hers, markdown: 'x', meetingId: p.his.id } }),
  'ok: his time entry, her title and transcript under keys it does not have': (p) => ({ status: 'ok', record: { ...p.hisEntry, title: p.hers.title, passage: p.hers.transcript } }),
  'merged: his meeting, her meeting beside it': (p) => ({ status: 'merged', canonicalId: p.his.id, serverRecord: p.his, ...alone, record: p.hers }),
  'conflict: his meeting, her meeting beside it': (p) => ({ status: 'conflict', serverRecord: p.his, ...alone, record: p.hers }),
  'conflict: his meeting, his conflict copy in hers': (p) => ({ status: 'conflict', serverRecord: p.his, conflictNoteId: p.copyInHers }),
  'merged: a time entry about a meeting the team never had': (p) => ({ status: 'merged', canonicalId: p.hisEntry.id, serverRecord: { ...p.hisEntry, meetingId: 'never' }, ...alone }),
  'merged: his folder': (p) => ({ status: 'merged', canonicalId: p.hisFolder.id, serverRecord: p.hisFolder, ...alone }),
  'conflict: his time entry': (p) => ({ status: 'conflict', serverRecord: p.hisEntry, ...alone }),
  'conflict: his folder': (p) => ({ status: 'conflict', serverRecord: p.hisFolder, ...alone }),
  'merged: his meeting, his conflict copy in hers': (p) => ({ status: 'merged', canonicalId: p.his.id, serverRecord: p.his, conflictNoteId: p.copyInHers }),
  'conflict: his note, his conflict copy in another meeting': (p) => ({ status: 'conflict', serverRecord: p.hisNote, conflictNoteId: p.copyInHers }),
  'conflict: his task, which never has a conflict copy': (p) => ({ status: 'conflict', serverRecord: p.hisTask, conflictNoteId: p.copyInHis }),
  'conflict: only a note, which is no conflict copy': (p) => ({ status: 'conflict', serverRecord: null, conflictNoteId: p.hisNote.id }),
  'conflict: only her conflict copy': (p) => ({ status: 'conflict', serverRecord: null, conflictNoteId: p.herCopy }),
  'ok: her own note': (p) => ({ status: 'ok', record: p.herNote }),
  'the answer to another change': (p) => ({ mutationId: 'another', status: 'ok', record: p.his }),
  // seven the tests of part 1-03b-4a left out
  'merged: his task': (p) => ({ status: 'merged', canonicalId: p.hisTask.id, serverRecord: p.hisTask, ...alone }),
  'merged: his note': (p) => ({ status: 'merged', canonicalId: p.hisNote.id, serverRecord: p.hisNote, ...alone }),
  'merged: no record, only his conflict copy': (p) => ({ status: 'merged', canonicalId: p.his.id, serverRecord: null, conflictNoteId: p.copyInHis }),
  'ok: her conflict copy': (p) => ({ status: 'ok', record: p.herCopyRecord }),
  'an answer that names no change': (p) => ({ mutationId: undefined, status: 'ok', record: p.his }),
  'conflict: his task, and nothing said about a conflict copy': (p) => ({ status: 'conflict', serverRecord: p.hisTask }),
  'conflict: his meeting, his summary as the conflict copy': (p) => ({ status: 'conflict', serverRecord: p.his, conflictNoteId: p.hisSummary.id }),
  // ten from the security review of part 1-03b-4a: a note of hers, stored with a wrong owner, kind or meeting
  'ok: her own note, said to be his': (p) => ({ status: 'ok', record: { ...p.herNote, ...asHis(p) } }),
  'ok: her own note, said to be a summary': (p) => ({ status: 'ok', record: { ...p.herNote, kind: 'summary' } }),
  'ok: her conflict copy, said to be his': (p) => ({ status: 'ok', record: { ...p.herCopyRecord, ...asHis(p) } }),
  'ok: her conflict copy, said to be a summary': (p) => ({ status: 'ok', record: { ...p.herCopyRecord, kind: 'summary' } }),
  'conflict: her own note, said to be his, and his conflict copy': (p) => ({ status: 'conflict', serverRecord: { ...p.herNote, ...asHis(p) }, conflictNoteId: p.copyInHers }),
  'conflict: her own note, said to be a summary': (p) => ({ status: 'conflict', serverRecord: { ...p.herNote, kind: 'summary' }, ...alone }),
  'conflict: her conflict copy, said to be his, and his conflict copy': (p) => ({ status: 'conflict', serverRecord: { ...p.herCopyRecord, ...asHis(p) }, conflictNoteId: p.copyInHers }),
  'ok: her own note, said to be his and in his meeting': (p) => ({ status: 'ok', record: { ...p.herNote, ...asHis(p), ...inHis(p) } }),
  'ok: her own note, said to be a summary of his meeting': (p) => ({ status: 'ok', record: { ...p.herNote, kind: 'summary', ...inHis(p) } }),
  'conflict: her own note, said to be his and in his meeting, and his conflict copy there': (p) => ({ status: 'conflict', serverRecord: { ...p.herNote, ...asHis(p), ...inHis(p) }, conflictNoteId: p.copyInHis }),
  // notes he can find today, so that only the comparison with them refuses
  'ok: his own note, said to be a summary': (p) => ({ status: 'ok', record: { ...p.hisNote, kind: 'summary' } }),
  'ok: his own note, said to be hers': (p) => ({ status: 'ok', record: { ...p.hisNote, userId: p.herNote.userId } }),
  'ok: his conflict copy, said to be hers': (p) => ({ status: 'ok', record: { ...p.hisCopyRecord, userId: p.herNote.userId } }),
  'ok: his note in her meeting, said to be in his': (p) => ({ status: 'ok', record: { ...p.hisNoteInHers, ...inHis(p) } }),
  'ok: the summary of her meeting, said to be of his': (p) => ({ status: 'ok', record: { ...p.herSummary, ...inHis(p) } }),
  'ok: the summary of his meeting, said to be his own note': (p) => ({ status: 'ok', record: { ...p.hisSummary, kind: 'mine' } }),
  'ok: his note under an id nobody has': (p) => ({ status: 'ok', record: { ...p.hisNote, id: 'never' } }),
};

describe.each(REPO_KINDS)('an answer stored by hand that mixes or adds something [%s]', (kind) => {
  let h: Awaited<ReturnType<typeof harness>>;
  let [vera, paul]: TestUser[] = [];
  let north: string;
  let parts: Parts;
  let changes: Change[];
  let whileShared: any[];
  let takenBack: any[];
  const rows = async () => ({ pulled: (await h.call('GET', '/v1/sync/pull?limit=1000', { as: paul, org: north })).json.changes, rows: h.db && (await dumpRows(h.db)) });
  const store = async (answers: object[]) => {
    const sent = answers.map(() => task(uid('t'), { text: 'Again' }));
    for (const [i, a] of answers.entries()) await h.repo.saveReceipt({ userId: paul!.id, orgId: north }, sent[i]!.mutationId, named(a, sent[i]!));
    return sent;
  };
  /** Sends changes that have a receipt, and a new one behind them: the batch goes on, and nothing else is applied. */
  const repeat = async (sent: Change[]) => {
    const before = await rows();
    const answers = await h.push(paul!, north, sent);
    expect(await rows()).toEqual(before);
    const fresh = task(uid('t'), { text: 'Goes on' });
    const again = await h.push(paul!, north, [...sent, fresh]);
    expect(again).toEqual([...answers, expect.objectContaining({ mutationId: fresh.mutationId, status: 'ok' })]);
    return answers;
  };
  const takeBack = async (visibility: 'private' | 'shared') => {
    const { json } = await h.call('GET', `/v1/meetings/${parts.hers.id}`, { as: vera, org: north });
    expect((await h.push(vera!, north, [meeting(parts.hers.id, { visibility }, json.meeting.version)]))[0].status).toBe('ok');
  };

  beforeAll(async () => {
    h = await harness(kind);
    [vera, paul] = [await h.user('Vera'), await h.user('Paul')];
    north = await h.team(vera, [[paul, 'admin']]);
    const [folder, hers, his] = [uid('f'), uid('m'), uid('m')];
    const [, herMeeting, herNote, herSummary, atHers] = await h.push(vera, north, [
      change('folder', { id: folder, data: { name: 'Sales', isShared: true } }),
      meeting(hers, { title: MARK, visibility: 'shared', folderId: folder, transcript: [{ text: MARK }], attendees: [{ name: MARK }] }),
      notes(hers, 'mine'),
      notes(hers, 'summary'),
      meeting(hers, { title: 'Old title' }, 7),
    ]);
    const [hisMeeting, hisNote, hisSummary, hisNoteInHers, hisTask, hisEntry, hisFolder, atHersToo, atHis] = await h.push(paul, north, [
      meeting(his, { title: 'Only Paul' }),
      notes(his, 'mine'),
      notes(his, 'summary'),
      notes(hers, 'mine'),
      task(uid('t'), { text: 'His task' }),
      entry({ meetingId: null, label: 'His entry' }),
      change('folder', { id: uid('f'), data: { name: 'His folder' } }),
      meeting(hers, { title: 'Old title' }, 7),
      meeting(his, { title: 'Old title' }, 7),
    ]);
    parts = {
      ...{ hers: herMeeting.record, herNote: herNote.record, his: hisMeeting.record, hisNote: hisNote.record, hisTask: hisTask.record, hisEntry: hisEntry.record, hisFolder: hisFolder.record },
      ...{ herSummary: herSummary.record, hisSummary: hisSummary.record, hisNoteInHers: hisNoteInHers.record },
      herCopyRecord: await h.repo.getNoteById({ userId: vera.id, orgId: north }, atHers.conflictNoteId),
      hisCopyRecord: await h.repo.getNoteById({ userId: paul.id, orgId: north }, atHis.conflictNoteId),
      ...{ copyInHers: atHersToo.conflictNoteId, copyInHis: atHis.conflictNoteId, herCopy: atHers.conflictNoteId },
    };
    for (const [name, part] of Object.entries(parts)) if (!part) throw new Error(`setup: no ${name}`);
    changes = await store(Object.values(MIXED).map((form) => form(parts)));
    whileShared = await repeat(changes);
    await takeBack('private');
    takenBack = await repeat(changes);
  });
  afterAll(() => h?.close());

  it.each(Object.keys(MIXED).map((name, i) => [name, i] as const))('%s: refused, also while he may read all of it', (_, i) => {
    const [refused] = noAccess([changes[i]!]);
    expect({ whileShared: whileShared[i], takenBack: takenBack[i] }).toEqual({ whileShared: refused, takenBack: refused });
  });

  it('the same parts in the forms the server writes come unchanged, also from before the later fields, and only with the access', async () => {
    const { hers, herSummary, his, hisNote, hisSummary, hisCopyRecord, hisNoteInHers, hisTask, hisEntry, hisFolder, copyInHers, copyInHis } = parts;
    const { noteKind, ideationFramework, ...oldMeeting } = his;
    const { subtasks, sourceQuote, sourceSpeaker, sourceTsMs, urgency, urgencyReason, ...oldTask } = hisTask;
    const open = [
      ...[his, hisNote, hisSummary, hisCopyRecord, hisTask, hisEntry, hisFolder, oldMeeting, oldTask].map((record) => ({ status: 'ok', record })),
      ...[his, hisNote].flatMap((serverRecord) => [copyInHis, null].map((conflictNoteId) => ({ status: 'conflict', serverRecord, conflictNoteId }))),
      { status: 'conflict', serverRecord: hisTask, ...alone },
      { status: 'conflict', serverRecord: null, conflictNoteId: copyInHis },
      ...[copyInHis, null].map((conflictNoteId) => ({ status: 'merged', canonicalId: his.id, serverRecord: his, conflictNoteId })),
      ...['rejected', 'forbidden'].map((status) => ({ status, reason: 'x' })),
    ];
    const inHers = [
      ...[hers, herSummary, hisNoteInHers].map((record) => ({ status: 'ok', record })),
      { status: 'conflict', serverRecord: herSummary, conflictNoteId: copyInHers },
      { status: 'conflict', serverRecord: hers, conflictNoteId: copyInHers },
      { status: 'conflict', serverRecord: null, conflictNoteId: copyInHers },
      { status: 'merged', canonicalId: hers.id, serverRecord: hers, conflictNoteId: copyInHers },
    ];
    const sent = await store([...open, ...inHers]);
    const stored = [...open, ...inHers].map((a, i) => named(a, sent[i]!));
    expect(await repeat(sent)).toEqual([...stored.slice(0, open.length), ...noAccess(sent.slice(open.length))]);
    await takeBack('shared');
    expect(await repeat(sent)).toEqual(stored);
    // Notes go on after an answer, and a summary belongs to whoever wrote it last: the answer stays what it was.
    const [edited, rewritten, hers2] = await h.push(paul!, north, [notes(his.id, 'mine', 1), notes(hers.id, 'summary', 1), notes(his.id, 'summary', 1)].map((c) => ({ ...c, markdown: 'Later text' })));
    for (const a of [edited, rewritten, hers2]) expect(a).toMatchObject({ status: 'ok', record: { userId: paul!.id, version: 2 } });
    expect(await repeat(sent)).toEqual(stored);
  });
});

it('the field that tells a kind is in no other kind', () => {
  const kinds = Object.keys(MARKS) as Array<keyof typeof MARKS>;
  for (const kind of kinds) expect(kinds.filter((other) => RECORD_FIELDS[other].includes(MARKS[kind]))).toEqual([kind]);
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

it('receipts of an installation in use: a refusal comes again only through its own team, and applies nothing', async () => {
  const h = await harness('postgres');
  await seedLegacy(h.db, { at: h.now(), chatKey: { id: 'k1', key: randomBytes(32) }, password: randomBytes(12).toString('hex') });
  await h.db.transaction((c) => c.query(`INSERT INTO org_members (org_id, user_id, role) VALUES ($1, 'user-lina', 'editor')`, [LEGACY.south]));
  const lina = (await h.repo.getUser('user-lina'))!;
  const allowedNow = notes('meeting-live', 'mine');
  const again = [{ ...allowedNow, mutationId: 'mut-refused' }];
  const before = await dumpRows(h.db);
  expect(await h.push(lina, LEGACY.north, again)).toEqual([{ mutationId: 'mut-refused', status: 'forbidden', reason: 'meeting_read_only' }]);
  expect(await h.push(lina, LEGACY.south, again)).toEqual(noAccess(again));
  expect(await dumpRows(h.db)).toEqual(before);
  expect((await h.push(lina, LEGACY.north, [allowedNow]))[0].status).toBe('ok');
  await h.close();
});

it('receipts of an installation in use: what was taken back stays in, its owner still gets her answers', async () => {
  const h = await harness('postgres');
  await seedLegacy(h.db, { at: h.now(), chatKey: { id: 'k1', key: randomBytes(32) }, password: randomBytes(12).toString('hex') });
  const [paul, vera] = [(await h.repo.getUser('user-paul'))!, (await h.repo.getUser('user-vera'))!];
  const again = (ids: string[]) => ids.map((mutationId) => ({ ...meeting(uid('m'), { title: 'Again' }), mutationId }));
  const before = await dumpRows(h.db);
  const pauls = again(['mut-conflict', 'mut-merged', 'mut-note', 'mut-task', 'mut-time']);
  expect(await h.push(paul, LEGACY.north, pauls)).toEqual(noAccess(pauls));
  const answers = await h.push(vera, LEGACY.north, again(['mut-share', 'mut-take-back']));
  expect(answers).toMatchObject(['shared', 'private'].map((visibility) => ({ status: 'ok', record: { id: LEGACY.takenBack, visibility, transcript: [expect.anything()] } })));
  const stored = await Promise.all(['mut-share', 'mut-take-back'].map((id) => h.repo.getReceipt({ userId: vera.id, orgId: LEGACY.north }, id)));
  expect(answers).toEqual(stored.map((r) => r!.result));
  expect(await dumpRows(h.db)).toEqual(before);
  const visibility = async (to: 'private' | 'shared', version: number) => expect((await h.push(vera, LEGACY.north, [meeting(LEGACY.takenBack, { visibility: to }, version)]))[0].status).toBe('ok');
  await visibility('shared', 4);
  const kept = await Promise.all(pauls.map(({ mutationId }) => h.repo.getReceipt({ userId: paul.id, orgId: LEGACY.north }, mutationId)));
  expect(await h.push(paul, LEGACY.north, pauls)).toEqual(kept.map((r) => r!.result));
  await visibility('private', 5);
  // he takes his task and his time entry out of the meeting himself
  const out = await h.push(paul, LEGACY.north, [task('task-taken-back', { meetingId: null }, 3), entry({ meetingId: null }, 'time-taken-back-paul')]);
  expect(out.map((a) => a.status)).toEqual(['ok', 'ok']);
  expect(await h.push(paul, LEGACY.north, pauls)).toEqual(noAccess(pauls));
  await h.close();
});
