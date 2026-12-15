import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { initMeetings } from '../src/main/meeting'
import { applyTaskOp, changesSince, type Change } from '../src/main/companion/records'
import { createHandlers } from '../src/main/companion/handlers'

/** Tasks on the iPhone: a `task` record per task, ticked (toggleTask) and added (addTask) there the way the rail does it */
let store: Store
beforeEach(() => { store = openStore(':memory:'); initMeetings(store) })
const head = () => changesSince(store, 0, 10_000).cursor
const tasksIn = (changes: Change[]) => changes.filter((c) => c.entity === 'task')
/** the rail's tick with no note open: the store writes the "- [ ]" line too */
const tickTask = vi.fn(async (id: string, done: boolean) => !!store.setTaskDone(id, done))
const note = () => store.createMeeting({ endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared', kind: 'note', title: 'Plan', startedAt: 1000 })

describe('companion tasks', () => {
  it('a task is a record; a day\'s task names its day, never the day note the phone does not get', () => {
    const m = note()
    const day = store.dayNote('2026-12-13')!
    const since = head()
    store.setNotes(m.id, { mine: '- [ ] Book the room' })
    store.setNotes(day.id, { mine: '- [ ] Water the plants' })
    const own = store.createTask({ text: 'Call Ann', priority: 2 })
    const recs = tasksIn(changesSince(store, since, 100, { tasks: true }).changes).map((c) => c.record)
    expect(recs).toEqual(expect.arrayContaining([
      expect.objectContaining({ meetingId: m.id, dayKey: null, text: 'Book the room', done: false, priority: 0 }),
      expect.objectContaining({ meetingId: null, dayKey: '2026-12-13', text: 'Water the plants', dueAt: new Date(2026, 11, 13, 12).getTime(), hasDueTime: false }),
      { id: own.id, meetingId: null, dayKey: null, text: 'Call Ann', done: false, owner: null, dueAt: null, hasDueTime: false, priority: 2, completedAt: null },
    ]))
    // the day note itself stays on this Mac, its text too
    expect(changesSince(store, since, 100, { tasks: true }).changes.filter((c) => c.id === day.id).every((c) => c.deleted)).toBe(true)
  })

  it('a line hidden while typing and a task in the Trash read as deleted', () => {
    const m = note()
    store.setNotes(m.id, { mine: '- [ ] Book the room\n- [ ] Call Ann' })
    const [room, ann] = store.tasks({ meetingId: m.id })
    const since = head()
    store.setNotes(m.id, { mine: store.notes(m.id).mine.split('\n')[1] }, { typing: true })
    store.deleteTask(ann.id)
    expect(tasksIn(changesSince(store, since, 100, { tasks: true }).changes)).toEqual(expect.arrayContaining([{ entity: 'task', id: room.id, deleted: true }, { entity: 'task', id: ann.id, deleted: true }]))
  })

  it('toggleTask round trip: ticked on the phone, the note\'s line is ticked on the Mac and the phone pulls it back', async () => {
    const m = note()
    store.setNotes(m.id, { mine: 'Plan\n- [ ] Book the room' })
    const since = head()
    const [task] = tasksIn(changesSince(store, 0, 500, { tasks: true }).changes).map((c) => c.record as { id: string })
    expect(await applyTaskOp(store, { kind: 'toggleTask', taskId: task.id, done: true }, { tickTask })).toEqual({ applied: true })
    expect(tickTask).toHaveBeenCalledWith(task.id, true)
    expect(store.notes(m.id).mine).toMatch(/^Plan\n- \[x\] Book the room \^t[0-9a-z]{8}$/)
    const back = changesSince(store, since, 100, { tasks: true }).changes
    expect(tasksIn(back).map((c) => c.record)).toEqual([expect.objectContaining({ id: task.id, done: true, completedAt: expect.any(Number) })])
    // the notes record the phone gets has no line ids
    expect(back.find((c) => c.entity === 'notes')?.record).toMatchObject({ mine: 'Plan\n- [x] Book the room' })
    await expect(applyTaskOp(store, { kind: 'toggleTask', taskId: 'gone-task', done: true }, { tickTask })).rejects.toThrow('gone')
  })

  it('addTask adds a task of the person\'s own once, even when the phone sends it again', async () => {
    const m = note()
    const tasksChanged = vi.fn()
    await applyTaskOp(store, { kind: 'addTask', taskId: 'phone-task-1', text: '  Buy   milk ', meetingId: m.id }, { tickTask, tasksChanged })
    await applyTaskOp(store, { kind: 'addTask', taskId: 'phone-task-1', text: 'Buy milk', meetingId: m.id }, { tickTask, tasksChanged })
    expect(store.tasks().map((t) => [t.id, t.text, t.meetingId, t.source])).toEqual([['phone-task-1', 'Buy milk', m.id, 'manual']])
    expect(tasksChanged).toHaveBeenCalledTimes(1)
    await expect(applyTaskOp(store, { kind: 'addTask', taskId: 'phone-task-2', text: ' ' }, { tickTask })).rejects.toThrow('bad-op')
    const day = store.dayNote('2026-12-13')!
    await expect(applyTaskOp(store, { kind: 'addTask', taskId: 'phone-task-3', text: 'x', meetingId: day.id }, { tickTask })).rejects.toThrow('gone')
  })

  it('the phone\'s op request checks its fields and answers with the code', async () => {
    const m = note()
    store.setNotes(m.id, { mine: '- [ ] Book the room' })
    const [task] = store.tasks()
    const handlers = createHandlers({ store, uploadDir: join(tmpdir(), 'mb-companion-tasks-none'), hello: vi.fn(), ask: vi.fn(), audioFiles: vi.fn(), importRecording: vi.fn(),
      log: vi.fn(), now: Date.now, ops: { notesRewrite: vi.fn(), tickTask } })
    const op = async (body: object) => { const send = vi.fn(async (_m: object) => {}); await handlers.handle({ id: '1', type: 'op', body }, send); return send.mock.calls[0][0] }
    expect(await op({ kind: 'toggleTask', taskId: task.id, done: true })).toEqual({ id: '1', type: 'ok', body: { applied: true } })
    expect(store.task(task.id)?.done).toBe(true)
    expect(await op({ kind: 'toggleTask', taskId: task.id })).toMatchObject({ type: 'error', body: { code: 'bad-request' } })
    expect(await op({ kind: 'toggleTask', taskId: 'nope', done: true })).toMatchObject({ type: 'error', body: { code: 'gone' } })
    expect(await op({ kind: 'addTask', taskId: 'p-1', text: 'From the phone' })).toMatchObject({ type: 'ok' })
    expect(store.task('p-1')?.text).toBe('From the phone')
  })

  it('a database whose phone log is from before tasks sends its tasks once on upgrade', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-companion-'))
    try {
      const a = openStore(join(dir, 'yogurt.db'))
      const t = a.createTask({ text: 'Older task' })
      // as version 1 left it: no task triggers, no task rows in the log
      for (const r of a.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'companion\\_meeting\\_tasks%' ESCAPE '\\'").all()) a.db.exec(`DROP TRIGGER "${String(r.name)}"`)
      a.db.exec("DELETE FROM companion_changes WHERE entity = 'task'; UPDATE companion_meta SET value = '1' WHERE key = 'triggers'")
      a.close()
      const b = openStore(join(dir, 'yogurt.db'))
      expect(tasksIn(changesSince(b, 0, 500, { tasks: true }).changes).map((c) => c.id)).toEqual([t.id])
      const since = changesSince(b, 0, 500, { tasks: true }).cursor
      b.setTaskDone(t.id, true)
      expect(tasksIn(changesSince(b, since, 10, { tasks: true }).changes).map((c) => c.id)).toEqual([t.id])
      b.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('a phone that doesn\'t say it knows tasks gets none; one that does gets another epoch, so it pulls them all from 0', async () => {
    const m = note()
    store.setNotes(m.id, { mine: '- [ ] Book the room' })
    const own = store.createTask({ text: 'Call Ann' })
    const old = changesSince(store, 0, 10_000)
    expect(tasksIn(old.changes)).toEqual([])
    const knows = changesSince(store, 0, 10_000, { tasks: true })
    expect(knows.epoch).not.toBe(old.epoch)
    expect(tasksIn(knows.changes).map((c) => c.id).sort()).toEqual([store.tasks({ meetingId: m.id })[0].id, own.id].sort())
    const handlers = createHandlers({ store, uploadDir: join(tmpdir(), 'mb-companion-tasks-none'), hello: vi.fn(() => ({ desktopId: 'd', desktopName: 'Mac', desktopVersion: '1' })), ask: vi.fn(),
      audioFiles: vi.fn(), importRecording: vi.fn(), log: vi.fn(), now: Date.now, ops: { notesRewrite: vi.fn(), tickTask } })
    const replies: Array<{ body: { epoch: string; changes?: Change[] } }> = []
    const send = async (r: object) => { replies.push(r as never) }
    await handlers.handle({ id: '1', type: 'hello', body: { schema: 1 } }, send)
    await handlers.handle({ id: '2', type: 'hello', body: { schema: 1, tasks: true } }, send)
    await handlers.handle({ id: '3', type: 'pull', body: { since: 0 } }, send)
    await handlers.handle({ id: '4', type: 'pull', body: { since: 0, tasks: true } }, send)
    expect(replies.map((r) => r.body.epoch)).toEqual([old.epoch, knows.epoch, old.epoch, knows.epoch])
    expect(tasksIn(replies[2].body.changes!)).toEqual([])
    expect(tasksIn(replies[3].body.changes!)).toHaveLength(2)
  })

  it('a meeting in the Trash takes its tasks off the phone; restored, they come back', () => {
    const m = note()
    store.setNotes(m.id, { mine: '- [ ] Book the room' })
    const [t] = store.tasks({ meetingId: m.id })
    let since = changesSince(store, 0, 10_000, { tasks: true }).cursor
    store.trashMeeting(m.id)
    expect(tasksIn(changesSince(store, since, 100, { tasks: true }).changes)).toEqual([{ entity: 'task', id: t.id, deleted: true }])
    since = changesSince(store, 0, 10_000, { tasks: true }).cursor
    store.restoreMeeting(m.id)
    expect(tasksIn(changesSince(store, since, 100, { tasks: true }).changes)).toEqual([expect.objectContaining({ id: t.id, record: expect.objectContaining({ text: 'Book the room' }) })])
  })

  it('saving notes or a summary sends the phone only the tasks that changed', () => {
    const m = note()
    store.setNotes(m.id, { mine: '- [ ] Book the room\n- [ ] Call Ann', enhanced: '## Next steps\n- Send the deck\n- Print the guide' })
    store.announceTasks(m.id)
    const deck = store.tasks({ meetingId: m.id }).find((t) => t.text === 'Send the deck')!
    const since = changesSince(store, 0, 10_000, { tasks: true }).cursor
    store.setNotes(m.id, { mine: `${store.notes(m.id).mine}\nmore words`, enhanced: `${store.notes(m.id).enhanced}\n\nmore words` })
    expect(tasksIn(changesSince(store, since, 100, { tasks: true }).changes)).toEqual([])
    store.setTaskDone(deck.id, true)
    expect(tasksIn(changesSince(store, since, 100, { tasks: true }).changes).map((c) => c.id)).toEqual([deck.id])
  })
})
