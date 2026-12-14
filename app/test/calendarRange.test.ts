import { expect, it } from 'vitest'
import { createRangeCache, FRESH_MS } from '../src/main/calendarRange'

it('reads a range once while it is fresh, and shares a read on its way', async () => {
  let t = 0, reads = 0
  const cache = createRangeCache(async (from, to) => { reads++; return { ok: true, value: [from, to, reads] } }, { ttlMs: 1000, now: () => t })
  const [a, b] = await Promise.all([cache.get(0, 10), cache.get(0, 10)])
  expect(a).toEqual([0, 10, 1]); expect(b).toBe(a); expect(reads).toBe(1)
  expect(await cache.get(0, 10)).toBe(a)
  expect(await cache.get(10, 20)).toEqual([10, 20, 2])
  t = 1000
  expect(await cache.get(0, 10)).toEqual([0, 10, 3])
})

it('keeps no failed answer and nothing read across a clear', async () => {
  let ok = false, reads = 0
  const cache = createRangeCache(async () => { reads++; return { ok, value: reads } })
  expect(await cache.get(0, 1)).toBe(1)
  ok = true
  expect(await cache.get(0, 1)).toBe(2)
  expect(await cache.get(0, 1)).toBe(2)
  cache.clear()
  expect(await cache.get(0, 1)).toBe(3)
  // cleared while a read was on its way: that answer is not kept
  let release!: () => void, slowReads = 0
  const slow = createRangeCache(async () => { slowReads++; if (slowReads === 1) await new Promise<void>(r => { release = r }); return { ok: true, value: slowReads } })
  const first = slow.get(0, 1)
  slow.clear()
  release()
  expect(await first).toBe(1)
  expect(await slow.get(0, 1)).toBe(2)
})

it('forgets the oldest range past its limit', async () => {
  let reads = 0
  const cache = createRangeCache(async () => ({ ok: true, value: ++reads }), { max: 2 })
  await cache.get(0, 1); await cache.get(1, 2); await cache.get(2, 3)
  expect(await cache.get(0, 1)).toBe(4)
  expect(await cache.get(2, 3)).toBe(3)
})

it('reads again when asked for a fresh answer, and keeps that one; a burst of fresh asks makes one read', async () => {
  let reads = 0, t = 0
  const cache = createRangeCache(async () => ({ ok: true, value: ++reads }), { now: () => t })
  expect(await cache.get(0, 1)).toBe(1)
  // just read: a fresh ask is answered by that read
  expect(await cache.get(0, 1, true)).toBe(1)
  t = FRESH_MS
  expect(await cache.get(0, 1, true)).toBe(2)
  expect(await cache.get(0, 1)).toBe(2)
  t = 2 * FRESH_MS
  const burst = await Promise.all(Array.from({ length: 10 }, () => cache.get(0, 1, true)))
  expect(burst).toEqual(Array(10).fill(3))
  expect(reads).toBe(3)
  // a read started more than FRESH_MS before the fresh one, answering after it, is not what is kept
  let hold!: () => void, n = 0, c = 0
  const raced = createRangeCache(async () => { const mine = ++n; if (mine === 1) await new Promise<void>(r => { hold = r }); return { ok: true, value: mine } }, { now: () => c })
  const old = raced.get(0, 1)
  c = FRESH_MS
  expect(await raced.get(0, 1, true)).toBe(2)
  hold()
  expect(await old).toBe(1)
  expect(await raced.get(0, 1)).toBe(2)
})
