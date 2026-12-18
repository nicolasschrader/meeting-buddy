import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { captureDesktop, openOnDesktop } from './desktop.js';
import { createLlm } from './llm.js';
import { FakeMeetDriver, PlaywrightMeetDriver } from './meetDriver.js';
import { SessionManager } from './sessions.js';

const config = loadConfig();
const fakeDriver = process.env.COWORKER_FAKE_DRIVER === '1';

const sessions = new SessionManager({
  driverFactory: () =>
    fakeDriver
      ? new FakeMeetDriver({ afterJoin: 'active' })
      : new PlaywrightMeetDriver({ profileDir: config.profileDir, executablePath: config.chromiumPath, captureSource: config.captureSource }),
  llm: createLlm(config.llm),
  fetch,
  artifactDir: config.artifactDir,
  pythonBin: config.pythonBin,
  maxSessions: config.maxSessions,
  previewUrl: config.previewUrl,
  searchUrl: process.env.COWORKER_SEARCH_URL || undefined,
  openOnDesktop,
  captureDesktop,
});

const app = createApp({ workerSecret: config.workerSecret, sessions });
const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
  console.log(`[worker] listening on :${info.port} (llm: ${config.llm ? 'on' : 'heuristic'}, driver: ${fakeDriver ? 'fake' : 'playwright'})`);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[worker] ${signal}: leaving all calls`);
  await sessions.stopAll().catch((err) => console.error('[worker] stopAll failed', err));
  server.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
