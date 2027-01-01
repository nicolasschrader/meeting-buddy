// The throwaway test environment: server, Postgres 16 and a mail catcher in a Compose project of their own.
//   pnpm testenv up      builds and starts it, always empty and with new keys, and returns when it answers
//   pnpm testenv status  exit 0 when it answers
//   pnpm testenv down    removes its containers and network
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PROJECT = 'mb-test';
const COMPOSE_FILE = fileURLToPath(new URL('compose.yml', import.meta.url));
const SERVICES = [
  { name: 'db' },
  { name: 'mail', port: 18025, binding: '127.0.0.1:18025->8080/tcp', probe: '/api/service/readiness' },
  { name: 'server', port: 18787, binding: '127.0.0.1:18787->8787/tcp', probe: '/healthz' },
];
/** Marks the containers of this one start, so that a failed start stops no others. */
const RUN = randomBytes(8).toString('hex');

class Failure extends Error {
  constructor(
    message: string,
    readonly code = 1,
  ) {
    super(message);
  }
}

/** The socket of a Docker on this machine. A Docker elsewhere would get the build folder and the keys. */
function localSocket(): string {
  const r = spawnSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Failure(`Docker did not answer: ${r.error?.message ?? r.stderr.trim()}`);
  const host = r.stdout.trim();
  if (!host.startsWith('unix:///')) throw new Failure('This script only works with a local Docker, reached over a unix socket. Nothing was changed.');
  return host.slice('unix://'.length);
}

/** Only the checked socket decides where a call goes; the keys exist in this process and in the containers only. */
function dockerEnv(socket: string): NodeJS.ProcessEnv {
  const inherited = Object.entries(process.env).filter(([k]) => k === 'DOCKER_CONFIG' || !/^(DOCKER|COMPOSE|BUILDX|BUILDKIT)_/.test(k));
  return {
    ...Object.fromEntries(inherited),
    DOCKER_HOST: `unix://${socket}`,
    BUILDX_BUILDER: 'default',
    MB_TEST_DB_PASSWORD: randomBytes(32).toString('hex'),
    MB_TEST_AUTH_SECRET: randomBytes(32).toString('hex'),
    MB_TEST_RUN: RUN,
  };
}

