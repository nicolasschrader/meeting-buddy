import { UrgencyBadge } from './TaskDetails'
import { taskDrag, TimeBlock } from './TimeBlock'
import { result, useTeam, useTeamAction } from '../team'
import { TaskTimer } from '../components/TaskTimer'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { motion as m } from 'motion/react'
import { Menu } from '@base-ui/react/menu'
import { ChevronRight, Folder, Bell, CalendarDays, Check, Clock, Flag, MeetingFile, Plus, UserRound } from './Icons'
import { dayLabel } from '../dates'
import { TaskActionMenu } from './TaskActionMenu'
import { toasts } from './TrashToast'
import { motion as tokens, useReducedMotion } from '../motion'
import { tickInOpenNote } from '../openNoteTasks'
import { language, t } from '../../../shared/i18n'
import { usePeek } from '../peek'
import type { MeetingTask, TaskKind, TaskPatch, TaskPriority } from '../../../shared/types'

/** The thumb of a date strip or segmented control slides on this spring; it jumps with reduced motion. */
export const thumbSpring = (reduced: boolean) => reduced ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 36 }

/** A round checkbox whose mark draws itself. */
export function TaskCheck({ checked, onChange, label, priority }: { checked: boolean; onChange: (next: boolean) => void; label: string
  /** a task's ring is coloured by its priority (none: grey) */
  priority?: TaskPriority | 0 }) {
  const reduced = useReducedMotion()
  return <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="buddy-check" data-priority={priority} onClick={() => onChange(!checked)}>
    <span><svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <m.path d="M2.5 6.4 5 8.8 9.6 3.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" initial={false}
        animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }} transition={{ duration: reduced ? 0 : 0.18, ease: tokens.out }} />
    </svg></span>
  </button>
}

/** One choice of several, as pills with a sliding thumb. Arrow keys move the choice, as in a radio group. */
export function Segmented<T extends string>({ label, value, onChange, options, layoutId, bare = false }: {
  label: string; value: T; onChange: (value: T) => void; layoutId: string
  options: Array<{ value: T; label: string; count?: number; title?: string }>
  /** no track behind the pills */
  bare?: boolean
}) {
  const reduced = useReducedMotion()
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const forward = getComputedStyle(e.currentTarget).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    const step = e.key === 'ArrowDown' || e.key === forward ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const at = (options.findIndex(o => o.value === value) + step + options.length) % options.length
    onChange(options[at].value)
    e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[at]?.focus()
  }
  return <div role="radiogroup" aria-label={label} className={bare ? 'buddy-frameworks' : 'buddy-segmented'} onKeyDown={key}>
    {options.map(o => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} title={o.title}
      className="buddy-seg" onClick={() => onChange(o.value)}>
      {o.value === value && <m.span layoutId={layoutId} className="buddy-seg-thumb" transition={thumbSpring(reduced)} />}
      {o.label}{o.count !== undefined && <span className="buddy-count">{o.count}</span>}
    </button>)}
  </div>
}

const KIND_CHIP: Record<TaskKind, { label: () => string; hue: string } | undefined> = {
  action: undefined,
  'follow-up': { label: () => t('Follow-up'), hue: 'blue' },
  decision: { label: () => t('Decision'), hue: 'violet' },
}

const PRIORITIES: Array<{ value: TaskPriority | 0; label: () => string }> = [
  { value: 1, label: () => t('High') }, { value: 2, label: () => t('Medium') }, { value: 3, label: () => t('Low') }, { value: 0, label: () => t('No priority') }]
/** noon of a local day from today, where a task due that day sits */
const noonIn = (days: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12).getTime() }
const update = (task: MeetingTask, patch: TaskPatch) => void window.yogurt.tasks.update(task.id, patch).then(r => { if (!r) throw new Error('not saved') })
  .catch(() => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))

