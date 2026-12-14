import { useId, useState, type ReactNode } from 'react'
import { AnimatePresence, motion as m } from 'motion/react'
import { ChevronDown, ListChecks } from './Icons'
import { InlineError } from './InlineError'
import { QuickAddTask, TaskRow } from './Tasks'
import type { useTaskList } from '../buddyData'
import { motion as tokens, useReducedMotion } from '../motion'
import type { MeetingTask } from '../../../shared/types'

const readOpen = (key?: string) => { try { return key ? window.localStorage.getItem(key) : null } catch { return null } }

/** Tasks on a card that folds away: tick them, act on them from the menu, add one in place. The same card on a note, a workspace and the Agents page. */
export function TasksCard({ title, testId, list, tasks = list.tasks, go, meetingId, add, showMeeting = true, empty, foldKey, rowAction, footer }: {
  title: string; testId: string
  list: ReturnType<typeof useTaskList>
  /** a part of the list (one workspace's tasks, the first few); the whole list when left out */
  tasks?: MeetingTask[]
  go: (route: string) => void
  /** tasks added here belong to this meeting */
  meetingId?: string
  /** the placeholder of the field that adds a task; no field without it */
  add?: string
  showMeeting?: boolean; empty: ReactNode
  /** remembers whether the card is folded */
  foldKey?: string
  rowAction?: (task: MeetingTask) => ReactNode
  footer?: ReactNode
}) {
  const reduced = useReducedMotion()
  const id = useId()
  const [open, setOpenNow] = useState(() => readOpen(foldKey) !== 'false')
  const setOpen = (next: boolean) => { setOpenNow(next); try { if (foldKey) window.localStorage.setItem(foldKey, String(next)) } catch { /* this visit only */ } }
  const count = tasks?.filter(task => !list.isDone(task)).length
  return <section className="buddy-card" data-testid={testId} data-open={open}>
    <h2 className="buddy-card-head">
      <button type="button" className="buddy-card-toggle" data-testid={`${testId}-toggle`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <ListChecks size={15} aria-hidden="true" />
        <span>{title}</span>
        {count !== undefined && <span className="rail-count" data-testid={`${testId}-count`}>{count}</span>}
        <ChevronDown size={14} className="buddy-card-chevron" aria-hidden="true" />
      </button>
    </h2>
    <AnimatePresence initial={false}>
      {open && <m.div key="body" id={id} className="buddy-card-clip" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
        transition={{ duration: reduced ? 0 : tokens.surface / 1000, ease: tokens.out }}>
        <div className="buddy-card-body">
          {list.failed && !tasks ? <InlineError testId={`${testId}-error`} retry={list.reload} />
            : !tasks ? <div aria-hidden="true"><div className="buddy-skeleton" /></div>
            : tasks.length ? <ul className="buddy-card-list" data-testid={`${testId}-list`}>
                {tasks.map(task => <TaskRow key={task.id} task={task} done={list.isDone(task)} go={go} onToggle={list.toggle} showMeeting={showMeeting} action={rowAction?.(task)} />)}
              </ul>
            : <p className="buddy-card-empty" data-testid={`${testId}-empty`}>{empty}</p>}
          {add && <QuickAddTask compact meetingId={meetingId} placeholder={add} />}
          {footer}
        </div>
      </m.div>}
    </AnimatePresence>
  </section>
}
