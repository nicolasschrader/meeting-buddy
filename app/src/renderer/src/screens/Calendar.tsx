import { LineCalendar as HeadingIcon } from '../components/Icons'
import { moveEvent } from '../components/calendar/eventEdit'
import { RecordingLeaseBanner } from '../components/RecordingLeaseBanner'
import { schedule, taskDragType } from '../components/TimeBlock'
import { toasts } from '../components/TrashToast'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CalendarPicker } from '../components/calendar/CalendarPicker'
import { ChevronLeft, ChevronRight } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { Segmented } from '../components/Tasks'
import { CalendarOff, eventDragType, EventCard, TaskCard } from '../components/calendar/CalendarItems'
import { useTaskList } from '../buddyData'
import { useCalendarRange } from '../calendarData'
import { timeOf, useDay } from '../dates'
import { language, t } from '../../../shared/i18n'
import { CALENDAR_MODES, calendarRange, isAllDay, isoWeek, layoutDay, onDay, snapToEvent, startOfDay, stepAnchor, wallMinutes, type CalendarMode } from '../../../shared/calendarLayout'
import { weekStartOf } from '../../../shared/searchQuery'
import type { AgendaEvent, MeetingTask } from '../../../shared/types'

const MODE_KEY = 'buddy.calendar.mode'
const HOUR = 56
/** a task with a time takes half an hour on the grid */
const TASK_MINUTES = 30
const readMode = (): CalendarMode => { try { const v = localStorage.getItem(MODE_KEY) as CalendarMode; return CALENDAR_MODES.includes(v) ? v : 'week' } catch { return 'week' } }
const modeLabel = (m: CalendarMode) => ({ day: t('Day'), week: t('Week'), month: t('Month') })[m]

type Entry = { kind: 'event'; event: AgendaEvent; start: number; end: number } | { kind: 'task'; task: MeetingTask; start: number; end: number }

/** Day, week or month: your calendar's events and the tasks due, with a line at the time now */
export function Calendar() {
  const today = startOfDay(new Date(useDay()).getTime())
  const [mode, setModeNow] = useState(readMode)
  const setMode = (next: CalendarMode) => { setModeNow(next); try { localStorage.setItem(MODE_KEY, next) } catch { /* this visit only */ } }
  const [anchor, setAnchor] = useState(today)
  // weeks start where this computer's region starts them
  const range = useMemo(() => calendarRange(mode, anchor, weekStartOf(new Intl.DateTimeFormat().resolvedOptions().locale)), [mode, anchor])
  const cal = useCalendarRange(range.from, range.to)
  const tasks = useTaskList({ open: true })
  const entries = useMemo<Entry[]>(() => [
    ...(cal.events ?? []).filter(event => !event.taskId || !tasks.tasks?.some(task => task.id === event.taskId && task.scheduledStart != null)).map(event => ({ kind: 'event' as const, event, start: event.start, end: event.end })),
    ...(tasks.tasks ?? []).filter(task => task.scheduledStart != null && task.scheduledEnd != null
      ? task.scheduledStart < range.to && task.scheduledEnd > range.from : task.dueAt != null && task.dueAt >= range.from && task.dueAt < range.to)
      .map(task => ({ kind: 'task' as const, task, start: task.scheduledStart ?? task.dueAt!, end: task.scheduledEnd ?? (task.hasDueTime ? task.dueAt! + TASK_MINUTES * 60_000 : task.dueAt!) })),
  ], [cal.events, tasks.tasks, range.from, range.to])
  const lang = language()
  const title = mode === 'month' ? new Date(anchor).toLocaleDateString(lang, { month: 'long' })
    : mode === 'day' ? anchor === today ? t('Today') : new Date(anchor).toLocaleDateString(lang, { weekday: 'long' })
    : new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric' }).formatRange(range.from, range.to - 1)
  const showsToday = today >= range.from && today < range.to
  return <div className="buddy-screen" data-testid="calendar-page" data-mode={mode}>
    <div className="buddy-scroll cal-scroll" data-full="true" tabIndex={-1}>
      <header className="buddy-head">
        <div className="min-w-0">
          <h1 data-testid="calendar-title"><HeadingIcon className="section-icon" size={30} aria-hidden="true" />{title}</h1>
          <p className="buddy-head-sub">{mode === 'week'
            ? <>{new Date(range.days[0]).getFullYear()} · {t('Week {week}', { week: isoWeek(range.days[3]) })}</>
            : new Date(anchor).toLocaleDateString(lang, mode === 'month' ? { year: 'numeric' } : { dateStyle: 'long' })}</p>
        </div>
        <div className="buddy-head-actions">
          <CalendarPicker />
          <Segmented label={t('View')} layoutId="calendar-mode" value={mode} onChange={setMode} options={CALENDAR_MODES.map(m => ({ value: m, label: modeLabel(m) }))} />
          <button type="button" className="ghost-btn workspace-icon" data-testid="calendar-earlier" aria-label={t('Earlier')} title={t('Earlier')} onClick={() => setAnchor(a => stepAnchor(mode, a, -1))}><ChevronLeft size={15} className="rtl:-scale-x-100" /></button>
          <button type="button" className="workspace-button" data-testid="calendar-today" disabled={showsToday && (mode !== 'day' || anchor === today)} onClick={() => setAnchor(today)}>{t('Today')}</button>
          <button type="button" className="ghost-btn workspace-icon" data-testid="calendar-later" aria-label={t('Later')} title={t('Later')} onClick={() => setAnchor(a => stepAnchor(mode, a, 1))}><ChevronRight size={15} className="rtl:-scale-x-100" /></button>
        </div>
      </header>
      <RecordingLeaseBanner events={cal.events} />
      <CalendarOff status={cal.status} reload={cal.reload} />
      {cal.failed && <InlineError testId="calendar-read-error" className="mt-3" retry={cal.reload} />}
      {mode === 'month'
        ? <MonthGrid days={range.days} month={new Date(anchor).getMonth()} today={today} entries={entries} isDone={tasks.isDone} toggle={tasks.toggle} openDay={day => { setAnchor(day); setMode('day') }} />
        : <TimeGrid tasks={tasks.tasks ?? []} days={range.days} today={today} entries={entries} isDone={tasks.isDone} toggle={tasks.toggle} ready={cal.fresh} />}
    </div>
  </div>
}

