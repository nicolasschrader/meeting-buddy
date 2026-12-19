import { LineTasks as HeadingIcon } from '../components/Icons'
import { urgencies, urgencyLabel, byUrgency } from '../components/TaskDetails'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { ChevronDown, Plus } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { QuickAddTask, Segmented, TaskRow } from '../components/Tasks'
import { TaskBoard, type BoardColumn } from '../components/TaskBoard'
import { TaskTable, priorityLabel } from '../components/TaskTable'
import { RemindersButton } from '../components/RemindersSyncCard'
import { ViewMenu } from '../components/ViewMenu'
import { toasts } from '../components/TrashToast'
import { TimelineRail } from './Timeline'
import { useTaskList } from '../buddyData'
import { useDay } from '../dates'
import { language, t } from '../../../shared/i18n'
import { DEFAULT_VIEW, MAX_VIEWS, groupTasks, isDropTarget, shows, taskViewOf, withWaiting, type SavedTaskView, type TaskShow, type TaskViewConfig } from '../../../shared/taskViews'
import type { MeetingTask } from '../../../shared/types'

type Pane = 'tasks' | 'timeline'
const PANE_KEY = 'buddy.timeline.view', VIEW_KEY = 'buddy.tasks.view'
const readPane = (): Pane => { try { return localStorage.getItem(PANE_KEY) === 'timeline' ? 'timeline' : 'tasks' } catch { return 'tasks' } }
const readView = (): TaskViewConfig => { try { return taskViewOf(JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null')) } catch { return DEFAULT_VIEW } }
const EMPTY: Record<TaskShow, () => string> = {
  open: () => t('Nothing open. Next steps from your summaries land here.'), done: () => t('Nothing done yet.'), email: () => t('No follow-ups to email.'),
  reminder: () => t('No tasks with a reminder yet. Create one from a task’s menu.'), all: () => t('Nothing open. Next steps from your summaries land here.'),
}

/** a group's or column's name: by day (Today, Tomorrow, then weekdays) or by priority; in the list, no date is the Inbox */
function bucketLabel(key: string, list = false, now = Date.now()): string {
  if (key.startsWith('p:')) return priorityLabel(Number(key.slice(2)))
  if (key.startsWith('day:')) {
    const n = Number(key.slice(4))
    if (n === 0) return t('Today')
    if (n === 1) return t('Tomorrow')
    const d = new Date(now); d.setDate(d.getDate() + n)
    return d.toLocaleDateString(language(), { weekday: 'long' })
  }
  return { overdue: t('Overdue'), earlier: t('Earlier'), later: t('Later'), none: list ? t('Inbox') : t('No date'), waiting: t('Waiting') }[key] ?? key
}

/** Tasks: every task as a list in groups, a board to drag between days, or a table; views saved as tabs. The timeline is the other tab. */
export function Tasks({ go }: { go: (route: string) => void }) {
  const day = useDay()
  const [pane, setPaneNow] = useState(readPane)
  const setPane = (next: Pane) => { setPaneNow(next); try { localStorage.setItem(PANE_KEY, next) } catch { /* this visit only */ } }
  const list = useTaskList()
  const [working, setWorking] = useState(readView)
  const [saved, setSaved] = useState<SavedTaskView[]>([])
  const [activeId, setActiveId] = useState<string>()
  const [naming, setNaming] = useState(false)
  const active = saved.find(v => v.id === activeId)
  const view: TaskViewConfig = active ?? working
  useEffect(() => { void window.yogurt.tasks.views().then(setSaved, () => {}) }, [])
  const failedChange = () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") })
  const change = (next: TaskViewConfig) => {
    if (active) { setSaved(all => all.map(v => v.id === active.id ? { ...v, ...next } : v)); void window.yogurt.tasks.saveView({ ...active, ...next }).then(setSaved, failedChange); return }
    setWorking(next)
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)) } catch { /* this visit only */ }
  }
  const saveAs = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
    setNaming(false)
    if (!name) return
    const id = `v-${Date.now().toString(36)}`
    void window.yogurt.tasks.saveView({ ...taskViewOf(view), id, name }).then(next => { setSaved(next); if (next.some(v => v.id === id)) setActiveId(id) }, failedChange)
  }
  const remove = active && (() => { setActiveId(undefined); void window.yogurt.tasks.deleteView(active.id).then(setSaved, failedChange) })

  // ticked while To do shows: they stay, struck through, until the view changes
  const [kept, setKept] = useState<string[]>([])
  useEffect(() => setKept([]), [view.show, activeId])
  const toggle = (task: MeetingTask, done: boolean) => {
    if (view.show === 'open') setKept(ids => done ? [...ids, task.id] : ids.filter(id => id !== task.id))
    list.toggle(task, done)
  }
  const [urgency, setUrgency] = useState('')
  const urgencySort = urgency === 'sort'
  const shown = useMemo(() => (list.tasks ?? []).filter(task => (!urgency || urgencySort || urgency === task.urgency) && (shows(task, view.show) || kept.includes(task.id))), [list.tasks, view.show, kept, urgency])
  const groups = useMemo(() => groupTasks(shown, view).map(g => urgencySort ? { ...g, tasks: g.tasks.sort(byUrgency) } : g), [shown, urgencySort, view.groupBy, view.sortBy, day])
  const columns: BoardColumn[] = groups.filter(g => g.tasks.length || (isDropTarget(g.key) && (view.show === 'open' || view.show === 'all')))
    .map(g => ({ key: g.key, label: bucketLabel(g.key), tasks: g.tasks, accent: g.key === 'day:0' }))
  const board = view.layout === 'board'

  return <div className="buddy-screen" data-testid="tasks-page" data-dock={pane === 'tasks'}>
    <div className="buddy-scroll" data-wide={pane === 'tasks' && view.layout !== 'list'} data-full={pane === 'tasks' && board} tabIndex={-1}>
      <header className="buddy-head">
        <div className="min-w-0">
          <h1 data-testid="tasks-heading"><HeadingIcon className="section-icon" size={30} aria-hidden="true" />{t('Tasks')}</h1>
          {pane !== 'tasks' && <p className="buddy-head-sub">{t('Tasks, decisions and milestones from your meetings.')}</p>}
        </div>
        <div className="buddy-head-actions">
          <RemindersButton go={go} />
          <Segmented label={t('View')} layoutId="tasks-pane" value={pane} onChange={setPane} options={[{ value: 'tasks', label: t('Tasks') }, { value: 'timeline', label: t('Timeline') }]} />
          {pane === 'tasks' && <ViewMenu view={view} change={change} remove={remove} />}
        </div>
      </header>
      {pane === 'timeline' ? <TimelineRail go={go} /> : <>
        <div className="tasks-filters">
          <div className="tasks-views" role="tablist" aria-label={t('View')} data-testid="tasks-views">
            <button type="button" role="tab" aria-selected={!active} data-testid="tasks-view-tab" onClick={() => setActiveId(undefined)}>{t('All tasks')}</button>
            {saved.map(v => <button key={v.id} type="button" role="tab" aria-selected={v.id === activeId} data-testid="tasks-view-tab" onClick={() => setActiveId(v.id)}>{v.name}</button>)}
            {naming ? <form onSubmit={saveAs} className="tasks-view-name"><input name="name" autoFocus maxLength={60} aria-label={t('Name')} placeholder={t('Name')} onBlur={e => { if (!e.currentTarget.value.trim()) setNaming(false) }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(false) } }} /></form>
              : saved.length < MAX_VIEWS && <button type="button" className="ghost-btn workspace-icon" data-testid="tasks-view-save" aria-label={t('Save view')} title={t('Save view')} onClick={() => setNaming(true)}><Plus size={14} aria-hidden="true" /></button>}
          </div>
          <select className="wave-select" aria-label={t('Urgency')} value={urgency} onChange={e => setUrgency(e.target.value)}>
            <option value="">{t('All urgencies')}</option>
            <option value="sort">{t('Sort by urgency')}</option>
            {urgencies.map(u => <option key={u} value={u}>{urgencyLabel(u)}</option>)}
          </select>
        </div>
        {list.failed && !list.tasks && <InlineError testId="tasks-read-error" className="mt-4" retry={list.reload} />}
        {!list.tasks ? !list.failed && <div aria-hidden="true" className="mt-4"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>
          : board ? <TaskBoard columns={columns} isDone={list.isDone} toggle={toggle} />
          : !shown.length ? <div className="buddy-empty mt-4" data-testid="tasks-empty">{EMPTY[view.show]()}</div>
          : view.layout === 'table' ? <TaskTable urgencySort={urgencySort} tasks={shown} sortBy={view.sortBy} isDone={list.isDone} toggle={toggle} />
          : <TaskGroups groups={withWaiting(groups).filter(g => g.tasks.length)} isDone={list.isDone} toggle={toggle} go={go} />}
      </>}
    </div>
    {pane === 'tasks' && <CreatePill />}
  </div>
}

