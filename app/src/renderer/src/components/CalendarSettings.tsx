import type { Access, GoogleCalendarStatus } from '../../../shared/types'
import { PermissionRow } from './PermissionRow'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SettingsToggle } from './SettingsToggle'
import { CalendarColor } from './calendar/CalendarPicker'
import { Checkbox } from './Checkbox'
import { ChevronDown } from './Icons'
import { Loading } from './Loading'
import { LoadingContent } from './LoadingContent'
import { CalendarLinkForm } from './CalendarLinkForm'
import { moreItems, t } from '../../../shared/i18n'

function CalendarDisclosure({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const element = inner.current!
    const measure = () => setHeight(element.getBoundingClientRect().height)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return <div id={id} className="settings-calendar-disclosure" data-open={open} inert={!open || undefined} aria-hidden={!open}
    style={{ height: open ? height ?? 'auto' : 0 }}><div ref={inner}>{children}</div></div>
}

let expanded = false

export function CalendarSettings({ connect = false, access, onAccessChanged }: { connect?: boolean; access?: Access; onAccessChanged?(): void } = {}) {
  // Windows and Linux: calendars are pasted calendar links, connected and removed here (and in the first run)
  const link = !!globalThis.window?.yogurt?.capabilities?.calendarLink
  const [view, setView] = useState<Awaited<ReturnType<typeof window.yogurt.calendar.list>>>()
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(new Set<string>())
  const pending = useRef(new Set<string>())
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(expanded || link)
  const [form, setForm] = useState<'closed' | 'automatic' | 'requested'>('closed')
  const adding = form !== 'closed'
  const addButton = useRef<HTMLButtonElement>(null), restoreFocus = useRef(false)
  const closeForm = () => { restoreFocus.current = true; setForm('closed') }
  useEffect(() => {
    if (!adding && !busy && restoreFocus.current) { restoreFocus.current = false; addButton.current?.focus({ preventScroll: true }) }
  }, [adding, busy])
  useEffect(() => {
    // Offer the empty-state form without taking focus from navigation or a Settings deep link.
    if (link && view && view.status !== 'error' && !view.calendars.length) setForm(current => current === 'closed' ? 'automatic' : current)
  }, [link, view?.status, view?.calendars.length])
  useEffect(() => {
    if (connect) { setOpen(true); setForm('requested') }
  }, [connect])
  const reload = useCallback(() => {
    void window.yogurt.calendar.list().then(setView, () => setView({ status: 'error', calendars: [], hideEventsWithoutCallLink: false }))
  }, [])
  useEffect(() => { reload(); window.addEventListener('focus', reload); return () => window.removeEventListener('focus', reload) }, [reload])
  useEffect(() => window.yogurt.calendar.onChange(reload), [reload])
  const choose = async (id: string, enabled: boolean) => {
    if (pending.current.has(id)) return
    const previous = view?.calendars.find(c => c.id === id)?.enabled
    pending.current.add(id); setSaving(new Set(pending.current)); setError(false)
    setView((v) => v && { ...v, calendars: v.calendars.map((c) => c.id === id ? { ...c, enabled } : c) })
    try {
      if (!await window.yogurt.calendar.setEnabled(id, enabled)) throw new Error('Calendar unavailable')
    } catch {
      setError(true)
      setView(v => v && { ...v, calendars: v.calendars.map(c => c.id === id ? { ...c, enabled: previous ?? !enabled } : c) })
    } finally { pending.current.delete(id); setSaving(new Set(pending.current)) }
  }
  const hideWithoutLink = async () => {
    if (!view) return
    const hide = !view.hideEventsWithoutCallLink
    setError(false)
    setView(v => v && { ...v, hideEventsWithoutCallLink: hide })
    try {
      if (!await window.yogurt.calendar.setHideWithoutLink(hide)) throw new Error('Calendar unavailable')
    } catch {
      setError(true)
      setView(v => v && { ...v, hideEventsWithoutCallLink: !hide })
    }
  }
  const selected = view?.calendars.filter(c => c.enabled) ?? []
  // the Mac's own calendars, apart from calendar links next to them
  const sys = view?.systemStatus ?? view?.status
  const removeLink = async (id: string) => {
    setBusy(true); setError(false)
    try { if (!await window.yogurt.calendar.removeLink(id)) throw new Error('Calendar unavailable') } catch { setError(true) } finally { setBusy(false); reload() }
  }
  const summary = !view ? t('Loading calendars…')
    : view.status === 'error' ? t("Yogurt couldn't read your calendars.")
    : view.status !== 'granted' ? (link ? t('Connect a calendar to see your meetings.') : t('Allow calendar access to choose your calendars.'))
    : !view.calendars.length ? (link ? t('Connect a calendar to see your meetings.') : t('No calendars found on this Mac.'))
    : !selected.length ? t('No calendars selected.')
    : selected.length === 1 ? [selected[0].name, selected[0].source].filter(Boolean).join(' · ')
    : `${selected[0].name} ${moreItems(selected.length - 1)}`
  const readFailed = view?.status === 'error' || sys === 'error'
  return <section data-testid="calendar-settings">
    <h2 className="settings-section-heading">{t('Calendars')}</h2>
    <div className="settings-group settings-calendars">
      {!link && <LoadingContent pending={!access}><ul><PermissionRow kind="calendar" status={access} onAsk={() => {
        void window.yogurt.permissions.request('calendar').then(() => { reload(); onAccessChanged?.() })
      }} /></ul></LoadingContent>}
      <button type="button" data-testid="calendar-settings-toggle" aria-expanded={open} aria-controls="settings-calendar-list" onClick={() => { expanded = !open; setOpen(expanded) }} className="settings-row settings-disclosure">
        <span className="settings-row-copy">
          <LoadingContent pending={!view} skeleton={<span className="settings-label settings-calendar-summary"><span className="loading-bar" style={{ width: 150 }} /></span>}><span data-testid="calendar-settings-summary" className="settings-label settings-calendar-summary" title={summary}>{summary}</span></LoadingContent>
          <span className="settings-description block">{t('Yogurt reads these calendars and never changes them.')}</span>
        </span>
        <span className="settings-row-arrow"><ChevronDown size={16} aria-hidden="true" /></span>
      </button>
      <CalendarDisclosure id="settings-calendar-list" open={open}><div className="settings-calendar-list">
        <LoadingContent pending={!view} skeleton={<Loading layout="calendars" />}>{view && <>{readFailed && <div className="settings-row">
            <p className="settings-description settings-row-copy">{t("Yogurt couldn't read your calendars.")}</p>
            <button className="workspace-button" onClick={reload}>{t('Try again')}</button>
          </div>}
          {!link && sys === 'granted' && !view.calendars.some((c) => !c.link) && <p className="settings-row settings-description">{t('No calendars found on this Mac.')}</p>}
          {view.calendars.map((c) => <div key={c.id} data-testid="calendar-choice" className="settings-row settings-calendar-choice">
            <CalendarColor calendar={c} disabled={busy || saving.has(c.id)} onError={() => setError(true)} />
            <label className="calendar-settings-label">
              <span className="settings-row-copy"><span className="settings-label">{c.name}</span><span className="settings-description block">{c.source}</span></span>
              <Checkbox checked={c.enabled} disabled={busy || saving.has(c.id)} onChange={(e) => void choose(c.id, e.target.checked)} />
            </label>
            {c.link && <button type="button" data-testid="calendar-link-remove" className="workspace-button shrink-0" disabled={busy || saving.has(c.id)} onClick={(e) => { e.preventDefault(); void removeLink(c.id) }}>{t('Remove')}</button>}
          </div>)}</>}</LoadingContent>
        {view && view.status !== 'error' && <>
          <button ref={addButton} type="button" data-testid="calendar-link-add" className="settings-row settings-disclosure"
            aria-expanded={adding} aria-controls="settings-calendar-add" disabled={busy}
            onClick={() => { if (adding) closeForm(); else setForm('requested') }}>
            <span className="settings-row-copy"><span className="settings-label">{t('Add a calendar by link')}</span>
              {!link && <span className="settings-description block">{t("Calendars from the Mac's Calendar app appear above automatically.")}</span>}
            </span><span className="settings-row-arrow"><ChevronDown size={16} aria-hidden="true" /></span>
          </button>
          <CalendarDisclosure id="settings-calendar-add" open={adding}>
            <div className="settings-calendar-link">
              <CalendarLinkForm only={link ? undefined : 'other'} autoFocus={form === 'requested'} onCancel={closeForm} onBusyChange={setBusy}
                onConnected={() => { closeForm(); reload() }} />
            </div>
          </CalendarDisclosure>
        </>}
        {view?.status === 'granted' && view.calendars.length > 0 && <div data-testid="calendar-options" className="settings-row">
          <div className="settings-row-copy">
            <p className="settings-label">{t('Hide events without a call link')}</p>
            <p id="calendar-call-link-description" className="settings-description">{t('Keep your agenda and reminders focused on calls.')}</p>
          </div>
          <SettingsToggle type="button" data-testid="calendar-call-link-toggle" role="switch" aria-checked={view.hideEventsWithoutCallLink}
            aria-label={t('Hide events without a call link')} aria-describedby="calendar-call-link-description" disabled={busy}
            onClick={hideWithoutLink} className="settings-toggle"><span className="settings-toggle-knob" /></SettingsToggle>
        </div>}
        {error && <p role="alert" className="settings-row text-danger">{t("Couldn't update your calendars. Try again.")}</p>}
      </div></CalendarDisclosure>
    </div>
    <GoogleSettings names={view?.calendars.filter(c => c.id.startsWith('google:')).map(c => c.name)} />
  </section>
}

export function GoogleSettings({ names }: { names?: string[] }) {
  const api = window.yogurt.googleCalendar
  const [status, setStatus] = useState<GoogleCalendarStatus>()
  const [write, setWrite] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const run = async (action: () => Promise<GoogleCalendarStatus>) => {
    setBusy(true)
    setFailed(false)
    try { setStatus(await action()) }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    void run(api.status)
    return api.onChange(setStatus)
  }, [])
  const requested = write ?? status?.writeEnabled ?? false
  const scope = (enabled: boolean) => enabled ? t('Read + write (two-way time blocking)') : t('Read-only')
  return <>
    <h2 className="settings-section-heading">Google Calendar</h2>
    <div className="time-form google-settings">
      <div aria-live="polite">
        <p className="settings-label">{status?.connected ? status.email ? t('Connected as {email}', { email: status.email }) : t('Connected') : t('Not connected')}</p>
        {status?.connected && <p className="settings-description">{scope(status.writeEnabled)} · {t('Calendars')} {status.calendarsCount}
          {status.lastSyncAt && <> · {t('Last sync')} {new Date(status.lastSyncAt).toLocaleString()}</>}</p>}
        {status?.connected && !!names?.length && <p className="settings-description">{names.join(' · ')}</p>}
        {(failed || status?.lastError) && <p className="text-danger" role="alert">{status?.lastError || t("Couldn't update your calendars. Try again.")}</p>}
      </div>
      <label>{t('Access')}<select disabled={busy} value={Number(requested)} onChange={e => setWrite(e.target.value === '1')}>
        <option value="0">{scope(false)}</option><option value="1">{scope(true)}</option>
      </select></label>
      <details>
        <summary>OAuth Client ID</summary>
        <form className="time-form" onSubmit={e => {
          e.preventDefault()
          const credentials = { clientId: clientId.trim(), clientSecret: secret.trim() || undefined }
          setSecret('')
          void run(async () => {
            const result = await api.configure(credentials)
            if (result.hasClientId && !result.lastError) setClientId('')
            return result
          })
        }}>
          <p className="settings-description">{t('Enable the Google Calendar API in Google Cloud and create an OAuth client for a Desktop app.')}</p>
          <input required aria-label="OAuth Client ID" placeholder="OAuth Client ID" value={clientId} onChange={e => setClientId(e.target.value)} />
          <input type="password" autoComplete="new-password" aria-label={t('Client secret (optional)')} placeholder={t('Client secret (optional)')} value={secret} onChange={e => setSecret(e.target.value)} />
          <button className="workspace-button" disabled={busy || !clientId.trim()}>{t('Save')}</button>
        </form>
      </details>
      {!status?.hasClientId && status && <p className="settings-description">{t('Add an OAuth Client ID to connect.')}</p>}
      <div className="time-options">
        {(!status?.connected || requested !== status.writeEnabled) && <button className="workspace-button primary" disabled={busy || !status?.hasClientId}
          onClick={() => run(() => api.connect({ write: requested }))}>{t('Connect Google Calendar')}</button>}
        {status?.connected && <>
          <button className="workspace-button" disabled={busy || status.syncing} onClick={() => run(api.syncNow)}>{t('Sync now')}</button>
          <button className="workspace-button" disabled={busy} onClick={() => run(api.disconnect)}>{t('Disconnect')}</button>
        </>}
        {failed && <button className="workspace-button" disabled={busy} onClick={() => run(api.status)}>{t('Retry')}</button>}
      </div>
    </div>
  </>
}
