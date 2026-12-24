import { Hono } from 'hono';
import { ChatKeyError } from './chat/crypto.js';
import type { AppEnv, Deps } from './deps.js';
import { ApiError } from './errors.js';
import { agentRoutes } from './routes/agent.js';
import { audioRoutes } from './routes/audio.js';
import { chatRoutes } from './routes/chat.js';
import { infoRoutes } from './routes/info.js';
import { leaseRoutes } from './routes/leases.js';
import { orgRoutes } from './routes/orgs.js';
import { pageRoutes } from './routes/pages.js';
import { pkceRoutes } from './routes/pkce.js';
import { syncRoutes } from './routes/sync.js';
import { tokenRoutes } from './routes/tokens.js';
import { updateRoutes } from './routes/updates.js';
import { SyncService } from './services/sync.js';

export function createApp(deps: Deps) {
  const sync = new SyncService(deps);
  const app = new Hono<AppEnv>();

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      if (typeof err.extra.retryAfterMs === 'number') c.header('retry-after', String(Math.ceil(err.extra.retryAfterMs / 1000)));
      return c.json({ error: err.code, message: err.message, ...err.extra }, err.status);
    }
    if (err instanceof ChatKeyError) return c.json({ error: 'chat_key_unavailable', message: err.message }, 503);
    // Chat errors can quote message text, names or codes: log the kind of error only.
    if (c.req.path.startsWith('/v1/chat')) {
      console.error('[chat] internal_error', err.name, (err as { code?: string }).code ?? '');
      return c.json({ error: 'internal_error' }, 500);
    }
    console.error('[unhandled]', err);
    return c.json({ error: 'internal_error' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.get('/healthz', (c) => c.json({ ok: true }));
  // Before the better-auth wildcard, which would otherwise answer /api/auth/desktop/* itself.
  app.route('/', pkceRoutes(deps));
  if (deps.authHandler) {
    const handler = deps.authHandler;
    app.on(['GET', 'POST'], '/api/auth/*', (c) => handler(c.req.raw));
  }

  app.route('/', pageRoutes(deps));
  app.route('/', infoRoutes(deps));
  app.route('/', updateRoutes(deps));
  app.route('/', syncRoutes(deps, sync));
  app.route('/', orgRoutes(deps, sync));
  app.route('/', leaseRoutes(deps));
  app.route('/', audioRoutes(deps));
  app.route('/', chatRoutes(deps));
  app.route('/', tokenRoutes(deps));
  app.route('/', agentRoutes(deps, sync));
  return app;
}
