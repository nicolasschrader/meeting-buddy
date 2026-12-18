import type { DatabaseSync } from 'node:sqlite'
import { roomAttendee } from '../../shared/people'

/**
 * Google Calendar's events, kept in SQLite and brought up to date with each calendar's syncToken (a 410 Gone wipes that
 * calendar and reads it whole again). Every event keeps its iCalUID and, for one occurrence of a series, the start it
 * had in the series (recurrenceStartUtc), so the same meeting from another source or another person can be matched.
 * Events carrying extendedProperties.private.meetingBuddyTaskId are a task's block: their times flow back to the task.
 * No Electron and no network of its own: the requests go through the `api` given (index.ts adds the token).
 */

export const API = 'https://www.googleapis.com/calendar/v3'
/** what the first read of a calendar covers back in time; later reads bring every change, at any date */
export const FULL_SYNC_PAST_MS = 90 * 86_400_000
/** pages of one read (2500 events each) before giving up on a calendar this run */
const MAX_PAGES = 40
export const TASK_PROPERTY = 'meetingBuddyTaskId'

export function googleCalendarTables(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS google_calendar_state (calendar_id TEXT PRIMARY KEY, summary TEXT NOT NULL, color TEXT, access_role TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0, sync_token TEXT, synced_at INTEGER);
    CREATE TABLE IF NOT EXISTS google_calendar_events (calendar_id TEXT NOT NULL, event_id TEXT NOT NULL, ical_uid TEXT, recurring_event_id TEXT,
      recurrence_start_utc INTEGER, title TEXT NOT NULL DEFAULT '', start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, all_day INTEGER NOT NULL DEFAULT 0,
      transparency TEXT, attendees TEXT NOT NULL DEFAULT '[]', url TEXT, location TEXT, description TEXT, me TEXT, declined INTEGER NOT NULL DEFAULT 0,
      task_id TEXT, updated_at INTEGER, PRIMARY KEY (calendar_id, event_id));
    CREATE INDEX IF NOT EXISTS google_calendar_events_start ON google_calendar_events(start_at);
    CREATE INDEX IF NOT EXISTS google_calendar_events_task ON google_calendar_events(task_id) WHERE task_id IS NOT NULL;`)
  const cols = (db.prepare('PRAGMA table_info(google_calendar_events)').all() as Array<{ name: string }>).map((c) => c.name)
  if (!cols.includes('self_status')) {
    db.exec('ALTER TABLE google_calendar_events ADD COLUMN self_status TEXT; ALTER TABLE google_calendar_events ADD COLUMN is_organizer INTEGER NOT NULL DEFAULT 0;')
    // rows read before kept no answers to invites: each calendar is read whole again on its next sync
    db.exec('UPDATE google_calendar_state SET sync_token = NULL')
  }
}

/** a request to the Calendar API with the token added; path from /calendar/v3 */
export type CalendarApi = (path: string, init?: { method?: string; body?: unknown }) => Promise<Response>
export class GoneError extends Error {}
export class GoogleApiError extends Error { constructor(readonly status: number, message: string) { super(message) } }

type GTime = { dateTime?: string; date?: string; timeZone?: string }
export type GEvent = { id: string; status?: string; summary?: string; iCalUID?: string; recurringEventId?: string; originalStartTime?: GTime
  start?: GTime; end?: GTime; transparency?: string; hangoutLink?: string; location?: string; description?: string; updated?: string
  attendees?: Array<{ email?: string; displayName?: string; self?: boolean; organizer?: boolean; responseStatus?: string; resource?: boolean }>
  organizer?: { email?: string; displayName?: string; self?: boolean }
  conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> }
  extendedProperties?: { private?: Record<string, string> } }

/** an all-day date is that local day's midnight; a dateTime is its instant */
export function timeOf(t: GTime | undefined): { at: number; allDay: boolean } | undefined {
  if (t?.dateTime) { const at = Date.parse(t.dateTime); return Number.isFinite(at) ? { at, allDay: false } : undefined }
  const d = t?.date && /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.date)
  return d ? { at: new Date(+d[1], +d[2] - 1, +d[3]).getTime(), allDay: true } : undefined
}

async function failed(r: Response, what: string): Promise<never> {
  if (r.status === 410) throw new GoneError(`${what}: sync token expired`)
  const body = await r.json().catch(() => ({})) as { error?: { message?: string } }
  throw new GoogleApiError(r.status, `${what}: ${r.status} ${body.error?.message ?? r.statusText}`.slice(0, 300))
}
const enc = encodeURIComponent

/** A task block's times as Google sent them: a moved block moves the task, a cancelled one clears it */
export type TaskBlockChange = { taskId: string; eventId: string; calendarId: string; block: { start: number; end: number; tz?: string } | null }

export type SyncResult = { calendars: number; changed: number; blocks: TaskBlockChange[] }

/** the calendar list into google_calendar_state (a calendar gone from it loses its events); the primary calendar's id is the account's address */
export async function syncCalendarList(db: DatabaseSync, api: CalendarApi): Promise<{ email: string | null; ids: string[] }> {
  const items: Array<{ id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; accessRole?: string; primary?: boolean; deleted?: boolean }> = []
  let page: string | undefined
  for (let n = 0; n < MAX_PAGES; n++) {
    const r = await api(`/users/me/calendarList?maxResults=250${page ? `&pageToken=${enc(page)}` : ''}`)
    if (!r.ok) await failed(r, 'calendar list')
    const body = await r.json() as { items?: typeof items; nextPageToken?: string }
    items.push(...(body.items ?? []).filter((c) => c && typeof c.id === 'string' && !c.deleted))
    if (!(page = body.nextPageToken)) break
  }
  const ids = items.map((c) => c.id)
  db.exec('BEGIN')
  try {
    const keep = new Set(ids)
    for (const r of db.prepare('SELECT calendar_id FROM google_calendar_state').all() as Array<{ calendar_id: string }>) {
      if (keep.has(r.calendar_id)) continue
      db.prepare('DELETE FROM google_calendar_events WHERE calendar_id = ?').run(r.calendar_id)
      db.prepare('DELETE FROM google_calendar_state WHERE calendar_id = ?').run(r.calendar_id)
    }
    const up = db.prepare(`INSERT INTO google_calendar_state (calendar_id, summary, color, access_role, is_primary) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(calendar_id) DO UPDATE SET summary = excluded.summary, color = excluded.color, access_role = excluded.access_role, is_primary = excluded.is_primary`)
    for (const c of items) up.run(c.id, c.summaryOverride || c.summary || c.id, /^#[0-9a-f]{6}$/i.test(c.backgroundColor ?? '') ? c.backgroundColor!.toUpperCase() : null, c.accessRole ?? null, c.primary ? 1 : 0)
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  return { email: items.find((c) => c.primary)?.id ?? null, ids }
}

const CALL = /https?:\/\/[^\s<>"')]+/i
const rsvpOf = (v: string | undefined) => (v === 'accepted' || v === 'declined' || v === 'tentative' || v === 'needsAction' ? v : undefined)
/** a meeting room or the room's conferencing system, invited as a resource: never one of the people */
export const isRoomAttendee = (a: { email?: string; displayName?: string; resource?: boolean }) =>
  a.resource === true || roomAttendee(a.displayName ?? null, a.email ?? null)
function rowOf(calendarId: string, e: GEvent) {
  const start = timeOf(e.start), end = timeOf(e.end)
  if (!start || !end) return undefined
  const self = e.attendees?.find((a) => a.self)
  const video = e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ?? null
  const attendees = (e.attendees ?? []).filter((a) => !a.self && !isRoomAttendee(a) && (a.email || a.displayName)).map((a) => ({ name: a.displayName ?? a.email ?? null, email: a.email ?? null,
    ...(rsvpOf(a.responseStatus) ? { status: rsvpOf(a.responseStatus) } : {}), ...(a.organizer ? { organizer: true } : {}) }))
  const original = timeOf(e.originalStartTime)
  return { calendarId, eventId: e.id, icalUid: e.iCalUID ?? null, recurringEventId: e.recurringEventId ?? null, recurrenceStartUtc: original?.at ?? null,
    title: e.summary ?? '', start: start.at, end: end.at, allDay: start.allDay, transparency: e.transparency ?? null, attendees: JSON.stringify(attendees),
    url: video ?? (CALL.exec(e.location ?? '')?.[0] ?? null), location: e.location ?? null, description: e.description?.slice(0, 20_000) ?? null,
    me: self?.email ?? null, declined: self?.responseStatus === 'declined' ? 1 : 0, taskId: e.extendedProperties?.private?.[TASK_PROPERTY] ?? null,
    selfStatus: rsvpOf(self?.responseStatus) ?? null, isOrganizer: e.organizer?.self === true || self?.organizer === true ? 1 : 0,
    updated: e.updated ? Date.parse(e.updated) || null : null }
}

/**
 * One calendar's changes since its syncToken, or the whole of it (from FULL_SYNC_PAST_MS back) without one. Applied and
 * the new token kept in one transaction, after the last page: a run cut short leaves the old token, so nothing is skipped.
 * singleEvents stays the same on every read, as Google asks, so a series comes as its occurrences.
 */
export async function syncCalendar(db: DatabaseSync, api: CalendarApi, calendarId: string, now: number): Promise<{ changed: number; blocks: TaskBlockChange[] }> {
  const token = (db.prepare('SELECT sync_token FROM google_calendar_state WHERE calendar_id = ?').get(calendarId) as { sync_token: string | null } | undefined)?.sync_token ?? null
  try {
    return await readCalendar(db, api, calendarId, token, now)
  } catch (e) {
    if (!(e instanceof GoneError) || !token) throw e
    // 410 Gone: the token is no good any more; this calendar's copy is wiped and read whole again
    db.prepare('UPDATE google_calendar_state SET sync_token = NULL WHERE calendar_id = ?').run(calendarId)
    return readCalendar(db, api, calendarId, null, now, true)
  }
}

async function readCalendar(db: DatabaseSync, api: CalendarApi, calendarId: string, token: string | null, now: number, wipe = !token) {
  const events: GEvent[] = []
  let page: string | undefined, next: string | undefined
  for (let n = 0; ; n++) {
    if (n >= MAX_PAGES) throw new GoogleApiError(0, `${calendarId}: too many events to read`)
    const q = new URLSearchParams({ singleEvents: 'true', maxResults: '2500' })
    if (token) q.set('syncToken', token); else q.set('timeMin', new Date(now - FULL_SYNC_PAST_MS).toISOString())
    if (page) q.set('pageToken', page)
    const r = await api(`/calendars/${enc(calendarId)}/events?${q}`)
    if (!r.ok) await failed(r, calendarId)
    const body = await r.json() as { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string }
    events.push(...(body.items ?? []).filter((e) => e && typeof e.id === 'string'))
    if ((page = body.nextPageToken)) continue
    next = body.nextSyncToken
    break
  }
  const blocks: TaskBlockChange[] = []
  let changed = 0
  db.exec('BEGIN')
  try {
    if (wipe) db.prepare('DELETE FROM google_calendar_events WHERE calendar_id = ?').run(calendarId)
    const gone = db.prepare('DELETE FROM google_calendar_events WHERE calendar_id = ? AND event_id = ? RETURNING task_id')
    const up = db.prepare(`INSERT OR REPLACE INTO google_calendar_events (calendar_id, event_id, ical_uid, recurring_event_id, recurrence_start_utc, title, start_at, end_at,
      all_day, transparency, attendees, url, location, description, me, declined, task_id, updated_at, self_status, is_organizer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    for (const e of events) {
      const row = e.status === 'cancelled' ? undefined : rowOf(calendarId, e)
      if (!row) {
        // a cancelled event (on an incremental read often only its id and status): gone here, and a task's block with it
        const was = gone.get(calendarId, e.id) as { task_id: string | null } | undefined
        const taskId = e.extendedProperties?.private?.[TASK_PROPERTY] ?? was?.task_id
        if (was) changed++
        if (taskId && e.status === 'cancelled') blocks.push({ taskId, eventId: e.id, calendarId, block: null })
        continue
      }
      up.run(row.calendarId, row.eventId, row.icalUid, row.recurringEventId, row.recurrenceStartUtc, row.title, row.start, row.end, row.allDay ? 1 : 0,
        row.transparency, row.attendees, row.url, row.location, row.description, row.me, row.declined, row.taskId, row.updated, row.selfStatus, row.isOrganizer)
      changed++
      if (row.taskId) blocks.push({ taskId: row.taskId, eventId: e.id, calendarId, block: { start: row.start, end: row.end, ...(e.start?.timeZone ? { tz: e.start.timeZone } : {}) } })
    }
    db.prepare('UPDATE google_calendar_state SET sync_token = ?, synced_at = ? WHERE calendar_id = ?').run(next ?? null, now, calendarId)
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  return { changed, blocks }
}

/** every calendar in the list, one after the other; one that fails doesn't stop the rest (its error comes back) */
export async function syncAll(db: DatabaseSync, api: CalendarApi, now: number): Promise<SyncResult & { email: string | null; errors: string[] }> {
  const { email, ids } = await syncCalendarList(db, api)
  const blocks: TaskBlockChange[] = [], errors: string[] = []
  let changed = 0
  for (const id of ids) {
    try { const r = await syncCalendar(db, api, id, now); changed += r.changed; blocks.push(...r.blocks) } catch (e) { errors.push(e instanceof Error ? e.message : String(e)) }
  }
  return { email, calendars: ids.length, changed, blocks, errors }
}

/** A task's block as Google keeps it: "Busy" (opaque), tagged with the task's id so a sync finds its way back */
export function taskBlockBody(task: { id: string; text: string; scheduledStart: number; scheduledEnd: number; scheduledTz?: string }) {
  const at = (ms: number) => ({ dateTime: new Date(ms).toISOString(), ...(task.scheduledTz ? { timeZone: task.scheduledTz } : {}) })
  return { summary: task.text.slice(0, 1000), start: at(task.scheduledStart), end: at(task.scheduledEnd), transparency: 'opaque',
    extendedProperties: { private: { [TASK_PROPERTY]: task.id } } }
}

/** creates the block, or patches the one there (a block deleted in Google meanwhile is made again); the event as saved */
export async function upsertTaskBlock(db: DatabaseSync, api: CalendarApi, calendarId: string,
  task: { id: string; text: string; scheduledStart: number; scheduledEnd: number; scheduledTz?: string; googleEventId?: string; googleCalendarId?: string }): Promise<{ eventId: string; calendarId: string }> {
  const body = taskBlockBody(task)
  let r: Response | undefined
  // a block on another calendar than the one asked for: moved by deleting it there
  if (task.googleEventId && task.googleCalendarId && task.googleCalendarId !== calendarId) await deleteTaskBlock(db, api, task.googleCalendarId, task.googleEventId)
  else if (task.googleEventId) {
    r = await api(`/calendars/${enc(calendarId)}/events/${enc(task.googleEventId)}`, { method: 'PATCH', body })
    if (r.status === 404 || r.status === 410) r = undefined
    else if (!r.ok) await failed(r, 'update the block')
  }
  if (!r) {
    r = await api(`/calendars/${enc(calendarId)}/events`, { method: 'POST', body })
    if (!r.ok) await failed(r, 'add the block')
  }
  const saved = await r.json() as GEvent
  keepSaved(db, calendarId, saved)
  return { eventId: saved.id, calendarId }
}

/** an event as Google saved it, kept here at once so the calendar shows it before the next sync; that sync then finds the same and changes nothing */
function keepSaved(db: DatabaseSync, calendarId: string, saved: GEvent) {
  const row = rowOf(calendarId, saved)
  if (row) db.prepare(`INSERT OR REPLACE INTO google_calendar_events (calendar_id, event_id, ical_uid, recurring_event_id, recurrence_start_utc, title, start_at, end_at,
      all_day, transparency, attendees, url, location, description, me, declined, task_id, updated_at, self_status, is_organizer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(row.calendarId, row.eventId, row.icalUid, row.recurringEventId, row.recurrenceStartUtc, row.title, row.start, row.end, row.allDay ? 1 : 0,
      row.transparency, row.attendees, row.url, row.location, row.description, row.me, row.declined, row.taskId, row.updated, row.selfStatus, row.isOrganizer)
}

/** what the window may change of an event (times in ms); left out: kept as it is */
export type EventChange = { title?: string; start?: number; end?: number; location?: string }

/** PATCHes one event with what changed and keeps Google's answer here; null when Google has no such event any more */
export async function patchEvent(db: DatabaseSync, api: CalendarApi, calendarId: string, eventId: string, change: EventChange): Promise<GEvent | null> {
  const at = (ms: number) => ({ dateTime: new Date(ms).toISOString() })
  const body = { ...(change.title !== undefined ? { summary: change.title } : {}), ...(change.location !== undefined ? { location: change.location } : {}),
    ...(change.start !== undefined ? { start: at(change.start) } : {}), ...(change.end !== undefined ? { end: at(change.end) } : {}) }
  const r = await api(`/calendars/${enc(calendarId)}/events/${enc(eventId)}`, { method: 'PATCH', body })
  if (r.status === 404 || r.status === 410) return null
  if (!r.ok) await failed(r, 'update the event')
  const saved = await r.json() as GEvent
  keepSaved(db, calendarId, saved)
  return saved
}

/** deletes the block; one gone already is fine */
export async function deleteTaskBlock(db: DatabaseSync, api: CalendarApi, calendarId: string, eventId: string) {
  const r = await api(`/calendars/${enc(calendarId)}/events/${enc(eventId)}`, { method: 'DELETE' })
  if (!r.ok && r.status !== 404 && r.status !== 410) await failed(r, 'remove the block')
  db.prepare('DELETE FROM google_calendar_events WHERE calendar_id = ? AND event_id = ?').run(calendarId, eventId)
}

export const writableRole = (role: unknown) => role === 'owner' || role === 'writer'

/** calendar ids and event ids in Yogurt's calendar views: prefixed, so they never meet a Mac calendar's or a link's */
export const GOOGLE_PREFIX = 'google:'
export const localCalendarId = (calendarId: string) => GOOGLE_PREFIX + calendarId
export const googleCalendarIdOf = (localId: string) => (localId.startsWith(GOOGLE_PREFIX) ? localId.slice(GOOGLE_PREFIX.length) : null)
/** an event's Yogurt id ("google:<calendar>/<event>") back to Google's two; the event id never holds a slash, a calendar's might */
export function googleEventOf(localId: string): { calendarId: string; eventId: string } | null {
  const rest = googleCalendarIdOf(localId), cut = rest?.lastIndexOf('/') ?? -1
  return rest && cut > 0 && cut < rest.length - 1 ? { calendarId: rest.slice(0, cut), eventId: rest.slice(cut + 1) } : null
}

/** the calendars, as calendar.ts lists the Mac's (CalendarSource) */
export function cachedCalendars(db: DatabaseSync) {
  return (db.prepare('SELECT calendar_id, summary, color FROM google_calendar_state ORDER BY is_primary DESC, summary').all() as Array<{ calendar_id: string; summary: string; color: string | null }>)
    .map((c) => ({ id: localCalendarId(c.calendar_id), name: c.summary, source: 'Google', ...(c.color ? { color: c.color } : {}) }))
}

/**
 * The cached timed events overlapping from–to (all-day ones are left out, as the Mac helper and calendar links leave
 * them out) in the Mac helper's raw shape (calendar.ts parseEvents reads them), so the
 * calendar's own filtering, colours and dedupe apply. externalId is the iCalUID, as EventKit gives a Google event's,
 * so a calendar both in Apple Calendar and connected here shows once.
 */
export function cachedEvents(db: DatabaseSync, fromMs: number, toMs: number, hidden: string[] = [], canWrite = false) {
  const rows = db.prepare(`SELECT e.*, s.summary, s.access_role FROM google_calendar_events e JOIN google_calendar_state s ON s.calendar_id = e.calendar_id
    WHERE e.start_at < ? AND e.end_at > ? AND e.all_day = 0 ORDER BY e.start_at`).all(toMs, fromMs) as Array<Record<string, string | number | null>>
  return rows.filter((r) => !hidden.includes(localCalendarId(String(r.calendar_id)))).map((r) => {
    let attendees: unknown = []
    try { attendees = JSON.parse(String(r.attendees)) } catch { /* left empty */ }
    return {
      id: `${GOOGLE_PREFIX}${r.calendar_id}/${r.event_id}`, externalId: r.ical_uid == null ? null : String(r.ical_uid), title: String(r.title ?? ''),
      start: new Date(Number(r.start_at)).toISOString(), end: new Date(Number(r.end_at)).toISOString(), attendees, url: r.url, location: r.location, notes: r.description,
      calendarId: localCalendarId(String(r.calendar_id)), calendar: String(r.summary), calendarSource: 'Google', me: r.me,
      ...(Number(r.declined) === 1 ? { declined: true } : {}),
      ...(r.self_status == null ? {} : { selfStatus: String(r.self_status) }), ...(Number(r.is_organizer) === 1 ? { isOrganizer: true } : {}),
      ...(r.ical_uid == null ? {} : { icalUid: String(r.ical_uid) }), ...(r.recurrence_start_utc == null ? {} : { recurrenceStartUtc: Number(r.recurrence_start_utc) }),
      ...(r.task_id == null ? {} : { taskId: String(r.task_id) }),
      // the person may change it here: connected with write access, on a calendar of theirs or one they may write to
      ...(canWrite && writableRole(r.access_role) ? { editable: true } : {}),
    }
  })
}

/** disconnecting: nothing of the account stays */
export function clearGoogleCalendar(db: DatabaseSync) {
  db.exec(`DELETE FROM google_calendar_events; DELETE FROM google_calendar_state;
    UPDATE meeting_tasks SET google_event_id = NULL, google_calendar_id = NULL WHERE google_event_id IS NOT NULL;`)
}