function TaskGroups({ groups, isDone, toggle, go }: { groups: Array<{ key: string; tasks: MeetingTask[] }>; isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void; go: (route: string) => void }) {
  const [folded, setFolded] = useState<string[]>([])
  return <div className="task-groups" data-testid="task-groups">
    {groups.map(g => {
      const open = !folded.includes(g.key)
      return <section key={g.key} className="task-group" data-group={g.key} data-testid="task-group">
        <h2><button type="button" aria-expanded={open} onClick={() => setFolded(f => open ? [...f, g.key] : f.filter(k => k !== g.key))}>
          <ChevronDown size={14} aria-hidden="true" className="task-group-chevron" />{bucketLabel(g.key, true)}<span className="buddy-count">{g.tasks.length}</span>
        </button></h2>
        {open && <ul className="buddy-list">{g.tasks.map(task => <TaskRow key={task.id} task={task} done={isDone(task)} go={go} onToggle={toggle} />)}</ul>}
      </section>
    })}
  </div>
}

/** "New task" at the foot of the page, as on Today: type, Return, the next one */
function CreatePill() {
  const [adding, setAdding] = useState(false)
  return <div className="buddy-dock">
    <div className="buddy-dock-pill" role="toolbar" aria-label={t('Quick actions')} data-testid="tasks-create">
      <Popover.Root open={adding} onOpenChange={setAdding}>
        <Popover.Trigger data-testid="tasks-new"><Plus size={15} /><span>{t('New task')}</span></Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="top" align="center" sideOffset={12} collisionPadding={12} className="buddy-popover-positioner">
            <Popover.Popup className="menu-entry buddy-popover" aria-label={t('New task')}>
              <QuickAddTask autoFocus />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  </div>
}
