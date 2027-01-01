import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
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

// What `docker ps` tells about one container.
const container = (service: string, over: Record<string, string> = {}) => ({
  id: `own-${service}`,
  service,
  file: composeFile,
  state: 'running',
  status: 'Up 5 seconds (healthy)',
  ports: { mail: '3025/tcp, 127.0.0.1:18025->8080/tcp', server: '127.0.0.1:18787->8787/tcp' }[service] ?? '5432/tcp',
  ...over,
});
const own = ['db', 'mail', 'server'].map((service) => container(service));
const without = (service: string, ...others: object[]) => [...own.filter((c) => c.service !== service), ...others];
// What `docker compose config` makes of any way to write a port.
const port = (target: number, published: string, host_ip?: string) => ({ mode: 'ingress', host_ip, target, published, protocol: 'tcp' });
const rendered = { db: {}, mail: { ports: [port(8080, '18025', '127.0.0.1')] }, server: { ports: [port(8787, '18787', '127.0.0.1')] } };
const DOCKER = '100';
const STRANGER = '200';

describe('testenv script, with a docker, lsof and fetch that only take notes', () => {
  let dir: string;
  let env: Record<string, string>;
  const read = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').trim().split('\n') : []);
  const calls = () => read('calls');
  const touched = () => calls().filter((c) => /^(fetch|stop|exec|inspect|compose .* (up|down))\b/.test(c));
  const ups = () => calls().filter((c) => / up /.test(c));

  /** `before` is what docker and lsof see until `compose up` ran, `after` what they see from then on. */
  type Seen = { containers?: object[]; holders?: string[] };
  const fake = (opts: { endpoint?: string; before?: Seen; after?: Seen; composeExit?: number; services?: object; lsofBroken?: boolean; stopBroken?: boolean } = {}) => {
    for (const [when, seen] of Object.entries({ before: opts.before ?? {}, after: opts.after ?? { containers: own, holders: [DOCKER] } })) {
      writeFileSync(join(dir, `ps.${when}`), (seen.containers ?? []).map((c) => JSON.stringify(c) + '\n').join(''));
      writeFileSync(join(dir, `holders.${when}`), (seen.holders ?? []).map((pid) => pid + '\n').join(''));
    }
    writeFileSync(join(dir, 'rendered'), JSON.stringify({ services: opts.services ?? rendered }));
    writeFileSync(join(dir, 'docker.sock'), '');
    const now = `now=before; [ -e '${dir}/run' ] && now=after`;
    const scripts = {
      docker: `cd '${dir}'; echo "$*" >> calls; ${now}
case "$*" in
  "context inspect"*) echo '${opts.endpoint ?? `unix://${dir}/docker.sock`}'; exit 0;;
esac
echo "$DOCKER_HOST,$DOCKER_CONTEXT,$BUILDX_BUILDER,$COMPOSE_FILE" >> targets
case "$*" in
  ps*mb-test.run=*) read -r run < run; case "$*" in *"mb-test.run=$run"*) echo started-1; echo started-2;; esac;;
  ps*) /bin/cat ps.$now;;
  stop*) ${opts.stopBroken ? 'echo no stop >&2; exit 1' : ''};;
  compose*config*) /bin/cat rendered;;
  compose*" up "*) echo "$MB_TEST_RUN" > run; exit ${opts.composeExit ?? 0};;
esac`,
      lsof: `cd '${dir}'; ${now}
${opts.lsofBroken ? 'echo broken >&2; exit 1' : ''}
case "$*" in
  *docker.sock) echo ${DOCKER};;
  *) /bin/cat holders.$now; [ -s holders.$now ];;
