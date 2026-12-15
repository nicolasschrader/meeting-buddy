import type { ContactRecord } from '../people'

/**
 * HubSpot and Attio: contacts read with the person's own token, and a meeting's summary written as a note. Requests go
 * only to api.hubapi.com and api.attio.com, each given 10 seconds. The token is never logged or put in an error.
 */
export type CrmName = 'hubspot' | 'attio'
export const CRM_TIMEOUT_MS = 10_000
/** at most this many people from one sync */
export const MAX_CRM_CONTACTS = 10_000
const HUBSPOT = 'https://api.hubapi.com', ATTIO = 'https://api.attio.com'
export const CRM_LABEL: Record<CrmName, string> = { hubspot: 'HubSpot', attio: 'Attio' }

export class CrmError extends Error {
  /** unauthorized: the token was refused (401); forbidden: this token may not read that (403) */
  constructor(readonly unauthorized: boolean, message: string, readonly forbidden = false) { super(message) }
}
type Fetch = typeof fetch
type Json = Record<string, unknown>

async function call(crm: CrmName, token: string, url: string, init: { method?: string; body?: unknown } = {}, fetchImpl: Fetch = fetch): Promise<Json> {
  let res: Response
  try {
    res = await fetchImpl(url, { method: init.method ?? 'GET', signal: AbortSignal.timeout(CRM_TIMEOUT_MS),
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) })
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    throw new CrmError(false, timedOut ? `${CRM_LABEL[crm]} did not answer in time.` : `Could not reach ${CRM_LABEL[crm]}.`)
  }
  if (res.status === 401) throw new CrmError(true, `${CRM_LABEL[crm]} refused the token. Check it has access to contacts.`)
  if (res.status === 403) throw new CrmError(false, `${CRM_LABEL[crm]} refused the token. Check it has access to contacts.`, true)
  if (!res.ok) throw new CrmError(false, `${CRM_LABEL[crm]} answered ${res.status}.`)
  try { return await res.json() as Json } catch { throw new CrmError(false, `${CRM_LABEL[crm]} gave an answer Meeting Buddy could not read.`) }
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null)
const isEmail = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) && v.length <= 320
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : [])
const httpsUrl = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v) ? v.slice(0, 2000) : null)

// ---------- HubSpot ----------

/** the link to a contact's record needs the account's id (and its region's domain) */
async function hubspotRecordBase(token: string, fetchImpl: Fetch): Promise<string | null> {
  try {
    const a = await call('hubspot', token, `${HUBSPOT}/account-info/v3/details`, {}, fetchImpl)
    const portal = typeof a.portalId === 'number' || typeof a.portalId === 'string' ? String(a.portalId) : null
    const domain = typeof a.uiDomain === 'string' && /^app(-[a-z0-9]+)?\.hubspot\.com$/.test(a.uiDomain) ? a.uiDomain : 'app.hubspot.com'
    return portal && /^\d+$/.test(portal) ? `https://${domain}/contacts/${portal}/record/0-1/` : null
  } catch (e) { if (e instanceof CrmError && e.unauthorized) throw e; return null } // anything else (403: no account scope): no links
}

async function hubspotContacts(token: string, fetchImpl: Fetch): Promise<{ contacts: ContactRecord[]; skipped: number }> {
  const base = await hubspotRecordBase(token, fetchImpl)
  const contacts: ContactRecord[] = []
  let skipped = 0, after: string | null = null
  do {
    const q = new URLSearchParams({ limit: '100', properties: 'email,firstname,lastname,company,jobtitle,phone' })
    if (after) q.set('after', after)
    const page = await call('hubspot', token, `${HUBSPOT}/crm/v3/objects/contacts?${q}`, {}, fetchImpl)
    for (const r of arr(page.results)) {
      const p = (r.properties && typeof r.properties === 'object' ? r.properties : {}) as Json, id = str(r.id)
      if (!isEmail(p.email)) { skipped++; continue }
      contacts.push({ email: p.email.trim(), name: [str(p.firstname), str(p.lastname)].filter(Boolean).join(' '), company: str(p.company), role: str(p.jobtitle), phone: str(p.phone),
        externalId: id, externalUrl: base && id && /^\d+$/.test(id) ? base + id : null })
    }
    const next = (page.paging as Json | undefined)?.next as Json | undefined
    after = str(next?.after)
  } while (after && contacts.length + skipped < MAX_CRM_CONTACTS)
  return { contacts, skipped }
}

