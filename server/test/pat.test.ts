import { describe, expect, it } from 'vitest';
import { hashSecret, parsePat, verifyPat } from '../src/auth.js';
import { harness, REPO_KINDS, uid } from './harness.js';

describe('PAT format', () => {
  it('parses mb_pat_<16 hex>_<64 hex> and nothing else', () => {
    const id = 'a'.repeat(16);
    const secret = 'b'.repeat(64);
    expect(parsePat(`mb_pat_${id}_${secret}`)).toEqual({ id, secret });
    expect(parsePat(`mb_pat_${id}_${secret}x`)).toBeNull();
    expect(parsePat(`mb_pat_${id.slice(1)}_${secret}`)).toBeNull();
    expect(parsePat(`Bearer mb_pat_${id}_${secret}`)).toBeNull();
    expect(hashSecret(secret)).toHaveLength(32);
  });
});

describe.each(REPO_KINDS)('personal access tokens [%s]', (kind) => {
  async function setup() {
    const h = await harness(kind);
    const ana = await h.user('Ana');
    const ben = await h.user('Ben');
    const org = await h.team(ana, [[ben, 'editor']]);
    const mint = async (scopes: string[], extra: Record<string, unknown> = {}) => {
      const r = await h.call('POST', '/v1/tokens', { as: ana, org, body: { name: 'agent', scopes, ...extra } });
      expect(r.status).toBe(201);
      return r.json as { token: string; pat: { id: string } };
    };
    return { h, ana, ben, org, mint };
  }

  it('authenticates agent reads, binds to one org and records last use', async () => {
    const { h, ana, org, mint } = await setup();
    const m = uid('m');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Board' } }]);
    const { token, pat } = await mint(['meetings:read']);
    expect(token).toMatch(/^mb_pat_[0-9a-f]{16}_[0-9a-f]{64}$/);
    const list = await h.call('GET', '/v1/meetings', { as: token });
    expect(list.status).toBe(200);
    expect(list.json.meetings.map((x: any) => x.id)).toEqual([m]);
    expect((await h.call('GET', `/v1/meetings/${m}`, { as: token })).status).toBe(200);
    expect((await h.call('GET', '/v1/meetings', { as: token, org: 'some-other-org' })).status).toBe(403);
    const tokens = await h.call('GET', '/v1/tokens', { as: ana, org });
    expect(tokens.json.tokens[0]).toMatchObject({ id: pat.id, lastUsedAt: '2026-12-16T10:00:00.000Z' });
    expect(JSON.stringify(tokens.json)).not.toContain('secret');
    await h.close();
  });

  it('enforces scopes on every agent route', async () => {
    const { h, ana, org, mint } = await setup();
    const m = uid('m');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Board' } }]);
    const { token } = await mint(['meetings:read']);
    expect((await h.call('GET', '/v1/tasks', { as: token })).status).toBe(403);
    expect((await h.call('GET', '/v1/time-entries', { as: token })).json.error).toBe('insufficient_scope');
    expect((await h.call('PUT', `/v1/meetings/${m}/summary`, { as: token, body: { markdown: 'x', baseVersion: null } })).status).toBe(403);
    // Meeting detail omits tasks without tasks:read.
    expect((await h.call('GET', `/v1/meetings/${m}`, { as: token })).json.tasks).toBeUndefined();

    const writer = (await mint(['meetings:write', 'tasks:read', 'tasks:write', 'time:read'])).token;
    const put = await h.call('PUT', `/v1/meetings/${m}/summary`, { as: writer, body: { markdown: 'Agent summary', baseVersion: null } });
    expect(put.status).toBe(200);
    expect(put.json.record).toMatchObject({ kind: 'summary', version: 1 });
    const stale = await h.call('PUT', `/v1/meetings/${m}/summary`, { as: writer, body: { markdown: 'Late', baseVersion: null } });
    expect(stale.status).toBe(409);
    expect(stale.json.conflictNoteId).toBeTruthy();
    expect((await h.call('GET', '/v1/time-entries', { as: writer })).status).toBe(200);
    await h.close();
  });

  it('tokens cannot manage tokens, orgs or device sync', async () => {
    const { h, mint } = await setup();
    const { token } = await mint(['meetings:read', 'meetings:write', 'tasks:read', 'tasks:write', 'time:read']);
    expect((await h.call('POST', '/v1/tokens', { as: token, body: { name: 'x', scopes: ['meetings:read'] } })).status).toBe(403);
    expect((await h.call('GET', '/v1/orgs', { as: token })).status).toBe(403);
    expect((await h.call('GET', '/v1/sync/pull', { as: token })).status).toBe(403);
    expect((await h.call('POST', '/v1/leases/acquire', { as: token, body: {} })).status).toBe(403);
    await h.close();
  });

  it('agent can tick a task with tasks:write and OCC', async () => {
    const { h, ana, org, mint } = await setup();
    const t = uid('t');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: t, baseVersion: null, data: { text: 'Ship it' } }]);
    const { token } = await mint(['tasks:read', 'tasks:write']);
    const ok = await h.call('PATCH', `/v1/tasks/${t}`, { as: token, body: { baseVersion: 1, done: true } });
    expect(ok.status).toBe(200);
    expect(ok.json.record).toMatchObject({ done: true, version: 2 });
    expect((await h.call('PATCH', `/v1/tasks/${t}`, { as: token, body: { baseVersion: 1, done: false } })).status).toBe(409);
    expect((await h.call('PATCH', `/v1/tasks/${uid('t')}`, { as: token, body: { baseVersion: 1, done: true } })).status).toBe(404);
    await h.close();
  });

  it('rejects wrong secrets, expired and revoked tokens immediately', async () => {
    const { h, ana, ben, org, mint } = await setup();
    const { token, pat } = await mint(['meetings:read'], { expiresInDays: 1 });
    const tampered = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
    expect((await h.call('GET', '/v1/meetings', { as: tampered })).status).toBe(401);
    expect((await verifyPat(h.repo, token, h.now()))?.id).toBe(pat.id);

    // Expiry.
    h.advance(86_400_000 + 1);
    expect((await h.call('GET', '/v1/meetings', { as: token })).status).toBe(401);

    // Revocation: only the owner can revoke; afterwards every request fails.
    const live = await mint(['meetings:read'], { expiresInDays: null });
    expect((await h.call('GET', '/v1/meetings', { as: live.token })).status).toBe(200);
    expect((await h.call('DELETE', `/v1/tokens/${live.pat.id}`, { as: ben, org })).status).toBe(404);
    const del = await h.call('DELETE', `/v1/tokens/${live.pat.id}`, { as: ana, org });
    expect(del.status).toBe(200);
    expect((await h.call('GET', '/v1/meetings', { as: live.token })).status).toBe(401);
    expect((await h.call('DELETE', `/v1/tokens/${live.pat.id}`, { as: ana, org })).status).toBe(404);
    await h.close();
  });

  it('revocation closes open SSE streams for that token, and only those', async () => {
    const { h, ana, org, mint } = await setup();
    const a = await mint(['meetings:read', 'tasks:read']);
    const b = await mint(['meetings:read', 'tasks:read']);
    const sa = await h.sse(a.token);
    const sb = await h.sse(b.token);
    const sessionStream = await h.sse(ana, org);
    if (sa.status !== 200 || sb.status !== 200 || sessionStream.status !== 200) throw new Error('stream did not open');
    await sa.next((f) => f.event === 'ready');
    await sb.next((f) => f.event === 'ready');
    await sessionStream.next((f) => f.event === 'ready');
    expect(h.bus.size).toBe(3);

    const del = await h.call('DELETE', `/v1/tokens/${a.pat.id}`, { as: ana, org });
    expect(del.json.closedStreams).toBe(1);
    expect(await sa.endsWithin(1000)).toBe(true);
    expect(h.bus.size).toBe(2);

    // The other token's stream still delivers.
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'task', id: uid('t'), baseVersion: null, data: { text: 'still live' } }]);
    expect(JSON.parse((await sb.next((f) => f.event === 'task.updated')).data!).text).toBe('still live');
    await sb.close();
    await sessionStream.close();
    await h.close();
  });
});
