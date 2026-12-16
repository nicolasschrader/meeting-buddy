import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type Harness, type TestUser } from './harness.js';

describe.each(REPO_KINDS)('RBAC and isolation [%s]', (kind) => {
  let h: Harness;
  let admin: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let org: string;
  let folder: string;

  beforeEach(async () => {
    h = await harness(kind);
    admin = await h.user('Admin');
    editor = await h.user('Editor');
    viewer = await h.user('Viewer');
    outsider = await h.user('Outsider');
    org = await h.team(admin, [
      [editor, 'editor'],
      [viewer, 'editor'],
    ]);
    folder = uid('f');
    const [f] = await h.push(admin, org, [{ mutationId: uid('mu'), type: 'folder', id: folder, data: { name: 'Sales', isShared: true } }]);
    expect(f.status).toBe('ok');
    expect((await h.call('POST', `/v1/folders/${folder}/members`, { as: admin, org, body: { email: editor.email, role: 'editor' } })).status).toBe(201);
    expect((await h.call('POST', `/v1/folders/${folder}/members`, { as: admin, org, body: { email: viewer.email, role: 'viewer' } })).status).toBe(201);
  });
  afterEach(() => h.close());

  async function folderMeeting() {
    const m = uid('m');
    const [r] = await h.push(editor, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Deal review', visibility: 'shared', folderId: folder } }]);
    expect(r.status).toBe('ok');
    return m;
  }

  it('folder viewer can read but cannot mutate meeting, summary, tasks or timeline', async () => {
    const m = await folderMeeting();
    expect((await h.call('GET', `/v1/meetings/${m}`, { as: viewer, org })).status).toBe(200);

    const results = await h.push(viewer, org, [
      { mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: 1, data: { title: 'Hijack' } },
      { mutationId: uid('mu'), type: 'notes', meetingId: m, kind: 'summary', markdown: 'nope', baseVersion: null },
      { mutationId: uid('mu'), type: 'task', id: uid('t'), baseVersion: null, data: { meetingId: m, text: 'nope' } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['forbidden', 'forbidden', 'forbidden']);
    const after = await h.call('GET', `/v1/meetings/${m}`, { as: editor, org });
    expect(after.json.meeting).toMatchObject({ title: 'Deal review', version: 1 });
    expect(after.json.notes).toEqual([]);
    expect(after.json.tasks).toEqual([]);
  });

  it('folder viewer cannot file new meetings into the folder', async () => {
    const [r] = await h.push(viewer, org, [{ mutationId: uid('mu'), type: 'meeting', id: uid('m'), baseVersion: null, data: { title: 'x', folderId: folder } }]);
    expect(r).toMatchObject({ status: 'forbidden', reason: 'folder_not_writable' });
  });

  it('folder editor can write; only folder admins manage members and sharing', async () => {
    const m = await folderMeeting();
    const [ok] = await h.push(editor, org, [{ mutationId: uid('mu'), type: 'notes', meetingId: m, kind: 'summary', markdown: 'ok', baseVersion: null }]);
    expect(ok.status).toBe('ok');
    expect((await h.call('POST', `/v1/folders/${folder}/members`, { as: editor, org, body: { email: outsider.email, role: 'viewer' } })).status).toBe(403);
    const [share] = await h.push(editor, org, [{ mutationId: uid('mu'), type: 'folder', id: folder, data: { audioSyncEnabled: true } }]);
    expect(share).toMatchObject({ status: 'forbidden', reason: 'folder_admin_required' });
    const [rename] = await h.push(editor, org, [{ mutationId: uid('mu'), type: 'folder', id: folder, data: { name: 'Sales EU' } }]);
    expect(rename.status).toBe('ok');
  });

  it('admin updates and removes folder members; the last admin cannot leave', async () => {
    const m = await folderMeeting();
    expect((await h.call('PATCH', `/v1/folders/${folder}/members/${viewer.id}`, { as: admin, org, body: { role: 'editor' } })).status).toBe(200);
    const [w] = await h.push(viewer, org, [{ mutationId: uid('mu'), type: 'notes', meetingId: m, kind: 'summary', markdown: 'now allowed', baseVersion: null }]);
    expect(w.status).toBe('ok');
    expect((await h.call('DELETE', `/v1/folders/${folder}/members/${viewer.id}`, { as: admin, org })).status).toBe(200);
    expect((await h.call('GET', `/v1/meetings/${m}`, { as: viewer, org })).status).toBe(404);
    expect((await h.call('DELETE', `/v1/folders/${folder}/members/${admin.id}`, { as: admin, org })).status).toBe(409);
    const members = await h.call('GET', `/v1/folders/${folder}/members`, { as: admin, org });
    expect(members.json.members.map((x: any) => x.userId).sort()).toEqual([admin.id, editor.id].sort());
  });

  it('private meetings are invisible to everyone but the owner, even in a shared folder', async () => {
    const m = uid('m');
    await h.push(editor, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'My 1:1', visibility: 'private', folderId: folder } }]);
    for (const u of [admin, viewer]) {
      expect((await h.call('GET', `/v1/meetings/${m}`, { as: u, org })).status).toBe(404);
      expect((await h.call('GET', '/v1/meetings', { as: u, org })).json.meetings).toEqual([]);
    }
    // Another member cannot overwrite it by guessing the id.
    const [r] = await h.push(viewer, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Overwrite' } }]);
    expect(r).toMatchObject({ status: 'forbidden', reason: 'id_taken' });
    // Only the owner can change visibility.
    const shared = await folderMeeting();
    const [vis] = await h.push(viewer, org, [{ mutationId: uid('mu'), type: 'meeting', id: shared, baseVersion: 1, data: { visibility: 'private' } }]);
    expect(vis.status).toBe('forbidden');
  });

  it('org isolation: non-members get 403 and cannot read across orgs', async () => {
    const m = await folderMeeting();
    expect((await h.call('GET', `/v1/meetings/${m}`, { as: outsider, org })).status).toBe(403);
    const otherOrg = await h.team(outsider);
    expect((await h.call('GET', `/v1/meetings/${m}`, { as: outsider, org: otherOrg })).status).toBe(404);
    expect((await h.call('GET', '/v1/folders', { as: outsider, org: otherOrg })).json.folders).toEqual([]);
  });

  it('org viewer: no folders or team admin, but may keep their own private meetings', async () => {
    const reader = await h.user('Reader');
    expect((await h.call('POST', '/v1/orgs/members', { as: admin, org, body: { email: reader.email, role: 'viewer' } })).status).toBe(201);
    const [f] = await h.push(reader, org, [{ mutationId: uid('mu'), type: 'folder', id: uid('f'), data: { name: 'Mine' } }]);
    expect(f).toMatchObject({ status: 'forbidden', reason: 'folder_read_only' });
    expect((await h.call('POST', '/v1/orgs/members', { as: reader, org, body: { email: outsider.email } })).status).toBe(403);
    const [m] = await h.push(reader, org, [{ mutationId: uid('mu'), type: 'meeting', id: uid('m'), baseVersion: null, data: { title: 'Own notes' } }]);
    expect(m.status).toBe('ok');
  });

  it('time entries are personal', async () => {
    const id = uid('te');
    await h.push(editor, org, [{ mutationId: uid('mu'), type: 'time_entry', id, data: { label: 'Prep', startedAt: '2026-12-16T08:00:00Z', source: 'timer' } }]);
    const [steal] = await h.push(viewer, org, [{ mutationId: uid('mu'), type: 'time_entry', id, data: { label: 'Mine now', startedAt: '2026-12-16T08:00:00Z', source: 'timer' } }]);
    expect(steal.status).toBe('forbidden');
    expect((await h.call('GET', '/v1/time-entries', { as: viewer, org })).json.timeEntries).toEqual([]);
    expect((await h.call('GET', '/v1/time-entries', { as: editor, org })).json.timeEntries[0].label).toBe('Prep');
  });

  it('org admin manages org membership; removing a member closes their streams', async () => {
    expect((await h.call('POST', '/v1/orgs/members', { as: editor, org, body: { email: outsider.email } })).status).toBe(403);
    const stream = await h.sse(viewer, org);
    expect(stream.status).toBe(200);
    if (stream.status !== 200) return;
    await stream.next((f) => f.event === 'ready');
    expect((await h.call('DELETE', `/v1/orgs/members/${viewer.id}`, { as: admin, org })).status).toBe(200);
    expect(await stream.endsWithin(1000)).toBe(true);
    expect((await h.call('GET', '/v1/folders', { as: viewer, org })).status).toBe(403);
  });
});
