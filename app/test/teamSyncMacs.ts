import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { openStore } from '../src/main/store'
import type { createTeamSync } from '../src/main/teamSync/engine'
import type { purgeTrash } from '../src/main/trash'

// What the team sync tests run against. Missing, it throws: a run that compares with nothing must be red, never skipped
const repo = join(__dirname, '../..'), server = join(repo, 'server')
/** versions a Mac may be updated from: before part 1-03j, and with the first update of 1-03j, which already ran on its database */
export const BEFORE = '453023d4656e6f36c97867003ee9b2c0ad2b1685', UPDATED_ONCE = '90445a6cda5d148fb3291363370acd8ce5e763b7'

export type Code = { openStore: typeof openStore; createTeamSync: typeof createTeamSync; purgeTrash: typeof purgeTrash }
/** store, sync and trash of an older version, out of this repo's history */
export async function codeOf(commit: string): Promise<Code> {
  try { execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: repo, stdio: 'ignore' }) } catch {
    throw new Error(`Version ${commit} is not in this clone: fetch the whole history (git fetch --unshallow, or fetch-depth: 0 in CI)`)
  }
  const root = mkdtempSync(join(tmpdir(), 'mb-before-'))
  const source = execFileSync('git', ['archive', commit, 'app/src', 'app/package.json', 'app/tsconfig.json', 'tsconfig.base.json'], { cwd: repo, maxBuffer: 1 << 30 })
  // no path on the command line: GNU tar takes "C:" for a host
  execFileSync('tar', ['-xf', '-'], { cwd: root, input: source })
  for (const d of ['app/node_modules', 'node_modules']) symlinkSync(join(repo, d), join(root, d), 'junction')
  const load = (file: string) => import(/* @vite-ignore */ join(root, 'app/src/main', file))
  return { ...await load('store.ts'), ...await load('teamSync/engine.ts'), ...await load('trash.ts') }
}

/** the team server's own code in this process; H is the part of server/test/harness.ts a test uses */
export async function teamServer<H>(kind: string): Promise<H> {
  if (!existsSync(join(server, 'node_modules/@electric-sql/pglite'))) throw new Error('The packages of server/ are missing: pnpm -C server install --frozen-lockfile')
  return (await import(/* @vite-ignore */ join(server, 'test/harness.ts')) as { harness(kind: string): Promise<H> }).harness(kind)
}
