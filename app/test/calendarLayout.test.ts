import { describe, expect, it } from 'vitest'
import { calendarRange, isAllDay, isoWeek, layoutDay, onDay, startOfDay, snapToEvent, stepAnchor, wallMinutes, MIN_MINUTES } from '../src/shared/calendarLayout'
import { weekStartOf } from '../src/shared/searchQuery'

const day = new Date(2026, 11, 16).getTime() // a Wednesday
const at = (h: number, m = 0, d = 0) => new Date(2026, 11, 16 + d, h, m).getTime()
const ev = (id: string, h1: number, m1: number, h2: number, m2: number) => ({ id, start: at(h1, m1), end: at(h2, m2) })
const lanes = (placed: ReturnType<typeof layoutDay<{ id: string; start: number; end: number }>>) => Object.fromEntries(placed.map(p => [p.item.id, [p.lane, p.lanes]]))

describe('ranges', () => {
  it('a week runs Monday to Sunday', () => {
    const r = calendarRange('week', day)
    expect(r.days).toHaveLength(7)
    expect(new Date(r.from).getDay()).toBe(1)
    expect(r.from).toBe(new Date(2026, 11, 14).getTime())
    expect(r.to).toBe(new Date(2026, 11, 21).getTime())
  })
  it('a week starts on the locale’s first day', () => {
    const sunday = calendarRange('week', day, 7)
    expect(sunday.from).toBe(new Date(2026, 11, 13).getTime())
    expect(new Date(sunday.from).getDay()).toBe(0)
    expect(calendarRange('month', day, 7).from).toBe(new Date(2026, 10, 29).getTime())
    expect(weekStartOf('de-DE')).toBe(1)
    expect(weekStartOf('en-US')).toBe(7)
  })
  it('a month is whole weeks around it', () => {
    const r = calendarRange('month', day)
    expect(r.days.length % 7).toBe(0)
    expect(r.from).toBe(new Date(2026, 10, 30).getTime())
    expect(r.days).toContain(new Date(2026, 11, 31).getTime())
    expect(r.to).toBe(new Date(2027, 0, 4).getTime())
  })
  it('a day is one day, and days step by the calendar', () => {
    expect(calendarRange('day', at(15)).days).toEqual([day])
    expect(stepAnchor('week', day, 1)).toBe(new Date(2026, 11, 23).getTime())
    expect(stepAnchor('month', new Date(2026, 0, 31).getTime(), 1)).toBe(new Date(2026, 1, 1).getTime())
    expect(stepAnchor('day', day, -1)).toBe(new Date(2026, 11, 15).getTime())
  })
  it('names ISO weeks', () => {
    expect(isoWeek(new Date(2026, 11, 12).getTime())).toBe(50)
    expect(isoWeek(new Date(2027, 0, 1).getTime())).toBe(53)
    expect(isoWeek(new Date(2026, 0, 1).getTime())).toBe(1)
  })
})

