import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import type { MarkdownImportFile } from '../src/shared/types'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  app: { getPath: () => '/docs' },
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler) },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
}))
vi.mock('../src/main/paths', () => ({ isFake: () => true }))
const { hookImportExport, readMarkdownNote, tasksCsv, decodeText, MAX_BYTES } = await import('../src/main/importExport')
const { NOTES_MAX } = await import('../src/main/notes')

const cleanup: Array<() => unknown> = []
const tmp = () => { const dir = mkdtempSync(join(tmpdir(), 'mb-import-')); cleanup.push(() => rmSync(dir, { recursive: true, force: true })); return dir }
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f(); delete process.env.YOGURT_MARKDOWN_PATHS; delete process.env.YOGURT_CSV_PATH })
let store: Store
beforeEach(() => {
  store = openStore(join(tmp(), 'yogurt.db'))
  cleanup.push(() => store.close())
  handlers.clear()
  hookImportExport({
    window: () => undefined, tasks: () => store.tasks(), tasksOf: (id) => store.tasks({ meetingId: id }).length, imported: (title, mine) => store.hasNote(title, mine),
    createNote: (title, mine) => {
      const m = store.createMeeting({ title, startedAt: Date.now(), endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared', kind: 'note' })
      store.setNotes(m.id, { mine })
      return m.id
    },
  })
})

describe('Markdown files as notes', () => {
  it('takes the title from front matter, else the first heading, else the file name', () => {
    expect(readMarkdownNote('a.md', '---\ntitle: "Q1 plan"\ntags: x\n---\n# Heading\nBody')).toEqual({ title: 'Q1 plan', body: 'Body' })
    expect(readMarkdownNote('a.md', '﻿# Weekly sync\r\n\r\n- [ ] Call Ann\r\n')).toEqual({ title: 'Weekly sync', body: '- [ ] Call Ann' })
    expect(readMarkdownNote('Ideas list.markdown', 'Just text\n## Sub')).toEqual({ title: 'Ideas list', body: 'Just text\n## Sub' })
  })

  it('previews first, then makes notes of the files kept, their "- [ ]" lines tasks through the typed-line path', async () => {
    const dir = tmp()
    writeFileSync(join(dir, 'sync.md'), '# Weekly sync\n\nNotes here\n- [ ] Call Ann\n- [x] Paid invoice\n- plain bullet\n')
    writeFileSync(join(dir, 'other.md'), 'Nothing to do')
    writeFileSync(join(dir, 'huge.md'), 'x'.repeat(2 * 1024 * 1024 + 1))
    process.env.YOGURT_MARKDOWN_PATHS = ['sync.md', 'other.md', 'huge.md'].map(f => join(dir, f)).join(delimiter)
    const picked = await handlers.get('import:markdown-pick')!() as { ok: true; files: MarkdownImportFile[] }
    expect(picked.ok).toBe(true)
    expect(picked.files.map(f => [f.name, f.title, f.tasks, f.error])).toEqual([['sync.md', 'Weekly sync', 2, undefined], ['other.md', 'other', 0, undefined], ['huge.md', '', 0, 'too-big']])
    expect(picked.files[0].preview).toBe('Notes here - [ ] Call Ann - [x] Paid invoice - plain bullet')
    // the preview makes nothing yet
    expect(store.tasks()).toEqual([])
    const r = await handlers.get('import:markdown')!({}, [picked.files[0].id, 'unknown-id'])
    expect(r).toEqual({ notes: 1, tasks: 2 })
    const tasks = store.tasks()
    expect(tasks.map(t => [t.text, t.done, t.source, t.meetingKind])).toEqual([['Call Ann', false, 'note', 'note'], ['Paid invoice', true, 'note', 'note']])
    // the lines got their anchors, so a tick in a list ticks the line
    const note = tasks[0].meetingId!
    expect(store.notes(note).mine).toMatch(/- \[ \] Call Ann \^t[0-9a-z]{8}/)
    expect(store.meeting(note)).toMatchObject({ title: 'Weekly sync', kind: 'note' })
    // a file is imported once: its id is spent
    expect(await handlers.get('import:markdown')!({}, [picked.files[0].id])).toEqual({ notes: 0, tasks: 0 })
  })
})

describe('Markdown files: what the preview flags', () => {
  const pick = async (names: Record<string, string | Buffer>) => {
    const dir = tmp()
    for (const [name, body] of Object.entries(names)) writeFileSync(join(dir, name), body)
    process.env.YOGURT_MARKDOWN_PATHS = Object.keys(names).map(f => join(dir, f)).join(delimiter)
    return await handlers.get('import:markdown-pick')!() as { ok: true; files: MarkdownImportFile[]; dropped: number }
  }
  it('reads no file larger than a note holds', () => {
    expect(MAX_BYTES).toBeLessThanOrEqual(NOTES_MAX)
  })
  it('a leading rule over plain text is part of the note; front matter is "key: value" lines', () => {
    expect(readMarkdownNote('a.md', '---\nIntro paragraph\n---\nBody')).toEqual({ title: 'a', body: '---\nIntro paragraph\n---\nBody' })
    expect(readMarkdownNote('a.md', '---\ntitle: Plan\ntags:\n  - work\n---\nBody')).toEqual({ title: 'Plan', body: 'Body' })
  })
  it('flags a file that is not UTF-8 text instead of importing marks', async () => {
    expect(decodeText(Buffer.from('# Über', 'latin1'))).toBeUndefined()
    expect(decodeText(Buffer.from('\ufeff# Hallo', 'utf16le'))).toBeUndefined()
    expect(decodeText(Buffer.from('# Über', 'utf8'))).toBe('# Über')
    const r = await pick({ 'latin.md': Buffer.from('# Grüße\n- [ ] Jörg anrufen', 'latin1'), 'ok.md': '# Fine' })
    expect(r.files.map(f => [f.name, f.error])).toEqual([['latin.md', 'not-text'], ['ok.md', undefined]])
  })
  it('says a file was imported before', async () => {
    const first = await pick({ 'plan.md': '# Plan\n- [ ] Call Ann\n' })
    expect(first.files[0].duplicate).toBeUndefined()
    await handlers.get('import:markdown')!({}, [first.files[0].id])
    const again = await pick({ 'plan.md': '# Plan\n- [ ] Call Ann\n', 'other.md': '# Plan\nDifferent' })
    expect(again.files.map(f => f.duplicate)).toEqual([true, undefined])
  })
  it('says how many files past the most at a time were left out', async () => {
    const r = await pick(Object.fromEntries(Array.from({ length: 52 }, (_, i) => [`n${i}.md`, `# Note ${i}`])))
    expect([r.files.length, r.dropped]).toEqual([50, 2])
  })
})

describe('tasks as CSV', () => {
  it('quotes what must be quoted, never writes a formula, and writes a due day as the day', () => {
    const due = new Date(2026, 11, 18, 12).getTime()
    const csv = tasksCsv([
      { id: '1', meetingId: null, text: 'Send "deck", today', owner: 'Ann', email: null, dueDate: null, kind: 'action', done: true, reminderId: null, source: 'manual',
        createdAt: Date.UTC(2026, 11, 1), updatedAt: 0, completedAt: Date.UTC(2026, 11, 2), dueAt: due, priority: 1, body: 'line 1\nline 2' },
      { id: '2', meetingId: 'm', text: '=HYPERLINK("x")', owner: null, email: null, dueDate: 'Friday', kind: 'follow-up', done: false, reminderId: null, source: 'summary',
        createdAt: Date.UTC(2026, 11, 1), updatedAt: 0, completedAt: null, meetingTitle: 'Acme', meetingStartedAt: new Date(2026, 11, 1, 9).getTime() },
    ])
    expect(csv.split('\r\n')).toEqual([
      'Task,Done,Priority,Due,Owner,Email,Kind,From,From date,Created,Completed,Notes',
      '"Send ""deck"", today",yes,1,2026-12-18,Ann,,action,,,2026-12-01T00:00:00.000Z,2026-12-02T00:00:00.000Z,"line 1\nline 2"',
      `"'=HYPERLINK(""x"")",no,,Friday,,,follow-up,Acme,2026-12-01,2026-12-01T00:00:00.000Z,,`,
      '',
    ])
  })

  it('exports every task to the file asked for', async () => {
    const out = join(tmp(), 'tasks.csv')
    process.env.YOGURT_CSV_PATH = out
    store.createTask({ text: 'One' }); store.createTask({ text: 'Two' })
    const gone = store.createTask({ text: 'Binned' }); store.deleteTask(gone.id)
    expect(await handlers.get('tasks:export-csv')!()).toEqual({ ok: true, tasks: 2 })
    const text = readFileSync(out, 'utf8')
    expect(text.startsWith('﻿Task,')).toBe(true)
    expect(text).toContain('One'); expect(text).toContain('Two'); expect(text).not.toContain('Binned')
  })
})
