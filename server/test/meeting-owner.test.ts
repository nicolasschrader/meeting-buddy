import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PolicyError } from '../src/errors.js';
import { harness, REPO_KINDS, uid, type Harness, type TestUser } from './harness.js';
import { canRun, SERVER_KINDS, startServer } from './liveServer.js';

// Who owns a meeting, or was invited to it as an editor, keeps the rights of src/access.ts without a role in its folder, and
// only the owner decides which folder has it. Who is only invited changes content (D-17 in PLAN.md).

const MARK = 'Salary round';
const EVENT = { icalUid: 'evt@calendar', recurrenceStartUtc: '2026-12-16T09:00:00.000Z' };
const change = (type: string, fields: object) => ({ mutationId: uid('mu'), type, ...fields });
const meeting = (id: string, data: object, baseVersion: number | null = null) => change('meeting', { id, baseVersion, data });
const folder = (id: string, data: object) => change('folder', { id, data });

for (const kind of SERVER_KINDS) {
  describe.runIf(canRun(kind))(`a meeting and people without a role in its folder [${kind}]`, () => {
    let h: Awaited<ReturnType<typeof startServer>>;
    let vera: TestUser;
    let paul: TestUser;
    let ivo: TestUser;
    let org: string;
    let sales: string;
    let m: string;

    beforeAll(async () => {
      h = await startServer(kind);
      [vera, paul, ivo] = [await h.user('Vera'), await h.user('Paul'), await h.user('Ivo')];
    });
    afterAll(() => h?.close());

    const allowed = async (method: string, path: string, body?: object) => expect((await h.call(method, path, { as: vera, org, body })).status).toBeLessThan(300);
    const one = async (as: TestUser, c: object) => (await h.push(as, org, [c]))[0];
    const read = (as: TestUser) => h.call('GET', `/v1/meetings/${m}`, { as, org });
    const pulled = async (as: TestUser) => JSON.stringify((await h.call('GET', '/v1/sync/pull?limit=1000', { as, org })).json.changes);
    /** What the Mac app sends for a meeting of its own (meetingData in app/src/main/teamSync/engine.ts): always everything, the folder too. */
    const fromTheMac = (data: object) => ({ visibility: 'shared', title: MARK, startedAt: null, endedAt: null, attendees: [{ email: ivo.email, name: 'Ivo' }], ...EVENT, folderId: sales, deleted: false, noteKind: 'meeting', ideationFramework: null, transcript: [{ text: MARK }], timeline: [], ...data });

    /** Paul's shared meeting in Vera's folder, with Ivo invited to it. Ivo has no role in the folder. */
    async function paulShares(paulIs: 'folder member' | 'team admin' = 'folder member') {
      org = await h.team(vera, [[paul, paulIs === 'team admin' ? 'admin' : 'editor'], [ivo, 'editor']]);
      [sales, m] = [uid('f'), uid('m')];
      expect(await one(vera, folder(sales, { name: 'Sales', isShared: true }))).toMatchObject({ status: 'ok' });
      if (paulIs === 'folder member') await allowed('POST', `/v1/folders/${sales}/members`, { email: paul.email, role: 'editor' });
      expect(await one(paul, meeting(m, fromTheMac({})))).toMatchObject({ status: 'ok', record: { version: 1, folderId: sales } });
    }
    const outOfTheFolder = () => allowed('DELETE', `/v1/folders/${sales}/members/${paul.id}`);
    const losses: Array<[how: string, paulIs: 'folder member' | 'team admin', lose: () => Promise<unknown>]> = [
      ['removed from the folder', 'folder member', outOfTheFolder],
      ['no longer an admin of the team', 'team admin', () => allowed('POST', '/v1/orgs/members', { email: paul.email, role: 'editor' })],
    ];
    const ways: Array<[what: string, data: () => object, after: object]> = [
      ['takes it back', () => ({ visibility: 'private' }), { visibility: 'private', deletedAt: null }],
      ['takes it back with everything in it', () => fromTheMac({ visibility: 'private' }), { visibility: 'private', deletedAt: null }],
      ['deletes it', () => ({ deleted: true }), { deletedAt: expect.any(String) }],
      ['deletes it from the Mac', () => fromTheMac({ deleted: true }), { deletedAt: expect.any(String) }],
    ];

    describe.each(losses)('the owner, %s', (_how, paulIs, lose) => {
      it.each(ways)('%s: that holds for the folder too, and no conflict copy is left', async (_what, data, after) => {
        await paulShares(paulIs);
        const veras = change('notes', { meetingId: m, kind: 'summary', baseVersion: null, markdown: MARK });
        expect(await one(vera, veras)).toMatchObject({ status: 'ok' });
        await lose();
        expect((await read(vera)).status).toBe(200);

        expect(await one(paul, meeting(m, data(), 1))).toMatchObject({ status: 'ok', record: { id: m, version: 2, folderId: sales, ...after } });
        expect(await one(vera, veras)).toEqual({ mutationId: veras.mutationId, status: 'forbidden', reason: 'no_access' });
        expect(await pulled(paul)).not.toContain('"conflict"');
        for (const as of [vera, ivo]) {
          const { status, json } = await read(as);
          if ('visibility' in after) {
            expect(status).toBe(404);
            expect(await pulled(as)).not.toContain(MARK);
          } else expect(json.meeting).toMatchObject(after); // what was in a deleted meeting still comes with it: D-14
        }
      });
    });

    it('a stale version is still a conflict, with a copy of what was sent', async () => {
      await paulShares();
      await outOfTheFolder();
      expect(await one(paul, meeting(m, { title: 'Newer' }, 1))).toMatchObject({ status: 'ok' });
      const stale = await one(paul, meeting(m, { visibility: 'private', title: 'Old device' }, 1));
      expect(stale).toMatchObject({ status: 'conflict', serverRecord: { title: 'Newer', visibility: 'shared', version: 2 }, conflictNoteId: expect.any(String) });
      const { notes } = (await read(paul)).json;
      expect(notes).toMatchObject([{ id: stale.conflictNoteId, kind: 'conflict', markdown: expect.stringContaining('Old device') }]);
    });

    it('the owner does not file it into a folder he has no role in', async () => {
      await paulShares();
      const [veras, pauls] = [uid('f'), uid('f')];
      expect(await one(vera, folder(veras, { name: 'Only Vera' }))).toMatchObject({ status: 'ok' });
      expect(await one(paul, folder(pauls, { name: 'Only Paul' }))).toMatchObject({ status: 'ok' });
      await outOfTheFolder();
      const refused = { status: 'forbidden', reason: 'folder_not_writable' };
      for (const data of [{ folderId: veras }, { folderId: veras, visibility: 'private' }, { folderId: veras, deleted: true }]) expect(await one(paul, meeting(m, data, 1))).toMatchObject(refused);
      expect((await read(paul)).json.meeting).toMatchObject({ version: 1, folderId: sales, visibility: 'shared' });
      // his own folder is open to him
      expect(await one(paul, meeting(m, { folderId: pauls }, 1))).toMatchObject({ status: 'ok' });
      for (const folderId of [veras, sales]) expect(await one(paul, meeting(m, { folderId }, 2))).toMatchObject(refused); // the old one is a folder like any other now
      expect(await one(paul, meeting(uid('m'), fromTheMac({ icalUid: null })))).toMatchObject(refused);
    });

    it('an invited editor writes what the roles allow, and no more', async () => {
      await paulShares();
      expect(await one(ivo, meeting(m, { title: 'By Ivo' }, 1))).toMatchObject({ status: 'ok', record: { title: 'By Ivo', version: 2, folderId: sales } });
      expect(await one(ivo, meeting(m, { title: 'By Ivo again', folderId: sales }, 2))).toMatchObject({ status: 'ok', record: { version: 3, folderId: sales } });
      expect(await one(ivo, meeting(m, { visibility: 'private' }, 3))).toMatchObject({ status: 'forbidden', reason: 'only_owner_changes_visibility' });
      expect(await pulled(ivo)).not.toContain('"conflict"');
      expect((await h.call('GET', '/v1/folders', { as: ivo, org })).json.folders).toEqual([]);

      expect(await one(paul, meeting(m, { visibility: 'private' }, 3))).toMatchObject({ status: 'ok' });
      // to him it is an unknown id now, also with the right folder
      expect(await one(ivo, meeting(m, { title: 'Still me' }, 4))).toMatchObject({ status: 'forbidden', reason: 'id_taken' });
      expect(await one(ivo, meeting(m, { title: 'Still me', folderId: sales }, 4))).toMatchObject({ status: 'forbidden', reason: 'folder_not_writable' });
      expect((await read(paul)).json.meeting).toMatchObject({ title: 'By Ivo again', version: 4 });
    });

    const others: Array<[who: string, as: () => Promise<TestUser>]> = [
      ['the admin of the folder', async () => vera],
      ['an editor of the folder', async () => (await allowed('POST', `/v1/folders/${sales}/members`, { email: ivo.email, role: 'editor' }), ivo)],
      ['an admin of the team', async () => (await allowed('POST', '/v1/orgs/members', { email: ivo.email, role: 'admin' }), ivo)],
      ['an invited editor', async () => ivo],
    ];
    it.each(others)('%s does not take it out of the folder or move it, by itself or with other changes', async (_who, as) => {
      await paulShares();
      const who = await as();
      const own = uid('f');
      expect(await one(who, folder(own, { name: 'Elsewhere', isShared: true }))).toMatchObject({ status: 'ok' });
      const before = [(await read(paul)).json, await pulled(vera)];
      for (const folderId of [null, own]) {
        for (const more of [{}, { title: 'Mine now' }, { deleted: true }, { visibility: 'private' }]) {
          const reason = 'visibility' in more ? 'only_owner_changes_visibility' : 'only_owner_moves_meeting';
          expect(await one(who, meeting(m, { folderId, ...more }, 1))).toMatchObject({ status: 'forbidden', reason });
        }
      }
      expect([(await read(paul)).json, await pulled(vera)]).toEqual(before);
      // the owner does, without a role there
      await outOfTheFolder();
      expect(await one(paul, meeting(m, { folderId: null }, 1))).toMatchObject({ status: 'ok', record: { folderId: null, visibility: 'shared' } });
    });

    const waysBack: Array<[how: string, data: () => object]> = [
      ['took it back', () => ({ visibility: 'private' })],
      ['took it back with everything in it', () => fromTheMac({ visibility: 'private' })],
    ];
    it.each(waysBack)('the owner without a role there %s, and shares it in the same folder again', async (_how, data) => {
      await paulShares();
      await outOfTheFolder();
      expect(await one(paul, meeting(m, data(), 1))).toMatchObject({ status: 'ok' });
      expect((await read(vera)).status).toBe(404);
      // a change in between doesn't wear the record out
      expect(await one(paul, meeting(m, { title: 'Second version' }, 2))).toMatchObject({ status: 'ok' });
      const again = await one(paul, meeting(m, fromTheMac({ title: 'Third version' }), 3));
      expect(again).toMatchObject({ status: 'ok', record: { visibility: 'shared', folderId: sales } });
      expect((await read(vera)).json.meeting).toMatchObject({ title: 'Third version' });
      expect(await pulled(vera)).toContain('Third version');
      // how the server knows is not told
      expect(JSON.stringify([again, (await read(paul)).json])).not.toMatch(/shared_?folder/i);
      // once more, with the short form
      expect(await one(paul, meeting(m, { visibility: 'private' }, 4))).toMatchObject({ status: 'ok' });
      expect(await one(paul, meeting(m, { visibility: 'shared' }, 5))).toMatchObject({ status: 'ok' });
      expect((await read(vera)).status).toBe(200);
    });

    const waysOut: Array<[how: string, steps: object[]]> = [
      ['out of it', [{ folderId: null }]],
      ['back and out of it', [{ folderId: null, visibility: 'private' }]],
      ['back, and out of it later', [{ visibility: 'private' }, { folderId: null }]],
    ];
    it.each(waysOut)('once the owner without a role there has taken it %s, the folder is closed to it', async (_how, steps) => {
      await paulShares();
      await outOfTheFolder();
      for (const [i, data] of steps.entries()) expect(await one(paul, meeting(m, data, i + 1))).toMatchObject({ status: 'ok' });
      for (const data of [{ folderId: sales }, { folderId: sales, visibility: 'shared' }, fromTheMac({})]) {
        expect(await one(paul, meeting(m, data, steps.length + 1))).toMatchObject({ status: 'forbidden', reason: 'folder_not_writable' });
      }
      expect((await read(vera)).status).toBe(404);
    });

    it('the owner without a role there does not show it in the folder for the first time', async () => {
      await paulShares();
      m = uid('m');
      expect(await one(paul, meeting(m, fromTheMac({ visibility: 'private', icalUid: null })))).toMatchObject({ status: 'ok', record: { visibility: 'private', folderId: sales } });
      await outOfTheFolder();
      const refused = { status: 'forbidden', reason: 'folder_not_writable' };
      const claims = { sharedFolderId: sales, shared_folder_id: sales, lastSharedFolder: sales };
      for (const data of [{ visibility: 'shared' }, { visibility: 'shared', deleted: true }, { visibility: 'shared', title: 'x', ...claims }, fromTheMac({ icalUid: null, ...claims })]) {
        expect(await one(paul, meeting(m, data, 1))).toMatchObject(refused);
      }
      await allowed('POST', `/v1/folders/${sales}/members`, { email: paul.email, role: 'viewer' });
      expect(await one(paul, meeting(m, { visibility: 'shared' }, 1))).toMatchObject(refused);
      await outOfTheFolder();
      expect((await read(vera)).status).toBe(404);
      // the rest stays his. The way around doesn't help: shared without a folder is not shared in this one
      expect(await one(paul, meeting(m, { title: 'Still his', ...claims }, 1))).toMatchObject({ status: 'ok' });
      expect(await one(paul, meeting(m, { visibility: 'shared' }, 2))).toMatchObject(refused);
      expect(await one(paul, meeting(m, { folderId: null, visibility: 'shared' }, 2))).toMatchObject({ status: 'ok' });
      expect(await one(paul, meeting(m, { folderId: sales }, 3))).toMatchObject(refused);
      expect((await read(vera)).status).toBe(404);
      await allowed('POST', `/v1/folders/${sales}/members`, { email: paul.email, role: 'editor' });
      expect(await one(paul, meeting(m, { folderId: sales }, 3))).toMatchObject({ status: 'ok' });
      expect((await read(vera)).status).toBe(200);
    });

    it('that it was shared in one folder opens no other one, and none of another team', async () => {
      await paulShares();
      const [veras, abroad] = [uid('f'), uid('f')];
      expect(await one(vera, folder(veras, { name: 'Only Vera' }))).toMatchObject({ status: 'ok' });
      const second = await h.team(paul);
      expect((await h.push(paul, second, [folder(abroad, { name: 'Other team', isShared: true })]))[0]).toMatchObject({ status: 'ok' });
      await outOfTheFolder();
      expect(await one(paul, meeting(m, { visibility: 'private', folderId: null }, 1))).toMatchObject({ status: 'ok' });
      for (const folderId of [veras, abroad, uid('f')]) expect(await one(paul, meeting(m, { folderId, visibility: 'shared' }, 2))).toMatchObject({ status: 'forbidden', reason: 'folder_not_writable' });
      for (const folderId of [abroad, sales]) expect((await h.push(paul, second, [meeting(m, { folderId, visibility: 'shared' }, 2)]))[0].status).toBe('forbidden');
      expect((await read(paul)).json.meeting).toMatchObject({ version: 2, folderId: null, visibility: 'private' });
    });

    /** Everything the others can see of the meeting, to show that a refused change left nothing behind. */
    const everything = async () => [(await read(paul)).json, await pulled(paul), await pulled(vera), await pulled(ivo)];
    /** What the Mac sends for somebody else's meeting: title and attendees, with the address as the name where there was none (engine.ts). */
    const fromAnInvitedMac = (title: string, people: Array<{ email: string; name?: string }>) => ({ title, attendees: people.map((p) => ({ email: p.email, name: p.name ?? p.email })) });
    const NO = { status: 'forbidden', reason: 'content_only' };

    it('an invited editor changes the content, also in the form the Mac sends', async () => {
      await paulShares();
      const people = [{ email: ivo.email }, { email: 'guest@elsewhere.test', name: 'Guest' }];
      expect(await one(paul, meeting(m, { attendees: people }, 1))).toMatchObject({ status: 'ok' });
      expect(await one(ivo, meeting(m, fromAnInvitedMac('From his Mac', people), 2))).toMatchObject({ status: 'ok', record: { title: 'From his Mac', version: 3, attendees: people } });
      const content = { title: 'All of it', startedAt: '2026-12-16T09:00:00.000Z', endedAt: '2026-12-16T10:00:00.000Z', noteKind: 'ideation', ideationFramework: 'swot', transcript: [{ text: 'By Ivo' }] };
      const timeline = [{ id: uid('tl'), label: 'Decision', detail: null, kind: null, atText: '09:10' }];
      expect(await one(ivo, meeting(m, { ...fromTheMac({ attendees: people }), ...content, timeline }, 3))).toMatchObject({ status: 'ok', record: { ...content, attendees: people, version: 4, folderId: sales } });
      expect(await one(ivo, change('notes', { meetingId: m, kind: 'summary', baseVersion: null, markdown: 'Summary by Ivo' }))).toMatchObject({ status: 'ok' });
      expect(await pulled(vera)).toMatch(/Decision.*Summary by Ivo|Summary by Ivo.*Decision/);
      // an old version is a conflict as before, not a refusal: his list of people is then only an old one
      expect(await one(ivo, meeting(m, { title: 'Late', attendees: [] }, 1))).toMatchObject({ status: 'conflict', conflictNoteId: expect.any(String) });
    });

    const notHis: Array<[what: string, data: () => object, reason?: string]> = [
      ['delete it', () => ({ deleted: true })],
      ['take it out of the folder', () => ({ folderId: null }), 'only_owner_moves_meeting'],
      ['take it back', () => ({ visibility: 'private' }), 'only_owner_changes_visibility'],
      ['invite somebody through the list of people', () => ({ attendees: [{ email: ivo.email, name: 'Ivo' }, { email: vera.email, name: 'Vera' }] })],
      ['empty the list of people', () => ({ attendees: [] })],
      ['rename somebody in the list', () => ({ attendees: [{ email: ivo.email, name: 'The boss' }] })],
      ['put it on another calendar event', () => ({ icalUid: 'other@calendar' })],
      ['put it on another date of the event', () => ({ recurrenceStartUtc: '2026-12-23T09:00:00.000Z' })],
      ['take it off the calendar', () => ({ icalUid: null, recurrenceStartUtc: null })],
      ['change the calendar entry', () => ({ calendarEvent: { attendees: [{ email: vera.email }] } })],
    ];
    it.each(notHis)('an invited editor does not %s, by itself or with a change that is his, and nothing of it stays', async (_what, data, reason = NO.reason) => {
      await paulShares();
      const before = await everything();
      for (const more of [{}, { title: 'By Ivo', transcript: [{ text: 'By Ivo' }], timeline: [{ id: uid('tl'), label: 'By Ivo' }] }]) {
        expect(await one(ivo, meeting(m, { ...more, ...data() }, 1))).toMatchObject({ status: 'forbidden', reason });
      }
      expect(await everything()).toEqual(before);
      // reading in the folder gives him no more
      await allowed('POST', `/v1/folders/${sales}/members`, { email: ivo.email, role: 'viewer' });
      expect(await one(ivo, meeting(m, data(), 1))).toMatchObject({ status: 'forbidden', reason });
      expect((await read(paul)).json).toEqual(before[0]);
    });

    it('an invited editor neither restores a deleted meeting nor deletes it again', async () => {
      await paulShares();
      expect(await one(paul, meeting(m, { deleted: true }, 1))).toMatchObject({ status: 'ok' });
      const before = await everything();
      for (const data of [{ deleted: false }, { deleted: false, title: 'Back' }, { deleted: true }]) expect(await one(ivo, meeting(m, data, 2))).toMatchObject(NO);
      expect(await everything()).toEqual(before);
    });

    it('a change of an invited editor invites nobody, whoever is in the list', async () => {
      org = await h.team(paul, [[ivo, 'editor']]);
      m = uid('m');
      const people = [{ email: ivo.email, name: 'Ivo' }, { email: vera.email, name: 'Vera' }];
      expect(await one(paul, meeting(m, { title: MARK, visibility: 'shared', attendees: people, ...EVENT }))).toMatchObject({ status: 'ok' });
      // Vera joins the team after the meeting was shared
      expect((await h.call('POST', '/v1/orgs/members', { as: paul, org, body: { email: vera.email, role: 'editor' } })).status).toBe(201);
      const invited = async () => (await read(paul)).json.participants.map((p: { userId: string }) => p.userId);
      expect(await one(ivo, meeting(m, { title: 'By Ivo' }, 1))).toMatchObject({ status: 'ok' });
      expect([await invited(), (await read(vera)).status]).toEqual([[ivo.id], 404]);
      // without an event the list invites nobody; he does not turn it into an invitation
      expect(await one(paul, meeting(m, { icalUid: null, recurrenceStartUtc: null }, 2))).toMatchObject({ status: 'ok' });
      for (const more of [{}, { title: 'By Ivo again' }]) expect(await one(ivo, meeting(m, { ...EVENT, ...more }, 3))).toMatchObject(NO);
      expect([await invited(), (await read(vera)).status]).toEqual([[ivo.id], 404]);
      expect(await one(paul, meeting(m, { ...EVENT }, 3))).toMatchObject({ status: 'ok' });
      expect((await read(vera)).status).toBe(200);
    });

    it('who may write in the folder still deletes, restores and invites', async () => {
      await paulShares();
      expect(await one(paul, meeting((m = uid('m')), fromTheMac({ attendees: [], icalUid: 'second@calendar' })))).toMatchObject({ status: 'ok' });
      expect((await read(ivo)).status).toBe(404);
      expect(await one(vera, meeting(m, { attendees: [{ email: ivo.email }] }, 1))).toMatchObject({ status: 'ok' });
      expect((await read(ivo)).status).toBe(200);
      expect(await one(ivo, meeting(m, { deleted: true }, 2))).toMatchObject(NO);
      await allowed('POST', `/v1/folders/${sales}/members`, { email: ivo.email, role: 'editor' });
      for (const [as, version] of [[vera, 2], [ivo, 4]] as const) {
        expect(await one(as, meeting(m, { deleted: true }, version))).toMatchObject({ status: 'ok', record: { deletedAt: expect.any(String) } });
        expect(await one(as, meeting(m, { deleted: false }, version + 1))).toMatchObject({ status: 'ok', record: { deletedAt: null } });
      }
      // in a folder that is gone nobody writes any more
      expect(await one(vera, folder(sales, { deleted: true }))).toMatchObject({ status: 'ok' });
      expect(await one(ivo, meeting(m, { deleted: true }, 6))).toMatchObject(NO);
    });

    it('who left the team owns nothing there any more', async () => {
      await paulShares();
      await allowed('DELETE', `/v1/orgs/members/${paul.id}`);
      expect((await h.call('POST', '/v1/sync/push', { as: paul, org, body: { mutations: [meeting(m, { deleted: true }, 1)] } })).status).toBe(403);
      expect((await read(vera)).json.meeting).toMatchObject({ version: 1, deletedAt: null });
    });
  });
}