async function hubspotNote(token: string, emails: string[], body: string, at: number, fetchImpl: Fetch): Promise<number> {
  let pushed = 0
  for (const email of emails) {
    const found = await call('hubspot', token, `${HUBSPOT}/crm/v3/objects/contacts/search`, { method: 'POST',
      body: { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] }], properties: ['email'], limit: 1 } }, fetchImpl)
    const id = str(arr(found.results)[0]?.id)
    if (!id) continue
    // 202: HubSpot's own association of a note with a contact
    await call('hubspot', token, `${HUBSPOT}/crm/v3/objects/notes`, { method: 'POST', body: { properties: { hs_note_body: body, hs_timestamp: new Date(at).toISOString() },
      associations: [{ to: { id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] } }, fetchImpl)
    pushed++
  }
  return pushed
}

// ---------- Attio ----------

const first = (v: unknown) => arr(v)[0]

async function attioPages(token: string, object: 'people' | 'companies', fetchImpl: Fetch, each: (r: Json) => void) {
  const limit = 500
  for (let offset = 0; offset < MAX_CRM_CONTACTS; offset += limit) {
    const page = await call('attio', token, `${ATTIO}/v2/objects/${object}/records/query`, { method: 'POST', body: { limit, offset } }, fetchImpl)
    const data = arr(page.data)
    data.forEach(each)
    if (data.length < limit) return
  }
}

async function attioContacts(token: string, fetchImpl: Fetch): Promise<{ contacts: ContactRecord[]; skipped: number }> {
  // a person's company is a link to a company record: their names first
  const companies = new Map<string, string>()
  try {
    await attioPages(token, 'companies', fetchImpl, (r) => {
      const id = str((r.id as Json | undefined)?.record_id), v = (r.values ?? {}) as Json, name = first(v.name)
      const label = str(name?.value) ?? str(name?.full_name)
      if (id && label) companies.set(id, label)
    })
  } catch (e) { if (e instanceof CrmError && e.unauthorized) throw e } // no companies (a token without that scope): people without them
  const contacts: ContactRecord[] = []
  let skipped = 0
  await attioPages(token, 'people', fetchImpl, (r) => {
    const v = (r.values ?? {}) as Json, id = str((r.id as Json | undefined)?.record_id)
    const emails = arr(v.email_addresses).map((e) => e.email_address).filter(isEmail)
    if (!emails.length) { skipped++; return }
    const name = first(v.name), phone = first(v.phone_numbers), company = first(v.company)
    for (const email of emails) contacts.push({ email: email.trim(), name: str(name?.full_name) ?? [str(name?.first_name), str(name?.last_name)].filter(Boolean).join(' '),
      company: companies.get(String(company?.target_record_id)) ?? null, role: str(first(v.job_title)?.value), phone: str(phone?.original_phone_number) ?? str(phone?.phone_number),
      externalId: id, externalUrl: httpsUrl(r.web_url) })
  })
  return { contacts, skipped }
}

async function attioNote(token: string, emails: string[], title: string, body: string, fetchImpl: Fetch): Promise<number> {
  let pushed = 0
  for (const email of emails) {
    const found = await call('attio', token, `${ATTIO}/v2/objects/people/records/query`, { method: 'POST', body: { filter: { email_addresses: email }, limit: 1 } }, fetchImpl)
    const id = str((first(found.data)?.id as Json | undefined)?.record_id)
    if (!id) continue
    await call('attio', token, `${ATTIO}/v2/notes`, { method: 'POST', body: { data: { parent_object: 'people', parent_record_id: id, title, format: 'plaintext', content: body } } }, fetchImpl)
    pushed++
  }
  return pushed
}

// ---------- both ----------

/** every contact with an email address (one record per address); skipped: those without one */
export function fetchCrmContacts(crm: CrmName, token: string, fetchImpl: Fetch = fetch) {
  return crm === 'hubspot' ? hubspotContacts(token, fetchImpl) : attioContacts(token, fetchImpl)
}

/** a note on the record of each address the CRM knows; the number of records it went to */
export function pushCrmNote(crm: CrmName, token: string, note: { emails: string[]; title: string; body: string; at: number }, fetchImpl: Fetch = fetch): Promise<number> {
  const emails = [...new Set(note.emails.filter(isEmail).map((e) => e.trim().toLowerCase()))].slice(0, 20)
  const title = note.title.slice(0, 200), body = note.body.slice(0, 60_000)
  return crm === 'hubspot' ? hubspotNote(token, emails, `${title}\n\n${body}`, note.at, fetchImpl) : attioNote(token, emails, title, body, fetchImpl)
}
