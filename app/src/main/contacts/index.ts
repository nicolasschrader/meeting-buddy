import type { ContactsStatus, ContactsSyncResult, CrmProvider, CrmPushResult } from '../../shared/types'
import type { ContactRecord, SyncedSource } from '../people'
import { loadSettings, updateSettings } from '../settings'
import type { Store } from '../store'
import { CrmError, CRM_LABEL, fetchCrmContacts, pushCrmNote, type CrmName } from './crm'
import type { MacContactsResult } from './macos'

/** provider and its token, sealed with the system keychain (never sent to the window); what the last sync of each brought */
export type ContactsSettings = {
  mac?: { lastSyncAt?: number; count?: number; lastError?: string | null; permissionDenied?: boolean }
  crm?: { provider?: CrmName; token?: string; lastSyncAt?: number; count?: number; lastError?: string | null }
}

/**
 * People from the Mac's Contacts and a CRM (HubSpot or Attio) into the People page, and a meeting's summary to the CRM.
 * Nothing runs on its own: each sync is asked for. One sync at a time. No Electron here: index.ts gives the keychain.
 */
export function createContacts(d: {
  store: Store
  settingsFile: string
  readMac(): Promise<MacContactsResult>
  /** throws when the keychain can't seal (the token is then not kept) */
  seal(plain: string): string
  open(sealed: string): string
  macSupported: boolean
  fetch?: typeof fetch
  /** people changed: the windows read again */
  peopleChanged(): void
  notify(status: ContactsStatus): void
  now?(): number
}) {
  const now = d.now ?? Date.now
  const settings = (): ContactsSettings => loadSettings(d.settingsFile).contacts ?? {}
  const save = (patch: { mac?: ContactsSettings['mac']; crm?: ContactsSettings['crm'] | null }) => {
    const s = settings()
    updateSettings(d.settingsFile, { contacts: { ...(patch.mac ? { mac: { ...s.mac, ...patch.mac } } : s.mac ? { mac: s.mac } : {}),
      ...(patch.crm === null ? {} : patch.crm ? { crm: { ...s.crm, ...patch.crm } } : s.crm ? { crm: s.crm } : {}) } })
  }
  let syncing = 0

  const status = (): ContactsStatus => {
    const { mac = {}, crm = {} } = settings()
    const provider: CrmProvider = crm.provider === 'hubspot' || crm.provider === 'attio' ? crm.provider : 'none'
    return {
      mac: { supported: d.macSupported, lastSyncAt: mac.lastSyncAt ?? null, count: mac.count ?? 0, lastError: mac.lastError ?? null, permissionDenied: mac.permissionDenied === true },
      crm: { provider, connected: provider !== 'none' && !!crm.token, lastSyncAt: crm.lastSyncAt ?? null, count: crm.count ?? 0, lastError: crm.lastError ?? null },
      syncing: syncing > 0,
    }
  }
  const busy = async <T>(run: () => Promise<T>): Promise<T> => {
    syncing++
    d.notify(status())
    try { return await run() } finally { syncing--; d.notify(status()) }
  }
  const upsert = (records: ContactRecord[], source: SyncedSource, skipped: number): ContactsSyncResult => {
    const r = d.store.upsertContacts(records, source)
    if (r.imported || r.updated) d.peopleChanged()
    return { ok: true, ...r, skipped }
  }

  let macRun: Promise<ContactsSyncResult> | null = null
  const syncMac = (): Promise<ContactsSyncResult> => macRun ??= busy(async (): Promise<ContactsSyncResult> => {
    if (!d.macSupported) return { ok: false, error: 'Contacts needs macOS.' }
    const got = await d.readMac()
    if (!got.ok) {
      save({ mac: { lastError: got.error, permissionDenied: got.permissionDenied === true } })
      return got
    }
    const result = upsert(got.contacts, 'macos', got.skipped)
    if (result.ok) save({ mac: { lastSyncAt: now(), count: result.imported + result.updated, lastError: null, permissionDenied: false } })
    return result
  }).finally(() => { macRun = null })

  const token = (): { crm: CrmName; token: string } | null => {
    const { crm } = settings()
    if (!crm?.token || (crm.provider !== 'hubspot' && crm.provider !== 'attio')) return null
    try { return { crm: crm.provider, token: d.open(crm.token) } } catch { return null }
  }
  const crmSync = async (crm: CrmName, plain: string): Promise<ContactsSyncResult> => {
    try {
      const got = await fetchCrmContacts(crm, plain, d.fetch)
      return upsert(got.contacts, crm, got.skipped)
    } catch (e) {
      return { ok: false, error: e instanceof CrmError ? e.message : `${CRM_LABEL[crm]} sync failed.` }
    }
  }
  let crmRun: Promise<ContactsSyncResult> | null = null
  const syncCrm = (): Promise<ContactsSyncResult> => crmRun ??= busy(async (): Promise<ContactsSyncResult> => {
    const t = token()
    if (!t) return { ok: false, error: 'Connect HubSpot or Attio first.' }
    const result = await crmSync(t.crm, t.token)
    save({ crm: result.ok ? { lastSyncAt: now(), count: result.imported + result.updated, lastError: null } : { lastError: result.error } })
    return result
  }).finally(() => { crmRun = null })

  return {
    status,
    syncMacContacts: syncMac,
    syncCrm,
    /** the token is tried first: one the CRM refuses is never kept */
    async configureCrm(provider: CrmName, plain: string): Promise<ContactsSyncResult> {
      const t = plain.trim()
      if (!t) return { ok: false, error: 'Paste an access token.' }
      if (crmRun) await crmRun.catch(() => undefined)
      return crmRun = busy(async (): Promise<ContactsSyncResult> => {
        let sealed: string
        try { sealed = d.seal(t) } catch { return { ok: false, error: "Meeting Buddy couldn't open secure storage, so the token was not kept." } }
        const result = await crmSync(provider, t)
        if (!result.ok) return result
        const was = settings().crm?.provider
        if (was && was !== provider) d.store.db.prepare('UPDATE people SET source = NULL, external_id = NULL, external_url = NULL WHERE source = ?').run(was)
        save({ crm: { provider, token: sealed, lastSyncAt: now(), count: result.imported + result.updated, lastError: null } })
        return result
      }).finally(() => { crmRun = null })
    },
    /** the token goes; people stay, without their CRM links */
    disconnectCrm(): ContactsStatus {
      const was = settings().crm?.provider
      if (was) d.store.db.prepare('UPDATE people SET source = NULL, external_id = NULL, external_url = NULL WHERE source = ?').run(was)
      save({ crm: null })
      d.peopleChanged()
      d.notify(status())
      return status()
    },
    /** the meeting's summary (else its own notes) as a note on each attendee's CRM record */
    async pushMeetingToCrm(meetingId: string): Promise<CrmPushResult> {
      const t = token()
      if (!t) return { ok: false, error: 'Connect HubSpot or Attio first.' }
      const meeting = d.store.meeting(meetingId)
      if (!meeting) return { ok: false, error: 'No such meeting.' }
      const notes = d.store.notes(meetingId), body = (notes.enhanced?.trim() || notes.mine?.trim() || '')
      if (!body) return { ok: false, error: 'This meeting has no notes yet.' }
      const emails = meeting.attendees.flatMap((p) => (p.email ? [p.email] : []))
      if (!emails.length) return { ok: false, error: 'Nobody at this meeting has an email address.' }
      try {
        return { ok: true, pushed: await pushCrmNote(t.crm, t.token, { emails, title: meeting.title, body, at: meeting.startedAt }, d.fetch) }
      } catch (e) {
        return { ok: false, error: e instanceof CrmError ? e.message : `${CRM_LABEL[t.crm]} did not take the note.` }
      }
    },
  }
}
export type Contacts = ReturnType<typeof createContacts>
