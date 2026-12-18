import { useEffect, useState } from 'react'
import type { RemindersStatus } from '../../../shared/types'
import { language, t } from '../../../shared/i18n'
import { ChevronDown, RotateCw } from './Icons'
import { SettingsToggle } from './SettingsToggle'
import { toasts } from './TrashToast'

export function useReminders() {
  const [status, setStatus] = useState<RemindersStatus>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const api = globalThis.window?.yogurt?.reminders
  useEffect(() => {
    if (!api) return
    let initial = true
    void api.status().then(s => { if (initial) setStatus(s) }, () => { if (initial) setFailed(true) })
    const off = api.onChange(s => { initial = false; setStatus(s); setFailed(false) })
    return () => { initial = false; off() }
  }, [api])
  const run = async (options?: Parameters<typeof api.configure>[0]) => {
    setBusy(true)
    setFailed(false)
    try {
      const next = await (options ? api.configure(options) : api.syncNow())
      setStatus(next)
      return next
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return { status, run, busy: busy || status?.syncing, failed }
}

const failure = 'Couldn’t reach Apple Reminders. Try again.'
export function RemindersButton({ go }: { go(route: string): void }) {
  const { status, run, busy } = useReminders()
  if (!status?.supported) return null
  const sync = async () => {
    if (!status.enabled) return go('/settings/connections')
    const result = await run()
    toasts.add({ title: result ? result.lastError || 'Reminders synced' : failure })
  }
  return <button className="workspace-button reminders-action" disabled={busy} onClick={sync}
    title={status.enabled ? status.lastError || 'Sync Apple Reminders now' : 'Set up Apple Reminders'}>
    <RotateCw size={13} className={status.enabled ? status.lastError ? 'text-danger' : 'text-accent' : ''} />
    {busy ? 'Syncing…' : 'Reminders'}
  </button>
}

export function RemindersSyncCard() {
  const { status, run, busy, failed } = useReminders()
  const [lists, setLists] = useState<string[]>([])
  const [listError, setListError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!status?.supported) return
    let live = true
    void window.yogurt.reminders.lists().then(result => {
      if (!live) return
      setLists(result.ok ? result.lists : [])
      setListError(result.ok ? undefined : result.error)
    }, () => { if (live) setListError(failure) })
    return () => { live = false }
  }, [status?.supported, status?.enabled, attempt])
  if (!status?.supported) return failed ? <p role="alert">{failure}</p> : null
  const error = failed ? failure : status.lastError || listError
  return <section className="reminders-card">
    <h2 className="settings-section-heading">Apple Reminders</h2>
    <div className="settings-group">
      <div className="settings-row">
        <div className="settings-row-copy"><p className="settings-label">Two-way sync</p>
          <p className="settings-description">Keep tasks and reminders up to date in both apps every two minutes.</p></div>
        <SettingsToggle className="settings-toggle" role="switch" aria-label="Two-way sync" aria-checked={status.enabled}
          disabled={busy} onClick={async () => { await run({ enabled: !status.enabled }) }}><span className="settings-toggle-knob" /></SettingsToggle>
      </div>
      <div className="settings-row">
        <label className="settings-label" htmlFor="reminders-list">Reminders list</label>
        <span className="settings-select-wrap"><select id="reminders-list" className="settings-select" value={status.listName} disabled={busy || !!listError}
          onChange={e => void run({ listName: e.target.value })}>
          {[...new Set([status.listName, ...lists])].map(name => <option key={name}>{name}</option>)}
        </select><ChevronDown size={13} /></span>
      </div>
      <div className="settings-row">
        <p role="status" className="settings-description settings-row-copy">{error || (status.lastSyncAt
          ? `Last synced ${new Date(status.lastSyncAt).toLocaleString(language(), { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not synced yet')}</p>
        {listError && <button className="ghost-btn" onClick={() => setAttempt(n => n + 1)}>{t('Try again')}</button>}
        <button className="workspace-button" disabled={!status.enabled || busy} onClick={() => void run()}><RotateCw size={13} />{busy ? 'Syncing…' : 'Sync now'}</button>
      </div>
    </div>
  </section>
}
