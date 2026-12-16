import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type Harness, type TestUser } from './harness.js';

describe.each(REPO_KINDS)('SSE /v1/events [%s]', (kind) => {
  let h: Harness;
  let ana: TestUser;
  let ben: TestUser;
  let cleo: TestUser;
  let org: string;

  beforeEach(async () => {
    h = await harness(kind, { heartbeatMs: 50 });
    ana = await h.user('Ana');
    ben = await h.user('Ben');
    cleo = await h.user('Cleo');
    org = await h.team(ana, [
      [ben, 'editor'],
      [cleo, 'editor'],
    ]);
  });
  afterEach(() => h.close());

  it('sends ready, then heartbeats', async () => {
    const s = await h.sse(ana, org);
    if (s.status !== 200) throw new Error('no stream');
    expect(JSON.parse((await s.next((f) => f.event === 'ready')).data!)).toMatchObject({ orgId: org });
    expect((await s.next((f) => f.comment === 'heartbeat', 1000)).comment).toBe('heartbeat');
    await s.close();
  });

  it('delivers task.proposed only to the assignee and task.updated only to people who can see the task', async () => {
    const m = uid('m');
    await h.push(ana, org, [
      { mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Sync', visibility: 'shared', icalUid: 'e@x', recurrenceStartUtc: '2026-12-16T09:00:00Z', attendees: [{ email: ben.email, name: 'Ben' }] } },
    ]);
    const sb = await h.sse(ben, org);
    const sc = await h.sse(cleo, org);
    if (sb.status !== 200 || sc.status !== 200) throw new Error('no stream');
    await sb.next((f) => f.event === 'ready');
    await sc.next((f) => f.event === 'ready');

    const t = uid('t');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: t, baseVersion: null, data: { meetingId: m, text: 'Follow up', ownerLabel: 'Ben' } }]);
    expect(JSON.parse((await sb.next((f) => f.event === 'task.proposed')).data!)).toMatchObject({ id: t, assigneeUserId: ben.id, assignmentStatus: 'proposed' });
    expect(JSON.parse((await sb.next((f) => f.event === 'task.updated')).data!).id).toBe(t);
    // Cleo is in the org but not on the meeting: nothing arrives.
    await expect(sc.next((f) => f.event?.startsWith('task.') ?? false, 300)).rejects.toThrow('sse timeout');

    await h.call('POST', `/v1/tasks/${t}/assignment`, { as: ben, org, body: { decision: 'accept' } });
    const accepted = await h.call('GET', '/v1/tasks', { as: ana, org });
    expect(accepted.json.tasks[0].assignmentStatus).toBe('accepted');
    await sb.close();
    await sc.close();
  });

  it('emits meeting.ready once when a meeting ends', async () => {
    const s = await h.sse(ana, org);
    if (s.status !== 200) throw new Error('no stream');
    await s.next((f) => f.event === 'ready');
    const m = uid('m');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Retro', startedAt: '2026-12-16T09:00:00Z' } }]);
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: 1, data: { endedAt: '2026-12-16T09:45:00Z' } }]);
    expect(JSON.parse((await s.next((f) => f.event === 'meeting.ready')).data!)).toMatchObject({ id: m, title: 'Retro' });
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: 2, data: { title: 'Retro (edited)' } }]);
    await expect(s.next((f) => f.event === 'meeting.ready', 300)).rejects.toThrow('sse timeout');
    await s.close();
  });

  it('PAT streams only carry event types the scopes allow', async () => {
    const r = await h.call('POST', '/v1/tokens', { as: ana, org, body: { name: 'calendar-bot', scopes: ['meetings:read'] } });
    const s = await h.sse(r.json.token);
    if (s.status !== 200) throw new Error('no stream');
    await s.next((f) => f.event === 'ready');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: uid('t'), baseVersion: null, data: { text: 'hidden from bot' } }]);
    await h.call('POST', '/v1/leases/acquire', { as: ana, org, body: { icalUid: 'e@x', recurrenceStartUtc: '2026-12-16T09:00:00Z' } });
    expect((await s.next((f) => f.event === 'lease.updated')).event).toBe('lease.updated');
    expect(s.frames.some((f) => f.event?.startsWith('task.'))).toBe(false);
    await s.close();
  });

  it('closing the client unsubscribes', async () => {
    const s = await h.sse(ana, org);
    if (s.status !== 200) throw new Error('no stream');
    await s.next((f) => f.event === 'ready');
    expect(h.bus.size).toBe(1);
    await s.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(h.bus.size).toBe(0);
  });
});
