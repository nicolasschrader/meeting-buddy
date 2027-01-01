import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { deepLinkIn } from '../src/main/deepLink'
import { isAuthCallback, parseSseBlock, normalizeServerUrl, type Fetch } from '../src/main/teamSync/client'
import { createTeamSync, type TeamSync, type TeamSyncDeps } from '../src/main/teamSync/engine'
import { createTimeTracking } from '../src/main/timeTracking'
import { createSecretVault } from '../src/main/secretVault'
import type { TeamEvent, TeamLease } from '../src/shared/types'

// ---------------------------------------------------------------------------------------------
// A fake Meeting Buddy server (server/src/routes) behind an injected fetch: no socket is ever opened
// ---------------------------------------------------------------------------------------------
type Req = { method: string; path: string; url: string; headers: Record<string, string>; body: any }
type Mut = { mutationId: string; type: string; id?: string; meetingId?: string; kind?: string; baseVersion?: number | null; data?: any; markdown?: string }
const SERVER = 'https://team.example.com'
const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', createdAt: '2026-12-01T00:00:00.000Z' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

type FakeServer = {
  requests: Req[]; pushed: Mut[]; info: Record<string, any>
  onPush: (m: Mut) => unknown; pushResponse: null | ((mutations: Mut[]) => Response); onPull: (cursor: number) => unknown
  routes: Record<string, (req: Req) => Response | Promise<Response>>; sse: ReadableStreamDefaultController<Uint8Array> | null
  send(event: string, data: unknown): void; fetch: Fetch
}
function fakeServer(o: { audio?: boolean; orgs?: unknown[] } = {}): FakeServer {
  const requests: Req[] = []
  const pushed: Mut[] = []
  let v = 10
  const record = (m: Mut): unknown => {
    if (m.type === 'notes') return { id: `note-${m.meetingId}-${m.kind}`, meetingId: m.meetingId, userId: 'u_me', kind: m.kind, markdown: m.markdown, version: (m.baseVersion ?? 0) + 1 }
    if (m.type === 'task') return { id: m.id, meetingId: m.data?.meetingId ?? null, creatorUserId: 'u_me', assigneeUserId: null, assignmentStatus: 'accepted', version: (m.baseVersion ?? 0) + 1 }
    return { id: m.id, version: ++v }
  }
  const server: FakeServer = {
    requests, pushed,
    info: { app: 'Meeting Buddy Server', version: '0.1.0', mode: 'self-hosted', features: { teamFolders: true, googleCalendar: true, recordingLeases: true, audioStorage: !!o.audio, agentApi: true },
      auth: { pkce: true, providers: ['email', 'magic-link'] } },
    /** answers one mutation; default: ok with a new version */
    onPush: (m: Mut): unknown => ({ mutationId: m.mutationId, status: 'ok', record: record(m) }),
    /** the whole push request; default: each mutation through onPush */
    pushResponse: null,
    onPull: (_cursor: number): unknown => ({ epoch: 'e1', cursor: 0, serverTime: '', changes: [], more: false }),
    routes: {},
    sse: null,
    send(event: string, data: unknown) { server.sse?.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) },
    fetch: (async (url: string, init: RequestInit = {}) => {
      const u = new URL(url)
      const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, val]) => [k.toLowerCase(), String(val)]))
      const req: Req = { method: init.method ?? 'GET', path: u.pathname + u.search, url, headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body }
      requests.push(req)
      const key = `${req.method} ${u.pathname}`
      const custom = server.routes[key] ?? Object.entries(server.routes).find(([k]) => new RegExp(`^${k}$`).test(key))?.[1]
      if (custom) return custom(req)
      switch (key) {
        case 'GET /v1/server/info': return json(server.info)
        case 'GET /api/auth/get-session': return json({ user: { id: 'u_me', email: 'me@example.com', name: 'Me' } })
        case 'GET /v1/orgs': return json({ orgs: o.orgs ?? [ORG] })
        case 'POST /v1/sync/push': {
          const ms = req.body.mutations as Mut[]
          expect(ms.length).toBeGreaterThan(0)
          expect(ms.length).toBeLessThanOrEqual(200)
          if (server.pushResponse) return server.pushResponse(ms)
          pushed.push(...ms)
          return json({ results: ms.map((m) => server.onPush(m)), serverTime: '' })
        }
        case 'GET /v1/sync/pull': return json(server.onPull(Number(u.searchParams.get('cursor'))))
        case 'GET /v1/leases/active': return json({ leases: [] })
        case 'GET /v1/events': return new Response(new ReadableStream<Uint8Array>({
          start(ctrl) {
            server.sse = ctrl
            init.signal?.addEventListener('abort', () => { try { ctrl.error(new Error('aborted')) } catch { /* closed */ } })
            ctrl.enqueue(new TextEncoder().encode(`event: ready\ndata: {}\n\n: heartbeat\n\n`))
          },
        }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      return json({ error: 'not_found' }, 404)
    }) as Fetch,
  }
  return server
}

// ---------------------------------------------------------------------------------------------
const dirs: string[] = []
const live: Array<{ team: TeamSync; store: Store }> = []
afterEach(() => {
  vi.useRealTimers()
  for (const { team, store } of live.splice(0)) { team.stop(); store.close() }
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})

