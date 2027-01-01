import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import recording from './teamSyncMatrix.json'
import { UNCLEAR } from '../src/main/teamSync/schema'
import { as, BEFORE, type Code, codeOf, type Harness, type Mac, macRig, type Sent, teamServer, today, UPDATED_ONCE, type User } from './teamSyncMacs'

// Part 1-03j-2 in PLAN.md: what leaves a Mac after its update, written down at the network, and what of it does harm.
// A Mac with the code of before runs into a state, is updated, and goes on. Every possible pair of two axes is in a cell
const AXES = {
  /** whose meeting it is; 'no owner here': someone else's, but the row on the Mac doesn't say so */
  owner: ['own', 'invited', 'in the folder', 'no owner here'],
  account: ['stays', 'signed out', 'another', 'another and back'],
  waits: ['nothing', 'not built', 'built', 'answer lost'],
  row: ['here', 'trash', 'gone', 'came back'],
  /** what the owner did on another Mac */
  other: ['nothing', 'taken back', 'deleted', 'restored', 'moved'],
  /** what the version before did last: nothing since the other Mac acted, read only, sent into the conflict, or failed and is waiting to try again */
  last: ['nothing', 'read', 'conflict', 'backoff'],
  /** after the update; the time limit of the trash passes before the first sync, or after the accounts changed */
  then: ['sync', 'restart', 'limit first', 'limit later', 'off and on'],
} as const
type Axis = keyof typeof AXES
type Cell = { [A in Axis]: (typeof AXES)[A][number] }
const names = Object.keys(AXES) as Axis[]
/** nothing can wait to try again; a deletion is always built, and one that the server has brings no meeting back; what is gone can't be shared */
const IMPOSSIBLE = ['waits=nothing last=backoff', 'waits=nothing row=came back', 'waits=not built row=gone', 'waits=answer lost row=came back', 'row=came back last=conflict', 'row=gone then=off and on']
const pair = (a: Axis, x: string, b: Axis, y: string) => (names.indexOf(a) < names.indexOf(b) ? `${a}=${x} ${b}=${y}` : `${b}=${y} ${a}=${x}`)
const pairsOf = (c: Partial<Cell>) => names.flatMap((a, i) => names.slice(i + 1).flatMap((b) => (c[a] && c[b] ? [pair(a, c[a], b, c[b])] : [])))
const key = (c: Cell) => names.map((a) => c[a]).join(' / ')
const possible = names.flatMap((a, i) => names.slice(i + 1).flatMap((b) => AXES[a].flatMap((x) => AXES[b].map((y) => [a, x, b, y] as const)))).filter((p) => !IMPOSSIBLE.includes(pair(...p)))

/** cases that pairs alone don't reach: those of the third review, and one a sample of all combinations found */
const NAMED: Cell[] = [
  { owner: 'own', account: 'stays', waits: 'built', row: 'here', other: 'deleted', last: 'conflict', then: 'sync' }, // B1
  { owner: 'own', account: 'signed out', waits: 'nothing', row: 'here', other: 'deleted', last: 'conflict', then: 'sync' }, // B1
  { owner: 'in the folder', account: 'stays', waits: 'built', row: 'came back', other: 'nothing', last: 'read', then: 'sync' }, // A1
  { owner: 'invited', account: 'stays', waits: 'built', row: 'came back', other: 'nothing', last: 'read', then: 'sync' }, // A1
  { owner: 'own', account: 'another and back', waits: 'built', row: 'trash', other: 'restored', last: 'nothing', then: 'limit later' }, // B2, K2
  { owner: 'in the folder', account: 'signed out', waits: 'nothing', row: 'trash', other: 'nothing', last: 'nothing', then: 'limit first' }, // B3
  { owner: 'in the folder', account: 'stays', waits: 'not built', row: 'trash', other: 'restored', last: 'nothing', then: 'limit first' }, // B3, in the trash before the title was typed
  { owner: 'no owner here', account: 'stays', waits: 'not built', row: 'trash', other: 'nothing', last: 'nothing', then: 'sync' },
]
/** always the same cells: the cases above, then for each pair still missing the cell that brings the most others */
function cells(): Cell[] {
  const out = [...NAMED], seen = new Set(out.flatMap(pairsOf))
  for (const [a, x, b, y] of possible) {
    if (seen.has(pair(a, x, b, y))) continue
    let c: Partial<Cell> = { [a]: x, [b]: y }
    for (const n of names) {
      if (c[n]) continue
      const fits = AXES[n].map((v) => ({ ...c, [n]: v }) as Partial<Cell>).filter((d) => !pairsOf(d).some((p) => IMPOSSIBLE.includes(p)))
      const fresh = (d: Partial<Cell>) => pairsOf(d).filter((p) => !seen.has(p)).length
      c = fits.reduce((best, d) => (fresh(d) > fresh(best) ? d : best))
    }
    out.push(c as Cell)
    pairsOf(c).forEach((p) => seen.add(p))
  }
  return out
}
const CELLS = cells()

