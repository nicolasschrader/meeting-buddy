import { describe, expect, it } from 'vitest'
import { computeDayTimeStats } from '../src/shared/dayTimeStats'

// raw ms from an arbitrary midnight, so the tests read the same in every time zone
const day = Date.UTC(2026, 11, 18), H = 3_600_000, M = 60_000
const at = (h: number, m = 0) => day + h * H + m * M

describe('computeDayTimeStats', () => {
  it('counts overlapping events once and adds separate ones', () => {
    const events = [{ start: at(9), end: at(10) }, { start: at(9, 30), end: at(11) }, { start: at(14), end: at(14, 45) }]
    expect(computeDayTimeStats(events, day, at(7)).bookedMinutes).toBe(120 + 45)
  })

  it('counts an event inside another once', () => {
    expect(computeDayTimeStats([{ start: at(9), end: at(12) }, { start: at(10), end: at(11) }], day, at(7)).bookedMinutes).toBe(180)
  })

  it('clips events reaching into the day before or after, and ignores empty or broken ones', () => {
    const events = [{ start: at(-2), end: at(1) }, { start: at(23), end: at(26) }, { start: at(12), end: at(12) }, { start: at(15), end: at(14) }, { start: NaN, end: at(3) }]
    expect(computeDayTimeStats(events, day, at(7)).bookedMinutes).toBe(60 + 60)
  })

  it('free time before the day starts runs from midnight to 18:00, less what is booked', () => {
    const s = computeDayTimeStats([{ start: at(9), end: at(10) }, { start: at(19), end: at(20) }], day, day - 5 * H)
    expect(s).toEqual({ bookedMinutes: 120, freeMinutesUntilEnd: 18 * 60 - 60, workdayEndHour: 18 })
  })

  it('free time during the day counts only from now, and only the part of an event still ahead', () => {
    // now 13:30, in the middle of 13:00–14:00; 16:00–17:00 later
    const s = computeDayTimeStats([{ start: at(13), end: at(14) }, { start: at(16), end: at(17) }, { start: at(9), end: at(10) }], day, at(13, 30))
    expect(s.freeMinutesUntilEnd).toBe(4.5 * 60 - 30 - 60)
    expect(s.bookedMinutes).toBe(180)
  })

  it('no free time once the workday has ended, and a later end hour moves it', () => {
    const events = [{ start: at(17), end: at(19) }]
    expect(computeDayTimeStats(events, day, at(18)).freeMinutesUntilEnd).toBe(0)
    expect(computeDayTimeStats(events, day, at(21)).freeMinutesUntilEnd).toBe(0)
    expect(computeDayTimeStats(events, day, at(16), 20)).toEqual({ bookedMinutes: 120, freeMinutesUntilEnd: 60 + 60, workdayEndHour: 20 })
  })

  it('an event across 18:00 takes free time only up to 18:00', () => {
    expect(computeDayTimeStats([{ start: at(17, 30), end: at(19) }], day, at(17)).freeMinutesUntilEnd).toBe(30)
  })

  it('no events: nothing booked, all the time until the end hour free', () => {
    expect(computeDayTimeStats([], day, at(8, 15))).toEqual({ bookedMinutes: 0, freeMinutesUntilEnd: 9 * 60 + 45, workdayEndHour: 18 })
  })
})