// What no route reaches, because the service asks first: the store by itself, and rights that end between the two.
describe.each(REPO_KINDS)('a refused change of a meeting is no conflict [%s]', (kind) => {
  let h: Harness;
  let vera: TestUser;
  let paul: TestUser;
  let org: string;
  let m: string;
  beforeEach(async () => {
    h = await harness(kind);
    [vera, paul] = [await h.user('Vera'), await h.user('Paul')];
    org = await h.team(vera, [[paul, 'editor']]);
    m = uid('m');
    await h.push(vera, org, [meeting(m, { title: MARK, visibility: 'shared', ...EVENT, attendees: [{ email: paul.email }] })]);
    return () => h.close();
  });
  const ctx = (u: TestUser) => ({ userId: u.id, orgId: org });
  /** Runs `first` after the service has checked the rights and before the store writes. */
  const justBefore = (first: () => Promise<unknown>) => {
    const write = h.repo.updateMeeting.bind(h.repo);
    h.repo.updateMeeting = async (...args) => {
      h.repo.updateMeeting = write;
      await first();
      return write(...args);
    };
  };

  it('the store refuses a folder without a role by itself, and says so', async () => {
    const [pauls, veras] = [uid('f'), uid('f')];
    await h.push(paul, org, [folder(pauls, { name: 'Only Paul' })]);
    await h.push(vera, org, [folder(veras, { name: 'Only Vera' })]);
    await expect(h.repo.updateMeeting(ctx(vera), m, 1, { folderId: pauls })).rejects.toThrow(PolicyError);
    await expect(h.repo.updateMeeting(ctx(vera), m, null, { folderId: pauls, visibility: 'private' })).rejects.toThrow(PolicyError);
    expect(await h.repo.updateMeeting(ctx(vera), m, 7, { folderId: pauls })).toBeNull();
    expect(await h.repo.updateMeeting(ctx(vera), m, 1, { folderId: veras })).toMatchObject({ version: 2, folderId: veras });
  });

  it('the store knows by itself who moves it, and where it was shared last', async () => {
    const [sales, other, filed] = [uid('f'), uid('f'), uid('m')];
    await h.push(vera, org, [folder(sales, { name: 'Sales', isShared: true }), folder(other, { name: 'Other', isShared: true })]);
    for (const f of [sales, other]) await h.repo.setFolderMember(ctx(vera), f, paul.id, 'editor');
    await h.push(paul, org, [meeting((m = uid('m')), { title: MARK, visibility: 'shared', folderId: sales }), meeting(filed, { title: MARK, folderId: sales })]);
    for (const folderId of [null, other]) await expect(h.repo.updateMeeting(ctx(vera), m, 1, { folderId })).rejects.toThrow(PolicyError);
    expect(await h.repo.lastSharedFolder(ctx(paul), m)).toBeNull();
    for (const f of [sales, other]) await h.repo.removeFolderMember(ctx(vera), f, paul.id);
    await expect(h.repo.updateMeeting(ctx(paul), filed, 1, { visibility: 'shared' })).rejects.toThrow(PolicyError);

    await h.repo.updateMeeting(ctx(paul), m, 1, { visibility: 'private' });
    expect(await h.repo.lastSharedFolder(ctx(paul), m)).toBe(sales);
    expect(await h.repo.lastSharedFolder(ctx(vera), m)).toBeNull();
    await expect(h.repo.updateMeeting(ctx(paul), m, 2, { folderId: other })).rejects.toThrow(PolicyError);
    expect(await h.repo.updateMeeting(ctx(paul), m, 2, { visibility: 'shared' })).toMatchObject({ version: 3, folderId: sales });
    await h.repo.updateMeeting(ctx(paul), m, 3, { visibility: 'private' });
    await h.repo.updateMeeting(ctx(paul), m, 4, { folderId: null });
    expect(await h.repo.lastSharedFolder(ctx(paul), m)).toBeNull();
    await expect(h.repo.updateMeeting(ctx(paul), m, 5, { folderId: sales })).rejects.toThrow(PolicyError);
  });

  it('the role in the new folder ends while it is being moved there', async () => {
    const sales = uid('f');
    await h.push(vera, org, [folder(sales, { name: 'Sales', isShared: true })]);
    await h.push(paul, org, [meeting((m = uid('m')), { title: MARK, visibility: 'shared' })]);
    await h.repo.setFolderMember(ctx(vera), sales, paul.id, 'editor');
    justBefore(() => h.repo.removeFolderMember(ctx(vera), sales, paul.id));
    const [r] = await h.push(paul, org, [meeting(m, { folderId: sales, transcript: [{ text: MARK }] }, 1)]);
    expect(r).toEqual({ mutationId: r.mutationId, status: 'forbidden', reason: 'not_allowed' });
    expect(await h.repo.listNotes(ctx(paul), m)).toEqual([]);
    expect(await h.repo.getMeeting(ctx(paul), m)).toMatchObject({ version: 1, folderId: null });
  });

  it('the store by itself lets an invited editor change content only, and invite nobody', async () => {
    const ivo = await h.user('Ivo');
    await h.repo.setOrgMember(ctx(vera), ivo.id, 'editor');
    const refused = [{ deleted: true }, { attendees: [] }, { attendees: [{ email: ivo.email }] }, { icalUid: null }, { recurrenceStartUtc: null }, { calendarEvent: {} }, { recordedByUserId: paul.id }, { title: 'x', deleted: true }];
    for (const patch of refused) await expect(h.repo.updateMeeting(ctx(paul), m, 1, patch), JSON.stringify(patch)).rejects.toThrow(PolicyError);
    expect(await h.repo.addParticipants(ctx(paul), m, [ivo.id], 'editor')).toEqual([]);
    expect(await h.repo.managesMeeting(ctx(paul), m)).toBe(false);
    expect(await h.repo.updateMeeting(ctx(paul), m, 1, { title: 'By Paul', deleted: false })).toMatchObject({ version: 2, title: 'By Paul' });
    expect(await h.repo.managesMeeting(ctx(vera), m)).toBe(true);
    expect(await h.repo.addParticipants(ctx(vera), m, [ivo.id], 'editor')).toEqual([ivo.id]);
  });

  it('the right to write in the folder ends while he deletes it: he is still invited, and that is not enough', async () => {
    const sales = uid('f');
    await h.push(vera, org, [folder(sales, { name: 'Sales', isShared: true }), meeting(m, { folderId: sales }, 1)]);
    await h.repo.setFolderMember(ctx(vera), sales, paul.id, 'editor');
    justBefore(() => h.repo.removeFolderMember(ctx(vera), sales, paul.id));
    const [r] = await h.push(paul, org, [meeting(m, { deleted: true }, 2)]);
    expect(r).toEqual({ mutationId: r.mutationId, status: 'forbidden', reason: 'not_allowed' });
    expect(await h.repo.getMeeting(ctx(vera), m)).toMatchObject({ version: 2, deletedAt: null });
  });

  it('he may only read any more while he changes it', async () => {
    const sales = uid('f');
    await h.push(vera, org, [folder(sales, { name: 'Sales', isShared: true }), meeting((m = uid('m')), { title: MARK, visibility: 'shared', folderId: sales })]);
    await h.repo.setFolderMember(ctx(vera), sales, paul.id, 'editor');
    justBefore(() => h.repo.setFolderMember(ctx(vera), sales, paul.id, 'viewer'));
    const [r] = await h.push(paul, org, [meeting(m, { title: 'By Paul', transcript: [{ text: MARK }] }, 1)]);
    expect(r).toEqual({ mutationId: r.mutationId, status: 'forbidden', reason: 'meeting_read_only' });
    expect(await h.repo.listNotes(ctx(paul), m)).toEqual([]);
  });

  it('the meeting is taken back while he changes it', async () => {
    justBefore(() => h.repo.updateMeeting(ctx(vera), m, 1, { visibility: 'private' }));
    const [r] = await h.push(paul, org, [meeting(m, { title: 'By Paul', transcript: [{ text: MARK }] }, 1)]);
    expect(r).toEqual({ mutationId: r.mutationId, status: 'forbidden', reason: 'meeting_read_only' });
    expect(await h.repo.getMeeting(ctx(vera), m)).toMatchObject({ title: MARK, version: 2 });
  });
});
