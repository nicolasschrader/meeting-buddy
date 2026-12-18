import { UnscheduledTasks } from './TimeBlock'
import { EventCard } from './calendar/CalendarItems'
import { useCalendarRange } from '../calendarData'
import { useDay, dayLabel } from '../dates'
import { useTeam } from '../team'
import { useEffect, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { ListChecks, Clock, LineInbox, LineSparkle, LineToday, LineUpcoming, Check, ChevronDown, LineFilter, LineOpenExternal } from './Icons'
import { InlineError } from './InlineError'
import { QuickAddTask, TaskRow } from './Tasks'
import { AiPanel } from './AiPanel'
import { useTaskList } from '../buddyData'
import { t } from '../../../shared/i18n'
import type { MeetingTask } from '../../../shared/types'

const VIEW_KEY = 'workspace.railView'
type View = 'inbox' | 'today' | 'upcoming' | 'overdue' | 'unscheduled' | 'ai'
const VIEWS: View[] = ['inbox', 'today', 'upcoming', 'overdue', 'unscheduled', 'ai']
const viewIcons = { inbox: LineInbox, today: LineToday, upcoming: LineUpcoming, unscheduled: ListChecks, overdue: Clock, ai: LineSparkle }
const viewLabel = (v: View) => ({ inbox: t('Inbox'), today: t('Today'), upcoming: t('Upcoming'), unscheduled: t('Unscheduled'), overdue: t('Overdue'), ai: t('Ask Buddy') })[v]
const emptyText = (v: Exclude<View, 'inbox' | 'ai'>) => ({ unscheduled: t('No unscheduled tasks'), today: t('Nothing is due today.'), upcoming: t('Nothing is due after today.'), overdue: t('Nothing is overdue.') })[v]
/** a task's place by its date, against the local day */
function inView(task: MeetingTask, v: View, now = new Date()): boolean {
  if (v === 'inbox' || v === 'ai') return true
  if (v === 'unscheduled') return task.scheduledStart == null
  if (task.dueAt == null) return false
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
  return v === 'today' ? task.dueAt >= start && task.dueAt < end : v === 'upcoming' ? task.dueAt >= end : task.dueAt < start
}

export function useRailView(route: string) {
  const [view, setView] = useState<View>(() => { try { const v = window.localStorage.getItem(VIEW_KEY) as View; return VIEWS.includes(v) ? v : 'inbox' } catch { return 'inbox' } })
  const pick = (v: View) => { setView(v); try { window.localStorage.setItem(VIEW_KEY, v) } catch { /* Still works for this visit. */ } }
  const reset = view === 'unscheduled' && route !== '/calendar'
  useEffect(() => { if (reset) pick('inbox') }, [reset])
  return { view: reset ? 'inbox' as const : view, pick }
}

/** The right-hand card's lists: what is still to do (the Inbox), or what is due today, later, or overdue; or Ask Buddy. */
export function InboxRail({ go, route, view, pick }: ReturnType<typeof useRailView> & { go: (route: string) => void; route: string }) {
  const inbox = useTaskList({ open: true, sync: route })
  const tasks = inbox.tasks?.filter(task => inView(task, view) && (view !== 'unscheduled' || !inbox.isDone(task)))
  const team = useTeam()
  if (team?.connected && view === 'inbox') {
    tasks?.sort((a, b) => Number(b.assignmentStatus === 'proposed') - Number(a.assignmentStatus === 'proposed'))
  }
  const count = view === 'ai' || view === 'upcoming' || view === 'today' ? undefined : view === 'inbox' ? inbox.openCount : tasks?.filter(task => !inbox.isDone(task)).length
  return <section className="rail-section rail-inbox" data-testid="inbox-rail" data-view={view} aria-labelledby="rail-inbox-title">
    <Menu.Root modal={false}>
      <header className="rail-head">
        <h2 id="rail-inbox-title">
          <Menu.Trigger data-testid="rail-view-menu" className="rail-view-trigger" aria-label={t('Switch list: {list}', { list: viewLabel(view) })}>
            <span>{viewLabel(view)}</span><ChevronDown size={15} aria-hidden="true" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="ask-menu-positioner">
              <Menu.Popup className="menu-entry ask-actions-menu buddy-menu rail-view-menu" aria-label={t('Lists')}>
                {([
                  [t('Views'), ['inbox', 'upcoming', 'overdue', 'unscheduled']],
                  [t('Time'), ['today']],
                  [t('Assistant'), ['ai']],
                ] as const).map(([label, views]) => <Menu.Group key={label}>
                  <Menu.GroupLabel className="rail-group-label">{label}</Menu.GroupLabel>
                  {views.filter(v => v !== 'unscheduled' || route === '/calendar').map(v => {
                    const Icon = viewIcons[v]
                    return <Menu.Item key={v} data-testid={`rail-view-${v}`} onClick={() => pick(v)}>
                      <Icon size={16} aria-hidden="true" />{viewLabel(v)}
                      {v === view && <Check size={14} aria-hidden="true" className="ms-auto" />}
                    </Menu.Item>
                  })}
                </Menu.Group>)}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </h2>
        {count !== undefined && <span className="rail-count" data-testid="rail-inbox-count">{count}</span>}
        {view !== 'ai' && <>
          <button type="button" className="ghost-btn workspace-icon" data-testid="rail-all-tasks" aria-label={t('All tasks')} title={t('All tasks')} onClick={() => go('/timeline')}><LineOpenExternal size={15} aria-hidden="true" /></button>
          <Menu.Trigger className="ghost-btn workspace-icon" aria-label={t('Lists')} title={t('Lists')}><LineFilter size={15} aria-hidden="true" /></Menu.Trigger>
        </>}
      </header>
    </Menu.Root>
    {view === 'ai' ? <AiPanel go={go} /> : <>
    {/* a task added here has no date, so only the Inbox would show it */}
    {view === 'inbox' && <QuickAddTask compact placeholder={t('New task')} />}
    <div className="rail-scroll" tabIndex={-1}>
      {(view === 'today' || view === 'upcoming') && window.yogurt.capabilities.calendar && <RailEvents upcoming={view === 'upcoming'} />}
      {inbox.failed && !inbox.tasks ? <InlineError testId="rail-read-error" retry={inbox.reload} />
        : !tasks ? <div aria-hidden="true"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>
        : !tasks.length ? view === 'inbox' ? <p className="rail-empty" data-testid="rail-no-tasks"><strong>{t('Inbox zero')}</strong>{t('Next steps from your summaries land here.')}</p>
          : <p className="rail-empty" data-testid="rail-no-tasks">{emptyText(view as Exclude<View, 'inbox' | 'ai'>)}</p>
        : view === 'unscheduled' ? <UnscheduledTasks tasks={tasks} />
        : <ul className="rail-tasks" data-testid="rail-tasks">{tasks.map(task => <TaskRow canSchedule key={task.id} task={task} done={inbox.isDone(task)} go={go} onToggle={inbox.toggle} />)}</ul>}
    </div>
    </>}
  </section>
}

function RailEvents({ upcoming }: { upcoming: boolean }) {
  const start = new Date(useDay())
  const end = new Date(start)
  end.setDate(start.getDate() + (upcoming ? 7 : 1))
  const cal = useCalendarRange(+start, +end)
  if (cal.failed) return <InlineError testId="rail-calendar-error" retry={cal.reload} />
  if (!cal.fresh) return <div className="buddy-skeleton" />
  const events = cal.events?.filter(e => !upcoming || e.end > Date.now()) ?? []
  return events.length ? <div className="rail-events">
    {events.map((event, i) => <div key={event.id + event.start}>
      {(!i || dayLabel(events[i-1].start) !== dayLabel(event.start)) && <h3 className="linked-from-head">{dayLabel(event.start)}</h3>}
      <EventCard event={event} />
    </div>)}
    <h3 className="linked-from-head">{t('Tasks')}</h3>
  </div> : null
}
