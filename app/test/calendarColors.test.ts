import { afterEach, describe, expect, it, vi } from 'vitest'
import { calendars, setCalendarSelection, setHelper, upcoming, withCalendarColor } from '../src/main/calendar'
import { createRangeCache } from '../src/main/calendarRange'
import type { Settings } from '../src/main/settings'

const row = (id: string, calendarId: string) => ({ id, title: id, start: '2026-11-03T18:00:00Z', end: '2026-11-03T19:00:00Z', calendarId, calendar: calendarId, calendarSource: 'Example' })
const helper = (rows: unknown[]) => setHelper(async (args) => args[0] === 'calendar-status' ? { status: 'granted' }
  : args[0] === 'calendars' ? [{ id: 'work', name: 'Work', source: 'Example', color: '#3478F6' }, { id: 'home', name: 'Home', source: 'Example' }] : rows)
const from = Date.parse('2026-11-03T00:00:00Z'), to = Date.parse('2026-11-04T00:00:00Z')

describe('calendar colours of the person\'s own', () => {
  afterEach(() => setCalendarSelection(() => ({})))

  it('events read before the calendars were ever listed (a cold launch) still carry their calendar\'s colour', async () => {
    vi.resetModules()
    const fresh = await import('../src/main/calendar')
    fresh.setHelper(async (args) => args[0] === 'calendar-status' ? { status: 'granted' }
      : args[0] === 'calendars' ? [{ id: 'work', name: 'Work', source: 'Example', color: '#3478F6' }] : [row('e1', 'work')])
    fresh.setCalendarSelection(() => ({ hiddenCalendarIds: [] }))
    expect((await fresh.upcoming(from, to)).map((e) => [e.id, e.calendar?.color])).toEqual([['e1', '#3478F6']])
  })

  it('lists the effective colour, whether it is a pick, and the calendar\'s own colour under it', async () => {
    helper([])
    setCalendarSelection(() => ({ calendarColors: { work: '#FF0000', home: '#00AA00' } }))
    const list = await calendars()
    expect(list).toEqual([
      { id: 'work', name: 'Work', source: 'Example', color: '#FF0000', ownColor: '#3478F6', customColor: true },
      { id: 'home', name: 'Home', source: 'Example', color: '#00AA00', customColor: true },
    ])
    setCalendarSelection(() => ({}))
    expect(await calendars()).toEqual([{ id: 'work', name: 'Work', source: 'Example', color: '#3478F6' }, { id: 'home', name: 'Home', source: 'Example' }])
  })

  it('ignores a pick that is not a colour', () => {
    expect(withCalendarColor({ id: 'a', name: 'A', source: '', color: '#123456' }, { a: 'red' })).toEqual({ id: 'a', name: 'A', source: '', color: '#123456' })
  })

  it('draws events in the pick, else their calendar\'s own colour, and none without either', async () => {
    helper([row('e1', 'work'), row('e2', 'home')])
    await calendars()
    setCalendarSelection(() => ({ calendarColors: { home: '#00AA00' } }))
    const events = await upcoming(from, to)
    expect(events.map((e) => [e.id, e.calendar?.color])).toEqual([['e1', '#3478F6'], ['e2', '#00AA00']])
    setCalendarSelection(() => ({}))
    expect((await upcoming(from, to)).map((e) => e.calendar?.color)).toEqual(['#3478F6', undefined])
  })

  it('a calendar turned off or recoloured shows at once once the range cache is cleared', async () => {
    helper([row('e1', 'work'), row('e2', 'home')])
    await calendars()
    let settings: Settings = {}
    setCalendarSelection(() => settings)
    const ranges = createRangeCache(async (a, b) => ({ ok: true, value: await upcoming(a, b) }))
    expect((await ranges.get(from, to)).map((e) => e.id)).toEqual(['e1', 'e2'])
    settings = { hiddenCalendarIds: ['home'], calendarColors: { work: '#111111' } }
    // kept: the same answer until the calendar settings clear it (calendar:set-enabled and calendar:set-color do)
    expect((await ranges.get(from, to)).map((e) => e.id)).toEqual(['e1', 'e2'])
    ranges.clear()
    const after = await ranges.get(from, to)
    expect(after.map((e) => [e.id, e.calendar?.color])).toEqual([['e1', '#111111']])
  })
})
