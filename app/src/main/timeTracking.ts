import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ActiveTimer, MeetingTask, TimeEntry, TimeListFilter, TimeSummary, TimeTotals } from '../shared/types'
import type { CalEvent } from './calendar'
import { csvCell } from './csv'
import type { Store } from './store'

/**
 * Time tracking, append-only in time_entries (store.ts): a timer started and stopped by hand (one at a time, the
 * database holds to it), and an entry for each recording when it stops. A running timer's updated_at is its heartbeat,
 * written while the Mac is in use: a gap longer than the idle threshold (asleep, lid closed, the app quit) or the system
 * idle time past it marks idleSince, so a stop can end the timer there instead of logging hours nobody worked.
 * No Electron here: index.ts gives the idle time (powerMonitor) and ticks it.
 */

export const IDLE_THRESHOLD_MIN = 15
export const TICK_MS = 60_000
const MIN = 60_000

type Row = Record<string, unknown>
const toEntry = (r: Row): TimeEntry => ({ id: String(r.id), taskId: r.task_id == null ? null : String(r.task_id), meetingId: r.meeting_id == null ? null : String(r.meeting_id),
  workspaceId: r.workspace_id == null ? null : String(r.workspace_id), label: r.label == null ? null : String(r.label), startedAt: Number(r.started_at),
  endedAt: r.ended_at == null ? null : Number(r.ended_at), source: r.source === 'meeting' ? 'meeting' : 'timer', note: r.note == null ? null : String(r.note),
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) })

/** a local day as "YYYY-MM-DD" */
export const dayOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
/** a stretch cut at each local midnight: the milliseconds on each day */
export function splitByDay(start: number, end: number): Array<[string, number]> {
  const out: Array<[string, number]> = []
  for (let at = start; at < end;) {
    const d = new Date(at), next = Math.min(end, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime())
    out.push([dayOf(at), next - at])
    at = next
  }
  return out
}

type Bucket = { planned: number; timer: number; meeting: number }
const totals = (b: Bucket): TimeTotals => ({ plannedMinutes: Math.round(b.planned / MIN), trackedMinutes: Math.round((b.timer + b.meeting) / MIN),
  timerMinutes: Math.round(b.timer / MIN), meetingMinutes: Math.round(b.meeting / MIN) })
/** events this long are all-day or holidays, not time planned */
const ALL_DAY_MS = 20 * 60 * MIN

export type TimeStore = Pick<Store, 'task' | 'meeting' | 'workspacesOf' | 'scheduledTasks' | 'folders'>

