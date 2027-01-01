import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import type { Fetch } from '../src/main/teamSync/client'
import { createTeamSync, type TeamSync } from '../src/main/teamSync/engine'
import { teamSyncTables } from '../src/main/teamSync/schema'
import { purgeTrash } from '../src/main/trash'

// A real update (part 1-03j in PLAN.md): store and sync of the version before, out of this repo's history, write the
// database, then the code of today opens the same file. Against the team server's own code, in this process
const BEFORE = '453023d4', repo = join(__dirname, '../..'), server = join(repo, 'server')
const inHistory = (() => { try { execFileSync('git', ['cat-file', '-e', `${BEFORE}^{commit}`], { cwd: repo, stdio: 'ignore' }); return true } catch { return false } })()
type User = { id: string; email: string; name: string }
type Meeting = { title: string; folderId: string | null; visibility: string; attendees: unknown[]; deletedAt: string | null }
type Harness = {
  app: { request(path: string, init: RequestInit): Promise<Response> }; close(): Promise<void>; user(name: string): Promise<User>
  team(owner: User, members: Array<[User, string]>): Promise<string>; repo: { getMeeting(ctx: object, id: string): Promise<Meeting | null>; getTask(ctx: object, id: string): Promise<{ deletedAt: string | null } | null> }
  call(method: string, path: string, init: object): Promise<{ status: number; json: any }>
}
type Person = { name: string; email: string | null }
/** lost: the server gets the changes, its answer never comes back. tasksLost: only changes to tasks don't get through */
type Net = { down: boolean; lost: boolean; tasksLost: boolean }
type Mac = { store: Store; team: TeamSync; user: User; dir: string; net: Net }
type Code = { openStore: typeof openStore; createTeamSync: typeof createTeamSync; purgeTrash: typeof purgeTrash }
const at = Date.parse('2026-12-16T09:00:00.000Z'), LATER = 400 * 86_400_000, refusedFolders = 3
const as = (u: User): Person => ({ name: u.name, email: u.email })

