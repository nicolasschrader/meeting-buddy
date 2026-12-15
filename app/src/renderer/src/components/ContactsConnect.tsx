import { useEffect, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import type { ContactsStatus, ContactsSyncResult } from '../../../shared/types'
import { ChevronDown, LineContacts } from './Icons'

const providers = { hubspot: 'HubSpot', attio: 'Attio' }
const denied = 'Allow Meeting Buddy in System Settings → Privacy & Security → Contacts, then try again.'
const failure = 'Couldn’t reach this source. Try again.'
const count = (n: number) => `${n} ${n === 1 ? 'contact' : 'contacts'} synced`

function Sources() {
  const [status, setStatus] = useState<ContactsStatus>()
  const [provider, setProvider] = useState<keyof typeof providers>('hubspot')
  const [token, setToken] = useState('')
  const [pending, setPending] = useState<string>()
  const [error, setError] = useState<string>()
  const api = window.yogurt.contacts
  useEffect(() => {
    let initial = true
    void api.status().then(s => { if (initial) setStatus(s) }, () => { if (initial) setError(failure) })
    const off = api.onChange(s => { initial = false; setStatus(s) })
    return () => { initial = false; off() }
  }, [api])
  const run = async (action: string, operation: () => Promise<ContactsSyncResult | ContactsStatus>) => {
    setPending(action)
    setError(undefined)
    try {
      const result = await operation()
      if ('ok' in result && !result.ok && !result.permissionDenied) setError(result.error)
      setStatus('crm' in result ? result : await api.status())
    } catch { setError(failure) } finally { setPending(undefined) }
  }
  if (!status) return <p className="settings-description">{error || 'Loading sources…'}</p>
  const { mac, crm } = status
  const busy = !!pending || status.syncing
  return <div className="contact-sources">
    {mac.supported && <div className="contact-section">
      <div className="contact-line">
        <span className="settings-label">Apple Contacts</span>
        <button className="workspace-button" disabled={busy} onClick={() => void run('mac', () => api.syncMacContacts())}>
          {pending === 'mac' ? 'Syncing…' : 'Sync Mac Contacts'}
        </button>
      </div>
      <p className="settings-description" role="status">{mac.permissionDenied ? denied : mac.lastError || (mac.lastSyncAt ? count(mac.count) : 'Import contacts with email addresses from this Mac.')}</p>
    </div>}
    <div className="contact-section">
      {crm.connected && crm.provider !== 'none' ? <>
        <div className="contact-line"><span className="settings-label">{providers[crm.provider]}</span>
          <button className="workspace-button" disabled={busy} onClick={() => void run('crm', () => api.syncCrm())}>{pending === 'crm' ? 'Syncing…' : 'Sync CRM'}</button>
        </div>
        <div className="contact-line"><p className="settings-description" role="status">{crm.lastError || count(crm.count)}</p>
          <button className="ghost-btn" disabled={busy} onClick={() => void run('disconnect', () => api.disconnectCrm())}>Disconnect</button>
        </div>
      </> : <form onSubmit={e => {
        e.preventDefault()
        if (!token.trim() || busy) return
        void run('crm', () => api.configureCrm(provider, token.trim()))
        setToken('')
      }}>
        <div className="contact-line">
          <span className="settings-label">Connect a CRM</span>
          <span className="settings-select-wrap"><select className="settings-select" aria-label="CRM provider" disabled={busy}
            value={provider} onChange={e => { setProvider(e.target.value as keyof typeof providers); setToken(''); setError(undefined) }}>
            {Object.entries(providers).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select><ChevronDown size={13} /></span>
        </div>
        <div className="contact-line">
          <input type="password" className="buddy-input" autoComplete="off" disabled={busy} placeholder={`${providers[provider]} API token`}
            aria-label={`${providers[provider]} API token`} value={token} onChange={e => setToken(e.target.value)} />
          <button className="workspace-button" disabled={busy || !token.trim()}>{pending === 'crm' ? 'Syncing…' : 'Connect & sync'}</button>
        </div>
      </form>}
    </div>
    {error && error !== crm.lastError && error !== mac.lastError && <p className="text-danger" role="alert">{error}</p>}
  </div>
}

export function ContactsConnect({ settings, empty }: { settings?: boolean; empty?: boolean }) {
  if (settings) return <section><h2 className="settings-section-heading">Contacts &amp; CRM</h2>
    <div className="settings-group"><Sources /></div></section>
  return <Popover.Root>
    <Popover.Trigger className="workspace-button"><LineContacts size={14} />{empty ? 'Import from Contacts or CRM' : 'Sources'}<ChevronDown size={12} /></Popover.Trigger>
    <Popover.Portal><Popover.Positioner className="source-layer" sideOffset={7} align={empty ? 'center' : 'end'}>
      <Popover.Popup className="source-popup" aria-label="Contacts & CRM"><Sources /></Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>
}
