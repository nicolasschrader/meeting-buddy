import { ipcMain } from 'electron'
import type { CalEvent } from './calendar'
import { isId } from './ipcArgs'
import type { TimeTracking } from './timeTracking'

/** the most a summary or an export reads at once */
const MAX_RANGE_MS = 400 * 86_400_000
const ms = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** The window's time tracking (window.yogurt.time); every argument checked here */
export function hookTime(d: { tracking: TimeTracking; eventsIn(from: number, to: number): Promise<CalEvent[]> }) {
  const { tracking } = d
  ipcMain.handle('time:active', () => tracking.active())
  ipcMain.handle('time:start', (_e, raw?: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    for (const k of ['taskId', 'meetingId', 'workspaceId'] as const) if (o[k] !== undefined && !isId(o[k])) return null
    if (o.label !== undefined && typeof o.label !== 'string') return null
    return tracking.start({ ...(isId(o.taskId) ? { taskId: o.taskId } : {}), ...(isId(o.meetingId) ? { meetingId: o.meetingId } : {}),
      ...(isId(o.workspaceId) ? { workspaceId: o.workspaceId } : {}), ...(typeof o.label === 'string' ? { label: o.label } : {}) })
  })
  ipcMain.handle('time:stop', (_e, id?: unknown, raw?: unknown) => {
    if (id !== undefined && id !== null && !isId(id)) return null
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    return tracking.stop(isId(id) ? id : undefined, { trimIdle: o.trimIdle === true })
  })
  ipcMain.handle('time:list', (_e, raw?: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    return tracking.list({ ...(ms(o.from) != null ? { from: ms(o.from) } : {}), ...(ms(o.to) != null ? { to: ms(o.to) } : {}),
      ...(isId(o.taskId) ? { taskId: o.taskId } : {}), ...(isId(o.workspaceId) ? { workspaceId: o.workspaceId } : {}) })
  })
  ipcMain.handle('time:summary', async (_e, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const from = ms(o.from), to = ms(o.to)
    if (from == null || to == null || to <= from || to - from > MAX_RANGE_MS) return null
    let events: CalEvent[] = []
    try { events = await d.eventsIn(from, to) } catch (e) { console.warn('time: no calendar events', e instanceof Error ? e.message : e) }
    return tracking.summary({ from, to }, events)
  })
  ipcMain.handle('time:delete', (_e, id: unknown) => isId(id) && tracking.delete(id))
  // the calendar's events join the plan only for a bounded range (an export of everything has the tasks' blocks alone)
  ipcMain.handle('time:export-csv', async (_e, raw?: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const from = ms(o.from), to = ms(o.to)
    let events: CalEvent[] = []
    if (from != null && to != null && to > from && to - from <= MAX_RANGE_MS) {
      try { events = await d.eventsIn(from, to) } catch (e) { console.warn('time: no calendar events', e instanceof Error ? e.message : e) }
    }
    return tracking.exportCsv({ ...(from != null ? { from } : {}), ...(to != null ? { to } : {}) }, events)
  })
}