function setup(o: { fetch?: Fetch; deps?: Partial<TeamSyncDeps> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-team-'))
  dirs.push(dir)
  const store = openStore(join(dir, 'yogurt.db'))
  const events: TeamEvent[] = [], leases: TeamLease[][] = [], opened: string[] = []
  const team = createTeamSync({ store, fetch: o.fetch, seal: (p) => `sealed(${Buffer.from(p).toString('base64')})`, open: (s) => Buffer.from(s.slice(7, -1), 'base64').toString(),
    openExternal: (url) => { opened.push(url) }, holderName: () => 'Me', emit: (e) => events.push(e), emitLeases: (l) => leases.push(l), ...o.deps })
  live.push({ team, store })
  return { store, team, events, leases, opened, dir }
}
const at = Date.parse('2026-12-16T09:00:00.000Z')
function meeting(store: Store, title: string, o: { notes?: boolean } = {}) {
  const m = store.createMeeting({ title, startedAt: at, endedAt: at + 1_800_000, eventId: null, app: null, attendees: [{ name: 'Ana', email: 'ana@example.com' }], state: 'done' })
  if (o.notes !== false) store.setNotes(m.id, { mine: `${title}: my own words`, enhanced: `## ${title}\nWe decided the plan.` })
  store.createTask({ meetingId: m.id, text: `${title} follow-up` })
  return m
}
const queue = (store: Store) => store.db.prepare('SELECT entity_type, entity_id, mutation_id, payload_json, quarantined_reason, attempts FROM sync_queue ORDER BY seq').all() as Array<Record<string, any>>
async function connected(server = fakeServer(), deps: Partial<TeamSyncDeps> = {}) {
  const t = setup({ fetch: server.fetch, deps })
  const status = await t.team.connectWithToken({ serverUrl: SERVER, token: 'session-token' })
  expect(status).toMatchObject({ connected: true, orgId: 'org_1', error: null })
  return { ...t, server }
}

// ---------------------------------------------------------------------------------------------
describe('solo mode', () => {
  it('makes no request, starts no timer and writes no outbox row when no server is connected', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => { throw new Error('no network in solo mode') })
    const { team, store } = setup({ fetch })
    team.start()
    expect(vi.getTimerCount()).toBe(0)
    const m = meeting(store, 'Solo')
    store.setNotes(m.id, { mine: 'edited alone' })
    store.renameFolder(store.createFolder('Mine').id, 'Still mine')
    expect(await team.syncNow()).toMatchObject({ connected: false, pending: 0, orgId: null })
    expect(await team.setMeetingVisibility(m.id, 'shared')).toEqual({ ok: false, error: 'not_connected' })
    expect(await team.listFolders()).toEqual({ ok: false, error: 'not_connected' })
    expect(await team.acquireLease({ icalUid: 'uid', recurrenceStartUtc: '2026-12-16T09:00:00Z' })).toEqual({ ok: false, error: 'not_connected' })
    expect(await team.uploadMeetingAudio(m.id)).toEqual({ ok: false, error: 'not_connected' })
    expect(await team.decideTaskAssignment('t1', 'accept')).toEqual({ ok: false, error: 'not_connected' })
    expect(queue(store)).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    // the meeting is still private, and local reads are as before (no team fields on them)
    expect(store.meeting(m.id)).not.toHaveProperty('visibility')
    expect(store.tasks({ meetingId: m.id })[0]).not.toHaveProperty('assignmentStatus')
  })

  it('refuses a server address that is not https (or http to this Mac) before any request', async () => {
    const fetch = vi.fn(async () => json({}))
    const { team } = setup({ fetch })
    expect(normalizeServerUrl('http://team.example.com')).toBeNull()
    expect(normalizeServerUrl('http://localhost:8787/')).toBe('http://localhost:8787')
    expect(normalizeServerUrl('https://team.example.com/mb/')).toBe('https://team.example.com/mb')
    expect(await team.probeServer('http://team.example.com')).toEqual({ ok: false, error: 'invalid_server_url' })
    expect(await team.probeServer('javascript:alert(1)')).toEqual({ ok: false, error: 'invalid_server_url' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('capability handshake and sign-in', () => {
  it('reads GET /v1/server/info without credentials and saves nothing', async () => {
    const server = fakeServer({ audio: true })
    const { team, store } = setup({ fetch: server.fetch })
    const r = await team.probeServer(`${SERVER}/`)
    expect(r).toEqual({ ok: true, value: server.info })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({ method: 'GET', path: '/v1/server/info' })
    expect(server.requests[0].headers.authorization).toBeUndefined()
    expect(server.requests[0].headers['x-mb-org']).toBeUndefined()
    expect(store.db.prepare('SELECT count(*) AS n FROM sync_state').get()).toEqual({ n: 0 })
    expect(team.status().connected).toBe(false)
  })

  it('an unreachable server or one that is no team server is an error, not a connection', async () => {
    const { team } = setup({ fetch: async () => { throw new Error('ECONNREFUSED') } })
    expect(await team.probeServer(SERVER)).toEqual({ ok: false, error: 'unreachable' })
    const other = setup({ fetch: async () => json({ hello: 'world' }) })
    expect(await other.team.probeServer(SERVER)).toEqual({ ok: false, error: 'not_a_team_server' })
  })

  it('keeps the session token only sealed, binds the only org and sends Bearer + X-MB-Org', async () => {
    const { store, server, team } = await connected()
    const row = store.db.prepare('SELECT * FROM sync_state').get() as Record<string, unknown>
    expect(row.session_sealed).toBe(`sealed(${Buffer.from('session-token').toString('base64')})`)
    expect(JSON.stringify(row)).not.toContain('session-token')
    expect(row).toMatchObject({ server_url: SERVER, org_id: 'org_1', user_id: 'u_me' })
    const pull = server.requests.find((r) => r.path.startsWith('/v1/sync/pull'))!
    expect(pull.headers).toMatchObject({ authorization: 'Bearer session-token', 'x-mb-org': 'org_1' })
    expect(team.status()).toMatchObject({ user: { id: 'u_me' }, orgs: [ORG], server: server.info })
  })

  it('without a system keychain it does not connect and keeps nothing (no plain-text fallback)', async () => {
    const server = fakeServer()
    const { team, store } = setup({ fetch: server.fetch, deps: { seal: () => { throw new Error('no keychain') } } })
    expect(await team.connectWithToken({ serverUrl: SERVER, token: 'session-token' })).toMatchObject({ connected: false, error: 'no_keychain' })
    expect(store.db.prepare('SELECT count(*) AS n FROM sync_state').get()).toEqual({ n: 0 })
  })

  it('an ad-hoc copy (local vault) can\'t open a keychain-sealed session without asking: says so, connects again, then keeps it across starts', async () => {
    const { store, server, team, dir, events } = await connected()
    team.stop()
    const vault = createSecretVault({ keyFile: join(dir, 'local-vault.key'), keychain: false, safeStorage: { isEncryptionAvailable: () => { throw new Error('asked the keychain') },
      encryptString: () => { throw new Error('asked the keychain') }, decryptString: () => { throw new Error('asked the keychain') } } })
    const next = () => createTeamSync({ store, fetch: server.fetch, seal: vault.seal, open: vault.open, openExternal: () => {}, holderName: () => 'Me', emit: (e) => events.push(e), emitLeases: () => {} })
    const updated = next()
    updated.start()
    expect(updated.status()).toMatchObject({ connected: true, error: 'no_keychain' })
    expect(await updated.connectWithToken({ serverUrl: SERVER, token: 'session-token-2' })).toMatchObject({ connected: true, orgId: 'org_1', error: null })
    expect(String((store.db.prepare('SELECT session_sealed FROM sync_state').get() as { session_sealed: string }).session_sealed)).toMatch(/^v1:/)
    updated.stop()
    const before = server.requests.length
    const again = next()
    again.start()
    expect(again.status()).toMatchObject({ connected: true, error: null })
    await again.syncNow()
    expect(server.requests.slice(before).some((r) => r.headers.authorization === 'Bearer session-token-2')).toBe(true)
    again.stop()
  })

  it('refuses an agent token (mb_pat_) for device sync before any request', async () => {
    const server = fakeServer()
    const { team } = setup({ fetch: server.fetch })
    expect(await team.connectWithToken({ serverUrl: SERVER, token: `mb_pat_${'a'.repeat(16)}_${'b'.repeat(64)}` })).toMatchObject({ connected: false, error: 'session_required' })
    expect(server.requests).toEqual([])
  })

  it('with several orgs waits for one to be chosen; createOrg binds the new one', async () => {
    const server = fakeServer({ orgs: [ORG, { ...ORG, id: 'org_2', slug: 'other' }] })
    server.routes['POST /v1/orgs'] = (req) => json({ org: { id: 'org_3', name: req.body.name, slug: req.body.slug, createdAt: '', role: 'admin' } }, 201)
    const { team } = setup({ fetch: server.fetch })
    expect(await team.connectWithToken({ serverUrl: SERVER, token: 'tok' })).toMatchObject({ connected: true, orgId: null })
    expect(server.requests.some((r) => r.path.startsWith('/v1/sync'))).toBe(false)
    expect(await team.selectOrg('org_9')).toMatchObject({ orgId: null, error: 'not_an_org_member' })
    expect(await team.selectOrg('org_2')).toMatchObject({ orgId: 'org_2' })
    expect(await team.createOrg({ name: 'New team', slug: 'new-team' })).toMatchObject({ orgId: 'org_3' })
    const create = server.requests.find((r) => r.method === 'POST' && r.path === '/v1/orgs')!
    expect(create.headers['x-mb-org']).toBeUndefined()
    expect(create.body).toEqual({ name: 'New team', slug: 'new-team' })
  })

  it('signs in with OAuth 2.0 + PKCE (S256) through meetingbuddy://auth-callback', async () => {
    const server = fakeServer()
    let verifier = ''
    server.routes['POST /api/auth/desktop/token'] = (req) => { verifier = req.body.code_verifier; return json(req.body.code === 'the-code' ? { token: 'pkce-session' } : { error: 'bad' }, req.body.code === 'the-code' ? 200 : 400) }
    const { team, opened } = setup({ fetch: server.fetch })
    const done = team.connectPkce({ serverUrl: SERVER, provider: 'email' })
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const url = new URL(opened[0])
    expect(`${url.origin}${url.pathname}`).toBe(`${SERVER}/api/auth/desktop/authorize`)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('redirect_uri')).toBe('meetingbuddy://auth-callback')
    expect(team.status().signingIn).toBe(true)
    // another state is ignored (and still swallowed, never a deep link)
    expect(team.handleAuthCallback('meetingbuddy://auth-callback?code=evil&state=nope')).toBe(true)
    expect(team.handleAuthCallback('meetingbuddy://meeting/abc')).toBe(false)
    expect(team.handleAuthCallback(`meetingbuddy://auth-callback?code=the-code&state=${url.searchParams.get('state')}`)).toBe(true)
    expect(await done).toMatchObject({ connected: true, orgId: 'org_1', signingIn: false })
    const challenge = createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(challenge).toBe(url.searchParams.get('code_challenge'))
    expect(verifier).toMatch(/^[\w-]{43}$/)
  })
})

describe('the private / shared boundary', () => {
  it('never enqueues or sends a private meeting, its notes or its tasks', async () => {
    const { store, server, team } = await connected()
    const secret = meeting(store, 'Private 1:1')
    store.setNotes(secret.id, { mine: 'salary numbers' })
    store.updateMeeting(secret.id, { title: 'Private 1:1 (renamed)' })
    expect(queue(store)).toEqual([])
    // even a row put in by hand builds nothing for a private meeting
    store.db.prepare("INSERT INTO sync_queue (entity_type, entity_id, created_at) VALUES ('meeting', ?, 0), ('note', ?, 0), ('task', ?, 0)")
      .run(secret.id, `${secret.id}:mine`, store.tasks({ meetingId: secret.id })[0].id)
    await team.syncNow()
    expect(queue(store)).toEqual([])
    expect(server.pushed).toEqual([])
    expect(JSON.stringify(server.requests)).not.toContain('salary')
  })

  it('a shared meeting goes up with its notes and tasks, meeting first; made private again only that goes', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Design review')
    expect(await team.setMeetingVisibility(m.id, 'shared')).toEqual({ ok: true, value: 'shared' })
    await team.syncNow()
    expect(server.pushed.map((x) => x.type)).toEqual(['meeting', 'notes', 'notes', 'task'])
    expect(server.pushed[0]).toMatchObject({ id: m.id, baseVersion: null, data: { visibility: 'shared', title: 'Design review', startedAt: '2026-12-16T09:00:00.000Z',
      attendees: [{ name: 'Ana', email: 'ana@example.com' }], deleted: false } })
    expect(server.pushed.find((x) => x.kind === 'mine')).toMatchObject({ meetingId: m.id, markdown: 'Design review: my own words', baseVersion: null })
    expect(server.pushed.find((x) => x.type === 'task')).toMatchObject({ data: { meetingId: m.id, text: 'Design review follow-up', done: false } })
    expect(store.meeting(m.id)).toMatchObject({ visibility: 'shared' })
    expect(queue(store)).toEqual([])
    // versions came back: the next edit is based on them
    store.setNotes(m.id, { mine: 'more words' })
    await team.syncNow()
    expect(server.pushed.at(-1)).toMatchObject({ type: 'notes', kind: 'mine', baseVersion: 1, markdown: 'more words' })
    server.pushed.length = 0
    expect(await team.setMeetingVisibility(m.id, 'private')).toEqual({ ok: true, value: 'private' })
    store.setNotes(m.id, { mine: 'private again' })
    await team.syncNow()
    expect(server.pushed).toHaveLength(1)
    expect(server.pushed[0]).toMatchObject({ type: 'meeting', id: m.id, data: { visibility: 'private' } })
    expect(Object.keys(server.pushed[0].data)).toEqual(['visibility'])
  })

  it('an unchanged write enqueues nothing; changes made while one is in flight wait for its answer', async () => {
    const { store, team } = await connected()
    const m = meeting(store, 'Weekly')
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    store.updateMeeting(m.id, { title: 'Weekly' })
    expect(queue(store)).toEqual([])
    store.setNotes(m.id, { mine: 'a' })
    store.setNotes(m.id, { mine: 'b' })
    expect(queue(store).map((r) => r.entity_id)).toEqual([`${m.id}:mine`])
  })
})

describe('outbox push', () => {
  it('a conflict keeps the server version and saves this Mac\'s text as a conflict copy, once', async () => {
    const { store, server, team, events } = await connected()
    const m = meeting(store, 'Planning')
    await team.setMeetingVisibility(m.id, 'shared')
    server.onPush = (x) => x.type === 'notes' && x.kind === 'summary'
      ? { mutationId: x.mutationId, status: 'conflict', conflictNoteId: 'cn-1', serverRecord: { id: 'sn', meetingId: m.id, userId: 'u_ana', kind: 'summary', markdown: 'Ana\'s summary', version: 5 } }
      : { mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: 1 } }
    await team.syncNow()
    expect(store.notes(m.id).enhanced).toBe('Ana\'s summary')
    expect(store.db.prepare('SELECT summary_version FROM notes WHERE meeting_id = ?').get(m.id)).toEqual({ summary_version: 5 })
    const copies = store.db.prepare("SELECT id, title, kind FROM meetings WHERE source = 'team-conflict'").all() as Array<Record<string, string>>
    expect(copies).toHaveLength(1)
    expect(copies[0]).toMatchObject({ kind: 'note', title: 'Planning — Summary (conflict copy)' })
    expect(store.notes(copies[0].id).mine).toBe('## Planning\nWe decided the plan.')
    expect(store.meeting(copies[0].id)).not.toHaveProperty('visibility')
    expect(events.some((e) => e.type === 'conflict')).toBe(true)
    expect(queue(store)).toEqual([])
    // the server's own copy of the conflict comes back in a pull: no second one here
    server.onPull = () => ({ epoch: 'e1', cursor: 9, serverTime: '', more: false,
      changes: [{ seq: 9, entity: 'note', id: 'cn-1', deleted: false, data: { id: 'cn-1', meetingId: m.id, userId: 'u_me', kind: 'conflict', markdown: 'x', version: 1 } }] })
    await team.syncNow()
    expect(store.db.prepare("SELECT count(*) AS n FROM meetings WHERE source = 'team-conflict'").get()).toEqual({ n: 1 })
  })

  it('merged: the meeting maps to the canonical id, and its notes and tasks go there', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'All hands')
    store.db.prepare("UPDATE meetings SET ical_uid = 'uid-1', recurrence_start_utc = '2026-12-16T09:00:00.000Z' WHERE id = ?").run(m.id)
    server.onPush = (x) => x.type === 'meeting'
      ? { mutationId: x.mutationId, status: 'merged', canonicalId: 'canon-1', conflictNoteId: null, serverRecord: { id: 'canon-1', version: 7, title: 'All hands' } }
      : { mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: 1 } }
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    expect(store.db.prepare('SELECT canonical_server_id, version FROM meetings WHERE id = ?').get(m.id)).toEqual({ canonical_server_id: 'canon-1', version: 7 })
    expect(server.pushed.filter((x) => x.type === 'notes').map((x) => x.meetingId)).toEqual(['canon-1', 'canon-1'])
    expect(server.pushed.find((x) => x.type === 'task')?.data.meetingId).toBe('canon-1')
    // the local id stays (its recordings, its rows); the next change goes to the canonical meeting
    store.updateMeeting(m.id, { title: 'All hands (Q1)' })
    await team.syncNow()
    expect(server.pushed.at(-1)).toMatchObject({ type: 'meeting', id: 'canon-1', baseVersion: 7 })
    // and the server's changes to it come back to the local meeting
    server.onPull = () => ({ epoch: 'e1', cursor: 3, serverTime: '', more: false, changes: [{ seq: 3, entity: 'meeting', id: 'canon-1', deleted: false,
      data: { id: 'canon-1', ownerUserId: 'u_ana', folderId: null, visibility: 'shared', icalUid: 'uid-1', recurrenceStartUtc: '2026-12-16T09:00:00.000Z', title: 'All hands (final)',
        startedAt: '2026-12-16T09:00:00.000Z', endedAt: null, attendees: [], transcript: null, version: 99, deletedAt: null } }] })
    await team.syncNow()
    expect(store.meeting(m.id)?.title).toBe('All hands (final)')
    expect(store.meeting('canon-1')).toBeUndefined()
  })

  it('rejected and forbidden mutations are quarantined; the rest go on', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Retro')
    server.onPush = (x) => x.type === 'task' ? { mutationId: x.mutationId, status: 'rejected', reason: 'text_required' }
      : x.type === 'notes' && x.kind === 'mine' ? { mutationId: x.mutationId, status: 'forbidden', reason: 'meeting_read_only' }
        : { mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: 2 } }
    await team.setMeetingVisibility(m.id, 'shared')
    const status = await team.syncNow()
    expect(status).toMatchObject({ pending: 0, quarantined: 2 })
    expect(queue(store).map((r) => r.quarantined_reason).sort()).toEqual(['forbidden:meeting_read_only', 'rejected:text_required'])
    expect(store.db.prepare('SELECT version FROM meetings WHERE id = ?').get(m.id)).toEqual({ version: 2 })
  })

  it('a 5xx, 429 or network error backs off and retries the same mutations (same mutationId, same payload)', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Ops')
    server.pushResponse = () => json({ error: 'internal_error' }, 503)
    await team.setMeetingVisibility(m.id, 'shared')
    expect(await team.syncNow()).toMatchObject({ error: 'internal_error', pending: 4 })
    const first = queue(store).filter((r) => r.mutation_id)
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ entity_type: 'meeting', attempts: 1 })
    // during the backoff nothing is sent
    const before = server.requests.length
    await team.syncNow()
    expect(server.requests.filter((r, i) => i >= before && r.path === '/v1/sync/push')).toEqual([])
    // the edit made meanwhile waits for the first answer
    store.updateMeeting(m.id, { title: 'Ops (edited)' })
    store.db.prepare('UPDATE sync_queue SET next_retry_at = 0').run()
    server.pushResponse = () => json({ error: 'rate_limited' }, 429)
    await team.syncNow()
    store.db.prepare('UPDATE sync_queue SET next_retry_at = 0').run()
    server.pushResponse = null
    await team.syncNow()
    const meetingPushes = server.pushed.filter((x) => x.type === 'meeting')
    expect(meetingPushes[0].mutationId).toBe(first[0].mutation_id)
    expect(meetingPushes[0].data.title).toBe('Ops')
    expect(meetingPushes[1]).toMatchObject({ data: { title: 'Ops (edited)' }, baseVersion: 11 })
    expect(queue(store)).toEqual([])
  })

  it('pushes in batches of at most 200', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Big', { notes: false })
    for (let i = 0; i < 250; i++) store.createTask({ meetingId: m.id, text: `task ${i}` })
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    const sizes = server.requests.filter((r) => r.path === '/v1/sync/push').map((r) => r.body.mutations.length)
    expect(sizes).toEqual([1, 200, 51])
  })
})