// skipped in a clone without that commit (a shallow one): a gate has to see the number of tests, not only green
describe.runIf(inHistory && existsSync(join(server, 'node_modules/@electric-sql/pglite'))).each(['memory', 'postgres'])('a Mac updated from the version before [%s]', (kind) => {
  const today: Code = { openStore, createTeamSync, purgeTrash }
  let old: Code, h: Harness, org: string, sales: string, other: string, closed: string, vera: User, paul: User, ana: User, ivo: User, n = 0
  const macs: Mac[] = []
  beforeAll(async () => {
    const root = mkdtempSync(join(tmpdir(), 'mb-before-'))
    execFileSync('tar', ['-x', '-C', root], { input: execFileSync('git', ['archive', BEFORE, 'app/src', 'app/package.json', 'app/tsconfig.json', 'tsconfig.base.json'], { cwd: repo, maxBuffer: 1 << 30 }) })
    for (const d of ['app/node_modules', 'node_modules']) symlinkSync(join(repo, d), join(root, d), 'junction')
    const load = (file: string) => import(/* @vite-ignore */ join(root, 'app/src/main', file))
    old = { ...await load('store.ts'), ...await load('teamSync/engine.ts'), ...await load('trash.ts') }
    h = await (await import(/* @vite-ignore */ join(server, 'test/harness.ts')) as { harness(kind: string): Promise<Harness> }).harness(kind)
  }, 60_000)
  afterAll(() => h?.close())
  afterEach(() => { for (const m of macs.splice(0)) { m.team.stop(); m.store.close() } })

  const ctx = (u: User) => ({ userId: u.id, orgId: org, orgRole: 'editor' })
  /** the meeting as an account reads it, null when it may not */
  const seen = (u: User, id: string) => h.repo.getMeeting(ctx(u), id)
  const task = (u: User, id: string) => h.repo.getTask(ctx(u), id)
  const member = async (u: User, role: string, folder: string) => expect((await h.call('POST', `/v1/folders/${folder}/members`, { as: vera, org, body: { email: u.email, role } })).status).toBeLessThan(300)
  function connector(user: User, net: Net): Fetch {
    return (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://team.example.com', '')
      if (net.down) throw new Error('offline')
      if (path === '/api/auth/get-session') return new Response(JSON.stringify({ user }))
      if (path.startsWith('/v1/events')) return new Promise<Response>((_, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))))
      if (net.tasksLost && String(init.body).includes('"type":"task"')) throw new Error('offline')
      const r = await h.app.request(path, init)
      if (net.lost && path.startsWith('/v1/sync/push')) throw new Error('offline')
      return r
    }) as Fetch
  }
  function open(code: Code, user: User, dir: string): Mac {
    const store = code.openStore(join(dir, 'yogurt.db')), net = { down: false, lost: false, tasksLost: false }
    const team = code.createTeamSync({ store, fetch: connector(user, net), seal: (x) => x, open: (x) => x, openExternal: () => undefined })
    macs.push({ store, team, user, dir, net })
    return macs.at(-1)!
  }
  const close = (m: Mac) => { m.team.stop(); m.store.close(); macs.splice(macs.indexOf(m), 1) }
  const signIn = async (m: Mac) => { expect(await m.team.connectWithToken({ serverUrl: 'https://team.example.com', token: `session:${m.user.id}`, orgId: org })).toMatchObject({ orgId: org, error: null }) }
  const mac = async (code: Code, user: User) => { const m = open(code, user, mkdtempSync(join(tmpdir(), 'mb-update-'))); await signIn(m); return m }
  const sync = async (m: Mac) => { m.store.db.prepare('UPDATE sync_queue SET next_retry_at = NULL').run(); await m.team.syncNow(); return m.team.syncNow() }
  /** the same Mac opened again, by the code of today */
  function start(m: Mac, o: { down?: boolean } = {}): Mac {
    close(m)
    const next = open(today, m.user, m.dir)
    next.net.down = !!o.down
    next.team.start()
    return next
  }
  const recorded = (m: Mac, people: Person[], event: string) =>
    m.store.createMeeting({ title: `Call of ${m.user.name}`, startedAt: at, endedAt: at + 1_800_000, eventId: event, app: null, attendees: people, state: 'done' }).id
  const visible = async (m: Mac, id: string, v: 'private' | 'shared') => { expect(await m.team.setMeetingVisibility(id, v)).toMatchObject({ ok: true }); return sync(m) }
  const offAndOn = async (m: Mac, id: string) => { await visible(m, id, 'private'); return visible(m, id, 'shared') }
  const title = (m: Mac, id: string, text: string) => m.store.updateMeeting(id, { title: text })
  const people = (m: Mac, id: string, attendees: Person[]) => m.store.updateMeeting(id, { attendees, keepAttendees: true })
  const here = (m: Mac, id: string) => m.store.db.prepare('SELECT visibility, trashed_at IS NOT NULL AS trashed FROM meetings WHERE id = ?').get(id)
  /** Empty Trash after the time limit, without the files */
  const purge = (code: Code, m: Mac) => code.purgeTrash({ store: m.store, remove: async (id: string) => { m.store.deleteMeeting(id); return 'deleted' as const } }, Date.now() + LATER)
  const forms = ['not built', 'built', 'answer lost'] as const
  /** done while offline by the version before: waiting as it is, built by a failed try, or even applied by the server without this Mac knowing */
  async function waits(m: Mac, form: (typeof forms)[number], change: () => unknown) {
    m.net[form === 'answer lost' ? 'lost' : 'down'] = true
    await change()
    await m.team.syncNow()
    if (form === 'not built') m.store.db.prepare('UPDATE sync_queue SET payload_json = NULL, mutation_id = NULL, base_version = NULL, attempts = 0, next_retry_at = NULL WHERE quarantined_reason IS NULL').run()
    m.net.down = true
    m.net.lost = false
  }

  beforeEach(async () => {
    n += 1
    ;[vera, paul, ana, ivo] = [await h.user(`Vera${kind}${n}`), await h.user(`Paul${kind}${n}`), await h.user(`Ana${kind}${n}`), await h.user(`Ivo${kind}${n}`)]
    org = await h.team(vera, [[paul, 'editor'], [ana, 'editor'], [ivo, 'editor']])
    ;[sales, other, closed] = ['Sales', 'Other', 'Closed'].map((x) => `${x.toLowerCase()}-${kind}-${n}`)
    for (const id of [sales, other, closed]) await h.call('POST', '/v1/sync/push', { as: vera, org, body: { mutations: [{ mutationId: id, type: 'folder', id, data: { name: id, isShared: true } }] } })
    await member(ana, 'editor', sales); await member(paul, 'editor', sales); await member(paul, 'editor', other); await member(ivo, 'editor', other); await member(paul, 'viewer', closed)
  })
  /** Paul's own meeting, shared in Sales, where Ana writes */
  async function own(code: Code = old, list = [as(vera)]) {
    const m = await mac(code, paul), id = recorded(m, list, `own-${n}`)
    m.store.addToFolder(sales, id)
    await visible(m, id, 'shared')
    expect(await seen(ana, id)).toMatchObject({ folderId: sales, visibility: 'shared' })
    return { m, id }
  }
  /** Vera's meeting in Sales with Ivo invited, and her task in it */
  async function hers() {
    const m = await mac(today, vera), id = recorded(m, [as(ivo), as(vera)], `hers-${n}`)
    m.store.addToFolder(sales, id)
    await visible(m, id, 'shared')
    const t = m.store.createTask({ meetingId: id, text: 'Send the offer' }).id
    await sync(m)
    return { m, id, t }
  }

  // ---------- private at the update: nothing waits, the server knows only the folder and list of before ----------
  it.each(['at once', 'after a title came in from another Mac'].flatMap((when) => ['taken out', 'moved', 'moved where it is refused'].map((what) => [what, when])))(
    '%s while private, shared by hand %s: never opens in the old folder', async (what, when) => {
      let { m, id } = await own()
      const second = await mac(today, paul)
      await visible(m, id, 'private')
      m.store.removeFromFolder(sales, id)
      if (what !== 'taken out') m.store.addToFolder(what === 'moved' ? other : closed, id)
      await sync(m)
      m = start(m)
      expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
      if (when !== 'at once') { await sync(second); title(second, id, 'From my other Mac'); await sync(second); await sync(m); expect(m.store.meeting(id)?.title).toBe('From my other Mac') }
      const s = await visible(m, id, 'shared')
      expect(await seen(ana, id)).toBeNull()
      expect(await seen(paul, id)).toMatchObject(what === 'taken out' ? { visibility: 'shared', folderId: null } : what === 'moved' ? { visibility: 'shared', folderId: other } : { visibility: 'private' })
      expect(s).toMatchObject({ pending: 0, quarantined: what === 'moved where it is refused' ? 1 : 0 })
    })

  it('people put on or taken off the list while private: shared by hand with the list of this Mac', async () => {
    let { m, id } = await own(old, [as(vera), as(ana)])
    await visible(m, id, 'private')
    people(m, id, [as(vera), as(ivo)])
    m = start(m)
    await visible(m, id, 'shared')
    expect(await seen(ivo, id)).toMatchObject({ folderId: sales, attendees: [as(vera), as(ivo)] })
  })

  // ---------- the owner's own decisions that wait ----------
  const decided = {
    'taken out': { change: (m: Mac, id: string) => m.store.removeFromFolder(sales, id), here: () => ({ folderId: null }), server: () => ({ folderId: sales }) },
    moved: { change: (m: Mac, id: string) => { m.store.removeFromFolder(sales, id); m.store.addToFolder(other, id) }, here: () => ({ folderId: other }), server: () => ({ folderId: sales }) },
    'shared again': { change: (m: Mac, id: string) => m.team.setMeetingVisibility(id, 'shared'), here: () => ({ visibility: 'shared' }), server: () => ({ visibility: 'private' }) },
  }
  it.each((['not built', 'built'] as const).flatMap((form) => (Object.keys(decided) as Array<keyof typeof decided>).map((what) => [what, form] as const)))(
    '%s, %s: not sent and not forgotten, kept over restarts and signing in again, until the person decides anew', async (what, form) => {
      let { m, id } = await own()
      if (what === 'shared again') await visible(m, id, 'private')
      const before = await seen(paul, id)
      await waits(m, form, () => decided[what].change(m, id))
      m = start(m, { down: true })
      expect(m.team.status()).toMatchObject({ pending: 1, quarantined: 1 })
      m.net.down = false
      expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 1 })
      expect(await seen(paul, id)).toMatchObject({ folderId: before!.folderId, visibility: before!.visibility })
      const kept = [{ meetingId: id, title: `Call of ${paul.name}`, here: decided[what].here(), server: decided[what].server() }]
      expect(m.team.unclear()).toMatchObject(kept)
      m = start(m)
      await m.team.disconnect()
      await signIn(m)
      title(m, id, 'Only the text')
      expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 1 + refusedFolders })
      expect(m.team.unclear()).toMatchObject([{ ...kept[0], title: 'Only the text' }])
      expect(await seen(paul, id)).toMatchObject({ title: 'Only the text', folderId: before!.folderId, visibility: before!.visibility })
      expect(await offAndOn(m, id)).toMatchObject({ pending: 0, quarantined: refusedFolders })
      expect(m.team.unclear()).toEqual([])
      expect(await seen(paul, id)).toMatchObject({ visibility: 'shared', folderId: what === 'taken out' ? null : what === 'moved' ? other : sales })
      if (what !== 'shared again') expect(await seen(ana, id)).toBeNull()
    })

  it('taken out, and the server had it although the answer got lost: nothing is open any more', async () => {
    let { m, id } = await own()
    await waits(m, 'answer lost', () => m.store.removeFromFolder(sales, id))
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(paul, id)).toMatchObject({ folderId: null })
  })

  it.each(['moved by hand here', 'taken out on another Mac'])('taken out while it waited at the update, then %s: nothing is open any more', async (then) => {
    let { m, id } = await own()
    const second = await mac(today, paul)
    await waits(m, 'built', () => m.store.removeFromFolder(sales, id))
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 1 })
    if (then === 'moved by hand here') m.store.addToFolder(other, id)
    else { await sync(second); second.store.removeFromFolder(sales, id); await sync(second) }
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(paul, id)).toMatchObject({ visibility: 'shared', folderId: then === 'moved by hand here' ? other : null })
  })

  it('taken out while signed out: kept, counted, and shared by hand not in the old folder', async () => {
    let { m, id } = await own()
    await m.team.disconnect()
    m.store.removeFromFolder(sales, id)
    m = start(m)
    await signIn(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 1 + refusedFolders })
    expect(m.team.unclear()).toMatchObject([{ meetingId: id, here: { folderId: null }, server: { folderId: sales } }])
    expect(await offAndOn(m, id)).toMatchObject({ quarantined: refusedFolders })
    expect(await seen(paul, id)).toMatchObject({ visibility: 'shared', folderId: null })
  })

  it.each(forms)('only a title waits, %s: it goes, and nothing stays counted', async (form) => {
    let { m, id } = await own()
    await waits(m, form, () => title(m, id, 'Typed before the update'))
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(ana, id)).toMatchObject({ title: 'Typed before the update', folderId: sales, visibility: 'shared', deletedAt: null })
    // the folder is agreed again: one chosen on another Mac later arrives
    const second = await mac(today, paul)
    second.store.removeFromFolder(sales, id)
    second.store.addToFolder(other, id)
    await sync(second); await sync(m)
    expect(m.store.db.prepare('SELECT 1 FROM folder_meetings WHERE folder_id = ? AND meeting_id = ?').get(other, id)).toBeDefined()
  })

  it.each(forms)('a restore, %s: it goes, and the trash takes nothing later', async (form) => {
    let { m, id } = await own()
    const t = m.store.createTask({ meetingId: id, text: 'Own task' }).id
    m.store.trashMeeting(id)
    await sync(m)
    await waits(m, form, () => m.store.restoreMeeting(id))
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(here(m, id)).toMatchObject({ trashed: 0 })
    await purge(today, m)
    await sync(m)
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null })
    expect(await task(paul, t)).toMatchObject({ deletedAt: null })
  })

  it.each(forms.flatMap((form) => ['taken back', 'deleted', 'deleted after a title'].map((what) => [what, form] as const)))('%s, %s: it goes', async (what, form) => {
    let { m, id } = await own()
    await waits(m, form, async () => {
      if (what === 'taken back') return m.team.setMeetingVisibility(id, 'private')
      if (what === 'deleted after a title') { title(m, id, 'Typed first'); await m.team.syncNow() }
      m.store.trashMeeting(id)
    })
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(paul, id)).toMatchObject(what === 'taken back' ? { visibility: 'private' } : { deletedAt: expect.any(String) })
  })

  it.each(['not built', 'built'] as const)('deleted here, %s, while a title changed elsewhere: still deleted', async (form) => {
    let { m, id } = await own()
    const theirs = await mac(today, ana)
    await waits(m, form, () => m.store.trashMeeting(id))
    title(theirs, id, 'Ana was faster')
    await sync(theirs)
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(paul, id)).toMatchObject({ title: 'Ana was faster', deletedAt: expect.any(String) })
  })

  it('shared again by hand after the update, while another Mac changed the title: it goes through the conflict', async () => {
    let { m, id } = await own()
    const second = await mac(today, paul)
    await visible(m, id, 'private')
    m.store.removeFromFolder(sales, id)
    m = start(m)
    await sync(second)
    title(second, id, 'From my other Mac')
    m.net.down = true
    await m.team.setMeetingVisibility(id, 'shared')
    await sync(second)
    m.net.down = false
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(paul, id)).toMatchObject({ title: 'From my other Mac', visibility: 'shared', folderId: null })
  })

  // ---------- what another Mac of the owner decided ----------
  it.each(forms.flatMap((form) => ['taken back', 'deleted', 'taken out', 'moved'].flatMap((what) => ['before', 'after'].map((read) => [what, form, read] as const)))
    // typed after it read that, and the server had it: the version before undid it, not the update
    .filter(([, form, read]) => form !== 'answer lost' || read === 'before'))(
    '%s on another Mac, a title waits here, %s, typed %s this Mac read that: nothing is undone', async (what, form, read) => {
      const { m, id } = await own(today)
      let second = await mac(old, paul)
      const there = async () => {
        await sync(m)
        if (what === 'taken back') await m.team.setMeetingVisibility(id, 'private')
        else if (what === 'deleted') m.store.trashMeeting(id)
        else m.store.removeFromFolder(sales, id)
        if (what === 'moved') m.store.addToFolder(other, id)
        await sync(m)
      }
      if (read === 'after') { await there(); await sync(second) }
      await waits(second, form, () => title(second, id, 'Typed before the update'))
      if (read === 'before') await there()
      const { visibility, folderId, deletedAt } = (await seen(paul, id))!
      const s = await sync(second = start(second))
      expect(await seen(paul, id)).toMatchObject({ visibility, folderId, deletedAt: deletedAt && expect.any(String) })
      if (what !== 'deleted') expect(await seen(ana, id)).toBeNull()
      expect(s.pending).toBe(0)
      // once the server had it as it is here, the other decision is the later one. Else nobody knows whether the person wants it as this Mac shows it: counted
      if (what !== 'deleted') expect(second.team.unclear()).toHaveLength(form === 'answer lost' ? 0 : 1)
      else if (read === 'before') {
        expect(second.team.unclear()).toMatchObject([{ meetingId: id, here: { deleted: false }, server: { deleted: true } }])
        expect(here(second, id)).toMatchObject({ trashed: 0 })
      }
    })

  it.each((['not built', 'built'] as const).flatMap((form) => ['not read', 'read'].map((read) => [form, read] as const)))(
    'brought back on another Mac, in the trash here with a title waiting, %s, %s here: it stays, also when the trash empties', async (form, read) => {
      const { m, id } = await own(today)
      const t = m.store.createTask({ meetingId: id, text: 'Own task' }).id
      await sync(m)
      let second = await mac(old, paul)
      second.store.trashMeeting(id)
      await sync(second); await sync(m)
      const back = async () => { m.store.restoreMeeting(id); await sync(m) }
      if (read === 'read') { await back(); await sync(second) }
      await sync(second)
      await waits(second, form, () => title(second, id, 'Typed in the trash'))
      if (read === 'not read') await back()
      second = start(second)
      expect(await sync(second)).toMatchObject({ pending: 0, quarantined: 1 })
      expect(await seen(paul, id)).toMatchObject({ deletedAt: null, folderId: sales })
      expect(second.team.unclear()).toMatchObject([{ meetingId: id, here: { deleted: true }, server: { deleted: false } }])
      await purge(today, second)
      expect(second.store.meeting(id)).toBeUndefined()
      expect(await sync(second)).toMatchObject({ pending: 0, quarantined: 1 })
      expect(await seen(paul, id)).toMatchObject({ deletedAt: null })
      expect(await task(paul, t)).toMatchObject({ deletedAt: null })
    })

  it('deleted on another Mac and read here, signed out at the update, brought back there: it stays', async () => {
    const { m, id } = await own(today)
    let second = await mac(old, paul)
    m.store.trashMeeting(id)
    await sync(m); await sync(second)
    expect(here(second, id)).toMatchObject({ trashed: 1 })
    await second.team.disconnect()
    // read in the same millisecond in which that sync ended
    second.store.db.prepare('UPDATE sync_state SET last_synced_at = (SELECT trashed_at FROM meetings WHERE id = ?)').run(id)
    second = start(second)
    title(second, id, 'Typed in the trash')
    m.store.restoreMeeting(id)
    await sync(m)
    await signIn(second)
    expect((await sync(second)).pending).toBe(0)
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null, folderId: sales })
    expect(second.team.unclear()).toMatchObject([{ meetingId: id, here: { deleted: true }, server: { deleted: false } }])
  })

  it('deleted by hand while signed out: nothing shows that it was done here, so it is kept and counted, and goes when done again', async () => {
    let { m, id } = await own()
    await m.team.disconnect()
    m.store.trashMeeting(id)
    m = start(m)
    await signIn(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 1 + refusedFolders })
    expect(m.team.unclear()).toMatchObject([{ meetingId: id, here: { deleted: true }, server: { deleted: false } }])
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null })
    m.store.restoreMeeting(id)
    await sync(m)
    m.store.trashMeeting(id)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: refusedFolders })
    expect(await seen(paul, id)).toMatchObject({ deletedAt: expect.any(String) })
  })

  it('private here at the update, shared in another folder on another Mac later: this Mac sends nothing', async () => {
    let { m, id } = await own()
    const second = await mac(today, paul)
    await visible(m, id, 'private')
    m = start(m)
    await sync(m); await sync(second)
    await visible(second, id, 'private')
    second.store.removeFromFolder(sales, id)
    second.store.addToFolder(other, id)
    await visible(second, id, 'shared')
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(paul, id)).toMatchObject({ visibility: 'shared', folderId: other })
  })

  // ---------- someone else's meeting ----------
  it.each(['not built', 'built'] as const)('the list of someone else\'s meeting, %s: not sent, kept as the person set it; the same list is nothing open', async (form) => {
    const { id } = await hers()
    let theirs = await mac(old, ana)
    await waits(theirs, form, () => people(theirs, id, [as(vera), as(paul)]))
    theirs = start(theirs)
    expect(await sync(theirs)).toMatchObject({ pending: 0, quarantined: 1 })
    expect(await seen(vera, id)).toMatchObject({ attendees: [as(ivo), as(vera)] })
    expect(theirs.team.unclear()).toMatchObject([{ meetingId: id, here: { attendees: [as(vera), as(paul)] }, server: null }])
    // gone here: no list of it stays behind
    theirs.store.deleteMeeting(id)
    expect(theirs.team.unclear()).toEqual([])
    let invited = await mac(old, ivo)
    await waits(invited, form, () => title(invited, id, 'Typed before the update'))
    invited = start(invited)
    expect(await sync(invited)).toMatchObject({ pending: 0, quarantined: 0 })
    expect(await seen(vera, id)).toMatchObject({ title: 'Typed before the update', attendees: [as(ivo), as(vera)] })
  })

  it('the title of someone else\'s meeting typed while signed out: not sent along with a later change, kept', async () => {
    const { id } = await hers()
    let theirs = await mac(old, ana)
    const before = (await seen(vera, id))!.title
    await theirs.team.disconnect()
    title(theirs, id, 'Typed while signed out')
    theirs = start(theirs)
    await signIn(theirs)
    people(theirs, id, [as(vera), as(paul)])
    expect((await sync(theirs)).pending).toBe(0)
    expect(await seen(vera, id)).toMatchObject({ title: before, attendees: [as(vera), as(paul)] })
    expect(theirs.team.unclear()).toMatchObject([{ meetingId: id, here: { title: 'Typed while signed out' } }])
  })

  it.each([['writes in the folder', 'not sent'], ['only invited', 'not sent'], ['only invited', 'the meeting refused, the tasks not sent'], ['writes in the folder', 'the meeting sent, the tasks not']])(
    'someone else\'s meeting gone for good before the update (%s, %s): nothing of it is deleted on the server', async (who, sent) => {
      const { m: veras, id, t } = await hers()
      let theirs = await mac(old, who === 'only invited' ? ivo : ana)
      expect(theirs.store.task(t)).toBeDefined()
      theirs.net.down = sent === 'not sent'
      theirs.net.tasksLost = sent !== 'not sent'
      theirs.store.trashMeeting(id)
      await purge(old, theirs)
      expect(theirs.store.meeting(id)).toBeUndefined()
      await theirs.team.syncNow()
      if (sent === 'the meeting sent, the tasks not') {
        // the version before already deleted it; Vera brings it back
        expect(await seen(vera, id)).toMatchObject({ deletedAt: expect.any(String) })
        await sync(veras); veras.store.restoreMeeting(id); await sync(veras)
      }
      theirs = start(theirs)
      expect(await sync(theirs)).toMatchObject({ pending: 0, quarantined: sent === 'the meeting sent, the tasks not' ? 1 : 2 })
      expect(await seen(vera, id)).toMatchObject({ deletedAt: null })
      expect(await task(vera, t)).toMatchObject({ deletedAt: null })
      expect(theirs.team.unclear().filter((x) => x.taskId)).toMatchObject([{ taskId: t, meetingId: sent === 'the meeting sent, the tasks not' ? null : id, here: { deleted: true } }])
      theirs = start(theirs)
      expect(await sync(theirs)).toMatchObject({ pending: 0, quarantined: sent === 'the meeting sent, the tasks not' ? 1 : 2 })
    })

  it('an own meeting gone for good before the update goes with its tasks once an older try proves it is the own one, and is kept otherwise', async () => {
    let { m, id } = await own()
    const plain = recorded(m, [], `plain-${n}`)
    m.store.addToFolder(sales, plain)
    await visible(m, plain, 'shared')
    const tasks = [id, plain].map((x) => m.store.createTask({ meetingId: x, text: 'Own task' }).id)
    await sync(m)
    m.net.down = true
    m.store.trashMeeting(id)
    await m.team.syncNow()
    m.store.deleteMeeting(id)
    m.store.deleteMeeting(plain)
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 2 })
    expect(await seen(paul, id)).toMatchObject({ deletedAt: expect.any(String) })
    expect(await task(paul, tasks[0])).toMatchObject({ deletedAt: expect.any(String) })
    expect(await seen(paul, plain)).toMatchObject({ deletedAt: null })
    expect(await task(paul, tasks[1])).toMatchObject({ deletedAt: null })
    // after the update the owner is known again
    const fresh = recorded(m, [], `fresh-${n}`)
    await visible(m, fresh, 'shared')
    m.net.down = true
    m.store.deleteMeeting(fresh)
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 2 })
    expect(await seen(paul, fresh)).toMatchObject({ deletedAt: expect.any(String) })
  })

  it.each(['at once', 'after its first folder refused it'])('a second recording merged into another one %s, gone for good before the update: the one on the server and its tasks stay', async (when) => {
    const { m: first, id } = await own(today)
    let m = await mac(old, paul)
    const copy = recorded(m, [as(vera)], `own-${n}`), refused = when === 'at once' ? 0 : 1
    if (refused) {
      m.store.addToFolder(closed, copy)
      expect(await visible(m, copy, 'shared')).toMatchObject({ quarantined: 1 })
      m.store.removeFromFolder(closed, copy)
    }
    await visible(m, copy, 'shared')
    const t = m.store.createTask({ meetingId: copy, text: 'Call back' }).id
    await sync(m)
    m.net.down = true
    title(m, copy, 'Typed before the update')
    await m.team.syncNow()
    m.store.deleteMeeting(copy)
    m = start(m)
    expect(await sync(m)).toMatchObject({ pending: 0, quarantined: 2 + refused })
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null })
    expect(await task(paul, t)).toMatchObject({ deletedAt: null })
    first.net.down = true
  })

  it('tasks deleted by hand before the update go, in someone else\'s meeting too', async () => {
    const { m: veras, id, t } = await hers()
    const second = veras.store.createTask({ meetingId: id, text: 'Book a room' }).id
    await sync(veras)
    let theirs = await mac(old, ana)
    theirs.net.down = true
    for (const x of [t, second]) theirs.store.deleteTask(x)
    theirs.store.eraseTrashedTasks()
    title(theirs, id, 'Typed after that')
    theirs = start(theirs)
    expect(await sync(theirs)).toMatchObject({ pending: 0, quarantined: 0 })
    for (const x of [t, second]) expect(await task(vera, x)).toMatchObject({ deletedAt: expect.any(String) })
  })

  it('a task deleted by hand, and a moment later someone else\'s meeting without tasks gone for good: the task goes, the meeting stays', async () => {
    const { m: veras, t } = await hers(), bare = recorded(veras, [as(vera)], `bare-${n}`)
    veras.store.addToFolder(sales, bare)
    await visible(veras, bare, 'shared')
    let theirs = await mac(old, ana)
    theirs.net.down = true
    theirs.store.deleteTask(t)
    theirs.store.eraseTrashedTasks()
    await new Promise((r) => setTimeout(r, 20))
    theirs.store.deleteMeeting(bare)
    theirs = start(theirs)
    expect(await sync(theirs)).toMatchObject({ pending: 0, quarantined: 1 })
    expect(await task(vera, t)).toMatchObject({ deletedAt: expect.any(String) })
    expect(await seen(vera, bare)).toMatchObject({ deletedAt: null })
  })

  // ---------- the step itself ----------
  /** a database with all of it waiting, closed */
  async function full() {
    const { id: foreign } = await hers()
    let m = (await own()).m
    const ids = ['taken out', 'private', 'trashed', 'quiet'].map((x) => recorded(m, [as(vera)], `${x}-${n}`))
    for (const id of ids) { m.store.addToFolder(sales, id); await visible(m, id, 'shared') }
    m.store.createTask({ meetingId: ids[0], text: 'Own task' })
    await visible(m, ids[1], 'private')
    await sync(m)
    m.net.down = true
    m.store.removeFromFolder(sales, ids[0])
    await m.team.syncNow()
    m.store.trashMeeting(ids[2])
    m.store.deleteMeeting(foreign)
    close(m)
    return { m, ids }
  }
  const rows = (db: DatabaseSync, sql: string) => JSON.stringify(db.prepare(sql).all())
  const state = (file: string) => {
    const db = new DatabaseSync(file)
    try { return [rows(db, 'SELECT id, synced_fields, attendees_edited FROM meetings ORDER BY id'), rows(db, 'SELECT seq, mutation_id, entity_type, entity_id, payload_json, base_version, quarantined_reason FROM sync_queue ORDER BY seq')] } finally { db.close() }
  }
  const copy = (from: string, to: string) => { for (const x of ['', '-wal']) if (existsSync(from + x)) copyFileSync(from + x, to + x); return to }

  it('stopped at any statement and started again: the same as in one go, and a third start changes nothing', async () => {
    const { m } = await full(), file = join(m.dir, 'yogurt.db'), dir = mkdtempSync(join(tmpdir(), 'mb-stop-'))
    const once = copy(file, join(dir, 'once.db'))
    openStore(once).close()
    const want = state(once)
    expect(want[1]).toContain('update:unclear')
    openStore(once).close()
    expect(state(once)).toEqual(want)
    // earlier builds of this part: one that ended right after adding the columns, and one that got through without leaving the mark
    const columns = copy(file, join(dir, 'columns.db')), edit = (f: string, sql: string) => { const db = new DatabaseSync(f); db.exec(sql); db.close() }
    edit(columns, 'ALTER TABLE meetings ADD COLUMN attendees_edited TEXT; ALTER TABLE meetings ADD COLUMN synced_fields TEXT')
    edit(once, 'ALTER TABLE sync_state DROP COLUMN agreed_on_update')
    for (const f of [columns, once]) { openStore(f).close(); expect(state(f)).toEqual(want) }
    // what a crash leaves: the files as they are on the disk before each statement of the step
    const db = new DatabaseSync(copy(file, join(dir, 'live.db'))), stops: string[] = []
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
    const stop = () => { mkdirSync(join(dir, String(stops.length))); stops.push(copy(join(dir, 'live.db'), join(dir, String(stops.length), 'yogurt.db'))) }
    teamSyncTables(new Proxy(db, { get: (x, key) => { const f = Reflect.get(x, key); return typeof f !== 'function' ? f : (...a: unknown[]) => { if (key === 'exec' || key === 'prepare') stop(); return f.apply(x, a) } } }))
    stop()
    db.close()
    expect(stops.length).toBeGreaterThan(20)
    for (const s of stops) { openStore(s).close(); expect(state(s)).toEqual(want) }
  }, 60_000)

  it('failing on the way: the database is as before, and the version before still opens it', async () => {
    const { m } = await full(), file = join(m.dir, 'yogurt.db')
    const all = () => { const db = new DatabaseSync(file); try { return [rows(db, 'SELECT * FROM meetings ORDER BY id'), rows(db, 'SELECT * FROM sync_queue ORDER BY seq')] } finally { db.close() } }
    const poison = (sql: string) => { const db = new DatabaseSync(file); db.exec(sql); db.close() }
    const before = all()
    poison("CREATE TRIGGER stop_here BEFORE UPDATE OF quarantined_reason ON sync_queue WHEN NEW.entity_type = 'task' BEGIN SELECT RAISE(ABORT, 'disk full'); END")
    expect(() => openStore(file)).toThrow('disk full')
    expect(all()).toEqual(before)
    old.openStore(file).close()
    poison('DROP TRIGGER stop_here')
    openStore(file).close()
    expect(all()[1]).toContain('update:unclear')
  })
})
