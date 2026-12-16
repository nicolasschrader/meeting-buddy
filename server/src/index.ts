import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import pg from 'pg';
import { createApp } from './app.js';
import { createBetterAuth } from './auth.js';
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
const app = createApp({
  repo: new PgRepo(nodePgDb(pool)),
  bus: new EventBus(),
  config,
  version,
  resolveSession: auth.resolveSession,
  mintSession: auth.mintSession,
  authHandler: auth.handler,
  now: () => new Date(),
  leaseTtlMs: 30_000,
  heartbeatMs: 25_000,
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.info(`Meeting Buddy Server ${version} (${config.mode}) listening on :${info.port}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.close();
    void pool.end().finally(() => process.exit(0));
  });
}
