import type { MeetingTask, NoteEdit, NoteEditResult, RemindersSyncResult, TaskPatch } from '../../shared/types'
import { taskLineBody } from '../../shared/markdown'
import { APP_SCHEME, appUrl } from '../../shared/links'
import type { Store } from '../store'
import { dayKeyOf, noonOf } from '../tasks'

/**
 * Tasks and Apple Reminders, both ways, one list ("Meeting Buddy" unless the person names another). No Electron here:
 * the backend (osascript on a Mac, an in-memory list in fake mode and tests) and the tick are given.
 *
 * - An open task becomes a reminder: its words, the meeting's title and a meetingbuddy:// link in the notes, its date and priority.
 * - Ticked on either side, ticked on the other. A tick from Reminders goes through the same path as the rail's (tick).
 * - Words, date and priority changed on one side since the last sync go to the other; changed on both, the Mac's win.
 * - A task to the Trash (or gone for good, or its meeting in the Trash) takes its reminder away: deleted, not completed,
 *   so Reminders never says something was done that wasn't. Restored, it gets a new one.
 * - A reminder deleted in Reminders sends its open task to the Trash (restorable); a done task just lets go of it.
 * - A reminder made in the list in Reminders becomes a task of its own (manual); its link is kept at once, so a write that
 *   fails after it never imports it twice.
 * - A list that was not there (deleted in Reminders, or never made) starts afresh: its links go, nothing is binned, and the
 *   open tasks get reminders again.
 * - A line hidden while typing (trashed_at) keeps its reminder untouched until it is back or really gone.
 * Each side's last synced state is kept with the link (reminder_links), so only what changed since moves, and a sync's
 * own writes never echo back. The task's id is in the reminder's notes, so a reminder made just before a crash is
 * taken back after it instead of becoming a second task.
 */

export type ReminderFields = { title: string; notes: string; completed: boolean; due: number | null; allDay: boolean
  /** Reminders' own scale: 0 none, 1 (high) … 9 (low) */
  priority: number }
export type ReminderItem = ReminderFields & { id: string }
export type ReminderWrite = ({ op: 'create'; ref: string } & ReminderFields) | ({ op: 'update'; id: string } & Partial<ReminderFields>) | { op: 'delete'; id: string }
export type RemindersBackend = {
  /** every reminder in the list, done ones too; the list is made when it isn't there (created: it wasn't). Throws on any failure: a partial read must never look like reminders deleted */
  read(list: string): Promise<{ items: ReminderItem[]; created: boolean }>
  /** all writes at once; the ids of the reminders made, by their ref */
  write(list: string, ops: ReminderWrite[]): Promise<Record<string, string>>
}
/** denied: not allowed to control Reminders (System Settings › Privacy & Security › Automation); unsupported: not a Mac */
export type RemindersErrorCode = 'denied' | 'failed' | 'unsupported'
export class RemindersError extends Error {
  constructor(readonly code: RemindersErrorCode, message: string) { super(message) }
}

export const DEFAULT_REMINDERS_LIST = 'Meeting Buddy'

/** a task's or a reminder's fields as compared: priority on the task's scale (0 none, 1 high, 2 medium, 3 low), a day alone as its noon */
type State = { text: string; done: boolean; due: number | null; allDay: boolean; priority: number }

export const toReminderPriority = (p: number | undefined) => (p === 1 ? 1 : p === 2 ? 5 : p === 3 ? 9 : 0)
export const fromReminderPriority = (p: number) => (p >= 1 && p <= 4 ? 1 : p === 5 ? 2 : p >= 6 && p <= 9 ? 3 : 0)
const dueOf = (due: number | null, allDay: boolean) => due == null ? null : allDay ? noonOf(dayKeyOf(due)) ?? null : Math.floor(due / 1000) * 1000

const taskState = (t: Pick<MeetingTask, 'text' | 'done' | 'dueAt' | 'hasDueTime' | 'priority'>): State =>
  ({ text: t.text, done: t.done, due: dueOf(t.dueAt ?? null, !t.hasDueTime), allDay: t.dueAt != null && !t.hasDueTime, priority: t.priority ?? 0 })
const reminderState = (r: ReminderFields): State =>
  ({ text: r.title, done: r.completed, due: dueOf(r.due, r.allDay), allDay: r.due != null && r.allDay, priority: fromReminderPriority(r.priority) })
const sameDue = (a: State, b: State) => a.due === b.due && (a.due == null || a.allDay === b.allDay)

/** the line in a reminder's notes that says which task it is */
const TASK_MARK = new RegExp(`${APP_SCHEME}:\\/\\/(?:(?:meeting|note)\\/[^\\s?]+\\?task=|task\\/)([\\w-]{1,64})`, 'i')
export const taskIdIn = (notes: string) => TASK_MARK.exec(notes ?? '')?.[1] ?? null

