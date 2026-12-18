import { useEffect, useState, type FormEvent } from 'react'
import type { OtterStatus, WebhookDelivery, WebhookSettings } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { timeOf } from '../dates'
import { Check, CircleAlert } from './Icons'
import { LoadingContent } from './LoadingContent'
import { refreshAgentStatus, setAgentStatus } from '../buddyData'

/** where a summary or a task can be sent: product names, never translated */
const WORKS_WITH = ['Hermes', 'OpenClaw', 'Grok', 'n8n', 'Attio', 'HubSpot']
const validUrl = (url: string) => !url || /^https?:\/\/\S+$/i.test(url)

function Delivery({ delivery, fresh }: { delivery: WebhookDelivery; fresh: boolean }) {
  const detail = delivery.ok ? (delivery.status ? t('Delivered ({status})', { status: delivery.status }) : t('Delivered'))
    // a refusal carries its status; no answer at all is said in plain words, with the technical reason on hover
    : delivery.status ? t('Refused ({status})', { status: delivery.status }) : !delivery.error || delivery.error === 'fetch failed' ? t("Couldn't reach that address") : delivery.error
  return <span className="buddy-status" role={fresh ? 'status' : undefined} data-testid="webhook-delivery" data-tone={delivery.ok ? 'ok' : 'bad'} title={delivery.error ?? delivery.url}>
    {delivery.ok ? <Check size={13} strokeWidth={3} /> : <CircleAlert size={13} />}
    <span className="truncate">{fresh ? detail : t('Last delivery at {time}: {result}', { time: timeOf(delivery.at), result: detail })}</span>
  </span>
}

/** One address for every agent: summaries when they are ready, tasks when they are sent on. */
export function AgentWebhooks() {
  const [saved, setSaved] = useState<WebhookSettings>()
  const [url, setUrl] = useState('')
  /** undefined: left alone, so the saved secret stays */
  const [secret, setSecret] = useState<string>()
  const [busy, setBusy] = useState<'save' | 'test' | 'secret'>()
  const [failed, setFailed] = useState(false)
  const [tested, setTested] = useState<WebhookDelivery>()
  useEffect(() => { void window.yogurt.webhooks.get().then(s => { setSaved(s); setUrl(s.url) }, () => setFailed(true)) }, [])
  const address = url.trim()
  const dirty = !!saved && (address !== saved.url || secret !== undefined)
  const invalid = !validUrl(address)
  const store = async (kind: 'save' | 'secret', config: { url: string; secret?: string }) => {
    if (busy) return
    setBusy(kind); setFailed(false)
    try { const next = await window.yogurt.webhooks.set(config); setSaved(next); setUrl(next.url); setSecret(undefined); setTested(undefined); setAgentStatus({ webhook: next }) }
    catch { setFailed(true) }
    finally { setBusy(undefined) }
  }
  const save = (e: FormEvent) => { e.preventDefault(); if (dirty && !invalid) void store('save', { url: address, ...(secret !== undefined ? { secret } : {}) }) }
  const test = async () => {
    if (busy) return
    setBusy('test'); setFailed(false)
    try { setTested(await window.yogurt.webhooks.test()); refreshAgentStatus() } catch { setFailed(true) } finally { setBusy(undefined) }
  }
  const delivery = tested ?? saved?.lastDelivery
  return <>
    <h2 className="settings-section-heading">{t('Agent webhooks')}</h2>
    <LoadingContent pending={!saved && !failed} testId="webhooks-loading"><div data-testid="agent-webhooks" className="settings-group">
      <div className="settings-row">
        <form className="buddy-connection" onSubmit={save}>
          <div className="settings-row-copy">
            <p className="settings-label" data-settings-keywords="webhook HMAC secret agent bot Hermes OpenClaw Grok n8n Attio HubSpot CRM">{t('Send summaries and tasks to your agents')}</p>
            <p className="settings-description">{t('Yogurt posts to this address when a summary is ready and when you send a task to an agent. A workspace can use its own address instead.')}</p>
          </div>
          <div className="buddy-works-with" aria-label={t('Works with')}>{WORKS_WITH.map(name => <span key={name} className="buddy-chip quiet">{name}</span>)}</div>
          <div className="buddy-connection-fields">
            <div className="buddy-field">
              <label htmlFor="webhook-url">{t('Webhook URL')}</label>
              <input id="webhook-url" data-testid="webhook-url" data-settings-item className="buddy-input mono" dir="ltr" type="url" inputMode="url" spellCheck={false} autoComplete="off"
                placeholder="https://" value={url} aria-invalid={invalid || undefined} aria-describedby={invalid ? 'webhook-url-error' : undefined} onChange={e => setUrl(e.target.value)} />
            </div>
            <div className="buddy-field">
              <label htmlFor="webhook-secret">{t('Signing secret')}</label>
              <input id="webhook-secret" data-testid="webhook-secret" data-settings-item className="buddy-input mono" dir="ltr" type="password" spellCheck={false} autoComplete="off"
                placeholder={saved?.hasSecret ? t('Saved. Type to replace it.') : t('Optional')} value={secret ?? ''} onChange={e => setSecret(e.target.value)} />
            </div>
          </div>
          {invalid && <p id="webhook-url-error" role="alert" className="buddy-error">{t('The address must start with http:// or https://')}</p>}
          <p className="settings-description">{t('With a secret, every request carries an HMAC signature in X-Meeting-Buddy-Signature, so your agent can check it came from this computer.')}</p>
          {failed && <p role="alert" className="buddy-error">{t("Couldn't save your changes")}</p>}
          <div className="buddy-connection-actions">
            <button type="submit" data-testid="webhook-save" className="workspace-button primary" disabled={!dirty || invalid || !!busy}>{busy === 'save' ? t('Saving…') : t('Save')}</button>
            <button type="button" data-testid="webhook-test" className="workspace-button" disabled={!saved?.url || dirty || !!busy}
              title={dirty ? t('Save your changes first') : undefined} onClick={() => void test()}>{busy === 'test' ? t('Sending…') : t('Send test webhook')}</button>
            {saved?.hasSecret && secret === undefined && <button type="button" data-testid="webhook-remove-secret" className="ghost-btn" disabled={!!busy}
              onClick={() => void store('secret', { url: saved.url, secret: '' })}>{t('Remove secret')}</button>}
            {delivery && <Delivery delivery={delivery} fresh={delivery === tested} />}
          </div>
        </form>
      </div>
    </div></LoadingContent>
  </>
}

