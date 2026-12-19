import { meetingPlace } from '../onlineMeeting'
import { Video } from './Icons'
import { t } from '../../../shared/i18n'
import type { AgendaEvent, EventMeta } from '../../../shared/types'
import { usePeek } from '../peek'

export function EventDetails({ event }: { event: Partial<EventMeta> & Pick<AgendaEvent, 'attendees' | 'calendar'> }) {
  const { venue, online, join, label } = meetingPlace(event.location, event.joinUrl)
  const peek = usePeek()
  const name = event.calendarName || event.calendar?.name

  return <div className="peek-meta event-details">
    {name && <span className="buddy-chip quiet"><i className="cal-dot" style={{ background: event.calendarColor || event.calendar?.color || 'var(--muted)' }} />{name}</span>}
    {event.attendees.filter(p => p.name.trim() || p.email).map((p, i) => p.email
      ? <button key={i} type="button" className="buddy-chip quiet" title={p.email} data-testid="peek-person" onClick={() => peek({ kind: 'person', id: p.email! })}>{p.name || p.email}</button>
      : <span key={i} className="buddy-chip quiet">{p.name}</span>)}
    {online ? <span className="buddy-chip quiet"><Video size={16} />{t('Online meeting')}{label && ' · ' + label}</span> : venue && <span className="event-location">{venue}</span>}
    {join && <a className="workspace-button primary" href={join} target="_blank" rel="noopener noreferrer">{t('Join meeting')}</a>}
  </div>
}
