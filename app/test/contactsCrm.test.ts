import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { initMeetings } from '../src/main/meeting'
import { createContacts } from '../src/main/contacts/index'
import { CONTACTS_SCRIPT, readMacContacts } from '../src/main/contacts/macos'
import { CRM_TIMEOUT_MS, fetchCrmContacts, pushCrmNote } from '../src/main/contacts/crm'
import { loadSettings } from '../src/main/settings'

let store: Store, dir: string, settingsFile: string
beforeEach(() => { store = openStore(':memory:'); initMeetings(store); dir = mkdtempSync(join(tmpdir(), 'cc-')); settingsFile = join(dir, 'settings.json') })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
/** a fake CRM: answers by method and path; every request kept */
function fakeFetch(routes: Record<string, (body: Record<string, unknown> | undefined, url: URL) => Response>) {
  const calls: Array<{ method: string; url: URL; body?: Record<string, unknown>; headers: Record<string, string>; signal?: AbortSignal | null }> = []
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET', body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body, headers: init?.headers as Record<string, string>, signal: init?.signal })
    const route = routes[`${method} ${url.pathname}`]
    return route ? route(body, url) : json({ message: 'not found' }, 404)
  })
  return { fetch: f as unknown as typeof fetch, calls }
}
const seal = (plain: string) => `sealed:${Buffer.from(plain).toString('base64')}`
const open = (sealed: string) => Buffer.from(sealed.slice('sealed:'.length), 'base64').toString()
const contactsWith = (o: Partial<Parameters<typeof createContacts>[0]> = {}) => createContacts({ store, settingsFile, macSupported: true, seal, open,
  readMac: async () => ({ ok: true, contacts: [], skipped: 0 }), peopleChanged: () => {}, notify: () => {}, now: () => 5000, ...o })

const HUBSPOT = {
  'GET /account-info/v3/details': () => json({ portalId: 12345, uiDomain: 'app-eu1.hubspot.com' }),
  'GET /crm/v3/objects/contacts': (_b: unknown, url: URL) => url.searchParams.get('after') === 'p2'
    ? json({ results: [{ id: '902', properties: { email: 'NoAh@Example.com', firstname: 'Noah', lastname: 'Berg', company: 'Example', jobtitle: 'CTO' } }] })
    : json({ results: [{ id: '901', properties: { email: 'ann@example.com', firstname: 'Ann', lastname: 'Lee', company: 'Example', jobtitle: 'CEO', phone: '+49 1' } },
      { id: '903', properties: { firstname: 'No', lastname: 'Mail' } }], paging: { next: { after: 'p2' } } }),
}

