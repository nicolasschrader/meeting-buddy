import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PGlite } from '@electric-sql/pglite';
import { serve } from '@hono/node-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_SQL } from '../src/db/migrate.js';
import { harness, pglite, REPO_KINDS, type Harness, type TestUser } from './harness.js';

const WORKER = 'http://coworker.test:8790';
const ENV = { COWORKER_WORKER_URL: WORKER, COWORKER_WORKER_SECRET: 'worker-secret', COWORKER_PUBLIC_VNC_URL: 'https://vnc.example/vnc.html', PUBLIC_URL: 'https://mb.example' };
const MEET = 'https://meet.google.com/abc-defg-hij';

interface WorkerCall {
  url: string;
  auth: string | null;
  body: any;
}

/** Fake worker: records every call; `fail` makes the next calls answer 500. */
function fakeWorker() {
  const calls: WorkerCall[] = [];
  const state = { fail: false };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), auth: new Headers(init?.headers).get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ ok: !state.fail }), { status: state.fail ? 500 : 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, state, fetch: fetchImpl };
}

describe('GET /v1/server/info advertises the co-worker only when configured', () => {
  let h: Harness;
  afterEach(() => h.close());
  it('false without COWORKER_WORKER_URL, true with it', async () => {
    h = await harness('memory');
    expect((await h.call('GET', '/v1/server/info')).json.features.coworker).toBe(false);
    await h.close();
    h = await harness('memory', { env: ENV });
    expect((await h.call('GET', '/v1/server/info')).json.features.coworker).toBe(true);
  });
});