export function createTimeTracking(d: {
  db: DatabaseSync
  store: TimeStore
  now?(): number
  /** seconds since the person last touched the Mac (Electron's powerMonitor.getSystemIdleTime) */
  getIdleSeconds?(): number
  idleThresholdMin?: number
  /** an entry or the running timer changed */
  changed?(): void
}) {
  const now = d.now ?? Date.now
  const threshold = () => (d.idleThresholdMin ?? IDLE_THRESHOLD_MIN) * MIN
  const changed = () => d.changed?.()
  let idleSince: number | undefined
  const runningRow = () => d.db.prepare("SELECT * FROM time_entries WHERE source = 'timer' AND ended_at IS NULL").get() as Row | undefined
  const entry = (id: string) => { const r = d.db.prepare('SELECT * FROM time_entries WHERE id = ?').get(id) as Row | undefined; return r ? toEntry(r) : undefined }
  const workspaceOfMeeting = (meetingId: string | null | undefined) => (meetingId ? d.store.workspacesOf(meetingId)[0]?.folderId ?? null : null)
  const workspaceOfTask = (t: MeetingTask | undefined) => workspaceOfMeeting(t?.meetingId)

  /**
   * The heartbeat and idle check, every TICK_MS and on every read of the timer. Once idle is seen it stays until the
   * timer stops (the person chooses to keep or trim it), and the heartbeat stays where it was, so a restart finds it again.
   */
  function check(): ActiveTimer | null {
    const r = runningRow()
    if (!r) { idleSince = undefined; return null }
    const t = now(), started = Number(r.started_at), beat = Number(r.updated_at)
    if (idleSince != null && idleSince < started) idleSince = undefined
    if (idleSince == null) {
      if (t - beat > threshold()) idleSince = Math.max(started, beat)
      else {
        const idle = Math.max(0, d.getIdleSeconds?.() ?? 0) * 1000
        if (idle >= threshold()) idleSince = Math.max(started, t - idle)
      }
      if (idleSince != null) changed()
      else if (t - beat >= 30_000) d.db.prepare('UPDATE time_entries SET updated_at = ? WHERE id = ?').run(t, String(r.id))
    }
    const e = toEntry(d.db.prepare('SELECT * FROM time_entries WHERE id = ?').get(String(r.id)) as Row)
    return { ...e, ...(idleSince != null ? { idleSince } : {}) }
  }

  function stopRow(r: Row, end: number) {
    d.db.prepare('UPDATE time_entries SET ended_at = ?, updated_at = ? WHERE id = ?').run(Math.max(Number(r.started_at), end), now(), String(r.id))
  }

  /** a workspace follows a calendar it lists (Smart Workspaces' calendarIds) */
  const calendarWorkspaces = () => {
    const byCalendar = new Map<string, string>()
    for (const r of d.db.prepare('SELECT folder_id, config FROM workspace_configs ORDER BY updated_at, folder_id').all() as Row[]) {
      try { for (const id of (JSON.parse(String(r.config)) as { calendarIds?: unknown }).calendarIds as string[] ?? []) if (!byCalendar.has(id)) byCalendar.set(id, String(r.folder_id)) } catch { /* unreadable config */ }
    }
    return byCalendar
  }
  /** a calendar event that is time planned: not declined, not all-day, not a task's own block (its task counts it) */
  const planned = (e: CalEvent) => !e.taskId && !e.declined && e.end - e.start < ALL_DAY_MS

  const list = (f: TimeListFilter = {}): TimeEntry[] => {
    const t = now()
    return (d.db.prepare(`SELECT * FROM time_entries WHERE (? IS NULL OR started_at < ?) AND (? IS NULL OR COALESCE(ended_at, ?) > ?)
        AND (? IS NULL OR task_id = ?) AND (? IS NULL OR workspace_id = ?) ORDER BY started_at DESC, id LIMIT 5000`)
      .all(f.to ?? null, f.to ?? null, f.from ?? null, t, f.from ?? null, f.taskId ?? null, f.taskId ?? null, f.workspaceId ?? null, f.workspaceId ?? null) as Row[]).map(toEntry)
  }

  return {
    tick: check,
    active: check,
    /** stops a running timer (at now, or where it went idle), then starts this one; null for an unknown task, meeting or workspace */
    start(o: { taskId?: string; meetingId?: string; workspaceId?: string; label?: string } = {}): TimeEntry | null {
      const task = o.taskId ? d.store.task(o.taskId) : undefined
      if (o.taskId && !task) return null
      const meeting = o.meetingId ? d.store.meeting(o.meetingId) : undefined
      if (o.meetingId && !meeting) return null
      if (o.workspaceId && !d.store.folders().some((f) => f.id === o.workspaceId)) return null
      // a timer left running while the Mac slept or sat idle ends where it went idle, never at now
      const idleAt = check()?.idleSince
      const t = now(), id = randomUUID()
      const label = o.label?.trim().slice(0, 500) || task?.text || meeting?.title || null
      const workspaceId = o.workspaceId ?? workspaceOfTask(task) ?? workspaceOfMeeting(o.meetingId)
      d.db.exec('BEGIN IMMEDIATE')
      try {
        const r = runningRow()
        if (r) stopRow(r, idleAt ?? t)
        d.db.prepare("INSERT INTO time_entries (id, task_id, meeting_id, workspace_id, label, started_at, ended_at, source, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 'timer', NULL, ?, ?)")
          .run(id, o.taskId ?? null, o.meetingId ?? null, workspaceId, label, t, t, t)
        d.db.exec('COMMIT')
      } catch (e) { d.db.exec('ROLLBACK'); throw e }
      idleSince = undefined
      changed()
      return entry(id)!
    },
    /** the running timer (or the one named, if it is the running one); trimIdle ends it at idleSince when the Mac went idle */
    stop(entryId?: string, o: { trimIdle?: boolean } = {}): TimeEntry | null {
      const running = check()
      if (!running || (entryId && running.id !== entryId)) return null
      const r = runningRow()!
      stopRow(r, o.trimIdle && running.idleSince != null ? running.idleSince : now())
      idleSince = undefined
      changed()
      return entry(running.id)!
    },
    /** entries overlapping from–to, the latest first (at most 5000) */
    list,
    delete(id: string): boolean {
      const ok = Number(d.db.prepare('DELETE FROM time_entries WHERE id = ?').run(id).changes) > 0
      if (ok) changed()
      return ok
    },
    /**
     * A recording's entry, made when it stops (index.ts, onMeetingStopSaved), in its first workspace. It ends at the stop
     * and lasts the time recorded (durationMs: pauses left out, a resumed recording's earlier part in), else start to
     * stop. Once per meeting: a recording resumed and stopped again moves the same entry.
     */
    recordMeeting(meetingId: string): TimeEntry | null {
      const m = d.store.meeting(meetingId)
      if (!m || m.endedAt == null || m.endedAt <= m.startedAt) return null
      const t = now()
      const started = m.durationMs != null && m.durationMs > 0 ? Math.max(m.startedAt, m.endedAt - m.durationMs) : m.startedAt
      d.db.prepare(`INSERT INTO time_entries (id, task_id, meeting_id, workspace_id, label, started_at, ended_at, source, note, created_at, updated_at)
          VALUES (?, NULL, ?, ?, ?, ?, ?, 'meeting', NULL, ?, ?)
        ON CONFLICT(meeting_id) WHERE source = 'meeting' DO UPDATE SET workspace_id = excluded.workspace_id, label = excluded.label,
          started_at = excluded.started_at, ended_at = excluded.ended_at, updated_at = excluded.updated_at`)
        .run(randomUUID(), m.id, workspaceOfMeeting(m.id), m.title || null, started, m.endedAt, t, t)
      changed()
      const r = d.db.prepare("SELECT * FROM time_entries WHERE source = 'meeting' AND meeting_id = ?").get(m.id) as Row
      return toEntry(r)
    },
    /**
     * Plan vs. actual. Planned: tasks' blocks and calendar events (not declined, not all-day, not a task's own block,
     * which its task counts already). Tracked: timers (a running one to now) and recordings. Everything cut to from–to.
     * events: the calendar's, given by the caller (calendar.ts reads them).
     */
    summary(range: { from: number; to: number }, events: CalEvent[] = []): TimeSummary {
      const { from, to } = range, t = now()
      const all: Bucket = { planned: 0, timer: 0, meeting: 0 }
      const days = new Map<string, Bucket>(), spaces = new Map<string | null, Bucket>(), tasks = new Map<string, Bucket>()
      const bucket = <K>(m: Map<K, Bucket>, k: K) => { let b = m.get(k); if (!b) m.set(k, b = { planned: 0, timer: 0, meeting: 0 }); return b }
      const add = (start: number, end: number, kind: keyof Bucket, workspace: string | null, taskId: string | null) => {
        const s = Math.max(start, from), e = Math.min(end, to)
        if (e <= s) return
        all[kind] += e - s
        bucket(spaces, workspace)[kind] += e - s
        if (taskId) bucket(tasks, taskId)[kind] += e - s
        for (const [day, ms] of splitByDay(s, e)) bucket(days, day)[kind] += ms
      }
      const texts = new Map<string, { text: string; estimate: number | null }>()
      for (const task of d.store.scheduledTasks(from, to)) {
        texts.set(task.id, { text: task.text, estimate: task.estimatedMinutes ?? null })
        add(task.scheduledStart!, task.scheduledEnd!, 'planned', workspaceOfTask(task), task.id)
      }
      const byCalendar = calendarWorkspaces()
      for (const e of events.filter(planned)) {
        add(e.start, e.end, 'planned', (e.calendar && byCalendar.get(e.calendar.id)) ?? null, null)
      }
      for (const entry of list({ from, to })) {
        add(entry.startedAt, entry.endedAt ?? Math.max(entry.startedAt, t), entry.source === 'meeting' ? 'meeting' : 'timer', entry.workspaceId, entry.taskId)
        if (entry.taskId && !texts.has(entry.taskId)) {
          const task = d.store.task(entry.taskId)
          texts.set(entry.taskId, { text: task?.text ?? entry.label ?? '', estimate: task?.estimatedMinutes ?? null })
        }
      }
      const names = new Map(d.store.folders().map((f) => [f.id, f.name]))
      return { from, to, ...totals(all),
        byDay: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, b]) => ({ day, ...totals(b) })),
        byWorkspace: [...spaces].map(([workspaceId, b]) => ({ workspaceId, name: workspaceId ? names.get(workspaceId) ?? null : null, ...totals(b) })),
        byTask: [...tasks].map(([taskId, b]) => ({ taskId, text: texts.get(taskId)?.text ?? '', estimatedMinutes: texts.get(taskId)?.estimate ?? null, ...totals(b) })) }
    },
    /**
     * RFC 4180 CSV (CRLF, a header row), earliest first: every entry in from–to (tracked_min; a running timer to now),
     * and the plan as summary counts it (planned_min): each task's block (source "plan") and calendar event ("calendar").
     */
    exportCsv(range: { from?: number; to?: number } = {}, events: CalEvent[] = []): string {
      const from = range.from ?? 0, to = range.to ?? 8.64e15, t = now()
      const names = new Map(d.store.folders().map((f) => [f.id, f.name]))
      const rows: Array<{ at: number; cells: Array<string | number> }> = []
      for (const e of list({ from, to })) {
        const tracked = Math.round(((e.endedAt ?? Math.max(e.startedAt, t)) - e.startedAt) / MIN)
        rows.push({ at: e.startedAt, cells: [dayOf(e.startedAt), e.source, e.label ?? '', (e.workspaceId && names.get(e.workspaceId)) ?? '', '', tracked] })
      }
      const byCalendar = calendarWorkspaces()
      for (const e of events.filter(planned)) {
        const ws = e.calendar ? byCalendar.get(e.calendar.id) : undefined
        rows.push({ at: e.start, cells: [dayOf(e.start), 'calendar', e.title, (ws && names.get(ws)) ?? '', Math.round((e.end - e.start) / MIN), ''] })
      }
      for (const task of d.store.scheduledTasks(from, to)) {
        const ws = workspaceOfTask(task)
        rows.push({ at: task.scheduledStart!, cells: [dayOf(task.scheduledStart!), 'plan', task.text, (ws && names.get(ws)) ?? '', Math.round((task.scheduledEnd! - task.scheduledStart!) / MIN), ''] })
      }
      rows.sort((a, b) => a.at - b.at)
      return [['date', 'source', 'label', 'workspace', 'planned_min', 'tracked_min'], ...rows.map((r) => r.cells)].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
    },
  }
}
export type TimeTracking = ReturnType<typeof createTimeTracking>
