import type { MeetingTask, PanelNow } from '../../../shared/types'

/** The panel's tabs. Events live in Today and Calendar; agent features only in Settings, never here. */
export const PANEL_TABS = ['now', 'today', 'calendar', 'tasks', 'notes'] as const
export type PanelTab = typeof PANEL_TABS[number]
export const isPanelTab = (v: unknown): v is PanelTab => PANEL_TABS.includes(v as PanelTab)

/** the tab it opens on: the one asked for, else Now while recording and Today otherwise */
export const openingTab = (recording: boolean, asked?: string | null): PanelTab => isPanelTab(asked) ? asked : recording ? 'now' : 'today'

/** ↗: the page a tab opens in the main window (the recording's note on Now, home while none) */
export function tabRoute(tab: PanelTab, now?: Pick<PanelNow, 'id'> | null): string {
  if (tab === 'now') return now ? `/note/${now.id}` : ''
  return tab === 'today' ? '/today' : tab === 'calendar' ? '/calendar' : tab === 'tasks' ? '/timeline' : '/notes'
}

/** where a task opens: its meeting or note, Today for a day's line, else Tasks */
export const taskRoute = (task: Pick<MeetingTask, 'meetingId' | 'meetingKind'>) =>
  task.meetingKind === 'day' ? '/today' : task.meetingId ? `/note/${task.meetingId}` : '/timeline'

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase()
/** the search field's filter: every word typed, in any order, ignoring case and accents */
export function matches(text: string, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const hay = fold(text)
  return words.every((w) => hay.includes(w))
}

/** the recording against its calendar event: how far along (0…1) and the time left; null without an event */
export function progressOf(now: Pick<PanelNow, 'eventStart' | 'eventEnd'>, at: number): { fraction: number; leftMs: number } | null {
  if (now.eventStart == null || now.eventEnd == null || now.eventEnd <= now.eventStart) return null
  return { fraction: Math.max(0, Math.min(1, (at - now.eventStart) / (now.eventEnd - now.eventStart))), leftMs: Math.max(0, now.eventEnd - at) }
}

export type TaskGroup = { key: 'overdue' | 'today' | 'upcoming' | 'someday'; tasks: MeetingTask[] }
/** the Tasks tab: open tasks by when they are due, soonest first; tasks without a date last */
export function groupTasks(tasks: MeetingTask[], at: number): TaskGroup[] {
  const d = new Date(at), start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
  const groups: TaskGroup[] = [{ key: 'overdue', tasks: [] }, { key: 'today', tasks: [] }, { key: 'upcoming', tasks: [] }, { key: 'someday', tasks: [] }]
  for (const task of tasks) {
    if (task.done) continue
    const i = task.dueAt == null ? 3 : task.dueAt < start ? 0 : task.dueAt < end ? 1 : 2
    groups[i].tasks.push(task)
  }
  for (const g of groups.slice(0, 3)) g.tasks.sort((a, b) => a.dueAt! - b.dueAt!)
  return groups.filter((g) => g.tasks.length)
}
