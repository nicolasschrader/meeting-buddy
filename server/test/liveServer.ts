import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { harness, REPO_KINDS, teamApi, type Call, type Harness, type RepoKind, type TestUser } from './harness.js';

/** 'postgres 16' is the real server in the throwaway environment: `pnpm testenv up`, then MB_TESTENV_RUNNING=1. */
export type ServerKind = RepoKind | 'postgres 16';
export const SERVER_KINDS: ServerKind[] = [...REPO_KINDS, 'postgres 16'];
export const canRun = (kind: ServerKind) => kind !== 'postgres 16' || process.env.MB_TESTENV_RUNNING === '1';

type Server = Pick<Harness, 'user' | 'team' | 'push' | 'close'> & { call: Call; db?: Harness['db']; /** Only where the clock stands still otherwise. */ advance?: Harness['advance'] };

/** The same few calls for every kind, so that one test runs against both stores and against Postgres 16. */
export async function startServer(kind: ServerKind): Promise<Server> {
  return kind === 'postgres 16' ? liveServer() : harness(kind);
}

function liveServer(): Server {
  // Only `status` proves that the port belongs to the throwaway containers of this folder.
  const serverDir = fileURLToPath(new URL('..', import.meta.url));
  const status = spawnSync(process.execPath, ['--import', 'tsx', 'testenv/testenv.ts', 'status'], { cwd: serverDir, encoding: 'utf8' });
  if (status.status !== 0) throw new Error(`Run \`pnpm testenv up\` first. ${status.stderr}`);

  const url = 'http://127.0.0.1:18787';
  const sessions = new Map<string, string>();
  const call: Call = async (method, path, init = {}) => {
    const headers: Record<string, string> = { origin: url };
    if (init.as) headers.authorization = `Bearer ${typeof init.as === 'string' ? init.as : sessions.get(init.as.id)}`;
    if (init.org) headers['x-mb-org'] = init.org;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(url + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  /** The server allows three sign-ups in ten seconds: make the accounts once, and a new team per test. */
  const user = async (name: string): Promise<TestUser> => {
    const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`;
    const res = await fetch(`${url}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url },
      body: JSON.stringify({ name, email, password: randomUUID() }),
    });
    const session = res.headers.get('set-auth-token');
    if (!res.ok || !session) throw new Error(`sign-up failed: ${res.status}`);
    const { user: created } = (await res.json()) as { user: { id: string } };
    sessions.set(created.id, session);
    return { id: created.id, email, name };
  };
  return { user, call, ...teamApi(call), close: async () => undefined };
}
