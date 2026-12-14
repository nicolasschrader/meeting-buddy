import { LineOpenExternal } from './Icons'
import { InlineError } from './InlineError'
import { QuickAddTask, TaskRow } from './Tasks'
import { useTaskList } from '../buddyData'
import { t } from '../../../shared/i18n'

/** The right-hand card: what is still to do. */
export function InboxRail({ go, route }: { go: (route: string) => void; route: string }) {
  const inbox = useTaskList({ open: true, sync: route })
  return <aside id="workspace-rail" className="workspace-rail" data-testid="inbox-rail" aria-label={t('Inbox')}>
    <section className="rail-section rail-inbox" aria-labelledby="rail-inbox-title">
      <header className="rail-head">
        <h2 id="rail-inbox-title">{t('Inbox')}</h2>
        {inbox.openCount !== undefined && <span className="rail-count" data-testid="rail-inbox-count">{inbox.openCount}</span>}
        <button type="button" className="ghost-btn workspace-icon" data-testid="rail-all-tasks" aria-label={t('All tasks')} title={t('All tasks')} onClick={() => go('/timeline')}><LineOpenExternal size={15} aria-hidden="true" /></button>
      </header>
      <QuickAddTask compact placeholder={t('New task')} />
      <div className="rail-scroll" tabIndex={-1}>
        {inbox.failed && !inbox.tasks ? <InlineError testId="rail-read-error" retry={inbox.reload} />
          : !inbox.tasks ? <div aria-hidden="true"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>
          : !inbox.tasks.length ? <p className="rail-empty" data-testid="rail-no-tasks"><strong>{t('Inbox zero')}</strong>{t('Next steps from your summaries land here.')}</p>
          : <ul className="rail-tasks" data-testid="rail-tasks">{inbox.tasks.map(task => <TaskRow key={task.id} task={task} done={inbox.isDone(task)} go={go} onToggle={inbox.toggle} />)}</ul>}
      </div>
    </section>
  </aside>
}
