import { useEffect, useState } from 'react'
import type { LocalApiStatus } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { Check, Copy } from './Icons'
import { LoadingContent } from './LoadingContent'
import { SettingsToggle } from './SettingsToggle'
import { Swap, SwapText } from './Swap'
import { setAgentStatus } from '../buddyData'

/** the token, shown as its start only; the copy buttons put the whole token on the clipboard */
const masked = (token: string) => `${token.slice(0, 7)}${'•'.repeat(12)}`
/** the last day's meetings; an agent sends each answer's nextSince back as the next since */
const curl = (s: LocalApiStatus, token: string) => `curl -H "Authorization: Bearer ${token}" "${s.baseUrl}/api/v1/meetings?since=${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}"`

function CopyField({ testId, label, shown, value }: { testId: string; label: string; shown: string; value: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => { setCopied(false) }, [value])
  return <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md border border-line bg-bg p-1.5">
    <input data-testid={testId} data-settings-item aria-label={label} dir="ltr" readOnly value={shown} className="min-w-0 flex-1 bg-transparent px-2 font-mono text-[12px] text-muted" />
    <button data-testid={`${testId}-copy`} aria-label={t('Copy {what}', { what: label })} onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))} className="workspace-button shrink-0">
      <Swap show={copied ? 'done' : 'copy'} options={{ copy: <Copy size={14} className="text-muted" />, done: <Check size={14} className="text-muted" /> }} /><SwapText text={copied ? t('Copied') : t('Copy')} widest={t('Copied')} />
    </button>
  </div>
}

/** Settings → Connections: a REST API on this computer for agents and scripts that poll for new meetings; off until turned on */
export function LocalApiSettings() {
  const [status, setStatus] = useState<LocalApiStatus>()
  const [failed, setFailed] = useState(false)
  useEffect(() => { void window.yogurt.localApi.status().then(setStatus) }, [])
  const run = (fn: () => Promise<LocalApiStatus>) => { setFailed(false); void fn().then(api => { setStatus(api); setAgentStatus({ api }) }, () => setFailed(true)) }
  const on = !!status?.enabled
  return (
    <>
      <h2 className="settings-section-heading">{t('Local API')}</h2>
      <LoadingContent pending={!status} testId="local-api-loading"><div data-testid="local-api" className="settings-group">
        <div className="settings-row">
          <div className="settings-row-copy">
            <p className="settings-label" data-settings-keywords="REST HTTP API agents polling curl token">{t('Let agents on this computer use the local API')}</p>
            <p className="settings-description">{t('Scripts and agents on this computer can read your meetings, notes and transcripts over HTTP with a secret token. Nothing is reachable from other computers.')}</p>
            {failed && <p role="alert" className="text-danger text-xs">{t("Couldn't save your changes")}</p>}
            {on && status?.error && <p role="alert" data-testid="local-api-error" className="text-danger text-xs">
              {status.error === 'port-in-use' ? t('Port {port} is used by another app.', { port: status.port }) : t("The local API couldn't start.")}
            </p>}
          </div>
          <SettingsToggle data-testid="local-api-toggle" role="switch" aria-checked={on} aria-label={t('Let agents on this computer use the local API')}
            onClick={() => status && run(() => window.yogurt.localApi.set(!status.enabled))} className="settings-toggle">
            <span className="settings-toggle-knob" />
          </SettingsToggle>
        </div>

        {on && status && <>
          <div className="settings-row">
            <div className="settings-row-copy">
              <p className="settings-label">{t('Allow changes')}</p>
              <p className="settings-description">{t('Agents can also replace summaries and add to your notes.')}</p>
            </div>
            <SettingsToggle data-testid="local-api-writes-toggle" role="switch" aria-checked={status.allowWrites} aria-label={t('Allow changes')}
              onClick={() => run(() => window.yogurt.localApi.setWrites(!status.allowWrites))} className="settings-toggle">
              <span className="settings-toggle-knob" />
            </SettingsToggle>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <p className="settings-label">{t('Address')}</p>
              <CopyField testId="local-api-url" label={t('Address')} shown={status.baseUrl} value={status.baseUrl} />
              <p className="settings-label mt-4">{t('Token')}</p>
              <p className="settings-description">{t('Send it as Authorization: Bearer with every request. Anyone with it can read your meetings.')}</p>
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1"><CopyField testId="local-api-token" label={t('Token')} shown={masked(status.token)} value={status.token} /></div>
                <button data-testid="local-api-regenerate" onClick={() => run(() => window.yogurt.localApi.regenerateToken())} className="workspace-button settings-action mt-2 shrink-0">{t('Regenerate')}</button>
              </div>
              <p className="settings-label mt-4">{t('Example')}</p>
              <CopyField testId="local-api-curl" label={t('Example')} shown={curl(status, masked(status.token))} value={curl(status, status.token)} />
            </div>
          </div>
        </>}
      </div></LoadingContent>
    </>
  )
}
