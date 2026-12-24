import { Hono } from 'hono';
import { CHAT_LIMITS, CHAT_TIMING } from '../chat/service.js';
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
        liveChat: Boolean(deps.chat?.enabled),
      },
      liveChat: deps.chat?.enabled ? { apiVersion: 1, timing: CHAT_TIMING, limits: CHAT_LIMITS } : null,
      auth: { pkce: true, providers: authProviders(deps.config) },
    }),
  );
}
