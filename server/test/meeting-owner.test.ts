import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PolicyError } from '../src/errors.js';
import { harness, REPO_KINDS, uid, type Harness, type TestUser } from './harness.js';
import { canRun, SERVER_KINDS, startServer } from './liveServer.js';

// Who owns a meeting, or was invited to it as an editor, keeps the rights of src/access.ts without a role in its folder.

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

    it('nobody files it into a folder they have no role in, the owner neither, and not back into the old one', async () => {
      await paulShares();
      const [veras, pauls] = [uid('f'), uid('f')];
      expect(await one(vera, folder(veras, { name: 'Only Vera' }))).toMatchObject({ status: 'ok' });
      expect(await one(paul, folder(pauls, { name: 'Only Paul' }))).toMatchObject({ status: 'ok' });
      await outOfTheFolder();
      const refused = { status: 'forbidden', reason: 'folder_not_writable' };
      for (const as of [paul, ivo]) {
        for (const data of [{ folderId: veras }, { folderId: veras, visibility: 'private' }, { folderId: veras, deleted: true }]) expect(await one(as, meeting(m, data, 1))).toMatchObject(refused);
      }
      expect((await read(paul)).json.meeting).toMatchObject({ version: 1, folderId: sales, visibility: 'shared' });
      // his own folder is open to him; then the old one is a folder like any other
      expect(await one(paul, meeting(m, { folderId: pauls }, 1))).toMatchObject({ status: 'ok' });
      expect(await one(paul, meeting(m, { folderId: sales }, 2))).toMatchObject(refused);
      expect(await one(paul, meeting(uid('m'), fromTheMac({ icalUid: null })))).toMatchObject(refused);
    });

    it('an invited editor writes what the roles allow, and no more', async () => {
      await paulShares();
      expect(await one(ivo, meeting(m, { title: 'By Ivo', attendees: [] }, 1))).toMatchObject({ status: 'ok', record: { title: 'By Ivo', version: 2, folderId: sales } });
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

    it('as it is today, open in D-17: the owner opens it to the folder again, and an invited editor takes it out', async () => {
      await paulShares();
      await outOfTheFolder();
      expect(await one(paul, meeting(m, { visibility: 'private' }, 1))).toMatchObject({ status: 'ok' });
      expect(await one(paul, meeting(m, fromTheMac({}), 2))).toMatchObject({ status: 'ok', record: { visibility: 'shared', folderId: sales } });
      expect((await read(vera)).status).toBe(200);
      expect(await one(ivo, meeting(m, { folderId: null }, 3))).toMatchObject({ status: 'ok', record: { folderId: null } });
      expect((await read(vera)).status).toBe(404);
      expect(await one(ivo, meeting(m, { folderId: sales }, 4))).toMatchObject({ status: 'forbidden', reason: 'folder_not_writable' });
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

  it('the role in the new folder ends while it is being moved there', async () => {
    const sales = uid('f');
    await h.push(vera, org, [folder(sales, { name: 'Sales', isShared: true })]);
    await h.repo.setFolderMember(ctx(vera), sales, paul.id, 'editor');
    justBefore(() => h.repo.removeFolderMember(ctx(vera), sales, paul.id));
    const [r] = await h.push(paul, org, [meeting(m, { folderId: sales, transcript: [{ text: MARK }] }, 1)]);
    expect(r).toEqual({ mutationId: r.mutationId, status: 'forbidden', reason: 'not_allowed' });
    expect(await h.repo.listNotes(ctx(paul), m)).toEqual([]);
    expect(await h.repo.getMeeting(ctx(vera), m)).toMatchObject({ version: 1, folderId: null });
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
