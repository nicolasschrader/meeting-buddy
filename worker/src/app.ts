import { timingSafeEqual, createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import type { z } from 'zod';
import { SessionError, type SessionManager } from './sessions.js';
import { commandSchema, createSessionSchema, screenShareSchema, transcriptSchema } from './types.js';

export interface AppDeps {
  workerSecret: string;
  sessions: SessionManager;
}

function sameSecret(a: string, b: string): boolean {
  // Hash first so the comparison is constant-time regardless of length.
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new SessionError(400, 'invalid_json', 'Body must be JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new SessionError(400, 'invalid_request', parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  return parsed.data;
}

export function createApp({ workerSecret, sessions }: AppDeps) {
  if (!workerSecret) throw new Error('workerSecret is required');
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof SessionError) return c.json({ error: err.code, message: err.message }, err.status);
    console.error('[unhandled]', err);
    return c.json({ error: 'internal_error' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.get('/healthz', (c) => c.json({ ok: true, activeSessions: sessions.activeCount }));

  app.use('*', async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !sameSecret(token, workerSecret)) return c.json({ error: 'unauthorized' }, 401);
    await next();
  });

  app.post('/sessions', async (c) => {
    const input = await body(c, createSessionSchema);
    const session = sessions.create(input);
    return c.json(session.view(), 202);
  });

  app.get('/sessions/:id', (c) => c.json(sessions.get(c.req.param('id')).view()));

  app.get('/sessions/:id/screenshot', async (c) => {
    const source = c.req.query('source') === 'desktop' ? 'desktop' : 'page';
    const png = await sessions.screenshot(c.req.param('id'), source);
    return c.body(new Uint8Array(png), 200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
  });

  app.post('/sessions/:id/transcript', async (c) => {
    const id = c.req.param('id');
    const { chunks } = await body(c, transcriptSchema);
    const tasks = await sessions.transcript(id, chunks);
    return c.json({ accepted: chunks.length, tasks: tasks.map(({ id: taskId, kind, topic }) => ({ taskId, kind, topic })) }, 202);
  });

  app.post('/sessions/:id/command', async (c) => {
    const id = c.req.param('id');
    const { text } = await body(c, commandSchema);
    const task = sessions.command(id, text);
    return c.json({ taskId: task.id, kind: task.kind, topic: task.topic }, 202);
  });

  app.post('/sessions/:id/screen-share', async (c) => {
    const id = c.req.param('id');
    const { enabled } = await body(c, screenShareSchema);
    const screenSharing = await sessions.screenShare(id, enabled);
    return c.json({ screenSharing });
  });

  app.post('/sessions/:id/stop', async (c) => {
    const session = await sessions.stop(c.req.param('id'));
    return c.json(session.view());
  });

  return app;
}
