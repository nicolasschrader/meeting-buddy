import type { MeetingTask, TaskPatch } from './types'

/** How the Tasks page shows its tasks: a list in groups, a board of columns, or a table */
export type TaskLayout = 'list' | 'board' | 'table'
export type TaskGroupBy = 'date' | 'priority'
export type TaskSortBy = 'due' | 'priority' | 'title' | 'created'
export type TaskShow = 'open' | 'done' | 'email' | 'reminder' | 'all'
export type TaskViewConfig = { layout: TaskLayout; groupBy: TaskGroupBy; sortBy: TaskSortBy; show: TaskShow }
/** a view kept as a tab on the Tasks page */
export type SavedTaskView = TaskViewConfig & { id: string; name: string }

export const LAYOUTS: TaskLayout[] = ['list', 'board', 'table']
export const GROUPS: TaskGroupBy[] = ['date', 'priority']
export const SORTS: TaskSortBy[] = ['due', 'priority', 'title', 'created']
export const SHOWS: TaskShow[] = ['open', 'done', 'email', 'reminder', 'all']
export const DEFAULT_VIEW: TaskViewConfig = { layout: 'list', groupBy: 'date', sortBy: 'due', show: 'open' }
export const MAX_VIEWS = 20

/** a view as read from disk or another process: anything it doesn't know falls back to the default */
export function taskViewOf(raw: unknown): TaskViewConfig {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const pick = <T extends string>(list: T[], v: unknown, fallback: T): T => list.includes(v as T) ? v as T : fallback
  return { layout: pick(LAYOUTS, o.layout, DEFAULT_VIEW.layout), groupBy: pick(GROUPS, o.groupBy, DEFAULT_VIEW.groupBy),
    sortBy: pick(SORTS, o.sortBy, DEFAULT_VIEW.sortBy), show: pick(SHOWS, o.show, DEFAULT_VIEW.show) }
}
/** a saved view, or null when it has no usable id or name */
export function savedViewOf(raw: unknown): SavedTaskView | null {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const id = typeof o.id === 'string' && /^[\w-]{1,64}$/.test(o.id) ? o.id : null
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, 60) : ''
  return id && name ? { id, name, ...taskViewOf(o) } : null
}

/** what each Show choice keeps */
export function shows(task: MeetingTask, show: TaskShow): boolean {
  return show === 'all' || (show === 'open' ? !task.done : show === 'done' ? task.done : show === 'email' ? !!task.email || task.kind === 'follow-up' : !!task.reminderId)
}

const dayStart = (ms: number, add = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime() }
/** the days after today that get a column of their own on the board (today and tomorrow included) */
export const BOARD_DAYS = 7

/**
 * Where a task sits by its date: none (no date), overdue (open, before today), earlier (done, before today),
 * day:N (N days from today, N < BOARD_DAYS) or later.
 */
export function dateBucket(task: MeetingTask, now = Date.now()): string {
  if (task.dueAt == null) return 'none'
  const today = dayStart(now)
  if (task.dueAt < today) return task.done ? 'earlier' : 'overdue'
  for (let n = 0; n < BOARD_DAYS; n++) if (task.dueAt < dayStart(now, n + 1)) return `day:${n}`
  return 'later'
}
export const priorityBucket = (task: MeetingTask) => `p:${task.priority ?? 0}`

/** the groups (list) or columns (board) a view has, in order; a list leaves out the empty ones, a board keeps its drop targets */
export function bucketKeys(groupBy: TaskGroupBy): string[] {
  return groupBy === 'priority' ? ['p:1', 'p:2', 'p:3', 'p:0']
    : ['overdue', ...Array.from({ length: BOARD_DAYS }, (_, n) => `day:${n}`), 'later', 'none', 'earlier']
}

