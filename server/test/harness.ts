import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../src/app.js';
import { LiveChatService } from '../src/chat/service.js';
import { loadConfig } from '../src/config.js';
import { SCHEMA_SQL } from '../src/db/migrate.js';
import { MemRepo } from '../src/db/memRepo.js';
import { PgRepo, type SqlDb } from '../src/db/pgRepo.js';
import type { Repo } from '../src/db/repo.js';
import type { Deps } from '../src/deps.js';
import { EventBus } from '../src/events.js';

export type RepoKind = 'memory' | 'postgres';
export const REPO_KINDS: RepoKind[] = ['memory', 'postgres'];

/** Real Postgres (WASM) with the production schema applied. */
export async function pglite(): Promise<{ db: SqlDb; raw: PGlite }> {
  const raw = new PGlite();
  await raw.exec(SCHEMA_SQL);
  const db: SqlDb = {
    transaction: (fn) => raw.transaction((tx) => fn(tx as never)),
    close: () => raw.close(),
  };
  return { db, raw };
}

export const S3_ENV = {
  S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
  S3_REGION: 'auto',
  S3_BUCKET: 'mb-audio',
  S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_FORCE_PATH_STYLE: 'true',
};

export interface TestUser {
  id: string;
  email: string;
  name: string;
}

/** One request to a server: the one in this process, or one reached over the network (liveServer.ts). */
export type Call = (method: string, path: string, init?: { as?: TestUser | string; org?: string; body?: unknown }) => Promise<{ status: number; json: any }>;

/** Teams and pushes over the real routes. */
export function teamApi(call: Call) {
  /** Creates an org owned by `owner` and adds members with org roles. */
  async function team(owner: TestUser, members: Array<[TestUser, 'admin' | 'editor' | 'viewer']> = []) {
    const slug = `t-${randomUUID().slice(0, 8)}`;
    const r = await call('POST', '/v1/orgs', { as: owner, body: { name: 'Team', slug } });
    if (r.status !== 201) throw new Error(`org create failed: ${JSON.stringify(r.json)}`);
    const orgId: string = r.json.org.id;
    for (const [u, role] of members) {
      const m = await call('POST', '/v1/orgs/members', { as: owner, org: orgId, body: { email: u.email, role } });
      if (m.status !== 201) throw new Error(`member add failed: ${JSON.stringify(m.json)}`);
    }
    return orgId;
  }

  async function push(as: TestUser, org: string, mutations: unknown[]) {
    const r = await call('POST', '/v1/sync/push', { as, org, body: { mutations } });
    if (r.status !== 200) throw new Error(`push failed ${r.status}: ${JSON.stringify(r.json)}`);
    return r.json.results as any[];
  }

  return { team, push };
}

export async function harness(kind: RepoKind, opts: { env?: Record<string, string>; heartbeatMs?: number; /** Reuse a database: a restarted server. */ db?: SqlDb; startAt?: Date } = {}) {
  let current = opts.startAt ?? new Date('2026-12-16T10:00:00.000Z');
  const now = () => new Date(current);
  const db = kind === 'memory' ? null : (opts.db ?? (await pglite()).db);
  const repo: Repo = db ? new PgRepo(db, now) : new MemRepo(now);
  const bus = new EventBus();
  const config = loadConfig({ MB_MODE: 'self-hosted', ...opts.env });
  const chat = db ? new LiveChatService({ db, bus, keys: config.liveChat.keys, publicUrl: config.publicUrl, now, leaseTtlMs: 30_000 }) : undefined;
  const deps: Deps = {
    repo,
    bus,
    config,
    chat,
    version: '0.1.0-test',
    // Test sessions: "Authorization: Bearer session:<userId>".
    resolveSession: async (headers) => {
      const m = /^Bearer session:(.+)$/.exec(headers.get('authorization') ?? '');
      const user = m ? await repo.getUser(m[1]!) : null;
      return user ? { userId: user.id, email: user.email, name: user.name } : null;
    },
    mintSession: async (userId) => `session:${userId}`,
    now,
    leaseTtlMs: 30_000,
    heartbeatMs: opts.heartbeatMs ?? 25_000,
  };
  const app = createApp(deps);

  async function user(name: string): Promise<TestUser> {
    const u = { id: `u_${name.toLowerCase()}_${randomUUID().slice(0, 8)}`, email: `${name.toLowerCase()}@example.com`, name };
    await repo.upsertUser(u);
    return u;
  }

  async function call(method: string, path: string, init: { as?: TestUser | string; org?: string; body?: unknown } = {}) {
    const headers: Record<string, string> = {};
    if (typeof init.as === 'string') headers.authorization = `Bearer ${init.as}`;
    else if (init.as) headers.authorization = `Bearer session:${init.as.id}`;
    if (init.org) headers['x-mb-org'] = init.org;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }

  /** Opens /v1/events and returns a reader over parsed SSE frames. */
  async function sse(as: TestUser | string, org?: string, query = '') {
    const headers: Record<string, string> = { authorization: typeof as === 'string' ? `Bearer ${as}` : `Bearer session:${as.id}` };
    if (org) headers['x-mb-org'] = org;
    const res = await app.request(`/v1/events${query}`, { headers });
    if (res.status !== 200 || !res.body) throw new Error(`/v1/events returned ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let ended = false;
    const frames: Array<{ event: string | null; data: string | null; comment: string | null }> = [];
    const pump = async () => {
      const { value, done } = await reader.read();
      if (done) {
        ended = true;
        return;
      }
      buf += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const f = { event: null as string | null, data: null as string | null, comment: null as string | null };
        for (const line of block.split('\n')) {
          if (line.startsWith(':')) f.comment = line.slice(1).trim();
          else if (line.startsWith('event:')) f.event = line.slice(6).trim();
          else if (line.startsWith('data:')) f.data = (f.data ? f.data + '\n' : '') + line.slice(5).trim();
        }
        frames.push(f);
      }
    };
    const withTimeout = <T>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('sse timeout')), ms))]);
    return {
      status: res.status,
      frames,
      /** Waits for the next frame matching `pred` (frames already received count). */
      async next(pred: (f: (typeof frames)[number]) => boolean, ms = 2000) {
        const deadline = Date.now() + ms;
        for (;;) {
          const hit = frames.find(pred);
          if (hit) {
            frames.splice(frames.indexOf(hit), 1);
            return hit;
          }
          if (ended) throw new Error('sse ended');
          const left = deadline - Date.now();
          if (left <= 0) throw new Error('sse timeout');
          await withTimeout(pump(), left);
        }
      },
      /** Resolves true if the server ends the stream within `ms`. */
      async endsWithin(ms: number) {
        const deadline = Date.now() + ms;
        try {
          while (!ended) await withTimeout(pump(), Math.max(1, deadline - Date.now()));
          return true;
        } catch {
          return false;
        }
      },
      close: () => reader.cancel().catch(() => undefined),
    };
  }

  return {
    app,
    db: db!,
    chat: chat!,
    repo,
    bus,
    deps,
    user,
    call,
    ...teamApi(call),
    sse,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
    now,
    close: () => repo.close(),
  };
}

export type Harness = Awaited<ReturnType<typeof harness>>;
export const uid = (p: string) => `${p}_${randomUUID()}`;
