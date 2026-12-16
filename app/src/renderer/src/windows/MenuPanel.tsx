import { TaskTimer } from '../components/TaskTimer'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUpRight, Clock, LineCalendar, LineChevronLeft, LineChevronRight, LineClose, LineEvents, LineNotes, LineSearch, LineTasks, LineToday } from '../components/Icons'
import { QuickAddTask } from '../components/Tasks'
import { TaskCard } from '../components/calendar/CalendarItems'
import { useCalendarRange } from '../calendarData'
import { noteDateLabel, timeOf } from '../dates'
import { PeekContext } from '../peek'
import { cardTitle } from '../screens/Notes'
import { calendarRange, onDay, startOfDay, stepAnchor } from '../../../shared/calendarLayout'
import { eventTimeRange } from '../../../shared/dates'
import { language, t } from '../../../shared/i18n'
import { routeOf, type PeekTarget } from '../../../shared/links'
import { weekStartOf } from '../../../shared/searchQuery'
import { transcriptSpeaker } from '../../../shared/transcript'
import { formatElapsed } from '../../../shared/wave'
import type { AgendaEvent, MeetingCard, MeetingTask, PanelNow, SearchResult, TodayBrief } from '../../../shared/types'
import { groupTasks, isPanelTab, matches, openingTab, progressOf, tabRoute, taskRoute, type PanelTab } from './menuPanelState'
import './menuPanel.css'

const DAY = 86_400_000
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const open = (route: string) => void window.yogurt.panel.openInMain(route)
/** the panel has no side panel: what would peek opens in the main window */
const peekInMain = (target: PeekTarget) => open(target.kind === 'task' ? '/timeline' : target.kind === 'event' ? '/calendar' : routeOf(target))

const TABS: Array<{ tab: PanelTab; label: () => string; Icon: typeof LineToday }> = [
  { tab: 'now', label: () => t('Now'), Icon: Clock },
  { tab: 'today', label: () => t('Today'), Icon: LineToday },
  { tab: 'calendar', label: () => t('Calendar'), Icon: LineCalendar },
  { tab: 'tasks', label: () => t('Tasks'), Icon: LineTasks },
  { tab: 'notes', label: () => t('Notes'), Icon: LineNotes },
]

/** something the panel reads: again when it opens, when tasks change, and on demand */
function usePanelData<T>(read: () => Promise<T>, deps: unknown[] = []) {
  const [value, setValue] = useState<T>()
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void read().then((v) => { if (mine === seq.current) setValue(v) }, () => {})
  }, deps)
  useEffect(() => {
    load()
    const offs = [window.yogurt.panel.onOpened(load), window.yogurt.tasks.onChange(load), window.yogurt.meetings.onChange(load)]
    return () => { seq.current++; offs.forEach((off) => off()) }
  }, [load])
  return [value, load] as const
}

/** The recording on now: polled once a second while the tab shows (cheap: the clock and the last few lines) */
function useNow(active: boolean) {
  const [now, setNow] = useState<PanelNow | null>()
  useEffect(() => {
    let alive = true
    const read = () => void window.yogurt.panel.now().then((v) => { if (alive) setNow(v) }, () => {})
    read()
    const timer = active ? setInterval(read, 1000) : undefined
    const offs = [window.yogurt.panel.onNowChanged(read), window.yogurt.panel.onOpened(read)]
    return () => { alive = false; clearInterval(timer); offs.forEach((off) => off()) }
  }, [active])
  return now
}

function Card({ title, subtitle, route, actions, children, testId }: { actions?: ReactNode; title: string; subtitle?: string; route: string | null; children: ReactNode; testId: string }) {
  return <section className="menu-panel-card" data-testid={testId}>
    <header className="menu-panel-head">
      <div className="menu-panel-head-copy" data-testid="panel-head">
        <h1 data-testid="panel-title">{title}</h1>
        {subtitle && <p data-testid="panel-subtitle">{subtitle}</p>}
      </div>
      {actions}
      {route !== null && <button type="button" className="menu-panel-round" data-testid="panel-open-in-main" aria-label={t('Open in main window')} title={t('Open in main window')}
        onClick={() => open(route)}><ArrowUpRight size={15} aria-hidden="true" /></button>}
    </header>
    <div className="menu-panel-body" data-testid="panel-body">{children}</div>
  </section>
}

