import { SettingsToggle } from './SettingsToggle'
import { ArrowDown, ArrowUp } from './Icons'
import { sidebarOrderOf, type SidebarNavId } from '../../../shared/sidebar'
import { createContext, useEffect, useState } from 'react'
import { DEFAULT_SIDEBAR_VISIBILITY, SIDEBAR_ITEMS, sidebarVisibilityOf, type SidebarVisibility } from '../../../shared/sidebar'
import { t } from '../../../shared/i18n'
import { toasts } from './TrashToast'

export const sidebarLabels = () => ({ today: t('Today'), upcoming: t('Upcoming'), calendar: t('Calendar'), notes: t('Notes'), tasks: t('Tasks'), meetings: t('Meetings'), people: t('People'), ask: t('Ask Buddy'), favorites: t('Favorites') })
export const sidebarRoutes: Record<SidebarNavId, string> = {
  today: '/today', upcoming: '/upcoming', calendar: '/calendar', notes: '/notes', tasks: '/timeline',
  meetings: '', people: '/people', ask: '/chat', favorites: '/favorites',
}
export const SidebarPages = createContext<SidebarNavId[]>(SIDEBAR_ITEMS.filter(id => DEFAULT_SIDEBAR_VISIBILITY[id]))

export function useSidebarPages(calendar: boolean) {
  const visible = useSidebarChoices()
  return useSidebarOrder().filter(id => visible[id] && (calendar || (id !== 'calendar' && id !== 'upcoming')))
}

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

export function useSidebarOrder() {
  const [order, setOrder] = useState(() => sidebarOrderOf(undefined))
  useEffect(() => {
    let current = true
    const off = window.yogurt.settings.onSidebarOrder(next => { current = false; setOrder(sidebarOrderOf(next)) })
    void window.yogurt.settings.get().then(p => { if (current) setOrder(sidebarOrderOf(p.sidebarOrder)) }, () => {})
    return () => { current = false; off() }
  }, [])
  return order
}

export function SidebarChoices() {
  const order = useSidebarOrder()
  const [drag, setDrag] = useState<SidebarNavId>()
  const [target, setTarget] = useState<SidebarNavId>()
  const move = async (id: SidebarNavId, index: number) => {
    if (busy || index === order.indexOf(id)) return
    const next = order.filter(k => k !== id)
    next.splice(index, 0, id)
    setBusy(true)
    try { await window.yogurt.settings.setSidebarOrder(next) }
    catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setBusy(false) }
  }
  const items = useSidebarChoices()
  const [busy, setBusy] = useState(false)
  const labels = sidebarLabels()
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
    <div className="sidebar-options">{order.map((k, i) => <div key={k} className="sidebar-option"
      data-drop={drag && target === k && drag !== k ? (i > order.indexOf(drag) ? 'after' : 'before') : undefined}
      onDragOver={e => { if (drag) { e.preventDefault(); setTarget(k) } }}
      onDrop={e => { if (drag) { e.preventDefault(); void move(drag, i) } }}>
      <span className="sidebar-grip" aria-hidden="true" draggable={!busy}
        onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); setDrag(k) }}
        onDragEnd={() => { setDrag(undefined); setTarget(undefined) }}>⠿</span>
      <label data-settings-item htmlFor={'sidebar-' + k}>{labels[k]}</label>
      <button type="button" className="ghost-btn workspace-icon" disabled={!i} aria-label={labels[k] + ' · ' + t('Move up')} onClick={() => void move(k, i - 1)}><ArrowUp size={14} /></button>
      <button type="button" className="ghost-btn workspace-icon" disabled={i === order.length - 1} aria-label={labels[k] + ' · ' + t('Move down')} onClick={() => void move(k, i + 1)}><ArrowDown size={14} /></button>
      <SettingsToggle type="button" id={'sidebar-' + k} className="settings-toggle" role="switch" aria-checked={items[k]} onClick={() => save({ [k]: !items[k] })}><span className="settings-toggle-knob" /></SettingsToggle>
    </div>)}</div>
  </fieldset>
}