type GridProps = { days: number[]; today: number; entries: Entry[]; isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void }

function dayHead(day: number, today: number) {
  const lang = language()
  return <><b>{day === today ? t('Today') : new Date(day).toLocaleDateString(lang, { weekday: 'short' })}</b><span>{new Date(day).getDate()}</span></>
}

/** ready: the range's events are in (until then the hours open where they would, without an event to snap to) */
function TimeGrid({ tasks, days, today, entries, isDone, toggle, ready }: GridProps & { ready: boolean; tasks: MeetingTask[] }) {
  const [target, setTarget] = useState<{ day: number; minute: number }>()
  const slot = (e: React.DragEvent<HTMLDivElement>) => Math.min(95, Math.max(0, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) * 4 / HOUR))) * 15
  const at = (day: number, minute: number) => new Date(day).setHours(0, minute, 0, 0)
  const scroller = useRef<HTMLDivElement>(null)
  const allDay = (e: Entry) => e.kind === 'event' ? isAllDay(e) : e.task.scheduledStart == null && !e.task.hasDueTime
  const placed = days.map(day => layoutDay(onDay(entries.filter(e => !allDay(e)), day), day))
  // opens at the morning, or an hour before now on today; at the top of an event on then, once the events are in
  const opened = useRef<string>(undefined)
  useLayoutEffect(() => {
    const key = `${days[0]}:${days.length}`
    if (!scroller.current || opened.current === key) return
    const minute = days.includes(today) ? Math.max(0, new Date().getHours() - 1) * 60 : 8 * 60
    scroller.current.scrollTop = (ready ? snapToEvent(placed.flat(), minute) : minute) * HOUR / 60 - 8
    if (ready) opened.current = key
  }, [days[0], days.length, ready])
  return <div className="cal-week" data-testid="calendar-grid" style={{ '--cols': days.length, '--hour': `${HOUR}px` } as CSSProperties}>
    {days.length > 1 && <div className="cal-week-head">
      <span />
      {days.map(day => <div key={day} className="cal-col-head" data-today={day === today || undefined}>{dayHead(day, today)}</div>)}
    </div>}
    <div className="cal-allday">
      <span className="cal-gutter-label">{t('All-day')}</span>
      {days.map(day => <div key={day} className="cal-allday-cell">
        {onDay(entries.filter(allDay), day).map(e => e.kind === 'event' ? <EventCard key={`e:${e.event.id}`} event={e.event} variant="chip" />
          : <TaskCard key={`t:${e.task.id}`} task={e.task} done={isDone(e.task)} toggle={toggle} compact />)}
      </div>)}
    </div>
    <div className="cal-hours-scroll" ref={scroller}><div className="cal-hours">
      <div className="cal-gutter" aria-hidden="true">{Array.from({ length: 23 }, (_, h) => <span key={h} style={{ top: (h + 1) * HOUR }}>{timeOf(new Date(2000, 0, 1, h + 1).getTime())}</span>)}</div>
      {days.map(day => <div key={day} className="cal-day" data-testid="calendar-day"
        onDragOver={e => {
          if (!e.dataTransfer.types.some(type => type === taskDragType || type === eventDragType)) return
          e.preventDefault()
          setTarget({ day, minute: slot(e) })
        }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget(undefined) }}
        onDrop={e => {
          e.preventDefault()
          setTarget(undefined)
          const id = e.dataTransfer.getData(eventDragType)
          if (id) {
            const item = entries.find(entry => entry.kind === 'event' && entry.event.id === id)
            if (item?.kind !== 'event') return
            const start = at(day, slot(e))
            const fail = (message?: string) => toasts.add({ title: message || t("Yogurt couldn't make that change. Try again.") })
            void moveEvent(item.event, start)
              ?.then(result => { if (!result.ok) fail(result.error) }, () => fail())
            return
          }
          const task = tasks.find(item => item.id === e.dataTransfer.getData(taskDragType))
          if (task && !isDone(task)) void schedule(task, at(day, slot(e))).catch(() => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))
        }} data-today={day === today || undefined}>
        {target?.day === day && <div className="block-target" style={{ top: target.minute * HOUR / 60 }}>{timeOf(at(day, target.minute))}</div>}
        {placed[days.indexOf(day)].map(p => {
          const height = p.height * HOUR / 60 - 2
          const style = { top: p.top * HOUR / 60, height, '--lane': p.lane, '--lanes': p.lanes, '--span': p.span } as CSSProperties
          const e = p.item
          return e.kind === 'event' ? <EventCard key={`e:${e.event.id}`} event={e.event} variant={height < 38 ? 'chip' : 'grid'} style={style} />
            : <TaskCard key={`t:${e.task.id}`} task={e.task} done={isDone(e.task)} toggle={toggle} style={style} />
        })}
      </div>)}
      {days.includes(today) && <NowLine />}
    </div></div>
  </div>
}