/** Tasks with their checkbox: the choice shows at once and holds until the list read again agrees (or the tick failed) */
function TaskList({ tasks }: { tasks: MeetingTask[] }) {
  const [pending, setPending] = useState<Record<string, boolean>>({})
  // a choice the list now shows (or a task gone from it) needs holding no longer
  useEffect(() => setPending((p) => {
    const next = Object.fromEntries(Object.entries(p).filter(([id, done]) => tasks.some((x) => x.id === id && x.done !== done)))
    return Object.keys(next).length === Object.keys(p).length ? p : next
  }), [tasks])
  const toggle = (task: MeetingTask, done: boolean) => {
    setPending((p) => ({ ...p, [task.id]: done }))
    void window.yogurt.panel.toggleTask(task.id, done).then((ok) => { if (!ok) throw new Error('no such task') })
      .catch(() => setPending(({ [task.id]: _gone, ...rest }) => rest))
  }
  return <ul className="menu-panel-list" data-testid="panel-task-list">
    {tasks.map((task) => <li key={task.id} data-testid="panel-task"><TaskCard task={task} done={pending[task.id] ?? task.done} toggle={toggle} /><TaskTimer task={task} /></li>)}
  </ul>
}

function EventRow({ event }: { event: AgendaEvent | TodayBrief['events'][number] }) {
  const noteId = 'noteId' in event ? event.noteId : event.note?.id
  return <li><button type="button" className="menu-panel-row" data-testid="panel-event" onClick={() => open(noteId ? `/note/${noteId}` : '/calendar')}>
    <i className="menu-panel-dot" aria-hidden="true" /><span className="menu-panel-row-title">{event.title || t('Meeting')}</span>
    <span className="menu-panel-row-meta">{eventTimeRange(event.start, event.end)}</span>
  </button></li>
}

function NowTab({ now }: { now: PanelNow | null | undefined }) {
  const [text, setText] = useState('')
  const [added, setAdded] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [at, setAt] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setAt(Date.now()), 1000); return () => clearInterval(timer) }, [])
  if (now === undefined) return <Card testId="panel-now" title={t('Now')} route={null}><span className="loading-bar" data-testid="panel-loading" style={{ width: 160 }} /></Card>
  if (!now) return <Card testId="panel-now" title={t('Now')} route={tabRoute('now', null)}>
    <p className="menu-panel-empty" data-testid="panel-now-empty">{t('Nothing is recording')}</p>
    <button type="button" className="workspace-button primary" data-testid="panel-start" onClick={() => void window.yogurt.meetings.start(null)}>{t('New recording')}</button>
  </Card>
  const progress = progressOf(now, at)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const body = text.trim()
    if (!body) return
    setFailed(false)
    const task = await window.yogurt.panel.quickTask(body).catch(() => null)
    if (!task) { setFailed(true); return }
    setText(''); setAdded(task.body?.replace(/^⏱\s*/, '') ?? '')
  }
  return <Card testId="panel-now" title={now.title || t('Untitled meeting')} subtitle={now.paused ? t('Paused') : t('Recording')} route={tabRoute('now', now)}>
    <div className="menu-panel-progress" data-testid="panel-progress">
      <span data-testid="panel-elapsed">{formatElapsed(now.elapsedMs)}</span>
      {progress && <>
        <span className="menu-panel-bar" data-testid="panel-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)}><i style={{ width: `${progress.fraction * 100}%` }} /></span>
        <span className="menu-panel-row-meta" data-testid="panel-time-left">{timeOf(now.eventStart!)} – {timeOf(now.eventEnd!)} · {t('{count} min left', { count: Math.ceil(progress.leftMs / 60_000) })}</span>
      </>}
    </div>
    <ul className="menu-panel-lines" data-testid="panel-lines" aria-live="polite">
      {now.lines.map((line, i) => <li key={`${line.startMs}-${i}`} data-testid="panel-line"><b>{transcriptSpeaker(line)}</b> {line.text}</li>)}
    </ul>
    <form className="buddy-add" data-compact data-filled={!!text.trim()} onSubmit={(e) => void submit(e)} data-testid="panel-quick-task-form">
      <input data-testid="panel-quick-task" value={text} maxLength={2000} aria-label={t('Add a task to this recording')} placeholder={t('Add a task to this recording')}
        aria-invalid={failed || undefined} onChange={(e) => { setText(e.target.value); setFailed(false) }} />
      <button type="submit" className="workspace-button" disabled={!text.trim()}>{t('Add')}</button>
    </form>
    {added !== undefined && <p className="menu-panel-note" data-testid="panel-quick-task-added" role="status">{t('Added at {time}', { time: added })}</p>}
    {failed && <p role="alert" className="buddy-error">{t("Yogurt couldn't add the task. Try again.")}</p>}
  </Card>
}