describe('pull', () => {
  const ana = { id: 'srv-m1', ownerUserId: 'u_ana', folderId: 'f-team', visibility: 'shared', icalUid: 'uid-9', recurrenceStartUtc: '2026-12-16T10:00:00.000Z', title: 'Ana\'s sync',
    startedAt: '2026-12-16T10:00:00.000Z', endedAt: '2026-12-16T10:30:00.000Z', attendees: [{ email: 'me@example.com', name: 'Me' }],
    transcript: [{ track: 'them', startMs: 0, endMs: 900, text: 'hello team', speaker: 'Ana' }], version: 3, deletedAt: null }
  const proposed = { id: 'srv-t1', meetingId: 'srv-m1', creatorUserId: 'u_ana', assigneeUserId: 'u_me', assignmentStatus: 'proposed', text: 'Write the brief', ownerLabel: 'me@example.com',
    dueAt: '2026-12-18T12:00:00.000Z', hasDueTime: false, priority: 'high', estimatedMinutes: 30, scheduledStart: null, scheduledEnd: null, scheduledTz: null, googleEventId: null,
    done: false, version: 4, deletedAt: null }

  it('applies pages until more is false, without echoing them back into the outbox', async () => {
    const server = fakeServer()
    server.onPull = (cursor) => cursor === 0
      ? { epoch: 'e1', cursor: 3, serverTime: '', more: true, changes: [
        { seq: 1, entity: 'folder', id: 'f-team', deleted: false, data: { id: 'f-team', name: 'Team', icon: null, color: null, isShared: true, audioSyncEnabled: false, audioRetentionDays: 30, deletedAt: null } },
        { seq: 2, entity: 'meeting', id: 'srv-m1', deleted: false, data: ana },
        { seq: 3, entity: 'task', id: 'srv-t1', deleted: false, data: proposed }] }
      : { epoch: 'e1', cursor: 4, serverTime: '', more: false, changes: [
        { seq: 4, entity: 'note', id: 'n1', deleted: false, data: { id: 'n1', meetingId: 'srv-m1', userId: 'u_ana', kind: 'summary', markdown: '## Sync\nAll good.', version: 2 } },
        { seq: 5, entity: 'time_entry', id: 'te', deleted: false, data: {} }] }
    const { store, team } = await connected(server)
    expect(store.meeting('srv-m1')).toMatchObject({ title: 'Ana\'s sync', visibility: 'shared', state: 'done' })
    expect(store.notes('srv-m1').enhanced).toBe('## Sync\nAll good.')
    expect(store.segments('srv-m1').map((s) => s.text)).toEqual(['hello team'])
    expect(store.folder('f-team')).toMatchObject({ name: 'Team', isShared: true })
    expect(store.db.prepare('SELECT folder_id FROM folder_meetings WHERE meeting_id = ?').get('srv-m1')).toEqual({ folder_id: 'f-team' })
    expect(store.task('srv-t1')).toMatchObject({ text: 'Write the brief', assignmentStatus: 'proposed', assignedBy: 'u_ana', priority: 1, email: 'me@example.com', meetingId: 'srv-m1' })
    expect(store.db.prepare('SELECT cursor, epoch FROM sync_state').get()).toEqual({ cursor: 4, epoch: 'e1' })
    expect(queue(store)).toEqual([])
    expect(team.status().lastSyncedAt).not.toBeNull()
  })

  it('a new epoch (the server was restored) starts again from cursor 0, keeping local rows and the outbox', async () => {
    const server = fakeServer()
    const { store, team } = await connected(server)
    store.db.prepare("UPDATE sync_state SET cursor = 40, epoch = 'e1'").run()
    const m = meeting(store, 'Kept')
    store.db.prepare("UPDATE meetings SET visibility = 'shared' WHERE id = ?").run(m.id)
    server.pushResponse = () => json({ error: 'down' }, 500)
    const cursors: number[] = []
    server.onPull = (cursor) => { cursors.push(cursor); return cursor === 40 ? { epoch: 'e2', cursor: 77, serverTime: '', more: false, changes: [] }
      : { epoch: 'e2', cursor: 5, serverTime: '', more: false, changes: [{ seq: 5, entity: 'meeting', id: 'srv-m1', deleted: false, data: ana }] } }
    await team.syncNow()
    expect(cursors).toEqual([40, 0])
    expect(store.db.prepare('SELECT cursor, epoch FROM sync_state').get()).toEqual({ cursor: 5, epoch: 'e2' })
    expect(store.meeting(m.id)).toBeDefined()
    expect(store.meeting('srv-m1')).toBeDefined()
    expect(queue(store).length).toBeGreaterThan(0)
  })

  it('never overwrites a local change still waiting to go up', async () => {
    const server = fakeServer()
    const { store, team } = await connected(server)
    const m = meeting(store, 'Mine')
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    store.setNotes(m.id, { mine: 'typed offline' })
    server.pushResponse = () => json({ error: 'down' }, 502)
    server.onPull = () => ({ epoch: 'e1', cursor: 8, serverTime: '', more: false,
      changes: [{ seq: 8, entity: 'note', id: 'nm', deleted: false, data: { id: 'nm', meetingId: m.id, userId: 'u_me', kind: 'mine', markdown: 'from my other Mac', version: 9 } }] })
    await team.syncNow()
    expect(store.notes(m.id).mine).toBe('typed offline')
  })
})