/** The date and priority of a task, as chips: set ones with its details, unset ones beside its menu on hover. */
export function TaskChips({ task, set }: { task: MeetingTask; set: boolean }) {
  const due = task.dueAt
  const overdue = due != null && !task.done && due < noonIn(0) - 12 * 3_600_000
  return <>
    {(due != null) === set && <Menu.Root modal={false}>
      <Menu.Trigger data-testid="task-date" className="buddy-chip buddy-task-chip" data-set={due != null} data-hue={overdue ? 'red' : 'amber'} aria-label={t('Due date')} title={t('Due date')}>
        <CalendarDays size={12} aria-hidden="true" />{due != null && <span>{dayLabel(due)}</span>}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="ask-menu-positioner">
          <Menu.Popup className="menu-entry ask-actions-menu buddy-menu" aria-label={t('Due date')}>
            {[{ label: t('Today'), at: noonIn(0) }, { label: t('Tomorrow'), at: noonIn(1) }, { label: t('Next Monday'), at: noonIn(7 - ((new Date().getDay() + 6) % 7)) }].map(o =>
              <Menu.Item key={o.label} onClick={() => update(task, { dueAt: o.at })}>{due === o.at ? <Check size={14} aria-hidden="true" /> : <CalendarDays size={14} aria-hidden="true" />}{o.label}</Menu.Item>)}
            {due != null && <><Menu.Separator /><Menu.Item data-testid="task-date-clear" onClick={() => update(task, { dueAt: null })}>{t('No date')}</Menu.Item></>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>}
    {!!task.priority === set && <Menu.Root modal={false}>
      <Menu.Trigger data-testid="task-priority" className="buddy-chip buddy-task-chip" data-set={!!task.priority} data-priority={task.priority ?? 0} aria-label={t('Priority')} title={t('Priority')}>
        <Flag size={12} aria-hidden="true" />{task.priority && <span>{PRIORITIES.find(p => p.value === task.priority)!.label()}</span>}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="ask-menu-positioner">
          <Menu.Popup className="menu-entry ask-actions-menu buddy-menu" aria-label={t('Priority')}>
            {PRIORITIES.map(p => <Menu.Item key={p.value} data-testid={`task-priority-${p.value}`} onClick={() => update(task, { priority: p.value })}>
              <i className="buddy-priority-dot" data-priority={p.value} aria-hidden="true" />{p.label()}{(task.priority ?? 0) === p.value && <Check size={14} aria-hidden="true" className="ms-auto" />}
            </Menu.Item>)}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>}
  </>
}

export function FolderPills({ id, fallback = true }: { id: string | null; fallback?: boolean }) {
  const [folders, setFolders] = useState<string[]>([])
  useEffect(() => {
    if (!id) { setFolders([]); return }
    let active = true
    const read = () => void window.yogurt.folders.of(id).then(list => { if (active) setFolders(list.map(f => f.name)) }, () => {})
    read()
    const off = window.yogurt.folders.onChange(read)
    return () => { active = false; off() }
  }, [id])
  return <>{(folders.length ? folders : fallback ? [t('Inbox')] : []).map(name =>
    <span key={name} className="buddy-chip neutral" title={name}><Folder size={13} /><span className="truncate">{name}</span></span>)}</>
}

export function TaskTiming({ task, now, badgeOnly }: { task: MeetingTask; now: number; badgeOnly?: boolean }) {
  if (task.dueAt == null) return null
  const due = new Date(task.dueAt)
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const days = (day(due) - day(new Date(now))) / 86400000
  const minutes = Math.ceil(((task.hasDueTime ? +due : new Date(due).setHours(24, 0, 0, 0)) - now) / 60000)
  const late = minutes <= 0
  const amount = Math.abs(days)
  const duration = new Intl.NumberFormat(language(), { style: 'unit', unit: amount >= 7 ? 'week' : 'day', unitDisplay: 'long' }).format(amount >= 7 ? Math.floor(amount / 7) : amount)
  return <>
    <span className={late ? 'buddy-chip coral' : 'buddy-chip neutral'}><Clock size={12} />{late
      ? amount ? t('Late {duration}', { duration }) : t('Overdue')
      : days > 0 && (!task.hasDueTime || minutes >= 1440) ? t('{n}d left', { n: days }) : minutes >= 60 ? t('{n}h left', { n: Math.floor(minutes / 60) }) : t('{count} min left', { count: minutes })}</span>
    {!badgeOnly && late && days < 0 && <time>{due.toLocaleString(language(), { month: 'short', day: 'numeric', ...(task.hasDueTime && { hour: '2-digit', minute: '2-digit' }) })}</time>}
    {!badgeOnly && <FolderPills id={task.meetingId} />}
  </>
}

/** A task: its checkbox, what it says, who and when, its meeting, and the actions menu. */
export function TaskRow({ task, done = task.done, go, onToggle, showMeeting = true, canSchedule, action }: {
  task: MeetingTask
  /** shown state, ahead of the saved one while a toggle is on its way */
  done?: boolean
  go: (route: string) => void; onToggle: (task: MeetingTask, done: boolean) => void
  /** off where the meeting is already clear from the context */
  showMeeting?: boolean
  canSchedule?: boolean
  /** one action worth a button of its own, before the menu */
  action?: ReactNode
}) {
  const late = canSchedule && !done && task.dueAt != null && task.dueAt < new Date().setHours(0, 0, 0, 0)
  const kind = KIND_CHIP[task.kind]
  const peek = usePeek()
  const [planning, setPlanning] = useState(false)
  return <li {...(canSchedule && !done && taskDrag(task))} className="buddy-task" data-late={late || undefined} data-testid="task-row" data-done={done}>
    <TaskCheck checked={done} priority={task.priority ?? 0} onChange={next => onToggle(task, next)} label={done ? t('Mark “{task}” as open', { task: task.text }) : t('Mark “{task}” as done', { task: task.text })} />
    <div className="buddy-task-body">
      <button type="button" className="buddy-task-text" data-testid="task-peek" onClick={() => peek({ kind: 'task', id: task.id })}>{task.text}</button>
      {task.assignmentStatus === 'proposed' && <Proposal task={task} />}
      <div className="buddy-task-meta">
        {late ? <TaskTiming task={task} now={Date.now()} /> : <>
        <UrgencyBadge task={task} />
        {task.owner && <span className="buddy-chip quiet"><UserRound size={12} /><span>{task.owner}</span></span>}
        {task.dueDate && task.dueAt == null && <span className="buddy-chip buddy-tint" data-hue="amber"><Clock size={12} /><span>{task.dueDate}</span></span>}
        <TaskChips task={task} set />
        {kind && <span className="buddy-chip buddy-tint" data-hue={kind.hue}>{kind.label()}</span>}
        {task.reminderId && <span className="buddy-chip buddy-tint" data-hue="green" data-testid="task-reminder-badge"><Bell size={12} /><span>{t('Reminder set')}</span></span>}
        {showMeeting && task.meetingId && task.meetingKind !== 'day' && <button type="button" className="buddy-chip quiet" title={t('Open meeting')} onClick={() => peek({ kind: task.meetingKind === 'note' ? 'note' : 'meeting', id: task.meetingId! })}>
          <MeetingFile size={12} /><span>{task.meetingTitle || t('Meeting')}</span>
        </button>}
        </>}
      </div>
    </div>
    <div className="buddy-task-actions">{!late && !action && <><TaskTimer task={task} /><TaskChips task={task} set={false} /></>}{action}
      {canSchedule && !done && (late || task.scheduledStart == null) && <button type="button" className="buddy-chip buddy-task-chip"
        aria-label={t('Schedule')} title={t('Schedule')} onClick={() => setPlanning(true)}>{late ? <Plus /> : <Clock size={14} />}</button>}
      <TaskActionMenu task={task} go={go} />
      {late && <button className="ghost-btn workspace-icon" aria-label={t('Preview')} onClick={() => peek({ kind: 'task', id: task.id })}><ChevronRight /></button>}
    </div>
    {planning && <TimeBlock task={task} close={() => setPlanning(false)} />}
  </li>
}

/**
 * A checkbox answers at once: the choice shows before the app confirms it, and goes back with a message if saving failed.
 * `settle` forgets the choices once a fresh list has arrived.
 */
export function useTaskToggle() {
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const drop = (id: string) => setPending(({ [id]: _gone, ...rest }) => rest)
  const toggle = async (task: MeetingTask, done: boolean) => {
    setPending(p => ({ ...p, [task.id]: done }))
    // its note open: the line is ticked there and saved with the note; else the app ticks the line too
    try { if (!await window.yogurt.tasks.toggle(task.id, done, tickInOpenNote(task, done))) throw new Error('no such task') }
    catch { drop(task.id); toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
  }
  return { doneOf: (task: MeetingTask) => pending[task.id] ?? task.done, toggle, settle: () => setPending({}) }
}

/** Type a task, press Return. The field keeps focus for the next one. */
export function QuickAddTask({ meetingId, dueDate, autoFocus = false, onAdded, children, placeholder, compact = false }: {
  meetingId?: string; dueDate?: string; autoFocus?: boolean; onAdded?: (task: MeetingTask) => void; children?: ReactNode; placeholder?: string
  /** a narrow column: Return adds, and the button shows once there is something to add */
  compact?: boolean
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (autoFocus) input.current?.focus({ preventScroll: true }) }, [autoFocus])
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    setBusy(true); setFailed(false)
    try {
      const task = await window.yogurt.tasks.create({ text: body, ...(dueDate ? { dueDate } : {}), ...(meetingId ? { meetingId } : {}) })
      if (!task) throw new Error('not created')
      setText(''); onAdded?.(task)
    } catch { setFailed(true) }
    finally { setBusy(false); input.current?.focus({ preventScroll: true }) }
  }
  return <form onSubmit={e => void submit(e)} data-testid="task-quick-add">
    <div className="buddy-add" data-compact={compact || undefined} data-filled={!!text.trim()}>
      <Plus size={15} />
      <input ref={input} value={text} maxLength={2000} aria-label={t('New task')} placeholder={placeholder ?? t('Add a task…')} aria-invalid={failed || undefined}
        onChange={e => { setText(e.target.value); setFailed(false) }} />
      <button type="submit" className="workspace-button" disabled={!text.trim() || busy}>{compact ? t('Add') : t('Add task')}</button>
    </div>
    {failed && <p role="alert" className="buddy-error mt-1.5">{t("Yogurt couldn't add the task. Try again.")}</p>}
    {children}
  </form>
}

function Proposal({ task }: { task: MeetingTask }) {
  const team = useTeam()
  const { busy, error, run } = useTeamAction()
  const [planning, setPlanning] = useState(false)
  const [decided, setDecided] = useState(false)
  if (!team?.connected || decided) return null
  const decide = (choice: 'accept' | 'decline') => run(async () => {
    await result(window.yogurt.team.decideTaskAssignment(task.id, choice))
    setDecided(true)
  })
  return <div className="team-proposal">
    <div><strong>Proposed</strong>{task.assignedBy && ' from ' + task.assignedBy}</div>
    <div className="team-line">
      <button disabled={busy} onClick={() => void decide('accept')}>Accept</button>
      <button disabled={busy} onClick={() => void decide('decline')}>Decline</button>
      <button disabled={busy} onClick={() => setPlanning(true)}>Reschedule</button>
    </div>
    {planning && <TimeBlock task={task} close={() => setPlanning(false)} />}
    {error && <span role="alert">{error}</span>}
  </div>
}
