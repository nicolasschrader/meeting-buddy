import { UrgencyBadge } from './TaskDetails'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CalendarDays, Flag } from './Icons'
import { TaskCheck } from './Tasks'
import { toasts } from './TrashToast'
import { dayLabel, timeOf } from '../dates'
import { usePeek } from '../peek'
import { t } from '../../../shared/i18n'
import { dropPatch, isDropTarget, stillMoved, undoPatch } from '../../../shared/taskViews'
import type { MeetingTask, TaskPatch } from '../../../shared/types'

export type BoardColumn = { key: string; label: string; tasks: MeetingTask[]; accent?: boolean }

/** A change made by dragging a card, with Undo for a few seconds: a slip of the mouse never moves a date for good */
export async function moveTask(task: MeetingTask, patch: TaskPatch) {
  const failed = () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") })
  let moved: MeetingTask | null
  try { if (!(moved = await window.yogurt.tasks.update(task.id, patch))) throw new Error('not saved') } catch { failed(); return }
  const back = undoPatch(task, patch)
  toasts.close('task-moved')
  toasts.add({ id: 'task-moved', title: t('Task moved'), timeout: 8000, data: { testId: 'task-move-toast', actionTestId: 'task-move-undo' },
    actionProps: { children: t('Undo'), onClick: () => {
      toasts.close('task-moved')
      void window.yogurt.tasks.list().then(all => stillMoved(moved!, all.find(x => x.id === task.id), patch)
        ? window.yogurt.tasks.update(task.id, back).then(r => { if (!r) failed() }) : undefined).catch(failed)
    } } })
}

type Drag = { task: MeetingTask; x: number; y: number; moved: boolean; over?: string }
type CardHandlers = { down: (task: MeetingTask, e: ReactPointerEvent<HTMLElement>) => void; move: (e: ReactPointerEvent<HTMLElement>) => void; up: (e: ReactPointerEvent<HTMLElement>) => void; open: (task: MeetingTask) => void; toggle: (task: MeetingTask, done: boolean) => void }

/**
 * Columns by date or priority; a card dragged to another column takes its day (or priority). Pointer events, so it works
 * the same with a mouse and a trackpad; a press that doesn't move is a click (the card opens in the peek). While dragging
 * only the ghost moves (by its style, once a frame); the board renders again only when the column under it changes.
 */
export function TaskBoard({ columns, isDone, toggle }: { columns: BoardColumn[]; isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void }) {
  const peek = usePeek()
  const [drag, setDrag] = useState<{ task: MeetingTask; over?: string }>()
  const start = useRef<Drag>(undefined)
  const board = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const columnAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest('[data-column]') as HTMLElement | null)?.dataset.column
  const place = () => {
    frame.current = 0
    const s = start.current
    if (s?.moved && ghost.current) ghost.current.style.transform = `translate(${s.x + 8}px, ${s.y + 8}px)`
  }
  const latest = useRef<CardHandlers>(undefined!)
  latest.current = {
    down: (task, e) => {
      if (e.button !== 0 || (e.target as Element).closest('[role=checkbox]')) return
      start.current = { task, x: e.clientX, y: e.clientY, moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    move: e => {
      const s = start.current
      if (!s) return
      if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return
      const first = !s.moved
      s.moved = true; s.x = e.clientX; s.y = e.clientY
      // near an edge the board scrolls on, so a card can reach a day out of view
      const edge = board.current?.getBoundingClientRect()
      if (edge && e.clientX > edge.right - 48) board.current!.scrollLeft += 16
      else if (edge && e.clientX < edge.left + 48) board.current!.scrollLeft -= 16
      const over = columnAt(e.clientX, e.clientY)
      if (first || over !== s.over) { s.over = over; setDrag({ task: s.task, over }) }
      if (!frame.current) frame.current = requestAnimationFrame(place)
    },
    up: e => {
      const s = start.current
      start.current = undefined
      if (!s) return
      if (!s.moved) { if (e.type === 'pointerup') peek({ kind: 'task', id: s.task.id }); return }
      cancelAnimationFrame(frame.current); frame.current = 0
      setDrag(undefined)
      const key = e.type === 'pointerup' ? columnAt(e.clientX, e.clientY) : undefined
      const patch = key && dropPatch(s.task, key)
      if (patch) void moveTask(s.task, patch)
    },
    open: task => peek({ kind: 'task', id: task.id }),
    toggle,
  }
  // the cards get the same handlers every render, so a card that didn't change doesn't render again
  const handlers = useMemo<CardHandlers>(() => ({
    down: (task, e) => latest.current.down(task, e), move: e => latest.current.move(e), up: e => latest.current.up(e),
    open: task => latest.current.open(task), toggle: (task, done) => latest.current.toggle(task, done),
  }), [])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  useLayoutEffect(place, [drag?.task])
  return <div ref={board} className="task-board" data-testid="task-board" data-dragging={!!drag || undefined}>
    {columns.map(col => <section key={col.key} className="task-board-col" data-column={col.key} data-testid="task-board-column" data-accent={col.accent || undefined}
      data-over={drag?.over === col.key && isDropTarget(col.key) || undefined} aria-label={col.label}>
      <header><h3>{col.label}</h3><span className="buddy-count">{col.tasks.length}</span></header>
      <ul>
        {col.tasks.map(task => <BoardCard key={task.id} task={task} done={isDone(task)} lifted={drag?.task.id === task.id} on={handlers} />)}
      </ul>
    </section>)}
    {drag && <div ref={ghost} className="task-card task-card-ghost" aria-hidden="true" style={{ left: 0, top: 0 }}>
      <span className="task-card-text">{drag.task.text}</span>
    </div>}
  </div>
}

const BoardCard = memo(function BoardCard({ task, done, lifted, on }: { task: MeetingTask; done: boolean; lifted: boolean; on: CardHandlers }) {
  return <li className="task-card" data-testid="task-card" data-done={done} data-lifted={lifted || undefined}
    onPointerDown={e => on.down(task, e)} onPointerMove={on.move} onPointerUp={on.up} onPointerCancel={on.up}
    onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); on.open(task) } }}
    tabIndex={0} aria-label={task.text}>
    <TaskCheck checked={done} priority={task.priority ?? 0} onChange={next => on.toggle(task, next)} label={done ? t('Mark “{task}” as open', { task: task.text }) : t('Mark “{task}” as done', { task: task.text })} />
    <div className="task-card-body">
      <span className="task-card-text">{task.text}</span>
      <CardMeta task={task} />
    </div>
  </li>
})

/** a card's date (red once overdue), time and meeting */
export function CardMeta({ task }: { task: MeetingTask }) {
  const overdue = task.dueAt != null && !task.done && task.dueAt < new Date(new Date().toDateString()).getTime()
  if (task.dueAt == null && !task.meetingTitle && !task.priority && !task.urgency) return null
  return <div className="task-card-meta">
    <UrgencyBadge task={task} />
    {task.dueAt != null && <span className="task-card-date" data-overdue={overdue || undefined}><CalendarDays size={12} aria-hidden="true" />{dayLabel(task.dueAt)}{task.hasDueTime && ` ${timeOf(task.dueAt)}`}</span>}
    {!!task.priority && <span className="task-card-date"><Flag size={12} aria-hidden="true" className="buddy-priority-flag" data-priority={task.priority} /></span>}
    {task.meetingTitle && task.meetingKind !== 'day' && <span className="buddy-chip quiet"><span>{task.meetingTitle}</span></span>}
  </div>
}