describe.each(REPO_KINDS)('co-worker bot [%s]', (kind) => {
  let h: Harness;
  let worker: ReturnType<typeof fakeWorker>;
  let ana: TestUser;
  let ben: TestUser;
  let eve: TestUser;
  let org: string;
  let orgB: string;

  beforeEach(async () => {
    worker = fakeWorker();
    h = await harness(kind, { env: ENV, fetch: worker.fetch });
    ana = await h.user('Ana');
    ben = await h.user('Ben');
    eve = await h.user('Eve');
    org = await h.team(ana, [[ben, 'viewer']]);
    orgB = await h.team(eve);
  });
  afterEach(() => h.close());

  const start = (as: TestUser, o: string, body: unknown = { meetingId: 'm1', meetUrl: MEET, title: 'Standup' }) =>
    h.call('POST', '/v1/coworker/sessions', { as, org: o, body });

  /** Worker callback with a raw bearer token. */
  const callback = (path: string, token: string | null, body: unknown) =>
    h.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

  it('answers 501 when the worker is not configured', async () => {
    const plain = await harness(kind);
    const u = await plain.user('Solo');
    const o = await plain.team(u);
    const r = await plain.call('POST', '/v1/coworker/sessions', { as: u, org: o, body: { meetingId: 'm1', meetUrl: MEET } });
    expect(r.status).toBe(501);
    await plain.close();
  });

  it('rejects anything but a https://meet.google.com/... URL (400)', async () => {
    for (const meetUrl of ['https://zoom.us/j/123', 'http://meet.google.com/abc-defg-hij', 'https://meet.google.com.evil.example/abc', 'https://meet.google.com/', 'not a url', 'https://user@meet.google.com/abc']) {
      const r = await start(ana, org, { meetingId: 'm1', meetUrl });
      expect(r.status, meetUrl).toBe(400);
    }
    expect(worker.calls).toEqual([]);
  });

  it('start → worker event → artifact upload → download → screen-share → stop', async () => {
    const stream = await h.sse(ben, org);
    await stream.next((f) => f.event === 'ready');

    // Start: a session row, a hashed callback token, and one call to the worker.
    const s = await start(ana, org);
    expect(s.status).toBe(201);
    const session = s.json.session;
    expect(session).toMatchObject({ meetingId: 'm1', meetUrl: MEET, startedBy: ana.id, orgId: org, status: 'starting', screenSharing: false, previewUrl: 'https://vnc.example/vnc.html', endedAt: null, activity: [] });
    expect(session.id).toMatch(/^cw_/);
    expect(worker.calls).toHaveLength(1);
    const startCall = worker.calls[0]!;
    expect(startCall.url).toBe(`${WORKER}/sessions`);
    expect(startCall.auth).toBe('Bearer worker-secret');
    expect(startCall.body).toMatchObject({ sessionId: session.id, meetingId: 'm1', meetUrl: MEET, title: 'Standup', callbackUrl: `https://mb.example/v1/coworker/internal/sessions/${session.id}` });
    const token: string = startCall.body.callbackToken;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(s.json)).not.toContain(token);
    expect(JSON.stringify(s.json)).not.toContain('callbackTokenHash');
    let frame = await stream.next((f) => f.event === 'coworker.updated');
    expect(JSON.parse(frame.data!).session).toMatchObject({ id: session.id, status: 'starting' });

    // One running bot per meeting.
    expect((await start(ben, org)).status).toBe(409);

    // Worker reports progress.
    const ev = await callback(`/v1/coworker/sessions/${session.id}/events`, token, { status: 'active', activity: [{ kind: 'join', text: 'Joined the call' }, { text: 'Listening' }] });
    expect(ev.status).toBe(200);
    frame = await stream.next((f) => f.event === 'coworker.updated');
    const live = JSON.parse(frame.data!).session;
    expect(live.status).toBe('active');
    expect(live.activity).toEqual([
      { at: '2026-12-16T10:00:00.000Z', kind: 'join', text: 'Joined the call' },
      { at: '2026-12-16T10:00:00.000Z', kind: 'info', text: 'Listening' },
    ]);

    // Worker uploads an artifact; members get coworker.artifact.
    const content = 'name,owner\nLaunch,Ana\nÜmlaut,Ben\n';
    const up = await callback(`/v1/coworker/sessions/${session.id}/artifacts`, token, {
      kind: 'spreadsheet',
      title: 'Action items',
      fileName: 'Aktionen "Q1".csv',
      mimeType: 'text/csv; charset=utf-8',
      contentBase64: Buffer.from(content).toString('base64'),
    });
    expect(up.status).toBe(201);
    const artifact = ((await up.json()) as any).artifact;
    expect(artifact).toMatchObject({ sessionId: session.id, meetingId: 'm1', kind: 'spreadsheet', title: 'Action items', sizeBytes: Buffer.byteLength(content) });
    expect(artifact).not.toHaveProperty('contentBase64');
    frame = await stream.next((f) => f.event === 'coworker.artifact');
    expect(JSON.parse(frame.data!)).toEqual({ sessionId: session.id, meetingId: 'm1', artifact });

    const got = await h.call('GET', `/v1/coworker/sessions/${session.id}`, { as: ben, org });
    expect(got.status).toBe(200);
    expect(got.json.session.status).toBe('active');
    expect(got.json.artifacts).toEqual([artifact]);
    const list = await h.call('GET', '/v1/coworker/sessions?meetingId=m1', { as: ben, org });
    expect(list.json.sessions.map((x: any) => x.id)).toEqual([session.id]);
    expect((await h.call('GET', '/v1/coworker/sessions?meetingId=other', { as: ben, org })).json.sessions).toEqual([]);

    // Download: exact bytes, declared type, attachment with a safe filename.
    const dl = await h.app.request(`/v1/coworker/sessions/${session.id}/artifacts/${artifact.id}/download`, { headers: { authorization: `Bearer session:${ben.id}`, 'x-mb-org': org } });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
    const cd = dl.headers.get('content-disposition')!;
    expect(cd).toMatch(/^attachment; filename="Aktionen _Q1_.csv"; filename\*=UTF-8''/);
    expect(decodeURIComponent(cd.split("UTF-8''")[1]!)).toBe('Aktionen "Q1".csv');
    expect(Buffer.from(await dl.arrayBuffer()).toString('utf8')).toBe(content);

    // Command and transcript go straight to the worker.
    expect((await h.call('POST', `/v1/coworker/sessions/${session.id}/command`, { as: ana, org, body: { text: 'Share the action items' } })).status).toBe(200);
    const tr = await h.call('POST', `/v1/coworker/sessions/${session.id}/transcript`, { as: ana, org, body: { chunks: [{ speaker: 'Ana', text: 'Let us ship', tsMs: 1200 }] } });
    expect(tr.json).toEqual({ ok: true, accepted: 1 });
    expect(worker.calls.slice(1).map((c) => [c.url, c.body])).toEqual([
      [`${WORKER}/sessions/${session.id}/command`, { text: 'Share the action items' }],
      [`${WORKER}/sessions/${session.id}/transcript`, { chunks: [{ speaker: 'Ana', text: 'Let us ship', tsMs: 1200 }] }],
    ]);

    // Screen share on.
    const ss = await h.call('POST', `/v1/coworker/sessions/${session.id}/screen-share`, { as: ana, org, body: { enabled: true } });
    expect(ss.status).toBe(200);
    expect(ss.json.session.screenSharing).toBe(true);
    expect(worker.calls.at(-1)).toMatchObject({ url: `${WORKER}/sessions/${session.id}/screen-share`, body: { enabled: true }, auth: 'Bearer worker-secret' });
    frame = await stream.next((f) => f.event === 'coworker.updated' && JSON.parse(f.data!).session.screenSharing === true);
    expect(frame).toBeTruthy();

    // Stop.
    h.advance(60_000);
    const stop = await h.call('POST', `/v1/coworker/sessions/${session.id}/stop`, { as: ana, org });
    expect(stop.status).toBe(200);
    expect(stop.json.session).toMatchObject({ status: 'stopped', screenSharing: false, endedAt: '2026-12-16T10:01:00.000Z', error: null });
    expect(worker.calls.at(-1)).toMatchObject({ url: `${WORKER}/sessions/${session.id}/stop` });
    frame = await stream.next((f) => f.event === 'coworker.updated' && JSON.parse(f.data!).session.status === 'stopped');
    expect(frame).toBeTruthy();

    // Ended stays ended: no more commands, a late "active" does not revive it, a new start is allowed.
    expect((await h.call('POST', `/v1/coworker/sessions/${session.id}/command`, { as: ana, org, body: { text: 'hi' } })).status).toBe(409);
    await callback(`/v1/coworker/sessions/${session.id}/events`, token, { status: 'active', activity: { text: 'Left the call' } });
    const after = (await h.call('GET', `/v1/coworker/sessions/${session.id}`, { as: ana, org })).json.session;
    expect(after.status).toBe('stopped');
    expect(after.activity.at(-1).text).toBe('Left the call');
    expect((await start(ana, org)).status).toBe(201);
    stream.close();
  });

  it('rejects worker callbacks without the session token (401)', async () => {
    const a = (await start(ana, org)).json.session;
    const tokenA: string = worker.calls[0]!.body.callbackToken;
    const b = (await start(ana, org, { meetingId: 'm2', meetUrl: MEET })).json.session;
    const tokenB: string = worker.calls[1]!.body.callbackToken;

    const evt = { status: 'active' };
    expect((await callback(`/v1/coworker/sessions/${a.id}/events`, null, evt)).status).toBe(401);
    expect((await callback(`/v1/coworker/sessions/${a.id}/events`, 'f'.repeat(64), evt)).status).toBe(401);
    expect((await callback(`/v1/coworker/sessions/${a.id}/events`, tokenB, evt)).status).toBe(401);
    expect((await callback(`/v1/coworker/sessions/${a.id}/events`, `session:${ana.id}`, evt)).status).toBe(401);
    expect((await callback(`/v1/coworker/sessions/cw_missing/events`, tokenA, evt)).status).toBe(401);
    const art = { kind: 'doc', title: 'x', fileName: 'x.txt', mimeType: 'text/plain', contentBase64: 'eA==' };
    expect((await callback(`/v1/coworker/sessions/${a.id}/artifacts`, tokenB, art)).status).toBe(401);
    expect((await h.call('GET', `/v1/coworker/sessions/${a.id}`, { as: ana, org })).json).toMatchObject({ session: { status: 'starting' }, artifacts: [] });
    expect((await callback(`/v1/coworker/sessions/${b.id}/events`, tokenB, evt)).status).toBe(200);
  });

  it('isolates orgs: org B can neither see nor stop org A’s session', async () => {
    const a = (await start(ana, org)).json.session;
    const token: string = worker.calls[0]!.body.callbackToken;
    const up = await callback(`/v1/coworker/sessions/${a.id}/artifacts`, token, { kind: 'doc', title: 'Secret', fileName: 's.txt', mimeType: 'text/plain', contentBase64: Buffer.from('secret').toString('base64') });
    const artifactId = ((await up.json()) as any).artifact.id;
    const evePath = `/v1/coworker/sessions/${a.id}`;
    const callsBefore = worker.calls.length;
    const sseEve = await h.sse(eve, orgB);
    await sseEve.next((f) => f.event === 'ready');

    expect((await h.call('GET', '/v1/coworker/sessions', { as: eve, org: orgB })).json.sessions).toEqual([]);
    expect((await h.call('GET', '/v1/coworker/sessions?meetingId=m1', { as: eve, org: orgB })).json.sessions).toEqual([]);
    expect((await h.call('GET', evePath, { as: eve, org: orgB })).status).toBe(404);
    expect((await h.call('POST', `${evePath}/stop`, { as: eve, org: orgB })).status).toBe(404);
    expect((await h.call('POST', `${evePath}/command`, { as: eve, org: orgB, body: { text: 'leave' } })).status).toBe(404);
    expect((await h.call('POST', `${evePath}/screen-share`, { as: eve, org: orgB, body: { enabled: true } })).status).toBe(404);
    expect((await h.call('POST', `${evePath}/approve`, { as: eve, org: orgB, body: { approvalId: 'ap1', decision: 'approve' } })).status).toBe(404);
    expect((await h.call('POST', `${evePath}/pause`, { as: eve, org: orgB, body: {} })).status).toBe(404);
    expect((await h.call('POST', `${evePath}/resume`, { as: eve, org: orgB, body: {} })).status).toBe(404);
    expect((await h.app.request(`${evePath}/artifacts/${artifactId}/download`, { headers: { authorization: `Bearer session:${eve.id}`, 'x-mb-org': orgB } })).status).toBe(404);
    // Naming org A outright fails at membership.
    expect((await h.call('POST', `${evePath}/stop`, { as: eve, org })).status).toBe(403);
    expect((await h.call('POST', `${evePath}/approve`, { as: eve, org, body: { approvalId: 'ap1', decision: 'approve' } })).status).toBe(403);
    expect((await h.call('POST', `${evePath}/pause`, { as: eve, org, body: {} })).status).toBe(403);
    // The repo itself refuses too (Postgres: RLS), even with org A in the context.
    expect(await h.repo.getCoworkerSession({ userId: eve.id, orgId: org }, a.id)).toBeNull();
    expect(await h.repo.listCoworkerArtifacts({ userId: eve.id, orgId: org }, a.id)).toEqual([]);
    expect(await h.repo.updateCoworkerSession({ userId: eve.id, orgId: org }, a.id, { status: 'stopped' })).toBeNull();
    expect(await h.repo.updateCoworkerSession({ userId: eve.id, orgId: org }, a.id, { pendingApproval: { id: 'x', action: 'x', reason: '', risk: 'low', requestedAt: '2026-12-16T10:00:00.000Z' } })).toBeNull();

    expect(worker.calls.length).toBe(callsBefore);
    // Org A's events never reach org B's stream.
    await callback(`/v1/coworker/sessions/${a.id}/events`, token, { status: 'active' });
    await expect(sseEve.next((f) => f.event?.startsWith('coworker.') ?? false, 200)).rejects.toThrow('sse timeout');
    sseEve.close();
    expect((await h.call('GET', evePath, { as: ana, org })).json.session.status).toBe('active');
  });

  it('accepts the worker’s own callback shapes (event + filename) and ends on status error', async () => {
    const s = (await start(ana, org)).json.session;
    const token: string = worker.calls[0]!.body.callbackToken;
    const base = `/v1/coworker/sessions/${s.id}`;
    const ev = (status: string, type: string, message: string) =>
      callback(`${base}/events`, token, { sessionId: s.id, meetingId: 'm1', status, screenSharing: false, previewUrl: 'http://internal:6080', event: { id: 'e1', ts: '2026-12-16T10:00:05.000Z', type, message } });
    expect((await ev('awaiting_admit', 'status', 'Waiting to be let in')).status).toBe(200);
    const up = await callback(`${base}/artifacts`, token, {
      sessionId: s.id, meetingId: 'm1', artifactId: 'a1', taskId: 't1', kind: 'excel', title: 'Budget', filename: 'budget.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sizeBytes: 3, createdAt: '2026-12-16T10:00:06.000Z', contentBase64: Buffer.from('xls').toString('base64'),
    });
    expect(up.status).toBe(201);
    expect(((await up.json()) as any).artifact).toMatchObject({ fileName: 'budget.xlsx', kind: 'excel', sizeBytes: 3 });
    const r = await ev('error', 'error', 'Meet page crashed');
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).session).toMatchObject({
      status: 'error',
      error: 'Meet page crashed',
      endedAt: '2026-12-16T10:00:00.000Z',
      previewUrl: 'https://vnc.example/vnc.html',
      activity: [
        { at: '2026-12-16T10:00:05.000Z', kind: 'status', text: 'Waiting to be let in' },
        { at: '2026-12-16T10:00:05.000Z', kind: 'error', text: 'Meet page crashed' },
      ],
    });
  });

  it('marks the session failed when the worker refuses to start (502)', async () => {
    worker.state.fail = true;
    const r = await start(ana, org);
    expect(r.status).toBe(502);
    const [s] = (await h.call('GET', '/v1/coworker/sessions?meetingId=m1', { as: ana, org })).json.sessions;
    expect(s).toMatchObject({ status: 'error', endedAt: '2026-12-16T10:00:00.000Z' });
    expect(s.error).toContain('500');
    worker.state.fail = false;
    expect((await start(ana, org)).status).toBe(201);
  });

  const GATE = { id: 'ap1', action: 'Send the summary email to the client', reason: 'Leaves the company', risk: 'high', requestedAt: '2026-12-16T10:00:03.000Z' };

  it('safety gate: pendingApproval is stored and sent live; approve → working, deny → in_meeting', async () => {
    const stream = await h.sse(ben, org);
    await stream.next((f) => f.event === 'ready');
    const s = (await start(ana, org)).json.session;
    const token: string = worker.calls[0]!.body.callbackToken;
    const base = `/v1/coworker/internal/sessions/${s.id}`;
    const path = `/v1/coworker/sessions/${s.id}`;
    expect(s.pendingApproval).toBeNull();

    expect((await callback(`${base}/events`, token, { status: 'awaiting_approval', pendingApproval: GATE })).status).toBe(200);
    expect((await h.call('GET', path, { as: ben, org })).json.session).toMatchObject({ status: 'awaiting_approval', pendingApproval: GATE });
    let frame = await stream.next((f) => f.event === 'coworker.updated' && JSON.parse(f.data!).session.status === 'awaiting_approval');
    expect(JSON.parse(frame.data!).session.pendingApproval).toEqual(GATE);

    // Only the pending approval can be decided; nothing reaches the worker otherwise.
    const before = worker.calls.length;
    expect((await h.call('POST', `${path}/approve`, { as: ana, org, body: { approvalId: 'other', decision: 'approve' } })).status).toBe(409);
    expect((await h.call('POST', `${path}/approve`, { as: ana, org, body: { approvalId: 'ap1', decision: 'maybe' } })).status).toBe(400);
    expect(worker.calls.length).toBe(before);

    const ok = await h.call('POST', `${path}/approve`, { as: ben, org, body: { approvalId: 'ap1', decision: 'approve' } });
    expect(ok.status).toBe(200);
    expect(ok.json.session).toMatchObject({ status: 'working', pendingApproval: null });
    expect(ok.json.session.activity.at(-1)).toEqual({ at: '2026-12-16T10:00:00.000Z', kind: 'approval', text: 'Approved: Send the summary email to the client' });
    expect(worker.calls.at(-1)).toEqual({ url: `${WORKER}/sessions/${s.id}/approvals/ap1`, auth: 'Bearer worker-secret', body: { decision: 'approve' } });
    frame = await stream.next((f) => f.event === 'coworker.updated' && JSON.parse(f.data!).session.status === 'working');
    expect(JSON.parse(frame.data!).session.pendingApproval).toBeNull();
    expect((await h.call('POST', `${path}/approve`, { as: ana, org, body: { approvalId: 'ap1', decision: 'approve' } })).status).toBe(409);

    // A gate without a status still means "waiting"; reason and requestedAt default.
    await callback(`${base}/events`, token, { pendingApproval: { id: 'ap2', action: 'Delete the draft', risk: 'medium' } });
    expect((await h.call('GET', path, { as: ana, org })).json.session).toMatchObject({
      status: 'awaiting_approval',
      pendingApproval: { id: 'ap2', action: 'Delete the draft', reason: '', risk: 'medium', requestedAt: '2026-12-16T10:00:00.000Z' },
    });
    const no = await h.call('POST', `${path}/approve`, { as: ana, org, body: { approvalId: 'ap2', decision: 'deny', reason: 'Not now' } });
    expect(no.json.session).toMatchObject({ status: 'in_meeting', pendingApproval: null });
    expect(no.json.session.activity.at(-1).text).toBe('Denied: Delete the draft (Not now)');
    expect(worker.calls.at(-1)).toMatchObject({ url: `${WORKER}/sessions/${s.id}/approvals/ap2`, body: { decision: 'deny', reason: 'Not now' } });
    stream.close();
  });

  it('clears the pending approval on null, when the status moves on, and on stop; keeps it when the worker fails', async () => {
    const s = (await start(ana, org)).json.session;
    const token: string = worker.calls[0]!.body.callbackToken;
    const base = `/v1/coworker/internal/sessions/${s.id}`;
    const path = `/v1/coworker/sessions/${s.id}`;
    const pending = async () => (await h.call('GET', path, { as: ana, org })).json.session;

    await callback(`${base}/events`, token, { status: 'awaiting_approval', pendingApproval: GATE });
    await callback(`${base}/events`, token, { pendingApproval: null });
    expect((await pending()).pendingApproval).toBeNull();

    await callback(`${base}/events`, token, { status: 'awaiting_approval', pendingApproval: GATE });
    await callback(`${base}/events`, token, { status: 'working' });
    expect(await pending()).toMatchObject({ status: 'working', pendingApproval: null });

    // Worker refuses the decision: 502 and the question stays open.
    await callback(`${base}/events`, token, { status: 'awaiting_approval', pendingApproval: GATE });
    worker.state.fail = true;
    expect((await h.call('POST', `${path}/approve`, { as: ana, org, body: { approvalId: 'ap1', decision: 'approve' } })).status).toBe(502);
    worker.state.fail = false;
    expect(await pending()).toMatchObject({ status: 'awaiting_approval', pendingApproval: GATE });

    expect((await h.call('POST', `${path}/stop`, { as: ana, org })).json.session).toMatchObject({ status: 'stopped', pendingApproval: null });
    // A late gate on an ended session changes nothing.
    await callback(`${base}/events`, token, { status: 'awaiting_approval', pendingApproval: GATE });
    expect(await pending()).toMatchObject({ status: 'stopped', pendingApproval: null });
    expect((await h.call('POST', `${path}/approve`, { as: ana, org, body: { approvalId: 'ap1', decision: 'approve' } })).status).toBe(409);
  });

  it('pause → paused, resume → in_meeting, both through the worker', async () => {
    const stream = await h.sse(ben, org);
    await stream.next((f) => f.event === 'ready');
    const s = (await start(ana, org)).json.session;
    const token: string = worker.calls[0]!.body.callbackToken;
    const path = `/v1/coworker/sessions/${s.id}`;
    await callback(`/v1/coworker/internal/sessions/${s.id}/events`, token, { status: 'awaiting_approval', pendingApproval: GATE });

    const p = await h.call('POST', `${path}/pause`, { as: ana, org, body: {} });
    expect(p.status).toBe(200);
    expect(p.json.session).toMatchObject({ status: 'paused', pendingApproval: null });
    expect(worker.calls.at(-1)).toEqual({ url: `${WORKER}/sessions/${s.id}/pause`, auth: 'Bearer worker-secret', body: {} });
    expect(await stream.next((f) => f.event === 'coworker.updated' && JSON.parse(f.data!).session.status === 'paused')).toBeTruthy();

    const r = await h.call('POST', `${path}/resume`, { as: ben, org, body: {} });
    expect(r.status).toBe(200);
    expect(r.json.session.status).toBe('in_meeting');
    expect(worker.calls.at(-1)).toEqual({ url: `${WORKER}/sessions/${s.id}/resume`, auth: 'Bearer worker-secret', body: {} });
    expect(await stream.next((f) => f.event === 'coworker.updated' && JSON.parse(f.data!).session.status === 'in_meeting')).toBeTruthy();

    // Worker down: 502, status untouched.
    worker.state.fail = true;
    expect((await h.call('POST', `${path}/pause`, { as: ana, org, body: {} })).status).toBe(502);
    worker.state.fail = false;
    expect((await h.call('GET', path, { as: ana, org })).json.session.status).toBe('in_meeting');

    // The worker's own "left" ends the session; pause/resume then answer 409.
    await callback(`/v1/coworker/internal/sessions/${s.id}/events`, token, { status: 'left' });
    expect((await h.call('GET', path, { as: ana, org })).json.session).toMatchObject({ status: 'left', endedAt: '2026-12-16T10:00:00.000Z' });
    expect((await h.call('POST', `${path}/pause`, { as: ana, org, body: {} })).status).toBe(409);
    expect((await h.call('POST', `${path}/resume`, { as: ana, org, body: {} })).status).toBe(409);
    stream.close();
  });

  it('walks the Freefall worker’s whole status vocabulary as it sends it; left ends the session', async () => {
    const s = (await start(ana, org)).json.session;
    const token: string = worker.calls[0]!.body.callbackToken;
    const base = `/v1/coworker/internal/sessions/${s.id}`;
    // Shaped like the worker's CallbackEventPayload (model_dump exclude_unset): ids, previewUrl, event meta.
    const send = (fields: Record<string, unknown>, type: string, message: string) =>
      callback(`${base}/events`, token, {
        sessionId: s.id,
        meetingId: 'm1',
        previewUrl: 'http://worker:6080/vnc.html',
        event: { id: `evt_${type}`, ts: '2026-12-16T10:00:07.123Z', type, message, meta: { taskId: 't1', ok: true } },
        ...fields,
      });
    const gate = { id: 'apr_0123456789ab', action: 'click 512 300', reason: 'Freefall safety gate asks before this action', risk: 'medium', requestedAt: '2026-12-16T10:00:06.500Z' };
    const steps: Array<[Record<string, unknown>, string]> = [
      [{ status: 'joining' }, 'joining'],
      [{ status: 'awaiting_admit' }, 'awaiting_admit'],
      [{ status: 'needs_login' }, 'needs_login'],
      [{ status: 'in_meeting', screenSharing: false }, 'in_meeting'],
      [{ status: 'working' }, 'working'],
      [{ status: 'awaiting_approval', pendingApproval: gate }, 'awaiting_approval'],
      [{ status: 'paused' }, 'paused'],
    ];
    for (const [fields, status] of steps) {
      const r = await send(fields, `to_${status}`, `Now ${status}`);
      expect(r.status).toBe(200);
      const session = ((await r.json()) as any).session;
      expect(session).toMatchObject({ status, endedAt: null, previewUrl: 'https://vnc.example/vnc.html' });
      expect(session.pendingApproval).toEqual(status === 'awaiting_approval' ? gate : null);
    }

    // An empty `say` from the agent is accepted and leaves no blank activity line.
    const quiet = await send({}, 'agent_said', '');
    expect(quiet.status).toBe(200);
    expect(((await quiet.json()) as any).session.activity.at(-1).text).toBe('Now paused');

    await send({ status: 'awaiting_approval', pendingApproval: gate }, 'approval_requested', 'Approval needed: click 512 300');
    const left = await send({ status: 'left', screenSharing: false, pendingApproval: null }, 'stopped', 'Left the meeting');
    expect(left.status).toBe(200);
    expect(((await left.json()) as any).session).toMatchObject({ status: 'left', screenSharing: false, pendingApproval: null, endedAt: '2026-12-16T10:00:00.000Z', error: null });
    // Ended stays ended: a late status from the worker changes nothing.
    expect((await send({ status: 'working' }, 'late', 'Late event')).status).toBe(200);
    expect((await h.call('GET', `/v1/coworker/sessions/${s.id}`, { as: ana, org })).json.session).toMatchObject({ status: 'left', endedAt: '2026-12-16T10:00:00.000Z' });
  });

  it('is not available to personal access tokens', async () => {
    const pat = await h.call('POST', '/v1/tokens', { as: ana, org, body: { name: 'bot', scopes: ['meetings:read', 'meetings:write'] } });
    expect(pat.status).toBe(201);
    expect((await h.call('GET', '/v1/coworker/sessions', { as: pat.json.token, org })).status).toBe(403);
  });
});