describe('live events (SSE)', () => {
  it('parses the stream: events, multi-line data, comments', () => {
    expect(parseSseBlock(': heartbeat')).toBeNull()
    expect(parseSseBlock('event: lease.updated\ndata: {"a":1}')).toEqual({ event: 'lease.updated', data: '{"a":1}' })
    expect(parseSseBlock('data: one\ndata: two')).toEqual({ event: 'message', data: 'one\ntwo' })
  })

  it('applies task.proposed and forwards it, and lease.updated to the lease list', async () => {
    const { store, server, events, leases, team } = await connected()
    await vi.waitFor(() => expect(team.status().live).toBe(true))
    server.send('task.proposed', { id: 'srv-t9', meetingId: null, creatorUserId: 'u_ana', assigneeUserId: 'u_me', assignmentStatus: 'proposed', text: 'Review the contract',
      ownerLabel: 'Me', dueAt: null, hasDueTime: false, priority: null, estimatedMinutes: null, scheduledStart: null, scheduledEnd: null, scheduledTz: null, googleEventId: null,
      done: false, version: 1, deletedAt: null })
    await vi.waitFor(() => expect(events.find((e) => e.type === 'task.proposed')).toMatchObject({ taskId: 'srv-t9', task: { text: 'Review the contract', assignmentStatus: 'proposed' } }))
    expect(store.task('srv-t9')?.meetingId).toBeNull()
    expect(queue(store)).toEqual([])
    const lease = { orgId: 'org_1', icalUid: 'uid-5', recurrenceStartUtc: '2026-12-16T11:00:00.000Z', meetingId: 'mx', holderUserId: 'u_ana', holderName: 'Ana',
      expiresAt: new Date(Date.now() + 30_000).toISOString(), updatedAt: '' }
    server.send('lease.updated', { state: 'held', lease })
    await vi.waitFor(() => expect(leases.at(-1)).toEqual([lease]))
    expect(team.activeLeases()).toEqual([lease])
    server.send('lease.updated', { state: 'released', lease })
    await vi.waitFor(() => expect(team.activeLeases()).toEqual([]))
  })

  it('reconnects after the stream drops', async () => {
    const { server, team } = await connected()
    await vi.waitFor(() => expect(team.status().live).toBe(true))
    const opens = () => server.requests.filter((r) => r.path === '/v1/events').length
    expect(opens()).toBe(1)
    server.sse?.close()
    await vi.waitFor(() => expect(opens()).toBe(2), { timeout: 4000 })
  })
})

