/** The calendar's grid: which days a view shows, and where each event sits in a day's column. Local time throughout. */
export type CalendarMode = 'day' | 'week' | 'month'
export const CALENDAR_MODES: CalendarMode[] = ['day', 'week', 'month']

/** midnight of a local day, `add` days on (by the calendar, so a daylight-saving day is 23 or 25 hours) */
export const startOfDay = (ms: number, add = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime() }
/** the first day of the week the day is in; weekStart as Intl gives it (1 Monday … 7 Sunday) */
export const startOfWeek = (ms: number, weekStart = 1) => startOfDay(ms, -((new Date(ms).getDay() - weekStart + 7) % 7))

/** the days a view shows around a day, and the time range to read for them; weeks start on the locale's first day */
export function calendarRange(mode: CalendarMode, anchor: number, weekStart = 1): { from: number; to: number; days: number[] } {
  let first: number, count: number
  if (mode === 'day') { first = startOfDay(anchor); count = 1 }
  else if (mode === 'week') { first = startOfWeek(anchor, weekStart); count = 7 }
  else {
    const a = new Date(anchor), monthStart = new Date(a.getFullYear(), a.getMonth(), 1).getTime(), monthEnd = new Date(a.getFullYear(), a.getMonth() + 1, 1).getTime()
    first = startOfWeek(monthStart, weekStart)
    count = Math.ceil(Math.round((monthEnd - first) / 86_400_000) / 7) * 7
  }
  const days = Array.from({ length: count }, (_, i) => startOfDay(first, i))
  return { from: first, to: startOfDay(first, count), days }
}
/** the day the view moves to with ‹ or › */
export function stepAnchor(mode: CalendarMode, anchor: number, step: 1 | -1): number {
  if (mode === 'month') { const a = new Date(anchor); return new Date(a.getFullYear(), a.getMonth() + step, 1).getTime() }
  return startOfDay(anchor, mode === 'week' ? 7 * step : step)
}
/** ISO week number (weeks start on Monday; week 1 holds the year's first Thursday) */
export function isoWeek(ms: number): number {
  const d = new Date(startOfDay(ms))
  d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7)
  const jan4 = new Date(d.getFullYear(), 0, 4)
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 86_400_000 - 3 + (jan4.getDay() + 6) % 7) / 7)
}

type Timed = { start: number; end: number }
const atMidnight = (ms: number) => { const d = new Date(ms); return d.getHours() === 0 && d.getMinutes() === 0 }
/** midnight to midnight, a day or more (23 or 25 hours on a daylight-saving day): the all-day row, not the hours */
export const isAllDay = (e: Timed) => e.end - e.start >= 86_400_000 - 3_600_000 && atMidnight(e.start) && atMidnight(e.end)
/** minutes into a local day by the clock on the wall (so 09:00 is 540 on a daylight-saving day too), 0 to 1440 */
export function wallMinutes(ms: number, day: number): number {
  if (ms <= day) return 0
  if (ms >= startOfDay(day, 1)) return 1440
  const d = new Date(ms)
  return Math.min(1440, d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60)
}
/** what overlaps a local day */
export const onDay = <T extends Timed>(items: T[], day: number): T[] => { const next = startOfDay(day, 1); return items.filter(e => e.start < next && (e.end > day || (e.end === e.start && e.start >= day))) }

/** where an event sits in a day's column: wall-clock minutes, its lane among the ones it overlaps, and how many lanes it spans (free ones to its right) */
/**
 * depth: how many events it starts inside of, nested and at most MAX_DEPTH (where stacked, it sits that many steps in);
 * past that only so that no two starting within MIN_MINUTES share a step, so no card is hidden under another
 */
export type Placed<T> = { item: T; top: number; height: number; lane: number; lanes: number; span: number; depth: number }
/** shortest an event is drawn, in minutes, so a five-minute one still has room for its title */
export const MIN_MINUTES = 20
/** a run of meetings each starting inside the last steps in no further than this, so a card keeps its width */
export const MAX_DEPTH = 3

/**
 * Overlapping events side by side: each takes the first lane free when it starts, and every event of a cluster
 * (a run of events that overlap one another, directly or through others) shares the cluster's number of lanes.
 * An event then widens over the lanes to its right that nothing overlaps it in.
 */
export function layoutDay<T extends Timed>(items: T[], day: number): Placed<T>[] {
  const minutes = 1440
  const rows = items.map(item => {
    const top = Math.min(wallMinutes(item.start, day), minutes - MIN_MINUTES)
    const bottom = Math.min(minutes, Math.max(top + MIN_MINUTES, wallMinutes(item.end, day)))
    return { item, top, height: bottom - top, lane: 0, lanes: 1, span: 1, depth: 0 }
  }).sort((a, b) => a.top - b.top || b.height - a.height)
  let cluster: typeof rows = [], lanesEnd: number[] = [], clusterEnd = -1
  const close = () => {
    for (const r of cluster) {
      r.lanes = lanesEnd.length
      const meets = (o: typeof r) => o.top < r.top + r.height && r.top < o.top + o.height
      while (r.lane + r.span < r.lanes && !cluster.some(o => o.lane === r.lane + r.span && meets(o))) r.span++
    }
    cluster = []; lanesEnd = []
  }
  for (const row of rows) {
    if (row.top >= clusterEnd) close()
    let lane = lanesEnd.findIndex(at => at <= row.top)
    if (lane === -1) { lane = lanesEnd.length; lanesEnd.push(0) }
    lanesEnd[lane] = row.top + row.height
    row.lane = lane
    const running = cluster.filter(o => o.top + o.height > row.top)
    let depth = Math.min(MAX_DEPTH, Math.max(-1, ...running.map(o => o.depth)) + 1)
    while (running.some(o => o.depth === depth && row.top - o.top < MIN_MINUTES)) depth++
    row.depth = depth
    cluster.push(row)
    clusterEnd = Math.max(row.top >= clusterEnd ? 0 : clusterEnd, row.top + row.height)
  }
  close()
  return rows
}

/**
 * Where the hours open: at `minute`, unless an event is on then, in which case at its top (and that of any event it
 * runs into from above), so no title is cut off at the edge.
 */
export function snapToEvent(placed: Array<{ top: number; height: number }>, minute: number): number {
  let at = minute
  for (let moved = true; moved;) {
    moved = false
    for (const p of placed) if (p.top < at && p.top + p.height > at) { at = p.top; moved = true }
  }
  return at
}
