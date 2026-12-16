import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, requireOrg, sessionOnly } from '../auth.js';
import type { AppEnv, Deps } from '../deps.js';
import { readJson } from '../http.js';
import { iso } from '../services/sync.js';
import type { Ctx, Lease } from '../types.js';

const Key = z.object({ icalUid: z.string().min(1).max(1000), recurrenceStartUtc: iso });
const Acquire = Key.extend({ meetingId: z.string().min(1).max(200).nullable().optional(), holderName: z.string().max(200).optional() });

/**
 * One recorder per calendar occurrence. Leases live 30 s (deps.leaseTtlMs); the recording device
 * heartbeats well inside that. A crashed device's lease simply expires and anyone may take over.
 */
export function leaseRoutes(deps: Deps) {
  const { repo, bus } = deps;
  const app = new Hono<AppEnv>();
  app.use('/v1/leases/*', authenticate(deps), sessionOnly, requireOrg(deps));

  async function broadcast(ctx: Ctx, lease: Lease, state: 'held' | 'released') {
    const members = await repo.listOrgMembers(ctx);
    bus.publish({ type: 'lease.updated', orgId: ctx.orgId, audience: members.map((m) => m.userId), data: { state, lease } });
  }

  app.post('/v1/leases/acquire', async (c) => {
    const ctx = c.get('ctx');
    const input = await readJson(c, Acquire);
    const holderName = input.holderName ?? (await repo.getUser(ctx.userId))?.name ?? 'Someone';
    const r = await repo.acquireLease(ctx, { icalUid: input.icalUid, recurrenceStartUtc: input.recurrenceStartUtc }, { meetingId: input.meetingId ?? null, holderName, ttlMs: deps.leaseTtlMs });
    if (r.ok) await broadcast(ctx, r.lease, 'held');
    return c.json(r, r.ok ? 200 : 409);
  });

  app.post('/v1/leases/heartbeat', async (c) => {
    const ctx = c.get('ctx');
    const key = await readJson(c, Key);
    const r = await repo.heartbeatLease(ctx, key, deps.leaseTtlMs);
    if (!r) return c.json({ ok: false, reason: 'no_lease' }, 404);
    return c.json(r, r.ok ? 200 : 409);
  });

  app.post('/v1/leases/release', async (c) => {
    const ctx = c.get('ctx');
    const key = await readJson(c, Key);
    const released = await repo.releaseLease(ctx, key);
    if (released) await broadcast(ctx, released, 'released');
    return c.json({ ok: true, released: Boolean(released) });
  });

  app.get('/v1/leases/active', async (c) => c.json({ leases: await repo.listActiveLeases(c.get('ctx')) }));

  return app;
}