function docker(...args: string[]): string {
  const r = spawnSync('docker', args, { env, encoding: 'utf8' });
  if (r.status !== 0) throw new Failure(`docker ${args[0]} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

const composeArgs = (...args: string[]) => ['compose', '--project-name', PROJECT, '--file', COMPOSE_FILE, '--env-file', '/dev/null', ...args];

function compose(...args: string[]): void {
  const r = spawnSync('docker', composeArgs(...args), { env, stdio: 'inherit' });
  if (r.status !== 0) throw new Failure(`docker compose ${args[0]} failed (${r.error?.message ?? `exit ${r.status}`}).`);
}

type Container = { id: string; service: string; file: string; state: string; status: string; ports: string };

/** The containers of the project. Refuses one that is not provably from this folder: another checkout may be using it. */
function ownContainers(): Container[] {
  const label = (name: string) => `{{json (.Label "com.docker.compose.${name}")}}`;
  const format = `{"id":{{json .ID}},"service":${label('service')},"file":${label('project.config_files')},"state":{{json .State}},"status":{{json .Status}},"ports":{{json .Ports}}}`;
  const lines = docker('ps', '-a', '--filter', `label=com.docker.compose.project=${PROJECT}`, '--format', format).split('\n').filter(Boolean);
  const all = lines.map((line) => JSON.parse(line) as Container);
  const foreign = all.find((c) => c.file !== COMPOSE_FILE || !SERVICES.some((s) => s.name === c.service));
  if (foreign) {
    const from = `file ${foreign.file || 'unknown'}, service ${foreign.service || 'unknown'}`;
    throw new Failure(`Container ${foreign.id} is named as part of "${PROJECT}", but is not from this folder (${from}). It was left alone; stop it from there first.`);
  }
  return all;
}

/** Checks what Compose makes of the file, so that no way to write a port gets past it. The output holds the keys: never print it. */
function assertRenderedPorts(): void {
  type Port = { host_ip?: string; published?: string; target: number; protocol: string };
  const { services } = JSON.parse(docker(...composeArgs('config', '--format', 'json'))) as { services: Record<string, { ports?: Port[] }> };
  const open = Object.entries(services).flatMap(([name, s]) => (s.ports ?? []).map((p) => `${name} ${p.host_ip ?? '*'}:${p.published ?? '*'}->${p.target}/${p.protocol}`));
  const allowed = SERVICES.flatMap((s) => (s.binding ? [`${s.name} ${s.binding}`] : []));
  if (open.sort().join() !== allowed.sort().join()) throw new Failure(`compose.yml opens ${open.join(', ') || 'no port'}; only ${allowed.join(', ')} is allowed. Nothing was started.`);
}

function pids(...what: string[]): string[] {
  const r = spawnSync('lsof', ['-nPwt', ...what], { encoding: 'utf8' });
  // exit 1 without a message is how lsof says "nobody"
  if (r.error || (r.status !== 0 && r.stderr)) throw new Failure(`Cannot tell who holds the ports, lsof failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\n').filter(Boolean);
}

/**
 * Whether Docker holds the port on this machine, found out without connecting to it. Docker runs in a virtual machine on
 * a Mac: a container can be healthy there while another program has its port here. The process that forwards the ports
 * is the one that holds the Docker socket.
 */
function heldByDocker(port: number): boolean {
  const holders = pids(`-iTCP:${port}`, '-sTCP:LISTEN');
  if (holders.length === 0) return false;
  const forwarder = pids(realpathSync(socket));
  if (!holders.every((pid) => forwarder.includes(pid))) throw new Failure(`Port ${port} is held by another program. It was not contacted.`);
  return true;
}

/** What is missing, or undefined when all is ready. Asks the ports only once they are proven to lead to the own containers. */
async function missing(): Promise<string | undefined> {
  const own = ownContainers();
  for (const s of SERVICES) {
    const [c, ...more] = own.filter((x) => x.service === s.name);
    if (!c || more.length > 0 || c.state !== 'running' || !c.status.includes('(healthy)')) return `${s.name} is not running and healthy`;
    if (s.binding && !c.ports.split(', ').includes(s.binding)) return `${s.name} does not publish ${s.binding}`;
  }
  const open = SERVICES.filter((s) => s.port !== undefined);
  for (const s of open) if (!heldByDocker(s.port!)) return `port ${s.port} is not forwarded to this machine`;
  for (const s of open) {
    const ok = await fetch(`http://127.0.0.1:${s.port}${s.probe}`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false);
    if (!ok) return `${s.name} does not answer on port ${s.port}`;
  }
}

async function up(): Promise<void> {
  ownContainers();
  assertRenderedPorts();
  for (const s of SERVICES) if (s.port !== undefined) heldByDocker(s.port);
  try {
    compose('up', '--detach', '--build', '--force-recreate', '--wait', '--wait-timeout', '180');
    // the containers are healthy; the forwarding to this machine can lag a moment behind
    const deadline = Date.now() + 30_000;
    for (let reason = await missing(); reason; reason = await missing()) {
      if (Date.now() > deadline) throw new Failure(`Not ready: ${reason}.`);
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) {
    // first, so that it is seen even when the stop fails as well
    console.error('The start failed. Stopping the containers it started; `pnpm testenv down` removes them.\n' + (e as Error).message);
    const started = docker('ps', '-q', '--filter', `label=mb-test.run=${RUN}`).split('\n').filter(Boolean);
    if (started.length > 0) docker('stop', ...started);
    process.exit(1);
  }
}

const [command, ...names] = process.argv.slice(2);
let socket: string;
let env: NodeJS.ProcessEnv;

try {
  if (!command || !['up', 'status', 'down'].includes(command) || names.length > 1) throw new Failure(`Usage: pnpm testenv up|status|down [${PROJECT}]`, 2);
  if (process.env.COMPOSE_PROJECT_NAME !== undefined) names.push(process.env.COMPOSE_PROJECT_NAME);
  const wrong = names.find((name) => name !== PROJECT);
  if (wrong !== undefined) throw new Failure(`This script only works on the project "${PROJECT}", not on "${wrong}". Nothing was changed.`, 2);

  socket = localSocket();
  env = dockerEnv(socket);
  if (command === 'up') {
    await up();
    console.info('Ready: server http://127.0.0.1:18787, caught mails http://127.0.0.1:18025/api/user/<address>/messages');
  } else if (command === 'status') {
    const reason = await missing();
    if (reason) throw new Failure(`Not ready: ${reason}.`);
    console.info('Ready.');
  } else {
    ownContainers();
    compose('down');
  }
} catch (e) {
  if (!(e instanceof Failure)) throw e;
  console.error(e.message);
  process.exitCode = e.code;
}
