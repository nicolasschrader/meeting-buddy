import { dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { COMMUNICATION_FRAMEWORKS, DEFAULT_TEMPLATE_ID, allTemplates, cleanTemplate, findTemplate, type SummaryTemplate } from '../shared/templates'
import { stripAnchors } from '../shared/markdown'
import { plainMentions } from '../shared/links'
import type { FavoriteKind, TaskFilter, TaskKind, TaskPatch } from '../shared/types'
import { analytics } from './analytics'
import { MAX_VIEWS, savedViewOf } from '../shared/taskViews'
import { ATTACHMENT_EXTS, readAttachment, textAttachment } from './attachments'
import type { CalEvent } from './calendar'
import { appEvents } from './events'
import { isId, text } from './ipcArgs'
import { openDraft, otterStatus } from './otterConnector'
import { loadSettings, updateSettings } from './settings'
import type { Store } from './store'
import { cleanBlock, createReminder, draftEmail, moveTasksToToday, noonOf, scheduleTask, taskDispatchPayload, todayBrief, unscheduleTask, type BlockMirror, type ScriptRunner } from './tasks'
import { isWebhookUrl, type Webhooks } from './webhooks'
import { randomUUID } from 'node:crypto'
import { MAX_SUBTASKS, cleanSubtasks, isTaskUrgency } from '../shared/structuredTask'

/** The custom templates from settings, cleaned */
export const customTemplates = (file: string): SummaryTemplate[] => (loadSettings(file).summaryTemplates ?? []).flatMap((t) => cleanTemplate(t) ?? [])

/** A meeting's template: its own, else its first workspace's default, else the global default, else Standard */
export function templateForMeeting(store: Pick<Store, 'meeting' | 'workspacesOf'>, file: string, meetingId: string): SummaryTemplate {
  const custom = customTemplates(file)
  const m = store.meeting(meetingId)
  const fromWorkspace = store.workspacesOf(meetingId).map((w) => w.config.defaultTemplateId).find((id) => !!findTemplate(id, custom))
  return findTemplate(m?.templateId, custom) ?? findTemplate(fromWorkspace, custom) ?? findTemplate(loadSettings(file).defaultTemplateId, custom) ?? findTemplate(DEFAULT_TEMPLATE_ID)!
}

/** The workspace instructions of the folders a meeting is in, joined */
export const agentMdFor = (store: Pick<Store, 'workspacesOf'>, meetingId: string): string =>
  store.workspacesOf(meetingId).flatMap((w) => w.config.agentMd?.trim() || []).join('\n\n')

const KINDS: TaskKind[] = ['action', 'follow-up', 'decision']

/**
 * Meeting Buddy v2's window API: templates, tasks and the timeline, attachments, the global webhook and Otter.
 * Every argument from the window is checked here.
 */
export function hookBuddy(d: {
  store: Store
  file: string
  webhooks: Webhooks
  /** a day's calendar events (the calendar's own filtering applies) */
  eventsOn(at: number): Promise<CalEvent[]>
  window(): BrowserWindow | undefined
  /** the meetings list or a note may show tasks: tell the windows */
  changed(): void
  /** fake mode: Reminders.app is never driven from a test */
  reminders?: ScriptRunner
  /** the person's name: rollover keeps the tasks owned by it */
  me?(): string
  /** Google Calendar, where a task's block can be mirrored (googleCalendar/) */
  google?(): BlockMirror | undefined
}) {
  const { store } = d
  const meeting = (id: unknown): id is string => isId(id) && !!store.meeting(id)
  const tasksChanged = () => { d.window()?.webContents.send('tasks:changed'); d.changed() }

  // ---------- templates ----------
  ipcMain.handle('templates:list', () => allTemplates(customTemplates(d.file)))
  ipcMain.handle('templates:frameworks', () => COMMUNICATION_FRAMEWORKS)
  ipcMain.handle('templates:save', (_e, raw: unknown) => {
    const t = cleanTemplate(raw)
    if (!t) return null
    updateSettings(d.file, { summaryTemplates: [...customTemplates(d.file).filter((x) => x.id !== t.id), t].slice(0, 100) })
    return t
  })
  ipcMain.handle('templates:delete', (_e, id: unknown) => {
    const list = customTemplates(d.file)
    if (typeof id !== 'string' || !list.some((t) => t.id === id)) return false
    updateSettings(d.file, { summaryTemplates: list.filter((t) => t.id !== id), ...(loadSettings(d.file).defaultTemplateId === id ? { defaultTemplateId: undefined } : {}) })
    return true
  })
  ipcMain.handle('templates:for-meeting', (_e, id: unknown) => (meeting(id) ? templateForMeeting(store, d.file, id) : findTemplate(DEFAULT_TEMPLATE_ID)))
  ipcMain.handle('templates:set-for-meeting', (_e, id: unknown, templateId: unknown) => {
    if (!meeting(id) || (templateId !== null && (typeof templateId !== 'string' || !findTemplate(templateId, customTemplates(d.file))))) return false
    store.db.prepare('UPDATE meetings SET template_id = ? WHERE id = ?').run(templateId, id)
    return true
  })
  ipcMain.handle('templates:get-default', () => findTemplate(loadSettings(d.file).defaultTemplateId, customTemplates(d.file))?.id ?? DEFAULT_TEMPLATE_ID)
  ipcMain.handle('templates:set-default', (_e, id: unknown) => {
    if (typeof id !== 'string' || !findTemplate(id, customTemplates(d.file))) return false
    updateSettings(d.file, { defaultTemplateId: id === DEFAULT_TEMPLATE_ID ? undefined : id })
    return true
  })

  // ---------- tasks ----------
  const taskOf = (id: unknown) => (isId(id) ? store.task(id) : undefined)
  ipcMain.handle('tasks:list', (_e, filter?: unknown) => {
    const f = filter && typeof filter === 'object' ? filter as Record<string, unknown> : {}
    const ms = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
    return store.tasks({ ...(isId(f.meetingId) ? { meetingId: f.meetingId } : {}), ...(typeof f.done === 'boolean' ? { done: f.done } : {}),
      ...(ms(f.from) ? { from: f.from as number } : {}), ...(ms(f.to) ? { to: f.to as number } : {}),
      ...([0, 1, 2, 3].includes(f.priority as number) ? { priority: f.priority as TaskFilter['priority'] } : {}),
      ...(isId(f.folderId) ? { folderId: f.folderId } : {}), ...(typeof f.person === 'string' && f.person.trim() ? { person: f.person.slice(0, 200) } : {}) })
  })
  ipcMain.handle('tasks:timeline', (_e, limit?: unknown) => store.timeline(typeof limit === 'number' && Number.isFinite(limit) ? limit : 200))
  // written: the open note's editor ticked the line, its autosave brings it; else the line is ticked here with it
  ipcMain.handle('tasks:toggle', (_e, id: unknown, done: unknown, written?: unknown) => {
    if (!taskOf(id) || typeof done !== 'boolean') return null
    const t = store.setTaskDone(id as string, done, { written: written === true })
    tasksChanged()
    return t ?? null
  })
  ipcMain.handle('tasks:update', (_e, id: unknown, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    if (!taskOf(id) || !o) return null
    const patch: TaskPatch = {}
    if (o.priority !== undefined) { if (![0, 1, 2, 3].includes(o.priority as number)) return null; patch.priority = o.priority as TaskPatch['priority'] }
    if (o.dueAt !== undefined) { if (o.dueAt !== null && !(typeof o.dueAt === 'number' && Number.isFinite(o.dueAt))) return null; patch.dueAt = o.dueAt as number | null; patch.hasDueTime = o.hasDueTime === true }
    if (o.text !== undefined) { const t = text(o.text, 2000)?.trim(); if (!t) return null; patch.text = t }
    if (o.body !== undefined) { if (o.body !== null && typeof o.body !== 'string') return null; patch.body = o.body === null ? null : o.body.slice(0, 20_000) }
    if (o.waiting !== undefined) { if (typeof o.waiting !== 'boolean') return null; patch.waiting = o.waiting }
    const t = store.updateTask(id as string, patch)
    tasksChanged()
    return t ?? null
  })
  // timeblocking: an estimate, and the block a task is planned in (mirrored to Google Calendar when asked)
  ipcMain.handle('tasks:set-estimate', (_e, id: unknown, minutes: unknown) => {
    if (!taskOf(id) || (minutes !== null && !(Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= 1440))) return null
    const t = store.setTaskEstimate(id as string, minutes as number | null)
    tasksChanged()
    return t ?? null
  })
  // structured tasks: its steps, and its Eisenhower urgency
  ipcMain.handle('tasks:set-subtasks', (_e, id: unknown, raw: unknown) => {
    const subtasks = Array.isArray(raw) && raw.length <= MAX_SUBTASKS ? cleanSubtasks(raw, randomUUID) : undefined
    if (!taskOf(id) || !subtasks) return null
    const t = store.setTaskSubtasks(id as string, subtasks)
    tasksChanged()
    return t ?? null
  })
  ipcMain.handle('tasks:toggle-subtask', (_e, id: unknown, subtaskId: unknown, done: unknown) => {
    if (!taskOf(id) || typeof subtaskId !== 'string' || typeof done !== 'boolean') return null
    const t = store.toggleSubtask(id as string, subtaskId, done)
    if (t) tasksChanged()
    return t ?? null
  })
  ipcMain.handle('tasks:set-urgency', (_e, id: unknown, urgency: unknown, reason?: unknown) => {
    if (!taskOf(id) || (urgency !== null && !isTaskUrgency(urgency)) || (reason != null && typeof reason !== 'string')) return null
    const t = store.setTaskUrgency(id as string, urgency, reason as string | null | undefined)
    tasksChanged()
    return t ?? null
  })
  ipcMain.handle('tasks:schedule', async (_e, id: unknown, raw: unknown) => {
    const block = cleanBlock(raw)
    if (!taskOf(id) || !block) return { task: null, google: 'skipped' }
    const r = await scheduleTask(store, d.google?.(), id as string, block)
    tasksChanged()
    return r
  })
  ipcMain.handle('tasks:unschedule', async (_e, id: unknown, raw?: unknown) => {
    if (!taskOf(id)) return { task: null, google: 'skipped' }
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const r = await unscheduleTask(store, d.google?.(), id as string, { removeFromGoogle: o.removeFromGoogle === true })
    tasksChanged()
    return r
  })
  // the Tasks page's saved views live with the settings: nothing in the database changes
  // a hand-edited settings file may hold anything here
  const views = () => { const v: unknown = loadSettings(d.file).taskViews; return Array.isArray(v) ? v.flatMap((x) => savedViewOf(x) ?? []) : [] }
  ipcMain.handle('views:list', views)
  ipcMain.handle('views:save', (_e, raw: unknown) => {
    const view = savedViewOf(raw)
    if (!view) return views()
    const list = views(), at = list.findIndex((v) => v.id === view.id)
    if (at === -1 && list.length >= MAX_VIEWS) return list
    const next = at === -1 ? [...list, view] : list.map((v, i) => (i === at ? view : v))
    updateSettings(d.file, { taskViews: next })
    return next
  })
  ipcMain.handle('views:delete', (_e, id: unknown) => {
    const next = views().filter((v) => v.id !== id)
    updateSettings(d.file, { taskViews: next })
    return next
  })
  ipcMain.handle('tasks:move-to-day', (_e, ids: unknown, dayKey: unknown) => {
    if (!Array.isArray(ids) || typeof dayKey !== 'string' || noonOf(dayKey) === undefined) return 0
    const moved = store.moveTasksToDay(ids.filter(isId).slice(0, 500), dayKey)
    if (moved) tasksChanged()
    return moved
  })
  ipcMain.handle('tasks:move-to-today', (_e, ids: unknown) => {
    if (!Array.isArray(ids)) return 0
    const moved = moveTasksToToday(store, ids.filter(isId).slice(0, 500))
    if (moved) tasksChanged()
    return moved
  })
  // Today as a note: made on the first keystroke, so a day only looked at leaves nothing behind
  ipcMain.handle('days:note', (_e, dayKey: unknown, create?: unknown) => {
    if (typeof dayKey !== 'string' || noonOf(dayKey) === undefined) return null
    const m = store.dayNote(dayKey, create === true)
    return m && m.trashedAt == null ? { id: m.id } : null
  })
  ipcMain.handle('tasks:create', (_e, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const body = text(o.text, 2000)?.trim()
    if (!body || (o.meetingId !== undefined && o.meetingId !== null && !meeting(o.meetingId))) return null
    const t = store.createTask({ meetingId: (o.meetingId as string | undefined) ?? null, text: body, owner: text(o.owner, 200)?.trim() || null,
      dueDate: text(o.dueDate, 100)?.trim() || null, kind: KINDS.includes(o.kind as TaskKind) ? o.kind as TaskKind : 'action' })
    tasksChanged()
    return t
  })
  // to the Trash: restored there, or deleted for good (by hand, or after TRASH_DAYS)
  ipcMain.handle('tasks:delete', (_e, id: unknown) => {
    const ok = isId(id) && store.deleteTask(id)
    if (ok) tasksChanged()
    return ok
  })
  ipcMain.handle('tasks:trashed', () => store.trashedTasks())
  ipcMain.handle('tasks:restore', (_e, id: unknown) => {
    const ok = isId(id) && store.restoreTask(id)
    if (ok) tasksChanged()
    return ok
  })
  // ids: those for good; none: every task in the Trash
  ipcMain.handle('tasks:erase', (_e, ids?: unknown) => {
    if (ids !== undefined && !Array.isArray(ids)) return 0
    const n = store.eraseTrashedTasks(ids === undefined ? {} : { ids: ids.filter(isId).slice(0, 5000) })
    if (n) tasksChanged()
    return n
  })

  // ---------- favorites ----------
  ipcMain.handle('favorites:list', () => store.favorites())
  ipcMain.handle('favorites:set', (_e, kind: unknown, id: unknown, on: unknown) => {
    const ok = (kind === 'meeting' || kind === 'task' ? isId(id) : kind === 'person' && typeof id === 'string' && id.includes('@') && id.length <= 320) && typeof on === 'boolean'
      && store.setFavorite(kind as FavoriteKind, id as string, on as boolean)
    if (ok) { d.window()?.webContents.send('favorites:changed'); if (kind === 'task') tasksChanged() }
    return !!ok
  })
  ipcMain.handle('analytics:get', (_e, weeks?: unknown) => analytics(store.db, { now: Date.now(), weeks: typeof weeks === 'number' && Number.isFinite(weeks) ? weeks : 8 }))
  ipcMain.handle('tasks:create-reminder', async (_e, id: unknown) => {
    const t = taskOf(id)
    if (!t) return { ok: false, listName: 'Meeting Buddy', error: 'No such task.' }
    const r = await createReminder(t, t.meetingId ? store.meeting(t.meetingId) : undefined, d.reminders ? { run: d.reminders, platform: 'darwin' } : {})
    if (r.ok && r.reminderId) { store.setTaskReminder(t.id, r.reminderId); tasksChanged() }
    return r
  })
  ipcMain.handle('tasks:draft-email', (_e, id: unknown) => {
    const t = taskOf(id)
    if (!t) return null
    const m = t.meetingId ? store.meeting(t.meetingId) : undefined
    const summary = m ? store.notes(m.id).enhanced : null
    return draftEmail(t, m, summary == null ? null : plainMentions(stripAnchors(summary)))
  })
  ipcMain.handle('tasks:send-to-agent', async (_e, id: unknown) => {
    const t = taskOf(id)
    if (!t) return { ok: false, at: Date.now(), error: 'No such task.' }
    const m = t.meetingId ? store.meeting(t.meetingId) : undefined
    const workspaces = t.meetingId ? store.workspacesOf(t.meetingId) : []
    const target = workspaces.map((w) => w.config.webhookUrl).find(Boolean) || d.webhooks.globalUrl()
    if (!target || !isWebhookUrl(target)) return { ok: false, at: Date.now(), error: 'Set a webhook URL in Settings or in the workspace first.' }
    const summary = m ? store.notes(m.id).enhanced : null
    const payload = taskDispatchPayload(t, m, summary == null ? null : plainMentions(stripAnchors(summary)), (t.meetingId && agentMdFor(store, t.meetingId)) || null)
    const r = await d.webhooks.send(target, 'task.dispatched', payload)
    appEvents.emit('task.dispatched', { task: t, meetingId: t.meetingId, delivered: r.ok })
    return r
  })
  ipcMain.handle('tasks:today-brief', async (_e, dateIso?: unknown) => {
    // "2026-12-12" alone is that local day (Date.parse would read UTC midnight, the day before west of Greenwich)
    const ymd = typeof dateIso === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso) : null
    const parsed = ymd ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 12).getTime() : typeof dateIso === 'string' ? Date.parse(dateIso) : NaN
    const at = Number.isFinite(parsed) ? parsed : Date.now()
    let events: CalEvent[] = []
    try { events = await d.eventsOn(at) } catch (e) { console.warn('today: no calendar events', e instanceof Error ? e.message : e) }
    return todayBrief(store, events, at, store.ownEmails(), d.me?.() ?? '')
  })

  // ---------- attachments ----------
  ipcMain.handle('attachments:list', (_e, id: unknown) => (meeting(id) ? store.attachments(id) : []))
  ipcMain.handle('attachments:add-file', async (_e, id: unknown) => {
    if (!meeting(id)) return []
    const win = d.window()
    const options = { title: 'Attach files', properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>, filters: [{ name: 'Documents', extensions: [...ATTACHMENT_EXTS] }] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled) return []
    const added = []
    for (const path of picked.filePaths.slice(0, 20)) {
      try { added.push(store.addAttachment({ meetingId: id, path, ...await readAttachment(path) })) } catch (e) { console.warn('could not attach a file', e instanceof Error ? e.message : e) }
    }
    return added
  })
  ipcMain.handle('attachments:add-text', (_e, id: unknown, name: unknown, body: unknown) => {
    const a = meeting(id) && typeof name === 'string' && typeof body === 'string' ? textAttachment(name, body) : undefined
    return a ? store.addAttachment({ meetingId: id as string, path: null, ...a }) : null
  })
  ipcMain.handle('attachments:remove', (_e, id: unknown) => isId(id) && store.removeAttachment(id))

  // ---------- webhooks ----------
  ipcMain.handle('webhooks:get', () => d.webhooks.settings())
  ipcMain.handle('webhooks:set', (_e, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as { url?: unknown; secret?: unknown } : {}
    if (typeof o.url !== 'string' || (o.secret !== undefined && typeof o.secret !== 'string')) return d.webhooks.settings()
    return d.webhooks.set({ url: o.url, ...(typeof o.secret === 'string' ? { secret: o.secret.slice(0, 500) } : {}) }) ?? d.webhooks.settings()
  })
  ipcMain.handle('webhooks:test', () => d.webhooks.test())

  // ---------- Otter ----------
  ipcMain.handle('otter:status', () => otterStatus())
  ipcMain.handle('otter:open-draft', (_e, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const to = text(o.to, 500)?.trim()
    return openDraft({ ...(to ? { to } : {}), subject: text(o.subject, 500) ?? '', body: text(o.body, 50_000) ?? '' }, { openExternal: (url) => shell.openExternal(url) })
  })
}