export function reminderNotes(task: Pick<MeetingTask, 'id' | 'meetingId' | 'meetingTitle' | 'meetingKind'>): string {
  if (!task.meetingId) return `${APP_SCHEME}://task/${task.id}`
  const link = `${appUrl({ kind: task.meetingKind === 'meeting' ? 'meeting' : 'note', id: task.meetingId })}?task=${task.id}`
  return [task.meetingTitle?.trim(), link].filter(Boolean).join('\n')
}

const reminderOf = (t: MeetingTask): ReminderFields => {
  const s = taskState(t)
  return { title: t.text, notes: reminderNotes(t), completed: t.done, due: s.due, allDay: s.allDay, priority: toReminderPriority(t.priority) }
}

type Row = Record<string, unknown>
type Link = { taskId: string; reminderId: string; list: string; task: State; reminder: State }

export type SyncDeps = {
  store: Store
  backend: RemindersBackend
  list: string
  /** ticks a task as the rail does (index.ts tickTask: an open note's editor ticks its line) */
  tick(id: string, done: boolean): Promise<unknown>
  /** new words for a task's line in a note open in the window (index.ts editNote): its editor writes them, or its next save would undo them */
  editNote?(meetingId: string, edit: NoteEdit): Promise<NoteEditResult>
  /** tasks changed here (imported, to the Trash): the windows read again */
  changed?(): void
  now?(): number
}
export type SyncResult = RemindersSyncResult