describe('the Mac\'s Contacts', () => {
  it('reads contacts with a constant script, one record per address; people without one are skipped', async () => {
    const runner = vi.fn(async () => JSON.stringify([
      { id: 'c1', name: 'Ann Lee', company: 'Example', role: 'CEO', emails: ['ann@example.com', 'ann@home.example'], phone: '+49 1' },
      { id: 'c2', name: 'No Mail', company: null, role: null, emails: [], phone: null },
      { id: 'c3', name: 'Bad', emails: ['not an address'] },
    ]))
    const got = await readMacContacts({ runner, platform: 'darwin' })
    expect(runner).toHaveBeenCalledWith(['-l', 'JavaScript', '-e', CONTACTS_SCRIPT], {})
    expect(got).toEqual({ ok: true, skipped: 2, contacts: [
      { email: 'ann@example.com', name: 'Ann Lee', company: 'Example', role: 'CEO', phone: '+49 1', externalId: 'c1', externalUrl: null },
      { email: 'ann@home.example', name: 'Ann Lee', company: 'Example', role: 'CEO', phone: '+49 1', externalId: 'c1', externalUrl: null },
    ] })
  })

  it('no permission is a clear answer, never a crash', async () => {
    const got = await readMacContacts({ runner: async () => { throw new Error('execution error: Not authorized to send Apple events to Contacts. (-1743)') }, platform: 'darwin' })
    expect(got).toMatchObject({ ok: false, permissionDenied: true, error: expect.stringMatching(/System Settings/) })
    expect(await readMacContacts({ runner: async () => 'nonsense', platform: 'darwin' })).toMatchObject({ ok: false })
    expect(await readMacContacts({ platform: 'linux' })).toMatchObject({ ok: false })
    const c = contactsWith({ readMac: () => readMacContacts({ runner: async () => { throw new Error('Not authorized (-1743)') }, platform: 'darwin' }) })
    expect(await c.syncMacContacts()).toMatchObject({ ok: false, permissionDenied: true })
    expect(c.status().mac).toMatchObject({ permissionDenied: true, lastError: expect.stringMatching(/Contacts/) })
  })

  it('upserts into People by address without touching meeting history or the person\'s own fields', async () => {
    const m = store.createMeeting({ endedAt: 2000, eventId: null, app: null, attendees: [{ name: 'ann', email: 'ann@example.com' }], state: 'done', kind: 'meeting', title: 'Kickoff', startedAt: 1000 })
    store.updatePerson('ann@example.com', { role: 'Founder' })
    const before = store.db.prepare('SELECT first_seen, last_seen FROM people WHERE email = ?').get('ann@example.com')
    const c = contactsWith({ readMac: async () => ({ ok: true, skipped: 0, contacts: [
      { email: 'ANN@example.com', name: 'Ann Lee', company: 'Example', role: 'CEO', phone: '+49 1', externalId: 'c1', externalUrl: null },
      { email: 'bo@example.org', name: 'Bo Sand', company: 'Org', role: null, phone: null, externalId: 'c2', externalUrl: null },
    ] }) })
    expect(await c.syncMacContacts()).toEqual({ ok: true, imported: 1, updated: 1, skipped: 0 })
    expect(store.db.prepare('SELECT first_seen, last_seen FROM people WHERE email = ?').get('ann@example.com')).toEqual(before)
    const list = store.peopleList()
    expect(list.find((p) => p.email === 'ann@example.com')).toMatchObject({ name: 'Ann Lee', role: 'Founder', company: 'Example', meetings: 1, source: 'macos' })
    expect(list.find((p) => p.email === 'bo@example.org')).toMatchObject({ name: 'Bo Sand', company: 'Org', meetings: 0, source: 'macos' })
    expect(store.person('bo@example.org')).toMatchObject({ source: 'macos', company: 'Org' })
    // the meeting's own attendee list stays as recorded; its names read through People, as for any name seen
    expect(JSON.parse(String((store.db.prepare('SELECT attendees FROM meetings WHERE id = ?').get(m.id) as { attendees: string }).attendees))).toEqual([{ name: 'ann', email: 'ann@example.com' }])
    expect(await c.syncMacContacts()).toEqual({ ok: true, imported: 0, updated: 2, skipped: 0 })
    expect(store.peopleList().filter((p) => p.email === 'bo@example.org')).toHaveLength(1)
    expect(c.status().mac).toMatchObject({ lastSyncAt: 5000, count: 2, lastError: null, permissionDenied: false })
  })

  it('an attendee of a trashed meeting does not come back to People through the contacts pass', async () => {
    const m = store.createMeeting({ endedAt: 2000, eventId: null, app: null, attendees: [{ name: 'Gone', email: 'gone@example.com' }], state: 'done', kind: 'meeting', title: 'Old', startedAt: 1000 })
    store.trashMeeting(m.id)
    expect(store.peopleList().map((p) => p.email)).not.toContain('gone@example.com')
  })
})

