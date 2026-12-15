import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { docToMd, mdToDoc, setBoxByAnchor, splitAnchor, stripAnchors } from '../src/shared/markdown'
import { openStore, type Store } from '../src/main/store'
import { dueAtOf, extractNoteTasks, extractSummaryItems, noonOf, overdueByDay, parseTask } from '../src/main/tasks'
import { carriedTables, mergeBackup } from '../src/main/backup'
import { setup, json, call } from './mcpRig'
import { localApiServer, newLocalApiToken } from '../src/main/api/server'

/** Task lines carry a hidden anchor (" ^t" and 8 characters): plan §2.4. */
const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function newStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), 'mb-anchor-'))
  const store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  return store
}
const base = { endedAt: null, eventId: null, app: 'Zoom', attendees: [], state: 'done' as const }
const MARK = /\^t[0-9a-z]{8}/

describe('anchors in Markdown', () => {
  it('round-trip through the editor document as a hidden attribute, on task and list items', () => {
    const md = '- [ ] Send the deck ^tabc12345\n- [x] Book the room ^tzz99yy88\n- Plain step ^tq1w2e3r4\n  - [ ] Nested ^tn1n2n3n4'
    const doc = mdToDoc(md, { rich: true })
    expect(doc.content![0].content![0]).toMatchObject({ type: 'taskItem', attrs: { checked: false, anchor: 'abc12345' } })
    expect(JSON.stringify(doc)).not.toContain('^t')
    expect(docToMd(doc)).toBe(md)
  })
  it('a line without one reads as before, and a null anchor (the editor\'s default) writes nothing', () => {
    expect(mdToDoc('- [ ] Plain', { rich: true }).content![0].content![0]).toEqual({ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Plain' }] }] })
    expect(docToMd({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true, anchor: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }] }] })).toBe('- [x] x')
  })
  it('are stripped, split off and ticked by one function each', () => {
    expect(stripAnchors('- [ ] A ^tabc12345\nkeep ^t in text\n- B ^t12345678  ')).toBe('- [ ] A\nkeep ^t in text\n- B')
    expect(splitAnchor('Send it ^tabc12345')).toEqual({ text: 'Send it', anchor: 'abc12345' })
    expect(setBoxByAnchor('- [ ] A ^tabc12345\n- [ ] B ^tdef67890', 'def67890', true)).toBe('- [ ] A ^tabc12345\n- [x] B ^tdef67890')
    expect(setBoxByAnchor('- [ ] A ^tabc12345', 'nothere1', true)).toBeUndefined()
  })
  it('parseTask and the summary reader never keep one in a task\'s words, and the due date still reads', () => {
    expect(parseTask('Send the deck, by Friday ^tabc12345')).toMatchObject({ text: 'Send the deck', dueDate: 'Friday' })
    const { tasks } = extractSummaryItems('## Next steps\n- **Maya:** Send it ^tabc12345\n- [ ] Book it ^tdef67890', { lines: true })
    expect(tasks).toMatchObject([{ text: 'Send it', owner: 'Maya', anchor: 'abc12345', line: 1 }, { text: 'Book it', anchor: 'def67890', checkbox: true, line: 2 }])
    expect(extractNoteTasks('text\n- [ ] Typed ^tabc12345\n  - [x] Deeper')).toMatchObject([{ text: 'Typed', anchor: 'abc12345', line: 1, done: false }, { text: 'Deeper', done: true, line: 2 }])
  })
})

