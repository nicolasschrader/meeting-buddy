import type { MeetingTask } from '../../shared/types'

/**
 * Ticking a task whose note is open: its line is ticked there, by an editor transaction, and the note's autosave
 * brings it to the app (a write in the app would be undone by the editor's next save). An editor that shows the
 * note's text answers first; the page holding a side no editor shows patches its text.
 */
type Tick = (anchor: string, done: boolean) => boolean
const ticks = { editor: new Map<string, Set<Tick>>(), page: new Map<string, Set<Tick>>() }

export function onNoteTick(meetingId: string, tick: Tick, kind: 'editor' | 'page' = 'editor'): () => void {
  const map = ticks[kind]
  const set = map.get(meetingId) ?? new Set<Tick>()
  set.add(tick); map.set(meetingId, set)
  return () => { set.delete(tick); if (!set.size && map.get(meetingId) === set) map.delete(meetingId) }
}

/** The main window takes the menu bar panel's ticks, as its own checkboxes do: a note open here ticks the line itself */
export function installPanelTicks(): () => void {
  // answered only once ticked: an unanswered tick is made by the app itself (index.ts, panel:toggle-task)
  return window.yogurt.panel.onToggleHere((task, done) => window.yogurt.tasks.toggle(task.id, done, tickInOpenNote(task, done)))
}

/** true: an open note ticked the task's line itself */
export function tickInOpenNote(task: Pick<MeetingTask, 'meetingId' | 'anchor'>, done: boolean): boolean {
  if (!task.meetingId || !task.anchor) return false
  for (const kind of ['editor', 'page'] as const) for (const tick of ticks[kind].get(task.meetingId) ?? []) if (tick(task.anchor, done)) return true
  return false
}
