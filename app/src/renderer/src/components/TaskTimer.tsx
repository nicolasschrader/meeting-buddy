import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ActiveTimer, MeetingTask } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { timeOf } from '../dates'
import { Play, Square } from './Icons'
import { toasts } from './TrashToast'

let active: ActiveTimer | null = null
let revision = 0
let unsubscribe: (() => void) | undefined
const listeners = new Set<() => void>()
const refresh = async () => {
  const request = ++revision
  const next = await window.yogurt.time.active().catch(() => null)
  if (request !== revision) return
  active = next
  listeners.forEach(fn => fn())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  if (!unsubscribe && window.yogurt.time) {
    unsubscribe = window.yogurt.time.onChange(refresh)
    void refresh()
  }
  return () => {
    listeners.delete(fn)
    if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined; revision++; active = null }
  }
}
function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  return <bdi dir="ltr">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</bdi>
}

export function TaskTimer({ task }: { task?: MeetingTask }) {
  const timer = useSyncExternalStore(subscribe, () => active, () => null)
  const [busy, setBusy] = useState(false)
  const running = task && timer?.taskId !== task.id ? null : timer
  if (!running && (!task || task.done)) return null
  const change = async (trimIdle = false) => {
    setBusy(true)
    try {
      const result = running ? await window.yogurt.time.stop(running.id, { trimIdle })
        : await window.yogurt.time.start({ taskId: task!.id, label: task!.text })
      if (!result) throw new Error()
      await refresh()
    } catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setBusy(false) }
  }
  const label = running ? t('Stop timer') : t('Start timer')
  return <div className={task ? 'task-clock' : 'task-clock timer-pill no-drag'} data-running={!!running}>
    {!task && <span className="truncate" title={running?.label ?? undefined}>{running?.label || t('Timer')}</span>}
    {running && <Elapsed start={running.startedAt} />}
    <button type="button" disabled={busy} title={label} aria-label={label} onClick={() => change()}>
      {running ? <Square size={12} fill="currentColor" /> : <Play size={15} />}
    </button>
    {!task && running?.idleSince != null && <div className="timer-idle">
      <strong>{t('Idle since {time}', { time: timeOf(running.idleSince) })}</strong>
      <button disabled={busy} onClick={() => change(true)}>{t('Trim idle time')}</button>
      <button disabled={busy} onClick={() => change(false)}>{t('Keep full time')}</button>
    </div>}
  </div>
}
