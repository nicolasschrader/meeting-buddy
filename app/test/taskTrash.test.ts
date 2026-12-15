import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { exportBackup } from '../src/main/backup'
import { purgeTrash } from '../src/main/trash'
import { unpack } from '../src/main/zip'
import { TRASH_DAYS } from '../src/shared/trash'

/** Phase 7: tasks get a Trash of their own (binned_at), apart from the lines hidden while typing (trashed_at). */
const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
const tmp = () => { const dir = mkdtempSync(join(tmpdir(), 'mb-task-trash-')); cleanup.push(() => rmSync(dir, { recursive: true, force: true })); return dir }
function newStore(file = join(tmp(), 'yogurt.db')): Store {
  const store = openStore(file)
  cleanup.push(() => store.close())
  return store
}
const DAY = 24 * 60 * 60 * 1000
const note = { endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared' as const, kind: 'note' as const }
const meeting = { endedAt: null, eventId: null, app: 'Zoom', attendees: [], state: 'done' as const }
const SUMMARY = ['## Next steps', '- **Maya:** Send the revised quote to Acme', '- **You:** Book the security review'].join('\n')
const count = (s: Store, id: string) => Number((s.db.prepare('SELECT count(*) AS n FROM meeting_tasks WHERE id = ?').get(id) as { n: number }).n)
const row = (s: Store, id: string) => s.db.prepare('SELECT deleted, binned_at, trashed_at, source FROM meeting_tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined

describe('the Trash for tasks', () => {
  it('never lists a line hidden while typing, and a hidden line is no task to trash', () => {
    const s = newStore()
    const m = s.createMeeting({ ...note, title: 'Note', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111\n- [ ] Book room ^tbbbb2222' })
    const call = s.tasks({ meetingId: m.id }).find(t => t.text === 'Call Tom')!
    // the line cut while typing: hidden, waiting for settle
    s.setNotes(m.id, { mine: '- [ ] Book room ^tbbbb2222' }, { typing: true })
    expect(row(s, call.id)).toMatchObject({ deleted: 0, binned_at: null })
    expect(row(s, call.id)!.trashed_at).not.toBeNull()
    expect(s.trashedTasks()).toEqual([])
    expect(s.deleteTask(call.id)).toBe(false)
    expect(s.trashedTasks()).toEqual([])
  })

  it('keeps a trashed typed task through settle, quit and the next launch, while its hidden neighbour goes', () => {
    const file = join(tmp(), 'yogurt.db')
    const s = openStore(file)
    const m = s.createMeeting({ ...note, title: 'Note', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111\n- [ ] Book room ^tbbbb2222\n- [ ] Pay rent ^tcccc3333' })
    const [call, book, pay] = ['Call Tom', 'Book room', 'Pay rent'].map(text => s.tasks({ meetingId: m.id }).find(t => t.text === text)!)
    expect(s.deleteTask(call.id)).toBe(true)
    // its line taken out while it is in the Trash, and another line with it (that one only hidden)
    s.setNotes(m.id, { mine: '- [ ] Book room ^tbbbb2222' }, { typing: true })
    s.settleNoteTasks(m.id)
    s.settlePendingNoteTasks()
    expect(count(s, pay.id)).toBe(0)
    expect(s.trashedTasks().map(t => t.id)).toEqual([call.id])
    s.close()
    const again = newStore(file)
    expect(again.trashedTasks().map(t => t.id)).toEqual([call.id])
    expect(again.tasks({ meetingId: m.id }).map(t => t.id)).toEqual([book.id])
  })

  it('a trashed task whose line is still there stays out while the line is edited, and comes back on restore', () => {
    const s = newStore()
    const m = s.createMeeting({ ...note, title: 'Note', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111' })
    const call = s.tasks({ meetingId: m.id })[0]
    s.updateTask(call.id, { priority: 1 })
    s.deleteTask(call.id)
    s.setNotes(m.id, { mine: '- [ ] Call Tom today ^taaaa1111' })
    expect(s.tasks({ meetingId: m.id })).toEqual([])
    expect(s.trashedTasks()[0]).toMatchObject({ id: call.id, trashedAt: expect.any(Number) })
    expect(s.restoreTask(call.id)).toBe(true)
    expect(s.restoreTask(call.id)).toBe(false)
    expect(s.task(call.id)).toMatchObject({ id: call.id, source: 'note', priority: 1, anchor: 'aaaa1111' })
    expect(s.task(call.id)!.trashedAt).toBeUndefined()
    // next save of the notes takes the line's words again
    s.setNotes(m.id, { mine: '- [ ] Call Tom today ^taaaa1111 ' })
    expect(s.task(call.id)?.text).toBe('Call Tom today')
  })

  it('restoring a typed task whose line went makes it a task of its own, which the next save leaves alone', () => {
    const s = newStore()
    const m = s.createMeeting({ ...note, title: 'Note', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111\n- [ ] Book room ^tbbbb2222' })
    const call = s.tasks({ meetingId: m.id }).find(t => t.text === 'Call Tom')!
    s.deleteTask(call.id)
    s.setNotes(m.id, { mine: '- [ ] Book room ^tbbbb2222' })
    expect(s.restoreTask(call.id)).toBe(true)
    expect(s.task(call.id)).toMatchObject({ source: 'manual', meetingId: m.id })
    expect(s.task(call.id)!.anchor).toBeUndefined()
    s.setNotes(m.id, { mine: '- [ ] Book room ^tbbbb2222\nmore' })
    s.settlePendingNoteTasks()
    expect(s.task(call.id)?.text).toBe('Call Tom')
  })

  it('a summary task: trashed, the summary written again leaves it out; erased, its tombstone stays', () => {
    const s = newStore()
    const m = s.createMeeting({ ...meeting, title: 'Acme', startedAt: Date.now() })
    s.setNotes(m.id, { enhanced: SUMMARY })
    s.announceTasks(m.id)
    const quote = s.tasks({ meetingId: m.id }).find(t => t.text.startsWith('Send'))!
    s.deleteTask(quote.id)
    s.setNotes(m.id, { enhanced: SUMMARY.replace('Send the revised quote to Acme', 'send the revised quote to Acme!') })
    expect(s.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Book the security review'])
    expect(s.trashedTasks().map(t => t.id)).toEqual([quote.id])
    expect(s.eraseTrashedTasks({ ids: [quote.id] })).toBe(1)
    expect(s.trashedTasks()).toEqual([])
    expect(row(s, quote.id)).toMatchObject({ deleted: 1, binned_at: null })
    s.setNotes(m.id, { enhanced: SUMMARY + '\n' })
    expect(s.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Book the security review'])
    // a tombstone is no task in the Trash: it can't be restored
    expect(s.restoreTask(quote.id)).toBe(false)
  })

  it(`purgeTrash erases tasks in the Trash longer than ${TRASH_DAYS} days: a hand-made one goes, a summary one stays a tombstone`, async () => {
    const s = newStore()
    const now = Date.now()
    const m = s.createMeeting({ ...meeting, title: 'Acme', startedAt: now })
    s.setNotes(m.id, { enhanced: SUMMARY })
    const [quote, review] = s.tasks({ meetingId: m.id })
    const old = s.createTask({ text: 'Old one' }), recent = s.createTask({ text: 'Recent one' })
    s.deleteTask(old.id, now - (TRASH_DAYS + 1) * DAY)
    s.deleteTask(quote.id, now - (TRASH_DAYS + 2) * DAY)
    s.deleteTask(recent.id, now - DAY)
    await purgeTrash({ store: s, remove: async () => 'deleted' }, now)
    expect(count(s, old.id)).toBe(0)
    expect(row(s, quote.id)).toMatchObject({ deleted: 1, binned_at: null })
    expect(s.trashedTasks().map(t => t.id)).toEqual([recent.id])
    expect(s.task(review.id)).toBeDefined()
    expect(s.restoreTask(recent.id)).toBe(true)
    expect(s.eraseTrashedTasks()).toBe(0)
  })

  it('Empty Trash (no ids) erases every task in it', () => {
    const s = newStore()
    const a = s.createTask({ text: 'A' }), b = s.createTask({ text: 'B' })
    s.deleteTask(a.id); s.deleteTask(b.id)
    expect(s.eraseTrashedTasks()).toBe(2)
    expect(count(s, a.id) + count(s, b.id)).toBe(0)
  })

  it('a backup leaves hidden lines out and carries tasks in the Trash with their time there', async () => {
    const s = newStore()
    const m = s.createMeeting({ ...note, title: 'Note', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111\n- [ ] Book room ^tbbbb2222\n- [ ] Pay rent ^tcccc3333' })
    const [call, book, pay] = ['Call Tom', 'Book room', 'Pay rent'].map(text => s.tasks({ meetingId: m.id }).find(t => t.text === text)!)
    s.deleteTask(book.id, 1234)
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111\n- [ ] Book room ^tbbbb2222' }, { typing: true })
    const out = join(tmp(), 'backup.zip'), look = tmp()
    await exportBackup({ db: s.db, meetingsDir: tmp(), out, appVersion: '1' })
    await unpack(out, look)
    const db = new DatabaseSync(join(look, 'yogurt.db'))
    cleanup.push(() => db.close())
    const rows = db.prepare('SELECT id, deleted, binned_at, trashed_at FROM meeting_tasks ORDER BY text').all()
    expect(rows).toEqual([
      { id: book.id, deleted: 1, binned_at: 1234, trashed_at: null },
      { id: call.id, deleted: 0, binned_at: null, trashed_at: null },
    ])
    expect(rows.some(r => r.id === pay.id)).toBe(false)
  })

  it('a database from before the Trash for tasks gets the column, and its hidden rows are still purged at launch', () => {
    const file = join(tmp(), 'yogurt.db')
    const s = openStore(file)
    const m = s.createMeeting({ ...note, title: 'Note', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111' })
    const call = s.tasks({ meetingId: m.id })[0]
    s.close()
    // as an older build left it: no binned_at, one hidden line, one old tombstone
    const raw = new DatabaseSync(file)
    raw.exec('ALTER TABLE meeting_tasks DROP COLUMN binned_at')
    raw.prepare("INSERT INTO meeting_tasks (id, meeting_id, text, source, created_at, updated_at, trashed_at) VALUES ('hidden-1', ?, 'Gone', 'note', 1, 1, 5)").run(m.id)
    raw.prepare("INSERT INTO meeting_tasks (id, meeting_id, text, source, created_at, updated_at, deleted) VALUES ('tomb-1', ?, 'Tomb', 'summary', 1, 1, 1)").run(m.id)
    raw.close()
    const again = newStore(file)
    expect(again.db.prepare("SELECT 1 AS ok FROM pragma_table_info('meeting_tasks') WHERE name = 'binned_at'").get()).toEqual({ ok: 1 })
    expect(count(again, 'hidden-1')).toBe(0)
    expect(again.trashedTasks()).toEqual([])
    expect(again.task(call.id)).toBeDefined()
  })
})

describe('restoring finds the line the way the sync does', () => {
  const live = (s: Store, id: string) => s.tasks({ meetingId: id }).map(t => `${t.text}|${t.source}`).sort()
  it('a summary written again (same words, no anchors): restored, it keeps its line, and the next save adds no copy', () => {
    const s = newStore()
    const m = s.createMeeting({ ...meeting, title: 'Acme', startedAt: Date.now() })
    s.setNotes(m.id, { enhanced: SUMMARY })
    s.announceTasks(m.id)
    const quote = s.tasks({ meetingId: m.id }).find(t => t.text.startsWith('Send'))!
    s.deleteTask(quote.id)
    s.setNotes(m.id, { enhanced: SUMMARY })
    s.announceTasks(m.id)
    expect(s.restoreTask(quote.id)).toBe(true)
    expect(s.task(quote.id)).toMatchObject({ source: 'summary', anchor: quote.anchor })
    expect(s.notes(m.id).enhanced).toContain('^t' + quote.anchor)
    s.setNotes(m.id, { enhanced: s.notes(m.id).enhanced + '\n\nmore' })
    expect(s.announceTasks(m.id)).toEqual([])
    expect(live(s, m.id)).toEqual(['Book the security review|summary', 'Send the revised quote to Acme|summary'])
  })
  it('a Next steps bullet never given an anchor, its line gone: restored, it is a task of its own the next save keeps', () => {
    const s = newStore()
    const m = s.createMeeting({ ...meeting, title: 'Acme', startedAt: Date.now() })
    s.setNotes(m.id, { enhanced: SUMMARY })
    const quote = s.tasks({ meetingId: m.id }).find(t => t.text.startsWith('Send'))!
    expect(quote.anchor ?? null).toBeNull()
    s.deleteTask(quote.id)
    s.setNotes(m.id, { enhanced: ['## Next steps', '- **You:** Book the security review'].join('\n') })
    expect(s.restoreTask(quote.id)).toBe(true)
    expect(s.task(quote.id)!.source).toBe('manual')
    s.setNotes(m.id, { enhanced: ['## Next steps', '- **You:** Book the security review', '', 'x'].join('\n') })
    expect(s.task(quote.id)).toBeDefined()
  })
  it('an anchored summary line reworded keeps its task by the anchor', () => {
    const s = newStore()
    const m = s.createMeeting({ ...meeting, title: 'Acme', startedAt: Date.now() })
    s.setNotes(m.id, { enhanced: SUMMARY })
    s.announceTasks(m.id)
    const quote = s.tasks({ meetingId: m.id }).find(t => t.text.startsWith('Send'))!
    s.deleteTask(quote.id)
    s.setNotes(m.id, { enhanced: s.notes(m.id).enhanced!.replace('Send the revised', 'Send the final revised') })
    expect(s.restoreTask(quote.id)).toBe(true)
    s.setNotes(m.id, { enhanced: s.notes(m.id).enhanced + '\n' })
    expect(s.tasks({ meetingId: m.id }).filter(t => t.text.includes('revised')).map(t => t.id)).toEqual([quote.id])
  })
  it('a typed line that lost its anchor (the phone) is found by its words, gets the anchor back, and stays one task', () => {
    const s = newStore()
    const m = s.createMeeting({ ...note, title: 'N', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111' })
    const call = s.tasks({ meetingId: m.id })[0]
    s.deleteTask(call.id)
    s.setNotes(m.id, { mine: '- [ ] Call Tom' })
    expect(s.restoreTask(call.id)).toBe(true)
    expect(s.task(call.id)!.source).toBe('note')
    expect(s.notes(m.id).mine).toContain('^taaaa1111')
    s.setNotes(m.id, { mine: s.notes(m.id).mine + '\nx' })
    expect(s.tasks({ meetingId: m.id }).filter(t => t.text === 'Call Tom').map(t => t.id)).toEqual([call.id])
  })
  it('restoring a typed task leaves a neighbour hidden while typing as it is (hidden, not deleted)', () => {
    const s = newStore()
    const m = s.createMeeting({ ...note, title: 'N', startedAt: Date.now() })
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111\n- [ ] Book room ^tbbbb2222' })
    const [call, book] = ['Call Tom', 'Book room'].map(x => s.tasks({ meetingId: m.id }).find(t => t.text === x)!)
    s.deleteTask(call.id)
    s.setNotes(m.id, { mine: '- [ ] Call Tom ^taaaa1111' }, { typing: true })
    expect(row(s, book.id)!.trashed_at).not.toBeNull()
    expect(s.restoreTask(call.id)).toBe(true)
    expect(row(s, book.id)).toMatchObject({ deleted: 0 })
    expect(row(s, book.id)!.trashed_at).not.toBeNull()
  })
  it("a trashed meeting's task waits with the meeting, not in the task Trash", () => {
    const s = newStore()
    const m = s.createMeeting({ ...meeting, title: 'Acme', startedAt: Date.now() })
    s.setNotes(m.id, { enhanced: SUMMARY })
    const quote = s.tasks({ meetingId: m.id })[0]
    s.deleteTask(quote.id)
    s.trashMeeting(m.id)
    expect(s.trashedTasks()).toEqual([])
    s.restoreMeeting(m.id)
    expect(s.trashedTasks().map(t => t.id)).toEqual([quote.id])
  })
})

describe('favorites', () => {
  it('lists the last starred first and leaves out what is deleted, in the Trash or hidden', () => {
    const s = newStore()
    const m = s.createMeeting({ ...meeting, title: 'Weekly', startedAt: 1000, attendees: [{ name: 'Ada', email: 'ada@acme.com' }] })
    const n = s.createMeeting({ ...note, title: 'Ideas', startedAt: 2000 })
    const gone = s.createMeeting({ ...note, title: 'Old', startedAt: 3000 })
    const task = s.createTask({ text: 'Send deck' }), binned = s.createTask({ text: 'Binned' })
    expect(s.setFavorite('meeting', m.id, true, 10)).toBe(true)
    expect(s.setFavorite('task', task.id, true, 30)).toBe(true)
    expect(s.setFavorite('meeting', n.id, true, 20)).toBe(true)
    expect(s.setFavorite('person', 'ADA@acme.com', true, 40)).toBe(true)
    s.setFavorite('meeting', gone.id, true, 50); s.trashMeeting(gone.id)
    s.setFavorite('task', binned.id, true, 60); s.deleteTask(binned.id)
    expect(s.setFavorite('person', 'nobody@nowhere.com', true)).toBe(false)
    expect(s.setFavorite('task', binned.id, true)).toBe(false)
    // starring again keeps its place
    s.setFavorite('meeting', m.id, true, 99)
    expect(s.favorites().map(f => [f.kind, f.title])).toEqual([['person', 'Ada'], ['task', 'Send deck'], ['note', 'Ideas'], ['meeting', 'Weekly']])
    expect(s.meeting(m.id)?.favoritedAt).toBe(10)
    expect(s.task(task.id)?.favoritedAt).toBe(30)
    expect(s.person('ada@acme.com')?.favoritedAt).toBe(40)
    s.setFavorite('meeting', m.id, false)
    s.restoreMeeting(gone.id)
    expect(s.favorites().map(f => f.title)).toEqual(['Old', 'Ada', 'Send deck', 'Ideas'])
    expect(s.meeting(m.id)?.favoritedAt).toBeUndefined()
  })
})