describe('recording leases', () => {
  it('acquire, heartbeat every 15 s, someone else\'s 409, release', async () => {
    const server = fakeServer()
    const lease = (holder: string) => ({ orgId: 'org_1', icalUid: 'uid-1', recurrenceStartUtc: '2026-12-16T09:00:00.000Z', meetingId: 'm1', holderUserId: holder, holderName: holder,
      expiresAt: new Date(Date.now() + 30_000).toISOString(), updatedAt: '' })
    server.routes['POST /v1/leases/acquire'] = (req) => req.body.icalUid === 'uid-1' ? json({ ok: true, lease: lease('u_me') })
      : json({ ok: false, activeHolder: { userId: 'u_ana', name: 'Ana', meetingId: 'mx', expiresAt: '2026-12-16T09:00:30.000Z' } }, 409)
    server.routes['POST /v1/leases/heartbeat'] = () => json({ ok: true, lease: lease('u_me') })
    server.routes['POST /v1/leases/release'] = () => json({ ok: true, released: true })
    const { team } = await connected(server)
    vi.useFakeTimers()
    // the key is canonical ISO UTC however it was written
    const r = await team.acquireLease({ icalUid: 'uid-1', recurrenceStartUtc: '2026-12-16T10:00:00+01:00', meetingId: 'm1' })
    expect(r).toMatchObject({ ok: true, value: { held: true, lease: { holderUserId: 'u_me' } } })
    const acquire = server.requests.find((x) => x.path === '/v1/leases/acquire')!
    expect(acquire.body).toEqual({ icalUid: 'uid-1', recurrenceStartUtc: '2026-12-16T09:00:00.000Z', meetingId: 'm1', holderName: 'Me' })
    const beats = () => server.requests.filter((x) => x.path === '/v1/leases/heartbeat').length
    await vi.advanceTimersByTimeAsync(15_000)
    expect(beats()).toBe(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(beats()).toBe(2)
    expect(await team.acquireLease({ icalUid: 'uid-2', recurrenceStartUtc: '2026-12-16T09:00:00Z' }))
      .toEqual({ ok: true, value: { held: false, holder: { userId: 'u_ana', name: 'Ana', meetingId: 'mx', expiresAt: '2026-12-16T09:00:30.000Z' } } })
    expect(await team.releaseLease({ icalUid: 'uid-1', recurrenceStartUtc: '2026-12-16T09:00:00.000Z' })).toEqual({ ok: true, value: true })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(beats()).toBe(2)
    expect(team.activeLeases()).toEqual([])
  })

  it('a heartbeat the server refuses (404, lease gone) stops renewing and drops the lease', async () => {
    const server = fakeServer()
    server.routes['POST /v1/leases/acquire'] = () => json({ ok: true, lease: { orgId: 'org_1', icalUid: 'u', recurrenceStartUtc: '2026-12-16T09:00:00.000Z', meetingId: null,
      holderUserId: 'u_me', holderName: 'Me', expiresAt: new Date(Date.now() + 30_000).toISOString(), updatedAt: '' } })
    server.routes['POST /v1/leases/heartbeat'] = () => json({ ok: false, reason: 'no_lease' }, 404)
    const { team, leases } = await connected(server)
    vi.useFakeTimers()
    await team.acquireLease({ icalUid: 'u', recurrenceStartUtc: '2026-12-16T09:00:00Z' })
    expect(team.activeLeases()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(team.activeLeases()).toEqual([])
    expect(leases.at(-1)).toEqual([])
    await vi.advanceTimersByTimeAsync(15_000)
    expect(server.requests.filter((x) => x.path === '/v1/leases/heartbeat')).toHaveLength(1)
  })
})

describe('proposed tasks and tokens', () => {
  it('accepts or declines a task proposed to this person', async () => {
    const server = fakeServer()
    const task = (status: string, version: number) => ({ id: 'srv-t1', meetingId: null, creatorUserId: 'u_ana', assigneeUserId: 'u_me', assignmentStatus: status, text: 'Write the brief',
      ownerLabel: 'Me', dueAt: null, hasDueTime: false, priority: null, estimatedMinutes: null, scheduledStart: null, scheduledEnd: null, scheduledTz: null, googleEventId: null,
      done: false, version, deletedAt: null })
    server.onPull = () => ({ epoch: 'e1', cursor: 1, serverTime: '', more: false, changes: [{ seq: 1, entity: 'task', id: 'srv-t1', deleted: false, data: task('proposed', 1) }] })
    server.routes['POST /v1/tasks/srv-t1/assignment'] = (req) => json({ task: task(req.body.decision === 'accept' ? 'accepted' : 'declined', req.body.decision === 'accept' ? 2 : 3) })
    const { team, store } = await connected(server)
    expect(store.task('srv-t1')?.assignmentStatus).toBe('proposed')
    expect(await team.decideTaskAssignment('srv-t1', 'accept')).toMatchObject({ ok: true, value: { id: 'srv-t1', assignmentStatus: 'accepted' } })
    expect(await team.decideTaskAssignment('srv-t1', 'decline')).toMatchObject({ ok: true, value: { assignmentStatus: 'declined' } })
    expect(store.db.prepare('SELECT version FROM meeting_tasks WHERE id = ?').get('srv-t1')).toEqual({ version: 3 })
    expect(server.requests.filter((r) => r.path.endsWith('/assignment')).map((r) => r.body)).toEqual([{ decision: 'accept' }, { decision: 'decline' }])
    // ticking it off afterwards goes up as a normal change
    store.db.prepare('UPDATE meeting_tasks SET done = 1 WHERE id = ?').run('srv-t1')
    await team.syncNow()
    expect(server.pushed.at(-1)).toMatchObject({ type: 'task', id: 'srv-t1', baseVersion: 3, data: { done: true } })
    expect(server.pushed.at(-1)?.data).not.toHaveProperty('meetingId')
    expect(server.pushed.at(-1)?.data).not.toHaveProperty('assignmentStatus')
  })

  it('lists, creates and revokes personal access tokens', async () => {
    const server = fakeServer()
    const pat = { id: 'p1', orgId: 'org_1', userId: 'u_me', name: 'digest', scopes: ['meetings:read'], expiresAt: null, lastUsedAt: null, revokedAt: null, createdAt: '' }
    server.routes['GET /v1/tokens'] = () => json({ tokens: [pat] })
    server.routes['POST /v1/tokens'] = (req) => json({ token: 'mb_pat_secret', pat: { ...pat, name: req.body.name, scopes: req.body.scopes } }, 201)
    server.routes['DELETE /v1/tokens/p1'] = () => json({ ok: true, closedStreams: 0 })
    server.routes['DELETE /v1/tokens/nope'] = () => json({ error: 'not_found' }, 404)
    const { team } = await connected(server)
    expect(await team.listTokens()).toEqual({ ok: true, value: [pat] })
    expect(await team.createToken({ name: 'agent', scopes: ['tasks:read', 'tasks:write'], expiresInDays: 30 })).toMatchObject({ ok: true, value: { token: 'mb_pat_secret', pat: { name: 'agent' } } })
    expect(server.requests.find((r) => r.method === 'POST' && r.path === '/v1/tokens')?.body).toEqual({ name: 'agent', scopes: ['tasks:read', 'tasks:write'], expiresInDays: 30 })
    expect(await team.revokeToken('p1')).toEqual({ ok: true, value: true })
    expect(await team.revokeToken('nope')).toEqual({ ok: false, error: 'not_found' })
  })

  it('folder sharing goes up as a folder mutation before its meetings', async () => {
    const { store, server, team } = await connected()
    const f = store.createFolder('Sales')
    const m = meeting(store, 'Pipeline', { notes: false })
    store.addMeetingsToFolder(f.id, [m.id])
    expect(await team.setFolderSharing(f.id, { isShared: true, audioSyncEnabled: true, audioRetentionDays: 7 })).toMatchObject({ ok: true, value: { isShared: true, audioSyncEnabled: true } })
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    expect(server.pushed.map((x) => x.type).slice(0, 2)).toEqual(['folder', 'meeting'])
    expect(server.pushed[0]).toMatchObject({ id: f.id, data: { name: 'Sales', isShared: true, audioSyncEnabled: true, audioRetentionDays: 7 } })
    expect(server.pushed[1].data.folderId).toBe(f.id)
  })
})

describe('audio (S3/R2 presigned)', () => {
  async function sharedInAudioFolder(server: ReturnType<typeof fakeServer>, file: string | null) {
    const t = await connected(server, { audioFile: async () => file })
    const f = t.store.createFolder('Recorded')
    const m = meeting(t.store, 'Call', { notes: false })
    t.store.addMeetingsToFolder(f.id, [m.id])
    await t.team.setFolderSharing(f.id, { isShared: true, audioSyncEnabled: true })
    await t.team.setMeetingVisibility(m.id, 'shared')
    await t.team.syncNow()
    return { ...t, m }
  }

  it('uploads straight to the presigned URL, without the session header', async () => {
    const server = fakeServer({ audio: true })
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-audio-'))
    dirs.push(dir)
    const file = join(dir, 'them.m4a')
    writeFileSync(file, Buffer.from('fake-audio'))
    server.routes['POST /v1/audio/presign-upload'] = () => json({ method: 'PUT', url: 'https://bucket.example.com/audio/30d/x.m4a?X-Amz-Signature=s', headers: { 'content-type': 'audio/mp4' },
      objectKey: 'audio/30d/x.m4a', expiresAt: '', meetingVersion: 50 })
    let put: Req | undefined
    server.routes['PUT /audio/30d/x.m4a'] = (req) => { put = req; return new Response(null, { status: 200 }) }
    const { team, store, m } = await sharedInAudioFolder(server, file)
    expect(await team.uploadMeetingAudio(m.id)).toEqual({ ok: true, value: { objectKey: 'audio/30d/x.m4a' } })
    const presign = server.requests.find((r) => r.path === '/v1/audio/presign-upload')!
    expect(presign.body).toEqual({ meetingId: m.id, contentType: 'audio/mp4', ext: 'm4a' })
    expect(put?.url).toBe('https://bucket.example.com/audio/30d/x.m4a?X-Amz-Signature=s')
    expect(put?.headers).toEqual({ 'content-type': 'audio/mp4' })
    expect(Buffer.from(put?.body as Uint8Array).toString()).toBe('fake-audio')
    expect(store.db.prepare('SELECT version FROM meetings WHERE id = ?').get(m.id)).toEqual({ version: 50 })
  })

  it('does nothing when the server has no storage or the folder did not opt in', async () => {
    const off = fakeServer({ audio: false })
    const a = await sharedInAudioFolder(off, '/tmp/x.m4a')
    expect(await a.team.uploadMeetingAudio(a.m.id)).toEqual({ ok: false, error: 'audio_storage_disabled' })
    expect(off.requests.some((r) => r.path.startsWith('/v1/audio'))).toBe(false)
    const on = fakeServer({ audio: true })
    const b = await connected(on, { audioFile: async () => '/tmp/x.m4a' })
    const m = meeting(b.store, 'Unfiled', { notes: false })
    await b.team.setMeetingVisibility(m.id, 'shared')
    await b.team.syncNow()
    expect(await b.team.uploadMeetingAudio(m.id)).toEqual({ ok: false, error: 'audio_sync_disabled_for_folder' })
    expect(on.requests.some((r) => r.path.startsWith('/v1/audio'))).toBe(false)
  })
})

describe('privacy and ownership edges', () => {
  it('content frozen for a send that failed never goes once the meeting is private again', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Oops shared')
    // shared and made private again before any sync ran (offline): its rows were never tried, so they go without a word to the server
    store.db.prepare("UPDATE meetings SET visibility = 'shared' WHERE id = ?").run(m.id)
    expect(queue(store).length).toBe(4)
    await team.setMeetingVisibility(m.id, 'private')
    await team.syncNow()
    expect(server.pushed).toEqual([])
    expect(queue(store)).toEqual([])
    // tried once (the server may have applied it): the same mutationId carries only the take-back
    server.pushResponse = () => json({ error: 'down' }, 503)
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    const frozen = queue(store).find((r) => r.mutation_id)!
    await team.setMeetingVisibility(m.id, 'private')
    // still backing off: the sync this starts sends nothing
    await team.syncNow()
    expect(server.pushed).toEqual([])
    store.db.prepare('UPDATE sync_queue SET next_retry_at = 0').run()
    server.pushResponse = null
    // the server had applied the first try: its receipt replays it, still shared
    server.onPush = (x) => ({ mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: x.mutationId === frozen.mutation_id ? 3 : 4, visibility: x.mutationId === frozen.mutation_id ? 'shared' : 'private' } })
    await team.syncNow()
    expect(server.pushed[0]).toMatchObject({ mutationId: frozen.mutation_id, data: { visibility: 'private' } })
    expect(Object.keys(server.pushed[0].data)).toEqual(['visibility'])
    expect(server.pushed[1]).toMatchObject({ type: 'meeting', baseVersion: 3, data: { visibility: 'private' } })
    expect(server.pushed).toHaveLength(2)
    expect(JSON.stringify(server.pushed)).not.toContain('Oops shared')
    expect(queue(store)).toEqual([])
  })

  it('a changed title waiting to go never goes once the meeting is private again', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Plan', { notes: false })
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    server.pushed.length = 0
    server.pushResponse = () => json({ error: 'down' }, 503)
    store.updateMeeting(m.id, { title: 'Salary plan' })
    await team.syncNow()
    await team.setMeetingVisibility(m.id, 'private')
    await team.syncNow()
    store.db.prepare('UPDATE sync_queue SET next_retry_at = 0').run()
    server.pushResponse = null
    await team.syncNow()
    expect(server.pushed.length).toBeGreaterThan(0)
    for (const p of server.pushed) expect(p.data).toEqual({ visibility: 'private' })
  })

  it('a server that lost the meeting (an older backup) gets all of it again', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Kept here', { notes: false })
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    server.pushed.length = 0
    let v = 0
    server.onPush = (x) => ({ mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: ++v } })
    store.updateMeeting(m.id, { title: 'Kept here (2)' })
    await team.syncNow()
    expect(server.pushed.map((x) => x.baseVersion)).toEqual([11, 1])
    expect(server.pushed.at(-1)).toMatchObject({ id: m.id, baseVersion: 1, data: { visibility: 'shared', title: 'Kept here (2)', attendees: [{ name: 'Ana', email: 'ana@example.com' }] } })
    // in no folder here, and what the server knew is gone: this Mac can't say it was taken out of one
    expect(server.pushed.at(-1)!.data).not.toHaveProperty('folderId')
    expect(queue(store)).toEqual([])
  })

  it('a conflict never makes a private meeting shared again', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Was shared', { notes: false })
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    let first = true
    server.onPush = (x) => {
      if (x.type === 'meeting' && first) {
        first = false
        return { mutationId: x.mutationId, status: 'conflict', conflictNoteId: 'cn-v', serverRecord: { id: m.id, ownerUserId: 'u_me', visibility: 'shared', title: 'Renamed by Ana', attendees: [], version: 40, endedAt: null } }
      }
      return { mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: 41, visibility: 'private' } }
    }
    await team.setMeetingVisibility(m.id, 'private')
    await team.syncNow()
    expect(store.meeting(m.id)).not.toHaveProperty('visibility')
    expect(store.meeting(m.id)?.title).toBe('Renamed by Ana')
    expect(server.pushed.filter((x) => x.type === 'meeting').slice(-2).map((x) => [x.baseVersion, x.data])).toEqual([[11, { visibility: 'private' }], [40, { visibility: 'private' }]])
    expect(queue(store)).toEqual([])
  })

  it('switching to another team sends nothing that was shared with the last one', async () => {
    const server = fakeServer({ orgs: [ORG, { ...ORG, id: 'org_2', slug: 'other' }] })
    const { store, team } = setup({ fetch: server.fetch })
    await team.connectWithToken({ serverUrl: SERVER, token: 'tok', orgId: 'org_1' })
    const m = meeting(store, 'For team one')
    const f = store.createFolder('Team one folder')
    await team.setFolderSharing(f.id, { isShared: true })
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    expect(server.pushed.length).toBeGreaterThan(0)
    const before = server.requests.length
    expect(await team.selectOrg('org_2')).toMatchObject({ orgId: 'org_2' })
    await team.syncNow()
    expect(server.requests.slice(before).filter((r) => r.path === '/v1/sync/push')).toEqual([])
    expect(store.meeting(m.id)).not.toHaveProperty('visibility')
    expect(store.folder(f.id)).not.toHaveProperty('isShared')
    expect(store.db.prepare('SELECT count(*) AS n FROM meetings WHERE synced_fields IS NOT NULL OR attendees_edited IS NOT NULL').get()).toEqual({ n: 0 })
    // shared with this one too: a first sharing names everything again
    server.pushed.length = 0
    await team.setMeetingVisibility(m.id, 'shared')
    await team.syncNow()
    expect(server.pushed[0]).toMatchObject({ baseVersion: null, data: { visibility: 'shared', folderId: null, attendees: [{ name: 'Ana', email: 'ana@example.com' }], deleted: false } })
  })

  it('pull keeps a copy of text the server never had before replacing it', async () => {
    const server = fakeServer()
    const { store, team } = await connected(server)
    const m = meeting(store, 'Local first')
    store.db.prepare("UPDATE meetings SET visibility = 'shared' WHERE id = ?").run(m.id)
    store.db.prepare('DELETE FROM sync_queue').run()
    server.onPull = () => ({ epoch: 'e1', cursor: 2, serverTime: '', more: false,
      changes: [{ seq: 2, entity: 'note', id: 'nx', deleted: false, data: { id: 'nx', meetingId: m.id, userId: 'u_ana', kind: 'summary', markdown: 'server summary', version: 4 } }] })
    await team.syncNow()
    expect(store.notes(m.id).enhanced).toBe('server summary')
    const copy = store.db.prepare("SELECT id FROM meetings WHERE source = 'team-conflict'").get() as { id: string }
    expect(store.notes(copy.id).mine).toBe('## Local first\nWe decided the plan.')
  })

  it('ignores pulled ids this app could not have made (they become keys and folder names)', async () => {
    const server = fakeServer()
    server.onPull = () => ({ epoch: 'e1', cursor: 1, serverTime: '', more: false, changes: [
      { seq: 1, entity: 'meeting', id: '../../evil', deleted: false, data: { id: '../../evil', ownerUserId: 'u_x', folderId: null, visibility: 'shared', icalUid: null, recurrenceStartUtc: null,
        title: 'x', startedAt: null, endedAt: null, attendees: [], transcript: null, version: 1, deletedAt: null } },
      { seq: 2, entity: 'folder', id: 'a/b', deleted: false, data: { id: 'a/b', name: 'x', icon: null, color: null, isShared: true, audioSyncEnabled: false, audioRetentionDays: 30, deletedAt: null } }] })
    const { store } = await connected(server)
    expect(store.db.prepare("SELECT count(*) AS n FROM meetings WHERE id = '../../evil'").get()).toEqual({ n: 0 })
    expect(store.folder('a/b')).toBeUndefined()
  })

  it('a teammate\'s meeting: only its changed title goes up, never its transcript, list, folder, visibility or a delete', async () => {
    const server = fakeServer()
    server.onPull = () => ({ epoch: 'e1', cursor: 1, serverTime: '', more: false, changes: [{ seq: 1, entity: 'meeting', id: 'srv-a1', deleted: false,
      data: { id: 'srv-a1', ownerUserId: 'u_ana', folderId: 'f-not-here', visibility: 'shared', icalUid: null, recurrenceStartUtc: null, title: 'Ana\'s', startedAt: '2026-12-16T10:00:00.000Z',
        endedAt: null, attendees: [], transcript: [{ track: 'them', startMs: 0, endMs: 1, text: 'hi', speaker: null }], version: 2, deletedAt: null } }] })
    const { store, team } = await connected(server)
    server.onPull = () => ({ epoch: 'e1', cursor: 1, serverTime: '', more: false, changes: [] })
    expect(await team.setMeetingVisibility('srv-a1', 'private')).toEqual({ ok: false, error: 'not_owner' })
    store.updateMeeting('srv-a1', { title: 'Ana\'s (my title)' })
    store.db.prepare('UPDATE meetings SET trashed_at = 1 WHERE id = ?').run('srv-a1')
    await team.syncNow()
    const pushes = server.pushed.filter((x) => x.id === 'srv-a1')
    expect(pushes.length).toBeGreaterThan(0)
    for (const p of pushes) expect(Object.keys(p.data).sort()).toEqual(['title'])
    // also when the server counts from the start again: it is the owner's to bring back
    server.pushed.length = 0
    server.onPush = (x) => ({ mutationId: x.mutationId, status: 'ok', record: { id: x.id, version: 1 } })
    store.updateMeeting('srv-a1', { title: 'Ana\'s (again)' })
    await team.syncNow()
    expect(server.pushed.map((x) => x.data)).toEqual([{ title: 'Ana\'s (again)' }])
  })

  it('when the server does not say who this is, no task reads as proposed to them', async () => {
    const server = fakeServer()
    server.routes['GET /api/auth/get-session'] = () => json({ error: 'not_found' }, 404)
    server.onPull = () => ({ epoch: 'e1', cursor: 1, serverTime: '', more: false, changes: [{ seq: 1, entity: 'task', id: 'srv-t5', deleted: false,
      data: { id: 'srv-t5', meetingId: null, creatorUserId: 'u_ana', assigneeUserId: 'u_ben', assignmentStatus: 'proposed', text: 'Ben\'s job', ownerLabel: 'Ben', dueAt: null, hasDueTime: false,
        priority: null, estimatedMinutes: null, scheduledStart: null, scheduledEnd: null, scheduledTz: null, googleEventId: null, done: false, version: 1, deletedAt: null } }] })
    const { store } = await connected(server)
    expect(store.task('srv-t5')).not.toHaveProperty('assignmentStatus')
  })
})

