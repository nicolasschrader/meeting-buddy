import { useEffect, useState } from 'react'
import type { AgendaEvent, Meeting, TeamLease } from '../../../shared/types'
import { result, useTeam, useTeamAction } from '../team'

export function RecordingLeaseBanner({ events, meeting, day }: { events?: AgendaEvent[]; meeting?: Meeting; day?: number }) {
  const team = useTeam()
  if (!team?.connected || !team.server?.features.recordingLeases || !team.orgId || !team.user) return null
  return <Leases key={team.orgId} org={team.orgId} self={team.user.id} events={events} meeting={meeting} day={day} />
}

function Leases({ org, self, events, meeting, day }: { org: string; self: string; events?: AgendaEvent[]; meeting?: Meeting; day?: number }) {
  const [leases, setLeases] = useState<TeamLease[]>([])
  const [calendar, setCalendar] = useState<AgendaEvent[]>([])
  const at = day ?? (meeting?.eventId ? meeting.eventStartedAt ?? meeting.startedAt : undefined)
  useEffect(() => {
    const api = window.yogurt.team
    let current = true
    const off = api.onLeaseChange(next => { current = false; setLeases(next) })
    void api.activeLeases().then(next => { if (current) setLeases(next) }, () => {})
    return () => { current = false; off() }
  }, [])
  useEffect(() => {
    if (!leases.length) return
    const delay = Math.min(...leases.map(l => Date.parse(l.expiresAt))) - Date.now()
    const timer = setTimeout(() => setLeases(list => list.filter(l => Date.parse(l.expiresAt) > Date.now())), Math.max(0, delay + 1))
    return () => clearTimeout(timer)
  }, [leases])
  const active = leases.length > 0
  useEffect(() => {
    setCalendar([])
    if (!active || at == null || !window.yogurt.capabilities.calendar) return
    let current = true
    void window.yogurt.calendar.day(at, 'link-event').then(r => { if (current) setCalendar(r.events) }, () => {})
    return () => { current = false }
  }, [at, active])
  return <>{leases.map(lease => {
    if (lease.orgId !== org || lease.holderUserId === self || Date.parse(lease.expiresAt) <= Date.now()) return null
    const event = (events ?? calendar).find(e =>
      (!meeting || e.id === meeting.eventId || e.aliases?.includes(meeting.eventId ?? '')) &&
      ((e.icalUid ?? e.id) === lease.icalUid && (e.recurrenceStartUtc ?? e.start) === Date.parse(lease.recurrenceStartUtc)
        || (lease.meetingId && e.note?.id === lease.meetingId)))
    if (!event && (!meeting || meeting.id !== lease.meetingId)) return null
    return <div role="status" className="team-lease" key={lease.icalUid + lease.recurrenceStartUtc}>
      <strong>{lease.holderName}</strong> is already recording this meeting{!meeting && event && ' · ' + event.title}
    </div>
  })}</>
}

export function MeetingVisibility({ meeting }: { meeting: Meeting }) {
  const team = useTeam()
  const [shared, setShared] = useState(!!meeting.visibility)
  const { busy, error, run } = useTeamAction()
  useEffect(() => setShared(meeting.visibility === 'shared'), [meeting.visibility, meeting.id])
  if (!team?.connected) return null
  return <>
    <button className="team-pill" data-on={shared} aria-pressed={shared} disabled={busy || !team.orgId}
      title={shared ? 'Shared with team' : 'Local only: never leaves this Mac'}
      onClick={() => void run(async () => setShared(await result(window.yogurt.team.setMeetingVisibility(meeting.id, shared ? 'private' : 'shared')) === 'shared'))}>
      {shared ? 'Shared' : 'Local only'}
    </button>
    {error && <span role="alert">{error}</span>}
  </>
}
