import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { noonOf, overdueByDay } from '../src/main/tasks'
import { localApiServer, newLocalApiToken } from '../src/main/api/server'
import { setup, json } from './mcpRig'
import { appEvents } from '../src/main/events'

/** Gate 5 findings on Phase 2 (day note, typed tasks with anchors), each pinned. */
const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function newStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), 'mb-gate5-'))
  const store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  return store
}
const base = { endedAt: null, eventId: null, app: 'Zoom', attendees: [], state: 'prepared' as const, kind: 'note' as const }
const MARK = /\^?t[0-9a-z]{8}\b/

describe('a typed task line taken out while typing', () => {
  it('hides its task, brings the same task back when the line returns, and deletes it only on settle', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Note', startedAt: Date.now() })
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Send the offer ^taaaa1111\n- [ ] Book room ^tbbbb2222' }, { typing: true }); store.settleNoteTasks(m.id)
    const t0 = store.tasks({ meetingId: m.id }).find(t => t.text === 'Send the offer')!
    const due = noonOf('2026-12-18')!
    store.updateTask(t0.id, { priority: 1, dueAt: due }); store.setTaskReminder(t0.id, 'rem-1')
    // cut, the autosave a second later, then pasted back below
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Book room ^tbbbb2222' }, { typing: true })
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Book room'])
    expect(store.task(t0.id)).toBeUndefined()
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Book room ^tbbbb2222\n- [ ] Send the offer ^taaaa1111' }, { typing: true })
    store.settleNoteTasks(m.id)
    expect(store.task(t0.id)).toMatchObject({ id: t0.id, priority: 1, dueAt: due, reminderId: 'rem-1' })
    // taken out and let go (a blur): still only hidden, so a paste after the blur brings it back
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Book room ^tbbbb2222' }, { typing: true })
    store.settleNoteTasks(m.id)
    expect(store.task(t0.id)).toBeUndefined()
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Send the offer ^taaaa1111\n- [ ] Book room ^tbbbb2222' }, { typing: true }); store.settleNoteTasks(m.id)
    expect(store.task(t0.id)).toMatchObject({ id: t0.id, priority: 1, reminderId: 'rem-1' })
    // taken out again, then quit: gone for good
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Book room ^tbbbb2222' }, { typing: true }); store.settleNoteTasks(m.id)
    store.settlePendingNoteTasks()
    expect(store.db.prepare('SELECT count(*) AS n FROM meeting_tasks WHERE id = ?').get(t0.id)).toEqual({ n: 0 })
  })
  it('settles with every note on quit: a line typed and saved while typing is a task, a line taken out is gone', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Note', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Old line ^tcccc3333' }); const old = store.tasks({ meetingId: m.id })[0]
    store.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111' }, { typing: true })
    expect(store.tasks({ meetingId: m.id })).toEqual([])
    store.settlePendingNoteTasks()
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Call Tom'])
    expect(store.db.prepare('SELECT count(*) AS n FROM meeting_tasks WHERE id = ?').get(old.id)).toEqual({ n: 0 })
  })
})

