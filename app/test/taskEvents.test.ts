import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { appEvents, APP_EVENTS } from '../src/main/events'

/** task.updated and task.completed: said once per real change a reader sees, never for a hidden or binned task */
const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'mb-task-events-'))
  const store: Store = openStore(join(dir, 'yogurt.db'))
  const seen: Array<[string, string]> = []
  const off = appEvents.subscribe((e) => { if (e.type === 'task.updated' || e.type === 'task.completed') seen.push([e.type, String((e.data.task as { text: string }).text)]) })
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close(), off)
  const note = store.createMeeting({ endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared', kind: 'note', title: 'Note', startedAt: Date.now() })
  return { store, seen, note }
}

describe('task events', () => {
  it('are on the event list the API streams and webhooks read', () => {
    expect(APP_EVENTS).toEqual(expect.arrayContaining(['task.created', 'task.updated', 'task.completed']))
  })

  it('ticking says completed once, opening it again says updated, ticking a done task again says nothing', () => {
    const { store, seen } = rig()
    const t = store.createTask({ text: 'Send the offer' })
    store.setTaskDone(t.id, true)
    store.setTaskDone(t.id, true)
    store.setTaskDone(t.id, false)
    expect(seen).toEqual([['task.completed', 'Send the offer'], ['task.updated', 'Send the offer']])
  })

  it('edits say updated with the task as it is now; no change, no event', () => {
    const { store, seen } = rig()
    const t = store.createTask({ text: 'Send the offer' })
    store.updateTask(t.id, { text: 'Send the new offer' })
    store.updateTask(t.id, { priority: 0 })
    store.moveTasksToDay([t.id], '2026-12-18')
    expect(seen).toEqual([['task.updated', 'Send the new offer'], ['task.updated', 'Send the new offer']])
  })

  it('a box ticked in the editor says completed; the rail\'s tick and the editor\'s save of it say it once', () => {
    const { store, seen, note } = rig()
    store.setNotes(note.id, { mine: '- [ ] Book the room' })
    const anchored = store.notes(note.id).mine
    store.setNotes(note.id, { mine: anchored.replace('- [ ]', '- [x]') })
    expect(seen).toEqual([['task.completed', 'Book the room']])
    // the rail ticks it open with the note open: the editor writes the line, its save brings the same state
    const [task] = store.tasks({ meetingId: note.id })
    store.setTaskDone(task.id, false, { written: true })
    store.setNotes(note.id, { mine: anchored })
    expect(seen).toEqual([['task.completed', 'Book the room'], ['task.updated', 'Book the room']])
  })

  it('a line taken out while typing (hidden) or a task in the Trash says nothing', () => {
    const { store, seen, note } = rig()
    store.setNotes(note.id, { mine: '- [ ] Book the room\n- [ ] Call Ann' })
    const [room, ann] = store.tasks({ meetingId: note.id })
    const lines = store.notes(note.id).mine.split('\n')
    // the room's line is cut while typing: its task is hidden (trashed_at), not gone
    store.setNotes(note.id, { mine: lines[1] }, { typing: true })
    expect(store.db.prepare('SELECT trashed_at FROM meeting_tasks WHERE id = ?').get(room.id)).toMatchObject({ trashed_at: expect.any(Number) })
    store.setTaskDone(room.id, true)
    store.updateTask(room.id, { text: 'Book the big room' })
    store.moveTasksToDay([room.id], '2026-12-18')
    expect(store.deleteTask(ann.id)).toBe(true)
    store.setTaskDone(ann.id, true)
    store.updateTask(ann.id, { text: 'Call Ann back' })
    expect(seen).toEqual([])
  })

  it('a summary\'s tasks say nothing until they were announced', () => {
    const { store, seen, note } = rig()
    store.setNotes(note.id, { enhanced: '## Next steps\n- Send the deck' })
    store.setNotes(note.id, { enhanced: '## Next steps\n- [x] Send the deck' })
    expect(seen).toEqual([])
    store.announceTasks(note.id)
    const was = store.notes(note.id).enhanced!
    store.setNotes(note.id, { enhanced: was.replace('- [x] Send the deck', '- [ ] Send the deck') })
    expect(seen).toEqual([['task.updated', 'Send the deck']])
  })

  it('a summary task not yet announced says nothing when ticked or edited from the rail', () => {
    const { store, seen } = rig()
    const m = store.createMeeting({ endedAt: 2000, eventId: null, app: null, attendees: [], state: 'done', title: 'Sync', startedAt: 1000 })
    store.syncSummaryItems(m.id, '## Next steps\n- Send the offer')
    const [t] = store.tasks({ meetingId: m.id })
    store.updateTask(t.id, { priority: 1 })
    store.setTaskDone(t.id, true)
    store.moveTasksToDay([t.id], '2026-12-18')
    expect(seen).toEqual([])
  })
})