/** the time now across the days, with the time in a pill; it moves each minute on a timer of its own */
function NowLine() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => { setNow(Date.now()); timer = setTimeout(tick, 60_000 - (Date.now() % 60_000)) }
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000))
    return () => clearTimeout(timer)
  }, [])
  const minutes = wallMinutes(now, startOfDay(now))
  return <div className="cal-now" data-testid="calendar-now" style={{ top: minutes * HOUR / 60 }} aria-hidden="true">
    <span>{timeOf(now)}</span>
  </div>
}

const MONTH_ITEMS = 3

function MonthGrid({ days, month, today, entries, isDone, toggle, openDay }: GridProps & { month: number; openDay: (day: number) => void }) {
  const lang = language()
  return <div className="cal-month" data-testid="calendar-month">
    {days.slice(0, 7).map(day => <span key={day} className="cal-month-weekday">{new Date(day).toLocaleDateString(lang, { weekday: 'short' })}</span>)}
    {days.map(day => {
      const items = onDay(entries, day).sort((a, b) => Number(b.kind === 'event' && isAllDay(b)) - Number(a.kind === 'event' && isAllDay(a)) || a.start - b.start)
      return <div key={day} className="cal-month-day" data-testid="calendar-day" data-today={day === today || undefined} data-outside={new Date(day).getMonth() !== month || undefined}>
        <button type="button" className="cal-month-date" aria-label={new Date(day).toLocaleDateString(lang, { weekday: 'long', month: 'long', day: 'numeric' })} onClick={() => openDay(day)}>{new Date(day).getDate()}</button>
        {items.slice(0, MONTH_ITEMS).map(e => e.kind === 'event' ? <EventCard key={`e:${e.event.id}`} event={e.event} variant="chip" />
          : <TaskCard key={`t:${e.task.id}`} task={e.task} done={isDone(e.task)} toggle={toggle} compact />)}
        {items.length > MONTH_ITEMS && <button type="button" className="cal-month-more" data-testid="calendar-more" onClick={() => openDay(day)}><bdi dir="ltr">+{items.length - MONTH_ITEMS}</bdi></button>}
      </div>
    })}
  </div>
}
