import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const serverDir = fileURLToPath(new URL('..', import.meta.url));
const script = join(serverDir, 'testenv/testenv.ts');
const composeFile = join(serverDir, 'testenv/compose.yml');

function testenv(args: string[], env: Record<string, string> = {}) {
  const { COMPOSE_PROJECT_NAME: _, ...inherited } = process.env;
  const r = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], { cwd: serverDir, encoding: 'utf8', env: { ...inherited, ...env } });
  return { code: r.status, output: r.stdout + r.stderr };
}

describe('testenv script, with a docker that only takes notes', () => {
  let dir: string;
  const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []);
  const fakeDocker = (opts: { owner?: string; composeExit?: number } = {}) => {
    const bin = join(dir, 'docker');
    writeFileSync(
      bin,
      `#!/bin/sh\necho "$@" >> '${dir}/calls'\n[ "$1" = ps ] && echo '${opts.owner ?? ''}'\n[ "$1" = compose ] && exit ${opts.composeExit ?? 0}\nexit 0\n`,
    );
    chmodSync(bin, 0o755);
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'testenv-'));
    fakeDocker();
    return () => rmSync(dir, { recursive: true, force: true });
  });

  it.each(['up', 'status', 'down'])('%s: a wrong project name stops it before docker is asked', (command) => {
    for (const name of ['meeting-buddy', 'MB-TEST', '']) {
      for (const r of [
        testenv([command, name], { PATH: dir }),
        testenv([command], { PATH: dir, COMPOSE_PROJECT_NAME: name }),
        testenv([command, 'mb-test'], { PATH: dir, COMPOSE_PROJECT_NAME: name }),
      ]) {
        expect(r.code).toBe(2);
        expect(r.output).toContain('only works on the project "mb-test"');
      }
    }
    expect(calls()).toEqual([]);
  });

  it('an unknown command or a further argument stops it before docker is asked', () => {
    for (const args of [[], ['remove'], ['down', 'mb-test', '--volumes']]) {
      const r = testenv(args, { PATH: dir });
      expect(r.code).toBe(2);
      expect(r.output).toContain('Usage:');
    }
    expect(calls()).toEqual([]);
  });

  it('names its own project and file in the compose call and reads no .env', () => {
    expect(testenv(['down', 'mb-test'], { PATH: dir }).code).toBe(0);
    expect(calls().filter((c) => c.startsWith('compose'))).toEqual([`compose --project-name mb-test --file ${composeFile} --env-file /dev/null down`]);
  });

  it.each(['up', 'down'])('%s: leaves a project of the same name from another folder alone', (command) => {
    fakeDocker({ owner: '/somewhere/else/compose.yml' });
    const r = testenv([command], { PATH: dir });
    expect(r.code).toBe(1);
    expect(r.output).toContain('/somewhere/else/compose.yml');
    expect(calls().filter((c) => c.startsWith('compose'))).toEqual([]);
  });

  it('a failed start is a failure', () => {
    fakeDocker({ composeExit: 17 });
    const r = testenv(['up'], { PATH: dir });
    expect(r.code).toBe(1);
    expect(r.output).toContain('exit 17');
  });
});

it('the compose file publishes on loopback only, keeps nothing and reads no configuration', () => {
  const yml = readFileSync(composeFile, 'utf8');
  expect([...yml.matchAll(/^ +ports: (.*)$/gm)].map((m) => m[1])).toEqual(['["127.0.0.1:18025:8080"]', '["127.0.0.1:18787:8787"]']);
  expect(yml).not.toMatch(/^ *(volumes|env_file|extends|include|network_mode):/m);
  expect(yml).not.toContain('meeting-buddy-server');
});

