import { UpdateProgress, updateLabel } from './UpdateProgress'
import { useEffect, useRef, useState } from 'react'
import { DirectionProvider } from '@base-ui/react/direction-provider'
import { Menu } from '@base-ui/react/menu'
import { Tooltip } from '@base-ui/react/tooltip'
import { ActionTooltipPopup } from './ActionTooltipPopup'
import { Keyboard, LineSettings, RotateCw, SidebarSettings as Settings, Trash2 } from './Icons'
import type { UpdateStatus } from '../../../shared/types'
import { dirOf, language, t } from '../../../shared/i18n'
import { keys } from '../keys'
import { macKeys } from '../../../shared/shortcuts'
import { cornerRows, newerRelease, restartState } from './cornerMenuModel'

// Older builds saved the ready version here when the menu was opened.
const downloadedKey = 'yogurt.corner-menu.noticed-update'
function readVersion(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
function saveVersion(key: string, version: string | null) {
  try {
    if (version === null) localStorage.removeItem(key)
    else localStorage.setItem(key, version)
  } catch { /* still remembered for this session */ }
}

export function CornerMenu({ visible, section, recording, go, shortcuts }: { visible: boolean; section: string; recording: boolean; go(route: string): void; shortcuts(): void }) {
  const [{ status, downloaded }, setUpdate] = useState<{ status?: UpdateStatus; downloaded?: string | null }>({})
  const [open, setOpen] = useState(false)
  const [entering, setEntering] = useState(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [detail, setDetail] = useState('')
  const progress = updateLabel(status)
  const checking = status?.state === 'checking' || status?.state === 'downloading'
  const check = async () => {
    setPending(true); setDetail('')
    try { await window.yogurt.updates.check() }
    catch { setDetail(t('Could not check for updates. Try again.')) }
    finally { setPending(false) }
  }
  const restarting = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  const destination = useRef<'shortcuts' | 'settings' | 'trash' | null>(null)
  // A native shortcut or a narrow resize can hide the trigger while its portalled menu is open.
  useEffect(() => { if (!visible) setOpen(false) }, [visible])
  useEffect(() => {
    let active = true, updated = false
    let waiting = readVersion(downloadedKey)
    const update = (next: UpdateStatus) => {
      if (!active) return
      updated = true
      if (next.state === 'ready' && next.next && next.next !== waiting) {
        waiting = next.next
        saveVersion(downloadedKey, waiting)
      } else if (waiting && next.state !== 'ready' && !newerRelease(waiting, next.version)) {
        // A restart request can succeed before the process actually exits.
        waiting = null
        saveVersion(downloadedKey, null)
      }
      setUpdate({ status: next, downloaded: waiting })
      if (next.state !== 'ready') setFailed(false)
    }
    const off = window.yogurt.updates.onStatus(update)
    void window.yogurt.updates.status().then(next => { if (!updated) update(next) }).catch(() => {})
    return () => { active = false; off() }
  }, [])

  const restart = restartState(status, recording)
  const showRestart = restart !== 'hidden' || !!downloaded
  const updateVersion = status?.next || downloaded
  const install = async () => {
    if (restart !== 'ready' || restarting.current) return
    setDetail(''); restarting.current = true; setPending(true); setFailed(false)
    try {
      if (status?.directDownloadUrl) {
        const result = await window.yogurt.updates.installDirect()
        if (!result.ok) setDetail(result.message || t('Update failed. Try again.'))
      } else if (await window.yogurt.updates.restart()) setOpen(false)
      else setFailed(true)
    } catch { if (status?.directDownloadUrl) setDetail(t('Update failed. Try again.')); else setFailed(true) }
    finally { restarting.current = false; setPending(false) }
  }
  const finishTransition = (isOpen: boolean) => {
    if (isOpen) { setEntering(false); return }
    const next = destination.current
    if (!next) return
    destination.current = null
    // Finish the menu's focus lifecycle before the destination can accept input.
    button.current?.focus({ preventScroll: true })
    if (next === 'shortcuts') shortcuts()
    else if (next !== 'settings' || section !== '/settings') go('/' + next)
  }
  const labels = {
    shortcuts: t('Keyboard shortcuts'), settings: t('Settings'), trash: t('Trash'),
  }
  const glyphs = { shortcuts: Keyboard, settings: Settings, trash: Trash2 }
  const shortcutKeys = { shortcuts: macKeys('shortcuts'), settings: macKeys('settings'), trash: macKeys('trash') }
  const rowDot = <span className="corner-row-dot" aria-hidden="true" />
  return <DirectionProvider direction={dirOf(language())}>
    <div className="workspace-corner">
      <Menu.Root modal={false} open={visible && open} highlightItemOnHover={!entering} onOpenChangeComplete={finishTransition} onOpenChange={next => {
        setOpen(next)
        setEntering(next)
        if (next) { destination.current = null; setFailed(false) }
      }}>
        <Tooltip.Root disabled={open}>
          <Menu.Trigger ref={button} data-testid="corner-menu-button" className="workspace-icon ghost-btn corner-trigger no-drag"
            aria-label={t('Help and settings')} aria-description={progress ?? (showRestart ? t('Update ready') : undefined)}
            render={<Tooltip.Trigger delay={180} />}>
            <LineSettings size={19} className="corner-gear" aria-hidden="true" />
            {(progress || showRestart) && <span data-active={!!progress} className="corner-badge" data-testid="corner-notice-dot" aria-hidden="true" />}
          </Menu.Trigger>
          <ActionTooltipPopup label={t('Help and settings')} align="start" />
        </Tooltip.Root>
        <Menu.Portal>
          <Menu.Positioner side="top" align="start" sideOffset={8} collisionPadding={8} positionMethod="fixed" className="corner-position">
            <Menu.Popup aria-label={t('Yogurt menu')} data-testid="corner-menu" data-motion="instant" className="menu-entry corner-menu"
              data-suppress-hover={entering || undefined} onPointerMove={event => {
                if (entering && (event.movementX || event.movementY)) setEntering(false)
              }}
              finalFocus={destination.current ? false : undefined}>
              {cornerRows.map(id => {
                const Icon = glyphs[id]
                return <Menu.Item key={id} label={labels[id]} data-testid={id === 'settings' ? 'settings-open' : id === 'trash' ? 'nav-trash' : 'corner-shortcuts'}
                    aria-current={section === '/' + id ? 'page' : undefined} onClick={() => { destination.current = id; setOpen(false) }}>
                    <Icon size={15} aria-hidden="true" /><span>{labels[id]}</span><kbd>{keys(shortcutKeys[id])}</kbd>
                  </Menu.Item>
              })}
              {progress && status && <UpdateProgress status={status} />}
              {!progress && showRestart && <Menu.Item closeOnClick={false} data-testid="update-restart" disabled={restart !== 'ready' || pending} onClick={() => void install()}>
                <RotateCw size={15} aria-hidden="true" /><span>{pending ? t('Installing…') : updateVersion ? t('Update to v{version} & Restart', { version: updateVersion }) : t('Restart')}
                  {recording && <span className="corner-detail">{t('You can restart after recording')}</span>}</span>
                {rowDot}
              </Menu.Item>}
              {!progress && !showRestart && <Menu.Item closeOnClick={false} data-testid="update-check" disabled={pending || checking} onClick={() => void check()}>
                <RotateCw size={15} /><span>{pending || checking ? t('Checking…') : status?.state === 'latest' ? t('Up to date') : t('Check for updates')}</span>
              </Menu.Item>}
              {(detail || status?.state === 'error') && <p className="corner-detail" role="alert">{detail || status?.errorMessage || t('Could not check for updates. Try again.')}</p>}
              {restart === 'ready' && failed && <p className="corner-detail" role="alert">{t("Yogurt couldn't restart. Try again.")}</p>}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  </DirectionProvider>
}
