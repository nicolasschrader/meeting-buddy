import { execFile, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { t } from '../shared/i18n'
import { helperFile } from '../shared/platform'
import type { Person } from './store'
import type { Settings } from './settings'
import { noteOwnEmail } from './vocab'
import { normalizedEmail, roomAttendee } from '../shared/people'
import type { EventAttendee, EventMeta, RsvpStatus } from '../shared/types'

/** One meeting on the calendar, times in ms */
export type CalEvent = { id: string; title: string; start: number; end: number; attendees: Person[]; url: string | null; calendar?: CalendarSource; aliases?: string[]; ownEmail?: string | null; declined?: boolean; solo?: boolean
  /** where it is, as the calendar says (a room, an address, sometimes a link); left out when it says nothing */
  location?: string | null
  /** Google Calendar: the event's iCalUID, and for one occurrence of a series the start it has in the series (UTC ms) */
  icalUid?: string; recurrenceStartUtc?: number
  /** a task's timeblock (extendedProperties.private.meetingBuddyTaskId): the task, so it is neither planned nor shown twice */
  taskId?: string
  /** the person may move or edit it here (calendar.updateEvent): a Google event on a calendar they own or may write to, connected with write access */
  editable?: boolean
  /** Google Calendar: the person's own answer to the invite, and whether they organise it */
  selfStatus?: RsvpStatus; isOrganizer?: boolean
  /**
   * Google Calendar: each invitee's answer and who organises it, by normalized address. eventMeta puts it on the
   * attendees; kept apart so a meeting made from the event saves only names and addresses
   */
  rsvp?: Record<string, { status?: RsvpStatus; organizer?: true }> }
/** color: the one events are drawn in (the person's own pick when customColor); ownColor: the calendar's own, under a pick */
export type CalendarSource = { id: string; name: string; source: string; color?: string; ownColor?: string; customColor?: true }
export { eventIds, matchesEvent } from '../shared/calendarIdentity'
/** error: the Mac helper failed, so Yogurt can't tell (not the same as access turned off). unsupported: no calendar on this computer (Windows, Linux) */
export type CalendarStatus = 'granted' | 'denied' | 'notDetermined' | 'error' | 'unsupported'

/** yogurt-mac: JSON out, or a readable error */
export type Helper = (args: string[]) => Promise<unknown>

export function helperPath(): string {
  const file = helperFile('system', process.platform)
  const candidates = [
    process.resourcesPath && join(process.resourcesPath, 'bin', file),
    join(__dirname, '../../resources/bin', file),
    join(__dirname, '../../../resources/bin', file),
  ].filter((x): x is string => !!x)
  return candidates.find((c) => existsSync(c)) ?? candidates.at(-1)!
}

/** Runs yogurt-mac and keeps track of the ones still going, so quitting can end them (a question nobody answered waits) */
export function createHelperRunner(path: () => string) {
  const running = new Set<ChildProcess>()
  const run: Helper = (args) => new Promise((resolve, reject) => {
    const child = execFile(path(), args, { timeout: 150_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      running.delete(child)
      if (err) return reject(new Error(stderr.trim() || err.message))
      try { resolve(JSON.parse(stdout)) } catch { reject(new Error('The Mac helper gave an answer Yogurt could not read.')) }
    })
    running.add(child)
  })
  return {
    run,
    running: () => [...running].flatMap((c) => (c.pid ? [c.pid] : [])),
    killAll: () => { for (const c of running) c.kill('SIGKILL'); running.clear() },
  }
}
const real = createHelperRunner(helperPath)
const realHelper: Helper = real.run
/** quitting: no yogurt-mac outlives Yogurt */
export const killAllHelpers = () => real.killAll()

let helper: Helper = realHelper
/** tests and fake mode: talk to a stand-in instead of the Mac helper */
export const setHelper = (h: Helper) => { helper = h }
export const runHelper: Helper = (args) => helper(args)

let status: CalendarStatus = 'notDetermined'
/** what the helper last said; refreshed by upcoming() and refreshCalendarStatus() */
export const calendarStatus = (): CalendarStatus => status

const asStatus = (v: unknown): CalendarStatus => {
  const s = (v as { status?: string } | null)?.status
  return s === 'granted' ? 'granted' : s === 'notDetermined' ? 'notDetermined' : 'denied'
}
let supported = true
/** Windows and Linux have no calendar (capabilities().calendar): the helper is never asked, and nothing shows it */
export const setCalendarSupported = (on: boolean) => { supported = on; if (!on) status = 'unsupported' }

/**
 * Windows and Linux: the calendar comes from calendar links (calendarLink/), which answer what the Mac helper answers
 * here (status, calendars, events in its shape), so the rest of Yogurt never knows the difference. null: the helper.
 */
export type CalendarLinkSource = { status(): 'granted' | 'notDetermined'; calendars(): Promise<CalendarSource[]>; events(fromMs: number, toMs: number, unavailable?: string[], hidden?: string[]): Promise<unknown[]> }
let links: CalendarLinkSource | null = null
/** a Mac: links are added next to the Mac's own calendars (Settings), never instead of them */
let alongside = false
/** a Mac's own calendar access, apart from the links */
let macStatus: CalendarStatus = 'notDetermined'
export const setCalendarLinkSource = (s: CalendarLinkSource | null, o: { alongside?: boolean } = {}) => {
  links = s; alongside = !!s && !!o.alongside
  if (s && !alongside) status = s.status()
}
/** Google Calendar (googleCalendar/), read from its local copy: next to the Mac's own calendars and the links, on every computer */
let google: CalendarLinkSource | null = null
export const setGoogleCalendarSource = (s: CalendarLinkSource | null) => { google = s }
const googleOn = () => google?.status() === 'granted'
/** the links' status, or granted when Google is connected */
const linkStatus = (l: CalendarLinkSource): CalendarStatus => (googleOn() ? 'granted' : l.status())
/** the Mac's own calendar access, apart from any links (Settings shows both) */
export const systemCalendarStatus = (): CalendarStatus => (links && !alongside ? 'unsupported' : macStatus)
/** with links alongside, a connected link (or Google) is a calendar even while the Mac's own one isn't allowed */
const overall = (mac: CalendarStatus): CalendarStatus => (mac !== 'granted' && ((links && links.status() === 'granted') || googleOn()) ? 'granted' : mac)

export async function refreshCalendarStatus(): Promise<CalendarStatus> {
  if (links && !alongside) return status = linkStatus(links)
  if (!supported) macStatus = 'unsupported'
  else try { macStatus = asStatus(await helper(['calendar-status'])) } catch { macStatus = 'error' }
  return status = overall(macStatus)
}
/** Asks once with the system's own prompt */
export async function requestCalendarAccess(): Promise<CalendarStatus> {
  // a link has no prompt: it is connected when one is pasted (Settings or the first run)
  if (links && !alongside) return status = linkStatus(links)
  if (!supported) macStatus = 'unsupported'
  else try { macStatus = asStatus(await helper(['calendar-auth'])) } catch { macStatus = 'error' }
  return status = overall(macStatus)
}

// Links that start a call; anything else in an invite (docs, agendas) is not one
const LINK = /https?:\/\/(?:[\w-]+\.)?(?:zoom\.us|zoomgov\.com|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|facetime\.apple\.com|discord\.gg|around\.co|gotomeeting\.com)\/[^\s<>"')]*/i
export const meetingLink = (text: string | undefined | null): string | null => text?.match(LINK)?.[0] ?? null

const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
const rsvpStatus = (v: unknown): RsvpStatus | undefined => (v === 'accepted' || v === 'declined' || v === 'tentative' || v === 'needsAction' ? v : undefined)
let calendarSelection = (): Pick<Settings, 'hiddenCalendarIds' | 'hideEventsWithoutCallLink' | 'calendarColors'> => ({})
let rememberOwnEmail = (_email: string) => {}
export const setCalendarOwnEmail = (remember: typeof rememberOwnEmail) => { rememberOwnEmail = remember }
export const setCalendarSelection = (read: typeof calendarSelection) => { calendarSelection = read }

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
/** each calendar's own colour as last listed: events carry their calendar's colour without listing the calendars again */
const ownColors = new Map<string, string>()
/** the calendars were listed once: until then events would come without their calendar's colour (Today or the tray read first at launch) */
let colorsListed = false
/** the person's pick for a calendar, else its own colour */
export function withCalendarColor(c: CalendarSource, picks: Record<string, string> = calendarSelection().calendarColors ?? {}): CalendarSource {
  const { color, ownColor: _own, customColor: _custom, ...rest } = c
  const pick = picks[c.id]
  if (!isHexColor(pick)) return { ...rest, ...(color ? { color } : {}) }
  return { ...rest, color: pick, ...(color ? { ownColor: color } : {}), customColor: true }
}
/** events in their calendar's colour (the person's pick first); a calendar with neither stays without one */
export function colorEvents(events: CalEvent[]): CalEvent[] {
  const picks = calendarSelection().calendarColors ?? {}
  return events.map((e) => {
    if (!e.calendar) return e
    const color = isHexColor(picks[e.calendar.id]) ? picks[e.calendar.id] : ownColors.get(e.calendar.id)
    return color ? { ...e, calendar: { ...e.calendar, color } } : e
  })
}

export async function calendars(): Promise<CalendarSource[]> {
  if (await refreshCalendarStatus() !== 'granted') return []
  const own = (list: CalendarSource[]) => {
    colorsListed = true
    for (const c of list) if (isHexColor(c.color)) ownColors.set(c.id, c.color); else ownColors.delete(c.id)
    return list.map((c) => withCalendarColor(c))
  }
  const linked = [...(links ? await links.calendars() : []), ...(googleOn() ? await google!.calendars().catch(() => []) : [])]
  if ((links && !alongside) || macStatus !== 'granted') return own(linked)
  try {
    const raw = await helper(['calendars'])
    if (!Array.isArray(raw)) throw new Error('Invalid calendars')
    return own([...raw.flatMap((r) => r && typeof r === 'object' && str(r.id) && str(r.name)
      ? [{ id: r.id as string, name: r.name as string, source: str(r.source) ?? '', ...(isHexColor(r.color) ? { color: r.color } : {}) }] : []), ...linked])
  } catch { status = 'error'; return own(linked) }
}

export function parseEvents(raw: unknown, hidden: string[] = []): CalEvent[] {
  if (!Array.isArray(raw)) return []
  const groups = new Map<string, CalEvent[]>()
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue
    const id = str(r.id), start = Date.parse(String(r.start)), end = Date.parse(String(r.end))
    // the helper leaves the person using this Mac out of the attendees, and gives their address on its own
    const ownEmail = normalizedEmail(r.me)
    // a meeting shared onto a second calendar comes twice with the same id; once is enough, and the list needs ids to be unique
    if (!id || Number.isNaN(start) || Number.isNaN(end)) continue
    if (ownEmail) { noteOwnEmail(ownEmail); rememberOwnEmail(ownEmail) }
    const attendees = (Array.isArray(r.attendees) ? r.attendees : []).flatMap((a: Record<string, unknown>) => {
      const name = str(a?.name), email = str(a?.email)
      // a meeting room (or its conferencing system) is invited like a person, but never is one
      if (roomAttendee(name, email)) return []
      return name || email ? [{ name: name ?? email!, email }] : []
    }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.email ?? '').localeCompare(b.email ?? ''))
    const rsvp: NonNullable<CalEvent['rsvp']> = {}
    for (const a of Array.isArray(r.attendees) ? r.attendees as Record<string, unknown>[] : []) {
      const email = normalizedEmail(a?.email), status = rsvpStatus(a?.status)
      if (email && (status || a.organizer === true)) rsvp[email] = { ...(status ? { status } : {}), ...(a.organizer === true ? { organizer: true } : {}) }
    }
    const selfStatus = rsvpStatus(r.selfStatus)
    // Server IDs identify copies across calendars; recurring occurrences must keep their own times.
    const identity = str(r.externalId), calendarId = str(r.calendarId)
    const key = identity ? JSON.stringify([identity, start, end]) : id
    const copies = groups.get(key) ?? []
    copies.push({
      id, ...(ownEmail ? { ownEmail } : {}), ...(r.declined === true ? { declined: true } : {}), ...(r.solo === true ? { solo: true } : {}), title: str(r.title) ?? '', start, end, attendees,
      url: meetingLink(str(r.url)) ?? meetingLink(str(r.conference)) ?? meetingLink(str(r.location)) ?? meetingLink(str(r.notes)),
      // a place; a location that is only a link is the call's (url), not where it is
      ...(str(r.location)?.trim() && !/^https?:\/\/\S+$/i.test(str(r.location)!.trim()) ? { location: str(r.location)!.trim().slice(0, 1000) } : {}),
      ...(calendarId ? { calendar: { id: calendarId, name: str(r.calendar) ?? '', source: str(r.calendarSource) ?? '' } } : {}),
      ...(str(r.icalUid) ? { icalUid: r.icalUid as string } : {}), ...(typeof r.recurrenceStartUtc === 'number' ? { recurrenceStartUtc: r.recurrenceStartUtc } : {}),
      ...(str(r.taskId) ? { taskId: r.taskId as string } : {}), ...(r.editable === true ? { editable: true } : {}),
      ...(selfStatus ? { selfStatus } : {}), ...(r.isOrganizer === true ? { isOrganizer: true } : {}), ...(Object.keys(rsvp).length ? { rsvp } : {}),
    })
    groups.set(key, copies)
  }
  return [...groups.values()].flatMap((copies) => {
    const visible = copies.filter((e) => visibleEvent(e, hidden))
    const [event] = visible
    if (!event) return []
    const aliases = [...new Set(copies.map((e) => e.id))].filter((id) => id !== event.id)
    return [{ ...event, ...(aliases.length ? { aliases } : {}), ...(visible.some(copy => copy.declined) ? { declined: true } : {}) }]
  })
}

