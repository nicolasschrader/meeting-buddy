import { t } from '../../../../shared/i18n'
import { ChevronRight } from '../../components/Icons'
import { useShortcutGroups } from '../../components/Shortcuts'

/** Settings › Shortcuts: every shortcut, and the searchable list (⌘/) one click away */
export function ShortcutsPage({ open }: { open?(): void }) {
  return <>
    <button data-testid="settings-shortcuts" className="settings-row settings-group" onClick={open}>
      <span className="settings-label settings-row-copy">{t('Keyboard shortcuts')}</span>
      <span className="settings-row-arrow"><ChevronRight size={15} aria-hidden="true" className="rtl:-scale-x-100" /></span>
    </button>
    {useShortcutGroups().map(([group, rows]) => rows.length > 0 && <section key={group} data-testid="settings-shortcut-group">
      <h3 className="settings-subheading">{group}</h3>
      <dl className="settings-group settings-shortcut-list">{rows.map(([label, keys]) =>
        <div key={label + keys} className="settings-row settings-shortcut-row" data-testid="settings-shortcut-row"><dt data-settings-item data-settings-keywords={keys}>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}
      </dl>
    </section>)}
  </>
}