describe('HubSpot and Attio', () => {
  it('HubSpot: every page of contacts, with its record link, the token as a Bearer and a 10 s limit', async () => {
    const { fetch, calls } = fakeFetch(HUBSPOT)
    const got = await fetchCrmContacts('hubspot', 'pat-secret', fetch)
    expect(got.skipped).toBe(1)
    expect(got.contacts).toEqual([
      { email: 'ann@example.com', name: 'Ann Lee', company: 'Example', role: 'CEO', phone: '+49 1', externalId: '901', externalUrl: 'https://app-eu1.hubspot.com/contacts/12345/record/0-1/901' },
      { email: 'NoAh@Example.com', name: 'Noah Berg', company: 'Example', role: 'CTO', phone: null, externalId: '902', externalUrl: 'https://app-eu1.hubspot.com/contacts/12345/record/0-1/902' },
    ])
    expect(calls.every((c) => c.url.host === 'api.hubapi.com' && c.headers.authorization === 'Bearer pat-secret' && c.signal instanceof AbortSignal)).toBe(true)
    expect(calls.filter((c) => c.url.pathname === '/crm/v3/objects/contacts')[0].url.searchParams.get('limit')).toBe('100')
    expect(CRM_TIMEOUT_MS).toBe(10_000)
  })

  it('Attio: people and their company names, record links from web_url', async () => {
    const { fetch, calls } = fakeFetch({
      'POST /v2/objects/companies/records/query': () => json({ data: [{ id: { record_id: 'co1' }, values: { name: [{ value: 'Acme' }] } }] }),
      'POST /v2/objects/people/records/query': () => json({ data: [
        { id: { record_id: 'p1' }, web_url: 'https://app.attio.com/acme/person/p1', values: { name: [{ first_name: 'Cy', last_name: 'Lo', full_name: 'Cy Lo' }],
          email_addresses: [{ email_address: 'cy@acme.io' }], job_title: [{ value: 'VP' }], phone_numbers: [{ original_phone_number: '+1 555' }], company: [{ target_object: 'companies', target_record_id: 'co1' }] } },
        { id: { record_id: 'p2' }, values: { name: [{ full_name: 'Nobody' }], email_addresses: [] } },
      ] }),
    })
    const got = await fetchCrmContacts('attio', 'attio-secret', fetch)
    expect(got).toEqual({ skipped: 1, contacts: [{ email: 'cy@acme.io', name: 'Cy Lo', company: 'Acme', role: 'VP', phone: '+1 555', externalId: 'p1', externalUrl: 'https://app.attio.com/acme/person/p1' }] })
    expect(calls.every((c) => c.url.host === 'api.attio.com' && c.body?.limit === 500 && c.body?.offset === 0)).toBe(true)
  })

  it('keeps the token sealed, never in the status; a refused token is not kept; CRM links outrank the Mac\'s', async () => {
    const refused = fakeFetch({ 'GET /account-info/v3/details': () => json({}, 401), 'GET /crm/v3/objects/contacts': () => json({}, 401) })
    const bad = contactsWith({ fetch: refused.fetch })
    expect(await bad.configureCrm('hubspot', 'wrong')).toMatchObject({ ok: false, error: expect.stringMatching(/refused the token/) })
    expect(loadSettings(settingsFile).contacts?.crm).toBeUndefined()

    const notify = vi.fn()
    const c = contactsWith({ fetch: fakeFetch(HUBSPOT).fetch, notify,
      readMac: async () => ({ ok: true, skipped: 0, contacts: [{ email: 'ann@example.com', name: 'Ann', company: null, role: null, phone: null, externalId: 'mac1', externalUrl: null }] }) })
    expect(await c.configureCrm('hubspot', '  pat-secret  ')).toEqual({ ok: true, imported: 2, updated: 0, skipped: 1 })
    const file = readFileSync(settingsFile, 'utf8')
    expect(file).not.toContain('pat-secret')
    expect(open(loadSettings(settingsFile).contacts!.crm!.token!)).toBe('pat-secret')
    expect(JSON.stringify(c.status())).not.toContain('sealed')
    expect(c.status().crm).toEqual({ provider: 'hubspot', connected: true, lastSyncAt: 5000, count: 2, lastError: null })
    expect(notify.mock.calls.map(([s]) => JSON.stringify(s)).join()).not.toContain('pat-secret')
    await c.syncMacContacts()
    expect(store.peopleList().find((p) => p.email === 'ann@example.com')).toMatchObject({ source: 'hubspot', externalUrl: 'https://app-eu1.hubspot.com/contacts/12345/record/0-1/901' })
    // deduplicated by address: noah@example.com once, whatever its case
    expect(store.peopleList().filter((p) => p.email === 'noah@example.com')).toHaveLength(1)
    expect(await c.syncCrm()).toEqual({ ok: true, imported: 0, updated: 2, skipped: 1 })
    expect(c.disconnectCrm().crm).toMatchObject({ provider: 'none', connected: false })
    expect(loadSettings(settingsFile).contacts?.crm).toBeUndefined()
    expect(store.person('ann@example.com')).toMatchObject({ source: 'meeting', externalUrl: null })
  })

  it('optional calls that fail leave out only what they bring: HubSpot record links (403), Attio company names', async () => {
    const hub = fakeFetch({ ...HUBSPOT, 'GET /account-info/v3/details': () => json({}, 403) })
    const got = await fetchCrmContacts('hubspot', 't', hub.fetch)
    expect(got.contacts.map((c) => [c.email, c.externalUrl])).toEqual([['ann@example.com', null], ['NoAh@Example.com', null]])
    const attio = fakeFetch({ 'POST /v2/objects/companies/records/query': () => json({}, 403),
      'POST /v2/objects/people/records/query': () => json({ data: [{ id: { record_id: 'p1' }, values: { name: [{ full_name: 'Cy' }], email_addresses: [{ email_address: 'cy@acme.io' }], company: [{ target_record_id: 'co1' }] } }] }) })
    expect((await fetchCrmContacts('attio', 't', attio.fetch)).contacts).toMatchObject([{ email: 'cy@acme.io', name: 'Cy', company: null }])
    const refused = fakeFetch({ 'POST /v2/objects/companies/records/query': () => json({}, 401) })
    await expect(fetchCrmContacts('attio', 't', refused.fetch)).rejects.toThrow(/refused the token/)
  })

  it('a keychain that cannot seal keeps no token', async () => {
    const c = contactsWith({ fetch: fakeFetch(HUBSPOT).fetch, seal: () => { throw new Error('no keychain') } })
    expect(await c.configureCrm('hubspot', 'pat')).toMatchObject({ ok: false, error: expect.stringMatching(/secure storage/) })
    expect(loadSettings(settingsFile).contacts?.crm).toBeUndefined()
  })

  it('a CRM that does not answer in time is a clear error', async () => {
    const slow = vi.fn(async () => { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e }) as unknown as typeof fetch
    await expect(fetchCrmContacts('attio', 't', slow)).rejects.toThrow(/did not answer in time/)
  })

  it('pushes a meeting\'s notes to its attendees\' records (HubSpot note with the contact association; Attio note on the person)', async () => {
    const hub = fakeFetch({ ...HUBSPOT,
      'POST /crm/v3/objects/contacts/search': (b) => json({ results: (b!.filterGroups as Array<{ filters: Array<{ value: string }> }>)[0].filters[0].value === 'ann@example.com' ? [{ id: '901' }] : [] }),
      'POST /crm/v3/objects/notes': () => json({ id: 'n1' }, 201) })
    const c = contactsWith({ fetch: hub.fetch })
    await c.configureCrm('hubspot', 'pat')
    const m = store.createMeeting({ endedAt: 2000, eventId: null, app: null, attendees: [{ name: 'Ann', email: 'ann@example.com' }, { name: 'Zed', email: 'zed@nowhere.example' }], state: 'done', kind: 'meeting', title: 'Kickoff', startedAt: 1000 })
    expect(await c.pushMeetingToCrm(m.id)).toMatchObject({ ok: false, error: expect.stringMatching(/no notes/) })
    store.setNotes(m.id, { enhanced: '## Summary\nWe agreed.' })
    expect(await c.pushMeetingToCrm(m.id)).toEqual({ ok: true, pushed: 1 })
    const note = hub.calls.find((x) => x.url.pathname === '/crm/v3/objects/notes')!.body!
    expect(note).toMatchObject({ properties: { hs_note_body: 'Kickoff\n\n## Summary\nWe agreed.', hs_timestamp: new Date(1000).toISOString() },
      associations: [{ to: { id: '901' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] })

    const attio = fakeFetch({ 'POST /v2/objects/people/records/query': (b) => json({ data: b?.filter ? [{ id: { record_id: 'p1' } }] : [] }), 'POST /v2/notes': () => json({ data: {} }) })
    expect(await pushCrmNote('attio', 't', { emails: ['cy@acme.io', 'bad'], title: 'Sync', body: 'Text', at: 1 }, attio.fetch)).toBe(1)
    expect(attio.calls.find((x) => x.url.pathname === '/v2/notes')!.body).toEqual({ data: { parent_object: 'people', parent_record_id: 'p1', title: 'Sync', format: 'plaintext', content: 'Text' } })
    expect(attio.calls[0].body).toEqual({ filter: { email_addresses: 'cy@acme.io' }, limit: 1 })
  })

  it('needs a connected CRM to push', async () => {
    expect(await contactsWith().pushMeetingToCrm('x')).toMatchObject({ ok: false, error: expect.stringMatching(/Connect/) })
  })
})
