import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { createLlm, type LlmConfig } from '../src/llm.js';
import { FakeMeetDriver, type FakeScript } from '../src/meetDriver.js';
import { SessionManager, type SessionManagerDeps } from '../src/sessions.js';

export const SECRET = 'test-worker-secret-123456';
export const CALLBACK_TOKEN = 'cb-token-abc';
export const MEET_URL = 'https://meet.google.com/abc-defg-hij';

export const hasOpenpyxl = (() => {
  try {
    execFileSync('python3', ['-c', 'import openpyxl'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

export interface Received {
  path: string;
  auth: string | undefined;
  body: any;
}

/** A real HTTP server standing in for Meeting Buddy's server/ callback endpoints. */
export async function startCallbackServer(opts: { failArtifacts?: boolean } = {}) {
  const received: Received[] = [];
  const app = new Hono();
  app.post('/coworker/:sid/*', async (c) => {
    const path = `/${new URL(c.req.url).pathname.split('/').pop()}`;
    received.push({ path, auth: c.req.header('authorization'), body: await c.req.json() });
    if (opts.failArtifacts && path === '/artifacts') return c.json({ error: 'nope' }, 400);
    return c.json({ ok: true });
  });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  if (!server.listening) await new Promise<void>((r) => server.once('listening', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/coworker/s1/`,
    received,
    events: () => received.filter((r) => r.path === '/events'),
    artifacts: () => received.filter((r) => r.path === '/artifacts'),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const WIKI_SEARCH = {
  query: { search: [{ title: 'Vector database', snippet: 'A <b>vector database</b> stores embeddings' }] },
};
const WIKI_SUMMARY = {
  extract: 'A vector database stores high-dimensional vectors. It supports similarity search. It is used for retrieval.',
  content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Vector_database' } },
};

export type Routes = Record<string, (url: string, init?: RequestInit) => Response | Promise<Response>>;

/** Real fetch for the local callback server; canned answers for the outside world (tests stay offline). */
export function makeFetch(routes: Routes = {}) {
  const calls: string[] = [];
  const impl = async (input: string, init?: RequestInit): Promise<Response> => {
    calls.push(input);
    for (const [prefix, handler] of Object.entries(routes)) if (input.startsWith(prefix)) return handler(input, init);
    if (input.startsWith('https://en.wikipedia.org/w/api.php')) return Response.json(WIKI_SEARCH);
    if (input.startsWith('https://en.wikipedia.org/api/rest_v1/page/summary/')) return Response.json(WIKI_SUMMARY);
    if (input.startsWith('http://127.0.0.1:')) return fetch(input, init);
    throw new Error(`offline test: unexpected fetch ${input}`);
  };
  return { impl, calls };
}

/** Test-only: bodies are asserted field by field, so `any` keeps the assertions readable. */
export type JsonResponse = Omit<Response, 'json'> & { json(): Promise<any> };

export interface Harness {
  app: ReturnType<typeof createApp>;
  manager: SessionManager;
  drivers: FakeMeetDriver[];
  callback: Awaited<ReturnType<typeof startCallbackServer>>;
  fetchCalls: string[];
  opened: string[];
  artifactDir: string;
  req: (method: string, path: string, body?: unknown, token?: string | null) => Promise<JsonResponse>;
  createSession: (extra?: Record<string, unknown>) => Promise<JsonResponse>;
  close: () => Promise<void>;
}

export async function setup(
  opts: { script?: FakeScript; llm?: LlmConfig | null; routes?: Routes; failArtifacts?: boolean; deps?: Partial<SessionManagerDeps> } = {},
): Promise<Harness> {
  const callback = await startCallbackServer({ failArtifacts: opts.failArtifacts });
  const { impl, calls } = makeFetch(opts.routes);
  const drivers: FakeMeetDriver[] = [];
  const opened: string[] = [];
  const artifactDir = mkdtempSync(join(tmpdir(), 'cw-worker-test-'));
  const manager = new SessionManager({
    driverFactory: () => {
      const d = new FakeMeetDriver(opts.script);
      drivers.push(d);
      return d;
    },
    llm: createLlm(opts.llm ?? null, impl),
    fetch: impl,
    artifactDir,
    pythonBin: 'python3',
    maxSessions: 1,
    previewUrl: 'http://localhost:6080/vnc.html?autoconnect=1',
    pollMs: 5,
    openOnDesktop: (f) => {
      opened.push(f);
      return true;
    },
    // Without openpyxl, write a stub so non-xlsx assertions still run.
    makeXlsx: hasOpenpyxl ? undefined : async (_spec, out) => writeFileSync(out, 'PK-stub'),
    ...opts.deps,
  });
  const app = createApp({ workerSecret: SECRET, sessions: manager });
  const req = (method: string, path: string, body?: unknown, token: string | null = SECRET): Promise<JsonResponse> =>
    Promise.resolve(
      app.request(path, {
        method,
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    );
  return {
    app,
    manager,
    drivers,
    callback,
    fetchCalls: calls,
    opened,
    artifactDir,
    req,
    createSession: (extra = {}) =>
      req('POST', '/sessions', {
        sessionId: 's1',
        meetingId: 'm1',
        meetUrl: MEET_URL,
        callbackUrl: callback.url,
        callbackToken: CALLBACK_TOKEN,
        patToken: 'pat-secret-xyz',
        ...extra,
      }),
    close: async () => {
      await manager.stopAll();
      await callback.close();
    },
  };
}

export async function statusOf(h: Harness, id = 's1'): Promise<any> {
  return (await h.req('GET', `/sessions/${id}`)).json();
}
