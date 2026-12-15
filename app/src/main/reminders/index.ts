import type { RemindersStatus } from '../../shared/types'
import { loadSettings, updateSettings } from '../settings'
import type { Store } from '../store'
import { DEFAULT_REMINDERS_LIST, RemindersError, syncReminders, type RemindersBackend, type SyncDeps, type SyncResult } from './sync'

export type RemindersSettings = { enabled?: boolean; listName?: string; lastSyncAt?: number; lastError?: string | null }
export const REMINDERS_SYNC_MS = 2 * 60_000
const listName = (s: RemindersSettings) => s.listName?.trim() || DEFAULT_REMINDERS_LIST

/**
 * Apple Reminders sync, kept going: every two minutes while on, and when asked. One sync at a time (a second ask while
 * one runs waits for it and runs once more). Off unless turned on. No Electron here: index.ts wires it.
 */
export function createRemindersSync(d: {
  store: Store
  settingsFile: string
  backend: RemindersBackend & { lists(): Promise<string[]> }
  /** ticks a task as the rail does */
  tick(id: string, done: boolean): Promise<unknown>
  /** new words for a line in a note open in the window */
  editNote?: SyncDeps['editNote']
  /** tasks changed here: the windows read again */
  tasksChanged(): void
  /** the status changed: the windows show it */
  notify(status: RemindersStatus): void
  supported: boolean
  intervalMs?: number
  now?(): number
}) {
  const now = d.now ?? Date.now
  const settings = (): RemindersSettings => loadSettings(d.settingsFile).appleReminders ?? {}
  let running: Promise<SyncResult | null> | null = null, again = false, timer: ReturnType<typeof setInterval> | undefined, last: SyncResult | undefined

  const status = (): RemindersStatus => {
    const s = settings()
    return { supported: d.supported, enabled: s.enabled === true, listName: listName(s), lastSyncAt: s.lastSyncAt ?? null, lastError: s.lastError ?? null,
      syncing: !!running, ...(last ? { last } : {}) }
  }
  const save = (patch: RemindersSettings) => updateSettings(d.settingsFile, { appleReminders: { ...settings(), ...patch } })

  const once = async (): Promise<SyncResult | null> => {
    const s = settings()
    if (!d.supported || s.enabled !== true) return null
    try {
      const result = await syncReminders({ store: d.store, backend: d.backend, list: listName(s), tick: d.tick, editNote: d.editNote, changed: d.tasksChanged, now })
      last = result
      save({ lastSyncAt: now(), lastError: null })
      return result
    } catch (e) {
      save({ lastError: e instanceof RemindersError ? e.message : (e instanceof Error ? e.message : String(e)).slice(0, 300) })
      return null
    }
  }
  const syncNow = (): Promise<SyncResult | null> => {
    if (running) { again = true; return running }
    running = (async () => {
      d.notify(status())
      let result = await once()
      while (again) { again = false; result = await once() }
      return result
    })().finally(() => { running = null; d.notify(status()) })
    return running
  }
  const schedule = () => {
    clearInterval(timer)
    timer = undefined
    if (d.supported && settings().enabled === true) {
      timer = setInterval(() => { void syncNow() }, d.intervalMs ?? REMINDERS_SYNC_MS)
      timer.unref?.()
    }
  }

  return {
    status,
    /** the Reminders lists there are; none when not a Mac or not allowed (lastError says why) */
    async lists(): Promise<{ ok: true; lists: string[] } | { ok: false; error: string; denied?: true }> {
      if (!d.supported) return { ok: false, error: 'Apple Reminders needs macOS.' }
      try { return { ok: true, lists: await d.backend.lists() } } catch (e) {
        const err = e instanceof RemindersError ? e : new RemindersError('failed', e instanceof Error ? e.message : String(e))
        return { ok: false, error: err.message, ...(err.code === 'denied' ? { denied: true as const } : {}) }
      }
    },
    /** turned on or off, or another list; on: a sync at once */
    async configure(o: { enabled?: boolean; listName?: string }): Promise<RemindersStatus> {
      const patch: RemindersSettings = {}
      if (typeof o.enabled === 'boolean') patch.enabled = o.enabled
      if (typeof o.listName === 'string') patch.listName = o.listName.trim().slice(0, 200) || undefined
      if (patch.enabled === false) patch.lastError = null
      save(patch)
      schedule()
      if (settings().enabled === true) await syncNow()
      d.notify(status())
      return status()
    },
    async syncNow() { await syncNow(); return status() },
    /** at launch: the timer, and a first sync when on */
    start() { schedule(); if (settings().enabled === true) void syncNow() },
    stop() { clearInterval(timer); timer = undefined },
  }
}
export type RemindersSync = ReturnType<typeof createRemindersSync>
