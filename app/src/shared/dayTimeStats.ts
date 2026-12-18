/** a day's timed events (ms), the caller leaving out what doesn't fill time: declined, all-day, free ("transparent") */
export type DayTimeStats = {
  /** minutes inside the local day that some event fills, overlaps counted once */
  bookedMinutes: number
  /** minutes no event fills from now (or the day's start, if later) until workdayEndHour; 0 once that hour is past */
  freeMinutesUntilEnd: number
  workdayEndHour: number
}

const HOUR = 3_600_000, MINUTE = 60_000

/** the events clipped to from–to, merged where they overlap, as ms */
function filled(events: ReadonlyArray<{ start: number; end: number }>, from: number, to: number): number {
  const spans = events.flatMap((e) => {
    const start = Math.max(e.start, from), end = Math.min(e.end, to)
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? [{ start, end }] : []
  }).sort((a, b) => a.start - b.start)
  let total = 0, at = -Infinity
  for (const s of spans) {
    const start = Math.max(s.start, at)
    if (s.end > start) { total += s.end - start; at = s.end }
  }
  return total
}

/** booked and free time of the day starting at dayStartMs (local midnight), as Today shows it */
export function computeDayTimeStats(events: ReadonlyArray<{ start: number; end: number }>, dayStartMs: number, nowMs: number, workdayEndHour = 18): DayTimeStats {
  const dayEnd = dayStartMs + 24 * HOUR, workdayEnd = dayStartMs + workdayEndHour * HOUR
  const from = Math.max(nowMs, dayStartMs)
  const free = from < workdayEnd ? workdayEnd - from - filled(events, from, workdayEnd) : 0
  return { bookedMinutes: Math.round(filled(events, dayStartMs, dayEnd) / MINUTE), freeMinutesUntilEnd: Math.floor(free / MINUTE), workdayEndHour }
}
