import { Popover } from '@base-ui/react/popover'
import { ListChecks } from './Icons'
import { useEffect, useState } from 'react'
import type { GoogleCalendarStatus, MeetingTask, TaskScheduleResult } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { Modal, ModalClose } from './Modal'
import { toasts } from './TrashToast'

export const taskDragType = 'application/x-buddy-task'
const failed = () => t("Yogurt couldn't make that change. Try again.")
function check(result: TaskScheduleResult) {
  if (!result.task) throw new Error()
  if (['not-connected', 'read-only', 'failed'].includes(result.google))
    toasts.add({ title: result.error || t('Saved locally. Google Calendar could not sync.') })
}
export function taskDrag(task: MeetingTask) {
  return {
    draggable: true,
    onDragStart(e: React.DragEvent) {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(taskDragType, task.id)
    },
  }
}

function duration(task: MeetingTask) {
  return task.scheduledEnd && task.scheduledStart
    ? Math.round((task.scheduledEnd - task.scheduledStart) / 60000) : task.estimatedMinutes ?? 30
}

export async function schedule(task: MeetingTask, start: number, minutes = duration(task), syncToGoogle?: boolean) {
  check(await window.yogurt.tasks.schedule(task.id, { start, end: start + minutes * 60000,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone, syncToGoogle, calendarId: task.googleCalendarId }))
}

export function TimeBlock({ task, close }: { task: MeetingTask; close: () => void }) {
  const [google, setGoogle] = useState<GoogleCalendarStatus>()
  const [sync, setSync] = useState(!!task.googleEventId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [minutes, setMinutes] = useState(String(duration(task)))
  const [date, setDate] = useState(() => {
    const d = new Date(task.scheduledStart ?? Math.ceil(Date.now() / 900000) * 900000)
    return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  useEffect(() => {
    void window.yogurt.googleCalendar.status().then(setGoogle, () => setError(true))
    return window.yogurt.googleCalendar.onChange(setGoogle)
  }, [])
  const save = async (action: 'estimate' | 'block' | 'remove') => {
    setBusy(true)
    try {
      if (action === 'remove') check(await window.yogurt.tasks.unschedule(task.id, { removeFromGoogle: sync && !!google?.writeEnabled }))
      else {
        if (!await window.yogurt.tasks.setEstimate(task.id, minutes ? Number(minutes) : null)) throw new Error()
        if (action === 'block') await schedule(task, +new Date(date), Number(minutes), google?.writeEnabled ? sync : undefined)
      }
      close()
    } catch { setError(true); setBusy(false) }
  }
  const valid = Number.isInteger(+minutes) && +minutes > 0 && +minutes <= 1440
  return <Modal title={t('Plan time')} description={task.text} busy={busy} onCancel={close}>
    <form className="time-form" onSubmit={e => { e.preventDefault(); void save('block') }}>
      <label>{t('Estimate (minutes)')}<input data-dialog-focus type="number" min="1" max="1440" required value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
      <div className="time-options">{[15,30,45,60,90].map(n => <button key={n} type="button" className="workspace-button" aria-pressed={+minutes === n} onClick={() => setMinutes(String(n))}>{n}</button>)}</div>
      <label>{t('Start')}<input type="datetime-local" required value={date} onChange={e => setDate(e.target.value)} /></label>
      {google?.connected && (google.writeEnabled ? <label><input type="checkbox" checked={sync} onChange={e => setSync(e.target.checked)} />{t('Sync as Busy block to Google Calendar')}</label>
        : <p className="settings-description">{t('Reconnect with write access to sync time blocks.')}</p>)}
      {task.googleEventId && (!sync || (google && !google.writeEnabled)) && <p>{t('The existing Google event will stay in place.')}</p>}
      {error && <p role="alert">{failed()}</p>}
      <div className="time-options">
        {task.scheduledStart != null && <button className="workspace-button" type="button" disabled={busy || (!!task.googleEventId && !google)} onClick={() => save('remove')}>{t('Unschedule')}{sync && google?.writeEnabled && ' · Google Calendar'}</button>}
        <button type="button" className="workspace-button" disabled={busy || (!!minutes && !valid)} onClick={() => save('estimate')}>{minutes ? t('Save estimate') : t('Clear estimate')}</button>
      </div>
      <div className="time-options">
        <ModalClose type="button" className="workspace-button" disabled={busy}>{t('Cancel')}</ModalClose>
        <button className="workspace-button primary" disabled={busy || !valid}>{t('Schedule')}</button>
      </div>
    </form>
  </Modal>
}

export function CalendarTasks({ tasks }: { tasks: MeetingTask[] }) {
  const [open, setOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [editing, setEditing] = useState<MeetingTask>()
  return <>
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="workspace-button cal-tasks-trigger" data-testid="calendar-tasks">
        <ListChecks size={15} />{t('Tasks')}{tasks.length > 0 && <span>{tasks.length}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="source-layer" data-dragging={dragging || undefined} align="start" sideOffset={6} collisionPadding={12}>
          <Popover.Popup className="source-popup cal-tasks" onDragStart={() => requestAnimationFrame(() => setDragging(true))}
            onDragEnd={() => { setDragging(false); setOpen(false) }}>
            <Popover.Title>{t('Unscheduled tasks')} · {tasks.length}</Popover.Title>
            {tasks.map(task => <div key={task.id} className="cal-plan-row" {...taskDrag(task)}>
              <span>{task.text}</span>
              <small>{duration(task)}m</small>
              <button type="button" className="workspace-button" onClick={() => { setOpen(false); setEditing(task) }}>
                {t('Schedule')}
              </button>
            </div>)}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    {editing && <TimeBlock task={editing} close={() => setEditing(undefined)} />}
  </>
}
