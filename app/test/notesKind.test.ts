import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openStore, type Store } from '../src/main/store'
import { createNote, initMeetings, startPreparedMeeting } from '../src/main/meeting'
import { resultCards } from '../src/main/searchThread'
import { changesSince } from '../src/main/companion/records'
import { Library } from '../src/main/library/store'
import { meetingLabel } from '../src/main/library/prompt'
import { localApiServer, newLocalApiToken } from '../src/main/api/server'
import { setup, call, json } from './mcpRig'

/** Notes of their own are meetings rows with kind 'note': every reader in plan §2.3 either leaves them out or labels them. */
const dirs: string[] = []
const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f()
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'yogurt-notes-')); dirs.push(d); return d }

let store: Store
const done = { endedAt: 2000, eventId: null, app: 'Zoom', attendees: [{ name: 'Ann Lee', email: 'ann@acme.com' }], state: 'done' as const }
let meeting: ReturnType<Store['createMeeting']>, note: ReturnType<Store['createMeeting']>
beforeEach(() => {
  store = openStore(':memory:'); initMeetings(store)
  meeting = store.createMeeting({ ...done, title: 'Budget review', startedAt: 1000 })
  store.setNotes(meeting.id, { mine: 'travel flat', enhanced: '## Budget\n- Travel stays flat.' })
  note = createNote({ title: 'Garden ideas' })
  store.updateMeeting(note.id, { startedAt: 1500, attendees: [{ name: 'Ann Lee', email: 'ann@acme.com' }] })
  store.setNotes(note.id, { mine: 'plant travel tomatoes' })
})

