import { afterEach, expect, it, vi } from 'vitest'
import { moveEvent, updateEvent } from '../src/renderer/src/components/calendar/eventEdit'

afterEach(() => vi.unstubAllGlobals())

it('moves only writable events, preserving duration and passing both endpoints', async () => {
  const write = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('window', { yogurt: { calendar: { updateEvent: write } } })
  const event = { id: 'one', title: 'Review', start: 0, end: 45 * 60_000, attendees: [], url: null }
  const editable = { ...event, editable: true }
  const start = 15 * 60_000
  await moveEvent(event, start)
  await moveEvent(editable, event.start)
  expect(write).not.toHaveBeenCalled()
  await moveEvent(editable, start)
  expect(write).toHaveBeenCalledExactlyOnceWith('one', { start, end: 60 * 60_000 })
})

it('forwards inline edits and returns calendar errors to the editor', async () => {
  const failure = { ok: false, error: 'Calendar access expired' }
  const write = vi.fn().mockResolvedValue(failure)
  vi.stubGlobal('window', { yogurt: { calendar: { updateEvent: write } } })
  const patch = { title: 'Review', location: 'Studio', start: 1000, end: 2000 }
  expect(await updateEvent('one', patch)).toEqual(failure)
  expect(write).toHaveBeenCalledExactlyOnceWith('one', patch)
})