describe('disconnect', () => {
  it('drops the session, the outbox and the stream; every local row stays and nothing more is sent', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Shared then left')
    await team.setMeetingVisibility(m.id, 'shared')
    server.pushResponse = () => json({ error: 'down' }, 500)
    await team.syncNow()
    expect(await team.disconnect()).toMatchObject({ connected: false, orgId: null, pending: 0, live: false })
    expect(store.db.prepare('SELECT session_sealed, org_id FROM sync_state').get()).toEqual({ session_sealed: null, org_id: null })
    const before = server.requests.length
    store.setNotes(m.id, { mine: 'after leaving' })
    await team.syncNow()
    expect(queue(store)).toEqual([])
    expect(server.requests.length).toBe(before)
    expect(store.meeting(m.id)).toMatchObject({ title: 'Shared then left' })
  })
})

describe('server address on a home network', () => {
  it('allows plain http to this Mac, a .local name and private LAN / Tailscale addresses, never to a public host', async () => {
    for (const [raw, want] of [
      ['http://192.168.178.120:8787', 'http://192.168.178.120:8787'],
      ['http://Mac-mini-von-Nicolas.local:8787/', 'http://mac-mini-von-nicolas.local:8787'],
      ['http://127.0.0.1:8787', 'http://127.0.0.1:8787'], ['http://[::1]:8787', 'http://[::1]:8787'],
      ['http://10.0.0.1', 'http://10.0.0.1'], ['http://10.255.255.255', 'http://10.255.255.255'],
      ['http://172.16.0.1', 'http://172.16.0.1'], ['http://172.31.255.255', 'http://172.31.255.255'],
      ['http://192.168.0.1', 'http://192.168.0.1'], ['http://100.64.0.1', 'http://100.64.0.1'], ['http://100.127.255.255', 'http://100.127.255.255'],
    ]) expect(normalizeServerUrl(raw), raw).toBe(want)
    for (const raw of ['http://team.example.com', 'http://8.8.8.8', 'http://11.0.0.1', 'http://172.15.255.255', 'http://172.32.0.1', 'http://192.169.0.1', 'http://100.63.255.255',
      'http://100.128.0.1', 'http://192.168.1.1.evil.com', 'http://foo.local.evil.com', 'http://local', 'http://192.168.178.120:8787/?x=1', 'http://user:pw@192.168.1.2'])
      expect(normalizeServerUrl(raw), raw).toBeNull()
    // a public host still works over https
    expect(normalizeServerUrl('https://8.8.8.8')).toBe('https://8.8.8.8')
    // and the LAN server is reached at the address given
    const server = fakeServer()
    const { team } = setup({ fetch: server.fetch })
    expect(await team.probeServer('http://192.168.178.120:8787')).toMatchObject({ ok: true })
    expect(server.requests[0].url).toBe('http://192.168.178.120:8787/v1/server/info')
  })
})