function TodayTab() {
  const key = ymd(new Date())
  const [brief] = usePanelData(() => window.yogurt.tasks.todayBrief(key), [key])
  const overdue = brief?.overdueByDay.flatMap((d) => d.tasks) ?? []
  const tasks = [...overdue, ...brief?.dueTasks ?? []]
  const events = brief?.events ?? []
  return <Card testId="panel-today" title={t('Today')} subtitle={new Date().toLocaleDateString(language(), { weekday: 'long', month: 'long', day: 'numeric' })} route={tabRoute('today')}>
    {!brief ? <span className="loading-bar" data-testid="panel-loading" style={{ width: 160 }} /> : <>
      <div className="menu-panel-brief">
        <span className="buddy-chip buddy-tint" data-hue="blue"><LineEvents size={13} aria-hidden="true" />{t('{count} meetings', { count: events.length })}</span>
        <span className="buddy-chip quiet"><LineTasks size={13} aria-hidden="true" />{t('{count} open tasks', { count: tasks.length })}</span>
      </div>
      {events.length > 0 && <ul className="menu-panel-list" data-testid="panel-today-events">{events.map((e) => <EventRow key={e.id} event={e} />)}</ul>}
      <TaskList tasks={tasks} />
      {!events.length && !tasks.length && <p className="menu-panel-empty" data-testid="panel-empty">{t('Nothing due today')}</p>}
    </>}
  </Card>
}

function CalendarTab() {
  const [anchor, setAnchor] = useState(() => startOfDay(Date.now()))
  const [day, setDay] = useState(() => startOfDay(Date.now()))
  const range = useMemo(() => calendarRange('month', anchor, weekStartOf(new Intl.DateTimeFormat().resolvedOptions().locale)), [anchor])
  const { events } = useCalendarRange(range.from, range.to)
  const [tasks] = usePanelData(() => window.yogurt.tasks.list({ done: false, from: range.from, to: range.to }), [range.from, range.to])
  const month = new Date(anchor).getMonth()
  const dayEvents = onDay(events ?? [], day)
  const dayTasks = (tasks ?? []).filter((x) => x.dueAt != null && x.dueAt >= day && x.dueAt < startOfDay(day, 1))
  return <Card testId="panel-calendar" title={new Date(anchor).toLocaleDateString(language(), { month: 'long', year: 'numeric' })} route={tabRoute('calendar')} actions={
    <div className="menu-panel-month-nav" data-testid="panel-month-nav">
      <button type="button" className="menu-panel-round" data-testid="panel-month-prev" aria-label={t('Previous month')} onClick={() => setAnchor(stepAnchor('month', anchor, -1))}><LineChevronLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" /></button>
      <button type="button" className="menu-panel-round" data-testid="panel-month-next" aria-label={t('Next month')} onClick={() => setAnchor(stepAnchor('month', anchor, 1))}><LineChevronRight size={14} aria-hidden="true" className="rtl:-scale-x-100" /></button>
    </div>
  }>
    <div className="menu-panel-weekdays" aria-hidden="true">
      {range.days.slice(0, 7).map(d => <span key={d}>{new Date(d).toLocaleDateString(language(), { weekday: 'narrow' })}</span>)}
    </div>
    <div className="menu-panel-month" role="grid" data-testid="panel-month">
      {range.days.map((d) => {
        const busy = onDay(events ?? [], d).length > 0 || (tasks ?? []).some((x) => x.dueAt != null && x.dueAt >= d && x.dueAt < startOfDay(d, 1))
        return <button key={d} type="button" role="gridcell" data-testid="panel-day" aria-selected={d === day} data-today={d === startOfDay(Date.now()) || undefined}
          data-outside={new Date(d).getMonth() !== month || undefined} data-busy={busy || undefined} onClick={() => setDay(d)}
          aria-label={new Date(d).toLocaleDateString(language(), { weekday: 'long', month: 'long', day: 'numeric' })}>{new Date(d).getDate()}</button>
      })}
    </div>
    <ul className="menu-panel-list" data-testid="panel-day-events">{dayEvents.map((e) => <EventRow key={e.id} event={e} />)}</ul>
    <TaskList tasks={dayTasks} />
    {!dayEvents.length && !dayTasks.length && <p className="menu-panel-empty" data-testid="panel-empty">{t('No events')}</p>}
  </Card>
}

