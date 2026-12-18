import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { eventMeta, parseEvents, setCalendarLinkSource, setCalendarSelection, setGoogleCalendarSource, setHelper, upcoming } from '../src/main/calendar'
import { loadSettings, setSidebarVisibility, sidebarVisibilitySetting, updateSettings } from '../src/main/settings'
import { todayBrief } from '../src/main/tasks'
import { DEFAULT_SIDEBAR_VISIBILITY, cleanSidebarPatch } from '../src/shared/sidebar'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('real meeting metadata on every calendar surface', () => {
  afterEach(() => { setCalendarLinkSource(null); setGoogleCalendarSource(null); setCalendarSelection(() => ({})) })
  const row = { id: 'e1', title: 'Pricing', start: '2026-12-18T10:00:00Z', end: '2026-12-18T11:00:00Z', calendarId: 'work', calendar: 'Work', calendarSource: 'iCloud',
    location: 'Room 4, Berlin office', url: 'https://zoom.us/j/1?pwd=x', attendees: [{ name: 'Dana', email: 'dana@example.com' }] }

  it('an event carries its calendar, location, join link and attendees, flat; a link-only location is the join link, not a place', () => {
    const [e] = parseEvents([row])
    expect(e.location).toBe('Room 4, Berlin office')
    expect(eventMeta({ ...e, calendar: { ...e.calendar!, color: '#FF0000' } })).toEqual({ calendarId: 'work', calendarName: 'Work', calendarColor: '#FF0000',
      location: 'Room 4, Berlin office', joinUrl: 'https://zoom.us/j/1?pwd=x', attendees: [{ name: 'Dana', email: 'dana@example.com' }] })
    const [linkOnly] = parseEvents([{ ...row, location: 'https://meet.google.com/abc-defg-hij', url: undefined }])
    expect(eventMeta(linkOnly)).toMatchObject({ location: null, joinUrl: 'https://meet.google.com/abc-defg-hij' })
    expect(eventMeta(parseEvents([{ id: 'x', start: row.start, end: row.end }])[0])).toEqual({ calendarId: null, calendarName: null, calendarColor: null, location: null, joinUrl: null, attendees: [] })
  })

  it('Today\'s events carry the same metadata', () => {
    const [e] = parseEvents([row])
    const store = { meetingsWithPeople: () => [], preview: () => '', meetingForEvent: () => undefined, meetingsBetween: () => [], tasks: () => [], dueTasks: () => [] }
    const brief = todayBrief(store as unknown as Parameters<typeof todayBrief>[0], [e], Date.parse('2026-12-18T12:00:00Z'))
    expect(brief.events[0]).toMatchObject({ id: 'e1', calendarId: 'work', calendarName: 'Work', location: 'Room 4, Berlin office', joinUrl: 'https://zoom.us/j/1?pwd=x', attendees: [{ name: 'Dana', email: 'dana@example.com' }] })
  })

  it('a hidden calendar is out whichever source its event came from: the Mac, a link or Google', async () => {
    setHelper(async (args) => args[0] === 'calendar-status' ? { status: 'granted' } : args[0] === 'calendars' ? [] : [row])
    const source = (id: string, title: string) => ({ status: () => 'granted' as const, calendars: async () => [],
      events: async () => [{ id: `${id}|1`, title, start: row.start, end: row.end, attendees: [], calendarId: id, calendar: id }] })
    setCalendarLinkSource(source('link-cal', 'From a link'), { alongside: true })
    setGoogleCalendarSource(source('google-cal', 'From Google'))
    const day = [Date.parse('2026-12-18T00:00:00Z'), Date.parse('2026-12-19T00:00:00Z')] as const
    expect((await upcoming(...day)).map((e) => e.title).sort()).toEqual(['From Google', 'From a link', 'Pricing'])
    setCalendarSelection(() => ({ hiddenCalendarIds: ['work', 'link-cal', 'google-cal'] }))
    expect(await upcoming(...day)).toEqual([])
    expect(await upcoming(...day, 'link-event')).toEqual([])
  })
})

describe('sidebar visibility', () => {
  const file = () => { const d = mkdtempSync(join(tmpdir(), 'mb-sidebar-')); dirs.push(d); return join(d, 'settings.json') }

  it('defaults: Today, Calendar, Notes, Tasks, Meetings and Ask shown; Upcoming, People and Favorites hidden', () => {
    expect(sidebarVisibilitySetting({})).toEqual({ today: true, upcoming: false, calendar: true, notes: true, tasks: true, meetings: true, people: false, ask: true, favorites: false })
    expect(DEFAULT_SIDEBAR_VISIBILITY).toEqual(sidebarVisibilitySetting({}))
  })

  it('saves only the person\'s own choices, item by item, and keeps other settings', () => {
    const f = file()
    updateSettings(f, { theme: 'dark' })
    expect(setSidebarVisibility(f, { people: true, today: false })).toMatchObject({ people: true, today: false, calendar: true, favorites: false })
    expect(setSidebarVisibility(f, { favorites: true })).toMatchObject({ people: true, today: false, favorites: true })
    expect(loadSettings(f)).toEqual({ theme: 'dark', visibleSidebarItems: { people: true, today: false, favorites: true } })
    // unknown pages and non-booleans change nothing
    expect(setSidebarVisibility(f, { settings: false, tasks: 'no' })).toEqual(sidebarVisibilitySetting(loadSettings(f)))
    expect(setSidebarVisibility(f, null).people).toBe(true)
    expect(cleanSidebarPatch(['today'])).toBeUndefined()
    expect(sidebarVisibilitySetting({ visibleSidebarItems: { ask: 'yes' } as never }).ask).toBe(true)
  })
})
