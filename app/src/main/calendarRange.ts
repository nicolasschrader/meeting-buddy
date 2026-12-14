/**
 * The calendar views read weeks and months at a time, and each read starts the Mac helper. A range read a moment ago is
 * answered from here; one still being read is shared. Only a good answer is kept (a helper that failed answers nothing).
 * fresh (the window came back into focus, the calendar may have changed meanwhile) skips what is kept and reads again,
 * unless a read of it began or ended in the last FRESH_MS: a burst of Cmd-Tabs starts one read, not one each.
 */
export const FRESH_MS = 2000

export function createRangeCache<T>(read: (from: number, to: number) => Promise<{ ok: boolean; value: T }>, o: { ttlMs?: number; max?: number; now?: () => number } = {}) {
  const ttl = o.ttlMs ?? 60_000, max = o.max ?? 24, now = o.now ?? Date.now
  const kept = new Map<string, { at: number; value: T }>()
  const reading = new Map<string, { p: Promise<T>; at: number }>()
  let generation = 0
  return {
    get(from: number, to: number, fresh = false): Promise<T> {
      const key = `${from}:${to}`, hit = kept.get(key)
      if (hit && now() - hit.at < (fresh ? FRESH_MS : ttl)) return Promise.resolve(hit.value)
      const pending = reading.get(key)
      if (pending && (!fresh || now() - pending.at < FRESH_MS)) return pending.p
      // a fresh read: the other ranges kept may be as old, so they are read again when next shown
      if (fresh) kept.clear()
      const mine = generation
      const p = read(from, to).then(({ ok, value }) => {
        // cleared while reading, or a fresh read started since: what came back may be older, so it isn't kept
        if (ok && mine === generation && reading.get(key)?.p === p) {
          kept.delete(key)
          kept.set(key, { at: now(), value })
          while (kept.size > max) kept.delete(kept.keys().next().value!)
        }
        return value
      }).finally(() => { if (reading.get(key)?.p === p) reading.delete(key) })
      reading.set(key, { p, at: now() })
      return p
    },
    /** the calendar changed (access, calendars shown, a link): read everything again */
    clear() { generation++; kept.clear(); reading.clear() },
  }
}