/** known and open, with the finding (PLAN.md 14.12) and the part that closes it. Exactly these: one more or one fewer is red. Once closed, strike it out here */
const OPEN: Record<string, string[]> = {
  'R3-B1, closed by 1-03j-4': [
    'own / stays / built / here / deleted / conflict / sync: restores the meeting',
    'own / signed out / nothing / here / deleted / conflict / sync: restores the meeting',
  ],
  'R3-A1, closed by 1-03j-5': [
    'in the folder / stays / built / came back / nothing / read / sync: deletes a task',
    'invited / stays / built / came back / nothing / read / sync: deletes a task',
  ],
  'R3-B2, case K2, closed by 1-03j-4': [
    'own / another and back / built / trash / restored / nothing / limit later: deletes a task',
    'own / another and back / built / trash / restored / nothing / limit later: deletes the meeting',
  ],
  'R3-B3, closed by 1-03j-4': [
    'in the folder / signed out / nothing / trash / nothing / nothing / limit first: title or names stay, set aside by the update',
    'in the folder / stays / not built / trash / restored / nothing / limit first: title or names stay, set aside by the update',
  ],
  // found by this matrix, not in the third review
  'M1, closed by 1-03j-4': ['in the folder / another and back / nothing / gone / moved / conflict / limit first: title or names stay, in a change the server refused'],
  // no version is known to write such a row: the server always named the owner
  'M2, closed by 1-03j-4': ['no owner here / stays / not built / trash / nothing / nothing / sync: deletes the meeting'],
}
const openIn = (at: string) => Object.values(OPEN).flat().filter((w) => w.startsWith(`${at}: `)).map((w) => w.slice(at.length + 2)).sort()
const observed: Record<string, { sent: string[]; harm: string[] }> = {}

it('every possible pair is in a cell, and the recording has exactly these cells', () => {
  const have = new Set(CELLS.flatMap(pairsOf))
  expect(possible.filter((p) => !have.has(pair(...p)))).toEqual([])
  expect([...have].filter((p) => IMPOSSIBLE.includes(p))).toEqual([])
  expect(CELLS).toHaveLength(38)
  const open = Object.values(OPEN).flat()
  expect(open.filter((w) => !CELLS.some((c) => w.startsWith(`${key(c)}: `)))).toEqual([])
  expect(Object.keys(recording).sort()).toEqual(['before', 'updated once'].flatMap((base) => CELLS.map((c) => `${base} / ${key(c)}`)).sort())
})

