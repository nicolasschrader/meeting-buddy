import type { MeetingTask } from '../shared/types'
import { t } from '../shared/i18n'
import { dayBounds, overdueByDay, type BriefStore } from './tasks'

/** a day alone (stored as its local noon) is announced at this hour of that day */
export const DAY_ONLY_HOUR = 9
/** a briefing missed while the app was closed still comes this long after its time, never later */
export const BRIEFING_GRACE_MS = 4 * 3_600_000
/** more tasks than this falling due at once make one notification */
const SINGLE_LIMIT = 3
/** the briefing waits this long for the calendar, then comes without its events */
export const BRIEFING_CALENDAR_MS = 3000

export type DueNotice = { kind: 'task' | 'tasks' | 'briefing'; title: string; body: string; route: string; taskId?: string }
/**
 * What was announced already, kept across restarts: task id and due time (a moved task is announced again), the day
 * briefed, and when the last check ran: only a time passing between two checks is announced
 */
export type DueMemory = { sent: Record<string, number>; briefedDay?: string; lastCheckAt?: number }
export type DueSettings = { dueTaskNotifications: boolean; dailyBriefing: boolean; dailyBriefingTime: string; dockBadge: boolean }

const localDay = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** when a task is announced: its time, or DAY_ONLY_HOUR on its local day when it has only a day */
export function remindAt(task: Pick<MeetingTask, 'dueAt' | 'hasDueTime'>): number | undefined {
  if (task.dueAt == null) return undefined
  if (task.hasDueTime) return task.dueAt
  const d = new Date(task.dueAt)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), DAY_ONLY_HOUR).getTime()
}
export const reminderKey = (task: Pick<MeetingTask, 'id' | 'dueAt'>) => `${task.id}:${task.dueAt}`

/** "08:30" on the local day of at */
export function briefingAt(at: number, time: string): number {
  const [h, m] = time.split(':').map(Number), d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()
}

/** the Dock badge: what Today lists as due today plus its overdue days, so the two always agree */
export function badgeCount(store: Pick<BriefStore, 'dueTasks'>, now: number, me = ''): number {
  const { start, end } = dayBounds(now)
  return store.dueTasks(start, end).length + overdueByDay(store, now, now, me).reduce((n, d) => n + d.tasks.length, 0)
}

/** where a click on a task's notification goes: its meeting or note, Today for a day's line, else Tasks */
const routeOf = (task: MeetingTask) => task.meetingId && task.meetingKind !== 'day' ? `/note/${task.meetingId}` : task.meetingKind === 'day' ? '/today' : '/timeline'

/**
 * Due-task notifications, the daily briefing and the Dock badge. Checked on every local minute, and at once when
 * tasks or the settings change. Only today's open tasks are announced (done, deleted, trashed and hidden ones are never
 * returned by dueTasks); each once, remembered in memory that outlives a restart.
 */
export function createDueNotifier(d: {
  store: Pick<BriefStore, 'dueTasks'>
  settings(): DueSettings
  notify(n: DueNotice): void
  badge(count: number): void
  load(): DueMemory
  save(m: DueMemory): void
  now?: () => number
  me?: () => string
  /** today's calendar events, for the briefing; none when unknown */
  eventsToday?: () => Promise<number>
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }
}) {
  const now = d.now ?? Date.now
  const timers = d.timers ?? { set: (fn: () => void, ms: number) => setTimeout(fn, ms).unref(), clear: (h: unknown) => clearTimeout(h as NodeJS.Timeout) }
  let memory: DueMemory = (() => { try { const m = d.load(); return { sent: { ...m?.sent }, ...(m?.briefedDay ? { briefedDay: m.briefedDay } : {}), ...(Number.isFinite(m?.lastCheckAt) ? { lastCheckAt: m.lastCheckAt } : {}) } } catch { return { sent: {} } } })()
  let lastBadge: number | undefined
  let handle: unknown
  let running: Promise<void> = Promise.resolve()

  const check = async () => {
    const at = now(), s = d.settings(), { start, end } = dayBounds(at)
    // the first check ever starts the clock: nothing already past is announced
    const last = Math.min(memory.lastCheckAt ?? at, at)
    let changed = memory.lastCheckAt !== at
    memory.lastCheckAt = at
    const passed = d.store.dueTasks(start, end).filter((task) => {
      const when = remindAt(task)
      return when !== undefined && when <= at && !(reminderKey(task) in memory.sent)
    })
    // only a time that passed since the last check is news; a task typed, moved or dated into a time already past
    // is marked without a word, and so is everything while notifications are off (turning them on brings no pile)
    const fresh = passed.filter((task) => remindAt(task)! > last)
    for (const task of passed) { memory.sent[reminderKey(task)] = remindAt(task)!; changed = true }
    if (s.dueTaskNotifications && fresh.length) {
      if (fresh.length <= SINGLE_LIMIT) for (const task of fresh) d.notify({ kind: 'task', title: t('Task due'), body: task.text, route: routeOf(task), taskId: task.id })
      else d.notify({ kind: 'tasks', title: t('Tasks due'), body: t('{count} tasks are due now', { count: fresh.length }), route: '/today' })
    }
    for (const [key, when] of Object.entries(memory.sent)) if (when < start - 2 * 86_400_000) { delete memory.sent[key]; changed = true }
    const today = localDay(at), briefAt = briefingAt(at, s.dailyBriefingTime)
    if (s.dailyBriefing && memory.briefedDay !== today && at >= briefAt && at < briefAt + BRIEFING_GRACE_MS) {
      memory.briefedDay = today; changed = true
      const due = d.store.dueTasks(start, end).length, overdue = badgeCount(d.store, at, d.me?.() ?? '') - due
      let events = 0
      // a slow or unavailable calendar never holds up the checks behind this one: the tasks still come
      let timer: NodeJS.Timeout | number | undefined
      try { events = (await Promise.race([d.eventsToday?.(), new Promise<undefined>((r) => { timer = setTimeout(r, BRIEFING_CALENDAR_MS) })])) ?? 0 } catch { /* none */ }
      finally { clearTimeout(timer as NodeJS.Timeout) }
      const parts = [t('{count} tasks due today', { count: due }), ...(overdue ? [t('{count} overdue', { count: overdue })] : []), ...(events ? [t('{count} events', { count: events })] : [])]
      d.notify({ kind: 'briefing', title: t('Your day'), body: parts.join(' · '), route: '/today' })
    }
    if (changed) d.save(memory)
    const count = s.dockBadge ? badgeCount(d.store, at, d.me?.() ?? '') : 0
    if (count !== lastBadge) { lastBadge = count; d.badge(count) }
  }
  const schedule = () => {
    timers.clear(handle)
    // on the next local minute: a task due at 10:00 is announced at 10:00, and a new day (or time zone) is noticed
    handle = timers.set(() => { void refresh() }, 60_000 - now() % 60_000)
  }
  /** check now (tasks or settings changed, the computer woke up), then on each minute */
  const refresh = (): Promise<void> => {
    running = running.then(check).catch((e) => console.warn('due tasks check failed', e)).finally(schedule)
    return running
  }
  return { refresh, stop: () => timers.clear(handle), memory: () => memory }
}
