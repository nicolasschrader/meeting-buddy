import type { DatabaseSync } from 'node:sqlite'
import type { GoogleCalendarStatus, MeetingTask } from '../../shared/types'
import { loadSettings, updateSettings } from '../settings'
import type { Store } from '../store'
import { canWrite, connectGoogle, GoogleAuthError, refreshGoogle, revokeGoogle, type GoogleClient, type GoogleTokens } from './oauth'
import { GoogleApiError, API, cachedCalendars, cachedEvents, clearGoogleCalendar, deleteTaskBlock, googleCalendarIdOf, googleEventOf, patchEvent, syncAll, upsertTaskBlock, writableRole, type CalendarApi, type EventChange, type TaskBlockChange } from './sync'

export { googleCalendarTables } from './sync'

/**
 * Google Calendar, connected with OAuth (calendar scopes only) and kept in step every few minutes: its calendars and
 * events join the Mac's and the links in calendar.ts (from the SQLite copy, never the network), and a task's block can
 * be mirrored there as a "Busy" event. Requests to oauth2.googleapis.com and www.googleapis.com only, and only once the
 * person connected. Tokens are sealed with the system keychain and never leave this process. No Electron here.
 */

/** clientSecret and tokens: sealed. The secret of a Google "Desktop app" client is optional for PKCE */
export type GoogleCalendarSettings = { clientId?: string; clientSecret?: string; tokens?: string; email?: string; lastSyncAt?: number; lastError?: string }
export const GOOGLE_SYNC_MS = 5 * 60_000

/**
 * Blocks moved or cancelled in Google, onto their tasks. Only a task whose own event this is follows (never a copy, never
 * an event it was unlinked from), and only when the times differ: nothing is pushed back, so no sync goes round in a loop.
 */
export function applyTaskBlocks(store: Pick<Store, 'task' | 'setTaskSchedule' | 'setTaskGoogleEvent'>, changes: TaskBlockChange[], o: { readAt?: number } = {}): string[] {
  const changed: string[] = []
  for (const c of changes) {
    const task = store.task(c.taskId)
    // readAt: when the sync began reading; a task changed here since is newer than what Google said (its push is queued)
    if (!task || task.googleEventId !== c.eventId || (o.readAt != null && task.updatedAt > o.readAt)) continue
    if (!c.block) {
      store.setTaskSchedule(task.id, null)
      store.setTaskGoogleEvent(task.id, null)
      changed.push(task.id)
      continue
    }
    if (task.scheduledStart === c.block.start && task.scheduledEnd === c.block.end) continue
    store.setTaskSchedule(task.id, { start: c.block.start, end: c.block.end, tz: c.block.tz ?? task.scheduledTz ?? null })
    if (task.googleCalendarId !== c.calendarId) store.setTaskGoogleEvent(task.id, { eventId: c.eventId, calendarId: c.calendarId })
    changed.push(task.id)
  }
  return changed
}