/** an event on no calendar turned off in Settings (one without a calendar id can't be on one) */
export const visibleEvent = (e: Pick<CalEvent, 'calendar'>, hidden: readonly string[] = []): boolean => !e.calendar || !hidden.includes(e.calendar.id)

/** what every calendar surface says of an event, flat (EventMeta): its calendar, where, the call link and who is invited */
export const eventMeta = (e: CalEvent): EventMeta => ({ calendarId: e.calendar?.id ?? null, calendarName: e.calendar?.name || null, calendarColor: e.calendar?.color ?? null,
  location: e.location ?? null, joinUrl: e.url, attendees: e.attendees.map((p): EventAttendee => {
    const said = e.rsvp?.[normalizedEmail(p.email) ?? '']
    return said ? { ...p, ...said } : p
  }), ...(e.selfStatus ? { selfStatus: e.selfStatus } : {}), ...(e.isOrganizer ? { isOrganizer: true } : {}) })

export type CalendarDiagnostics = {
  source(source: 'eventkit' | 'links', status: CalendarStatus, inWindow: number): void
  event(event: CalEvent, source: 'eventkit' | 'links', excluded: 'hidden-calendar' | 'hidden-no-link' | null): void
}

/** Events between two times. No Calendar access, or a helper that fails: none, never a crash. */
export async function upcoming(fromMs: number, toMs: number, keep?: 'link-event' | ((event: CalEvent) => boolean), unavailable?: string[], { fullRange = false, diagnostics }: { fullRange?: boolean; diagnostics?: CalendarDiagnostics } = {}): Promise<CalEvent[]> {
  if (await refreshCalendarStatus() !== 'granted') {
    diagnostics?.source('eventkit', macStatus, 0)
    diagnostics?.source('links', links?.status() ?? 'notDetermined', 0)
    return []
  }
  try {
    const fromMac = !links || (alongside && macStatus === 'granted')
    const mac = fromMac ? await helper(['events', new Date(fromMs).toISOString(), new Date(toMs).toISOString(), ...(fullRange ? ['--full-range'] : [])]).catch(() => {
      macStatus = 'error'
      status = overall(macStatus)
      return []
    }) : []
    if (alongside && macStatus === 'error' && links?.status() === 'granted') unavailable?.push(t('Calendar'))
    const selection = calendarSelection()
    const linked = [...(links ? await links.events(fromMs, toMs, unavailable, selection.hiddenCalendarIds) : []),
      ...(googleOn() ? await google!.events(fromMs, toMs, unavailable, selection.hiddenCalendarIds).catch(() => []) : [])]
    const raw = [...linked, ...(Array.isArray(mac) ? mac : [])]
    if (diagnostics) {
      const now = Date.now()
      for (const [source, rows, access] of [['eventkit', mac, macStatus], ['links', linked, links?.status() ?? 'notDetermined']] as const) {
        const window = (Array.isArray(rows) ? rows : []).flatMap(row => parseEvents([row])).filter(e => now >= e.start - 180_000 && now < e.start)
        diagnostics.source(source, access, window.length)
        for (const event of window) diagnostics.event(event, source,
          event.calendar && selection.hiddenCalendarIds?.includes(event.calendar.id) ? 'hidden-calendar'
            : selection.hideEventsWithoutCallLink === true && !event.url && keep !== 'link-event' && !keep?.(event) ? 'hidden-no-link' : null)
      }
    }
    if (!colorsListed) await calendars().catch(() => [])
    // hidden calendars are out of every answer, whichever source it came from (read again: one turned off during this read too)
    const events = colorEvents(parseEvents(raw, selection.hiddenCalendarIds)).filter((e) => visibleEvent(e, calendarSelection().hiddenCalendarIds))
    if (keep === 'link-event' || selection.hideEventsWithoutCallLink !== true) return events
    return events.filter(event => event.url !== null || keep?.(event))
  } catch { status = 'error'; return [] }
}