esac`,
    };
    for (const [name, body] of Object.entries(scripts)) {
      writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(dir, name), 0o755);
    }
    const fetchNotes = `import { appendFileSync } from 'node:fs'; globalThis.fetch = async (url) => (appendFileSync(${JSON.stringify(join(dir, 'calls'))}, 'fetch ' + url + '\\n'), new Response('{}'));`;
    env = { PATH: dir, NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(fetchNotes)}` };
  };
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'testenv-')));
    fake();
    return () => rmSync(dir, { recursive: true, force: true });
  });

  it.each(['up', 'status', 'down'])('%s: a wrong project name stops it before docker is asked', (command) => {
    for (const name of ['meeting-buddy', 'MB-TEST', '']) {
      for (const r of [
        testenv([command, name], env),
        testenv([command], { ...env, COMPOSE_PROJECT_NAME: name }),
        testenv([command, 'mb-test'], { ...env, COMPOSE_PROJECT_NAME: name }),
      ]) {
        expect(r.code).toBe(2);
        expect(r.output).toContain('only works on the project "mb-test"');
      }
    }
    expect(calls()).toEqual([]);
  });

  it('an unknown command or a further argument stops it before docker is asked', () => {
    for (const args of [[], ['remove'], ['down', 'mb-test', '--volumes']]) {
      const r = testenv(args, env);
      expect(r.code).toBe(2);
      expect(r.output).toContain('Usage:');
    }
    expect(calls()).toEqual([]);
  });

  it('names its own project and file in the compose call and reads no .env', () => {
    expect(testenv(['down', 'mb-test'], env).code).toBe(0);
    expect(calls().filter((c) => c.startsWith('compose'))).toEqual([`compose --project-name mb-test --file ${composeFile} --env-file /dev/null down`]);
  });

  it.each(['up', 'status', 'down'])('%s: refuses a docker on another machine', (command) => {
    for (const endpoint of ['tcp://192.0.2.1:2375', 'tcp://127.0.0.1:2375', 'ssh://someone@example.test', '']) {
      fake({ endpoint, before: { containers: own, holders: [DOCKER] } });
      const r = testenv([command], env);
      expect(r.code).toBe(1);
      expect(r.output).toContain('local Docker');
    }
    expect(calls().filter((c) => !c.startsWith('context inspect'))).toEqual([]);
  });

  it('asks the docker it checked, whatever else the environment names', () => {
    expect(testenv(['up'], { ...env, DOCKER_CONTEXT: 'other', BUILDX_BUILDER: 'remote', COMPOSE_FILE: '/x.yml' }).code).toBe(0);
    expect([...new Set(read('targets'))]).toEqual([`unix://${dir}/docker.sock,,default,`]);
  });

  it.each(['up', 'status', 'down'])('%s: leaves a container alone that is not provably its own', (command) => {
    const others: Record<string, string>[] = [{ file: '/somewhere/else/compose.yml' }, { file: '' }, { service: '' }, { service: 'other' }];
    for (const other of others) {
      fake({ before: { containers: without('db', container('db', { id: 'not-mine', ...other })), holders: [DOCKER] } });
      const r = testenv([command], env);
      expect(r.code).toBe(1);
      expect(r.output).toContain('not-mine');
    }
    expect(touched()).toEqual([]);
  });

  it('up: is ready after the containers, their ports and the holder of the ports are checked', () => {
    const r = testenv(['up'], env);
    expect(r.output).toContain('Ready');
    expect(r.code).toBe(0);
    expect(touched().slice(1).sort()).toEqual(['fetch http://127.0.0.1:18025/api/service/readiness', 'fetch http://127.0.0.1:18787/healthz']);
  });

  it('up: stops before the start when another program holds a port', () => {
    fake({ before: { holders: [STRANGER] } });
    const r = testenv(['up'], env);
    expect(r.code).toBe(1);
    expect(r.output).toContain('another program');
    expect(touched()).toEqual([]);
  });

  it.each([
    ['another program took a port meanwhile', { after: { containers: own, holders: [DOCKER, STRANGER] } }, 'another program'],
    ['compose failed', { composeExit: 17 }, 'exit 17'],
    ['a foreign container joined the project', { after: { containers: [...own, container('db', { file: '' })], holders: [DOCKER] } }, 'not from'],
  ])('up: %s: fails, asks nobody and stops only what this start started', (_, opts, message) => {
    fake(opts);
    const r = testenv(['up'], env);
    expect(r.code).toBe(1);
    expect(r.output).toContain(message);
    expect(ups()).toHaveLength(1);
    expect(touched().slice(1)).toEqual(['stop started-1 started-2']);
  });

  it('up: tells both when the start and the stop after it fail', () => {
    fake({ composeExit: 17, stopBroken: true });
    const r = testenv(['up'], env);
    expect(r.code).toBe(1);
    expect(r.output).toContain('exit 17');
    expect(r.output).toContain('docker stop failed: no stop');
  });

  it.each([
    ['a port on every address', { ...rendered, server: { ports: [port(8787, '18787')] } }],
    ['a port on an outside address', { ...rendered, server: { ports: [port(8787, '18787', '0.0.0.0')] } }],
    ['a port for the database', { ...rendered, db: { ports: [port(5432, '5432', '127.0.0.1')] } }],
    ['a further service with a port', { ...rendered, other: { ports: [port(80, '8787', '127.0.0.1')] } }],
  ])('up: refuses %s, however it was written', (_, services) => {
    fake({ services });
    const r = testenv(['up'], env);
    expect(r.code).toBe(1);
    expect(r.output).toContain('compose.yml opens');
    expect(touched()).toEqual([]);
  });

  it('status: is ready for its own running containers', () => {
    fake({ before: { containers: own, holders: [DOCKER] } });
    expect(testenv(['status'], env)).toMatchObject({ code: 0, output: expect.stringContaining('Ready.') });
  });

  it.each([
    ['no container, two strangers on the ports', { before: { holders: [STRANGER] } }],
    ['own containers, a stranger on the ports', { before: { containers: own, holders: [STRANGER] } }],
    ['own containers, nobody on the ports', { before: { containers: own } }],
    ['a stopped container', { before: { containers: without('db', container('db', { state: 'exited', status: 'Exited (0)' })), holders: [DOCKER] } }],
    ['an unhealthy container', { before: { containers: without('mail', container('mail', { status: 'Up 1 minute (unhealthy)' })), holders: [DOCKER] } }],
    ['a missing container', { before: { containers: without('server'), holders: [DOCKER] } }],
    ['a container without its port', { before: { containers: without('server', container('server', { ports: '8787/tcp' })), holders: [DOCKER] } }],
    ['no way to see who holds the ports', { before: { containers: own, holders: [DOCKER] }, lsofBroken: true }],
  ])('status: %s: is not ready and asks nobody', (_, opts) => {
    fake(opts);
    expect(testenv(['status'], env).code).toBe(1);
    expect(touched()).toEqual([]);
  });

  const live = (name: string) =>
    spawnSync(process.execPath, [join(serverDir, 'node_modules/vitest/vitest.mjs'), 'run', 'test/testenv.test.ts', '-t', name], {
      cwd: serverDir,
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, ...env, MB_TESTENV_LIVE: '1' },
    });

  it('the live tests below ask no docker on another machine', () => {
    fake({ endpoint: 'tcp://192.0.2.1:2375' });
    for (const name of ['for real', 'live with a taken port']) expect(live(name).status).toBe(1);
    expect([...new Set(calls().map((c) => c.split(' ')[0]))]).toEqual(['context']);
  });

  it('the live tests below touch nothing when the start fails', () => {
    fake({ composeExit: 17, before: { containers: own, holders: [DOCKER] } });
    expect(live('for real').status).toBe(1);
    expect(ups()).toHaveLength(1);
    expect(touched().slice(1)).toEqual(['stop started-1 started-2']);
  });
});