export function createGoogleCalendar(d: {
  db: DatabaseSync
  store: Pick<Store, 'task' | 'setTaskSchedule' | 'setTaskGoogleEvent'>
  settingsFile: string
  seal(plain: string): string
  open(sealed: string): string
  /** the global fetch when left out (tests give their own) */
  request?: typeof fetch
  /** the consent page in the person's browser */
  openExternal(url: string): Promise<unknown>
  /** GOOGLE_CALENDAR_CLIENT_ID: used when Settings has none */
  envClientId?: string
  /** tasks' blocks changed from Google */
  tasksChanged(ids: string[]): void
  /** the events or calendars changed: the calendar views read again */
  eventsChanged(): void
  notify(status: GoogleCalendarStatus): void
  now?(): number
  intervalMs?: number
}) {
  const now = d.now ?? Date.now
  const request = d.request ?? fetch
  const settings = (): GoogleCalendarSettings => loadSettings(d.settingsFile).googleCalendar ?? {}
  const save = (patch: Partial<GoogleCalendarSettings>) => {
    const next: GoogleCalendarSettings = { ...settings(), ...patch }
    for (const k of Object.keys(next) as Array<keyof GoogleCalendarSettings>) if (next[k] === undefined) delete next[k]
    updateSettings(d.settingsFile, { googleCalendar: next })
  }
  const client = (): GoogleClient | null => {
    const s = settings(), clientId = s.clientId || d.envClientId?.trim()
    if (!clientId) return null
    let clientSecret: string | undefined
    if (s.clientSecret && s.clientId) { try { clientSecret = d.open(s.clientSecret) } catch { /* sealed on another Mac: without it */ } }
    return { clientId, ...(clientSecret ? { clientSecret } : {}) }
  }
  const tokens = (): GoogleTokens | null => {
    const sealed = settings().tokens
    if (!sealed) return null
    try { return JSON.parse(d.open(sealed)) as GoogleTokens } catch { return null }
  }
  const keep = (t: GoogleTokens) => save({ tokens: d.seal(JSON.stringify(t)) })
  let syncing: Promise<GoogleCalendarStatus> | null = null, timer: ReturnType<typeof setInterval> | undefined
  let connecting: AbortController | null = null

  const status = (): GoogleCalendarStatus => {
    const s = settings(), t = tokens()
    const calendarsCount = t ? Number((d.db.prepare('SELECT count(*) AS n FROM google_calendar_state').get() as { n: number }).n) : 0
    return { connected: !!t, hasClientId: !!client(), writeEnabled: !!t && canWrite(t.scope), calendarsCount,
      ...(t && s.email ? { email: s.email } : {}), ...(s.lastSyncAt ? { lastSyncAt: s.lastSyncAt } : {}), ...(s.lastError ? { lastError: s.lastError } : {}),
      ...(syncing ? { syncing: true } : {}) }
  }
  const tell = () => d.notify(status())

  /** a token good for a minute more, refreshed when not; a refresh Google refuses for good disconnects */
  let refreshing: Promise<string> | null = null
  const accessToken = (force = false): Promise<string> => {
    const t = tokens(), c = client()
    if (!t || !c) return Promise.reject(new GoogleAuthError('Google Calendar is not connected.', true))
    if (!force && t.expires - 60_000 > now()) return Promise.resolve(t.access)
    return refreshing ??= refreshGoogle(request, c, t, now).then((fresh) => { keep(fresh); return fresh.access }, (e) => {
      if (e instanceof GoogleAuthError && e.reconnect) { save({ tokens: undefined, lastError: e.message }); tell() }
      throw e
    }).finally(() => { refreshing = null })
  }
  const api: CalendarApi = async (path, init = {}) => {
    const go = async (token: string) => request(API + path, { method: init.method ?? 'GET', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) })
    const r = await go(await accessToken())
    // revoked or expired early: one refresh, then the answer as it is
    return r.status === 401 ? go(await accessToken(true)) : r
  }

  /** pushes, deletes and syncs one at a time: a sync never reads a block halfway through being written */
  let queue: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => undefined); return p }

  const once = async () => {
    if (!tokens()) return
    try {
      const readAt = now()
      const r = await syncAll(d.db, api, readAt)
      const ids = applyTaskBlocks(d.store, r.blocks, { readAt })
      save({ lastSyncAt: now(), lastError: r.errors[0], ...(r.email ? { email: r.email } : {}) })
      if (ids.length) d.tasksChanged(ids)
      d.eventsChanged()
    } catch (e) {
      save({ lastError: (e instanceof Error ? e.message : String(e)).slice(0, 300) })
    }
  }
  const syncNow = (): Promise<GoogleCalendarStatus> => {
    if (syncing) return syncing
    syncing = exclusive(async () => { tell(); await once(); return status() }).finally(() => { syncing = null; tell() })
    return syncing
  }

  /** the calendars that may take a block: the person's own or ones they can write to */
  const writable = (calendarId: string) => {
    const r = d.db.prepare('SELECT access_role FROM google_calendar_state WHERE calendar_id = ?').get(calendarId) as { access_role: string | null } | undefined
    return !!r && writableRole(r.access_role)
  }
  const writeAccess = () => { const t = tokens(); return !!t && canWrite(t.scope) }
  const primary = () => (d.db.prepare('SELECT calendar_id FROM google_calendar_state WHERE is_primary = 1').get() as { calendar_id: string } | undefined)?.calendar_id ?? null

  return {
    status,
    /** calendar.ts's source: what is kept here, never a request */
    source: {
      status: (): 'granted' | 'notDetermined' => (tokens() ? 'granted' : 'notDetermined'),
      calendars: async () => cachedCalendars(d.db),
      events: async (fromMs: number, toMs: number, _unavailable?: string[], hidden: string[] = []) => cachedEvents(d.db, fromMs, toMs, hidden, writeAccess()),
    },
    configure(o: { clientId: string; clientSecret?: string }): GoogleCalendarStatus {
      const clientId = o.clientId.trim()
      const changed = clientId !== settings().clientId
      let secret = changed ? undefined : settings().clientSecret, sealError: string | undefined
      if (o.clientSecret?.trim()) { try { secret = d.seal(o.clientSecret.trim()) } catch (e) { sealError = e instanceof Error ? e.message : String(e) } }
      // a new client can't use the old one's tokens
      save({ clientId: clientId || undefined, clientSecret: secret, ...(changed ? { tokens: undefined, email: undefined } : {}), ...(sealError ? { lastError: sealError } : {}) })
      if (changed) { clearGoogleCalendar(d.db); d.eventsChanged() }
      tell()
      return status()
    },
    async connect(o: { write?: boolean } = {}): Promise<GoogleCalendarStatus> {
      const c = client()
      if (!c) { save({ lastError: 'Add the client ID of a Google Cloud "Desktop app" OAuth client first.' }); return status() }
      connecting?.abort()
      const mine = connecting = new AbortController()
      try {
        const t = await connectGoogle({ client: c, write: o.write === true, open: d.openExternal, request, signal: mine.signal })
        if (!t.refresh) throw new GoogleAuthError('Google gave no lasting access. Remove Meeting Buddy at myaccount.google.com/permissions and connect again.')
        keep(t)
        save({ lastError: undefined })
      } catch (e) {
        if (mine.signal.aborted) return status()
        save({ lastError: (e instanceof Error ? e.message : String(e)).slice(0, 300) })
        tell()
        return status()
      } finally { if (connecting === mine) connecting = null }
      tell()
      return syncNow()
    },
    async disconnect(): Promise<GoogleCalendarStatus> {
      connecting?.abort()
      const t = tokens()
      await exclusive(async () => {
        save({ tokens: undefined, email: undefined, lastError: undefined, lastSyncAt: undefined })
        clearGoogleCalendar(d.db)
      })
      if (t) await revokeGoogle(request, t.refresh ?? t.access)
      d.eventsChanged()
      tell()
      return status()
    },
    syncNow,
    canWrite: writeAccess,
    /**
     * An event moved or edited in the window (its Yogurt id): PATCHed in Google, kept here and the calendars told at once.
     * read_only: not a Google event, connected without write access, or on a calendar the person may only read.
     */
    updateEvent(localId: string, change: EventChange): Promise<UpdateEventResult> {
      const ids = googleEventOf(localId)
      if (!ids || !writeAccess() || !writable(ids.calendarId)) return Promise.resolve({ ok: false, reason: 'read_only' })
      return exclusive(async (): Promise<UpdateEventResult> => {
        try {
          if (!await patchEvent(d.db, api, ids.calendarId, ids.eventId, change)) return { ok: false, reason: 'gone' }
        } catch (e) {
          // 403: Google says this person may not change it (a calendar shared read-only since the last sync)
          return { ok: false, reason: e instanceof GoogleApiError && e.status === 403 ? 'read_only' : 'failed' }
        }
        d.eventsChanged()
        return { ok: true }
      })
    },
    /**
     * The task's block into Google: on calendarId (a Google id or Yogurt's "google:" one), else where it is already,
     * else the primary calendar. Its event and calendar back, to keep on the task.
     */
    pushBlock(task: MeetingTask, calendarId?: string) {
      return exclusive(async () => {
        if (task.scheduledStart == null || task.scheduledEnd == null) throw new Error('The task has no block.')
        const target = (calendarId && (googleCalendarIdOf(calendarId) ?? calendarId)) || task.googleCalendarId || primary()
        if (!target) throw new Error('Google Calendar has not been read yet. Try again in a moment.')
        if (!writable(target)) throw new Error('Meeting Buddy may not add events to that calendar.')
        const r = await upsertTaskBlock(d.db, api, target, { id: task.id, text: task.text, scheduledStart: task.scheduledStart, scheduledEnd: task.scheduledEnd,
          ...(task.scheduledTz ? { scheduledTz: task.scheduledTz } : {}), ...(task.googleEventId ? { googleEventId: task.googleEventId } : {}),
          ...(task.googleCalendarId ? { googleCalendarId: task.googleCalendarId } : {}) })
        d.eventsChanged()
        return r
      })
    },
    removeBlock(calendarId: string, eventId: string) {
      return exclusive(async () => { await deleteTaskBlock(d.db, api, calendarId, eventId); d.eventsChanged() })
    },
    start() {
      if (timer) return
      timer = setInterval(() => { if (tokens()) void syncNow() }, d.intervalMs ?? GOOGLE_SYNC_MS)
      timer.unref?.()
      if (tokens()) void syncNow()
    },
    stop() { if (timer) clearInterval(timer); timer = undefined; connecting?.abort() },
  }
}
export type GoogleCalendar = ReturnType<typeof createGoogleCalendar>
export type UpdateEventResult = { ok: true } | { ok: false; reason: 'read_only' | 'gone' | 'failed' }
