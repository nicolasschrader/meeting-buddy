import { InboxRail, type useRailView } from './InboxAgentRail'
import { Peek } from './Peek'
import { t } from '../../../shared/i18n'
import type { PeekTarget } from '../../../shared/links'

/** The right-hand card: a list to work through (Inbox, Today, Upcoming, Overdue), or one thing opened beside the page */
export function RightPanel({ go, route, peek, closePeek, lists }: { lists: ReturnType<typeof useRailView>; go: (route: string) => void; route: string; peek?: PeekTarget; closePeek: () => void }) {
  return <aside id="workspace-rail" className="workspace-rail" data-testid="right-panel" data-peek={!!peek} aria-label={peek ? t('Preview') : t('Lists')}>
    {peek && <Peek key={`${peek.kind}:${peek.id}`} target={peek} go={go} close={closePeek} />}
    {/* kept while a peek shows, so the row that opened it is still there to take the focus back */}
    <div hidden={!!peek} className="rail-lists"><InboxRail {...lists} go={go} route={route} /></div>
  </aside>
}