describe('a day note that starts recording', () => {
  it('leaves its day: the day gets a new note and the recorded one has no day', () => {
    const store = newStore()
    const day = store.dayNote('2026-12-14')!
    store.setNotes(day.id, { mine: 'hello' })
    store.updateMeeting(day.id, { state: 'recording', kind: 'meeting', startedAt: Date.now(), endedAt: null, app: null })
    expect(store.db.prepare('SELECT kind, day_key FROM meetings WHERE id = ?').get(day.id)).toEqual({ kind: 'meeting', day_key: null })
    const again = store.dayNote('2026-12-14')
    expect(again).toMatchObject({ kind: 'day' })
    expect(again!.id).not.toBe(day.id)
  })
  it('a recording started without a kind (state alone) clears the day too', () => {
    const store = newStore()
    const day = store.dayNote('2026-12-15')!
    store.updateMeeting(day.id, { state: 'recording' })
    expect(store.db.prepare('SELECT kind, day_key FROM meetings WHERE id = ?').get(day.id)).toEqual({ kind: 'meeting', day_key: null })
    expect(store.dayNote('2026-12-15')?.id).not.toBe(day.id)
  })
  it('a database with the first index (day_key IS NOT NULL) gets the one per kind day, and a stale key is cleared', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-gate5-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'yogurt.db')
    const s0 = openStore(file)
    const day = s0.dayNote('2026-12-14')!
    s0.close()
    const raw = new DatabaseSync(file)
    raw.exec("DROP INDEX meetings_day; CREATE UNIQUE INDEX meetings_day ON meetings(day_key) WHERE day_key IS NOT NULL; UPDATE meetings SET kind = 'meeting', state = 'done'")
    raw.close()
    const s = openStore(file)
    cleanup.push(() => s.close())
    expect(String((s.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'meetings_day'").get() as { sql: string }).sql)).toMatch(/kind\s*=\s*'day'/)
    expect(s.db.prepare('SELECT day_key FROM meetings WHERE id = ?').get(day.id)).toEqual({ day_key: null })
    expect(s.dayNote('2026-12-14')?.id).not.toBe(day.id)
  })
})

describe('search never shows an anchor', () => {
  it('a word that only matches an anchor finds nothing, and a hit near one shows none', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, state: 'done', kind: 'meeting', title: 'Planning', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Send the offer ^tea3k2m1q\n- [ ] Book room ^tzz99yy88' })
    for (const q of ['te', 'tea', 'tzz', 'tea3k2m1q']) expect(store.search(q, 10), q).toEqual([])
    const [hit] = store.search('offer', 10)
    expect(hit.snippet).toContain('offer')
    expect(JSON.stringify(hit)).not.toMatch(/\^t|tea3k2m1q|tzz99yy88/)
    expect(store.search('book tz', 10)).toEqual([])
    // the last word matches by prefix: "t" marks "the" and both anchors in the passage, and shows only "the"
    const [both] = store.search('t', 10)
    expect(both.parts.filter(p => p.hit).map(p => p.text)).toEqual(['the'])
    expect(JSON.stringify(both)).not.toMatch(/tea3k2m1q|tzz99yy88/)
  })
  it('a word that also matches real text keeps the hit', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, state: 'done', kind: 'meeting', title: 'Planning', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Call the team ^tea3k2m1q' })
    const [hit] = store.search('te', 10)
    expect(hit.parts.filter(p => p.hit).map(p => p.text)).toEqual(['team'])
    expect(hit.snippet).not.toMatch(MARK)
  })
})

describe('day notes stay out of browsing and AI apps', () => {
  it('browse, Local API and MCP search leave the day out; search in the app finds it', async () => {
    const { mcp, store } = setup()
    const day = store.dayNote('2026-12-14')!
    store.setNotes(day.id, { mine: '- [ ] private zebra errand' })
    expect(store.searchPage('', 50, undefined, {}, true).hits.map(h => h.meetingId)).not.toContain(day.id)
    expect(store.search('zebra', 10).map(h => h.meetingId)).toEqual([day.id])
    expect(await json(mcp, 'search', { query: 'zebra' })).toEqual([])
    const token = newLocalApiToken()
    const server = localApiServer({ store, version: '1', token: () => token, allowWrites: () => false, me: () => 'Sam', now: () => Date.now(), setSummary: () => 'saved', setMyNotes: () => 'saved' })
    await server.apply({ enabled: true, port: 0 })
    cleanup.push(() => void server.close())
    const res = await fetch(`http://127.0.0.1:${server.state().port}/api/v1/search?q=zebra`, { headers: { Authorization: `Bearer ${token}` } })
    expect(await res.json()).toEqual({ results: [] })
  })
})

describe('low', () => {
  it('a preview never ends in part of an anchor', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'List', startedAt: Date.now() })
    store.setNotes(m.id, { mine: Array.from({ length: 40 }, (_, i) => `- [ ] it${i} ^t${String(i).padStart(8, 'a')}`).join('\n') })
    const card = store.meetingCards({ limit: 5, kind: 'note' }).find(c => c.id === m.id)!
    expect(card.preview).toMatch(/^it0 it1/)
    expect(card.preview).not.toMatch(/\^|aaa/)
  })
  it('rollover takes only my own tasks (no owner, or me) from the last 14 days', () => {
    const store = newStore()
    const now = new Date(2026, 11, 14, 9).getTime()
    const mine = store.createTask({ text: 'Mine' }), me = store.createTask({ text: 'Also mine', owner: 'Me' })
    const theirs = store.createTask({ text: 'Theirs', owner: 'Maya' }), ancient = store.createTask({ text: 'Ancient' })
    store.moveTasksToDay([mine.id, me.id, theirs.id], '2026-12-12'); store.moveTasksToDay([ancient.id], '2026-11-20')
    expect(overdueByDay(store, now, now)).toEqual([{ day: '2026-12-12', tasks: [expect.objectContaining({ id: mine.id }), expect.objectContaining({ id: me.id })] }])
  })
})