describe('the kind column', () => {
  it('a new note is kind note, in no folder, titled by the person', () => {
    expect(store.meeting(note.id)).toMatchObject({ kind: 'note', state: 'prepared', title: 'Garden ideas', titleSource: 'user' })
    expect(store.meeting(meeting.id)!.kind).toBeUndefined()
    expect(store.foldersOf(note.id)).toEqual([])
    const f = store.createFolder('Home')
    expect(store.foldersOf(createNote({ folderId: f.id }).id).map((x) => x.id)).toEqual([f.id])
  })
  it('a note that starts recording becomes a meeting', () => {
    expect(startPreparedMeeting(note.id)?.id).toBe(note.id)
    expect(store.meeting(note.id)!.kind).toBeUndefined()
    expect(store.meetings({ limit: 10 }).map((m) => m.id)).toContain(note.id)
  })
  it('backfills once: an older database turns hand-written notes into notes, and nothing with an event or a transcript', () => {
    const file = join(tmp(), 'yogurt.db')
    openStore(file).close()
    const db = new DatabaseSync(file)
    // what a database from before looked like: no kind column, user_version 2
    db.exec("DROP INDEX IF EXISTS meetings_day; ALTER TABLE meetings DROP COLUMN kind; ALTER TABLE meetings DROP COLUMN favorited_at; PRAGMA user_version = 2")
    const add = db.prepare("INSERT INTO meetings (id, title, started_at, attendees, state, event_id) VALUES (?, ?, 1, '[]', ?, ?)")
    add.run('written', 'Ideas', 'prepared', null)
    add.run('agenda', 'Standup', 'prepared', 'evt-1')
    add.run('spoken', 'Started', 'prepared', null)
    add.run('recorded', 'Call', 'done', null)
    db.prepare("INSERT INTO segments (meeting_id, track, start_ms, end_ms, text) VALUES ('spoken', 'me', 0, 1, 'hello')").run()
    db.close()
    const s = openStore(file)
    const kinds = () => Object.fromEntries((s.db.prepare('SELECT id, kind FROM meetings').all() as Array<{ id: string; kind: string }>).map((r) => [r.id, r.kind]))
    expect(kinds()).toEqual({ written: 'note', agenda: 'meeting', spoken: 'meeting', recorded: 'meeting' })
    expect(Number((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)).toBe(4)
    // once only: a prepared row written later stays a meeting
    s.db.prepare("INSERT INTO meetings (id, title, started_at, attendees, state) VALUES ('later', 'x', 1, '[]', 'prepared')").run()
    s.close()
    const again = openStore(file)
    expect((again.db.prepare("SELECT kind FROM meetings WHERE id = 'later'").get() as { kind: string }).kind).toBe('meeting')
    again.close()
  })
})

describe('readers that list only meetings', () => {
  it('Store.meetings and Home cards leave notes out; the Notes page lists only notes', () => {
    expect(store.meetings({ limit: 10 }).map((m) => m.id)).toEqual([meeting.id])
    expect(store.meetingCards({ limit: 10 }).map((m) => m.id)).toEqual([meeting.id])
    expect(store.meetingCards({ limit: 10, kind: 'note' }).map((m) => ({ id: m.id, preview: m.preview }))).toEqual([{ id: note.id, preview: 'plant travel tomatoes' }])
  })
  it("a folder's page holds both, as a note made from it must show there", () => {
    const f = store.createFolder('Mixed')
    store.addToFolder(f.id, meeting.id); store.addToFolder(f.id, note.id)
    expect(store.meetingCards({ limit: 10, folder: f.id }).map((m) => m.id).sort()).toEqual([meeting.id, note.id].sort())
  })
  it('meetingsBetween (Today, the sidebar count) leaves notes out', () => {
    expect(store.meetingsBetween(0, 10_000).map((m) => m.id)).toEqual([meeting.id])
  })
  it('meetingsSince (the local API) leaves notes out', () => {
    expect(store.meetingsSince({ since: 0, limit: 10 }).map((m) => m.id)).toEqual([meeting.id])
  })
  it('the tray reads Home cards: only meetings', () => {
    // index.ts: recent: () => store.meetingCards({ limit: 5 })
    expect(store.meetingCards({ limit: 5 }).every((m) => m.kind !== 'note')).toBe(true)
  })
  it('tidyPrepared never deletes a note, which has no event end', () => {
    store.setNotes(note.id, { mine: '' })
    expect(store.tidyPrepared(Number.MAX_SAFE_INTEGER, () => false)).toBe(0)
    expect(store.meeting(note.id)).toBeDefined()
  })
  it('the state-filtered readers leave notes out', () => {
    expect(store.untranscribedMeetings().map((m) => m.id)).not.toContain(note.id)
    expect(store.unenhancedMeetings().map((m) => m.id)).not.toContain(note.id)
    expect(store.meetingsWithPeople([{ name: 'Ann Lee', email: 'ann@acme.com' }], 10_000, 10).map((x) => x.meeting.id)).toEqual([meeting.id])
  })
})

describe('readers that include notes, labelled', () => {
  it('search finds notes and labels them in the results', () => {
    const hits = store.search('travel', 10)
    expect(hits.map((h) => h.meetingId).sort()).toEqual([meeting.id, note.id].sort())
    const cards = resultCards(store, undefined, hits)
    expect(cards.find((c) => c.meetingId === note.id)?.kind).toBe('note')
    expect(cards.find((c) => c.meetingId === meeting.id)?.kind).toBeUndefined()
    const page = store.searchPage('travel', 10, undefined, {}, true)
    expect(page.total).toBe(2)
  })
  it('Ask reads notes as finished, labelled Note for the model', () => {
    const lib = new Library(store.db)
    const listed = lib.finished()
    expect(listed.map((m) => m.id).sort()).toEqual([meeting.id, note.id].sort())
    expect(listed.find((m) => m.id === note.id)?.note).toBe(true)
    expect(meetingLabel({ title: 'Garden ideas', startedAt: 0, note: true })).toMatch(/^Note: Garden ideas · /)
    expect(meetingLabel({ title: 'Budget review', startedAt: 0 })).toMatch(/^Meeting: Budget review · /)
  })
  it('the phone gets notes like meetings', () => {
    const keys = changesSince(store, 0, 10_000).changes.map((c) => `${c.entity}:${c.id}`)
    expect(keys).toEqual(expect.arrayContaining([`meeting:${note.id}`, `notes:${note.id}`]))
  })
})

describe('the local API', () => {
  it('lists only meetings, also in a folder', async () => {
    const dir = tmp()
    const s = openStore(join(dir, 'yogurt.db'))
    cleanup.push(() => s.close())
    const m = s.createMeeting({ ...done, title: 'Call', startedAt: Date.parse('2026-11-01T17:00:00Z') })
    const n = s.createMeeting({ ...done, state: 'prepared', kind: 'note', title: 'Idea', startedAt: Date.parse('2026-11-02T17:00:00Z') })
    const f = s.createFolder('Both'); s.addToFolder(f.id, m.id); s.addToFolder(f.id, n.id)
    const token = newLocalApiToken()
    const server = localApiServer({ store: s, version: '1', token: () => token, allowWrites: () => false, me: () => 'Sam', now: () => Date.parse('2026-12-11T10:00:00Z'),
      setSummary: () => 'saved', setMyNotes: () => 'saved' })
    await server.apply({ enabled: true, port: 0 })
    cleanup.push(() => server.close())
    const get = async (path: string) => (await (await fetch(`http://127.0.0.1:${server.state().port}${path}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { meetings: Array<{ id: string }> }
    expect((await get('/api/v1/meetings')).meetings.map((x) => x.id)).toEqual([m.id])
    expect((await get(`/api/v1/meetings?folder=${f.id}`)).meetings.map((x) => x.id)).toEqual([m.id])
    expect((await get('/api/v1/meetings?since=2026-01-01T00:00:00Z')).meetings.map((x) => x.id)).toEqual([m.id])
  })
})

describe('AI apps', () => {
  it('list_meetings leaves notes out on every path; list_notes lists them', async () => {
    const { mcp, store: s, older } = setup()
    const f = s.createFolder('Finance')
    const n = s.createMeeting({ endedAt: null, eventId: null, app: null, state: 'prepared', kind: 'note', title: 'Travel ideas', startedAt: Date.parse('2026-11-03T10:00:00Z'), attendees: [{ name: 'Ann Lee', email: 'ann@acme.com' }], folderId: f.id })
    s.setNotes(n.id, { mine: 'travel by train' })
    s.addToFolder(f.id, older.id)
    const ids = (r: Array<{ id: string }>) => r.map((m) => m.id)
    expect(ids(await json(mcp, 'list_meetings'))).not.toContain(n.id)
    expect(ids(await json(mcp, 'list_meetings', { query: 'travel' }))).toEqual([older.id])
    expect(ids(await json(mcp, 'list_meetings', { person: 'ann@acme.com' }))).toEqual([older.id])
    expect(ids(await json(mcp, 'list_meetings', { folder: 'Finance' }))).toEqual([older.id])
    expect(await json(mcp, 'list_notes')).toEqual([{ id: n.id, title: 'Travel ideas', created: '2026-11-03T10:00:00.000Z', folders: [{ id: f.id, name: 'Finance' }], preview: 'travel by train' }])
    expect(await json(mcp, 'list_notes', { folder: 'Finance' })).toHaveLength(1)
    // search finds both, the note labelled
    const found = await json(mcp, 'search', { query: 'travel' }) as Array<{ meeting_id: string; kind?: string }>
    expect(found.find((h) => h.meeting_id === n.id)?.kind).toBe('note')
    expect(found.find((h) => h.meeting_id === older.id)?.kind).toBeUndefined()
  })
  it('create_note is a change: refused while changes are off, and with them on makes a filed note with its text', async () => {
    const off = setup({ changes: false })
    expect((await call(off.mcp, 'create_note', { title: 'Plan' })).text).toContain('"Let AI apps make changes"')
    expect(off.store.meetingCards({ limit: 10, kind: 'note' })).toEqual([])
    const { mcp, store: s, logs } = setup({ changes: true })
    const f = s.createFolder('Home')
    const made = await json(mcp, 'create_note', { title: 'Plan', markdown: '- [ ] buy seeds', folder: 'home' })
    expect(made).toEqual({ id: expect.any(String), title: 'Plan', folders: [{ id: f.id, name: 'Home' }], myNotes: '- [ ] buy seeds' })
    expect(s.meeting(made.id)!.kind).toBe('note')
    expect(logs).toContain(`create_note made ${made.id}`)
    // an unknown folder refuses before anything is made
    expect(await call(mcp, 'create_note', { folder: 'Nope' })).toMatchObject({ isError: true })
    expect(s.meetingCards({ limit: 10, kind: 'note' })).toHaveLength(1)
  })
})

describe('ways out of being a note', () => {
  it('audio given to a note to transcribe makes it a meeting', () => {
    store.updateMeeting(note.id, { transcriptionPending: true, transcriptionState: 'preparing' })
    expect(store.meeting(note.id)!.kind).toBeUndefined()
  })
  it('an edit that keeps it prepared leaves it a note', () => {
    store.updateMeeting(note.id, { title: 'Renamed' })
    expect(store.meeting(note.id)!.kind).toBe('note')
  })
})
