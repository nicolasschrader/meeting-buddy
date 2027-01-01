import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { deleteMeeting } from '../src/main/deleteMeeting'
import { openStore, type Store } from '../src/main/store'
import type { Fetch } from '../src/main/teamSync/client'
import { createTeamSync, type TeamSync } from '../src/main/teamSync/engine'
import { emptyTrash, purgeTrash } from '../src/main/trash'
import { TRASH_DAYS } from '../src/shared/trash'

// What a change on a Mac does to the rights on a meeting (D-17 in PLAN.md): Macs against the team server's own code, in this process
const server = join(__dirname, '../../server')
type User = { id: string; email: string; name: string }
type Meeting = { id: string; title: string; folderId: string | null; visibility: string; attendees: unknown[]; deletedAt: string | null; version: number }
type Harness = {
  app: { request(path: string, init: RequestInit): Promise<Response> }; close(): Promise<void>; user(name: string): Promise<User>
  team(owner: User, members: Array<[User, string]>): Promise<string>; repo: { getMeeting(ctx: object, id: string): Promise<Meeting | null>; getTask(ctx: object, id: string): Promise<{ text: string; deletedAt: string | null } | null> }
  call(method: string, path: string, init: object): Promise<{ status: number; json: any }>
}
type Person = { name: string; email: string | null }
type Mac = { store: Store; team: TeamSync; user: User; dir: string; net: { down: boolean } }
const at = Date.parse('2026-12-16T09:00:00.000Z'), EVENT = 'event@calendar'
const as = (u: User): Person => ({ name: u.name, email: u.email })

