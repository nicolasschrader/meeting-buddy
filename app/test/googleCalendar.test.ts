import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { calendars, eventMeta, parseEvents, setCalendarSelection, setGoogleCalendarSource, setHelper, upcoming } from '../src/main/calendar'
import { applyTaskBlocks, createGoogleCalendar } from '../src/main/googleCalendar'
import { authorizeUrl, callbackOf, challengeOf, connectGoogle, pkcePair, refreshGoogle, SCOPE_READ, SCOPE_WRITE, TOKEN_URL } from '../src/main/googleCalendar/oauth'
import { cachedEvents, googleCalendarTables, syncCalendar, TASK_PROPERTY } from '../src/main/googleCalendar/sync'
import { loadSettings, updateSettings } from '../src/main/settings'
import { resolvePeople } from '../src/main/people'
import { openStore, type Store } from '../src/main/store'
import { cleanBlock, scheduleTask } from '../src/main/tasks'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const CAL = 'me@example.com'

/** Google, as far as Yogurt talks to it: tokens, the calendar list and one calendar's events with sync tokens */
function fakeGoogle() {
  const events = new Map<string, Record<string, unknown>>()
  const log: Array<{ method: string; url: URL; body?: string }> = []
  let version = 0, changedSince = new Map<string, number>(), expireTokens = false, nextId = 1, forbidden = false
  const touch = (id: string) => changedSince.set(id, ++version)
  const request = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? 'GET', body = init.body == null ? undefined : String(init.body)
    log.push({ method, url, body })
    if (url.href === TOKEN_URL) {
      const form = new URLSearchParams(body)
      if (form.get('grant_type') === 'authorization_code') return json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 3600, scope: `${SCOPE_READ} ${SCOPE_WRITE}`, token_type: 'Bearer' })
      if (form.get('refresh_token') === 'revoked') return json({ error: 'invalid_grant' }, 400)
      return json({ access_token: 'at2', expires_in: 3600, token_type: 'Bearer' })
    }
    if (url.href.startsWith('https://oauth2.googleapis.com/revoke')) return new Response('', { status: 200 })
    const path = url.pathname.replace('/calendar/v3', '')
    if (path === '/users/me/calendarList') return json({ items: [{ id: CAL, summary: 'Me', backgroundColor: '#0b8043', accessRole: 'owner', primary: true }] })
    const base = `/calendars/${encodeURIComponent(CAL)}/events`
    if (path === base && method === 'GET') {
      const token = url.searchParams.get('syncToken')
      if (token && expireTokens) { expireTokens = false; return json({ error: { message: 'Gone' } }, 410) }
      const since = token ? Number(token.slice(1)) : -1
      const items = [...events.values()].filter((e) => (since < 0 ? e.status !== 'cancelled' : (changedSince.get(String(e.id)) ?? 0) > since))
      // two pages on a full read: the token only on the last
      if (!token && !url.searchParams.get('pageToken') && items.length > 1) return json({ items: items.slice(0, 1), nextPageToken: 'p2' })
      return json({ items: !token && url.searchParams.get('pageToken') ? items.slice(1) : items, nextSyncToken: `v${version}` })
    }
    if (path === base && method === 'POST') {
      const e = { ...JSON.parse(body!), id: `blk${nextId++}`, iCalUID: `blk@google.com`, status: 'confirmed' }
      events.set(e.id, e); touch(e.id)
      return json(e)
    }
    const one = path.startsWith(base + '/') ? decodeURIComponent(path.slice(base.length + 1)) : undefined
    if (one && method === 'PATCH') {
      const was = events.get(one)
      if (was && forbidden) return json({ error: { message: 'Forbidden' } }, 403)
      if (!was || was.status === 'cancelled') return json({ error: { message: 'Not Found' } }, 404)
      const e = { ...was, ...JSON.parse(body!) }; events.set(one, e); touch(one)
      return json(e)
    }
    if (one && method === 'DELETE') { const was = events.get(one); if (was) { events.set(one, { id: one, status: 'cancelled' }); touch(one) }; return new Response(null, { status: was ? 204 : 404 }) }
    return json({ error: { message: 'unexpected ' + method + ' ' + path } }, 500)
  }) as typeof fetch
  return { events, log, request, touch, expire: () => { expireTokens = true }, reset: () => { changedSince = new Map(); version = 0 }, forbidWrites: () => { forbidden = true } }
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'mb-gcal-'))
  const store: Store = openStore(join(dir, 'yogurt.db'))
  const settingsFile = join(dir, 'settings.json')
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  const g = fakeGoogle()
  const told: string[][] = []
  let eventsChanged = 0
  const google = createGoogleCalendar({ db: store.db, store, settingsFile, seal: (p) => `sealed:${Buffer.from(p).toString('base64')}`,
    open: (s) => Buffer.from(s.slice('sealed:'.length), 'base64').toString(), request: g.request,
    // the "browser": follows Google's redirect to the loopback port with a code
    openExternal: async (href) => { const u = new URL(href); await fetch(`${u.searchParams.get('redirect_uri')}/?state=${u.searchParams.get('state')}&code=c0de`) },
    tasksChanged: (ids) => told.push(ids), eventsChanged: () => { eventsChanged++ }, notify: () => {} })
  cleanup.push(() => google.stop(), () => setGoogleCalendarSource(null))
  return { store, settingsFile, g, google, told, eventsChanged: () => eventsChanged }
}

