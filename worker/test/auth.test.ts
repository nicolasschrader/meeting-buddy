import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { SECRET, setup, type Harness } from './helpers.js';

let h: Harness;
afterEach(async () => h?.close());

describe('auth (WORKER_SECRET)', () => {
  it('serves /healthz without a token', async () => {
    h = await setup();
    const res = await h.req('GET', '/healthz', undefined, null);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, activeSessions: 0 });
  });

  it('rejects requests without, with a wrong or with a non-Bearer token', async () => {
    h = await setup();
    expect((await h.req('GET', '/sessions/s1', undefined, null)).status).toBe(401);
    expect((await h.req('GET', '/sessions/s1', undefined, 'wrong-secret')).status).toBe(401);
    expect((await h.req('GET', '/sessions/s1', undefined, `${SECRET}x`)).status).toBe(401);
    const basic = await h.app.request('/sessions/s1', { headers: { authorization: `Basic ${SECRET}` } });
    expect(basic.status).toBe(401);
    expect((await h.req('POST', '/sessions', {}, null)).status).toBe(401);
    expect(h.drivers).toHaveLength(0);
  });

  it('accepts the correct bearer token', async () => {
    h = await setup();
    const res = await h.req('GET', '/sessions/missing');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'session_not_found' });
  });

  it('refuses to start without a WORKER_SECRET', () => {
    expect(() => loadConfig({})).toThrow(/WORKER_SECRET/);
    expect(() => loadConfig({ WORKER_SECRET: 'short' })).toThrow(/WORKER_SECRET/);
    const cfg = loadConfig({ WORKER_SECRET: SECRET });
    expect(cfg.port).toBe(8790);
    expect(cfg.profileDir).toBe('/data/browser-profile');
    expect(cfg.llm).toBeNull();
  });
});
