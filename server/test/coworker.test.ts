import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
    expect(startCall.body).toMatchObject({ sessionId: session.id, meetingId: 'm1', meetUrl: MEET, title: 'Standup', callbackUrl: `https://mb.example/v1/coworker/sessions/${session.id}` });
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
    expect((await h.app.request(`${evePath}/artifacts/${artifactId}/download`, { headers: { authorization: `Bearer session:${eve.id}`, 'x-mb-org': orgB } })).status).toBe(404);
    // Naming org A outright fails at membership.
    expect((await h.call('POST', `${evePath}/stop`, { as: eve, org })).status).toBe(403);
    // The repo itself refuses too (Postgres: RLS), even with org A in the context.
    expect(await h.repo.getCoworkerSession({ userId: eve.id, orgId: org }, a.id)).toBeNull();
    expect(await h.repo.listCoworkerArtifacts({ userId: eve.id, orgId: org }, a.id)).toEqual([]);
    expect(await h.repo.updateCoworkerSession({ userId: eve.id, orgId: org }, a.id, { status: 'stopped' })).toBeNull();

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

  it('keeps the callback lookup function away from mb_app', async () => {
    expect(await errCode(as('ana', 'o1', `SELECT * FROM mb_coworker_session_lookup('cw1')`))).toBe('42501');
  });
});
