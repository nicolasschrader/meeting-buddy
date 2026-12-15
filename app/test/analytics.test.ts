import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { analytics } from '../src/main/analytics'
import { AUDIO_SPEAKER } from '../src/shared/audioUpload'
import { share } from '../src/renderer/src/screens/Analytics'
import { openStore, type Person, type Store } from '../src/main/store'

const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function newStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), 'mb-analytics-'))
  const store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  return store
}

const at = (month: number, day: number, h = 0, min = 0) => new Date(2026, month - 1, day, h, min).getTime()
const MIN = 60_000
// Wednesday 16 December 2026, 15:00 local; four weeks back is Monday 23 November
const NOW = at(12, 16, 15)
const WEEKS = [at(11, 23), at(11, 30), at(12, 7), at(12, 14)]
const ada: Person = { name: 'Ada Lovelace', email: 'Ada@Acme.com' }, bob: Person = { name: 'Bob', email: null }, me: Person = { name: 'Me', email: 'me@own.com' }
const carl: Person = { name: 'Carl', email: 'carl@acme.com' }, room: Person = { name: 'Room 4', email: 'c_123@resource.calendar.google.com' }

type Spec = { key: string; start: number; minutes: number; state?: 'done' | 'stopped' | 'prepared'; kind?: 'meeting' | 'note'; trashed?: boolean
  attendees?: Person[]; folders?: string[]; mine?: string; enhanced?: string; segments?: Array<{ track: 'me' | 'them'; from: number; to: number; hidden?: boolean }> }
const MEETINGS: Spec[] = [
  { key: 'A', start: at(12, 15, 10), minutes: 60, attendees: [ada, bob, me, room], folders: ['Sales'], mine: 'hi',
    segments: [{ track: 'me', from: 0, to: 30_000 }, { track: 'them', from: 30_000, to: 90_000 }, { track: 'them', from: 90_000, to: 100_000, hidden: true }] },
  { key: 'B', start: at(12, 8, 9), minutes: 30, attendees: [{ ...ada, email: 'ada@acme.com' }], folders: ['Sales', 'Ops'], segments: [{ track: 'them', from: 0, to: 10_000 }] },
  { key: 'C', start: at(11, 24, 14), minutes: 90, state: 'stopped', attendees: [carl], enhanced: '## Summary\nDone', segments: [{ track: 'me', from: 5_000, to: 25_000 }] },
  { key: 'I', start: at(12, 1, 11), minutes: 45, mine: '   \n' },
  // left out: before the weeks shown, in the Trash, only prepared, a note, not started yet
  { key: 'D', start: at(11, 20, 9), minutes: 60, attendees: [ada], folders: ['Sales'], segments: [{ track: 'me', from: 0, to: 99_000 }] },
  { key: 'E', start: at(12, 10, 9), minutes: 60, attendees: [ada], folders: ['Sales'], trashed: true, segments: [{ track: 'me', from: 0, to: 99_000 }] },
  { key: 'F', start: at(12, 16, 9), minutes: 30, state: 'prepared', attendees: [ada] },
  { key: 'G', start: at(12, 9, 9), minutes: 30, kind: 'note', folders: ['Ops'] },
  { key: 'H', start: at(12, 16, 16), minutes: 30, attendees: [ada] },
]
type TaskSpec = { key: string; meeting?: string; created: number; completed?: number; due?: number; dueHasTime?: boolean; trashed?: boolean; hidden?: boolean }
const TASKS: TaskSpec[] = [
  { key: 't1', created: at(12, 2), completed: at(12, 3, 18), due: at(12, 3, 12) },
  { key: 't2', created: at(12, 10), completed: at(12, 12, 10), due: at(12, 11, 12) },
  { key: 't3', created: at(12, 15), completed: at(12, 15, 9), due: at(12, 15, 8), dueHasTime: true },
  { key: 't4', created: at(11, 1), completed: at(12, 1) },
  { key: 't5', created: at(12, 5) },
  { key: 't9', meeting: 'A', created: at(12, 14), completed: at(12, 14, 16), due: at(12, 14, 17), dueHasTime: true },
  { key: 't10', created: at(11, 10), completed: at(11, 11) },
  // left out: in the Trash, of a meeting in the Trash, a line hidden while typing
  { key: 't6', created: at(12, 5), completed: at(12, 6), trashed: true },
  { key: 't7', meeting: 'E', created: at(12, 10), completed: at(12, 10, 11) },
  { key: 't8', meeting: 'G', created: at(12, 9), hidden: true },
]

function fill(s: Store) {
  s.db.prepare('INSERT OR IGNORE INTO own_emails (email) VALUES (?)').run('me@own.com')
  const ids = new Map<string, string>(), folders = new Map<string, string>()
  for (const m of MEETINGS) {
    const made = s.createMeeting({ title: m.key, startedAt: m.start, endedAt: m.start + m.minutes * MIN, eventId: null, app: 'Zoom', attendees: m.attendees ?? [],
      state: m.state ?? 'done', kind: m.kind ?? 'meeting' })
    ids.set(m.key, made.id)
    for (const name of m.folders ?? []) {
      if (!folders.has(name)) folders.set(name, s.createFolder(name).id)
      s.addToFolder(folders.get(name)!, made.id)
    }
    if (m.mine !== undefined || m.enhanced !== undefined) s.db.prepare('INSERT INTO notes (meeting_id, mine, enhanced) VALUES (?, ?, ?)').run(made.id, m.mine ?? '', m.enhanced ?? null)
    s.addSegments((m.segments ?? []).map(x => ({ meetingId: made.id, track: x.track, startMs: x.from, endMs: x.to, text: 'words', speaker: null, hidden: x.hidden })))
    if (m.trashed) s.trashMeeting(made.id)
  }
  for (const t of TASKS) {
    const task = s.createTask({ text: t.key, meetingId: t.meeting ? ids.get(t.meeting) : null })
    s.db.prepare('UPDATE meeting_tasks SET created_at = ?, done = ?, completed_at = ?, due_at = ?, has_due_time = ?, trashed_at = ? WHERE id = ?')
      .run(t.created, t.completed ? 1 : 0, t.completed ?? null, t.due ?? null, t.dueHasTime ? 1 : 0, t.hidden ? t.created : null, task.id)
    if (t.trashed) s.deleteTask(task.id)
  }
  return { folders }
}