it('the compose file publishes on loopback only, keeps nothing and reads no configuration', () => {
  const yml = readFileSync(composeFile, 'utf8');
  // every mention, so that another way to write a port fails here too
  expect(yml.match(/^.*\bports\b.*$/gm)!.map((line) => line.trim())).toEqual(['ports: ["127.0.0.1:18025:8080"]', 'ports: ["127.0.0.1:18787:8787"]']);
  expect(yml).not.toMatch(/^ *(volumes|env_file|extends|include|network_mode):/m);
  expect(yml).not.toContain('meeting-buddy-server');
});

it('no .env file of any name or folder goes to the docker build', () => {
  const rules = readFileSync(join(serverDir, '.dockerignore'), 'utf8').split('\n');
  expect(rules).toContain('**/.env*');
  expect(rules.filter((rule) => rule.startsWith('!'))).toEqual([]);
});

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const ofProject = ['--filter', 'label=com.docker.compose.project=mb-test'];
const ids = () => docker('ps', '-aq', ...ofProject, '--filter', `label=com.docker.compose.project.config_files=${composeFile}`).split('\n').filter(Boolean);

// Needs Docker and takes minutes: MB_TESTENV_LIVE=1 pnpm vitest run test/testenv.test.ts
describe.runIf(process.env.MB_TESTENV_LIVE === '1')('testenv, for real', { timeout: 600_000 }, () => {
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
  let started = false;
  const start = () => {
    started = false;
    const r = testenv(['up']);
    if (r.code !== 0) throw new Error(`The start failed, so nothing else is touched:\n${r.output}`);
    started = true;
    return r;
  };

  beforeAll(() => {
    first = start();
  }, 900_000);
  beforeEach((ctx) => ctx.skip(!started, 'the last start failed'));
  afterAll(() => {
    if (started) testenv(['down']);
  }, 120_000);

  it('starts and is ready without a hand on it', () => {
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
    const second = start();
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

describe.runIf(process.env.MB_TESTENV_LIVE === '1')('testenv, live with a taken port', { timeout: 300_000 }, () => {
  const stranger = async (port: number) => {
    let visits = 0;
    const s = createServer((c) => (visits++, c.destroy()));
    await new Promise<void>((resolve, reject) => s.on('error', reject).listen(port, '127.0.0.1', resolve));
    return { visits: () => visits, close: () => new Promise((resolve) => s.close(resolve)) };
  };
  const up = () => {
    const child = spawn(process.execPath, ['--import', 'tsx', script, 'up'], { cwd: serverDir });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (output += d));
    return new Promise<{ code: number | null; output: string }>((resolve) => child.on('close', (code) => resolve({ code, output })));
  };

  // also refuses a docker on another machine, before this block asks docker itself
  beforeAll(() => {
    const r = testenv(['down']);
    if (r.code !== 0) throw new Error(r.output);
  }, 120_000);

  it('taken before the start: nothing is started, the other program is not contacted', async () => {
    const other = await stranger(18025);
    const r = await up();
    await other.close();
    expect(r).toMatchObject({ code: 1, output: expect.stringContaining('another program') });
    expect(other.visits()).toBe(0);
    expect(ids()).toEqual([]);
  });

  it('taken during the start: not ready, the other program is not contacted, the started containers are stopped', async () => {
    let ended = false;
    const result = up().finally(() => (ended = true));
    while (!ended && ids().length === 0) await new Promise((r) => setTimeout(r, 50));
    const other = await stranger(18787);
    const r = await result;
    await other.close();
    const running = docker('ps', '-q', ...ofProject);
    const left = ids().length;
    expect(testenv(['down']).code).toBe(0);
    expect(r).toMatchObject({ code: 1, output: expect.stringContaining('another program') });
    expect(other.visits()).toBe(0);
    expect({ running, left }).toEqual({ running: '', left: 3 });
  });
});