describe.runIf(existsSync(join(server, 'node_modules/@electric-sql/pglite'))).each(['memory', 'postgres'])('rights on a meeting after a change on a Mac [%s]', (kind) => {
  let h: Harness, org: string, sales: string, vera: User, paul: User, ana: User, ivo: User, n = 0
  const macs: Mac[] = [], dirs: string[] = []
  beforeAll(async () => {
    const path = join(server, 'test/harness.ts')
    h = await (await import(/* @vite-ignore */ path) as { harness(kind: string): Promise<Harness> }).harness(kind)
  }, 30_000)
  afterAll(() => h.close())
  afterEach(() => {
    for (const m of macs.splice(0)) { m.team.stop(); m.store.close() }
    dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
  })

  const allowed = async (method: string, path: string, body?: object) => expect((await h.call(method, path, { as: vera, org, body })).status).toBeLessThan(300)
  const member = (u: User, role: string, folder = sales) => allowed('POST', `/v1/folders/${folder}/members`, { email: u.email, role })
  const out = (u: User) => allowed('DELETE', `/v1/folders/${sales}/members/${u.id}`)
  /** the meeting as an account reads it, null when it may not */
  const seen = (u: User, id: string) => h.repo.getMeeting({ userId: u.id, orgId: org, orgRole: 'editor' }, id)
  const task = (u: User, id: string) => h.repo.getTask({ userId: u.id, orgId: org, orgRole: 'editor' }, id)
  function connector(user: User, net: Mac['net']): Fetch {
    return (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://team.example.com', '')
      if (net.down) throw new Error('offline')
      if (path === '/api/auth/get-session') return new Response(JSON.stringify({ user }))
      if (path.startsWith('/v1/events')) return new Promise<Response>((_, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))))
      return h.app.request(path, init)
    }) as Fetch
  }
  function open(user: User, dir: string): Mac {
    const store = openStore(join(dir, 'yogurt.db')), net = { down: false }
    const team = createTeamSync({ store, fetch: connector(user, net), seal: (x) => x, open: (x) => x, openExternal: () => undefined })
    macs.push({ store, team, user, dir, net })
    return macs.at(-1)!
  }
  const signIn = async (m: Mac) => { expect(await m.team.connectWithToken({ serverUrl: 'https://team.example.com', token: `session:${m.user.id}`, orgId: org })).toMatchObject({ orgId: org, error: null }) }
  const mac = async (user: User) => { const dir = mkdtempSync(join(tmpdir(), 'mb-rights-')); dirs.push(dir); const m = open(user, dir); await signIn(m); return m }
  const recorded = (m: Mac, people: Person[], event = EVENT) =>
    m.store.createMeeting({ title: `Call of ${m.user.name}`, startedAt: at, endedAt: at + 1_800_000, eventId: event, app: null, attendees: people, state: 'done' }).id
  const share = async (m: Mac, id: string, folder?: string) => {
    if (folder) m.store.addToFolder(folder, id)
    expect(await m.team.setMeetingVisibility(id, 'shared')).toMatchObject({ ok: true })
    await m.team.syncNow()
  }
  const retitle = async (m: Mac, id: string, title: string) => { m.store.updateMeeting(id, { title }); await m.team.syncNow(); return m.team.syncNow() }
  /** as the person sets it in the window (setAttendees in meeting.ts); without keepAttendees it is the app's own doing (callNames) */
  const invites = (m: Mac, id: string, attendees: Person[]) => m.store.updateMeeting(id, { attendees, keepAttendees: true })

  beforeEach(async () => {
    n += 1
    ;[vera, paul, ana, ivo] = [await h.user(`Vera${kind}${n}`), await h.user(`Paul${kind}${n}`), await h.user(`Ana${kind}${n}`), await h.user(`Ivo${kind}${n}`)]
    org = await h.team(vera, [[paul, 'editor'], [ana, 'editor'], [ivo, 'editor']])
    sales = `sales-${kind}-${n}`
    expect((await h.call('POST', '/v1/sync/push', { as: vera, org, body: { mutations: [{ mutationId: sales, type: 'folder', id: sales, data: { name: 'Sales', isShared: true } }] } })).json.results[0]).toMatchObject({ status: 'ok' })
    await member(ana, 'editor')
  })

  /** Vera shares her recording of the event in Sales with Paul on it; `who` recorded it too, with Ivo on the list: merged */
  async function merged(who: User) {
    const hers = await mac(vera), id = recorded(hers, [as(paul), as(vera)])
    await share(hers, id, sales)
    const m = await mac(who), copy = recorded(m, [as(vera), { ...as(paul), name: 'Paulchen' }, as(ivo)])
    await share(m, copy, m.store.folder(sales) ? sales : undefined)
    expect(m.store.db.prepare('SELECT canonical_server_id AS id FROM meetings WHERE id = ?').get(copy)).toEqual({ id })
    const before = (await seen(vera, id))!
    expect(before).toMatchObject({ title: `Call of ${vera.name}`, attendees: [as(paul), as(vera)], folderId: sales })
    return { hers, id, m, copy, before }
  }

  it('merged with another list, only invited: the title is saved, the list stays, nobody is invited', async () => {
    const { id, m, copy, before } = await merged(paul)
    expect(await retitle(m, copy, 'Quarter plan')).toMatchObject({ quarantined: 0, pending: 0 })
    expect(await seen(vera, id)).toMatchObject({ title: 'Quarter plan', attendees: before.attendees, folderId: sales })
    expect(await seen(ivo, id)).toBeNull()
  })

  it('merged with another list, writes in the folder: the title invites nobody either', async () => {
    const { id, m, copy, before } = await merged(ana)
    await retitle(m, copy, 'Quarter plan')
    expect(await seen(vera, id)).toMatchObject({ title: 'Quarter plan', attendees: before.attendees })
    expect(await seen(ivo, id)).toBeNull()
    // a person added here later is added to her list, not to the one this Mac had
    expect(m.store.meeting(copy)?.attendees.map((p) => p.email)).toEqual([paul.email, vera.email])
  })

  it('names the app adds to someone else\'s meeting, and signing in again, send nothing; what the person adds goes', async () => {
    const { id, m, copy, before } = await merged(ana)
    m.store.updateMeeting(copy, { attendees: [as(vera), as(ivo), { name: 'Heard in the call', email: null }] })
    await m.team.syncNow()
    await m.team.disconnect()
    await signIn(m)
    expect(await seen(vera, id)).toEqual(before)
    invites(m, copy, [as(paul), as(vera), as(ivo)])
    await m.team.syncNow()
    expect(await seen(ivo, id)).toMatchObject({ title: before.title, attendees: [as(paul), as(vera), as(ivo)] })
  })

  it('a list the server refuses does not hold back the text, now or later, and is counted once', async () => {
    const { id, m, copy, before } = await merged(paul)
    invites(m, copy, [as(paul), as(ivo)])
    expect(await retitle(m, copy, 'First')).toMatchObject({ quarantined: 1, pending: 0 })
    expect(await seen(vera, id)).toMatchObject({ title: 'First', attendees: before.attendees })
    expect(await retitle(m, copy, 'Second')).toMatchObject({ quarantined: 1, pending: 0 })
    expect(await seen(vera, id)).toMatchObject({ title: 'Second', attendees: before.attendees })
    expect(await seen(ivo, id)).toBeNull()
  })

  /** Paul's own meeting in Sales */
  async function own() {
    await member(paul, 'editor')
    const m = await mac(paul), id = recorded(m, [as(vera)], `own-${EVENT}`)
    await share(m, id, sales)
    expect(await seen(ana, id)).toMatchObject({ folderId: sales, visibility: 'shared' })
    return { m, id }
  }

  it('a Mac without the folder leaves the meeting in it: new, signed in again, and when the folder comes later', async () => {
    const { id } = await own()
    await out(paul)
    const second = await mac(paul)
    expect(second.store.folder(sales)).toBeUndefined()
    await retitle(second, id, 'From the new Mac')
    expect(await seen(ana, id)).toMatchObject({ title: 'From the new Mac', folderId: sales })
    await second.team.disconnect()
    await signIn(second)
    expect(await seen(ana, id)).toMatchObject({ folderId: sales })
    await member(paul, 'editor')
    await second.team.syncNow()
    expect(second.store.folder(sales)).toBeDefined()
    await retitle(second, id, 'Folder is here now')
    expect(await seen(ana, id)).toMatchObject({ title: 'Folder is here now', folderId: sales })
  })

  it.each(['deleted', 'no longer shared'])('the folder is %s here: the meeting neither leaves it nor shows in another one', async (how) => {
    const { m, id } = await own()
    const other = m.store.createFolder('Other')
    await m.team.setFolderSharing(other.id, { isShared: true })
    m.store.addToFolder(other.id, id)
    await m.team.syncNow()
    if (how === 'deleted') m.store.deleteFolder(sales)
    else await m.team.setFolderSharing(sales, { isShared: false })
    await retitle(m, id, 'Still there')
    expect(await seen(paul, id)).toMatchObject({ title: 'Still there', folderId: sales })
  })

  it('what another device took back stays private when the text changes here', async () => {
    const { m, id } = await own()
    const second = await mac(paul)
    await m.team.setMeetingVisibility(id, 'private')
    await m.team.syncNow()
    await second.team.syncNow()
    await retitle(second, id, 'Mine alone')
    expect(await seen(paul, id)).toMatchObject({ title: 'Mine alone', visibility: 'private' })
    expect(await seen(vera, id)).toBeNull()
    // shared again here by hand: that goes, also when it is switched off and on before anything could be sent
    second.net.down = true
    await retitle(second, id, 'Typed offline')
    await second.team.setMeetingVisibility(id, 'private')
    await share(second, id)
    second.net.down = false
    second.store.db.prepare('UPDATE sync_queue SET next_retry_at = 0').run()
    await second.team.syncNow()
    expect(await seen(ana, id)).toMatchObject({ visibility: 'shared', folderId: sales })
  })

  it('what another device deleted stays deleted when the text changes here, until it is restored here', async () => {
    const { m, id } = await own()
    const second = await mac(paul)
    m.store.trashMeeting(id)
    await m.team.syncNow()
    await retitle(second, id, 'Typed before I knew')
    await retitle(second, id, 'And again')
    expect(await seen(paul, id)).toMatchObject({ deletedAt: expect.any(String) })
    second.store.restoreMeeting(id)
    await second.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null, folderId: sales })
    // nothing typed in between: deleted there, seen here, restored here
    await m.team.syncNow()
    m.store.restoreMeeting(id)
    await m.team.syncNow()
    second.store.trashMeeting(id)
    await second.team.syncNow()
    await m.team.syncNow()
    expect(m.store.trashed().map((x) => x.id)).toEqual([id])
    m.store.restoreMeeting(id)
    await m.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null })
  })

  it('the owner\'s own changes go: out of the folder, into another, back, deleted, restored', async () => {
    const { m, id } = await own()
    const other = m.store.createFolder('Other')
    await m.team.setFolderSharing(other.id, { isShared: true })
    m.store.removeFromFolder(sales, id)
    await m.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ folderId: null, visibility: 'shared' })
    m.store.addToFolder(other.id, id)
    await m.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ folderId: other.id })
    m.store.removeFromFolder(other.id, id)
    m.store.addToFolder(sales, id)
    invites(m, id, [as(vera), as(ivo)])
    m.store.trashMeeting(id)
    await m.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ folderId: sales, deletedAt: expect.any(String) })
    m.store.restoreMeeting(id)
    await m.team.syncNow()
    expect(await seen(ivo, id)).toMatchObject({ folderId: sales, deletedAt: null, attendees: [as(vera), as(ivo)] })
  })

  it('taken back, then shared again without a role in the folder: in there, or not when it was taken out meanwhile', async () => {
    const { m, id } = await own()
    await out(paul)
    const second = await mac(paul)
    await second.team.setMeetingVisibility(id, 'private')
    await second.team.syncNow()
    expect(await seen(ana, id)).toBeNull()
    await share(second, id)
    expect(await seen(ana, id)).toMatchObject({ folderId: sales, visibility: 'shared' })
    await m.team.syncNow()
    await m.team.setMeetingVisibility(id, 'private')
    await m.team.syncNow()
    await m.team.disconnect()
    m.store.removeFromFolder(sales, id)
    await signIn(m)
    await share(m, id)
    expect(await seen(paul, id)).toMatchObject({ folderId: null, visibility: 'shared' })
    expect(await seen(ana, id)).toBeNull()
  })

  it('the owner\'s change to the rights survives a text changed elsewhere at the same time', async () => {
    const { m, id } = await own()
    const hers = await mac(ana)
    await retitle(hers, id, 'Ana was faster')
    m.store.removeFromFolder(sales, id)
    await m.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ title: 'Ana was faster', folderId: null })
    // the same while it is private and nothing waits to go: what comes in doesn't put it back
    m.store.addToFolder(sales, id)
    await m.team.syncNow()
    const second = await mac(paul)
    await m.team.setMeetingVisibility(id, 'private')
    await m.team.syncNow()
    await second.team.syncNow()
    m.store.removeFromFolder(sales, id)
    await retitle(second, id, 'From my other Mac')
    await m.team.syncNow()
    expect(m.store.meeting(id)?.title).toBe('From my other Mac')
    await share(m, id)
    expect(await seen(paul, id)).toMatchObject({ folderId: null, visibility: 'shared' })
  })

  it('a move the server refuses holds back neither the text nor the list', async () => {
    const { m, id } = await own()
    const closed = `closed-${kind}-${n}`
    await h.call('POST', '/v1/sync/push', { as: vera, org, body: { mutations: [{ mutationId: closed, type: 'folder', id: closed, data: { name: 'Closed', isShared: true } }] } })
    await member(paul, 'viewer', closed)
    await m.team.syncNow()
    m.store.removeFromFolder(sales, id)
    m.store.addToFolder(closed, id)
    invites(m, id, [as(vera), as(ivo)])
    expect(await retitle(m, id, 'Text first')).toMatchObject({ quarantined: 1, pending: 0 })
    expect(await seen(paul, id)).toMatchObject({ title: 'Text first', folderId: sales })
    // only the refused part is given up, not what was changed beside it
    expect(await seen(ivo, id)).toMatchObject({ attendees: [as(vera), as(ivo)] })
  })

  /** Paul's meeting of Sales, put in Closed on his Mac, where he may only read, and refused there */
  async function refused(moved: 'while private' | 'while shared') {
    const { m, id } = await own(), other = await mac(paul)
    const closed = `closed-${kind}-${n}`
    await h.call('POST', '/v1/sync/push', { as: vera, org, body: { mutations: [{ mutationId: closed, type: 'folder', id: closed, data: { name: 'Closed', isShared: true } }] } })
    await member(paul, 'viewer', closed)
    await m.team.syncNow()
    const again = async () => { await m.team.setMeetingVisibility(id, 'private'); await m.team.syncNow(); await share(m, id); return m.team.syncNow() }
    if (moved === 'while private') { await m.team.setMeetingVisibility(id, 'private'); await m.team.syncNow() }
    m.store.removeFromFolder(sales, id)
    m.store.addToFolder(closed, id)
    if (moved === 'while private') await share(m, id)
    expect(await m.team.syncNow()).toMatchObject({ quarantined: 1, pending: 0 })
    expect(await seen(paul, id)).toMatchObject({ folderId: sales, visibility: moved === 'while private' ? 'private' : 'shared' })
    return { m, id, closed, again, other }
  }

  it.each(['while private', 'while shared'] as const)('moved %s and refused: shared again by hand it never opens in the old folder, and goes once the new one takes it', async (moved) => {
    const { m, id, closed, again, other } = await refused(moved)
    expect(await again()).toMatchObject({ quarantined: 2, pending: 0 })
    expect(await seen(paul, id)).toMatchObject({ visibility: 'private' })
    expect(await seen(ana, id)).toBeNull()
    await retitle(m, id, 'Only the text')
    expect(await seen(paul, id)).toMatchObject({ title: 'Only the text', visibility: 'private' })
    // what comes in from another Mac does not make the old folder the right one
    await other.team.syncNow()
    await retitle(other, id, 'From my other Mac')
    await m.team.syncNow()
    expect(m.store.meeting(id)?.title).toBe('From my other Mac')
    await again()
    expect(await seen(paul, id)).toMatchObject({ visibility: 'private' })
    expect(await seen(ana, id)).toBeNull()
    expect((await h.call('PATCH', `/v1/folders/${closed}/members/${paul.id}`, { as: vera, org, body: { role: 'editor' } })).status).toBeLessThan(300)
    await again()
    expect(await seen(paul, id)).toMatchObject({ visibility: 'shared', folderId: closed })
  })

  it('moved and refused, then the new folder is gone here: shared in no folder, as this Mac shows it, not in the old one', async () => {
    const gone = await refused('while private')
    gone.m.store.deleteFolder(gone.closed)
    await gone.again()
    expect(await seen(paul, gone.id)).toMatchObject({ visibility: 'shared', folderId: null })
    expect(await seen(ana, gone.id)).toBeNull()
  })

  it('moved and refused, then put back in the old folder: shared there, and from then on as agreed', async () => {
    const { m, id, closed, again } = await refused('while private')
    m.store.removeFromFolder(closed, id)
    m.store.addToFolder(sales, id)
    await again()
    expect(await seen(ana, id)).toMatchObject({ visibility: 'shared', folderId: sales })
    m.store.deleteFolder(sales)
    await again()
    expect(await seen(paul, id)).toMatchObject({ visibility: 'shared', folderId: sales })
  })

  it('a first sharing the server refuses is asked once, not over and over', async () => {
    const { m, closed } = await refused('while private')
    const fresh = recorded(m, [as(vera)], `fresh-${EVENT}`)
    await share(m, fresh, closed)
    expect(await m.team.syncNow()).toMatchObject({ quarantined: 2, pending: 0 })
    expect(await seen(paul, fresh)).toBeNull()
  })

  it('taken out of the folder offline, then the folder is deleted here: it still leaves it', async () => {
    const { m, id } = await own()
    m.net.down = true
    m.store.removeFromFolder(sales, id)
    m.store.deleteFolder(sales)
    m.net.down = false
    await m.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ folderId: null })
    expect(await seen(ana, id)).toBeNull()
  })

  it('a list set by hand goes once: not again over the owner\'s newer one', async () => {
    const { hers, id, m, copy } = await merged(ana)
    invites(m, copy, [as(paul), as(vera), as(ana)])
    await m.team.syncNow()
    await hers.team.syncNow()
    invites(hers, id, [as(vera)])
    await hers.team.syncNow()
    await m.team.syncNow()
    await retitle(m, copy, 'Only the text')
    expect(await seen(vera, id)).toMatchObject({ title: 'Only the text', attendees: [as(vera)] })
  })

  it('a list set by hand before it was shared and merged invites nobody later', async () => {
    const hers = await mac(vera), id = recorded(hers, [as(paul), as(vera)])
    await share(hers, id, sales)
    const m = await mac(ana), copy = recorded(m, [as(vera)])
    invites(m, copy, [as(vera), as(ivo)])
    await share(m, copy, sales)
    await retitle(m, copy, 'Only the text')
    expect(await seen(vera, id)).toMatchObject({ title: 'Only the text', attendees: [as(paul), as(vera)] })
    expect(await seen(ivo, id)).toBeNull()
  })

  it('gone for good here: someone else\'s meeting stays on the server, the own one goes', async () => {
    const { m, copy, id } = await merged(ana)
    m.store.deleteMeeting(copy)
    await m.team.syncNow()
    expect(await seen(vera, id)).toMatchObject({ deletedAt: null })
    const mine = await own()
    // one that only came in from the server, and a second recording of the owner's own
    const other = await mac(paul), again = recorded(other, [as(vera)], `own-${EVENT}`)
    await share(other, again)
    await m.team.syncNow()
    expect(m.store.meeting(mine.id)).toBeDefined()
    m.store.deleteMeeting(mine.id)
    other.store.deleteMeeting(again)
    await Promise.all([m.team.syncNow(), other.team.syncNow()])
    expect(await seen(paul, mine.id)).toMatchObject({ deletedAt: null })
    mine.m.store.deleteMeeting(mine.id)
    await mine.m.team.syncNow()
    expect(await seen(paul, mine.id)).toMatchObject({ deletedAt: expect.any(String) })
  })

  it.each(['invited', 'writes in the folder'])('someone else\'s meeting leaves the trash for good, by itself or emptied (%s): its tasks stay on the server', async (how) => {
    const hers = await mac(vera), other = `other-${EVENT}`
    const ids = [recorded(hers, [as(paul), as(vera)]), recorded(hers, [as(paul), as(vera)], other)]
    for (const id of ids) await share(hers, id, sales)
    const tasks = ids.map((id) => hers.store.createTask({ meetingId: id, text: 'Send the offer' }).id)
    await hers.team.syncNow()
    const m = await mac(how === 'invited' ? paul : ana)
    expect(tasks.map((t) => m.store.task(t)?.text)).toEqual(['Send the offer', 'Send the offer'])
    m.store.setNotes(ids[0], { mine: 'My own words' })
    await m.team.syncNow()
    const remove = (id: string) => deleteMeeting(id, { store: m.store, dirOf: (x) => join(m.dir, 'audio', x), cancel: () => undefined, settle: async () => undefined, removed: () => undefined })
    // one task is changed here and not sent yet when its meeting goes
    m.net.down = true
    m.store.setTaskDone(tasks[0], true)
    m.store.trashMeeting(ids[0])
    await purgeTrash({ store: m.store, remove }, Date.now() + (TRASH_DAYS + 1) * 86_400_000)
    m.store.trashMeeting(ids[1])
    expect(await emptyTrash({ store: m.store, remove })).toEqual({ deleted: 1, failed: 0 })
    expect(ids.map((id) => m.store.meeting(id))).toEqual([undefined, undefined])
    m.net.down = false
    expect(await m.team.syncNow()).toMatchObject({ pending: 0, quarantined: 0 })
    for (const [i, id] of ids.entries()) {
      expect(await seen(vera, id)).toMatchObject({ deletedAt: null })
      expect(await task(vera, tasks[i])).toMatchObject({ text: 'Send the offer', deletedAt: null })
    }
  })

  it('a second recording merged into an own meeting goes for good: the tasks of the one on the server stay', async () => {
    const { id } = await own()
    const other = await mac(paul), again = recorded(other, [as(vera)], `own-${EVENT}`)
    await share(other, again)
    const t = other.store.createTask({ meetingId: again, text: 'Call back' }).id
    await other.team.syncNow()
    expect(await task(paul, t)).toMatchObject({ deletedAt: null })
    other.store.deleteMeeting(again)
    await other.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ deletedAt: null })
    expect(await task(paul, t)).toMatchObject({ deletedAt: null })
  })

  it('a task deleted by hand in someone else\'s meeting goes, and the tasks of an own meeting go with it', async () => {
    const hers = await mac(vera), id = recorded(hers, [as(paul), as(vera)])
    await share(hers, id, sales)
    const t = hers.store.createTask({ meetingId: id, text: 'Send the offer' }).id, kept = hers.store.createTask({ meetingId: id, text: 'Book a room' }).id
    await hers.team.syncNow()
    const m = await mac(ana)
    m.store.deleteTask(t)
    m.store.eraseTrashedTasks()
    m.store.deleteMeeting(id)
    await m.team.syncNow()
    expect(await task(vera, t)).toMatchObject({ deletedAt: expect.any(String) })
    expect(await task(vera, kept)).toMatchObject({ deletedAt: null })
    hers.store.deleteMeeting(id)
    await hers.team.syncNow()
    expect(await seen(vera, id)).toMatchObject({ deletedAt: expect.any(String) })
    expect(await task(vera, kept)).toMatchObject({ deletedAt: expect.any(String) })
  })

  /** the same Mac after the update, its database as the version before left it */
  function updated(m: Mac): Mac {
    for (const t of m.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync%'").all() as Array<{ name: string }>) m.store.db.exec(`DROP TRIGGER ${t.name}`)
    const have = (m.store.db.prepare('PRAGMA table_info(meetings)').all() as Array<{ name: string }>).map((c) => c.name)
    for (const c of ['synced_fields', 'attendees_edited']) if (have.includes(c)) m.store.db.exec(`ALTER TABLE meetings DROP COLUMN ${c}`)
    m.team.stop(); m.store.close(); macs.splice(macs.indexOf(m), 1)
    const next = open(m.user, m.dir)
    next.team.start()
    return next
  }

  it('a database from before: what is there today counts as agreed', async () => {
    const { id, m, copy, before } = await merged(ana)
    m.store.db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run(JSON.stringify([as(vera), as(ivo)]), copy)
    m.store.db.prepare('DELETE FROM sync_queue').run()
    await retitle(updated(m), copy, 'After the update')
    expect(await seen(vera, id)).toMatchObject({ title: 'After the update', attendees: before.attendees })
    expect(await seen(ivo, id)).toBeNull()
  })

  it('a database from before, on the owner\'s other Mac: no take-back undone, and a title still waiting keeps the folder', async () => {
    const { m, id } = await own()
    await out(paul)
    let second = await mac(paul)
    second.net.down = true
    await retitle(second, id, 'Typed before the update')
    second.store.db.prepare('UPDATE sync_queue SET next_retry_at = 0, payload_json = NULL, mutation_id = NULL').run()
    second = updated(second)
    await second.team.syncNow()
    expect(await seen(ana, id)).toMatchObject({ title: 'Typed before the update', folderId: sales })
    await m.team.syncNow()
    await m.team.setMeetingVisibility(id, 'private')
    await m.team.syncNow()
    await second.team.syncNow()
    second = updated(second)
    await retitle(second, id, 'After the update')
    expect(await seen(paul, id)).toMatchObject({ title: 'After the update', visibility: 'private' })
  })

  /**
   * Changed offline with the version before, still waiting when the app is updated: nothing built yet, or built, as it is after the
   * first failed try. That version named every right each time, as they stood on this Mac
   */
  async function waits(m: Mac, id: string, form: string, change: () => unknown, named: object = {}): Promise<Mac> {
    m.net.down = true
    m.store.db.prepare('UPDATE meetings SET synced_fields = NULL WHERE id = ?').run(id)
    await change()
    await m.team.syncNow()
    const row = m.store.db.prepare("SELECT seq, payload_json AS p FROM sync_queue WHERE entity_type = 'meeting' AND entity_id = ?").all(id) as Array<{ seq: number; p: string }>
    expect(row).toHaveLength(1)
    const built = JSON.parse(row[0].p)
    Object.assign(built.data, named)
    if (form === 'built') m.store.db.prepare('UPDATE sync_queue SET next_retry_at = 0, payload_json = ? WHERE seq = ?').run(JSON.stringify(built), row[0].seq)
    else m.store.db.prepare('UPDATE sync_queue SET next_retry_at = 0, payload_json = NULL, mutation_id = NULL, base_version = NULL WHERE seq = ?').run(row[0].seq)
    return updated(m)
  }
  const forms = ['not built', 'built']

  it.each(forms.flatMap((form) => ['taken back', 'deleted', 'taken out'].flatMap((what) => ['before', 'after'].map((read) => [what, form, read]))))(
    '%s on another Mac stays so when this one is updated with a title waiting, %s, typed %s it read that', async (what, form, read) => {
      const { m, id } = await own()
      let second = await mac(paul)
      const there = async () => {
        if (what === 'taken back') await m.team.setMeetingVisibility(id, 'private')
        else if (what === 'deleted') m.store.trashMeeting(id)
        else m.store.removeFromFolder(sales, id)
        await m.team.syncNow()
        await m.team.syncNow()
      }
      if (read === 'after') { await there(); await second.team.syncNow() }
      const typed = () => second.store.updateMeeting(id, { title: 'Typed before the update' })
      if (read === 'before') { second.net.down = true; typed(); await there() }
      const before = (await seen(paul, id))!
      second = await waits(second, id, form, read === 'after' ? typed : () => undefined)
      // this Mac shows it the other way, and nobody knows whether the person wants that: counted once (teamSyncUpdate.test.ts)
      expect(await second.team.syncNow()).toMatchObject({ pending: 0, quarantined: what === 'deleted' && read === 'after' ? 0 : 1 })
      const { visibility, folderId, deletedAt } = before
      expect(await seen(paul, id)).toMatchObject({ visibility, folderId, deletedAt: deletedAt && expect.any(String), title: read === 'after' && what !== 'deleted' ? 'Typed before the update' : before.title })
      if (what !== 'deleted') expect(await seen(ana, id)).toBeNull()
    })

  it.each(forms)('an update with a title waiting, %s: someone else\'s meeting gets the title and no list', async (form) => {
    const { id, m, copy, before } = await merged(ana)
    await waits(m, copy, form, () => m.store.updateMeeting(copy, { title: 'Typed before the update' }), { attendees: [as(vera), as(ivo)] })
    await macs.at(-1)!.team.syncNow()
    expect(await seen(vera, id)).toMatchObject({ title: 'Typed before the update', attendees: before.attendees })
    expect(await seen(ivo, id)).toBeNull()
  })

  it.each(forms)('an update with a title waiting, %s, on a Mac without the folder: the meeting stays in it', async (form) => {
    const { id } = await own()
    await out(paul)
    const second = await mac(paul)
    await (await waits(second, id, form, () => second.store.updateMeeting(id, { title: 'Typed before the update' }), { folderId: null })).team.syncNow()
    expect(await seen(ana, id)).toMatchObject({ title: 'Typed before the update', folderId: sales })
  })

  it.each(forms)('what the person took back, deleted or changed in the list offline goes after an update, %s', async (form) => {
    const { m, id } = await own()
    let now = await waits(m, id, form, () => { invites(m, id, [as(ivo)]); m.store.trashMeeting(id) })
    await now.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ deletedAt: expect.any(String), attendees: [as(ivo)], folderId: sales })
    now = await waits(now, id, form, () => now.team.setMeetingVisibility(id, 'private'))
    await now.team.syncNow()
    expect(await seen(paul, id)).toMatchObject({ visibility: 'private' })
  })

  it.each(forms)('a first sharing still waiting at the update, %s, goes with its list and folder', async (form) => {
    await member(paul, 'editor')
    const m = await mac(paul), id = recorded(m, [as(vera)], `own-${EVENT}`)
    m.store.addToFolder(sales, id)
    await (await waits(m, id, form, () => m.team.setMeetingVisibility(id, 'shared'))).team.syncNow()
    expect(await seen(ana, id)).toMatchObject({ visibility: 'shared', folderId: sales, attendees: [as(vera)], deletedAt: null })
  })

  it('a move refused before the update: shared again by hand it does not open in the old folder', async () => {
    const { m, id } = await refused('while private')
    const next = updated(m)
    await next.team.syncNow()
    await next.team.setMeetingVisibility(id, 'private')
    await next.team.syncNow()
    await share(next, id)
    expect(await seen(paul, id)).toMatchObject({ visibility: 'private' })
    expect(await seen(ana, id)).toBeNull()
  })
})