describe('OAuth', () => {
  it('makes an S256 PKCE pair (RFC 7636 appendix B)', () => {
    expect(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    const { verifier, challenge } = pkcePair()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(challenge).toBe(challengeOf(verifier))
  })

  it('asks for calendar scopes only, offline, with S256', () => {
    const url = new URL(authorizeUrl({ clientId: 'cid', redirectUri: 'http://127.0.0.1:5000', state: 's', challenge: 'c', write: true }))
    expect(url.searchParams.get('scope')!.split(' ')).toEqual([SCOPE_READ, SCOPE_WRITE])
    expect(url.searchParams.get('scope')).not.toMatch(/mail/i)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ code_challenge_method: 'S256', access_type: 'offline', response_type: 'code' })
    expect(new URL(authorizeUrl({ clientId: 'cid', redirectUri: 'x:', state: 's', challenge: 'c', write: false })).searchParams.get('scope')).toBe(SCOPE_READ)
  })

  it('takes the code only from this attempt\'s address and state', () => {
    expect(callbackOf('http://127.0.0.1:5000', 'st', '/?state=st&code=abc', '127.0.0.1:5000')).toEqual({ code: 'abc', error: null })
    expect(callbackOf('http://127.0.0.1:5000', 'st', '/?state=other&code=abc', '127.0.0.1:5000')).toBeUndefined()
    expect(callbackOf('http://127.0.0.1:5000', 'st', '/?state=st&code=abc', 'evil.test:5000')).toBeUndefined()
  })

  it('trades the code with its verifier on a real loopback port', async () => {
    const g = fakeGoogle()
    let challenge = ''
    const t = await connectGoogle({ client: { clientId: 'cid', clientSecret: 'shh' }, write: true, request: g.request,
      open: async (href) => { const u = new URL(href); challenge = u.searchParams.get('code_challenge')!; await fetch(`${u.searchParams.get('redirect_uri')}/?state=${u.searchParams.get('state')}&code=c0de`) } })
    expect(t).toMatchObject({ access: 'at1', refresh: 'rt1' })
    const form = new URLSearchParams(g.log.find((r) => r.url.href === TOKEN_URL)!.body)
    expect(form.get('code')).toBe('c0de')
    expect(form.get('client_secret')).toBe('shh')
    expect(challengeOf(form.get('code_verifier')!)).toBe(challenge)
    expect(form.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  })

  it('refreshes, keeping the refresh token and scope Google leaves out', async () => {
    const g = fakeGoogle()
    const t = await refreshGoogle(g.request, { clientId: 'cid' }, { access: 'old', refresh: 'rt1', expires: 0, scope: SCOPE_READ }, () => 1000)
    expect(t).toEqual({ access: 'at2', refresh: 'rt1', expires: 1000 + 3600_000, scope: SCOPE_READ })
    await expect(refreshGoogle(g.request, { clientId: 'cid' }, { access: 'x', refresh: 'revoked', expires: 0, scope: '' })).rejects.toMatchObject({ reconnect: true })
  })
})

