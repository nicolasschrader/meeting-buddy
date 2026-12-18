import { useEffect, useState } from 'react'
import { DEFAULT_SIDEBAR_VISIBILITY, SIDEBAR_ITEMS, sidebarVisibilityOf, type SidebarVisibility } from '../../../shared/sidebar'
import { t } from '../../../shared/i18n'
import { toasts } from './TrashToast'

const changed = 'sidebar-visibility'
export function useSidebarChoices() {
  const [items, setItems] = useState<SidebarVisibility>(DEFAULT_SIDEBAR_VISIBILITY)
  useEffect(() => {
    let seq = 0
    const read = () => {
      const request = ++seq
      void window.yogurt.settings.get().then(p => {
        if (seq === request) setItems(sidebarVisibilityOf(p.visibleSidebarItems))
      }, () => {})
    }
    const update = (e: Event) => { seq++; setItems((e as CustomEvent<SidebarVisibility>).detail) }
    read()
    window.addEventListener(changed, update)
    window.addEventListener('focus', read)
    return () => { seq++; window.removeEventListener(changed, update); window.removeEventListener('focus', read) }
  }, [])
  return items
}

export function SidebarChoices() {
  const items = useSidebarChoices()
  const [busy, setBusy] = useState(false)
  const labels = { today: t('Today'), upcoming: t('Upcoming'), calendar: t('Calendar'), notes: t('Notes'), tasks: t('Tasks'), meetings: t('Meetings'), people: t('People'), ask: t('Ask Buddy'), favorites: t('Favorites') }
  const save = async (patch: Partial<SidebarVisibility>) => {
    setBusy(true)
    try {
      const detail = await window.yogurt.settings.setSidebarVisibility(patch)
      window.dispatchEvent(new CustomEvent(changed, { detail }))
    } catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setBusy(false) }
  }
  return <fieldset className="sidebar-choices" disabled={busy} aria-label={t('Sidebar')}>
    <div className="flex items-center justify-between"><strong>{t('Sidebar')}</strong>
      <button type="button" className="workspace-button" onClick={() => void save(Object.fromEntries(SIDEBAR_ITEMS.map(k => [k, k === 'meetings'])))}>{t('Meetings only')}</button>
    </div>
    <div className="sidebar-options">{SIDEBAR_ITEMS.map(k => <label key={k}>
      <input type="checkbox" role="switch" checked={items[k]} onChange={e => void save({ [k]: e.target.checked })} />{labels[k]}
    </label>)}</div>
  </fieldset>
}