describe('overlap layout', () => {
  it('gives events that do not overlap the full width', () => {
    expect(lanes(layoutDay([ev('a', 9, 0, 10, 0), ev('b', 10, 0, 11, 0)], day))).toEqual({ a: [0, 1], b: [0, 1] })
  })
  it('puts overlapping events side by side and shares lanes across a cluster', () => {
    const placed = layoutDay([ev('a', 9, 0, 11, 0), ev('b', 9, 30, 10, 0), ev('c', 10, 0, 10, 30), ev('d', 10, 15, 10, 45), ev('e', 13, 0, 14, 0)], day)
    expect(lanes(placed)).toEqual({ a: [0, 3], b: [1, 3], c: [1, 3], d: [2, 3], e: [0, 1] })
    // b has lane 2 free beside it (d starts after b ends): it widens over it; c meets d, so it doesn't
    expect(Object.fromEntries(placed.map(p => [p.item.id, p.span]))).toEqual({ a: 1, b: 2, c: 1, d: 1, e: 1 })
    const a = placed.find(p => p.item.id === 'a')!
    expect([a.top, a.height]).toEqual([540, 120])
  })
  it('draws short events tall enough to read and clips at midnight', () => {
    const [short] = layoutDay([ev('s', 9, 0, 9, 5)], day)
    expect(short.height).toBe(MIN_MINUTES)
    const [late] = layoutDay([{ id: 'l', start: at(23, 30), end: at(1, 0, 1) }], day)
    expect(late.top + late.height).toBe(24 * 60)
    const [early] = layoutDay([{ id: 'e', start: at(22, 0, -1), end: at(1, 0) }], day)
    expect([early.top, early.height]).toEqual([0, 60])
  })
  it('a middle event of a chain widens into the lane its neighbour left', () => {
    // 14:30–15:15, 15:00–16:00, 15:30–16:30: the third reuses lane 0, so the second spans nothing it overlaps
    const placed = layoutDay([ev('x', 14, 30, 15, 15), ev('y', 15, 0, 16, 0), ev('z', 15, 30, 16, 30)], day)
    expect(lanes(placed)).toEqual({ x: [0, 2], y: [1, 2], z: [0, 2] })
    expect(placed.map(p => p.span)).toEqual([1, 1, 1])
    // stacked, each sits one step further in than the event it starts inside of, so a later start is never hidden under an earlier one
    expect(placed.map(p => p.depth)).toEqual([0, 1, 2])
    expect(layoutDay([ev('p', 9, 0, 10, 0), ev('q', 10, 0, 11, 0)], day).map(p => p.depth)).toEqual([0, 0])
    // a staircase of half-overlapping meetings steps in no further than MAX_DEPTH
    const stairs = layoutDay(Array.from({ length: 8 }, (_, i) => { const s = 600 + 30 * i, e = s + 45; return ev(`s${i}`, Math.floor(s / 60), s % 60, Math.floor(e / 60), e % 60) }), day)
    expect(stairs.map(p => p.depth)).toEqual([0, 1, 2, 3, 3, 3, 3, 3])
    expect(Math.max(...stairs.map(p => p.lanes))).toBe(2)
    // five at the same hour: each a step of its own, none hidden under another
    expect(layoutDay(Array.from({ length: 5 }, (_, i) => ev(`f${i}`, 10, 0, 11, 0)), day).map(p => p.depth)).toEqual([0, 1, 2, 3, 4])
    const [solo] = layoutDay([ev('s', 9, 0, 10, 0)], day)
    expect(solo.span).toBe(1)
  })
  it('places by the wall clock on daylight-saving days, never past midnight', () => {
    for (const d of [new Date(2027, 2, 28), new Date(2026, 9, 25), new Date(2026, 2, 8), new Date(2026, 10, 1)]) {
      const at = (h: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime()
      const [p] = layoutDay([{ start: at(9), end: at(10) }], d.getTime())
      expect(p.top).toBe(540)
      const [late] = layoutDay([{ start: at(23), end: startOfDay(d.getTime(), 1) }], d.getTime())
      expect(late.top + late.height).toBeLessThanOrEqual(1440)
      expect(late.top).toBe(1380)
    }
    expect(wallMinutes(new Date(2026, 11, 16, 13, 30).getTime(), day)).toBe(810)
    expect(wallMinutes(startOfDay(day, 1) + 5, day)).toBe(1440)
  })
  it('lays out a busy week of 30 events quickly', () => {
    const events = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, start: at(8 + (i % 10), (i * 7) % 60), end: at(9 + (i % 10), (i * 7) % 60) }))
    const t = performance.now()
    for (let i = 0; i < 200; i++) for (let d = 0; d < 7; d++) layoutDay(onDay(events, startOfDay(day, d)), startOfDay(day, d))
    expect(performance.now() - t).toBeLessThan(500)
    for (const p of layoutDay(events, day)) expect(p.lane).toBeLessThan(p.lanes)
  })
})

describe('days', () => {
  it('finds all-day events and what overlaps a day', () => {
    expect(isAllDay({ start: day, end: startOfDay(day, 1) })).toBe(true)
    expect(isAllDay({ start: at(9), end: at(17) })).toBe(false)
    expect(isAllDay({ start: day, end: at(23, 30) })).toBe(false)
    expect(isAllDay({ start: day, end: startOfDay(day, 3) })).toBe(true)
    const items = [ev('a', 9, 0, 10, 0), { id: 'b', start: at(23, 0, -1), end: at(1, 0) }, { id: 'c', start: at(0, 0, 1), end: at(1, 0, 1) }]
    expect(onDay(items, day).map(i => i.id)).toEqual(['a', 'b'])
  })
})

describe('where the hours open', () => {
  it('at the minute asked, or at the top of the event on then (and any it runs into from above)', () => {
    expect(snapToEvent([], 660)).toBe(660)
    expect(snapToEvent([{ top: 630, height: 45 }], 660)).toBe(630)
    expect(snapToEvent([{ top: 600, height: 45 }, { top: 630, height: 45 }], 660)).toBe(600)
    expect(snapToEvent([{ top: 660, height: 45 }], 660)).toBe(660)
  })
})