const GROUP_LABEL = { overdue: () => t('Overdue'), today: () => t('Today'), upcoming: () => t('Upcoming'), someday: () => t('No date') }
function TasksTab() {
  const [tasks] = usePanelData(() => window.yogurt.tasks.list({ done: false }))
  const open = tasks ?? []
  const groups = groupTasks(open, Date.now())
  return <Card testId="panel-tasks" title={t('Tasks')} subtitle={t('{count} open tasks', { count: open.length })} route={tabRoute('tasks')}>
    <QuickAddTask compact placeholder={t('Add a task…')} />
    {!tasks ? <span className="loading-bar" data-testid="panel-loading" style={{ width: 160 }} /> : groups.map((g) => <div key={g.key} className="menu-panel-group" data-testid={`panel-group-${g.key}`}>
      <h2 data-testid="panel-group-title">{GROUP_LABEL[g.key]()}</h2>
      <TaskList tasks={g.tasks} />
    </div>)}
    {tasks && !open.length && <p className="menu-panel-empty" data-testid="panel-empty">{t('No open tasks')}</p>}
  </Card>
}

function NotesTab() {
  const [cards] = usePanelData<MeetingCard[]>(() => window.yogurt.notes.list({ limit: 30 }))
  const list = cards ?? []
  return <Card testId="panel-notes" title={t('Notes')} subtitle={t('Recently edited')} route={tabRoute('notes')}>
    {!cards ? <span className="loading-bar" data-testid="panel-loading" style={{ width: 160 }} /> : list.length ? <ul className="menu-panel-list" data-testid="panel-notes-list">
      {list.map((c) => <li key={c.id}><button type="button" className="menu-panel-row" data-testid="panel-note" onClick={() => open(`/note/${c.id}`)}>
        <LineNotes size={16} aria-hidden="true" /><span className="menu-panel-row-title">{cardTitle(c)}</span>
        <span className="menu-panel-row-meta">{noteDateLabel(c.startedAt)}</span>
      </button></li>)}
    </ul> : <p className="menu-panel-empty" data-testid="panel-empty">{t('No notes yet')}</p>}
  </Card>
}

/** the search field across tabs: meetings and notes from the library's search, open tasks and the next two weeks' events by their words */
function SearchResults({ query }: { query: string }) {
  const [found, setFound] = useState<{ q: string; notes: SearchResult[]; tasks: MeetingTask[]; events: AgendaEvent[] }>()
  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      const from = startOfDay(Date.now())
      void Promise.all([window.yogurt.search.query(query).catch(() => []), window.yogurt.tasks.list({ done: false }).catch(() => []),
        window.yogurt.calendar.range(from, from + 14 * DAY).then((r) => r.events, () => [])])
        .then(([notes, tasks, events]) => { if (alive) setFound({ q: query, notes: notes.slice(0, 8), tasks: tasks.filter((x) => matches(x.text, query)).slice(0, 8), events: events.filter((e) => matches(e.title, query)).slice(0, 8) }) })
    }, 150)
    return () => { alive = false; clearTimeout(timer) }
  }, [query])
  const empty = found && !found.notes.length && !found.tasks.length && !found.events.length
  return <Card testId="panel-search-results" title={t('Search')} route="/search">
    {!found ? <span className="loading-bar" data-testid="panel-loading" style={{ width: 160 }} /> : empty ? <p className="menu-panel-empty" data-testid="panel-empty">{t('Nothing found')}</p> : <>
      {found.tasks.length > 0 && <div className="menu-panel-group" data-testid="panel-found-tasks"><h2 data-testid="panel-group-title">{t('Tasks')}</h2><TaskList tasks={found.tasks} /></div>}
      {found.events.length > 0 && <div className="menu-panel-group" data-testid="panel-found-events"><h2 data-testid="panel-group-title">{t('Calendar')}</h2><ul className="menu-panel-list">{found.events.map((e) => <EventRow key={e.id} event={e} />)}</ul></div>}
      {found.notes.length > 0 && <div className="menu-panel-group" data-testid="panel-found-notes"><h2 data-testid="panel-group-title">{t('Notes')}</h2><ul className="menu-panel-list">
        {found.notes.map((r) => <li key={r.meetingId}><button type="button" className="menu-panel-row" data-testid="panel-search-note" onClick={() => open(`/note/${r.meetingId}`)}>
          <LineNotes size={16} aria-hidden="true" /><span className="menu-panel-row-title">{r.title || t('Untitled meeting')}</span>
          <span className="menu-panel-row-meta">{noteDateLabel(r.startedAt)}</span>
        </button></li>)}
      </ul></div>}
    </>}
  </Card>
}

