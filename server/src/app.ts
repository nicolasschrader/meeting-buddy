import { Hono } from 'hono';
import type { AppEnv, Deps } from './deps.js';
import { ApiError } from './errors.js';
import { agentRoutes } from './routes/agent.js';
import { audioRoutes } from './routes/audio.js';
import { coworkerRoutes } from './routes/coworker.js';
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
    if (err instanceof ApiError) return c.json({ error: err.code, message: err.message }, err.status);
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
  app.route('/', tokenRoutes(deps));
  app.route('/', agentRoutes(deps, sync));
  app.route('/', coworkerRoutes(deps));
  return app;
}
