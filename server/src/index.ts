import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import pg from 'pg';
import { createApp } from './app.js';
import { createBetterAuth } from './auth.js';
import { LiveChatService } from './chat/service.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { PgRepo, nodePgDb } from './db/pgRepo.js';
import { EventBus } from './events.js';

const config = loadConfig();
if (!config.databaseUrl) throw new Error('DATABASE_URL is required');
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });
if (config.migrateOnStart) await migrate(pool);

const auth = createBetterAuth(config, pool);
const db = nodePgDb(pool);
const bus = new EventBus();
const now = () => new Date();
const leaseTtlMs = 30_000;
const chat = new LiveChatService({ db, bus, keys: config.liveChat.keys, publicUrl: config.publicUrl, now, leaseTtlMs });
if (config.liveChat.requested && !chat.enabled) console.error('[chat] MB_LIVE_CHAT is on but MB_CHAT_KEYS is missing or invalid: live chat stays off');
const app = createApp({
  repo: new PgRepo(db),
  bus,
  chat,
  config,
  version,
  resolveSession: auth.resolveSession,
  mintSession: auth.mintSession,
  authHandler: auth.handler,
  now,
  leaseTtlMs,
  heartbeatMs: 25_000,
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.info(`Meeting Buddy Server ${version} (${config.mode}) listening on :${info.port}`);
});

// Presence, host handover and purge run on the clock, also when no client is asking. Runs with chat off too, to purge leftovers.
let sweeping = false;
const sweep = async () => {
  if (sweeping) return;
  sweeping = true;
  await chat.sweep().catch((e: { name?: string; code?: string }) => console.error('[chat] sweep failed', e.name ?? '', e.code ?? ''));
  sweeping = false;
};
void sweep();
setInterval(() => void sweep(), 5_000).unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.close();
    void pool.end().finally(() => process.exit(0));
  });
}
