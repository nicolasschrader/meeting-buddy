import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appEvents, type AppEvent } from '../src/main/events'
import { call, json, setup } from './mcpRig'
import type { NoteEditResult } from '../src/shared/types'

/** The task, day, person and note tools AI apps (Claude Code and the like) use to plan with the person's tasks */
const seen: AppEvent[] = []
let off = () => {}
beforeEach(() => { off = appEvents.subscribe((e) => { if (e.type.startsWith('task.')) seen.push(e) }) })
afterEach(() => { off(); seen.length = 0 })
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const ANCHOR = / \^t[0-9a-z]{8}/

describe('task tools', () => {
  it('writing tools are refused while "Let AI apps make changes" is off; reading ones answer', async () => {
    const { mcp, store } = setup({ changes: false })
    for (const [name, args] of [['create_task', { text: 'Send the deck' }], ['update_task', { id: 'x', text: 'y' }], ['complete_task', { id: 'x' }], ['append_to_note', { date: today(), markdown: 'hi' }]] as const) {
      const r = await call(mcp, name, args)
      expect(r.isError).toBe(true)
      expect(r.text).toContain('Let AI apps make changes')
    }
    expect(store.tasks()).toEqual([])
    expect(store.dayNote(today(), false)).toBeUndefined()
    expect(await json(mcp, 'list_tasks')).toEqual([])
  })

  it('create_task adds a task of the person\'s own, due on a day, with a priority, for a meeting; the windows hear of it', async () => {
    const { mcp, store, older, calls } = setup({ changes: true })
    const t = await json(mcp, 'create_task', { text: '  Send   the deck ', due: '2026-11-03', priority: 'high', meeting: older.id })
    expect(t).toMatchObject({ text: 'Send the deck', done: false, due: '2026-11-03', priority: 'high', meeting: { id: older.id, title: 'Budget review' }, day: null })
    expect(store.task(t.id)).toMatchObject({ source: 'manual', meetingId: older.id, priority: 1, dueAt: new Date(2026, 10, 3, 12).getTime() })
    expect(calls).toContainEqual(['changed', 'tasks'])
    expect(seen.map((e) => e.type)).toEqual(['task.created'])
    const timed = await json(mcp, 'create_task', { text: 'Call Ann', due: '2026-11-03T15:00:00Z' })
    expect(timed.due).toBe('2026-11-03T15:00:00.000Z')
    expect((await call(mcp, 'create_task', { text: ' ' })).text).toBe("text can't be blank.")
    expect((await call(mcp, 'create_task', { text: 'x', due: 'soon' })).isError).toBe(true)
    expect((await call(mcp, 'create_task', { text: 'x', priority: 'urgent' })).isError).toBe(true)
    expect((await call(mcp, 'create_task', { text: 'x', meeting: 'nope' })).text).toContain('No meeting with id')
  })

  it('complete_task ticks through the app (the rail\'s way), so the note\'s "- [ ]" line is ticked too; task.completed once', async () => {
    const { mcp, store, older, calls } = setup({ changes: true })
    store.setNotes(older.id, { mine: '- [ ] Book the venue' })
    const [task] = store.tasks()
    seen.length = 0
    const done = await json(mcp, 'complete_task', { id: task.id })
    expect(done).toMatchObject({ id: task.id, done: true, text: 'Book the venue' })
    expect(calls).toContainEqual(['tickTask', task.id, true])
    expect(store.notes(older.id).mine).toMatch(/^- \[x\] Book the venue \^t[0-9a-z]{8}$/)
    expect(store.notesOut(older.id).mine).toBe('- [x] Book the venue')
    expect(seen.map((e) => e.type)).toEqual(['task.completed'])
    // ticking it again changes nothing, so nothing is said
    await json(mcp, 'complete_task', { id: task.id })
    expect(seen).toHaveLength(1)
    expect(await json(mcp, 'complete_task', { id: task.id, done: false })).toMatchObject({ done: false })
    expect(seen.map((e) => e.type)).toEqual(['task.completed', 'task.updated'])
    const missing = await mcp.run('complete_task', { id: 'nope' })
    expect(missing).toEqual({ ok: false, text: expect.stringContaining('No task with id'), missing: true })
  })

  it('update_task changes words (in the line too), date, priority, description and waiting; trash only moves it to the task Trash', async () => {
    const { mcp, store, older } = setup({ changes: true })
    store.setNotes(older.id, { mine: '- [ ] Book the venue' })
    const [task] = store.tasks()
    seen.length = 0
    const t = await json(mcp, 'update_task', { id: task.id, text: 'Book the big venue', due: '2026-12-01', priority: 'low', description: 'ask for the roof', waiting: true })
    expect(t).toMatchObject({ text: 'Book the big venue', due: '2026-12-01', priority: 'low', description: 'ask for the roof', waiting: true })
    expect(store.notesOut(older.id).mine).toBe('- [ ] Book the big venue')
    expect(seen.map((e) => e.type)).toEqual(['task.updated'])
    expect((await call(mcp, 'update_task', { id: task.id })).text).toContain('Nothing to change')
    const gone = await call(mcp, 'update_task', { id: task.id, trash: true })
    expect(gone.text).toContain('task Trash')
    expect(store.task(task.id)).toBeUndefined()
    expect(store.trashedTasks().map((x) => x.id)).toEqual([task.id])
    expect(store.db.prepare('SELECT deleted, binned_at FROM meeting_tasks WHERE id = ?').get(task.id)).toMatchObject({ deleted: 1, binned_at: expect.any(Number) })
    // a binned task says nothing more
    expect(seen.map((e) => e.type)).toEqual(['task.updated'])
    expect(store.restoreTask(task.id)).toBe(true)
  })

  it('list_tasks reads open tasks by default, done ones on asking, narrowed by meeting, person and due days', async () => {
    const { mcp, store, older, newer } = setup({ changes: true })
    const a = store.createTask({ meetingId: older.id, text: 'Ann sends numbers', owner: 'Ann Lee', dueAt: new Date(2026, 10, 3, 12).getTime() })
    const b = store.createTask({ meetingId: newer.id, text: 'Ship it' })
    store.setTaskDone(b.id, true)
    expect((await json(mcp, 'list_tasks')).map((t: { id: string }) => t.id)).toEqual([a.id])
    expect((await json(mcp, 'list_tasks', { done: true })).map((t: { id: string }) => t.id)).toEqual([b.id])
    expect((await json(mcp, 'list_tasks', { person: 'ann lee' })).map((t: { id: string }) => t.id)).toEqual([a.id])
    expect(await json(mcp, 'list_tasks', { meeting: newer.id })).toEqual([])
    expect((await json(mcp, 'list_tasks', { due_from: '2026-11-03', due_to: '2026-11-04' })).map((t: { id: string }) => t.id)).toEqual([a.id])
    expect(await json(mcp, 'list_tasks', { due_from: '2026-11-04' })).toEqual([])
  })

  it('get_day gives the events, the day\'s tasks and its note without line ids, mentions as words; it never makes or restores a day note', async () => {
    const { mcp, store, older } = setup({ changes: true })
    const empty = await json(mcp, 'get_day', { date: '2026-11-21' })
    expect(empty).toMatchObject({ date: '2026-11-21', events: [expect.objectContaining({ event_id: 'evt-9', title: 'Pricing sync' })], tasks: [], note: null })
    expect(store.dayNote('2026-11-21', false)).toBeUndefined()
    const day = store.dayNote('2026-11-21')!
    store.setNotes(day.id, { mine: `- [ ] Prep for [Budget review](meetingbuddy://meeting/${older.id})\nSee you` })
    expect(store.notes(day.id).mine).toMatch(ANCHOR)
    const got = await json(mcp, 'get_day', { date: '2026-11-21' })
    expect(got.note).toEqual({ id: day.id, markdown: '- [ ] Prep for Budget review\nSee you' })
    expect(got.tasks).toEqual([expect.objectContaining({ text: 'Prep for Budget review', day: '2026-11-21', meeting: null, due: '2026-11-21' })])
    store.trashMeeting(day.id)
    expect((await json(mcp, 'get_day', { date: '2026-11-21' })).note).toBeNull()
    expect(store.meeting(day.id)!.trashedAt).not.toBeNull()
    expect((await json(mcp, 'get_day')).date).toBe(today())
  })

  it('append_to_note adds under a note, or a day\'s note (made then), and its "- [ ]" lines become tasks', async () => {
    const { mcp, store, older } = setup({ changes: true })
    const r = await json(mcp, 'append_to_note', { id: older.id, markdown: '- [ ] Follow up with Ann' })
    expect(r.myNotes).toBe('travel flat\n\n- [ ] Follow up with Ann')
    expect(store.tasks({ meetingId: older.id }).map((t) => t.text)).toEqual(['Follow up with Ann'])
    const d = await json(mcp, 'append_to_note', { date: '2026-11-22', markdown: '- [ ] Water the plants' })
    expect(d.id).toBe(store.dayNote('2026-11-22', false)!.id)
    expect(d.myNotes).toBe('- [ ] Water the plants')
    expect((await call(mcp, 'append_to_note', { markdown: 'x' })).text).toBe('id or date is needed.')
    expect((await call(mcp, 'append_to_note', { date: 'tomorrow', markdown: 'x' })).isError).toBe(true)
  })

  it('get_person gives a person with their meetings and open tasks; an unknown one is missing', async () => {
    const { mcp, store, older } = setup({ changes: true })
    store.createTask({ meetingId: older.id, text: 'Send Ann the numbers' })
    const p = await json(mcp, 'get_person', { person: 'ann@acme.com' })
    expect(p).toMatchObject({ name: 'Ann Lee', email: 'ann@acme.com', meetings: [expect.objectContaining({ id: older.id, title: 'Budget review' })], open_tasks: [expect.objectContaining({ text: 'Send Ann the numbers' })] })
    expect(await json(mcp, 'get_person', { person: 'Ann Lee' })).toMatchObject({ email: 'ann@acme.com' })
    expect(await mcp.run('get_person', { person: 'Zed Nobody' })).toMatchObject({ ok: false, missing: true })
  })

  it('with the note open in the window, update_task changes the words there (its editor saves them); a note that can\'t take it refuses as busy', async () => {
    const edits: unknown[] = []
    let answer: NoteEditResult = 'done'
    const { mcp, store, older } = setup({ changes: true, app: { editNote: async (id, edit) => { edits.push([id, edit]); return answer } } })
    store.setNotes(older.id, { mine: '- [ ] Book the venue' })
    const [task] = store.tasks(), line = store.notes(older.id).mine
    const t = await json(mcp, 'update_task', { id: task.id, text: 'Book the big venue', priority: 'high' })
    expect(edits).toEqual([[older.id, { kind: 'line', anchor: task.anchor, markdown: 'Book the big venue' }]])
    // the editor writes the line; the app leaves the text it holds alone, or the editor's next save would undo it
    expect(store.notes(older.id).mine).toBe(line)
    expect(t).toMatchObject({ text: 'Book the big venue', priority: 'high' })
    answer = 'busy'
    const busy = await call(mcp, 'update_task', { id: task.id, text: 'Book another venue', priority: 'low' })
    expect(busy).toMatchObject({ isError: true, text: expect.stringContaining('busy') })
    expect(store.task(task.id)).toMatchObject({ text: 'Book the big venue', priority: 1 })
    // a change that leaves the words alone needs no editor
    edits.length = 0
    expect(await json(mcp, 'update_task', { id: task.id, priority: 'low' })).toMatchObject({ priority: 'low' })
    expect(edits).toEqual([])
  })

  it('with the note open in the window, append_to_note adds there and its editor saves it; busy refuses; closed, the app writes it', async () => {
    const edits: unknown[] = []
    let answer: NoteEditResult = 'done'
    const { mcp, store, older, calls } = setup({ changes: true, app: { editNote: async (id, edit) => {
      edits.push([id, edit])
      // the open editor appends and its autosave brings the text here before it answers
      if (answer === 'done') store.setNotes(id, { mine: `${store.notes(id).mine}\n\n${(edit as { markdown: string }).markdown}` })
      return answer
    } } })
    const r = await json(mcp, 'append_to_note', { id: older.id, markdown: '- [ ] Follow up with Ann' })
    expect(edits).toEqual([[older.id, { kind: 'append', markdown: '- [ ] Follow up with Ann' }]])
    expect(calls.some((c) => c[0] === 'setMyNotes')).toBe(false)
    expect(r.myNotes).toBe('travel flat\n\n- [ ] Follow up with Ann')
    answer = 'busy'
    expect(await call(mcp, 'append_to_note', { id: older.id, markdown: 'more' })).toMatchObject({ isError: true, text: expect.stringContaining('busy') })
    expect(store.notesOut(older.id).mine).toBe('travel flat\n\n- [ ] Follow up with Ann')
    answer = 'closed'
    expect((await json(mcp, 'append_to_note', { id: older.id, markdown: 'more' })).myNotes).toBe('travel flat\n\n- [ ] Follow up with Ann\n\nmore')
  })

  it('dates are ISO and real: no loose words or numbers, no February 31st; a time without a zone is the person\'s clock', async () => {
    const { mcp } = setup({ changes: true })
    for (const due of ['1', '2026-02-31', 'March 3', '2026-02-31T10:00:00Z']) expect((await call(mcp, 'create_task', { text: 'x', due })).isError, due).toBe(true)
    expect((await json(mcp, 'create_task', { text: 'x', due: '2026-11-03T15:00' })).due).toBe(new Date(2026, 10, 3, 15).toISOString())
    expect((await call(mcp, 'get_day', { date: '2026-02-31' })).isError).toBe(true)
    expect((await call(mcp, 'get_day', { date: '1' })).isError).toBe(true)
    expect((await call(mcp, 'append_to_note', { date: '2026-02-31', markdown: 'x' })).isError).toBe(true)
    expect((await call(mcp, 'list_tasks', { due_from: 'soon' })).isError).toBe(true)
  })

  it('append_to_note never brings a day note back from the Trash', async () => {
    const { mcp, store } = setup({ changes: true })
    const day = store.dayNote('2026-11-22')!
    store.trashMeeting(day.id)
    const r = await call(mcp, 'append_to_note', { date: '2026-11-22', markdown: 'x' })
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining('Trash') })
    expect(store.meeting(day.id)!.trashedAt).not.toBeNull()
    expect(store.notes(day.id).mine).toBe('')
  })

  it('writes through the Local API and Buddy\'s proposals go to the log as AI apps\' writes do', async () => {
    const { mcp, logs } = setup({ changes: true })
    await mcp.run('create_task', { text: 'Send the deck' }, 'local-api')
    await mcp.run('update_task', { id: 'nope', text: 'x' }, 'assistant')
    await mcp.run('list_tasks', {}, 'local-api')
    expect(logs).toEqual([expect.stringMatching(/^create_task ok from=local-api/), expect.stringMatching(/^update_task refused from=assistant/)])
  })

  it('a change the open note took but is still saving is told as there, never as nothing done, so it is not sent twice', async () => {
    const { mcp, store, older, calls } = setup({ changes: true, app: { editNote: async () => 'pending' } })
    store.setNotes(older.id, { mine: '- [ ] Book the venue' })
    const [task] = store.tasks(), line = store.notes(older.id).mine
    expect(await json(mcp, 'update_task', { id: task.id, text: 'Book the big venue' })).toMatchObject({ text: 'Book the big venue' })
    expect(store.notes(older.id).mine).toBe(line)
    const r = await call(mcp, 'append_to_note', { id: older.id, markdown: 'more' })
    expect(r.isError).toBe(false)
    expect(JSON.parse(r.text)).toMatchObject({ id: older.id, added: true, saving: true, note: expect.stringContaining('Do not send it again') })
    expect(calls.some((c) => c[0] === 'setMyNotes')).toBe(false)
  })

  it('set_my_notes on a note open in the window replaces or adds there, through its editor; busy refuses; closed, the app writes', async () => {
    const edits: unknown[] = []
    let answer: NoteEditResult = 'done'
    const { mcp, store, older, calls } = setup({ changes: true, app: { editNote: async (id, edit) => {
      edits.push([id, edit])
      if (answer === 'done') store.setNotes(id, { mine: edit.kind === 'replace' ? edit.markdown : `${store.notes(id).mine}\n\n${(edit as { markdown: string }).markdown}` })
      return answer
    } } })
    expect((await json(mcp, 'set_my_notes', { id: older.id, markdown: 'all new' })).myNotes).toBe('all new')
    expect((await json(mcp, 'set_my_notes', { id: older.id, markdown: 'and more', mode: 'append' })).myNotes).toBe('all new\n\nand more')
    expect(edits).toEqual([[older.id, { kind: 'replace', markdown: 'all new' }], [older.id, { kind: 'append', markdown: 'and more' }]])
    expect(calls.some((c) => c[0] === 'setMyNotes')).toBe(false)
    answer = 'busy'
    expect(await call(mcp, 'set_my_notes', { id: older.id, markdown: 'lost?' })).toMatchObject({ isError: true, text: expect.stringContaining('busy') })
    expect(await mcp.run('set_my_notes', { id: older.id, markdown: 'lost?' })).toMatchObject({ ok: false, busy: true })
    expect(store.notesOut(older.id).mine).toBe('all new\n\nand more')
    answer = 'closed'
    expect((await json(mcp, 'set_my_notes', { id: older.id, markdown: 'closed now' })).myNotes).toBe('closed now')
  })
})
