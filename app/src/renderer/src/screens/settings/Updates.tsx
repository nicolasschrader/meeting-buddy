import { UpdateProgress, updateLabel } from '../../components/UpdateProgress'
import { useCallback, useEffect, useState } from 'react'
import type { UpdateStatus } from '../../../../shared/types'
import { t } from '../../../../shared/i18n'
import { LoadingContent } from '../../components/LoadingContent'
import { SettingsToggle } from '../../components/SettingsToggle'
import { useSettingSave } from './useSettingSave'

/** the version, and in a build that updates itself: the switch, what it's doing, Check now, and Restart Yogurt once a new version is ready */
export function Updates() {
  const [status, setStatus] = useState<UpdateStatus>()
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    let live = false
    const off = window.yogurt.updates.onStatus(next => { live = true; setStatus(next) })
    void window.yogurt.updates.status().then(next => { if (!live) setStatus(next) })
    return off
  }, [])
  const change = useSettingSave('updates-save-retry', useCallback(() => { void window.yogurt.updates.status().then(setStatus) }, []))
  const toggle = () => status && change.save(async () => { setStatus(await window.yogurt.updates.set(!status.on)) })
  const restart = () => void window.yogurt.updates.restart().then((ok) => setBlocked(!ok))
  const progress = updateLabel(status)
  const said = status?.available ? {
    idle: '', latest: t('Up to date'), checking: t('Checking for updates…'), error: status.errorMessage ?? t("Couldn't check for updates."),
    downloading: status.downloadPercent != null
      ? t('Downloading version {version}… {percent}%', { version: status.next ?? '', percent: status.downloadPercent })
      : t('Downloading version {version}…', { version: status.next ?? '' }), ready: t('Yogurt {version} is ready', { version: status.next ?? '' }),
  }[status.state] : ''
  return (
    <>
      <h2 className="settings-section-heading">{t('Updates')}</h2>
      <LoadingContent pending={!status} testId="updates-loading"><div data-testid="updates" className="settings-group">
        {status?.available &&
          <div className="settings-row">
            <div className="settings-row-copy">
              <p className="settings-label">{t('Update Yogurt automatically')}</p>
              <p className="settings-description">{t('New versions download in the background and install when you quit.')}</p>
            </div>
            <SettingsToggle data-testid="updates-toggle" role="switch" aria-checked={status.on} aria-label={t('Update Yogurt automatically')} onClick={toggle} className="settings-toggle">
              <span className="settings-toggle-knob" />
            </SettingsToggle>
          </div>}

        <div className="settings-row">
          <div className="settings-row-copy" aria-live="polite">
            <p data-testid="updates-version" className="settings-label">{t('Version {version}', { version: status?.version ?? '' })}</p>
            {progress && status ? <UpdateProgress status={status} /> : said && <p data-testid="updates-state" data-state={status?.state} className="settings-description">{said}</p>}
            {blocked && <p className="settings-description">{t('You can restart once the recording stops.')}</p>}
          </div>
          {!progress && status?.state === 'ready' &&
            <button data-settings-item data-testid="updates-restart" onClick={restart} className="workspace-button settings-action primary">{t('Restart Yogurt')}</button>}
          {!progress && status?.available && status.on && (status.state === 'idle' || status.state === 'latest' || status.state === 'error') &&
            <button data-settings-item data-testid="updates-check" onClick={() => void window.yogurt.updates.check()} className="workspace-button settings-action">{status.state === 'error' ? t('Try again') : t('Check now')}</button>}
        </div>
      </div></LoadingContent>
    </>
  )
}
