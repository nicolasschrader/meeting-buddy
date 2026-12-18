import { sidebarLabels, SidebarPages } from './SidebarChoices'
import { useContext, useState } from 'react'
import { Search, X } from './Icons'
import { t } from '../../../shared/i18n'
import { Modal, ModalClose } from './Modal'
import { keys, onMac } from '../keys'
import { shortcutsFor, type ShortcutGroup } from '../../../shared/shortcuts'

const GROUPS: Record<ShortcutGroup, () => string> = {
  go: () => t('Go to'), create: () => t('Create'), general: () => t('General'), blocks: () => t('Blocks'),
  edit: () => t('Edit'), window: () => t('Window'), view: () => t('View'),
}

/** every shortcut this computer has, by group, as the list and Settings › Shortcuts show them */
export function useShortcutGroups(): (readonly [string, readonly (readonly [string, string])[]])[] {
  const pages = useContext(SidebarPages)
  const labels = sidebarLabels()
  const positions = pages.map((id, i) => [labels[id], keys(`⌘${i + 1}`)] as const)
  const listed = shortcutsFor(onMac() ? 'darwin' : 'other').filter(s => !s.global && !/^⌘[1-9]$/.test(s.keys) && (s.id !== 'agenda' || window.yogurt.capabilities.calendar))
  const rows = (group: ShortcutGroup) => listed.filter(s => s.group === group).map(s => [s.label(), keys(s.keys)] as const)
  return [
    [GROUPS.go(), [...positions, ...rows('go')]], [GROUPS.create(), rows('create')], [GROUPS.general(), rows('general')], [GROUPS.blocks(), rows('blocks')],
    [t('Search and commands'), [[t('Navigate'), '↑ ↓'], [t('Select'), '↵'], [t('Close'), 'esc']]],
    [t('Transcript'), [[t('Navigate'), '↑ ↓ ↖ ↘'], [t('Play'), '↵ / ␣']]],
    [GROUPS.edit(), rows('edit')], [GROUPS.window(), rows('window')], [GROUPS.view(), rows('view')],
  ]
}

export function Shortcuts({ onClose }: { onClose(): void }) {
  const [query, setQuery] = useState('')
  const groups = useShortcutGroups()
  const words = query.trim().toLocaleLowerCase().split(/\s+/)
  const matching = groups.map(([group, rows]) => ({ group, rows: rows.filter(([label]) => words.every(word => `${group} ${label}`.toLocaleLowerCase().includes(word))) }))
  return <Modal testId="shortcuts-dialog" title={t('Keyboard shortcuts')} onCancel={onClose}>
    <ModalClose className="ghost-btn workspace-icon shortcuts-close" aria-label={t('Close')}><X size={17} aria-hidden="true" /></ModalClose>
    <label className="shortcuts-search"><Search size={16} aria-hidden="true" /><input data-dialog-focus value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search')} aria-label={t('Search')} /></label>
    <div className="shortcuts-list">
      {matching.map(({ group, rows }) => rows.length > 0 && <section key={group}><h3>{group}</h3><dl>{rows.map(([label, keys]) =>
        <div data-testid="shortcut-row" key={label + keys}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}
      </dl></section>)}
      {!matching.some(g => g.rows.length) && <p className="shortcuts-empty">{t('Nothing found for “{query}”.', { query })}</p>}
    </div>
  </Modal>
}
