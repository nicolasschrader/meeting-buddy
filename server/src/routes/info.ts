import { Hono } from 'hono';
import { authProviders } from '../config.js';
import type { AppEnv, Deps } from '../deps.js';

/** Public capability handshake: clients read this before offering team features. */
export function infoRoutes(deps: Deps) {
  return new Hono<AppEnv>().get('/v1/server/info', (c) =>
    c.json({
      app: 'Meeting Buddy Server',
      version: deps.version,
      mode: deps.config.mode,
      features: {
        teamFolders: true,
        googleCalendar: true,
        recordingLeases: true,
        audioStorage: Boolean(deps.config.s3),
        agentApi: true,
        coworker: Boolean(deps.config.coworkerUrl),
      },
      auth: { pkce: true, providers: authProviders(deps.config) },
    }),
  );
}