describe('typed task lines', () => {
  it('become tasks once the line holds still: a second save unchanged, or the editor letting go', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Ca ^tabc12345' }, { typing: true })
    expect(store.tasks({ meetingId: m.id })).toEqual([])
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345' }, { typing: true })
    expect(store.tasks({ meetingId: m.id })).toEqual([])
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345\nmore' }, { typing: true })
    expect(store.tasks({ meetingId: m.id })).toMatchObject([{ text: 'Call Ann', source: 'note', anchor: 'abc12345', side: 'mine' }])
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345\nmore\n- [ ] Book ^tdef67890' }, { typing: true })
    store.settleNoteTasks(m.id)
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Call Ann', 'Book'])
  })
  it('keep their id, priority and date when reworded, lose their task when taken out, and the summary pass never touches them', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345' })
    const [task] = store.tasks({ meetingId: m.id })
    store.updateTask(task.id, { priority: 1, dueAt: noonOf('2026-12-18')! })
    store.setNotes(m.id, { mine: '- [ ] Call Ann about the budget ^tabc12345' }, { typing: true })
    expect(store.task(task.id)).toMatchObject({ text: 'Call Ann about the budget', priority: 1, dueAt: noonOf('2026-12-18') })
    store.setNotes(m.id, { enhanced: '## Next steps\n- Something else' })
    expect(store.task(task.id)).toBeDefined()
    store.setNotes(m.id, { mine: 'gone' }, { typing: true })
    expect(store.task(task.id)).toBeUndefined()
  })
  it('a line that comes back without its anchor (the phone, an AI app) finds its task by its words and gets the anchor back', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345\n- [ ] Book the room' })
    const before = store.tasks({ meetingId: m.id })
    expect(before).toHaveLength(2)
    const room = before.find(t => t.text === 'Book the room')!
    expect(store.notes(m.id).mine).toBe(`- [ ] Call Ann ^tabc12345\n- [ ] Book the room ^t${room.anchor}`)
    store.setNotes(m.id, { mine: '- [ ] Call Ann\n- [x] Book the room\n- [ ] New one' })
    const after = store.tasks({ meetingId: m.id })
    expect(after.filter(t => before.some(b => b.id === t.id)).map(t => [t.text, t.done])).toEqual([['Call Ann', false], ['Book the room', true]])
    expect(after.map(t => t.text)).toContain('New one')
    expect(store.notes(m.id).mine.split('\n').every(l => MARK.test(l))).toBe(true)
  })
  it('a "- [ ]" line in a code fence is code, from the editor and from a rewrite (API, MCP, import): no task, no anchor written in', () => {
    const fenced = '```\n- [ ] npm run build ^tabc12345\n- [ ] not a task\n```\n~~~\n- [ ] tilde\n~~~\n- [ ] Real one'
    expect(extractNoteTasks(fenced).map(t => t.text)).toEqual(['Real one'])
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: fenced })
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Real one'])
    expect(store.notes(m.id).mine.split('\n').slice(0, 7).join('\n')).toBe('```\n- [ ] npm run build ^tabc12345\n- [ ] not a task\n```\n~~~\n- [ ] tilde\n~~~')
  })
  it('a deleted typed task stays deleted while its line is there', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345' })
    const [task] = store.tasks({ meetingId: m.id })
    expect(store.deleteTask(task.id)).toBe(true)
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345\nmore' })
    expect(store.tasks({ meetingId: m.id })).toEqual([])
  })
})

describe('ticking writes back', () => {
  it('with the note closed, the line\'s box and the task change in one write; written leaves the line to the open editor', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: 'intro\n- [ ] Call Ann ^tabc12345' })
    const [task] = store.tasks({ meetingId: m.id })
    store.setTaskDone(task.id, true)
    expect(store.notes(m.id).mine).toBe('intro\n- [x] Call Ann ^tabc12345')
    expect(store.task(task.id)!.done).toBe(true)
    // the editor's next save carries the same box: still done
    store.setNotes(m.id, { mine: 'intro\n- [x] Call Ann ^tabc12345\nmore' }, { typing: true })
    expect(store.task(task.id)!.done).toBe(true)
    store.setTaskDone(task.id, false, { written: true })
    expect(store.notes(m.id).mine).toContain('- [x] Call Ann')
    store.setNotes(m.id, { mine: 'intro\n- [ ] Call Ann ^tabc12345\nmore' }, { typing: true })
    expect(store.task(task.id)!.done).toBe(false)
  })
  it('a summary\'s checkbox ticks in the summary', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Next steps\n- [ ] Send the deck' })
    store.announceTasks(m.id)
    const [task] = store.tasks({ meetingId: m.id })
    store.setTaskDone(task.id, true)
    expect(store.notes(m.id).enhanced).toBe(`## Next steps\n- [x] Send the deck ^t${task.anchor}`)
  })
})

describe('summary tasks get anchors when announced', () => {
  it('rewriting a summary keeps each task\'s id, priority, reminder and anchor', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Maya:** Send the revised quote to Acme\n- **You:** Book the security review' })
    store.announceTasks(m.id)
    const [quote, review] = store.tasks({ meetingId: m.id })
    expect(quote.anchor).toMatch(/^[0-9a-z]{8}$/)
    expect(store.notes(m.id).enhanced).toContain(`Acme ^t${quote.anchor}`)
    store.updateTask(quote.id, { priority: 2 })
    store.setTaskReminder(quote.id, 'r-1')
    // written again by the model: no anchors, slightly different words
    store.setNotes(m.id, { enhanced: '## Summary\nNew\n## Next steps\n- **Maya:** Send the revised quote to Acme.\n- **You:** Book the security review' })
    store.announceTasks(m.id)
    expect(store.task(quote.id)).toMatchObject({ priority: 2, reminderId: 'r-1', anchor: quote.anchor })
    expect(store.task(review.id)!.anchor).toBe(review.anchor)
    expect(store.notes(m.id).enhanced).toContain(`Acme. ^t${quote.anchor}`)
    // an anchored line reworded beyond the words' reach is still its task
    store.setNotes(m.id, { enhanced: `## Next steps\n- **Maya:** Mail Acme the final pricing sheet ^t${quote.anchor}` })
    expect(store.task(quote.id)).toMatchObject({ text: 'Mail Acme the final pricing sheet', priority: 2 })
  })
})

