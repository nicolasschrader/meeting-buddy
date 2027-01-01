import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import type { Fetch } from '../src/main/teamSync/client'
import { createTeamSync, type TeamSync } from '../src/main/teamSync/engine'
import { purgeTrash } from '../src/main/trash'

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

export type User = { id: string; email: string; name: string }
export type Person = { name: string; email: string | null }
type Meeting = { title: string; folderId: string | null; visibility: string; attendees: unknown[]; deletedAt: string | null }
export type Harness = {
  app: { request(path: string, init: RequestInit): Promise<Response> }; close(): Promise<void>; user(name: string): Promise<User>
  team(owner: User, members: Array<[User, string]>): Promise<string>; repo: { getMeeting(ctx: object, id: string): Promise<Meeting | null>; getTask(ctx: object, id: string): Promise<{ deletedAt: string | null } | null> }
  call(method: string, path: string, init: object): Promise<{ status: number; json: any }>
}
/** one change as it left a Mac, and the server's answer to it */
export type Sent = { by: User; dir: string; change: { type: string; id?: string; data?: Record<string, unknown> }; answer: string }
/** lost: the server gets the changes, its answer never comes back. tasksLost: only changes to tasks don't get through */
type Net = { down: boolean; lost: boolean; tasksLost: boolean }
export type Mac = { store: Store; team: TeamSync; user: User; dir: string; net: Net }
export const as = (u: User): Person => ({ name: u.name, email: u.email })
export const today: Code = { openStore, createTeamSync, purgeTrash }
const at = Date.parse('2026-12-16T09:00:00.000Z'), LATER = 400 * 86_400_000

/** Macs against a server in this process, each with a database on the disk that another version can open. `sent` is what left them */
export function macRig(server: () => { h: Harness; org: string }) {
  const macs: Mac[] = [], sent: Sent[] = []
  function connector(user: User, dir: string, net: Net): Fetch {
    return (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://team.example.com', '')
      if (net.down) throw new Error('offline')
      if (path === '/api/auth/get-session') return new Response(JSON.stringify({ user }))
      if (path.startsWith('/v1/events')) return new Promise<Response>((_, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))))
      if (net.tasksLost && String(init.body).includes('"type":"task"')) throw new Error('offline')
      const r = await server().h.app.request(path, init)
      if (path.startsWith('/v1/sync/push')) {
        const { results } = await r.clone().json() as { results?: Array<{ status: string; reason?: string }> }
        const { mutations } = JSON.parse(String(init.body)) as { mutations: Array<Sent['change']> }
        mutations.forEach((change, i) => sent.push({ by: user, dir, change, answer: results ? [results[i].status, results[i].reason].filter(Boolean).join(':') : String(r.status) }))
        if (net.lost) throw new Error('offline')
      }
      return r
    }) as Fetch
  }
  function open(code: Code, user: User, dir: string): Mac {
    const store = code.openStore(join(dir, 'yogurt.db')), net = { down: false, lost: false, tasksLost: false }
    const team = code.createTeamSync({ store, fetch: connector(user, dir, net), seal: (x) => x, open: (x) => x, openExternal: () => undefined })
    macs.push({ store, team, user, dir, net })
    return macs.at(-1)!
  }
  const close = (m: Mac) => { m.team.stop(); m.store.close(); macs.splice(macs.indexOf(m), 1) }
  const signIn = async (m: Mac) => { expect(await m.team.connectWithToken({ serverUrl: 'https://team.example.com', token: `session:${m.user.id}`, orgId: server().org })).toMatchObject({ orgId: server().org, error: null }) }
  const mac = async (code: Code, user: User) => { const m = open(code, user, mkdtempSync(join(tmpdir(), 'mb-update-'))); await signIn(m); return m }
  const sync = async (m: Mac) => { m.store.db.prepare('UPDATE sync_queue SET next_retry_at = NULL').run(); await m.team.syncNow(); return m.team.syncNow() }
  return {
    sent, open, close, signIn, mac, sync,
    closeAll: () => { for (const m of macs.splice(0)) { m.team.stop(); m.store.close() } },
    /** the same Mac opened again, by the code of today */
    start(m: Mac, o: { down?: boolean } = {}): Mac {
      close(m)
      const next = open(today, m.user, m.dir)
      next.net.down = !!o.down
      next.team.start()
      return next
    },
    recorded: (m: Mac, people: Person[], event: string) =>
      m.store.createMeeting({ title: `Call of ${m.user.name}`, startedAt: at, endedAt: at + 1_800_000, eventId: event, app: null, attendees: people, state: 'done' }).id,
    visible: async (m: Mac, id: string, v: 'private' | 'shared') => { expect(await m.team.setMeetingVisibility(id, v)).toMatchObject({ ok: true }); return sync(m) },
    title: (m: Mac, id: string, text: string) => m.store.updateMeeting(id, { title: text }),
    /** Empty Trash after the time limit, without the files */
    purge: (code: Code, m: Mac) => code.purgeTrash({ store: m.store, remove: async (id: string) => { m.store.deleteMeeting(id); return 'deleted' as const } }, Date.now() + LATER),
    /** done while offline by the version before: waiting as it is, built by a failed try, or even applied by the server without this Mac knowing */
    async waits(m: Mac, form: 'not built' | 'built' | 'answer lost', change: () => unknown) {
      m.net[form === 'answer lost' ? 'lost' : 'down'] = true
      await change()
      await m.team.syncNow()
      if (form === 'not built') m.store.db.prepare('UPDATE sync_queue SET payload_json = NULL, mutation_id = NULL, base_version = NULL, attempts = 0, next_retry_at = NULL WHERE quarantined_reason IS NULL').run()
      m.net.down = true
      m.net.lost = false
    },
  }
}
