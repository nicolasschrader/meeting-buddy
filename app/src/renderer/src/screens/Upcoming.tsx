import { LiveEvent, LiveIndex } from '../liveChat/context'
import { LineUpcoming as HeadingIcon } from '../components/Icons'
import { Popover } from '@base-ui/react/popover'
import { QuickAddTask } from '../components/Tasks'
import { CalendarDays, LineNotes, LineTasks } from '../components/Icons'
import { toasts } from '../components/TrashToast'
import { RecordingLeaseBanner } from '../components/RecordingLeaseBanner'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { CalendarPicker } from '../components/calendar/CalendarPicker'
import { ChevronLeft, ChevronRight } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { CalendarOff, EventCard, TaskCard, dayItems } from '../components/calendar/CalendarItems'
import { useTaskList } from '../buddyData'
import { useCalendarRange } from '../calendarData'
import { useDay } from '../dates'
import { language, t } from '../../../shared/i18n'
import { onDay, startOfDay } from '../../../shared/calendarLayout'

const DAYS = 7

/** The next days side by side: each day's meetings, tinted in their calendar's colour, and the tasks due that day */
export function Upcoming() {
  const today = startOfDay(new Date(useDay()).getTime())
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const [offset, setOffset] = useState(0)
  const first = startOfDay(today, offset), days = Array.from({ length: DAYS }, (_, i) => startOfDay(first, i)), end = startOfDay(first, DAYS)
  const cal = useCalendarRange(first, end)
  const tasks = useTaskList({ open: true })
  const due = useMemo(() => (tasks.tasks ?? []).filter(task => task.dueAt != null && task.dueAt >= first && task.dueAt < end), [tasks.tasks, first, end])
  const defaultDay = new Date(offset === 0 ? today : first)
  const dueDate = [defaultDay.getFullYear(), String(defaultDay.getMonth() + 1).padStart(2, '0'), String(defaultDay.getDate()).padStart(2, '0')].join('-')
  const range = new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric' }).formatRange(first, end - 1)
  return <div className="buddy-screen" data-testid="upcoming-page" data-dock="true">
    <div className="buddy-scroll upcoming-scroll" data-full="true" tabIndex={-1}>
      <header className="buddy-head">
        <div className="min-w-0">
          <h1><HeadingIcon className="section-icon" size={30} aria-hidden="true" />{t('Upcoming')}</h1>
          <p className="buddy-head-sub" data-testid="upcoming-range">{range}</p>
        </div>
        <div className="buddy-head-actions">
          <CalendarPicker />
          <button type="button" className="ghost-btn workspace-icon" data-testid="upcoming-earlier" aria-label={t('Earlier')} title={t('Earlier')} onClick={() => setOffset(o => o - DAYS)}><ChevronLeft size={15} className="rtl:-scale-x-100" /></button>
          <button type="button" className="workspace-button" data-testid="upcoming-today" disabled={offset === 0} onClick={() => setOffset(0)}>{t('Today')}</button>
          <button type="button" className="ghost-btn workspace-icon" data-testid="upcoming-later" aria-label={t('Later')} title={t('Later')} onClick={() => setOffset(o => o + DAYS)}><ChevronRight size={15} className="rtl:-scale-x-100" /></button>
        </div>
      </header>
      <LiveIndex />
      <RecordingLeaseBanner events={cal.events} />
      <CalendarOff status={cal.status} reload={cal.reload} />
      {cal.failed && <InlineError testId="upcoming-read-error" className="mt-3" retry={cal.reload} />}
      <div className="upcoming-cols" data-testid="upcoming-days" data-loading={!cal.fresh || !tasks.tasks || undefined}>
        {days.map(day => {
          const isToday = day === today
          const progress = Math.max(0, Math.min(1, (now - day) / (startOfDay(day, 1) - day)))
          const items = dayItems(onDay(cal.events ?? [], day), onDay(due.map(task => ({ ...task, start: task.dueAt!, end: task.dueAt! })), day))
          return <section key={day} className="upcoming-col" data-testid="upcoming-day" data-today={isToday || undefined} aria-current={isToday ? 'date' : undefined} aria-label={new Date(day).toLocaleDateString(language(), { weekday: 'long', month: 'long', day: 'numeric' })}>
            <header>
              <h2>{isToday ? t('Today') : new Date(day).toLocaleDateString(language(), { weekday: 'long' })}</h2>
              <span>· {new Date(day).toLocaleDateString(language(), { month: 'short', day: 'numeric' })}<i aria-hidden="true" className="upcoming-progress" style={{ '--progress': `${progress * 100}%` } as CSSProperties} /></span>
            </header>
            {!items.length && cal.fresh && !cal.failed && tasks.tasks && <p className="upcoming-empty">{t('No events')}</p>}
            <ul>{items.map(item => <li key={item.kind === 'event' ? `e:${item.event.id}` : `t:${item.task.id}`}>
              {item.kind === 'event' ? <><EventCard event={item.event} /><LiveEvent id={item.event.id} /></> : <TaskCard now={now} task={item.task} done={tasks.isDone(item.task)} toggle={tasks.toggle} />}
            </li>)}</ul>
          </section>
        })}
      </div>
    </div>
    <div className="buddy-dock">
      <div className="buddy-dock-pill" role="toolbar" aria-label={t('Quick actions')}>
        <Popover.Root>
          <Popover.Trigger><LineTasks />{t('Task')}</Popover.Trigger>
          <Popover.Portal><Popover.Positioner side="top" sideOffset={12} collisionPadding={12} className="buddy-popover-positioner">
            <Popover.Popup className="menu-entry buddy-popover" aria-label={t('New task')}><QuickAddTask autoFocus dueDate={dueDate} /></Popover.Popup>
          </Popover.Positioner></Popover.Portal>
        </Popover.Root>
        <span className="buddy-dock-sep" />
        <button title="Google Calendar" onClick={() => window.open('https://calendar.google.com/calendar/render?action=TEMPLATE', '_blank', 'noopener,noreferrer')}><CalendarDays />{t('Event')}</button>
        <span className="buddy-dock-sep" />
        <button onClick={() => void window.yogurt.notes.create().then(id => window.yogurt.nav.go('/note/' + id), () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))}><LineNotes />{t('Note')}</button>
      </div>
    </div>
  </div>
}
