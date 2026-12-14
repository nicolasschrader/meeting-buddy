import { useState } from 'react'
import { ChevronDown } from './Icons'
import { TaskRow } from './Tasks'
import { dayLabel } from '../dates'
import { toasts } from './TrashToast'
import { t } from '../../../shared/i18n'
import type { MeetingTask, TodayBrief } from '../../../shared/types'

/** hidden for the day it was hidden on: a new day shows what is still left over */
const hiddenKey = (dayKey: string) => `buddy.rollover.hidden.${dayKey}`

/** Open tasks left over from earlier days: one or all moved to today, or the card hidden for today. */
export function RolloverCard({ dayKey, days, go, isDone, toggle }: {
  dayKey: string; days: TodayBrief['overdueByDay']; go: (route: string) => void
  isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void
}) {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(hiddenKey(dayKey)) === '1' } catch { return false } })
  const [open, setOpen] = useState(true)
  const tasks = days.flatMap(d => d.tasks)
  if (hidden || !tasks.length) return null
  const move = (ids: string[]) => void window.yogurt.tasks.moveToDay(ids, dayKey).then(n => { if (!n) throw new Error('not moved') })
    .catch(() => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))
  const hide = () => { setHidden(true); try { localStorage.setItem(hiddenKey(dayKey), '1') } catch { /* hidden for this visit */ } }
  return <section className="buddy-rollover" data-testid="today-rollover" aria-labelledby="today-rollover-title">
    <header className="buddy-rollover-head">
      <button type="button" className="buddy-rollover-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown size={14} aria-hidden="true" className="buddy-rollover-chevron" />
        <h2 id="today-rollover-title">{t('Still open from earlier days')}</h2>
        <span className="buddy-count">{tasks.length}</span>
      </button>
      <div className="buddy-rollover-actions">
        <button type="button" className="ghost-btn" data-testid="today-rollover-hide" onClick={hide}>{t('Hide')}</button>
        <button type="button" className="buddy-rollover-all" data-testid="today-rollover-all" onClick={() => move(tasks.map(task => task.id))}>{t('Move all to today')}</button>
      </div>
    </header>
    {open && days.map(d => <div key={d.day} className="buddy-rollover-day">
      <h3>{dayLabel(d.tasks[0].dueAt!, { weekday: true })}</h3>
      <ul className="buddy-list">{d.tasks.map(task => <TaskRow key={task.id} task={task} done={isDone(task)} go={go} onToggle={toggle}
        action={<button type="button" className="workspace-button buddy-rollover-one" data-testid="today-rollover-move" onClick={() => move([task.id])}>{t('Move to today')}</button>} />)}</ul>
    </div>)}
  </section>
}
