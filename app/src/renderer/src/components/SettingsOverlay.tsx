import { useEffect, useRef, type ReactNode } from 'react'
import { t } from '../../../shared/i18n'
import { LineClose } from './Icons'

/** Settings as a sheet over the page it was opened from: its own list of sections, the page dimmed behind it. */
export function SettingsOverlay({ close, sidebar, children }: { close(): void; sidebar: ReactNode; children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    if (!sheet.current?.contains(document.activeElement)) sheet.current?.focus({ preventScroll: true })
    // the page is inert until this commit ends; give its focus back once it can take it
    return () => queueMicrotask(() => { if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true }) })
  }, [])
  return <div className="settings-overlay no-drag" data-testid="settings-overlay">
    <div className="settings-overlay-backdrop" data-testid="settings-backdrop" aria-hidden="true" onClick={close} />
    <div ref={sheet} className="settings-sheet" data-testid="settings-sheet" role="dialog" aria-modal="true" aria-label={t('Settings')} tabIndex={-1}>
      <div className="settings-sheet-nav">{sidebar}</div>
      <div className="settings-sheet-page">{children}</div>
      <button type="button" className="chrome-circle settings-back" data-testid="settings-back" aria-label={t('Back to app')} title={t('Back to app')} onClick={close}><LineClose size={16} aria-hidden="true" /></button>
    </div>
  </div>
}
