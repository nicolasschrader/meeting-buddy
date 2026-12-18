import { useState } from 'react'
import { ChevronDown, LineTasks, MoveRight } from './Icons'
import { TaskRow } from './Tasks'
import { tx } from '../i18n'
import { toasts } from './TrashToast'
import { language, t } from '../../../shared/i18n'
import type { MeetingTask, TodayBrief } from '../../../shared/types'

/** hidden for the day it was hidden on: a new day shows what is still left over */
const hiddenKey = (dayKey: string) => `buddy.rollover.hidden.${dayKey}`

/** Open tasks left over from earlier days: one or all moved to today, or the card hidden for today. */
export function RolloverCard({ dayKey, days, go, isDone, toggle }: {
  dayKey: string; days: TodayBrief['overdueByDay']; go: (route: string) => void
  isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void
}) {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(hiddenKey(dayKey)) === '1' } catch { return false } })
  const [selected, select] = useState<string>()
  const groups = days.filter(d => d.tasks.length).sort((a, b) => b.day.localeCompare(a.day))
  const active = groups.find(d => d.day === selected) ?? groups[0]
  if (hidden || !active) return null
  const label = (group: typeof active, full = false) => new Date(group.tasks[0].dueAt!).toLocaleDateString(language(), full ? { weekday: 'long', month: 'short', day: 'numeric' } : { weekday: 'long' })
  const move = (ids: string[]) => void window.yogurt.tasks.moveToToday(ids).then(n => { if (!n) throw new Error('not moved') })
    .catch(() => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))
  const hide = () => { setHidden(true); try { localStorage.setItem(hiddenKey(dayKey), '1') } catch { /* hidden for this visit */ } }
  return <section className="buddy-rollover" data-testid="today-rollover" aria-labelledby="today-rollover-title">
    <div className="roll-tabs">
      {groups.slice(0, 4).map(group => <button key={group.day} title={label(group, true)} aria-pressed={group === active} onClick={() => select(group.day)}>{label(group)}</button>)}
      {groups.length > 4 && <label data-selected={groups.indexOf(active) >= 4}>
        {groups.indexOf(active) >= 4 ? label(active, true) : t('{n} more', { n: groups.length - 4 })}<ChevronDown size={13} />
        <select aria-label={t('Earlier')} value={groups.indexOf(active) >= 4 ? active.day : ''} onChange={e => select(e.target.value)}>
          <option value="" disabled>{t('Earlier')}</option>
          {groups.slice(4).map(group => <option key={group.day} value={group.day}>{label(group, true)}</option>)}
        </select>
      </label>}
    </div>
    <div className="roll-sheet">
      <h2 id="today-rollover-title">{tx('From {day} you still have {tasks}', {
        day: label(active), tasks: <span className="buddy-chip neutral"><LineTasks size={14} />{t('{count} tasks', { count: active.tasks.length })}</span>,
      })}</h2>
      <ul className="buddy-list">{active.tasks.map(task => <TaskRow key={task.id} task={task} done={isDone(task)} go={go} onToggle={toggle}
        action={<button type="button" className="ghost-btn buddy-rollover-one" title={t('Move to today')} aria-label={t('Move to today')} data-testid="today-rollover-move" onClick={() => move([task.id])}><MoveRight /></button>} />)}</ul>
      <div className="buddy-rollover-actions">
        <button type="button" className="buddy-rollover-all" data-testid="today-rollover-all" onClick={() => move(active.tasks.map(task => task.id))}>{t('Move all to today')}</button>
        <button type="button" className="ghost-btn" data-testid="today-rollover-hide" onClick={hide}>{t('Hide')}</button>
      </div>
    </div>
  </section>
}
