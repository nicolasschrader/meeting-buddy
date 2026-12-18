import { UrgencyBadge, byUrgency } from './TaskDetails'
import { TaskTimer } from './TaskTimer'
import { useState } from 'react'
import { ChevronDown, ChevronUp, Flag } from './Icons'
import { TaskCheck } from './Tasks'
import { dayLabel, timeOf } from '../dates'
import { usePeek } from '../peek'
import { t } from '../../../shared/i18n'
import { sortTasks, type TaskSortBy } from '../../../shared/taskViews'
import type { MeetingTask } from '../../../shared/types'

export const priorityLabel = (p: number) => [t('No priority'), t('High'), t('Medium'), t('Low')][p] ?? t('No priority')

/** Every task as a row; a column's head sorts by it, again to turn the order round */
export function TaskTable({ tasks, urgencySort, sortBy, isDone, toggle }: { tasks: MeetingTask[]; urgencySort?: boolean; sortBy: TaskSortBy; isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void }) {
  const peek = usePeek()
  const [sort, setSort] = useState<{ by: TaskSortBy; desc: boolean }>({ by: sortBy, desc: false })
  const [seen, setSeen] = useState(sortBy)
  if (seen !== sortBy) { setSeen(sortBy); setSort({ by: sortBy, desc: false }) }
  const rows = sortTasks(tasks, sort.by, sort.desc)
  if (urgencySort) rows.sort(byUrgency)
  const head = (by: TaskSortBy, label: string) => <th scope="col" aria-sort={sort.by === by ? (sort.desc ? 'descending' : 'ascending') : undefined}>
    <button type="button" data-testid={`task-table-sort-${by}`} onClick={() => setSort(s => ({ by, desc: s.by === by ? !s.desc : false }))}>
      {label}{sort.by === by && (sort.desc ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />)}
    </button>
  </th>
  return <div className="task-table-wrap">
    <table className="task-table" data-testid="task-table">
      <thead><tr>{head('title', t('Title'))}{head('due', t('Due date'))}{head('priority', t('Priority'))}<th scope="col">{t('Meeting')}</th></tr></thead>
      <tbody>{rows.map(task => {
        const done = isDone(task)
        return <tr key={task.id} data-testid="task-table-row" data-done={done}>
          <td><span className="task-table-title">
            <TaskCheck checked={done} priority={task.priority ?? 0} onChange={next => toggle(task, next)} label={done ? t('Mark “{task}” as open', { task: task.text }) : t('Mark “{task}” as done', { task: task.text })} />
            <button type="button" className="buddy-task-text" onClick={() => peek({ kind: 'task', id: task.id })}>{task.text}</button>
            <UrgencyBadge task={task} /><TaskTimer task={task} />
          </span></td>
          <td className="task-table-muted">{task.dueAt != null ? `${dayLabel(task.dueAt)}${task.hasDueTime ? ` ${timeOf(task.dueAt)}` : ''}` : task.dueDate ?? ''}</td>
          <td>{!!task.priority && <span className="task-table-priority"><Flag size={14} className="buddy-priority-flag" data-priority={task.priority} aria-hidden="true" />{priorityLabel(task.priority)}</span>}</td>
          <td className="task-table-muted">{task.meetingKind !== 'day' && task.meetingId ? <button type="button" className="task-table-link" onClick={() => peek({ kind: task.meetingKind === 'note' ? 'note' : 'meeting', id: task.meetingId! })}>{task.meetingTitle || t('Meeting')}</button> : null}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}