describe('desktop sign-in callback handoff', () => {
  it('the URL a second launch or the Mac hands over reaches connectPkce and finishes it', async () => {
    const server = fakeServer()
    server.routes['POST /api/auth/desktop/token'] = (req) => json(req.body.code === 'srv-code' ? { token: 'pkce-session', access_token: 'pkce-session', token_type: 'Bearer' } : { error: 'invalid_grant' }, req.body.code === 'srv-code' ? 200 : 400)
    const { team, opened } = setup({ fetch: server.fetch })
    const done = team.connectPkce({ serverUrl: 'http://192.168.178.120:8787' })
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const state = new URL(opened[0]).searchParams.get('state')!
    // the server's 302 Location (server/src/routes/pkce.ts), as Windows and Linux pass it in argv (second-instance)
    const location = `meetingbuddy://auth-callback?${new URLSearchParams({ code: 'srv-code', state })}`
    const link = deepLinkIn(['/opt/Meeting Buddy/meeting-buddy', '--no-sandbox', location])!
    expect(link).toBe(location)
    // index.ts receiveLink: an auth callback goes to team sync, never to the meeting deep links
    expect(isAuthCallback(link)).toBe(true)
    expect(team.handleAuthCallback(link)).toBe(true)
    expect(await done).toMatchObject({ connected: true, orgId: 'org_1', signingIn: false, error: null })
    const token = server.requests.find((r) => r.path === '/api/auth/desktop/token')!
    expect(token.url).toBe('http://192.168.178.120:8787/api/auth/desktop/token')
    expect(token.body).toMatchObject({ grant_type: 'authorization_code', code: 'srv-code', redirect_uri: 'meetingbuddy://auth-callback' })
    expect(server.requests.find((r) => r.path === '/v1/orgs')!.headers.authorization).toBe('Bearer pkce-session')
  })

  it('a refused sign-in (error=…) ends the wait with that error', async () => {
    const server = fakeServer()
    const { team, opened } = setup({ fetch: server.fetch })
    const done = team.connectPkce({ serverUrl: SERVER })
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const state = new URL(opened[0]).searchParams.get('state')!
    team.handleAuthCallback(`meetingbuddy://auth-callback?error=access_denied&state=${state}`)
    expect(await done).toMatchObject({ connected: false, error: 'access_denied', signingIn: false })
    expect(server.requests.some((r) => r.path === '/api/auth/desktop/token')).toBe(false)
  })
})