describe('gate 6', () => {
  const legacy = (store: Store) => {
    const m = store.createMeeting({ ...base, state: 'done', kind: 'meeting', title: 'Before the upgrade', startedAt: Date.now() - 30 * 86_400_000 })
    store.db.prepare('INSERT INTO notes (meeting_id, mine) VALUES (?, ?)').run(m.id, '- [ ] Renew the contract\n- [x] Paid invoice')
    return m
  }
  const edited = '- [ ] Renew the contract ^teeee0001\n- [x] Paid invoice ^teeee0002\nmore'
  it('leaving an old note makes no task that no line belongs to; its first edit links lines and tasks', () => {
    const store = newStore(), events: string[] = []
    cleanup.push(appEvents.subscribe((e: { type: string }) => { events.push(e.type) }))
    const m = legacy(store)
    store.settleNoteTasks(m.id)
    expect(store.tasks({ meetingId: m.id })).toEqual([])
    expect(events.filter(e => e === 'task.created')).toEqual([])
    store.setNotes(m.id, { mine: edited }, { typing: true }); store.settleNoteTasks(m.id)
    const t = store.tasks({ meetingId: m.id }).find(x => x.text === 'Renew the contract')!
    expect(t.anchor).toBe('eeee0001')
    store.updateTask(t.id, { priority: 1 })
    store.setTaskDone(t.id, true)
    expect(store.notes(m.id).mine).toContain('- [x] Renew the contract ^teeee0001')
    store.setNotes(m.id, { mine: store.notes(m.id).mine.replace('Renew the contract', 'Ask legal about the renewal terms first') }, { typing: true }); store.settleNoteTasks(m.id)
    expect(store.task(t.id)).toMatchObject({ text: 'Ask legal about the renewal terms first', priority: 1 })
  })
  it('a line with an anchor of its own that finds its task by words gives the task that anchor', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Note', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Call Ann' })
    const t = store.tasks({ meetingId: m.id })[0]
    // the editor gives the line an anchor of its own (the one written was lost on the way)
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tbbbb0001' }, { typing: true })
    expect(store.task(t.id)!.anchor).toBe('bbbb0001')
    store.setTaskDone(t.id, true)
    expect(store.notes(m.id).mine).toBe('- [x] Call Ann ^tbbbb0001')
  })
  it('hidden rows left by a crash go on the next launch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-gate6-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'yogurt.db')
    const s0 = openStore(file)
    const m = s0.createMeeting({ ...base, title: 'Note', startedAt: Date.now() })
    s0.setNotes(m.id, { mine: '- [ ] Send the offer ^taaaa1111' })
    s0.setNotes(m.id, { mine: 'gone' }, { typing: true })
    expect(s0.db.prepare('SELECT count(*) AS n FROM meeting_tasks').get()).toEqual({ n: 1 })
    s0.close()
    const s = openStore(file)
    cleanup.push(() => s.close())
    expect(s.db.prepare('SELECT count(*) AS n FROM meeting_tasks').get()).toEqual({ n: 0 })
  })
  it('deleting a hidden task does nothing: its line back is its task again', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Note', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Send the offer ^taaaa1111\n- [ ] Keep ^tbbbb2222' })
    const t0 = store.tasks({ meetingId: m.id })[0]
    store.setNotes(m.id, { mine: '- [ ] Keep ^tbbbb2222' }, { typing: true })
    expect(store.deleteTask(t0.id)).toBe(false)
    store.setNotes(m.id, { mine: '- [ ] Keep ^tbbbb2222\n- [ ] Send the offer ^taaaa1111' }, { typing: true }); store.settleNoteTasks(m.id)
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Keep', 'Send the offer'])
  })
  it('rollover keeps my own labelled tasks: a day note\'s lines, and an owner that is me', () => {
    const store = newStore()
    const now = new Date(2026, 11, 14, 9).getTime()
    const day = store.dayNote('2026-12-12')!
    store.setNotes(day.id, { mine: '- [ ] **Urgent:** call the bank\n- [ ] plain errand\n- [ ] **Nico:** renew passport' })
    const named = store.createTask({ text: 'Mine by name', owner: 'nico' }), full = store.createTask({ text: 'Mine in full', owner: 'Nico Schmidt' })
    const theirs = store.createTask({ text: 'Theirs', owner: 'Maya' })
    store.moveTasksToDay([named.id, full.id, theirs.id], '2026-12-12')
    const texts = overdueByDay(store, now, now, 'Nico Schmidt').flatMap(d => d.tasks.map(t => t.text))
    expect(texts.sort()).toEqual(['Mine by name', 'Mine in full', 'call the bank', 'plain errand', 'renew passport'])
  })
})
