import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTaskToggle } from './components/Tasks'
import { useDay } from './dates'
import { t } from '../../shared/i18n'
import type { Folder, LocalApiStatus, McpStatus, MeetingTask, OtterStatus, Person, TodayBrief, WebhookSettings } from '../../shared/types'

/** A calendar event or a recorded meeting, on one list. An event with a note is one row, not two. */
export type DayItem = { key: string; eventId?: string; noteId: string | null; title: string; start: number; end: number | null; attendees: Person[]; recording: boolean }
export function itemsOf(brief: TodayBrief): DayItem[] {
  const linked = new Set(brief.events.flatMap(e => e.noteId ?? []))
  return [
    ...brief.events.map(e => ({ key: `e:${e.id}`, eventId: e.id, noteId: e.noteId, title: e.title, start: e.start, end: e.end, attendees: e.attendees,
      recording: brief.meetings.some(x => x.id === e.noteId && x.state === 'recording') })),
    ...brief.meetings.filter(x => !linked.has(x.id)).map(x => ({ key: `m:${x.id}`, noteId: x.id, title: x.title, start: x.startedAt, end: x.endedAt, attendees: x.attendees, recording: x.state === 'recording' })),
  ].sort((a, b) => a.start - b.start)
}

/**
 * A list of tasks that stays in step with the app: every task, one meeting's, or only the open ones.
 * In an open list a task ticked here stays, struck through, so a slip can be undone; it leaves on the next visit.
 */
export function useTaskList({ meetingId, open = false, sync }: { meetingId?: string; open?: boolean; /** reads again when this changes: the page shown, for a list that outlives pages */ sync?: string } = {}) {
  const [all, setAll] = useState<MeetingTask[]>()
  const [failed, setFailed] = useState(false)
  const [kept, setKept] = useState<string[]>([])
  const toggles = useTaskToggle()
  const settle = useRef(toggles.settle)
  settle.current = toggles.settle
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.yogurt.tasks.list(meetingId ? { meetingId } : undefined).then(next => {
      if (mine !== seq.current) return
      setAll(next); setFailed(false); settle.current()
    }, () => { if (mine === seq.current) setFailed(true) })
  }, [meetingId])
  useEffect(() => {
    load()
    const offs = [window.yogurt.tasks.onChange(load), window.yogurt.meetings.onChange(load)]
    window.addEventListener('focus', load)
    return () => { seq.current++; offs.forEach(off => off()); window.removeEventListener('focus', load) }
  }, [load, sync])
  // a list that outlives pages (the rail) lets ticked tasks go on the next page, as a page's own list does on the next visit
  useEffect(() => setKept([]), [sync])
  const toggle = (task: MeetingTask, done: boolean) => {
    if (open) setKept(ids => done ? [...ids.filter(id => id !== task.id), task.id] : ids.filter(id => id !== task.id))
    void toggles.toggle(task, done)
  }
  const tasks = all && (open ? all.filter(task => !task.done || kept.includes(task.id)) : all)
  return { tasks, failed, reload: load, toggle, isDone: toggles.doneOf, openCount: all?.filter(task => !toggles.doneOf(task)).length }
}

/** The sidebar's numbers: what today holds (meetings and open tasks) and how many tasks are open. */
export function useBuddyCounts(/** the page shown: every move reads the numbers again */ sync: string): { today?: number; openTasks?: number } {
  const day = useDay()
  const [counts, setCounts] = useState<{ today?: number; openTasks?: number }>({})
  useEffect(() => {
    let seq = 0
    const load = () => {
      const mine = ++seq
      void window.yogurt.tasks.todayBrief().then(brief => {
        if (mine === seq) setCounts({ today: itemsOf(brief).length + brief.openTasks.length, openTasks: brief.openTasks.length })
      }, () => {})
    }
    load()
    const offs = [window.yogurt.tasks.onChange(load), window.yogurt.meetings.onChange(load), ...(window.yogurt.capabilities.calendar ? [window.yogurt.calendar.onChange(load)] : [])]
    window.addEventListener('focus', load)
    return () => { seq = -1; offs.forEach(off => off()); window.removeEventListener('focus', load) }
  }, [day, sync])
  return counts
}