describe('the connection', () => {
  it('connects, seals the tokens, never shows them, and refreshes an expired one before a request', async () => {
    const { google, settingsFile, g } = setup()
    expect(google.status()).toMatchObject({ connected: false, hasClientId: false, calendarsCount: 0 })
    expect((await google.connect()).connected).toBe(false)
    google.configure({ clientId: 'cid.apps.googleusercontent.com', clientSecret: 'secret' })
    const s = await google.connect({ write: true })
    expect(s).toMatchObject({ connected: true, writeEnabled: true, email: CAL, calendarsCount: 1, hasClientId: true })
    expect(JSON.stringify(s)).not.toMatch(/at1|rt1|secret/)
    const saved = JSON.stringify(loadSettings(settingsFile))
    expect(saved).not.toMatch(/"at1"|rt1|"secret"/)
    // expired: the next request refreshes first
    const stored = JSON.parse(Buffer.from(loadSettings(settingsFile).googleCalendar!.tokens!.slice(7), 'base64').toString())
    expect(stored.refresh).toBe('rt1')
    g.log.length = 0
    const expired = { ...stored, expires: 0 }
    updateSettings(settingsFile, { googleCalendar: { ...loadSettings(settingsFile).googleCalendar, tokens: `sealed:${Buffer.from(JSON.stringify(expired)).toString('base64')}` } })
    await google.syncNow()
    expect(g.log[0].url.href).toBe(TOKEN_URL)
    expect(google.status().connected).toBe(true)
  })

  it('disconnects: tokens, the calendar copy and task links are gone', async () => {
    const { google, store } = setup()
    google.configure({ clientId: 'cid' })
    await google.connect({ write: true })
    const t = store.createTask({ text: 'Block me' })
    await scheduleTask(store, google, t.id, cleanBlock({ start: Date.now() + 3600_000, end: Date.now() + 7200_000, syncToGoogle: true })!)
    expect(store.task(t.id)?.googleEventId).toBeTruthy()
    const s = await google.disconnect()
    expect(s).toMatchObject({ connected: false, calendarsCount: 0 })
    expect(store.task(t.id)).not.toHaveProperty('googleEventId')
    expect(store.db.prepare('SELECT count(*) AS n FROM google_calendar_events').get()).toEqual({ n: 0 })
  })
})