describe('co-worker tables: row-level security in Postgres', () => {
  let db: PGlite;
  async function as(userId: string, orgId: string, sql: string, params: unknown[] = []) {
    return db.transaction(async (tx) => {
      await tx.query(`SELECT set_config('app.current_user_id', $1, true), set_config('app.current_org_id', $2, true)`, [userId, orgId]);
      await tx.query('SET LOCAL ROLE mb_app');
      return (await tx.query<Record<string, unknown>>(sql, params)).rows;
    });
  }
  const errCode = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e as { code?: string }).code ?? String(e));

  beforeAll(async () => {
    db = (await pglite()).raw;
    await db.exec(`
      INSERT INTO users (id, name, email) VALUES ('ana','Ana','ana@x.com'), ('ben','Ben','ben@x.com'), ('eve','Eve','eve@y.com');
      INSERT INTO orgs (id, name, slug) VALUES ('o1','One','one'), ('o2','Two','two');
      INSERT INTO org_members (org_id, user_id, role) VALUES ('o1','ana','admin'), ('o1','ben','viewer'), ('o2','eve','admin');
      INSERT INTO coworker_sessions (id, org_id, meeting_id, started_by, meet_url, callback_token_hash) VALUES ('cw1','o1','m1','ana','https://meet.google.com/abc', decode(repeat('ab',32),'hex'));
      INSERT INTO coworker_artifacts (id, org_id, session_id, meeting_id, kind, title, file_name, mime_type, content_base64) VALUES ('a1','o1','cw1','m1','doc','T','t.txt','text/plain','eA==');
    `);
  });
  afterAll(() => db.close());

  it('has RLS enabled on both tables', async () => {
    const rows = (await db.query<{ relname: string; relrowsecurity: boolean }>(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('coworker_sessions','coworker_artifacts') ORDER BY relname`)).rows;
    expect(rows).toEqual([
      { relname: 'coworker_artifacts', relrowsecurity: true },
      { relname: 'coworker_sessions', relrowsecurity: true },
    ]);
  });

  it('org members read and update; outsiders see nothing, even claiming the org', async () => {
    expect((await as('ben', 'o1', `SELECT id FROM coworker_sessions`)).map((r) => r.id)).toEqual(['cw1']);
    expect((await as('ben', 'o1', `SELECT id FROM coworker_artifacts`)).map((r) => r.id)).toEqual(['a1']);
    expect(await as('eve', 'o2', `SELECT id FROM coworker_sessions`)).toEqual([]);
    expect(await as('eve', 'o1', `SELECT id FROM coworker_sessions`)).toEqual([]);
    expect(await as('eve', 'o1', `SELECT id FROM coworker_artifacts`)).toEqual([]);
    expect(await as('eve', 'o1', `UPDATE coworker_sessions SET status = 'stopped' WHERE id = 'cw1' RETURNING id`)).toEqual([]);
    expect(await as('ben', 'o1', `UPDATE coworker_sessions SET status = 'active' WHERE id = 'cw1' RETURNING id`)).toEqual([{ id: 'cw1' }]);
  });

  it('refuses inserts as someone else, into another org, or onto another org’s session', async () => {
    const ins = (uid: string, org: string, startedBy: string, id: string) =>
      as(uid, org, `INSERT INTO coworker_sessions (id, org_id, meeting_id, started_by, meet_url, callback_token_hash) VALUES ($1, $2, 'm', $3, 'https://meet.google.com/x', decode(repeat('cd',32),'hex'))`, [id, org, startedBy]);
    expect(await errCode(ins('ben', 'o1', 'ana', 'cw_x'))).toBe('42501');
    expect(await errCode(ins('eve', 'o1', 'eve', 'cw_y'))).toBe('42501');
    expect(await errCode(ins('eve', 'o2', 'eve', 'cw_z'))).toBe('ok');
    expect(
      await errCode(as('eve', 'o2', `INSERT INTO coworker_artifacts (id, org_id, session_id, meeting_id, kind, title, file_name, mime_type, content_base64) VALUES ('a2','o2','cw1','m1','doc','T','t','text/plain','eA==')`)),
    ).toBe('42501');
    expect(await errCode(as('ana', 'o1', `DELETE FROM coworker_sessions WHERE id = 'cw1'`))).toBe('42501');
  });

  it('re-applies the schema in place: new statuses and pending_approval_json, unknown statuses refused', async () => {
    await db.exec(SCHEMA_SQL);
    for (const status of ['in_meeting', 'working', 'awaiting_approval', 'paused', 'left']) {
      expect(await as('ana', 'o1', `UPDATE coworker_sessions SET status = $1, pending_approval_json = '{"id":"ap1"}' WHERE id = 'cw1' RETURNING status`, [status])).toEqual([{ status }]);
    }
    expect(await errCode(as('ana', 'o1', `UPDATE coworker_sessions SET status = 'bogus' WHERE id = 'cw1'`))).toBe('23514');
    expect(await as('eve', 'o1', `SELECT pending_approval_json FROM coworker_sessions`)).toEqual([]);
  });

  it('keeps the callback lookup function away from mb_app', async () => {
    expect(await errCode(as('ana', 'o1', `SELECT * FROM mb_coworker_session_lookup('cw1')`))).toBe('42501');
  });
});

/** A real HTTP mock of the Freefall worker: records each call and calls the server back over HTTP like the real one. */
async function mockFreefallWorker() {
  const calls: Array<{ path: string; auth: string | null; body: any }> = [];
  let target: { callbackUrl: string; callbackToken: string } | null = null;
  const read = async (req: IncomingMessage) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    return raw ? JSON.parse(raw) : null;
  };
  const server: Server = createServer((req, res) => {
    void read(req).then((body) => {
      calls.push({ path: req.url ?? '', auth: req.headers.authorization ?? null, body });
      if (req.url === '/sessions') target = { callbackUrl: body.callbackUrl, callbackToken: body.callbackToken };
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    /** POSTs to `${callbackUrl}${path}` with the session's callback token, as the worker does. */
    async callback(path: string, body: unknown) {
      if (!target) throw new Error('no session started');
      return fetch(`${target.callbackUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${target.callbackToken}` },
        body: JSON.stringify(body),
      });
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe.each(REPO_KINDS)('co-worker over real localhost HTTP [%s]', (kind) => {
  let h: Harness;
  let mock: Awaited<ReturnType<typeof mockFreefallWorker>>;
  let api: ReturnType<typeof serve>;
  let base: string;

  beforeEach(async () => {
    mock = await mockFreefallWorker();
    // The server's own URL is the callback base, so listen first and hand requests to the app once it exists.
    let app: Harness['app'] | undefined;
    api = serve({ fetch: (req) => app!.fetch(req), port: 0, hostname: '127.0.0.1' });
    await new Promise<void>((r) => (api.listening ? r() : api.once('listening', () => r())));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    h = await harness(kind, { env: { COWORKER_WORKER_URL: mock.url, COWORKER_WORKER_SECRET: 'worker-secret', COWORKER_PUBLIC_VNC_URL: 'http://127.0.0.1:6080/vnc.html', COWORKER_CALLBACK_URL: base } });
    app = h.app;
  });
  afterEach(async () => {
    await new Promise<void>((r) => api.close(() => r()));
    await mock.close();
    await h.close();
  });

  it('info → start → awaiting_approval → approve → pause → resume → screen-share → artifact → stop', async () => {
    const ana = await h.user('Ana');
    const org = await h.team(ana);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer session:${ana.id}`, 'x-mb-org': org, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as any };
    };

    const info = await fetch(`${base}/v1/server/info`);
    expect(info.status).toBe(200);
    expect(((await info.json()) as any).features.coworker).toBe(true);

    const started = await call('POST', '/v1/coworker/sessions', { meetingId: 'm1', meetUrl: MEET, title: 'Standup' });
    expect(started.status).toBe(201);
    const id: string = started.json.session.id;
    const path = `/v1/coworker/sessions/${id}`;
    expect(mock.calls[0]).toMatchObject({ path: '/sessions', auth: 'Bearer worker-secret', body: { sessionId: id, callbackUrl: `${base}/v1/coworker/internal/sessions/${id}` } });

    // The worker reports over HTTP: in the call, then a safety-gate question.
    expect((await mock.callback('/events', { status: 'in_meeting', event: { type: 'status', message: 'Joined' } })).status).toBe(200);
    const gate = await mock.callback('/events', { status: 'awaiting_approval', pendingApproval: GATE_HTTP });
    expect(gate.status).toBe(200);
    expect((await call('GET', path)).json.session).toMatchObject({ status: 'awaiting_approval', pendingApproval: GATE_HTTP });

    const approved = await call('POST', `${path}/approve`, { approvalId: GATE_HTTP.id, decision: 'approve' });
    expect(approved.status).toBe(200);
    expect(approved.json.session).toMatchObject({ status: 'working', pendingApproval: null });

    expect((await call('POST', `${path}/pause`, {})).json.session.status).toBe('paused');
    expect((await call('POST', `${path}/resume`, {})).json.session.status).toBe('in_meeting');
    expect((await call('POST', `${path}/screen-share`, { enabled: true })).json.session.screenSharing).toBe(true);

    const content = 'Action,Owner\nShip,Ana\n';
    const up = await mock.callback('/artifacts', { kind: 'spreadsheet', title: 'Actions', filename: 'actions.csv', mimeType: 'text/csv', contentBase64: Buffer.from(content).toString('base64') });
    expect(up.status).toBe(201);
    const artifactId: string = ((await up.json()) as any).artifact.id;
    const dl = await fetch(`${base}${path}/artifacts/${artifactId}/download`, { headers: { authorization: `Bearer session:${ana.id}`, 'x-mb-org': org } });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toMatch(/^attachment; filename="actions.csv"/);
    expect(await dl.text()).toBe(content);

    const stopped = await call('POST', `${path}/stop`, {});
    expect(stopped.json.session).toMatchObject({ status: 'stopped', screenSharing: false, pendingApproval: null });

    expect(mock.calls.map((c) => [c.path, c.auth, c.path === '/sessions' ? undefined : c.body])).toEqual([
      ['/sessions', 'Bearer worker-secret', undefined],
      [`/sessions/${id}/approvals/${GATE_HTTP.id}`, 'Bearer worker-secret', { decision: 'approve' }],
      [`/sessions/${id}/pause`, 'Bearer worker-secret', {}],
      [`/sessions/${id}/resume`, 'Bearer worker-secret', {}],
      [`/sessions/${id}/screen-share`, 'Bearer worker-secret', { enabled: true }],
      [`/sessions/${id}/stop`, 'Bearer worker-secret', {}],
    ]);
  });
});

const GATE_HTTP = { id: 'ap-http', action: 'Open the shared budget sheet', reason: 'Touches finance data', risk: 'medium', requestedAt: '2026-12-16T10:00:02.000Z' } as const;
