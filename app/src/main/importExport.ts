import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, delimiter, extname, join } from 'node:path'
import { t } from '../shared/i18n'
import type { MarkdownImportFile, MeetingTask } from '../shared/types'
import { isFake } from './paths'
import { NOTES_MAX } from './notes'
import { extractNoteTasks } from './tasks'

// UTF-8 text never has more characters than bytes, so a file this size always fits in My notes
export const MAX_FILES = 50, MAX_BYTES = NOTES_MAX

/** UTF-8 text, else undefined (Latin-1, UTF-16 and binary files would come out as replacement marks or NULs) */
export function decodeText(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\0') ? undefined : text
  } catch { return undefined }
}

/**
 * A Markdown file as a note: its title from front matter's title, else a first "# heading", else the file's name;
 * the rest is My notes, where "- [ ]" lines become tasks the way typed ones do (store.syncNoteItems).
 */
export function readMarkdownNote(name: string, raw: string): { title: string; body: string } {
  let text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  let title = ''
  // front matter: a first block of "key: value" lines (and their lists); a leading rule over plain text is part of the note
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(text)
  if (front && front[1].split('\n').every((l) => !l.trim() || /^[A-Za-z_][\w-]*\s*:/.test(l) || /^\s+\S|^\s*- /.test(l)) && /^[A-Za-z_][\w-]*\s*:/m.test(front[1])) {
    title = /^title:\s*["']?(.*?)["']?\s*$/m.exec(front[1])?.[1].trim() ?? ''
    text = text.slice(front[0].length)
  }
  const heading = /^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(text)
  if (heading) {
    title ||= heading[1]
    text = text.slice(heading[0].length)
  }
  return { title: (title || basename(name, extname(name))).replace(/\s+/g, ' ').trim().slice(0, 200), body: text.replace(/^\n+/, '').trimEnd() }
}

/** a cell as a spreadsheet reads it: quoted when it must be, and never a formula */
const cell = (v: string | number | null | undefined) => {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const iso = (at: number | null | undefined, time = true) => at == null ? '' : time ? new Date(at).toISOString() : localDay(at)
const localDay = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Every task as CSV (RFC 4180, CRLF), one row each; a due day without a time is written as the day alone */
export function tasksCsv(tasks: MeetingTask[]): string {
  const head = ['Task', 'Done', 'Priority', 'Due', 'Owner', 'Email', 'Kind', 'From', 'From date', 'Created', 'Completed', 'Notes']
  const rows = tasks.map((x) => [x.text, x.done ? 'yes' : 'no', x.priority ?? '', x.dueAt == null ? x.dueDate ?? '' : iso(x.dueAt, !!x.hasDueTime), x.owner, x.email, x.kind,
    x.meetingTitle ?? '', x.meetingStartedAt == null ? '' : localDay(x.meetingStartedAt), iso(x.createdAt), iso(x.completedAt), x.body ?? ''])
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/**
 * Settings › Data: Markdown files in as notes, after a preview (pick reads them, import makes the notes picked), and every
 * task out as CSV. Files come from the Mac's own panels (tests name them with YOGURT_MARKDOWN_PATHS and YOGURT_CSV_PATH).
 */
export function hookImportExport(d: {
  window(): BrowserWindow | undefined
  tasks(): MeetingTask[]
  /** a note with that title and My notes; its id */
  createNote(title: string, mine: string): string | undefined
  /** the open tasks a note's lines made */
  tasksOf(id: string): number
  /** a note with this title and these notes is there already (imported before) */
  imported(title: string, mine: string): boolean
}) {
  let picked = new Map<string, { title: string; body: string }>()
  ipcMain.handle('import:markdown-pick', async (): Promise<{ ok: true; files: MarkdownImportFile[]; dropped: number } | { ok: false; error: 'cancelled' | 'failed' }> => {
    try {
      let paths = isFake() ? process.env.YOGURT_MARKDOWN_PATHS?.split(delimiter).filter(Boolean) : undefined
      if (!paths) {
        const opts = { title: t('Import Markdown'), defaultPath: app.getPath('documents'), properties: ['openFile' as const, 'multiSelections' as const], filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }] }
        const win = d.window()
        const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
        if (r.canceled || !r.filePaths.length) return { ok: false, error: 'cancelled' }
        paths = r.filePaths
      }
      picked = new Map()
      const files: MarkdownImportFile[] = []
      for (const path of paths.slice(0, MAX_FILES)) {
        if ((await stat(path)).size > MAX_BYTES) { files.push({ id: '', name: basename(path), title: '', preview: '', tasks: 0, error: 'too-big' }); continue }
        const raw = decodeText(await readFile(path))
        if (raw === undefined) { files.push({ id: '', name: basename(path), title: '', preview: '', tasks: 0, error: 'not-text' }); continue }
        const note = readMarkdownNote(basename(path), raw)
        const id = randomUUID()
        picked.set(id, note)
        files.push({ id, name: basename(path), title: note.title, preview: note.body.replace(/\s+/g, ' ').trim().slice(0, 160), tasks: extractNoteTasks(note.body).length,
          ...d.imported(note.title, note.body) ? { duplicate: true as const } : {} })
      }
      return { ok: true, files, dropped: Math.max(0, paths.length - MAX_FILES) }
    } catch (e) {
      console.error('reading Markdown files failed', e)
      return { ok: false, error: 'failed' }
    }
  })
  ipcMain.handle('import:markdown', (_e, ids: unknown) => {
    let notes = 0, tasks = 0
    for (const id of Array.isArray(ids) ? ids.slice(0, MAX_FILES) : []) {
      const note = typeof id === 'string' ? picked.get(id) : undefined
      if (!note) continue
      picked.delete(id as string)
      const made = d.createNote(note.title, note.body)
      if (!made) continue
      notes++; tasks += d.tasksOf(made)
    }
    return { notes, tasks }
  })
  ipcMain.handle('tasks:export-csv', async (): Promise<{ ok: true; tasks: number } | { ok: false; error: 'cancelled' | 'failed' }> => {
    try {
      let path = isFake() ? process.env.YOGURT_CSV_PATH : undefined
      if (!path) {
        const opts = { title: t('Export tasks as CSV'), defaultPath: join(app.getPath('documents'), `Tasks ${localDay(Date.now())}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] }
        const win = d.window()
        const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        if (r.canceled || !r.filePath) return { ok: false, error: 'cancelled' }
        path = r.filePath
      }
      const tasks = d.tasks()
      // a byte order mark, so a spreadsheet reads it as UTF-8
      await writeFile(path, '﻿' + tasksCsv(tasks), 'utf8')
      return { ok: true, tasks: tasks.length }
    } catch (e) {
      console.error('exporting tasks failed', e)
      return { ok: false, error: 'failed' }
    }
  })
}