export async function syncReminders(d: SyncDeps): Promise<SyncResult> {
  const { store } = d, db = store.db, now = d.now ?? Date.now
  const result: SyncResult = { created: 0, updated: 0, removed: 0, imported: 0, ticked: 0, pulled: 0, binned: 0 }
  const { items, created: listMade } = await d.backend.read(d.list)
  const byId = new Map(items.map((r) => [r.id, r]))
  // another list was synced before: its reminders stay as they are, this list starts afresh. A list just made has none of ours
  if (listMade) db.prepare('DELETE FROM reminder_links').run()
  else db.prepare('DELETE FROM reminder_links WHERE list != ?').run(d.list)
  const links: Link[] = (db.prepare('SELECT * FROM reminder_links').all() as Row[]).map((r) => ({ taskId: String(r.task_id), reminderId: String(r.reminder_id), list: String(r.list),
    task: JSON.parse(String(r.task_state)) as State, reminder: JSON.parse(String(r.reminder_state)) as State }))
  const raw = db.prepare('SELECT t.deleted, t.trashed_at, m.trashed_at AS m_trashed FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id WHERE t.id = ?')
  /** gone: deleted for good, in the Trash, or its meeting is; hidden: a line taken out while typing; else the task */
  const lookup = (id: string): 'gone' | 'hidden' | MeetingTask => {
    const r = raw.get(id) as Row | undefined
    if (!r || Number(r.deleted) === 1 || r.m_trashed != null) return 'gone'
    if (r.trashed_at != null) return 'hidden'
    return store.task(id) ?? 'gone'
  }
  const save = db.prepare(`INSERT INTO reminder_links (task_id, reminder_id, list, task_state, reminder_state, synced_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_id) DO UPDATE SET reminder_id = excluded.reminder_id, list = excluded.list, task_state = excluded.task_state, reminder_state = excluded.reminder_state, synced_at = excluded.synced_at`)
  const unlink = db.prepare('DELETE FROM reminder_links WHERE task_id = ?')
  const ops: ReminderWrite[] = []
  /** what a reminder will be once the writes are in: the link's last state is that */
  const pending: Array<{ taskId: string; reminderId: string; task: State; reminder: State }> = []
  let changed = false

  /** the Mac's fields that differ from the reminder, as a write (only those the Mac changed since, unless all) */
  const push = (task: MeetingTask, t: State, last: State | null, r: State, id: string) => {
    const w: Partial<ReminderFields> = {}
    if (t.done !== r.done) w.completed = t.done
    if ((!last || t.text !== last.text) && t.text !== r.text) w.title = task.text
    if ((!last || !sameDue(t, last)) && !sameDue(t, r)) { w.due = t.due; w.allDay = t.allDay }
    if ((!last || t.priority !== last.priority) && t.priority !== r.priority) w.priority = toReminderPriority(t.priority)
    if (Object.keys(w).length) { ops.push({ op: 'update', id, ...w }); result.updated++ }
    const after: State = { text: w.title ?? r.text, done: w.completed ?? r.done, due: 'due' in w ? t.due : r.due, allDay: 'due' in w ? t.allDay : r.allDay,
      priority: w.priority !== undefined ? t.priority : r.priority }
    pending.push({ taskId: task.id, reminderId: id, task: t, reminder: after })
  }

  const linkedTasks = new Set(links.map((l) => l.taskId)), linkedReminders = new Set(links.map((l) => l.reminderId))
  for (const link of links) {
    const task = lookup(link.taskId), item = byId.get(link.reminderId)
    if (task === 'hidden') continue
    if (task === 'gone') {
      if (item) { ops.push({ op: 'delete', id: link.reminderId }); result.removed++ }
      unlink.run(link.taskId)
      continue
    }
    if (!item) {
      // deleted in Reminders: an open task goes to the Trash with it; a done one only lets go
      if (!task.done && store.deleteTask(task.id)) { result.binned++; changed = true }
      unlink.run(link.taskId)
      continue
    }
    let t = taskState(task)
    const r = reminderState(item)
    // ticked (or unticked) in Reminders and not here since: here too, as the rail ticks
    if (r.done !== link.reminder.done && t.done === link.task.done && r.done !== t.done) {
      await d.tick(task.id, r.done)
      const ticked = store.task(task.id)
      t = ticked ? taskState(ticked) : { ...t, done: r.done }
      result.ticked++
    }
    // words, date or priority changed in Reminders and not here since: here too (both changed: the Mac's stay, push sends them)
    const patch: TaskPatch = {}
    if (r.text.trim() && r.text !== link.reminder.text && t.text === link.task.text && r.text !== t.text) patch.text = item.title.trim().slice(0, 2000)
    if (!sameDue(r, link.reminder) && sameDue(t, link.task) && !sameDue(r, t)) { patch.dueAt = r.due; patch.hasDueTime = r.due != null && !r.allDay }
    if (r.priority !== link.reminder.priority && t.priority === link.task.priority && r.priority !== t.priority) patch.priority = r.priority as TaskPatch['priority']
    // a line in a note open in the window takes its new words there; busy: they come with the next sync
    const here = patch.text !== undefined && task.meetingId && task.anchor && d.editNote
      ? await d.editNote(task.meetingId, { kind: 'line', anchor: task.anchor, markdown: taskLineBody(task, patch.text) }) : 'closed'
    if (here === 'busy') delete patch.text
    let current = task
    if (Object.keys(patch).length) {
      const pulled = store.updateTask(task.id, patch, { written: here === 'done' || here === 'pending' })
      if (pulled) { current = pulled; t = taskState(pulled); result.pulled++; changed = true }
    }
    push(current, t, link.task, r, link.reminderId)
    // words left for later: the link keeps the reminder's words as last synced, so the next sync still sees them new
    if (here === 'busy') pending[pending.length - 1].reminder.text = link.reminder.text
  }

  // a reminder made by "Add to Reminders" (tasks.ts createReminder) before the sync: known by the task's reminder_id
  const byReminder = new Map((db.prepare('SELECT id, reminder_id FROM meeting_tasks WHERE reminder_id IS NOT NULL').all() as Row[]).map((r) => [String(r.reminder_id), String(r.id)]))
  // reminders not linked: one of ours from before a crash is taken back; one made in Reminders becomes a task
  for (const item of items) {
    if (linkedReminders.has(item.id)) continue
    const id = taskIdIn(item.notes) ?? byReminder.get(item.id) ?? null
    if (id) {
      const task = lookup(id)
      if (task === 'gone') {
        // a task id this Mac never had (another Mac syncing the same list) is left alone
        if (raw.get(id)) { ops.push({ op: 'delete', id: item.id }); result.removed++ }
      } else if (task !== 'hidden' && !linkedTasks.has(id)) {
        linkedTasks.add(id)
        push(task, taskState(task), null, reminderState(item), item.id)
      }
      continue
    }
    if (item.completed || !item.title.trim()) continue
    const s = reminderState(item)
    const task = store.createTask({ text: item.title.trim().slice(0, 2000), body: item.notes.trim() ? item.notes.slice(0, 20_000) : undefined,
      dueAt: s.due, hasDueTime: s.due != null && !s.allDay, priority: s.priority as 0 | 1 | 2 | 3 })
    linkedTasks.add(task.id)
    save.run(task.id, item.id, d.list, JSON.stringify(taskState(task)), JSON.stringify(s), now())
    store.setTaskReminder(task.id, item.id)
    result.imported++
    changed = true
  }

  // open tasks with no reminder yet
  const creates = new Map<string, State>()
  for (const task of store.tasks({ done: false })) {
    if (linkedTasks.has(task.id)) continue
    const fields = reminderOf(task)
    ops.push({ op: 'create', ref: task.id, ...fields })
    creates.set(task.id, taskState(task))
  }

  const made = ops.length ? await d.backend.write(d.list, ops) : {}
  const at = now()
  db.exec('BEGIN')
  try {
    for (const p of pending) save.run(p.taskId, p.reminderId, d.list, JSON.stringify(p.task), JSON.stringify(p.reminder), at)
    for (const [taskId, state] of creates) {
      const reminderId = made[taskId]
      if (!reminderId) continue
      save.run(taskId, reminderId, d.list, JSON.stringify(state), JSON.stringify(state), at)
      store.setTaskReminder(taskId, reminderId)
      result.created++
    }
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  if (changed) d.changed?.()
  return result
}