describe('incremental sync', () => {
  const now = Date.parse('2026-12-14T09:00:00Z')
  const meeting = { id: 'rec_20261215', status: 'confirmed', summary: 'Weekly', iCalUID: 'weekly@google.com', recurringEventId: 'rec',
    originalStartTime: { dateTime: '2026-12-15T10:00:00Z' }, start: { dateTime: '2026-12-15T10:30:00Z' }, end: { dateTime: '2026-12-15T11:00:00Z' },
    hangoutLink: 'https://meet.google.com/abc-defg-hij', attendees: [{ email: CAL, self: true, responseStatus: 'accepted' }, { email: 'ann@acme.com', displayName: 'Ann' }] }
  const allDay = { id: 'off', status: 'confirmed', summary: 'Holiday', iCalUID: 'off@google.com', start: { date: '2026-12-24' }, end: { date: '2026-12-25' } }

  async function connected() {
    const s = setup()
    s.g.events.set(meeting.id, meeting); s.g.touch(meeting.id)
    s.g.events.set(allDay.id, allDay); s.g.touch(allDay.id)
    s.google.configure({ clientId: 'cid' })
    await s.google.connect({ write: true })
    return s
  }

  it('reads the whole calendar page by page, keeping iCalUID and the occurrence\'s series start', async () => {
    const { store, g } = await connected()
    const full = g.log.filter((r) => r.url.pathname.endsWith('/events'))
    expect(full.map((r) => r.url.searchParams.has('timeMin'))).toEqual([true, true])
    expect(full.every((r) => r.url.searchParams.get('singleEvents') === 'true' && !r.url.searchParams.has('syncToken'))).toBe(true)
    const row = store.db.prepare('SELECT * FROM google_calendar_events WHERE event_id = ?').get(meeting.id) as Record<string, unknown>
    expect(row).toMatchObject({ ical_uid: 'weekly@google.com', recurring_event_id: 'rec', recurrence_start_utc: Date.parse('2026-12-15T10:00:00Z'), url: 'https://meet.google.com/abc-defg-hij', me: CAL })
    const [e] = cachedEvents(store.db, Date.parse('2026-12-15T00:00:00Z'), Date.parse('2026-12-16T00:00:00Z'))
    expect(e).toMatchObject({ externalId: 'weekly@google.com', icalUid: 'weekly@google.com', recurrenceStartUtc: Date.parse('2026-12-15T10:00:00Z'), calendarId: `google:${CAL}`, attendees: [{ name: 'Ann', email: 'ann@acme.com' }] })
    const holiday = store.db.prepare('SELECT start_at, all_day FROM google_calendar_events WHERE event_id = ?').get('off') as Record<string, number>
    expect(holiday).toEqual({ start_at: new Date(2026, 11, 24).getTime(), all_day: 1 })
    // kept, but never shown as a meeting: the Mac helper and calendar links leave all-day events out too
    expect(cachedEvents(store.db, new Date(2026, 11, 24).getTime(), new Date(2026, 11, 25).getTime())).toEqual([])
  })

  it('then asks only for changes with the sync token; a cancelled event goes', async () => {
    const { store, g, google } = await connected()
    g.events.set(allDay.id, { id: allDay.id, status: 'cancelled' }); g.touch(allDay.id)
    g.log.length = 0
    await google.syncNow()
    const reads = g.log.filter((r) => r.url.pathname.endsWith('/events'))
    expect(reads).toHaveLength(1)
    expect(reads[0].url.searchParams.get('syncToken')).toMatch(/^v\d+$/)
    expect(reads[0].url.searchParams.has('timeMin')).toBe(false)
    expect(store.db.prepare('SELECT event_id FROM google_calendar_events ORDER BY event_id').all()).toEqual([{ event_id: meeting.id }])
  })

  it('on 410 Gone wipes the calendar and reads it whole again', async () => {
    const { store, g } = await connected()
    store.db.prepare("INSERT INTO google_calendar_events (calendar_id, event_id, start_at, end_at) VALUES (?, 'stale', 0, 1)").run(CAL)
    g.expire()
    g.log.length = 0
    const api = (path: string, init: { method?: string; body?: unknown } = {}) => g.request(`https://www.googleapis.com/calendar/v3${path}`, { method: init.method })
    await syncCalendar(store.db, api, CAL, now)
    const reads = g.log.filter((r) => r.url.pathname.endsWith('/events'))
    expect(reads[0].url.searchParams.has('syncToken')).toBe(true)
    expect(reads.slice(1).every((r) => r.url.searchParams.has('timeMin'))).toBe(true)
    expect((store.db.prepare('SELECT event_id FROM google_calendar_events ORDER BY event_id').all() as Array<{ event_id: string }>).map((r) => r.event_id)).toEqual(['off', meeting.id])
    expect((store.db.prepare('SELECT sync_token FROM google_calendar_state').get() as { sync_token: string }).sync_token).toMatch(/^v\d+$/)
  })
})