describe('Today as a note', () => {
  it('one note per local day, made only when asked, out of every meeting list', () => {
    const store = newStore()
    expect(store.dayNote('2026-12-13', false)).toBeUndefined()
    const a = store.dayNote('2026-12-13')!
    expect(store.dayNote('2026-12-13')!.id).toBe(a.id)
    expect(a).toMatchObject({ kind: 'day', state: 'prepared', title: '2026-12-13' })
    expect(() => store.db.prepare("INSERT INTO meetings (id, title, started_at, attendees, state, kind, day_key) VALUES ('x', 'x', 1, '[]', 'prepared', 'day', '2026-12-13')").run()).toThrow()
    expect(store.meetings({ limit: 10 })).toEqual([])
    expect(store.meetingCards({ limit: 10 })).toEqual([])
    expect(store.meetingCards({ limit: 10, kind: 'note' })).toEqual([])
    expect(store.meetingsBetween(0, Date.now() * 2)).toEqual([])
    expect(store.tidyPrepared(Date.now() + 1e10, () => false)).toBe(0)
    expect(store.dayNote('2026-02-30')).toBeUndefined()
  })
  it('typed lines in the day note are due that day; a summer-time day keeps its noon', () => {
    const store = newStore()
    for (const day of ['2026-03-29', '2026-10-25', '2026-12-13']) {
      const n = store.dayNote(day)!
      store.setNotes(n.id, { mine: `- [ ] Task on ${day} ^t${day.replace(/-/g, '').slice(0, 8)}` })
      const [task] = store.tasks({ meetingId: n.id })
      const due = new Date(task.dueAt!)
      expect([due.getFullYear(), due.getMonth() + 1, due.getDate(), due.getHours()].join('-')).toBe(`${day.split('-').map(Number).join('-')}-12`)
      expect(task.meetingKind).toBe('day')
    }
  })
  it('rollover: open tasks due before today, by day, oldest first; moving them to today', () => {
    const store = newStore()
    const now = new Date(2026, 11, 14, 9).getTime()
    const a = store.createTask({ text: 'Old one' }), b = store.createTask({ text: 'Older' }), c = store.createTask({ text: 'Today' }), d = store.createTask({ text: 'Done' })
    store.moveTasksToDay([a.id], '2026-12-13'); store.moveTasksToDay([b.id], '2026-12-10'); store.moveTasksToDay([c.id], '2026-12-14'); store.moveTasksToDay([d.id], '2026-12-12')
    store.setTaskDone(d.id, true)
    expect(overdueByDay(store, now, now)).toEqual([{ day: '2026-12-10', tasks: [expect.objectContaining({ id: b.id })] }, { day: '2026-12-13', tasks: [expect.objectContaining({ id: a.id })] }])
    expect(overdueByDay(store, now - 86_400_000, now)).toEqual([])
    expect(store.moveTasksToDay([a.id, b.id], '2026-12-14')).toBe(2)
    expect(overdueByDay(store, now, now)).toEqual([])
    expect(store.dueTasks(new Date(2026, 11, 14).getTime(), new Date(2026, 11, 15).getTime()).map(t => t.text)).toEqual(['Old one', 'Older', 'Today'])
  })
})

describe('migration', () => {
  it('reads a free-text due date as a date from when it was said, once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-mig-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'yogurt.db')
    const s0 = openStore(file)
    const m = s0.createMeeting({ ...base, title: 'Old', startedAt: new Date(2026, 11, 7, 10).getTime() })
    s0.setNotes(m.id, { enhanced: '## Next steps\n- Send the deck, by Friday\n- Think about it, by someday maybe' })
    s0.close()
    const raw = new DatabaseSync(file)
    raw.exec('UPDATE meeting_tasks SET due_at = NULL; PRAGMA user_version = 3')
    raw.close()
    const s = openStore(file)
    cleanup.push(() => s.close())
    const [deck, maybe] = s.tasks({ meetingId: m.id })
    expect(new Date(deck.dueAt!).getDate()).toBe(11)
    expect(maybe.dueAt).toBeUndefined()
    expect(maybe.dueDate).toBe('someday maybe')
    expect(dueAtOf('morgen', new Date(2026, 11, 7, 10).getTime())!.at).toBe(new Date(2026, 11, 8, 12).getTime())
  })
})