describe('Analytics', () => {
  it('matches an independent count over a fixed set of meetings and tasks', () => {
    const s = newStore()
    const { folders } = fill(s)
    const a = analytics(s.db, { now: NOW, weeks: 4 })

    // the count, by hand from the specs above
    const from = WEEKS[0]
    const counted = MEETINGS.filter(m => (m.kind ?? 'meeting') === 'meeting' && !m.trashed && (m.state ?? 'done') !== 'prepared' && m.start >= from && m.start < NOW)
    expect(counted.map(m => m.key).sort()).toEqual(['A', 'B', 'C', 'I'])
    const ms = (m: Spec) => m.minutes * MIN
    expect(a.from).toBe(from)
    expect(a.meetings).toBe(counted.length)
    expect(a.ms).toBe(counted.reduce((n, m) => n + ms(m), 0))
    expect(a.weeks).toEqual(WEEKS.map((start, i) => {
      const inWeek = counted.filter(m => m.start >= start && m.start < (WEEKS[i + 1] ?? NOW))
      return { start, meetings: inWeek.length, ms: inWeek.reduce((n, m) => n + ms(m), 0) }
    }))
    expect(a.weeks.map(w => w.meetings)).toEqual([1, 1, 1, 1])
    expect(a.withoutNotes).toBe(counted.filter(m => !(m.mine?.trim() || m.enhanced?.trim())).length)
    expect(a.withoutNotes).toBe(2)

    const byFolder = [...folders.keys()].map(name => {
      const inIt = counted.filter(m => m.folders?.includes(name))
      return { id: folders.get(name)!, name, meetings: inIt.length, ms: inIt.reduce((n, m) => n + ms(m), 0) }
    }).filter(f => f.meetings).sort((x, y) => y.meetings - x.meetings || y.ms - x.ms)
    expect(a.folders).toEqual(byFolder)
    expect(a.folders.map(f => [f.name, f.meetings])).toEqual([['Sales', 2], ['Ops', 1]])

    // people: by address (any case), else by name; never me, never a room
    expect(a.people).toEqual([
      { name: 'Ada Lovelace', email: 'ada@acme.com', meetings: 2, ms: 90 * MIN },
      { name: 'Carl', email: 'carl@acme.com', meetings: 1, ms: 90 * MIN },
      { name: 'Bob', email: null, meetings: 1, ms: 60 * MIN },
    ])

    const lines = counted.flatMap(m => m.segments ?? []).filter(x => !x.hidden)
    expect(a.talk).toEqual({
      meMs: lines.filter(x => x.track === 'me').reduce((n, x) => n + x.to - x.from, 0),
      themMs: lines.filter(x => x.track === 'them').reduce((n, x) => n + x.to - x.from, 0),
    })
    expect(a.talk).toEqual({ meMs: 50_000, themMs: 70_000 })

    const live = TASKS.filter(t => !t.trashed && !t.hidden && !MEETINGS.find(m => m.key === t.meeting)?.trashed)
    const done = live.filter(t => t.completed !== undefined && t.completed >= from && t.completed < NOW)
    const endOfDay = (x: number) => { const d = new Date(x); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() }
    const dueDone = done.filter(t => t.due !== undefined)
    expect(a.tasks).toEqual({
      created: live.filter(t => t.created >= from && t.created < NOW).length,
      done: done.length,
      dueDone: dueDone.length,
      onTime: dueDone.filter(t => t.completed! <= (t.dueHasTime ? t.due! : endOfDay(t.due!))).length,
    })
    expect(a.tasks).toEqual({ created: 5, done: 5, dueDone: 4, onTime: 2 })
  })

  it('leaves out phone and uploaded recordings (one speaker, "audio"): they are no one talking against you', () => {
    const s = newStore()
    const m = s.createMeeting({ endedAt: null, eventId: null, app: null, attendees: [], state: 'done', title: 'Room', startedAt: NOW - 3_600_000 })
    s.addSegments([
      { meetingId: m.id, track: 'them', startMs: 0, endMs: 60_000, text: 'I talk alone', speaker: AUDIO_SPEAKER },
      { meetingId: m.id, track: 'me', startMs: 60_000, endMs: 70_000, text: 'me', speaker: null },
      { meetingId: m.id, track: 'them', startMs: 70_000, endMs: 100_000, text: 'them', speaker: null },
    ])
    expect(analytics(s.db, { now: NOW, weeks: 2 }).talk).toEqual({ meMs: 10_000, themMs: 30_000 })
  })

  it('a share of nothing is no number ("–"), not 0%', () => {
    expect(share(0, 0)).toBe('–')
    expect(share(1, 4)).toBe('25%')
  })

  it('an empty database counts nothing', () => {
    const a = analytics(newStore().db, { now: NOW, weeks: 2 })
    expect(a).toMatchObject({ meetings: 0, ms: 0, withoutNotes: 0, folders: [], people: [], talk: { meMs: 0, themMs: 0 }, tasks: { created: 0, done: 0, dueDone: 0, onTime: 0 } })
    expect(a.weeks.map(w => w.start)).toEqual(WEEKS.slice(2))
  })
})
