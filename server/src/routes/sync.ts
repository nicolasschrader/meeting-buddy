import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { authenticate, requireOrg, sessionOnly } from '../auth.js';
import type { AppEnv, Deps, Principal } from '../deps.js';
import { isChatEvent, type EventType, type ServerEvent } from '../events.js';
import { ApiError } from '../errors.js';
import { readJson } from '../http.js';
import { PushSchema, type SyncService } from '../services/sync.js';

const PullQuery = z.object({
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export function syncRoutes(deps: Deps, sync: SyncService) {
  const app = new Hono<AppEnv>();

  app.post('/v1/sync/push', authenticate(deps), sessionOnly, requireOrg(deps), async (c) => {
    const { mutations } = await readJson(c, PushSchema);
    const results = await sync.push(c.get('ctx'), mutations);
    return c.json({ results, serverTime: deps.now().toISOString() });
  });

  app.get('/v1/sync/pull', authenticate(deps), sessionOnly, requireOrg(deps), async (c) => {
    const q = PullQuery.safeParse({ cursor: c.req.query('cursor') || undefined, limit: c.req.query('limit') || undefined });
    if (!q.success) throw new ApiError(400, 'invalid_query');
    const page = await deps.repo.pull(c.get('ctx'), q.data.cursor, q.data.limit);
    return c.json({ epoch: await deps.repo.epoch(), cursor: page.cursor, serverTime: deps.now().toISOString(), changes: page.changes, more: page.more });
  });

  // Live events for apps (session) and agents (PAT). Each event names its audience; the bus only
  // delivers to subscribers in it, and a PAT only receives event types its scopes can read.
  app.get('/v1/events', authenticate(deps), requireOrg(deps), (c) => {
    const principal = c.get('principal');
    const ctx = c.get('ctx');
    // Live chat is opt-in per stream and never reaches a token.
    const chat = c.req.query('chat') === '1' && !principal.tokenId;
    const headers = c.req.raw.headers;
    return streamSSE(c, async (stream) => {
      const queue: ServerEvent[] = [];
      let closed = false;
      let wake: (() => void) | null = null;
      const nudge = () => {
        const w = wake;
        wake = null;
        w?.();
      };
      const unsubscribe = deps.bus.subscribe({
        userId: ctx.userId,
        orgId: ctx.orgId,
        tokenId: principal.tokenId,
        accepts: (type) => (isChatEvent(type) || type === 'ready' ? chat : eventAllowed(principal, type)),
        send: (e) => {
          queue.push(e);
          nudge();
        },
        discard: (match) => {
          for (let i = queue.length - 1; i >= 0; i--) if (match(queue[i]!)) queue.splice(i, 1);
        },
        close: () => {
          closed = true;
          nudge();
        },
      });
      stream.onAbort(() => {
        closed = true;
        nudge();
      });
      const heartbeat = setInterval(() => {
        void stream.write(': heartbeat\n\n').catch(() => undefined);
        // A chat stream must not outlive its session (signed out elsewhere, allowlist change) or the membership (removed on another process).
        if (chat)
          void Promise.all([deps.resolveSession(headers), deps.repo.getOrgRole(ctx.orgId, ctx.userId)]).then(
            ([s, role]) => {
              if (s?.userId === ctx.userId && role) return;
              closed = true;
              nudge();
            },
            () => undefined,
          );
      }, deps.heartbeatMs);
      try {
        await stream.writeSSE({ event: 'ready', data: JSON.stringify({ serverTime: deps.now().toISOString(), orgId: ctx.orgId }) });
        while (!closed) {
          let e: ServerEvent | undefined;
          while (!closed && (e = queue.shift())) await stream.writeSSE({ event: e.type, data: JSON.stringify(e.data) });
          if (closed) break;
          await new Promise<void>((resolve) => (wake = resolve));
        }
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
        await stream.close().catch(() => undefined);
      }
    });
  });

  return app;
}

function eventAllowed(p: Principal, type: EventType): boolean {
  if (!p.scopes) return true;
  if (type === 'task.updated' || type === 'task.proposed') return p.scopes.includes('tasks:read');
  return p.scopes.includes('meetings:read');
}