describe('answers to invites', () => {
  const day = [Date.parse('2026-12-16T00:00:00Z'), Date.parse('2026-12-17T00:00:00Z')] as const
  const at = (h: number) => ({ dateTime: `2026-12-16T${String(h).padStart(2, '0')}:00:00Z` })
  const mine = { id: 'own', status: 'confirmed', summary: 'Planning', iCalUID: 'own@google.com', start: at(9), end: at(10), organizer: { email: CAL, self: true },
    attendees: [{ email: CAL, self: true, organizer: true, responseStatus: 'accepted' }, { email: 'Ann@Acme.com', displayName: 'Ann', responseStatus: 'accepted' },
      { email: 'bo@acme.com', displayName: 'Bo', responseStatus: 'declined' }, { email: 'cy@acme.com', displayName: 'Cy', responseStatus: 'needsAction' },
      { email: 'dee@acme.com', displayName: 'Dee', responseStatus: 'maybe' }, { email: 'room@acme.com', displayName: 'Huddle', resource: true, responseStatus: 'accepted' }] }
  const theirs = { id: 'their', status: 'confirmed', summary: 'Review', iCalUID: 'their@google.com', start: at(11), end: at(12), organizer: { email: 'eve@acme.com' },
    attendees: [{ email: CAL, self: true, responseStatus: 'tentative' }, { email: 'eve@acme.com', displayName: 'Eve', organizer: true, responseStatus: 'accepted' }] }

  async function connected() {
    const s = setup()
    for (const e of [mine, theirs]) { s.g.events.set(e.id, e); s.g.touch(e.id) }
    s.google.configure({ clientId: 'cid' })
    await s.google.connect({ write: true })
    return s
  }

  it('keeps each invitee\'s answer, who organises it and the person\'s own answer, on every calendar surface', async () => {
    const { google, store } = await connected()
    const [own, other] = parseEvents(await google.source.events(...day))
    // as calendar.day and calendar.range give it: names resolved from People first
    expect(eventMeta({ ...own, attendees: resolvePeople(store.db, own.attendees) }).attendees.map((p) => p.status)).toEqual(['accepted', 'declined', 'needsAction', undefined])
    expect(eventMeta(own)).toMatchObject({ selfStatus: 'accepted', isOrganizer: true, attendees: [
      { name: 'Ann', email: 'Ann@Acme.com', status: 'accepted' }, { name: 'Bo', email: 'bo@acme.com', status: 'declined' },
      { name: 'Cy', email: 'cy@acme.com', status: 'needsAction' }, { name: 'Dee', email: 'dee@acme.com' }] })
    // an answer Google doesn't define is left out, never guessed
    expect(eventMeta(own).attendees[3]).not.toHaveProperty('status')
    expect(eventMeta(other)).toMatchObject({ selfStatus: 'tentative', attendees: [{ name: 'Eve', email: 'eve@acme.com', status: 'accepted', organizer: true }] })
    expect(eventMeta(other)).not.toHaveProperty('isOrganizer')
  })

  it('a meeting made from the event keeps only names and addresses', async () => {
    const { google } = await connected()
    const [, other] = parseEvents(await google.source.events(...day))
    expect(other.attendees).toEqual([{ name: 'Eve', email: 'eve@acme.com' }])
  })

  it('a copy kept before answers were read gets the columns and is read whole again on the next sync', () => {
    const db = new DatabaseSync(':memory:')
    cleanup.push(() => db.close())
    googleCalendarTables(db)
    db.exec('ALTER TABLE google_calendar_events DROP COLUMN self_status; ALTER TABLE google_calendar_events DROP COLUMN is_organizer')
    db.prepare("INSERT INTO google_calendar_state (calendar_id, summary, sync_token) VALUES (?, 'Me', 'v9')").run(CAL)
    googleCalendarTables(db)
    const cols = (db.prepare('PRAGMA table_info(google_calendar_events)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['self_status', 'is_organizer']))
    expect(db.prepare('SELECT sync_token FROM google_calendar_state').get()).toEqual({ sync_token: null })
    // once there, a restart keeps the token
    db.prepare("UPDATE google_calendar_state SET sync_token = 'v10'").run()
    googleCalendarTables(db)
    expect(db.prepare('SELECT sync_token FROM google_calendar_state').get()).toEqual({ sync_token: 'v10' })
  })
})

describe('task blocks both ways', () => {
  async function scheduled() {
    const s = setup()
    s.google.configure({ clientId: 'cid' })
    await s.google.connect({ write: true })
    const t = s.store.createTask({ text: 'Write the deck' })
    const start = Date.now() + 86_400_000
    const r = await scheduleTask(s.store, s.google, t.id, cleanBlock({ start, end: start + 3600_000, tz: 'Europe/Berlin', syncToGoogle: true })!)
    return { ...s, t, start, r }
  }

  it('writes a "Busy" event tagged with the task id and keeps its id on the task', async () => {
    const { r, g, t, start } = await scheduled()
    expect(r).toMatchObject({ google: 'synced', task: { googleEventId: 'blk1', googleCalendarId: CAL } })
    const post = g.log.find((x) => x.method === 'POST' && x.url.pathname.endsWith('/events'))!
    expect(JSON.parse(post.body!)).toEqual({ summary: 'Write the deck', transparency: 'opaque', extendedProperties: { private: { [TASK_PROPERTY]: t.id } },
      start: { dateTime: new Date(start).toISOString(), timeZone: 'Europe/Berlin' }, end: { dateTime: new Date(start + 3600_000).toISOString(), timeZone: 'Europe/Berlin' } })
  })

  it('a block moved in Google moves the task; the next sync then changes nothing (no loop)', async () => {
    const { store, g, google, t, start, told } = await scheduled()
    await google.syncNow()
    expect(told).toEqual([])
    const moved = start + 2 * 3600_000
    g.events.set('blk1', { ...g.events.get('blk1')!, start: { dateTime: new Date(moved).toISOString() }, end: { dateTime: new Date(moved + 1800_000).toISOString() } }); g.touch('blk1')
    await new Promise((r) => setTimeout(r, 5))
    await google.syncNow()
    expect(store.task(t.id)).toMatchObject({ scheduledStart: moved, scheduledEnd: moved + 1800_000, scheduledTz: 'Europe/Berlin', googleEventId: 'blk1' })
    expect(told).toEqual([[t.id]])
    const writes = g.log.filter((x) => x.method !== 'GET' && x.url.pathname.includes('/events')).length
    await google.syncNow()
    expect(g.log.filter((x) => x.method !== 'GET' && x.url.pathname.includes('/events')).length).toBe(writes)
    expect(told).toHaveLength(1)
  })

  it('a block deleted in Google clears the task\'s plan', async () => {
    const { store, g, google, t } = await scheduled()
    g.events.set('blk1', { id: 'blk1', status: 'cancelled' }); g.touch('blk1')
    await new Promise((r) => setTimeout(r, 5))
    await google.syncNow()
    expect(store.task(t.id)).not.toHaveProperty('scheduledStart')
    expect(store.task(t.id)).not.toHaveProperty('googleEventId')
  })

  it('ignores a copy of the block, and a sync that read Google before a change made here', () => {
    const s = setup()
    const t = s.store.createTask({ text: 'X' })
    s.store.setTaskSchedule(t.id, { start: 1000, end: 2000 })
    s.store.setTaskGoogleEvent(t.id, { eventId: 'mine', calendarId: CAL })
    expect(applyTaskBlocks(s.store, [{ taskId: t.id, eventId: 'copy', calendarId: CAL, block: { start: 5000, end: 6000 } }])).toEqual([])
    expect(applyTaskBlocks(s.store, [{ taskId: t.id, eventId: 'mine', calendarId: CAL, block: { start: 5000, end: 6000 } }], { readAt: 0 })).toEqual([])
    expect(applyTaskBlocks(s.store, [{ taskId: t.id, eventId: 'mine', calendarId: CAL, block: { start: 5000, end: 6000 } }])).toEqual([t.id])
    expect(s.store.task(t.id)).toMatchObject({ scheduledStart: 5000, scheduledEnd: 6000 })
  })
})

describe('next to Apple Calendar', () => {
  afterEach(() => { setCalendarSelection(() => ({})); setHelper(async () => { throw new Error('no helper') }) })

  it('lists Google\'s calendars with the Mac\'s, shows a meeting in both once, and hides a calendar turned off', async () => {
    const s = setup()
    s.g.events.set('ev1', { id: 'ev1', status: 'confirmed', summary: 'Design review', iCalUID: 'design@google.com', start: { dateTime: '2026-12-15T15:00:00Z' }, end: { dateTime: '2026-12-15T15:30:00Z' } })
    s.g.touch('ev1')
    s.g.events.set('ev2', { id: 'ev2', status: 'confirmed', summary: 'Only in Google', iCalUID: 'only@google.com', start: { dateTime: '2026-12-15T17:00:00Z' }, end: { dateTime: '2026-12-15T17:30:00Z' } })
    s.g.touch('ev2')
    s.google.configure({ clientId: 'cid' })
    await s.google.connect()
    setGoogleCalendarSource(s.google.source)
    const mac = { id: 'apple-1', title: 'Design review', calendarId: 'icloud', externalId: 'design@google.com', start: '2026-12-15T15:00:00Z', end: '2026-12-15T15:30:00Z' }
    setHelper(async (args) => args[0] === 'calendar-status' ? { status: 'granted' } : args[0] === 'calendars' ? [{ id: 'icloud', name: 'Work', source: 'iCloud' }] : [mac])
    expect((await calendars()).map((c) => c.id)).toEqual(['icloud', `google:${CAL}`])
    const events = await upcoming(Date.parse('2026-12-15T00:00:00Z'), Date.parse('2026-12-16T00:00:00Z'))
    expect(events.map((e) => e.title).sort()).toEqual(['Design review', 'Only in Google'])
    expect(events.find((e) => e.title === 'Design review')!.aliases).toEqual(['apple-1'])
    setCalendarSelection(() => ({ hiddenCalendarIds: [`google:${CAL}`] }))
    expect((await upcoming(Date.parse('2026-12-15T00:00:00Z'), Date.parse('2026-12-16T00:00:00Z'))).map((e) => e.id)).toEqual(['apple-1'])
  })
})

describe('editing events', () => {
  const start = Date.parse('2026-12-15T15:00:00Z'), end = Date.parse('2026-12-15T15:30:00Z')
  const day = [Date.parse('2026-12-15T00:00:00Z'), Date.parse('2026-12-16T00:00:00Z')] as const
  const review = { id: 'ev1', status: 'confirmed', summary: 'Design review', iCalUID: 'design@google.com', location: 'Room 1',
    start: { dateTime: new Date(start).toISOString() }, end: { dateTime: new Date(end).toISOString() },
    attendees: [{ email: CAL, self: true, responseStatus: 'accepted' }, { email: 'ann@acme.com', displayName: 'Ann' },
      { email: 'c_188abc@resource.calendar.google.com', displayName: 'Berlin-3-Bigroom (12)' },
      { email: 'room@acme.com', displayName: 'Huddle', resource: true },
      { email: 'vc@acme.com', displayName: 'Berlin-3-Bigroom [Conferencing System]' }] }

  async function connected() {
    const s = setup()
    s.g.events.set(review.id, review); s.g.touch(review.id)
    s.google.configure({ clientId: 'cid' })
    await s.google.connect({ write: true })
    return s
  }
  const id = `google:${CAL}/ev1`

  it('marks events on a calendar the person may write to as editable, and never lists a room as a person', async () => {
    const { google } = await connected()
    const [e] = parseEvents(await google.source.events(...day))
    expect(e).toMatchObject({ id, editable: true, attendees: [{ name: 'Ann', email: 'ann@acme.com' }] })
    // a room already in the copy, or listed by the Mac's own calendar, is left out too
    const mac = parseEvents([{ id: 'apple-1', title: 'Sync', start: '2026-12-15T09:00:00Z', end: '2026-12-15T09:30:00Z', attendees: [{ name: 'Bo', email: 'bo@acme.com' },
      { name: 'Berlin-3-Bigroom (12)', email: 'c_188abc@resource.calendar.google.com' }, { name: 'Bigroom [Conferencing System]', email: null }] }])
    expect(mac[0].attendees).toEqual([{ name: 'Bo', email: 'bo@acme.com' }])
    expect(mac[0]).not.toHaveProperty('editable')
  })

  it('PATCHes only what changed, keeps Google\'s answer here at once and tells the calendar views', async () => {
    const { google, g, store, eventsChanged } = await connected()
    const was = eventsChanged()
    g.log.length = 0
    const moved = start + 3600_000
    expect(await google.updateEvent(id, { title: 'Design review v2', start: moved, end: moved + 2700_000 })).toEqual({ ok: true })
    const patches = g.log.filter((r) => r.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0].url.pathname).toBe(`/calendar/v3/calendars/${encodeURIComponent(CAL)}/events/ev1`)
    expect(JSON.parse(patches[0].body!)).toEqual({ summary: 'Design review v2', start: { dateTime: new Date(moved).toISOString() }, end: { dateTime: new Date(moved + 2700_000).toISOString() } })
    // no sync needed: the copy already has it
    expect(g.log.some((r) => r.method === 'GET' && r.url.pathname.endsWith('/events'))).toBe(false)
    expect(store.db.prepare('SELECT title, start_at, end_at, location FROM google_calendar_events WHERE event_id = ?').get('ev1'))
      .toEqual({ title: 'Design review v2', start_at: moved, end_at: moved + 2700_000, location: 'Room 1' })
    expect(eventsChanged()).toBe(was + 1)
    expect(await google.updateEvent(id, { location: 'Room 2' })).toEqual({ ok: true })
    expect(JSON.parse(g.log.filter((r) => r.method === 'PATCH')[1].body!)).toEqual({ location: 'Room 2' })
  })

  it('refuses a read-only calendar, another source\'s event and a connection without write access, without asking Google', async () => {
    const { google, g, store, eventsChanged, settingsFile } = await connected()
    g.log.length = 0
    const was = eventsChanged()
    expect(await google.updateEvent('apple-1', { start, end })).toEqual({ ok: false, reason: 'read_only' })
    // connected read-only (write unticked at Google's consent)
    const sealed = loadSettings(settingsFile).googleCalendar!.tokens!
    const readOnly = { ...JSON.parse(Buffer.from(sealed.slice(7), 'base64').toString()), scope: SCOPE_READ }
    updateSettings(settingsFile, { googleCalendar: { ...loadSettings(settingsFile).googleCalendar, tokens: `sealed:${Buffer.from(JSON.stringify(readOnly)).toString('base64')}` } })
    expect(await google.updateEvent(id, { start, end })).toEqual({ ok: false, reason: 'read_only' })
    expect(parseEvents(await google.source.events(...day))[0]).not.toHaveProperty('editable')
    updateSettings(settingsFile, { googleCalendar: { ...loadSettings(settingsFile).googleCalendar, tokens: sealed } })
    expect(parseEvents(await google.source.events(...day))[0]).toMatchObject({ editable: true })
    expect(await google.updateEvent(`google:${CAL}`, { start, end })).toEqual({ ok: false, reason: 'read_only' })
    store.db.prepare("UPDATE google_calendar_state SET access_role = 'reader'").run()
    expect(await google.updateEvent(id, { start, end })).toEqual({ ok: false, reason: 'read_only' })
    expect(parseEvents(await google.source.events(...day))[0]).not.toHaveProperty('editable')
    expect(g.log.filter((r) => r.method !== 'GET')).toEqual([])
    expect(eventsChanged()).toBe(was)
  })

  it('an event deleted in Google meanwhile is gone; Google refusing the change is read-only', async () => {
    const { google, g } = await connected()
    g.forbidWrites()
    expect(await google.updateEvent(id, { start, end })).toEqual({ ok: false, reason: 'read_only' })
    g.events.delete('ev1')
    expect(await google.updateEvent(id, { start, end })).toEqual({ ok: false, reason: 'gone' })
  })
})
