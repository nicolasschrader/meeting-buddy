import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../../../shared/i18n'
import type { Access, ContactsStatus, GoogleCalendarStatus } from '../../../shared/types'
import { agentRows, smartOf, useAgentStatus } from '../buddyData'
import { onMac } from '../keys'
import { WorkspaceFolders } from '../folders'
import { useTeam } from '../team'
import { AgentStatusOverview, AgentsSettings } from '../screens/Agents'
import { AiApps } from '../screens/settings/AiApps'
import { CalendarSettings, GoogleSettings } from './CalendarSettings'
import { AgentWebhooks, OtterIntegration } from './ConnectionsV2Settings'
import { ContactsConnect } from './ContactsConnect'
import { ImportSettings, useGranolaImport } from './GranolaImport'
import { LocalApiSettings } from './LocalApiSettings'
import { PhoneSettings } from './PhoneSettings'
import { RemindersSyncCard, useReminders } from './RemindersSyncCard'
import { TeamServerSettings } from './TeamServerSettings'
import { Agents, Bell, CalendarDays, FileDown, Globe, LineContacts, Link, Mail, Plug, Smartphone, Users, Webhook, X } from './Icons'

type Tile = { id: string; title: string; icon: typeof Plug; color: string; connected: boolean; detail?: string; keywords?: string; panel: ReactNode }