// Needs Docker and takes minutes: MB_TESTENV_LIVE=1 pnpm vitest run test/testenv.test.ts
describe.runIf(process.env.MB_TESTENV_LIVE === '1')('testenv, for real', { timeout: 600_000 }, () => {
  const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
  const ofProject = ['--filter', 'label=com.docker.compose.project=mb-test'];
  const ids = () => docker('ps', '-aq', ...ofProject).split('\n').filter(Boolean);
  const inspect = () => JSON.parse(docker('inspect', ...ids())) as any[];
  const service = (name: string) => inspect().find((c) => c.Config.Labels['com.docker.compose.service'] === name);
  const envOf = (name: string) => Object.fromEntries((service(name).Config.Env as string[]).map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]));
  const secrets = () => [String(envOf('server').BETTER_AUTH_SECRET), String(envOf('db').POSTGRES_PASSWORD)];
  const opens = (host: string, port: number) =>
    new Promise<boolean>((resolve) => {
      const s = connect({ host, port, timeout: 3_000 });
      const done = (open: boolean) => (s.destroy(), resolve(open));
      s.on('connect', () => done(true)).on('error', () => done(false)).on('timeout', () => done(false));
    });
  const account = (path: 'sign-up' | 'sign-in') =>
    fetch(`http://127.0.0.1:18787/api/auth/${path}/email`, {
      method: 'POST',
      // no kept-alive connection: it would still point at the server from before a restart
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:18787', connection: 'close' },
      body: JSON.stringify({ name: 'Ana Example', email: 'ana@example.test', password: 'made-up-password' }),
    }).then((r) => r.status);
  let first: ReturnType<typeof testenv>;

  beforeAll(() => {
    first = testenv(['up']);
  }, 900_000);
  afterAll(() => {
    testenv(['down']);
  }, 120_000);

  it('starts and is ready without a hand on it', () => {
    expect(first.code).toBe(0);
    expect(first.output).toContain('Ready');
    expect(testenv(['status']).code).toBe(0);
    expect(inspect().map((c) => c.State.Health.Status)).toEqual(['healthy', 'healthy', 'healthy']);
    expect(docker('exec', service('db').Id, 'postgres', '--version')).toMatch(/ 16\./);
  });

  it('is reachable on loopback and on no other address of this machine', async () => {
    const bound = inspect().flatMap((c) => Object.values(c.NetworkSettings.Ports).flatMap((p: any) => p ?? []));
    expect(bound.map((p) => `${p.HostIp}:${p.HostPort}`).sort()).toEqual(['127.0.0.1:18025', '127.0.0.1:18787']);
    const outside = Object.entries(networkInterfaces()).flatMap(([nic, list]) =>
      list!.filter((a) => !a.internal).map((a) => (a.address.startsWith('fe80') ? `${a.address}%${nic}` : a.address)),
    );
    expect(outside.length).toBeGreaterThan(0);
    for (const port of [18787, 18025]) {
      expect(await opens('127.0.0.1', port)).toBe(true);
      expect((await Promise.all(outside.map((host) => opens(host, port)))).filter(Boolean), `port ${port} on outside addresses`).toEqual([]);
    }
  });

  it('mounts no volume and no folder; the database lives in memory', () => {
    for (const c of inspect()) expect(c.Mounts.filter((m: any) => m.Type !== 'tmpfs')).toEqual([]);
    expect(docker('exec', service('db').Id, 'stat', '-f', '-c', '%T', '/var/lib/postgresql/data')).toBe('tmpfs');
  });

  it('gives the server only its own settings', () => {
    const image = JSON.parse(docker('image', 'inspect', service('server').Image))[0].Config.Env.map((e: string) => e.split('=')[0]);
    const own = Object.keys(envOf('server')).filter((k) => !image.includes(k));
    expect(own.sort()).toEqual(['BETTER_AUTH_SECRET', 'DATABASE_URL', 'PUBLIC_URL']);
  });

  it('catches a mail sent from the server container', async () => {
    const smtp = [
      `const s = require('net').connect(3025, 'mail')`,
      `const say = ['HELO x', 'MAIL FROM:<server@example.test>', 'RCPT TO:<ana@example.test>', 'DATA', 'Subject: Hello\\r\\n\\r\\nHi\\r\\n.', 'QUIT']`,
      `s.on('data', () => say.length ? s.write(say.shift() + '\\r\\n') : s.end())`,
    ].join(';');
    docker('exec', service('server').Id, 'node', '-e', smtp);
    const mails = (await (await fetch('http://127.0.0.1:18025/api/user/ana@example.test/messages')).json()) as { subject: string }[];
    expect(mails.map((m) => m.subject)).toEqual(['Hello']);
  });

  it('makes new keys and an empty database on every start, and prints no key', async () => {
    expect(await account('sign-up')).toBe(200);
    expect(await account('sign-in')).toBe(200);
    const before = secrets();
    const second = testenv(['up']);
    expect(second.code).toBe(0);
    const all = [...before, ...secrets()];
    // compared as booleans: a failing toContain would print the value
    expect(all.every((s) => /^[0-9a-f]{64}$/.test(s))).toBe(true);
    expect(new Set(all).size === 4).toBe(true);
    expect(all.some((s) => (first.output + second.output).includes(s))).toBe(false);
    expect(await account('sign-in')).toBe(401);
  });

  it('stops without leaving a container, a network, a volume or an open port', async () => {
    expect(testenv(['down']).code).toBe(0);
    expect(ids()).toEqual([]);
    for (const kind of ['network', 'volume']) expect(docker(kind, 'ls', '-q', ...ofProject)).toBe('');
    for (const port of [18787, 18025]) expect(await opens('127.0.0.1', port)).toBe(false);
    expect(testenv(['status']).code).toBe(1);
  });
});
