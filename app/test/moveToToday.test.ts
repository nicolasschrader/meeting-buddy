import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { appEvents } from '../src/main/events'
import { moveTasksToToday } from '../src/main/tasks'

const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'mb-move-today-'))
  const store: Store = openStore(join(dir, 'yogurt.db'))
  const seen: string[] = []
  const off = appEvents.subscribe((e) => { if (e.type === 'task.updated') seen.push(String((e.data.task as { text: string }).text)) })
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close(), off)
  return { store, seen }
}

describe('moving tasks to today', () => {
  const now = new Date(2026, 11, 18, 8, 0).getTime()
  const today = (h: number, m = 0) => new Date(2026, 11, 18, h, m).getTime()

  it('keeps a time of day on today\'s date, gives a day-only or undated task today alone, and counts what moved', () => {
    const { store, seen } = rig()
    const timed = store.createTask({ text: 'Call Ann', dueAt: new Date(2026, 11, 15, 14, 30).getTime(), hasDueTime: true })
    const dayOnly = store.createTask({ text: 'Send deck', dueAt: new Date(2026, 11, 16, 12).getTime() })
    const undated = store.createTask({ text: 'Read brief' })
    expect(moveTasksToToday(store, [timed.id, dayOnly.id, undated.id], now)).toBe(3)
    expect(store.task(timed.id)).toMatchObject({ dueAt: today(14, 30), hasDueTime: true })
    expect(store.task(dayOnly.id)).toMatchObject({ dueAt: today(12) })
    expect(store.task(dayOnly.id)).not.toHaveProperty('hasDueTime')
    expect(store.task(undated.id)).toMatchObject({ dueAt: today(12) })
    expect(store.dueTasks(today(0), today(24)).map((t) => t.text).sort()).toEqual(['Call Ann', 'Read brief', 'Send deck'])
    expect(seen.sort()).toEqual(['Call Ann', 'Read brief', 'Send deck'])
  })

  it('leaves done, binned, unknown and already-today tasks alone', () => {
    const { store, seen } = rig()
    const done = store.createTask({ text: 'Done', dueAt: new Date(2026, 11, 10, 12).getTime() })
    store.setTaskDone(done.id, true)
    const binned = store.createTask({ text: 'Binned', dueAt: new Date(2026, 11, 10, 12).getTime() })
    store.deleteTask(binned.id)
    const already = store.createTask({ text: 'Already', dueAt: today(12) })
    seen.length = 0
    expect(moveTasksToToday(store, [done.id, binned.id, 'nope', already.id, already.id], now)).toBe(0)
    expect(store.task(done.id)?.dueAt).toBe(new Date(2026, 11, 10, 12).getTime())
    expect(seen).toEqual([])
  })
})