describe('recording leases taken by recording', () => {
  const lease = (key: { icalUid: string; recurrenceStartUtc: string }) => ({ orgId: 'org_1', ...key, meetingId: null, holderUserId: 'u_me', holderName: 'Me',
    expiresAt: new Date(Date.now() + 30_000).toISOString(), updatedAt: '' })
  function leaseServer() {
    const server = fakeServer()
    server.routes['POST /v1/leases/acquire'] = (req) => json({ ok: true, lease: lease(req.body) })
    server.routes['POST /v1/leases/heartbeat'] = (req) => json({ ok: true, lease: lease(req.body) })
    server.routes['POST /v1/leases/release'] = () => json({ ok: true, released: true })
    return server
  }
  /** a recording of a Google Calendar event (cachedEvents' id: google:<calendar>/<event>) */
  function googleMeeting(store: Store) {
    store.db.prepare(`INSERT INTO google_calendar_events (calendar_id, event_id, ical_uid, recurrence_start_utc, title, start_at, end_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('team@group.calendar.google.com', 'evt1_20261216', 'shared-uid@google.com', at, 'Standup', at, at + 900_000)
    return store.createMeeting({ title: 'Standup', startedAt: at, endedAt: null, eventId: 'google:team@group.calendar.google.com/evt1_20261216', eventStartedAt: at, app: null, attendees: [], state: 'recording' })
  }
  const paths = (server: FakeServer) => server.requests.map((r) => r.path).filter((p) => p.startsWith('/v1/leases/') && p !== '/v1/leases/active')

  it('acquires on start with the event\'s iCal UID, heartbeats while recording, releases on stop', async () => {
    const { store, team, server } = await connected(leaseServer())
    const m = googleMeeting(store)
    vi.useFakeTimers()
    await team.recordingStarted(m.id)
    expect(server.requests.find((r) => r.path === '/v1/leases/acquire')!.body)
      .toEqual({ icalUid: 'shared-uid@google.com', recurrenceStartUtc: '2026-12-16T09:00:00.000Z', meetingId: m.id, holderName: 'Me' })
    expect(team.leaseKeyOf(m.id)).toEqual({ icalUid: 'shared-uid@google.com', recurrenceStartUtc: '2026-12-16T09:00:00.000Z' })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(paths(server)).toEqual(['/v1/leases/acquire', '/v1/leases/heartbeat'])
    await team.recordingStopped(m.id)
    expect(paths(server)).toEqual(['/v1/leases/acquire', '/v1/leases/heartbeat', '/v1/leases/release'])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(paths(server)).toHaveLength(3)
    expect(team.activeLeases()).toEqual([])
    // a resumed recording takes it again
    await team.recordingStarted(m.id)
    expect(paths(server).at(-1)).toBe('/v1/leases/acquire')
  })

  it('a teammate already recording (409) never stops recording here: it is told, not thrown', async () => {
    const server = leaseServer()
    server.routes['POST /v1/leases/acquire'] = () => json({ ok: false, activeHolder: { userId: 'u_ana', name: 'Ana', meetingId: 'srv-m', expiresAt: '2026-12-16T09:00:30.000Z' } }, 409)
    const { store, team, events } = await connected(server)
    const m = googleMeeting(store)
    vi.useFakeTimers()
    await expect(team.recordingStarted(m.id)).resolves.toBeUndefined()
    expect(events).toContainEqual({ type: 'lease.busy', meetingId: m.id, holder: { userId: 'u_ana', name: 'Ana', meetingId: 'srv-m', expiresAt: '2026-12-16T09:00:30.000Z' } })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(paths(server)).toEqual(['/v1/leases/acquire'])
    await team.recordingStopped(m.id)
    expect(paths(server)).toEqual(['/v1/leases/acquire'])
  })

  it('a stop before the acquire answered gives the lease back as soon as it does', async () => {
    const server = leaseServer()
    let answer: (r: Response) => void = () => {}
    server.routes['POST /v1/leases/acquire'] = (req) => new Promise<Response>((resolve) => { answer = () => resolve(json({ ok: true, lease: lease(req.body) })) })
    const { store, team } = await connected(server)
    const m = googleMeeting(store)
    vi.useFakeTimers()
    const started = team.recordingStarted(m.id)
    await vi.waitFor(() => expect(paths(server)).toEqual(['/v1/leases/acquire']))
    await team.recordingStopped(m.id)
    answer(new Response())
    await started
    expect(paths(server)).toEqual(['/v1/leases/acquire', '/v1/leases/release'])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(paths(server)).toEqual(['/v1/leases/acquire', '/v1/leases/release'])
    expect(team.activeLeases()).toEqual([])
  })

  it('does nothing alone, offline, without calendar event, or on a server without leases', async () => {
    // alone: no request at all
    const fetch = vi.fn(async () => { throw new Error('no network in solo mode') })
    const solo = setup({ fetch })
    const sm = googleMeeting(solo.store)
    await solo.team.recordingStarted(sm.id)
    await solo.team.recordingStopped(sm.id)
    expect(fetch).not.toHaveBeenCalled()
    // offline: the acquire fails, recording goes on
    const down = leaseServer()
    down.routes['POST /v1/leases/acquire'] = () => { throw new TypeError('fetch failed') }
    const off = await connected(down)
    await expect(off.team.recordingStarted(googleMeeting(off.store).id)).resolves.toBeUndefined()
    // a meeting with no calendar event has no occurrence to lease
    const plain = await connected(leaseServer())
    await plain.team.recordingStarted(meeting(plain.store, 'Ad hoc').id)
    expect(paths(plain.server)).toEqual([])
    // a server that keeps no leases
    const old = leaseServer()
    old.info.features.recordingLeases = false
    const o = await connected(old)
    await o.team.recordingStarted(googleMeeting(o.store).id)
    expect(paths(old)).toEqual([])
  })
})

describe('time entries', () => {
  const entries = (store: Store) => store.db.prepare('SELECT id, label, started_at, ended_at, source, meeting_id FROM time_entries ORDER BY started_at, id').all() as Array<Record<string, any>>
  const timePushes = (server: FakeServer) => server.pushed.filter((m) => m.type === 'time_entry')

  it('push: a timer goes up started and stopped; its heartbeat alone sends nothing; a delete goes as a tombstone', async () => {
    let t = at
    const { store, team, server } = await connected()
    const time = createTimeTracking({ db: store.db, store, now: () => t })
    const e = time.start({ label: 'Deep work' })!
    await team.syncNow()
    expect(timePushes(server)).toEqual([expect.objectContaining({ type: 'time_entry', id: e.id,
      data: { taskId: null, meetingId: null, workspaceId: null, label: 'Deep work', startedAt: '2026-12-16T09:00:00.000Z', endedAt: null, source: 'timer', note: null } })])
    t += 60_000
    time.tick()
    expect(queue(store)).toEqual([])
    t += 25 * 60_000
    time.stop()
    await team.syncNow()
    expect(timePushes(server).at(-1)!.data).toMatchObject({ endedAt: '2026-12-16T09:26:00.000Z' })
    time.delete(e.id)
    expect(queue(store)).toEqual([expect.objectContaining({ entity_type: 'time_entry', entity_id: e.id })])
    await team.syncNow()
    expect(timePushes(server).at(-1)).toMatchObject({ id: e.id, data: { label: 'Deep work', startedAt: '2026-12-16T09:00:00.000Z', source: 'timer', deleted: true } })
    expect(queue(store)).toEqual([])
  })

  it('alone nothing is queued; once connected the history goes up, a merged meeting\'s entry under its canonical id', async () => {
    const server = fakeServer()
    const { store, team } = setup({ fetch: server.fetch })
    const m = meeting(store, 'Recorded')
    createTimeTracking({ db: store.db, store, now: () => at + 3_600_000 }).recordMeeting(m.id)
    expect(queue(store)).toEqual([])
    expect(await team.connectWithToken({ serverUrl: SERVER, token: 'session-token' })).toMatchObject({ connected: true, orgId: 'org_1' })
    await team.syncNow()
    expect(timePushes(server)).toEqual([expect.objectContaining({ data: expect.objectContaining({ meetingId: m.id, label: 'Recorded', source: 'meeting', startedAt: '2026-12-16T09:00:00.000Z', endedAt: '2026-12-16T09:30:00.000Z' }) })])
  })

  it('pull: another device\'s entries land here without echo; deleted ones go; a second running timer is left out without losing the page', async () => {
    const server = fakeServer()
    const changed: Array<{ time?: boolean }> = []
    const { store, team } = await connected(server, { localChanged: (w) => { changed.push(w) } })
    const local = createTimeTracking({ db: store.db, store, now: () => at }).start({ label: 'Here' })!
    await team.syncNow()
    const wire = (id: string, o: Record<string, unknown> = {}) => ({ id, orgId: 'org_1', userId: 'u_me', taskId: null, meetingId: null, workspaceId: null, label: 'On the phone',
      startedAt: '2026-12-16T07:00:00.000Z', endedAt: '2026-12-16T07:45:00.000Z', source: 'timer', note: null, updatedAt: '', deletedAt: null, ...o })
    server.onPull = (cursor) => cursor === 0
      ? { epoch: 'e1', cursor: 3, serverTime: '', more: false, changes: [
        { seq: 1, entity: 'time_entry', id: 'te-phone', deleted: false, data: wire('te-phone') },
        // another device's running timer while this Mac runs one: time_entries_running would refuse it
        { seq: 2, entity: 'time_entry', id: 'te-running', deleted: false, data: wire('te-running', { endedAt: null }) },
        { seq: 3, entity: 'time_entry', id: 'te-gone', deleted: false, data: wire('te-gone', { label: 'Later deleted' }) }] }
      : { epoch: 'e1', cursor: 4, serverTime: '', more: false, changes: [{ seq: 4, entity: 'time_entry', id: 'te-gone', deleted: true, data: wire('te-gone', { deletedAt: '2026-12-16T08:00:00.000Z' }) }] }
    store.db.prepare('UPDATE sync_state SET cursor = 0').run()
    await team.syncNow()
    const seven = Date.parse('2026-12-16T07:00:00.000Z'), quarterTo = Date.parse('2026-12-16T07:45:00.000Z')
    expect(entries(store)).toEqual([
      { id: 'te-gone', label: 'Later deleted', started_at: seven, ended_at: quarterTo, source: 'timer', meeting_id: null },
      { id: 'te-phone', label: 'On the phone', started_at: seven, ended_at: quarterTo, source: 'timer', meeting_id: null },
      { id: local.id, label: 'Here', started_at: at, ended_at: null, source: 'timer', meeting_id: null },
    ])
    expect(store.db.prepare('SELECT cursor FROM sync_state').get()).toEqual({ cursor: 3 })
    expect(changed).toContainEqual(expect.objectContaining({ time: true }))
    expect(queue(store)).toEqual([])
    await team.syncNow()
    expect(entries(store).map((e) => e.id)).toEqual(['te-phone', local.id])
    expect(queue(store)).toEqual([])
  })
})

describe('structured tasks and voice ideation over sync', () => {
  it('a shared meeting sends its note kind, framework, and its tasks\' steps, provenance and urgency; a change to them goes up again', async () => {
    const { store, server, team } = await connected()
    const m = meeting(store, 'Ideas')
    store.setNoteKind(m.id, 'ideation', 'scamper')
    const task = store.tasks({ meetingId: m.id })[0]
    store.setTaskSubtasks(task.id, [{ id: 's1', text: 'Draft it', done: false }])
    store.setTaskUrgency(task.id, 'do_first', 'blocks launch')
    expect(await team.setMeetingVisibility(m.id, 'shared')).toEqual({ ok: true, value: 'shared' })
    await team.syncNow()
    expect(server.pushed.find((x) => x.type === 'meeting')).toMatchObject({ data: { noteKind: 'ideation', ideationFramework: 'scamper' } })
    expect(server.pushed.find((x) => x.type === 'task')).toMatchObject({ data: { subtasks: [{ id: 's1', text: 'Draft it', done: false }], urgency: 'do_first', urgencyReason: 'blocks launch', sourceQuote: null } })
    server.pushed.length = 0
    store.toggleSubtask(task.id, 's1', true)
    store.setNoteKind(m.id, 'meeting')
    await team.syncNow()
    expect(server.pushed.find((x) => x.type === 'task')).toMatchObject({ data: { subtasks: [{ id: 's1', done: true }] } })
    expect(server.pushed.find((x) => x.type === 'meeting')).toMatchObject({ data: { noteKind: 'meeting', ideationFramework: null } })
  })

  it('pulled records set the new fields only when they carry them, checked: an older server never wipes them', async () => {
    const server = fakeServer()
    const mtg = { id: 'srv-m2', ownerUserId: 'u_ana', folderId: null, visibility: 'shared', icalUid: null, recurrenceStartUtc: null, title: 'Riffing', startedAt: '2026-12-16T10:00:00.000Z',
      endedAt: null, attendees: [], transcript: [], version: 3, deletedAt: null }
    const task = { id: 'srv-t2', meetingId: 'srv-m2', creatorUserId: 'u_ana', assigneeUserId: null, assignmentStatus: 'accepted', text: 'Ship it', ownerLabel: null, dueAt: null, hasDueTime: false,
      priority: null, estimatedMinutes: null, scheduledStart: null, scheduledEnd: null, scheduledTz: null, googleEventId: null, done: false, version: 4, deletedAt: null }
    let page = 0
    server.onPull = () => page++ === 0
      ? { epoch: 'e1', cursor: 2, serverTime: '', more: false, changes: [
        { seq: 1, entity: 'meeting', id: 'srv-m2', deleted: false, data: { ...mtg, noteKind: 'ideation', ideationFramework: 'nonsense' } },
        { seq: 2, entity: 'task', id: 'srv-t2', deleted: false, data: { ...task, subtasks: [{ text: 'Step one' }, 'junk'], sourceQuote: 'we ship it Friday', sourceTsMs: 61_000, urgency: 'whenever', urgencyReason: 'launch' } }] }
      : { epoch: 'e1', cursor: 4, serverTime: '', more: false, changes: [
        { seq: 3, entity: 'meeting', id: 'srv-m2', deleted: false, data: { ...mtg, version: 5 } },
        { seq: 4, entity: 'task', id: 'srv-t2', deleted: false, data: { ...task, version: 6, text: 'Ship it now' } }] }
    const { store, team } = await connected(server)
    expect(store.meeting('srv-m2')).toMatchObject({ noteKind: 'ideation', ideationFramework: null })
    const pulled = store.task('srv-t2')!
    expect(pulled).toMatchObject({ sourceQuote: 'we ship it Friday', sourceTsMs: 61_000, subtasks: [{ text: 'Step one', done: false }] })
    expect(pulled.urgency).toBeUndefined()
    await team.syncNow()
    expect(store.meeting('srv-m2')).toMatchObject({ noteKind: 'ideation' })
    expect(store.task('srv-t2')).toMatchObject({ text: 'Ship it now', sourceQuote: 'we ship it Friday', subtasks: [{ text: 'Step one' }] })
    expect(queue(store)).toEqual([])
  })
})