/** What makes a folder a Smart Workspace: calendars that feed it, its own summary template, agent instructions, a webhook. */
export function smartOf(folder: Folder) {
  const w = folder.workspace
  const calendars = w?.calendarIds.length ?? 0, template = !!w?.defaultTemplateId, agent = !!w?.agentMd?.trim(), webhook = !!w?.webhookUrl?.trim()
  return { calendars, template, agent, webhook, /** it does something by itself */ automated: calendars > 0 || agent || webhook, any: calendars > 0 || template || agent || webhook }
}
/** "2 calendars · AGENT.md · Webhook", for a tooltip */
export function smartSummary(folder: Folder): string {
  const s = smartOf(folder)
  return [s.calendars ? t('{count} calendars linked', { count: s.calendars }) : '', s.template ? t('Summary template') : ''].filter(Boolean).join(' · ')
}

/** green: working now. blue: set up and waiting. amber: turned on, not working. muted: off. */
export type AgentTone = 'ready' | 'configured' | 'warn' | 'off'
export type AgentStatus = { mcp?: McpStatus; api?: LocalApiStatus; webhook?: WebhookSettings; otter?: OtterStatus }
export type AgentRow = { id: 'mcp' | 'api' | 'webhook' | 'otter' | 'reminders'; name: string; tone: AgentTone; detail: string }

let status: AgentStatus = {}
const listeners = new Set<() => void>()
let watching = false
const publish = (next: Partial<AgentStatus>) => { status = { ...status, ...next }; listeners.forEach(fn => fn()) }
/** Read every integration again; each answer shows as it arrives, and one that fails keeps what was known. */
export function refreshAgentStatus() {
  void window.yogurt.mcp.status().then(mcp => publish({ mcp }), () => {})
  void window.yogurt.localApi.status().then(api => publish({ api }), () => {})
  void window.yogurt.webhooks.get().then(webhook => publish({ webhook }), () => {})
  void window.yogurt.otter.status().then(otter => publish({ otter }), () => {})
}
export const setAgentStatus = publish
function subscribe(fn: () => void) {
  listeners.add(fn)
  if (!watching) {
    watching = true
    refreshAgentStatus()
    window.addEventListener('focus', refreshAgentStatus)
    window.yogurt.mcp.onClients(clients => { if (status.mcp) publish({ mcp: { ...status.mcp, clients } }) })
  }
  return () => { listeners.delete(fn) }
}
/** MCP, the local API, the webhook and Otter, shared by the rail, Today and the Agents page. */
export const useAgentStatus = (): AgentStatus => useSyncExternalStore(subscribe, () => status, () => status)

export function agentRows(s: AgentStatus): AgentRow[] {
  const rows: AgentRow[] = [
    { id: 'mcp', name: 'MCP', tone: !s.mcp?.enabled ? 'off' : s.mcp.clients.length ? 'ready' : 'configured',
      detail: !s.mcp ? '' : !s.mcp.enabled ? t('Off') : s.mcp.clients.length ? t('{count} apps connected', { count: s.mcp.clients.length }) : t('On, no app connected') },
    { id: 'api', name: t('Local API (SSE)'), tone: !s.api?.enabled ? 'off' : s.api.running ? 'ready' : 'warn',
      detail: !s.api ? '' : !s.api.enabled ? t('Off') : s.api.running ? `127.0.0.1:${s.api.port}` : s.api.error === 'port-in-use' ? t('Port {port} is in use', { port: s.api.port }) : t('Not running') },
    { id: 'webhook', name: t('Webhooks'), tone: !s.webhook?.url ? 'off' : !s.webhook.lastDelivery ? 'configured' : s.webhook.lastDelivery.ok ? 'ready' : 'warn',
      detail: !s.webhook ? '' : !s.webhook.url ? t('Off') : !s.webhook.lastDelivery ? t('Set up, nothing sent yet') : s.webhook.lastDelivery.ok ? t('Last delivery arrived') : t('Last delivery failed') },
    { id: 'otter', name: t('Otter Mail'), tone: s.otter?.installed ? 'ready' : 'off', detail: !s.otter ? '' : s.otter.installed ? t('Drafts open in Otter') : t('Not installed') },
  ]
  if (window.yogurt.platform === 'darwin') rows.push({ id: 'reminders', name: t('Apple Reminders'), tone: 'ready', detail: t('On this Mac') })
  return rows
}
