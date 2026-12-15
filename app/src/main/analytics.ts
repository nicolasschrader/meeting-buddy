import type { DatabaseSync } from 'node:sqlite'
import type { Analytics } from '../shared/types'
import { isRoom, personEmail } from '../shared/people'
import { AUDIO_SPEAKER } from '../shared/audioUpload'

type Row = Record<string, unknown>

/** Monday 00:00, local time, of the week holding at */
export function weekStart(at: number): number {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - (d.getDay() + 6) % 7)
  return d.getTime()
}
/** the next local midnight after at: a due date without a time is met any time that day */
const dayEnd = (at: number) => { const d = new Date(at); d.setHours(24, 0, 0, 0); return d.getTime() }

/**
 * The Analytics page, from the tables as they are: the last `weeks` weeks up to now (this one included).
 * A meeting: kind 'meeting', recorded (not only prepared), not in the Trash; its length is the recorded time.
 * A task: not deleted, not in the Trash, not a line hidden while typing, not of a meeting in the Trash.
 * On time: ticked by its due time, or by the end of its due day when it has no time.
 */
export function analytics(db: DatabaseSync, o: { now: number; weeks?: number }): Analytics {
  const weeks = Math.max(1, Math.min(52, Math.floor(o.weeks ?? 8)))
  const starts: number[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(weekStart(o.now))
    d.setDate(d.getDate() - 7 * i)
    starts.push(d.getTime())
  }
  const from = starts[0], to = o.now
  const rows = db.prepare(`SELECT m.id, m.started_at, m.ended_at, m.duration_ms, m.attendees,
      EXISTS (SELECT 1 FROM notes n WHERE n.meeting_id = m.id AND (trim(n.mine, char(32, 9, 10, 13)) != '' OR trim(COALESCE(n.enhanced, ''), char(32, 9, 10, 13)) != '')) AS has_notes
    FROM meetings m WHERE m.kind = 'meeting' AND m.trashed_at IS NULL AND m.state != 'prepared' AND m.started_at >= ? AND m.started_at < ?`).all(from, to) as Row[]
  const length = (r: Row) => Math.max(0, r.duration_ms != null ? Number(r.duration_ms) : r.ended_at != null ? Number(r.ended_at) - Number(r.started_at) : 0)
  const byId = new Map(rows.map((r) => [String(r.id), length(r)]))

  const week = starts.map((start) => ({ start, meetings: 0, ms: 0 }))
  for (const r of rows) {
    const w = [...week].reverse().find((x) => x.start <= Number(r.started_at))!
    w.meetings++; w.ms += length(r)
  }

  const folders = new Map<string, { id: string; name: string; meetings: number; ms: number }>()
  for (const r of db.prepare('SELECT f.id, f.name, fm.meeting_id FROM folder_meetings fm JOIN folders f ON f.id = fm.folder_id').all() as Row[]) {
    const ms = byId.get(String(r.meeting_id))
    if (ms === undefined) continue
    const f = folders.get(String(r.id)) ?? { id: String(r.id), name: String(r.name), meetings: 0, ms: 0 }
    f.meetings++; f.ms += ms
    folders.set(f.id, f)
  }

  const own = new Set((db.prepare('SELECT email FROM own_emails').all() as Row[]).map((r) => personEmail(String(r.email))))
  const people = new Map<string, { name: string; email: string | null; meetings: number; ms: number }>()
  for (const r of rows) {
    const seen = new Set<string>()
    for (const a of JSON.parse(String(r.attendees)) as Array<{ name?: string; email?: string | null }>) {
      const email = a.email ? personEmail(a.email) : null, name = (a.name ?? '').trim()
      const key = email ?? name.toLocaleLowerCase()
      if (!key || seen.has(key) || (email && own.has(email)) || isRoom({ name, email })) continue
      seen.add(key)
      const p = people.get(key) ?? { name: name || email || '', email, meetings: 0, ms: 0 }
      if (!p.name && name) p.name = name
      p.meetings++; p.ms += length(r)
      people.set(key, p)
    }
  }

  // a phone or uploaded recording is one voice ("audio") on one track: nobody there to talk against
  const talk = { meMs: 0, themMs: 0 }
  for (const r of db.prepare(`SELECT s.track, SUM(MAX(0, s.end_ms - s.start_ms)) AS ms FROM segments s JOIN meetings m ON m.id = s.meeting_id
    WHERE s.hidden = 0 AND s.speaker IS NOT ? AND m.kind = 'meeting' AND m.trashed_at IS NULL AND m.state != 'prepared' AND m.started_at >= ? AND m.started_at < ? GROUP BY s.track`).all(AUDIO_SPEAKER, from, to) as Row[]) {
    if (r.track === 'me') talk.meMs += Number(r.ms)
    else talk.themMs += Number(r.ms)
  }

  const tasks = { created: 0, done: 0, dueDone: 0, onTime: 0 }
  for (const r of db.prepare(`SELECT t.created_at, t.done, t.completed_at, t.due_at, t.has_due_time FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
    WHERE t.deleted = 0 AND t.trashed_at IS NULL AND (t.meeting_id IS NULL OR m.trashed_at IS NULL)`).all() as Row[]) {
    if (Number(r.created_at) >= from && Number(r.created_at) < to) tasks.created++
    if (Number(r.done) !== 1 || r.completed_at == null || Number(r.completed_at) < from || Number(r.completed_at) >= to) continue
    tasks.done++
    if (r.due_at == null) continue
    tasks.dueDone++
    if (Number(r.completed_at) <= (Number(r.has_due_time) === 1 ? Number(r.due_at) : dayEnd(Number(r.due_at)))) tasks.onTime++
  }

  const byMeetings = <T extends { meetings: number; ms: number; name: string }>(a: T, b: T) => b.meetings - a.meetings || b.ms - a.ms || a.name.localeCompare(b.name)
  return {
    from, to, weeks: week,
    meetings: rows.length, ms: [...byId.values()].reduce((a, b) => a + b, 0), withoutNotes: rows.filter((r) => !Number(r.has_notes)).length,
    folders: [...folders.values()].sort(byMeetings), people: [...people.values()].sort(byMeetings).slice(0, 10), talk, tasks,
  }
}