export function ConnectionsTileGrid({ focus, account, go, access, reload }: {
  focus?: string; account: ReactNode; go?(route: string): void; access?: Access; reload(): void
}) {
  const api = window.yogurt
  const team = useTeam()
  const automated = useContext(WorkspaceFolders)?.filter(folder => smartOf(folder).automated).length ?? 0
  const agents = useAgentStatus()
  const rows = Object.fromEntries(agentRows(agents).map(row => [row.id, row]))
  const reminders = useReminders().status
  const granola = useGranolaImport().status
  const [contacts, setContacts] = useState<ContactsStatus>()
  const [google, setGoogle] = useState<GoogleCalendarStatus>()
  const [phone, setPhone] = useState<Awaited<ReturnType<typeof api.companion.status>>>()
  const [cal, setCal] = useState<Awaited<ReturnType<typeof api.calendar.list>>>()
  const [selected, select] = useState<string>()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    let seq = 0
    const refresh = () => {
      const n = ++seq
      void api.calendar.list().then(v => { if (n === seq) setCal(v) }, () => {})
    }
    refresh()
    const off = api.calendar.onChange(refresh)
    let live = true
    void api.contacts.status().then(v => { if (live) setContacts(old => old ?? v) }, () => {})
    void api.googleCalendar.status().then(v => { if (live) setGoogle(old => old ?? v) }, () => {})
    if (onMac()) void api.companion.status().then(v => { if (live) setPhone(old => old ?? v) }, () => {})
    const stops = [off, api.contacts.onChange(setContacts), api.googleCalendar.onChange(setGoogle), onMac() && api.companion.onStatus(setPhone)]
    return () => { live = false; seq++; stops.forEach(stop => stop && stop()) }
  }, [api])
  useEffect(() => {
    if (focus === 'account' || focus === 'phone' || focus === 'import') select(focus)
  }, [focus])
  const calendars = cal?.calendars ?? []
  const apple = calendars.filter(c => !c.link && !c.id.startsWith('google:') && c.enabled)
  const feeds = calendars.filter(c => c.link && !c.id.startsWith('google:'))
  const count = (n: number) => n ? t('Calendars') + ' · ' + n : undefined
  const tiles: Tile[] = []
  if (api.capabilities.calendar) {
    if (onMac()) tiles.push({ id: 'apple', title: 'Apple Calendar', icon: CalendarDays, color: '#ef6158', connected: !!apple.length, detail: count(apple.length), panel: <CalendarSettings access={access} onAccessChanged={reload} /> })
    tiles.push({ id: 'google', title: 'Google Calendar', icon: CalendarDays, color: '#4285f4', connected: !!google?.connected, detail: count(google?.calendarsCount ?? 0), panel: <GoogleSettings names={calendars.filter(c => c.id.startsWith('google:')).map(c => c.name)} /> },
      { id: 'feed', title: t('Calendar feed'), icon: Link, color: '#9872db', connected: !!feeds.length, detail: count(feeds.length), keywords: 'ICS iCal URL', panel: <CalendarSettings connect access={access} onAccessChanged={reload} /> })
  }
  if (reminders?.supported) tiles.push({ id: 'reminders', title: t('Apple Reminders'), icon: Bell, color: '#e59b30', connected: reminders.enabled, detail: reminders.enabled ? reminders.listName : undefined, panel: <RemindersSyncCard /> })
  if (contacts?.mac.supported) tiles.push({ id: 'contacts', title: t('Contacts'), icon: LineContacts, color: '#96795c', connected: !!contacts.mac.lastSyncAt, detail: contacts.mac.lastSyncAt ? t('People') + ' · ' + contacts.mac.count : undefined, panel: <ContactsConnect settings /> })
  tiles.push({ id: 'account', title: 'Team Server', icon: Users, color: '#5776d8', connected: !!team?.connected, keywords: t('Account & Sync') + ' ' + t('Your name'), panel: <>{account}<TeamServerSettings /></> })
  if (onMac() && phone !== null) tiles.push({ id: 'phone', title: 'iPhone', icon: Smartphone, color: '#42485a', connected: !!phone?.paired, detail: phone?.paired?.name, keywords: t('Pair a phone'), panel: <PhoneSettings /> })
  tiles.push(
    { id: 'api', title: 'Local Agent API', icon: Globe, color: '#258d91', connected: !!agents.api?.running, detail: rows.api.detail, keywords: 'REST SSE', panel: <LocalApiSettings /> },
    { id: 'mcp', title: t('AI apps') + ' / MCP', icon: Plug, color: '#8760ce', connected: !!agents.mcp?.enabled, detail: rows.mcp.detail, keywords: 'Claude ChatGPT', panel: <AiApps /> },
    { id: 'crm', title: 'HubSpot / Attio', icon: Users, color: '#ed7755', connected: !!contacts?.crm.connected, detail: contacts?.crm.connected ? t('People') + ' · ' + contacts.crm.count : undefined, keywords: 'CRM', panel: <ContactsConnect settings /> },
    { id: 'import', title: 'Granola', icon: FileDown, color: '#539768', connected: !!(granola?.connected || granola?.hasKey), keywords: t('Import') + ' CSV', panel: <ImportSettings reveal /> },
    { id: 'webhooks', title: t('Webhooks'), icon: Webhook, color: '#547292', connected: !!agents.webhook?.url, keywords: 'Webhook', panel: <AgentWebhooks /> },
    { id: 'otter', title: t('Otter Mail'), icon: Mail, color: '#427bae', connected: !!agents.otter?.installed, detail: rows.otter.detail, panel: <OtterIntegration /> },
    { id: 'agents', title: t('Live status'), icon: Agents, color: '#ba657c', connected: automated > 0, detail: t('Active workspace automations') + ' · ' + automated, keywords: 'Agents AGENT.md ' + t('Active workspace automations'), panel: <><AgentStatusOverview />{go && <AgentsSettings go={go} />}</> })
  const current = tiles.find(tile => tile.id === selected)
  useEffect(() => {
    if (current) dialog.current?.showModal()
  }, [current?.id])
  return <>
    {[true, false].map(connected => {
      const items = tiles.filter(tile => tile.connected === connected)
      return <section key={String(connected)} className="connection-section">
        <h3>{connected ? t('Connected') : t('Available')} <span>{items.length}</span></h3>
        <div className="connection-grid">{items.map(({ id, title, icon: Icon, color, detail, keywords }) =>
          <button key={id} className="connection-tile" data-settings-item data-settings-keywords={keywords} data-testid={'connection-' + id}
            aria-label={title} aria-haspopup="dialog" onClick={() => select(id)}>
            <span className="connection-icon" data-app={id} style={{ backgroundColor: color }}>{id === 'google' ? <b>31</b> : id === 'apple' ? <b>{new Date().getDate()}</b> : <Icon size={24} />}</span>
            <strong>{title}</strong><small>{connected && <i />}{detail || (connected ? t('Connected') : t('Connect'))}</small>
          </button>)}</div>
      </section>
    })}
    {current && <dialog ref={dialog} className="connection-panel" aria-label={current.title} onClose={() => select(undefined)}
      onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation() }}>
      <header><strong>{current.title}</strong><button className="chrome-circle" aria-label={t('Close')} onClick={() => dialog.current?.close()}><X /></button></header>
      {current.panel}
    </dialog>}
  </>
}
