import { useRef, useState, type CSSProperties } from 'react'
import { Popover } from '@base-ui/react/popover'
import { EventPeek } from '../Peek'
import { RAIL_MIN_WIDTH } from '../Workspace'
import { TaskCheck } from '../Tasks'
import { timeOf } from '../../dates'
import { usePeek } from '../../peek'
import { eventTimeRange } from '../../../../shared/dates'
import { isAllDay } from '../../../../shared/calendarLayout'
import { language, t } from '../../../../shared/i18n'
import type { AgendaEvent, CalendarStatus, MeetingTask } from '../../../../shared/types'

/** an event in its calendar's colour: a light tint with a dot of the colour itself (grey for a calendar without one) */
export const calendarTint = (event: AgendaEvent) => ({ '--cal': event.calendar?.color ?? 'var(--cal-none)' }) as CSSProperties

/** "10:30" (no AM/PM): where a card has room for no more, its place in the hours says the rest */
const clockOf = (ms: number) => {
  const parts = new Intl.DateTimeFormat(language(), { hour: 'numeric', minute: '2-digit' }).formatToParts(ms)
  const from = parts.findIndex(p => p.type === 'hour'), to = parts.findIndex(p => p.type === 'minute')
  return from === -1 || to < from ? timeOf(ms) : parts.slice(from, to + 1).map(p => p.value).join('')
}

/**
 * A calendar event; a click opens it in the peek (Record, Prepare). A window too narrow for the peek opens its notes, or
 * (none yet) the same details in a popover beside the card. chip: its title only; grid: with its start time. In a day
 * column too narrow for a title (buddy.css) it shows its start alone; the title is in its tooltip and the peek
 */
export function EventCard({ event, variant = 'card', style }: { event: AgendaEvent; variant?: 'card' | 'grid' | 'chip'; style?: CSSProperties }) {
  const peek = usePeek()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const compact = variant === 'chip'
  const click = () => window.innerWidth < RAIL_MIN_WIDTH && !event.note ? setOpen(true) : peek({ kind: 'event', id: event.id, event })
  return <><button ref={button} type="button" className="cal-event" data-testid="cal-event" data-variant={variant} data-compact={compact || undefined} data-noted={!!event.note || undefined}
    style={{ ...calendarTint(event), ...style }} title={event.title || t('Meeting')} onClick={click}>
    <i className="cal-dot" aria-hidden="true" />
    <span className="cal-event-title">{event.title || t('Meeting')}</span>
    {!compact && <span className="cal-event-time">{variant === 'grid' ? timeOf(event.start) : eventTimeRange(event.start, event.end)}</span>}
    {variant !== 'card' && <span className="cal-event-clock" aria-hidden="true">{clockOf(event.start)}</span>}
  </button>
  {open && <Popover.Root open onOpenChange={next => { if (!next) setOpen(false) }}>
    <Popover.Portal>
      <Popover.Positioner anchor={button} side="bottom" align="start" sideOffset={6} collisionPadding={12} className="buddy-popover-positioner">
        <Popover.Popup className="menu-entry buddy-popover cal-event-popover" data-testid="cal-event-popover" aria-label={event.title || t('Meeting')}>
          <h3>{event.title || t('Meeting')}</h3>
          <EventPeek event={event} setTitle={() => {}} go={route => window.yogurt.nav.go(route)} close={() => setOpen(false)} />
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>}
  </>
}

/** A task due that day: its ring ticks it, its words open it */
export function TaskCard({ task, done, toggle, compact = false, style }: { task: MeetingTask; done: boolean; toggle: (task: MeetingTask, done: boolean) => void; compact?: boolean; style?: CSSProperties }) {
  const peek = usePeek()
  return <div className="cal-task" data-testid="cal-task" data-done={done} data-compact={compact || undefined} style={style}>
    <TaskCheck checked={done} priority={task.priority ?? 0} onChange={next => toggle(task, next)} label={done ? t('Mark “{task}” as open', { task: task.text }) : t('Mark “{task}” as done', { task: task.text })} />
    <button type="button" className="cal-task-text" title={task.text} onClick={() => peek({ kind: 'task', id: task.id })}>
      <span>{task.text}</span>{!compact && task.hasDueTime && task.dueAt != null && <small>{timeOf(task.dueAt)}</small>}
    </button>
  </div>
}

/** No calendar to read: say so, and offer to connect one; the tasks still show */
export function CalendarOff({ status }: { status?: CalendarStatus }) {
  if (!status || status === 'granted') return null
  return <div className="cal-off" data-testid="cal-off" role="status">
    <span>{t('Calendar access is off')}</span>
    <button type="button" className="workspace-button" onClick={() => void window.yogurt.calendar.connect()}>{t('Connect calendar')}</button>
  </div>
}

/** what of a day shows where: all-day events first, then by time (tasks with a time among events), then tasks without a time */
export function dayItems(events: AgendaEvent[], tasks: MeetingTask[]) {
  type Item = { kind: 'event'; event: AgendaEvent; at: number } | { kind: 'task'; task: MeetingTask; at: number }
  const timed: Item[] = [
    ...events.filter(e => !isAllDay(e)).map(event => ({ kind: 'event' as const, event, at: event.start })),
    ...tasks.filter(task => task.hasDueTime).map(task => ({ kind: 'task' as const, task, at: task.dueAt! })),
  ].sort((a, b) => a.at - b.at)
  return [
    ...events.filter(isAllDay).map(event => ({ kind: 'event' as const, event, at: event.start })),
    ...timed,
    ...tasks.filter(task => !task.hasDueTime).map(task => ({ kind: 'task' as const, task, at: task.dueAt! })),
  ]
}
