// The throwaway test environment: server, Postgres 16 and a mail catcher in a Compose project of their own.
//   pnpm testenv up      builds and starts it, always empty and with new keys, and returns when it answers
//   pnpm testenv status  exit 0 when it answers
//   pnpm testenv down    removes its containers and network
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PROJECT = 'mb-test';
const COMPOSE_FILE = fileURLToPath(new URL('compose.yml', import.meta.url));
const PROBES = ['http://127.0.0.1:18787/healthz', 'http://127.0.0.1:18025/api/service/readiness'];

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

/** Refuses a project of this name that was started from another folder: another checkout may be using it. */
function assertOwnProject(): void {
  const r = spawnSync('docker', ['ps', '-a', '--filter', `label=com.docker.compose.project=${PROJECT}`, '--format', '{{.Label "com.docker.compose.project.config_files"}}'], {
    encoding: 'utf8',
  });
  if (r.status !== 0) fail(`Docker did not answer: ${r.error?.message ?? r.stderr.trim()}`);
  const foreign = r.stdout.split('\n').find((file) => file && file !== COMPOSE_FILE);
  if (foreign) fail(`"${PROJECT}" is running from ${foreign}. Nothing was changed; stop it from there first.`);
}

function compose(...args: string[]): void {
  // Compose wants the values for every command. They only ever exist in this process and in the containers.
  const env = { ...process.env, MB_TEST_DB_PASSWORD: randomBytes(32).toString('hex'), MB_TEST_AUTH_SECRET: randomBytes(32).toString('hex') };
  const r = spawnSync('docker', ['compose', '--project-name', PROJECT, '--file', COMPOSE_FILE, '--env-file', '/dev/null', ...args], { env, stdio: 'inherit' });
  if (r.status !== 0) fail(`docker compose ${args[0]} failed (${r.error?.message ?? `exit ${r.status}`}).`);
}

async function answers(): Promise<boolean> {
  const ok = await Promise.all(PROBES.map((url) => fetch(url, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false)));
  return ok.every(Boolean);
}

const [command, ...names] = process.argv.slice(2);
if (!command || !['up', 'status', 'down'].includes(command) || names.length > 1) fail(`Usage: pnpm testenv up|status|down [${PROJECT}]`, 2);
if (process.env.COMPOSE_PROJECT_NAME !== undefined) names.push(process.env.COMPOSE_PROJECT_NAME);
const wrong = names.find((name) => name !== PROJECT);
if (wrong !== undefined) fail(`This script only works on the project "${PROJECT}", not on "${wrong}". Nothing was changed.`, 2);

if (command === 'up') {
  assertOwnProject();
  compose('up', '--detach', '--build', '--force-recreate', '--wait', '--wait-timeout', '180');
  // the containers are healthy; the forwarding to this machine can lag a moment behind
  const deadline = Date.now() + 30_000;
  while (!(await answers())) {
    if (Date.now() > deadline) fail('The containers are healthy, but do not answer on 127.0.0.1.');
    await new Promise((r) => setTimeout(r, 500));
  }
  console.info('Ready: server http://127.0.0.1:18787, caught mails http://127.0.0.1:18025/api/user/<address>/messages');
} else if (command === 'status') {
  if (!(await answers())) fail('Not ready.');
  console.info('Ready.');
} else {
  assertOwnProject();
  compose('down');
}
