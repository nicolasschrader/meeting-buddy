import type { MeetingTask, NoteEdit, NoteEditResult } from '../../shared/types'
import { flushOpenNotes } from './noteAutosave'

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

/**
 * A note changed from outside the window (main's editNote): one open here takes it in its editor, as a tick, and its
 * autosave brings it to the app before the answer. An editor answers first; the page patches a side no editor shows.
 */
type Edit = (edit: NoteEdit) => boolean
/** how long an answer waits for the note's save: within the app's wait (index.ts editNote) */
const SAVE_WAIT_MS = 2500
const edits = { editor: new Map<string, Set<Edit>>(), page: new Map<string, Set<Edit>>() }

export function onNoteEdit(meetingId: string, edit: Edit, kind: 'editor' | 'page' = 'editor'): () => void {
  const map = edits[kind]
  const set = map.get(meetingId) ?? new Set<Edit>()
  set.add(edit); map.set(meetingId, set)
  return () => { set.delete(edit); if (!set.size && map.get(meetingId) === set) map.delete(meetingId) }
}

/**
 * done: an open note took it and saved; pending: it took it, its save still running (it is there, never to be sent
 * again); closed: it isn't open here; busy: open, but it couldn't, or the app stopped waiting (by): nothing was changed
 */
export async function editInOpenNote(meetingId: string, edit: NoteEdit, by = Infinity): Promise<NoteEditResult> {
  if (!edits.editor.has(meetingId) && !edits.page.has(meetingId)) return 'closed'
  if (Date.now() > by) return 'busy'
  for (const kind of ['editor', 'page'] as const) for (const fn of edits[kind].get(meetingId) ?? []) {
    if (!fn(edit)) continue
    const saved = await Promise.race([flushOpenNotes(), new Promise<false>((r) => setTimeout(() => r(false), SAVE_WAIT_MS))])
    return saved ? 'done' : 'pending'
  }
  return 'busy'
}

export function installNoteEdits(): () => void {
  return window.yogurt.panel.onEditHere(editInOpenNote)
}
