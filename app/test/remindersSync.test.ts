import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { initMeetings } from '../src/main/meeting'
import { appleReminders, memoryReminders, READ_SCRIPT, WRITE_SCRIPT } from '../src/main/reminders/apple'
import { createRemindersSync } from '../src/main/reminders/index'
import { RemindersError, syncReminders, taskIdIn, type ReminderItem } from '../src/main/reminders/sync'
import { loadSettings } from '../src/main/settings'

const LIST = 'Meeting Buddy'
let store: Store, backend: ReturnType<typeof memoryReminders>
beforeEach(() => { store = openStore(':memory:'); initMeetings(store); backend = memoryReminders() })
const tick = vi.fn(async (id: string, done: boolean) => !!store.setTaskDone(id, done))
const sync = () => syncReminders({ store, backend, list: LIST, tick })
const reminders = () => backend.data.get(LIST) ?? []
const reminderOf = (taskId: string) => reminders().find((r) => taskIdIn(r.notes) === taskId)!
const edit = (id: string, patch: Partial<ReminderItem>) => { const items = reminders(); const i = items.findIndex((r) => r.id === id); items[i] = { ...items[i], ...patch } }

describe('tasks and Apple Reminders, both ways', () => {
  it('an open task becomes a reminder with its words, date, priority and a link back; a second sync changes nothing', async () => {
    const due = new Date(2026, 11, 20, 15, 30).getTime()
    const t = store.createTask({ text: 'Send the deck', dueAt: due, hasDueTime: true, priority: 1 })
    const first = await sync()
    expect(first).toMatchObject({ created: 1, imported: 0 })
    expect(reminderOf(t.id)).toMatchObject({ title: 'Send the deck', completed: false, due, allDay: false, priority: 1 })
    expect(store.task(t.id)!.reminderId).toBe(reminderOf(t.id).id)
    const write = vi.spyOn(backend, 'write')
    expect(await sync()).toEqual({ created: 0, updated: 0, removed: 0, imported: 0, ticked: 0, pulled: 0, binned: 0 })
    expect(write).not.toHaveBeenCalled()
  })

  it('ticked here: ticked in Reminders; ticked in Reminders: ticked here, through the rail\'s tick, and no echo', async () => {
    const a = store.createTask({ text: 'A' }), b = store.createTask({ text: 'B' })
    await sync()
    store.setTaskDone(a.id, true)
    expect(await sync()).toMatchObject({ updated: 1 })
    expect(reminderOf(a.id).completed).toBe(true)
    edit(reminderOf(b.id).id, { completed: true })
    tick.mockClear()
    expect(await sync()).toMatchObject({ ticked: 1, updated: 0 })
    expect(tick).toHaveBeenCalledWith(b.id, true)
    expect(store.task(b.id)!.done).toBe(true)
    expect(await sync()).toMatchObject({ ticked: 0, updated: 0 })
  })

  it('renamed in Reminders: renamed here; renamed here: renamed there; renamed on both: the Mac wins', async () => {
    const t = store.createTask({ text: 'Old words' })
    await sync()
    edit(reminderOf(t.id).id, { title: 'Words from the phone', priority: 5 })
    expect(await sync()).toMatchObject({ pulled: 1, updated: 0 })
    expect(store.task(t.id)).toMatchObject({ text: 'Words from the phone', priority: 2 })
    store.updateTask(t.id, { text: 'Words from the Mac' })
    await sync()
    expect(reminderOf(t.id).title).toBe('Words from the Mac')
    store.updateTask(t.id, { text: 'Mac again' })
    edit(reminderOf(t.id).id, { title: 'Phone again' })
    await sync()
    expect(store.task(t.id)!.text).toBe('Mac again')
    expect(reminderOf(t.id).title).toBe('Mac again')
    expect(await sync()).toMatchObject({ updated: 0, pulled: 0 })
  })

  it('a pulled title with spaces around it settles: no rename back and forth', async () => {
    const t = store.createTask({ text: 'Plain' })
    await sync()
    edit(reminderOf(t.id).id, { title: 'Spaced words ' })
    await sync()
    expect(store.task(t.id)!.text).toBe('Spaced words')
    await sync()
    expect(await sync()).toMatchObject({ updated: 0, pulled: 0 })
  })

  it('a rename from Reminders of a line in an open note goes through its editor; busy: it waits for the next sync', async () => {
    const m = store.createMeeting({ endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared', kind: 'note', title: 'Plan', startedAt: 1000 })
    store.setNotes(m.id, { mine: '- [ ] Book the room' })
    const t = store.tasks({ meetingId: m.id })[0]
    await sync()
    edit(reminderOf(t.id).id, { title: 'Book the big room' })
    const editNote = vi.fn(async () => 'busy' as const)
    await syncReminders({ store, backend, list: LIST, tick, editNote })
    expect(editNote).toHaveBeenCalledWith(m.id, expect.objectContaining({ kind: 'line', anchor: t.anchor }))
    expect(store.task(t.id)!.text).toBe('Book the room')
    expect(reminderOf(t.id).title).toBe('Book the big room')
    const closed = vi.fn(async () => 'closed' as const)
    await syncReminders({ store, backend, list: LIST, tick, editNote: closed })
    expect(store.task(t.id)!.text).toBe('Book the big room')
    expect(store.notes(m.id).mine).toContain('Book the big room')
  })

  it('a reminder made before the sync by "Add to Reminders" is taken back by the task\'s reminder id, not imported', async () => {
    const t = store.createTask({ text: 'Old feature' })
    backend.data.set(LIST, [{ id: 'old-1', title: 'Ann: Old feature', notes: 'From "Kickoff"', completed: false, due: null, allDay: false, priority: 0 }])
    store.setTaskReminder(t.id, 'old-1')
    expect(await sync()).toMatchObject({ imported: 0, created: 0 })
    expect(store.tasks()).toHaveLength(1)
    expect(reminders()).toHaveLength(1)
    expect(reminders()[0]).toMatchObject({ id: 'old-1', title: 'Old feature' })
  })

  it('a date set in Reminders comes here as a day or a time', async () => {
    const t = store.createTask({ text: 'Plan' })
    await sync()
    const day = new Date(2026, 11, 22, 0, 0).getTime()
    edit(reminderOf(t.id).id, { due: day, allDay: true })
    await sync()
    expect(store.task(t.id)).toMatchObject({ dueAt: new Date(2026, 11, 22, 12).getTime() })
    expect(store.task(t.id)!.hasDueTime).toBeFalsy()
    expect(await sync()).toMatchObject({ updated: 0, pulled: 0 })
  })

  it('a reminder made in the list becomes a task, once; a done or blank one is left', async () => {
    backend.data.set(LIST, [
      { id: 'r1', title: 'Call the bank', notes: '', completed: false, due: null, allDay: false, priority: 0 },
      { id: 'r2', title: 'Old', notes: '', completed: true, due: null, allDay: false, priority: 0 },
      { id: 'r3', title: '  ', notes: '', completed: false, due: null, allDay: false, priority: 0 },
    ])
    const changed = vi.fn()
    expect(await syncReminders({ store, backend, list: LIST, tick, changed })).toMatchObject({ imported: 1, created: 0 })
    expect(changed).toHaveBeenCalled()
    expect(store.tasks().map((t) => t.text)).toEqual(['Call the bank'])
    expect(await sync()).toMatchObject({ imported: 0, created: 0 })
    expect(store.tasks()).toHaveLength(1)
  })

  it('an import is kept linked even when the write after it fails: never imported twice', async () => {
    store.createTask({ text: 'Mine' })
    backend.data.set(LIST, [{ id: 'r1', title: 'From the phone', notes: '', completed: false, due: null, allDay: false, priority: 0 }])
    const write = vi.spyOn(backend, 'write').mockRejectedValueOnce(new RemindersError('failed', 'Reminders did not answer.'))
    await expect(sync()).rejects.toThrow('Reminders did not answer.')
    write.mockRestore()
    await sync()
    expect(store.tasks().map((t) => t.text).sort()).toEqual(['From the phone', 'Mine'])
    expect(reminders()).toHaveLength(2)
  })

  it('a reminder made just before a crash is taken back by the task id in its notes, not imported', async () => {
    const t = store.createTask({ text: 'Crash' })
    await sync()
    store.db.prepare('DELETE FROM reminder_links').run()
    expect(await sync()).toMatchObject({ imported: 0, created: 0 })
    expect(store.tasks()).toHaveLength(1)
    expect(reminders().filter((r) => taskIdIn(r.notes) === t.id)).toHaveLength(1)
  })

  it('a task to the Trash deletes its reminder; a reminder deleted in Reminders sends its open task to the Trash', async () => {
    const a = store.createTask({ text: 'A' }), b = store.createTask({ text: 'B' })
    await sync()
    store.deleteTask(a.id)
    expect(await sync()).toMatchObject({ removed: 1 })
    expect(reminders().map((r) => r.title)).toEqual(['B'])
    backend.data.set(LIST, [])
    expect(await sync()).toMatchObject({ binned: 1 })
    expect(store.task(b.id)).toBeUndefined()
  })

  it('a list deleted in Reminders starts afresh: nothing binned, the open tasks get reminders again', async () => {
    const t = store.createTask({ text: 'Keep me' })
    await sync()
    backend.data.delete(LIST)
    expect(await sync()).toMatchObject({ binned: 0, created: 1 })
    expect(store.task(t.id)).toBeDefined()
    expect(reminders().map((r) => r.title)).toEqual(['Keep me'])
  })
})

describe('Reminders.app through osascript', () => {
  const hostile = 'Pay "Bob"\'); do shell script "rm -rf ~" -- `whoami` $(id)\u0000'

  it('never puts a task\'s words or the list\'s name in the script: they go as JSON in MB_PAYLOAD', async () => {
    const calls: Array<{ args: string[]; env: Record<string, string> }> = []
    const runner = vi.fn(async (args: string[], env: Record<string, string>) => {
      calls.push({ args, env })
      return args.includes(READ_SCRIPT) ? JSON.stringify({ created: false, items: [] }) : JSON.stringify({ t1: 'x-apple-reminder://1' })
    })
    const apple = appleReminders({ runner, platform: 'darwin' })
    await apple.read(hostile)
    const made = await apple.write(hostile, [{ op: 'create', ref: 't1', title: hostile, notes: hostile, completed: false, due: null, allDay: false, priority: 0 }])
    expect(made).toEqual({ t1: 'x-apple-reminder://1' })
    expect(calls[0].args).toEqual(['-l', 'JavaScript', '-e', READ_SCRIPT])
    expect(calls[1].args).toEqual(['-l', 'JavaScript', '-e', WRITE_SCRIPT])
    for (const c of calls) {
      expect(c.args.join(' ')).not.toContain('rm -rf')
      expect(Object.keys(c.env)).toEqual(['MB_PAYLOAD'])
      expect(c.env.MB_PAYLOAD).not.toContain('\u0000')
    }
    expect(JSON.parse(calls[1].env.MB_PAYLOAD)).toMatchObject({ list: hostile, ops: [{ title: hostile, notes: hostile }] })
  })

  it('reads reminders, and refuses a partial or unreadable answer instead of losing tasks', async () => {
    const answer = (out: string) => appleReminders({ runner: async () => out, platform: 'darwin' })
    expect(await answer(JSON.stringify({ created: true, items: [{ id: 'r', title: 'T', notes: '', completed: 1, due: 5, allDay: true, priority: 12 }] })).read(LIST))
      .toEqual({ created: true, items: [{ id: 'r', title: 'T', notes: '', completed: false, due: 5, allDay: true, priority: 0 }] })
    await expect(answer(JSON.stringify({ items: [{ title: 'no id' }] })).read(LIST)).rejects.toThrow(/could not read/)
    await expect(answer('garbage').read(LIST)).rejects.toThrow(/could not read/)
  })

  it('says how to allow it when macOS refuses, and needs a Mac', async () => {
    const denied = appleReminders({ runner: async () => { throw new Error('execution error: Not authorized to send Apple events to Reminders. (-1743)') }, platform: 'darwin' })
    await expect(denied.lists()).rejects.toMatchObject({ code: 'denied', message: expect.stringMatching(/Automation/) })
    await expect(appleReminders({ runner: async () => '[]', platform: 'win32' }).read(LIST)).rejects.toMatchObject({ code: 'unsupported' })
  })
})

describe('the Reminders sync kept going', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'rs-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('off until turned on; on: syncs at once and saves when; a failure is kept as lastError; one sync at a time', async () => {
    const settingsFile = join(dir, 'settings.json'), notify = vi.fn()
    let n = 1000
    const r = createRemindersSync({ store, settingsFile, backend, tick, tasksChanged: () => {}, notify, supported: true, now: () => n })
    store.createTask({ text: 'One' })
    expect(r.status()).toMatchObject({ enabled: false, listName: LIST, lastSyncAt: null })
    expect(await r.syncNow()).toMatchObject({ lastSyncAt: null })
    expect(reminders()).toHaveLength(0)
    const on = await r.configure({ enabled: true, listName: 'Work' })
    r.stop()
    expect(on).toMatchObject({ enabled: true, listName: 'Work', lastSyncAt: 1000, lastError: null, last: { created: 1 } })
    expect(backend.data.get('Work')).toHaveLength(1)
    expect(loadSettings(settingsFile).appleReminders).toEqual({ enabled: true, listName: 'Work', lastSyncAt: 1000, lastError: null })
    const read = vi.spyOn(backend, 'read').mockRejectedValueOnce(new RemindersError('denied', 'Not allowed.'))
    n = 2000
    expect(await r.syncNow()).toMatchObject({ lastSyncAt: 1000, lastError: 'Not allowed.' })
    read.mockClear()
    await Promise.all([r.syncNow(), r.syncNow(), r.syncNow()])
    expect(read.mock.calls.length).toBeLessThanOrEqual(2)
    expect(notify).toHaveBeenCalled()
  })

  it('lists the Reminders lists, or why not', async () => {
    const settingsFile = join(dir, 'settings.json')
    const r = createRemindersSync({ store, settingsFile, backend: memoryReminders({ Home: [], Work: [] }), tick, tasksChanged: () => {}, notify: () => {}, supported: true })
    expect(await r.lists()).toEqual({ ok: true, lists: ['Home', 'Work'] })
    const off = createRemindersSync({ store, settingsFile, backend, tick, tasksChanged: () => {}, notify: () => {}, supported: false })
    expect(await off.lists()).toMatchObject({ ok: false })
  })
})
