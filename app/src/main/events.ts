/**
 * Live events for the Local API's Server-Sent Events stream (api/server.ts) and outgoing webhooks (webhooks.ts).
 * Plain Node, no Electron: the store and tests emit and listen without the app.
 */

/** task.updated: its words, date, priority, description, waiting or reopening changed; task.completed: ticked done. Never for a hidden or binned task */
export const APP_EVENTS = ['meeting.stopped', 'transcript.ready', 'summary.ready', 'task.created', 'task.updated', 'task.completed', 'task.dispatched'] as const
export type AppEventType = typeof APP_EVENTS[number]
export type AppEvent = { type: AppEventType; at: number; data: Record<string, unknown> }
export type AppEventBus = {
  emit(type: AppEventType, data: Record<string, unknown>): void
  /** returns the unsubscribe */
  subscribe(fn: (e: AppEvent) => void): () => void
}

export function createEventBus(now: () => number = Date.now): AppEventBus {
  const listeners = new Set<(e: AppEvent) => void>()
  return {
    emit(type, data) {
      const event = { type, at: now(), data }
      // one listener failing (a closed stream) never stops the others
      for (const fn of [...listeners]) try { fn(event) } catch (e) { console.warn('event listener failed', type, e instanceof Error ? e.message : e) }
    },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
  }
}

/** The app's one bus. */
export const appEvents = createEventBus()