describe('backup', () => {
  it('carries tasks of no meeting, and a day already here keeps its note while the backup\'s comes in as a note', () => {
    const from = newStore(), into = newStore()
    const orphan = from.createTask({ text: 'Inbox only' })
    const theirs = from.dayNote('2026-12-13')!
    from.setNotes(theirs.id, { mine: 'their day' })
    const ours = into.dayNote('2026-12-13')!
    into.setNotes(ours.id, { mine: 'our day' })
    expect(carriedTables(into.db).at(-1)).toEqual({ table: 'meeting_tasks', column: 'id', where: 'meeting_id IS NULL' })
    mergeBackup(into.db, from.db)
    expect(into.task(orphan.id)).toMatchObject({ text: 'Inbox only', meetingId: null })
    expect(into.dayNote('2026-12-13')!.id).toBe(ours.id)
    expect(into.meeting(theirs.id)).toMatchObject({ kind: 'note' })
    expect(into.notes(theirs.id).mine).toBe('their day')
    mergeBackup(into.db, from.db)
    expect(into.tasks().filter(t => t.text === 'Inbox only')).toHaveLength(1)
  })
})

describe('no exit leaks an anchor', () => {
  it('previews, search snippets, notesOut and the phone\'s records read without anchors', async () => {
    const { changesSince } = await import('../src/main/companion/records')
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Sync', startedAt: Date.now() })
    store.setNotes(m.id, { mine: '- [ ] Call Ann ^tabc12345', enhanced: '## Next steps\n- [ ] Send the deck ^tdef67890' })
    const day = store.dayNote('2026-12-13')!
    store.setNotes(day.id, { mine: '- [ ] Day task ^tday12345' })
    expect(store.preview(m.id)).not.toMatch(MARK)
    expect(store.meetingCards({ limit: 5 })[0].preview).not.toMatch(MARK)
    expect(JSON.stringify(store.search('deck', 5))).not.toMatch(MARK)
    expect(JSON.stringify(store.notesOut(m.id))).not.toMatch(MARK)
    const changes = changesSince(store, 0, 500).changes
    expect(JSON.stringify(changes)).not.toMatch(MARK)
    expect(changes.filter(c => c.id === day.id).every(c => !c.record)).toBe(true)
  })
  it('AI apps (MCP get, export, writes) and the local API read without anchors', async () => {
    const { mcp, store, older } = setup({ changes: true })
    store.setNotes(older.id, { mine: '- [ ] Call Ann ^tabc12345', enhanced: '## Next steps\n- [ ] Send the deck ^tdef67890' })
    expect(JSON.stringify(await json(mcp, 'get_meeting', { id: older.id }))).not.toMatch(MARK)
    expect((await call(mcp, 'export_meeting', { id: older.id })).text).not.toMatch(MARK)
    expect((await call(mcp, 'export_meeting', { id: older.id, side: 'my_notes' })).text).not.toMatch(MARK)
    expect(JSON.stringify(await json(mcp, 'set_my_notes', { id: older.id, markdown: '- [ ] Fresh line', mode: 'append' }))).not.toMatch(MARK)
    expect(store.notes(older.id).mine).toMatch(MARK)
    const token = newLocalApiToken()
    const server = localApiServer({ store, version: '1', token: () => token, allowWrites: () => false, me: () => 'Sam', now: () => Date.now(), setSummary: () => 'saved', setMyNotes: () => 'saved' })
    await server.apply({ enabled: true, port: 0 })
    cleanup.push(() => void server.close())
    const res = await fetch(`http://127.0.0.1:${server.state().port}/api/v1/meetings/${older.id}`, { headers: { Authorization: `Bearer ${token}` } })
    const body = await res.text()
    expect(body).toContain('Send the deck')
    expect(body).not.toMatch(MARK)
  })
  it('every file where Markdown leaves the app goes through stripAnchors', () => {
    const exits = ['main/share.ts', 'main/autoExport.ts', 'main/mcp/server.ts', 'main/mcp/changes.ts', 'main/api/server.ts', 'main/companion/records.ts', 'main/chat.ts',
      'main/library/retrieve.ts', 'main/library/agentTools.ts', 'main/folderSuggestions.ts', 'main/notes/index.ts', 'main/buddyIpc.ts', 'main/index.ts', 'main/tasks.ts', 'main/store.ts']
    for (const f of exits) expect(readFileSync(join(__dirname, '../src', f), 'utf8'), f).toMatch(/stripAnchors|notesWithoutAnchors|notesOut/)
  })
})