/** Otter, the mail app: found on this computer or not, and what it adds when it is. */
export function OtterIntegration() {
  const [status, setStatus] = useState<OtterStatus>()
  const [checking, setChecking] = useState(false)
  const read = () => { setChecking(true); refreshAgentStatus(); void window.yogurt.otter.status().then(setStatus, () => setStatus({ installed: false, appPath: null, devRepo: null })).finally(() => setChecking(false)) }
  useEffect(read, [])
  return <>
    <h2 className="settings-section-heading">{t('Otter')}</h2>
    <LoadingContent pending={!status} testId="otter-loading"><div data-testid="otter-integration" className="settings-group">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label" data-settings-keywords="Otter mail email draft follow-up agent bus">
            {t('Otter mail')}{' '}
            {status && <span className={`buddy-chip ms-1 ${status.installed ? 'buddy-tint' : 'quiet'}`} data-hue="green" data-testid="otter-status" data-installed={status.installed}>
              {status.installed && <i className="buddy-live-dot" />}{status.installed ? t('Installed') : t('Not detected')}
            </span>}
          </p>
          <p className="settings-description">{status?.installed
            ? t('Follow-up emails open as drafts in Otter with one click, from any task. Otter’s agents and Yogurt share one agent bus, so a task you send on reaches both.')
            : t('With Otter installed, follow-up emails open there as drafts with one click, and its agents share Yogurt’s agent bus. Until then, drafts open in your default mail app.')}</p>
          {status?.appPath ? <p className="settings-description font-mono" dir="ltr">{status.appPath}</p>
            : status?.devRepo && <p className="settings-description">{t('Its source is on this computer, but the app that opens drafts is not installed.')} <span className="font-mono" dir="ltr">{status.devRepo}</span></p>}
        </div>
        <button type="button" data-testid="otter-check" className="workspace-button settings-action" disabled={checking} onClick={read}>{t('Check again')}</button>
      </div>
    </div></LoadingContent>
  </>
}

/** Settings → General: where summaries and tasks go when they leave the app. */
export function ConnectionsV2Settings() {
  return <><AgentWebhooks /><OtterIntegration /></>
}