const byDue = (a: MeetingTask, b: MeetingTask) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)
const byPriority = (a: MeetingTask, b: MeetingTask) => (a.priority || 4) - (b.priority || 4)
const byCreated = (a: MeetingTask, b: MeetingTask) => b.createdAt - a.createdAt
const byTitle = (a: MeetingTask, b: MeetingTask) => a.text.localeCompare(b.text, undefined, { numeric: true, sensitivity: 'base' })
const ORDER: Record<TaskSortBy, Array<(a: MeetingTask, b: MeetingTask) => number>> = {
  due: [byDue, byPriority, byCreated], priority: [byPriority, byDue, byCreated], title: [byTitle, byCreated], created: [byCreated],
}
/** sorted copy: done tasks after open ones, then by the chosen order (desc reverses it, not the open/done split) */
export function sortTasks(tasks: MeetingTask[], sortBy: TaskSortBy, desc = false): MeetingTask[] {
  return [...tasks].sort((a, b) => {
    const done = Number(a.done) - Number(b.done)
    if (done) return done
    for (const f of ORDER[sortBy]) { const d = f(a, b); if (d && !Number.isNaN(d)) return desc ? -d : d }
    return 0
  })
}

/** tasks in their groups, each group sorted; every group of the view is there, empty or not */
export function groupTasks(tasks: MeetingTask[], view: Pick<TaskViewConfig, 'groupBy' | 'sortBy'>, now = Date.now()): Array<{ key: string; tasks: MeetingTask[] }> {
  const of = view.groupBy === 'priority' ? priorityBucket : (task: MeetingTask) => dateBucket(task, now)
  const groups = new Map(bucketKeys(view.groupBy).map(key => [key, [] as MeetingTask[]]))
  for (const task of tasks) groups.get(of(task))?.push(task)
  return [...groups].map(([key, list]) => ({ key, tasks: sortTasks(list, view.sortBy) }))
}

/** The list's own group first: open tasks waiting on someone, taken out of the groups they'd be in otherwise */
export function withWaiting(groups: Array<{ key: string; tasks: MeetingTask[] }>): Array<{ key: string; tasks: MeetingTask[] }> {
  const waits = (task: MeetingTask) => task.waitingSince != null && !task.done
  return [{ key: 'waiting', tasks: groups.flatMap(g => g.tasks.filter(waits)) }, ...groups.map(g => ({ key: g.key, tasks: g.tasks.filter(task => !waits(task)) }))]
}

/** a board column can take a card: any day from today on, later and no date, and every priority */
export const isDropTarget = (key: string) => key !== 'overdue' && key !== 'earlier'

/**
 * What dropping a task on a column changes, or null when nothing would. A task with a time keeps it on its new day;
 * one without lands at the day's noon, as every date without a time does.
 */
export function dropPatch(task: MeetingTask, key: string, now = Date.now()): TaskPatch | null {
  if (!isDropTarget(key)) return null
  if (key.startsWith('p:')) {
    const priority = Number(key.slice(2)) as 0 | 1 | 2 | 3
    return (task.priority ?? 0) === priority ? null : { priority }
  }
  if (dateBucket(task, now) === key) return null
  if (key === 'none') return { dueAt: null }
  const offset = key === 'later' ? BOARD_DAYS : Number(key.slice(4))
  const day = new Date(dayStart(now, offset))
  if (task.dueAt != null && task.hasDueTime) {
    const was = new Date(task.dueAt)
    day.setHours(was.getHours(), was.getMinutes())
    return { dueAt: day.getTime(), hasDueTime: true }
  }
  day.setHours(12)
  return { dueAt: day.getTime(), hasDueTime: false }
}
/** the patch that puts back what dropPatch changed */
export function undoPatch(task: MeetingTask, patch: TaskPatch): TaskPatch {
  return patch.priority !== undefined ? { priority: task.priority ?? 0 } : { dueAt: task.dueAt ?? null, hasDueTime: !!task.hasDueTime }
}

/** Undo of a drop only while the card still has what the drop gave it: a change made since (elsewhere) is never reverted */
export function stillMoved(moved: MeetingTask, now: MeetingTask | undefined, patch: TaskPatch): boolean {
  if (!now) return false
  return patch.priority !== undefined ? (now.priority ?? 0) === (moved.priority ?? 0)
    : (now.dueAt ?? null) === (moved.dueAt ?? null) && !!now.hasDueTime === !!moved.hasDueTime
}
