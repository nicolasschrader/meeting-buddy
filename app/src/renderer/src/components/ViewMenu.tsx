import { Menu } from '@base-ui/react/menu'
import { Check, LineFilter, Trash2 } from './Icons'
import { t } from '../../../shared/i18n'
import { GROUPS, LAYOUTS, SHOWS, SORTS, type TaskViewConfig } from '../../../shared/taskViews'

export const layoutLabel = (v: TaskViewConfig['layout']) => ({ list: t('List'), board: t('Board'), table: t('Table') })[v]
const groupLabel = (v: TaskViewConfig['groupBy']) => ({ date: t('Date'), priority: t('Priority') })[v]
const sortLabel = (v: TaskViewConfig['sortBy']) => ({ due: t('Due date'), priority: t('Priority'), title: t('Title'), created: t('Newest') })[v]
export const showLabel = (v: TaskViewConfig['show']) => ({ open: t('To do'), done: t('Done'), email: t('Email'), reminder: t('Reminder'), all: t('All') })[v]

/** The Tasks page's view settings, as Woday's: Layout, Group by, Sort, Show; and deleting the saved view shown */
export function ViewMenu({ view, change, remove }: { view: TaskViewConfig; change: (next: TaskViewConfig) => void; remove?: () => void }) {
  const section = <K extends keyof TaskViewConfig>(key: K, label: string, values: Array<TaskViewConfig[K]>, name: (v: TaskViewConfig[K]) => string) =>
    <Menu.Group>
      <Menu.GroupLabel className="buddy-menu-label">{label}</Menu.GroupLabel>
      <Menu.RadioGroup value={view[key]} onValueChange={v => change({ ...view, [key]: v })}>
        {values.map(v => <Menu.RadioItem key={v} value={v} data-testid={`view-${key}-${v}`}>
          {view[key] === v ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : <span aria-hidden="true" />}<span>{name(v)}</span>
        </Menu.RadioItem>)}
      </Menu.RadioGroup>
    </Menu.Group>
  return <Menu.Root modal={false}>
    <Menu.Trigger data-testid="tasks-view-menu" className="ghost-btn workspace-icon" aria-label={t('View')} title={t('View')}><LineFilter size={15} aria-hidden="true" /></Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={12} className="ask-menu-positioner">
        <Menu.Popup className="menu-entry ask-actions-menu buddy-menu" aria-label={t('View')}>
          {section('layout', t('View'), LAYOUTS, layoutLabel)}
          <Menu.Separator />
          {section('groupBy', t('Group by'), GROUPS, groupLabel)}
          <Menu.Separator />
          {section('sortBy', t('Sort'), SORTS, sortLabel)}
          <Menu.Separator />
          {section('show', t('Show tasks'), SHOWS, showLabel)}
          {remove && <><Menu.Separator /><Menu.Item className="text-danger" data-testid="tasks-view-delete" onClick={remove}><Trash2 size={14} aria-hidden="true" />{t('Delete view')}</Menu.Item></>}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
}
