import { useCallback, useEffect, useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useTaskList } from '../src/renderer/src/buddyData'
import type { MeetingTask } from '../src/shared/types'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn(), useCallback: vi.fn() }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

// Follow the hook lifecycle without a browser (as in askProgress.test.ts).
function harness<T>(draw: () => T) {
  const slots: unknown[] = [], effects: Array<{ deps?: readonly unknown[]; cleanup?: (() => void) | void }> = []
  let index = 0, effectIndex = 0
  const changed = (deps: readonly unknown[] | undefined, old: readonly unknown[] | undefined) => !old || !deps || deps.some((dep, n) => dep !== old[n])
  return {
    render() {
      index = effectIndex = 0
      vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (value: unknown) => void] => {
        const i = index++
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
        return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
      })
      vi.mocked(useRef).mockImplementation((value: unknown) => {
        const i = index++
        if (!(i in slots)) slots[i] = { current: value }
        return slots[i] as { current: unknown }
      })
      vi.mocked(useCallback).mockImplementation((fn, deps) => {
        const i = index++, old = slots[i] as { fn: unknown; deps: readonly unknown[] } | undefined
        if (!old || changed(deps, old.deps)) slots[i] = { fn, deps }
        return (slots[i] as { fn: never }).fn
      })
      const pending: Array<() => void> = []
      vi.mocked(useEffect).mockImplementation((effect, deps) => {
        const i = effectIndex++, old = effects[i]
        if (changed(deps, old?.deps)) pending.push(() => { old?.cleanup?.(); effects[i] = { deps, cleanup: effect() } })
      })
      const result = draw()
      pending.forEach(effect => effect())
      return result
    },
  }
}

it('the rail lets a ticked task go on the next page, as a page list does on the next visit', async () => {
  const task = (id: string, done: boolean) => ({ id, text: id, done }) as MeetingTask
  let done = false
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, yogurt: { meetings: { onChange: () => () => {} },
    tasks: { onChange: () => () => {}, list: async () => [task('a', done), task('b', false)], toggle: async () => { done = true; return true } } } })
  let route = '/one'
  const rail = harness(() => useTaskList({ open: true, sync: route }))
  rail.render()
  await vi.waitFor(() => expect(rail.render().tasks?.map(t => t.id)).toEqual(['a', 'b']))
  rail.render().toggle(task('a', false), true)
  await vi.waitFor(() => expect(done).toBe(true))
  // still there, struck through, on the same page: the slip can be undone
  expect(rail.render().tasks?.map(t => t.id)).toEqual(['a', 'b'])
  route = '/two'
  rail.render()
  await vi.waitFor(() => expect(rail.render().tasks?.map(t => t.id)).toEqual(['b']))
})
