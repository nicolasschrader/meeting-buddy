import { type Ref, useContext, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { MeetingTask, TaskUrgency } from '../../../shared/types'
import { TranscriptJump } from '../peek'
import { toasts } from './TrashToast'

export const urgencies: TaskUrgency[] = ['do_first', 'schedule', 'delegate', 'backlog']
export const urgencyLabel = (u: TaskUrgency) => ({ do_first: t('Do First'), schedule: t('Schedule'), delegate: t('Delegate'), backlog: t('Backlog') })[u]
export const byUrgency = (a: MeetingTask, b: MeetingTask) => {
  const rank = (task: MeetingTask) => task.urgency ? urgencies.indexOf(task.urgency) : urgencies.length
  return rank(a) - rank(b)
}

export function UrgencyBadge({ task }: { task: MeetingTask }) {
  const u = task.urgency
  return u && <span className="buddy-chip buddy-tint" data-hue={{ do_first: 'amber', schedule: 'blue', delegate: 'violet', backlog: 'green' }[u]} title={task.urgencyReason}>{urgencyLabel(u)}</span>
}

export function TaskDetails({ task, go, subtaskRef }: { subtaskRef?: Ref<HTMLInputElement>; task: MeetingTask; go: (route: string) => void }) {
  const jump = useContext(TranscriptJump)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const steps = task.subtasks ?? []
  const save = async (change: () => Promise<MeetingTask | null>) => {
    if (busy) return
    setBusy(true)
    try {
      if (!await change()) throw new Error()
      return true
    } catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setBusy(false) }
  }
  const ms = task.sourceTsMs
  const seconds = Math.floor((ms ?? 0) / 1000)
  const time = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
  return <fieldset className="task-details" disabled={busy}>
    <label className="flex items-center justify-between">{t('Urgency')}
      <select className="wave-select" value={task.urgency ?? ''} onChange={e => void save(() => window.yogurt.tasks.setUrgency(task.id, e.target.value as TaskUrgency || null))}>
        <option value="">{t('No urgency')}</option>
        {urgencies.map(u => <option key={u} value={u}>{urgencyLabel(u)}</option>)}
      </select>
    </label>
    {task.meetingId && <button className="text-action task-meeting justify-self-start" title={task.meetingTitle ?? undefined} onClick={() => go('/note/' + task.meetingId)}><span>{task.meetingTitle || t('Open meeting')}</span> ↗</button>}
    {(task.sourceQuote || ms != null) && <blockquote>
      {task.sourceQuote && <p>“{task.sourceQuote}”</p>}
      {task.sourceSpeaker && <cite>{task.sourceSpeaker}</cite>}
      {ms != null && task.meetingId && <button className="text-action" onClick={() => jump(task.meetingId!, ms, task.sourceQuote)}>{t('Jump to transcript ({time})', { time })}</button>}
    </blockquote>}
    <strong>{t('Subtasks')} {steps.length > 0 && <span className="text-muted">{steps.filter(s => s.done).length}/{steps.length}</span>}</strong>
    {steps.map(s => <label key={s.id}><input type="checkbox" checked={s.done} onChange={() => void save(() => window.yogurt.tasks.toggleSubtask(task.id, s.id, !s.done))} />
      <span className={s.done ? 'line-through text-muted' : ''}>{s.text}</span></label>)}
    <form className="flex gap-2" onSubmit={async e => {
      e.preventDefault()
      if (text.trim() && await save(() => window.yogurt.tasks.setSubtasks(task.id, [...steps, { text: text.trim() }]))) setText('')
    }}>
      <input ref={subtaskRef} className="wave-select min-w-0 flex-1" aria-label={t('Add subtask')} placeholder={t('Add subtask')} value={text} onChange={e => setText(e.target.value)} />
      <button className="workspace-button" disabled={!text.trim()} aria-label={t('Add subtask')}>+</button>
    </form>
  </fieldset>
}
