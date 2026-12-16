import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid, type Harness, type TestUser } from './harness.js';

describe.each(REPO_KINDS)('recording leases [%s]', (kind) => {
  let h: Harness;
  let ana: TestUser;
  let ben: TestUser;
  let org: string;
  const key = { icalUid: 'standup@cal', recurrenceStartUtc: '2026-12-16T09:00:00Z' };

  beforeEach(async () => {
    h = await harness(kind);
    ana = await h.user('Ana');
    ben = await h.user('Ben');
    org = await h.team(ana, [[ben, 'editor']]);
  });
  afterEach(() => h.close());

  it('acquire → conflict → heartbeat → expiry takeover → release (30 s TTL)', async () => {
    const m = uid('m');
    const a = await h.call('POST', '/v1/leases/acquire', { as: ana, org, body: { ...key, meetingId: m } });
    expect(a.status).toBe(200);
    expect(a.json).toMatchObject({ ok: true, lease: { holderUserId: ana.id, holderName: 'Ana', meetingId: m, expiresAt: '2026-12-16T10:00:30.000Z' } });
    expect(a.json.lease.recurrenceStartUtc).toBe('2026-12-16T09:00:00.000Z');

    // Same occurrence, different offset notation → same lease.
    const b = await h.call('POST', '/v1/leases/acquire', { as: ben, org, body: { icalUid: key.icalUid, recurrenceStartUtc: '2026-12-16T10:00:00+01:00' } });
    expect(b.status).toBe(409);
    expect(b.json).toEqual({ ok: false, activeHolder: { userId: ana.id, name: 'Ana', meetingId: m, expiresAt: '2026-12-16T10:00:30.000Z' } });

    // Ana heartbeats at +20 s: lease runs to +50 s.
    h.advance(20_000);
    const hb = await h.call('POST', '/v1/leases/heartbeat', { as: ana, org, body: key });
    expect(hb.json).toMatchObject({ ok: true, lease: { expiresAt: '2026-12-16T10:00:50.000Z' } });
    expect((await h.call('POST', '/v1/leases/heartbeat', { as: ben, org, body: key })).status).toBe(409);

    // Re-acquire by the holder is allowed (device reconnect).
    expect((await h.call('POST', '/v1/leases/acquire', { as: ana, org, body: key })).status).toBe(200);

    let active = await h.call('GET', '/v1/leases/active', { as: ben, org });
    expect(active.json.leases).toHaveLength(1);

    // Ana's device dies; 31 s later the lease is free.
    h.advance(31_000);
    active = await h.call('GET', '/v1/leases/active', { as: ben, org });
    expect(active.json.leases).toEqual([]);
    expect((await h.call('POST', '/v1/leases/heartbeat', { as: ben, org, body: key })).status).toBe(404);
    const take = await h.call('POST', '/v1/leases/acquire', { as: ben, org, body: key });
    expect(take.status).toBe(200);
    expect(take.json.lease.holderUserId).toBe(ben.id);

    // Ana can no longer release or extend Ben's lease.
    expect((await h.call('POST', '/v1/leases/release', { as: ana, org, body: key })).json.released).toBe(false);
    expect((await h.call('POST', '/v1/leases/heartbeat', { as: ana, org, body: key })).status).toBe(409);
    const rel = await h.call('POST', '/v1/leases/release', { as: ben, org, body: key });
    expect(rel.json).toEqual({ ok: true, released: true });
    expect((await h.call('POST', '/v1/leases/acquire', { as: ana, org, body: key })).status).toBe(200);
  });

  it('broadcasts lease.updated to the org over SSE', async () => {
    const s = await h.sse(ben, org);
    if (s.status !== 200) throw new Error('no stream');
    await s.next((f) => f.event === 'ready');
    await h.call('POST', '/v1/leases/acquire', { as: ana, org, body: key });
    const held = JSON.parse((await s.next((f) => f.event === 'lease.updated')).data!);
    expect(held).toMatchObject({ state: 'held', lease: { holderUserId: ana.id, icalUid: key.icalUid } });
    await h.call('POST', '/v1/leases/release', { as: ana, org, body: key });
    expect(JSON.parse((await s.next((f) => f.event === 'lease.updated')).data!).state).toBe('released');
    await s.close();
  });

  it('leases are per org', async () => {
    const other = await h.user('Other');
    const otherOrg = await h.team(other);
    await h.call('POST', '/v1/leases/acquire', { as: ana, org, body: key });
    expect((await h.call('POST', '/v1/leases/acquire', { as: other, org: otherOrg, body: key })).status).toBe(200);
    expect((await h.call('GET', '/v1/leases/active', { as: other, org: otherOrg })).json.leases).toHaveLength(1);
  });
});