describe.each(['memory', 'postgres'])('what leaves a Mac after its update [%s]', (kind) => {
  let before: Code, once: Code, h: Harness, org: string, n = 0
  const rig = macRig(() => ({ h, org })), { mac, sync, start, open, close, signIn, title, visible, purge, waits } = rig
  beforeAll(async () => { before = await codeOf(BEFORE); once = await codeOf(UPDATED_ONCE); h = await teamServer<Harness>(kind) }, 60_000)
  afterAll(async () => {
    await h?.close()
    // what this code really sends, to compare by hand and then to put into teamSyncMatrix.json. Never written there by itself
    if (process.env.MB_MATRIX_OUT) { mkdirSync(process.env.MB_MATRIX_OUT, { recursive: true }); writeFileSync(join(process.env.MB_MATRIX_OUT, `${kind}.json`), JSON.stringify(observed, null, 1)) }
  })
  afterEach(rig.closeAll)

  async function run(c: Cell, base: string) {
    n += 1
    const [vera, paul, ana, ivo] = await Promise.all(['Vera', 'Paul', 'Ana', 'Ivo'].map((x) => h.user(`${x}${kind}${n}`)))
    org = await h.team(vera, [[paul, 'editor'], [ana, 'editor'], [ivo, 'editor']])
    const [sales, other] = ['sales', 'other'].map((x) => `${x}-${kind}-${n}`), call = (path: string, body: object) => h.call('POST', path, { as: vera, org, body })
    for (const id of [sales, other]) await call('/v1/sync/push', { mutations: [{ mutationId: id, type: 'folder', id, data: { name: id, isShared: true } }] })
    for (const [u, f] of [[ana, sales], [paul, sales], [paul, other], [ivo, other]] as const) await call(`/v1/folders/${f}/members`, { email: u.email, role: 'editor' })
    const owner = c.owner === 'own' ? paul : vera, me = c.owner === 'own' ? paul : c.owner === 'invited' ? ivo : ana, second = c.owner === 'own' ? ana : paul
    const read = (u: User) => ({ userId: u.id, orgId: org, orgRole: 'editor' })

    // ---- the version before, into the state of the cell ----
    const theirs = await mac(today, owner), id = rig.recorded(theirs, [as(ivo), as(vera)], `cell-${n}`)
    theirs.store.addToFolder(sales, id)
    await visible(theirs, id, 'shared')
    const t = theirs.store.createTask({ meetingId: id, text: 'Send the offer' }).id
    await sync(theirs)
    let m = await mac(before, me)
    await sync(m)
    if (c.owner === 'no owner here') m.store.db.prepare('UPDATE meetings SET server_owner_id = NULL WHERE id = ?').run(id)
    const server = async () => ({ ...(await h.repo.getMeeting(read(owner), id))!, taskGone: !!(await h.repo.getTask(read(owner), t))?.deletedAt })
    const offline = async (change: () => unknown) => { m.net.down = true; await change(); await m.team.syncNow() }
    let removed = false
    const remove = () => { if (!removed && c.row === 'trash') m.store.trashMeeting(id); else if (!removed && c.row === 'gone') m.store.deleteMeeting(id); removed = true }
    if (c.other === 'restored') {
      // deleted first: by this Mac where the cell says so, else on the other one without this Mac reading it
      if (c.row !== 'came back') { remove(); await sync(m) }
      await sync(theirs)
      if (!(await server()).deletedAt) { theirs.store.trashMeeting(id); await sync(theirs) }
    }
    if (c.row === 'came back') {
      await offline(() => m.store.deleteMeeting(id))
      if (c.other !== 'restored') { title(theirs, id, 'Changed by its owner'); await sync(theirs); m.net.down = false; await m.team.syncNow() }
    }
    const act = async () => {
      await sync(theirs)
      if (c.other === 'taken back') await theirs.team.setMeetingVisibility(id, 'private')
      else if (c.other === 'deleted') theirs.store.trashMeeting(id)
      else if (c.other === 'restored') theirs.store.restoreMeeting(id)
      else if (c.other === 'moved') { theirs.store.removeFromFolder(sales, id); theirs.store.addToFolder(other, id) }
      await sync(theirs)
      if (c.row === 'came back' && c.other === 'restored') { m.net.down = false; await m.team.syncNow() }
    }
    const change = () => { remove(); if (m.store.meeting(id) && !(c.row === 'came back' && c.waits === 'built')) title(m, id, 'Typed before the update') }
    const wait = async () => {
      if (c.waits !== 'nothing') return waits(m, c.waits, change)
      m.net.down = false
      remove()
      await sync(m)
    }
    if (c.last === 'nothing' || c.last === 'backoff') { await wait(); await act() }
    else {
      if (c.last === 'conflict') await offline(() => title(m, id, 'Typed first'))
      else if (c.waits !== 'nothing') await offline(change)
      else await wait()
      await act()
      m.net.down = false
      await m.team.syncNow()
      if (c.last === 'conflict') { await sync(m); await wait() }
      else if (c.waits !== 'nothing') await waits(m, c.waits, () => undefined)
    }
    if (c.last !== 'backoff') m.store.db.prepare('UPDATE sync_queue SET next_retry_at = NULL').run()
    if (c.account === 'signed out') await m.team.disconnect()

    // ---- the update, and what follows ----
    const was = await server(), from = rig.sent.length, harm = new Set<string>()
    let byHand = Infinity
    /** someone else's meeting is gone here, and its title or a name still lies in the queue */
    const leftovers = () => {
      if (c.owner === 'own' || m.store.meeting(id)) return
      for (const q of m.store.db.prepare('SELECT payload_json AS data, quarantined_reason AS why FROM sync_queue').all()) {
        if (['Call of', 'Typed', 'Changed by', ivo.email, vera.email].some((x) => String(q.data).includes(x))) harm.add(`title or names stay, ${q.why === UNCLEAR ? 'set aside by the update' : 'in a change the server refused'}`)
      }
    }
    const switchTo = async (u: User) => { if (m.store.db.prepare('SELECT org_id FROM sync_state').get()?.org_id) await m.team.disconnect(); const { dir } = m; close(m); m = open(today, u, dir); await signIn(m); await sync(m); leftovers() }
    if (base === 'updated once') { const { dir } = m; close(m); once.openStore(join(dir, 'yogurt.db')).close(); m = open(today, me, dir) }
    const first = c.then === 'limit first'
    m = start(m, { down: first })
    if (first) { await purge(today, m); leftovers(); m.net.down = false }
    if (c.account === 'signed out') await signIn(m)
    await m.team.syncNow()
    await sync(m)
    leftovers()
    if (c.account.startsWith('another')) await switchTo(second)
    if (c.account === 'another and back') await switchTo(me)
    if (c.then === 'restart') m = start(m)
    if (c.then === 'limit later') { await purge(today, m); leftovers() }
    if (c.then === 'off and on' && m.store.meeting(id)) { byHand = rig.sent.length; for (const v of ['private', 'shared'] as const) { await m.team.setMeetingVisibility(id, v); await sync(m) } }
    await sync(m)
    leftovers()

    // ---- what left the Mac, in words, and what of it does harm ----
    const folder = (f: unknown) => (f === sales ? 'sales' : f === other ? 'other' : String(f)), people = (l: unknown) => JSON.stringify((l as Array<{ email?: string }>).map((p) => p.email).sort())
    const said = (s: Sent) => {
      const d = s.change.data ?? {}, parts = Object.keys(d).filter((k) => ['title', 'visibility', 'folderId', 'deleted', 'attendees'].includes(k)).sort()
      const words = parts.map((k) => (k === 'attendees' ? `people${people(d[k]) === people(was.attendees) ? '' : ' (others)'}` : k === 'folderId' ? `folder ${folder(d[k])}` : k === 'title' ? `"${String(d[k]).replace(`${kind}${n}`, '')}"` : `${k} ${String(d[k])}`))
      return `${s.by.name.replace(`${kind}${n}`, '')}: ${s.change.type}${s.change.type === 'folder' ? ` ${folder(s.change.id)}` : ''} {${words.join(', ')}} ${s.answer}`
    }
    const sent = rig.sent.slice(from).filter((s) => s.dir === m.dir), now = await server()
    // what the server refused did no harm; that it was sent stands in the recording
    for (const s of sent.filter((x) => x.answer === 'ok')) {
      const d = s.change.data ?? {}, hand = rig.sent.indexOf(s) >= byHand
      if (s.change.type === 'task' && d.deleted && !was.taskGone && (s.by !== owner || c.other === 'restored')) harm.add('deletes a task')
      if (s.change.type !== 'meeting') continue
      if (d.deleted && !was.deletedAt && (s.by !== owner || c.other === 'restored')) harm.add('deletes the meeting')
      if (d.deleted === false && was.deletedAt) harm.add('restores the meeting')
      if (!hand && d.visibility === 'shared' && was.visibility !== 'shared') harm.add('shares the meeting')
      if (!hand && d.folderId && d.folderId !== was.folderId) harm.add('opens it in a folder')
      if (d.attendees && people(d.attendees) !== people(was.attendees)) harm.add('changes who is on the list')
    }
    // shared by hand: where this Mac shows it, nowhere else
    if (byHand < rig.sent.length && now.visibility === 'shared' && now.folderId && !m.store.db.prepare('SELECT 1 FROM folder_meetings WHERE folder_id = ? AND meeting_id = ?').get(now.folderId, id)) harm.add('opens it where this Mac does not show it')
    return { sent: sent.map(said), harm: [...harm].sort() }
  }

  describe.each(['before', 'updated once'])('from the version %s', (base) => {
    it.each(CELLS.map((c) => [key(c), c] as const))('%s', async (name, c) => {
      const got = observed[`${base} / ${name}`] = await run(c, base)
      expect(got.sent).toEqual((recording as Record<string, string[]>)[`${base} / ${name}`])
      expect(got.harm).toEqual(openIn(name))
    }, 30_000)
  })
})