/**
 * The menu bar panel (main/menuPanel.ts): tabs Now, Today, Calendar, Tasks and Notes above a search field. ↗ opens the
 * page in the main window. Esc closes it. Agent features stay in Settings and never show here.
 */
export function MenuPanel() {
  const [tab, setTab] = useState<PanelTab>()
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  // made on its first opening; the clock reads only while it is open on Now
  const [shown, setShown] = useState(true)
  useEffect(() => {
    const offs = [window.yogurt.panel.onOpened(() => setShown(true)), window.yogurt.panel.onClosed(() => setShown(false))]
    return () => offs.forEach((off) => off())
  }, [])
  const now = useNow(shown && tab === 'now')
  // the tab asked for, else Now while recording and Today otherwise; each opening starts from there
  useEffect(() => {
    const pick = () => void Promise.all([window.yogurt.panel.takeTab(), window.yogurt.panel.now()]).then(([asked, n]) => { setTab(openingTab(!!n, asked)); setQuery('') }, () => setTab('today'))
    pick()
    const offs = [window.yogurt.panel.onOpened(pick), window.yogurt.panel.onTab((v) => { if (isPanelTab(v)) setTab(v) })]
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (search.current?.value) setQuery(''); else window.yogurt.panel.close() } }
    window.addEventListener('keydown', key)
    return () => { offs.forEach((off) => off()); window.removeEventListener('keydown', key) }
  }, [])
  const q = query.trim()
  return <PeekContext.Provider value={peekInMain}>
    <div className="menu-panel" data-testid="menu-panel" data-tab={tab}>
      <div className="menu-panel-top" data-testid="panel-top">
        <nav className="menu-panel-tabs" data-testid="panel-tabs" role="tablist" aria-label={t('Menu bar panel')}>
          {TABS.map(({ tab: id, label, Icon }) => <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`panel-tab-${id}`}
            data-live={id === 'now' && !!now || undefined} className="menu-panel-tab" onClick={() => { setTab(id); setQuery('') }}>
            <Icon size={16} aria-hidden="true" /><span>{label()}</span>
          </button>)}
        </nav>
        <button type="button" className="menu-panel-round menu-panel-close" data-testid="panel-close" aria-label={t('Close panel')} onClick={() => window.yogurt.panel.close()}><LineClose size={14} aria-hidden="true" /></button>
      </div>
      <TaskTimer />
      <label className="menu-panel-search" data-testid="panel-search-field">
        <LineSearch size={15} aria-hidden="true" />
        <input ref={search} data-testid="panel-search" type="search" value={query} placeholder={t('Search tasks, events and notes…')} aria-label={t('Search')}
          onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="menu-panel-content" data-testid="panel-content">
        {q ? <SearchResults query={q} />
          : tab === 'now' ? <NowTab now={now} />
          : tab === 'today' ? <TodayTab />
          : tab === 'calendar' ? <CalendarTab />
          : tab === 'tasks' ? <TasksTab />
          : tab === 'notes' ? <NotesTab /> : null}
      </div>
    </div>
  </PeekContext.Provider>
}
