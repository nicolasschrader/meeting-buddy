import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { coworkerBetaOn, loadSettings, updateSettings } from '../src/main/settings'
import type { Fetch } from '../src/main/teamSync/client'
import { createCoworker, meetUrlOf, parseSession, safeFileName } from '../src/main/teamSync/coworker'
import { createTeamSync, type TeamSync } from '../src/main/teamSync/engine'
import type { CoworkerEvent } from '../src/shared/types'

// A fake Meeting Buddy server with the co-worker routes, behind an injected fetch: no socket is ever opened
type Req = { method: string; path: string; headers: Record<string, string>; body: any }
const SERVER = 'https://team.example.com'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const session = (o: Record<string, unknown> = {}) => ({ id: 'cw_1', meetingId: 'm1', meetUrl: 'https://meet.google.com/abc-defg-hij', title: 'Standup', status: 'starting',
  screenSharing: false, previewUrl: null, activity: [], error: null, endedAt: null, createdAt: '2026-12-18T09:00:00.000Z', updatedAt: '2026-12-18T09:00:00.000Z', ...o })

function fakeServer(o: { coworker?: boolean } = {}) {
  const requests: Req[] = []
  let sse: ReadableStreamDefaultController<Uint8Array> | null = null
  let current: Record<string, any> = session()
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), String(v)]))
    const req: Req = { method: init.method ?? 'GET', path: u.pathname + u.search, headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined }
    requests.push(req)
    const key = `${req.method} ${u.pathname}`
    switch (key) {
      case 'GET /v1/server/info': return json({ app: 'Meeting Buddy Server', version: '0.2.0', mode: 'self-hosted', auth: { pkce: true, providers: ['email'] },
        features: { teamFolders: true, googleCalendar: true, recordingLeases: true, audioStorage: false, agentApi: true, ...(o.coworker === undefined ? {} : { coworker: o.coworker }) } })
      case 'GET /api/auth/get-session': return json({ user: { id: 'u_me', email: 'me@example.com', name: 'Me' } })
      case 'GET /v1/orgs': return json({ orgs: [{ id: 'org_1', name: 'Acme', slug: 'acme', createdAt: '2026-12-01T00:00:00.000Z' }] })
      case 'POST /v1/sync/push': return json({ results: [], serverTime: '' })
      case 'GET /v1/sync/pull': return json({ epoch: 'e1', cursor: 0, serverTime: '', changes: [], more: false })
      case 'GET /v1/leases/active': return json({ leases: [] })
      case 'GET /v1/coworker/sessions': return json({ sessions: [current, { id: 'bad', status: 'unknown' }] })
      case 'GET /v1/coworker/sessions/cw_1': return json({ session: { ...current, status: 'waiting' }, artifacts: [{ id: 'art_1', orgId: 'org_1', sessionId: 'cw_1', meetingId: 'm1', kind: 'table',
        title: 'Budget', fileName: 'budget.csv', mimeType: 'text/csv', sizeBytes: 8, createdAt: '2026-12-18T09:06:00.000Z' }] })
      case 'POST /v1/coworker/sessions': current = session({ meetUrl: req.body.meetUrl }); return json({ session: current }, 201)
      case 'POST /v1/coworker/sessions/cw_1/command': return json({ ok: true })
      case 'POST /v1/coworker/sessions/cw_1/transcript': return json({ ok: true })
      case 'POST /v1/coworker/sessions/cw_1/screen-share': current = { ...current, status: 'active', screenSharing: req.body.enabled }; return json({ session: current })
      case 'POST /v1/coworker/sessions/cw_1/approve':
        if (req.body.approvalId !== current.pendingApproval?.id) return json({ error: 'approval_not_pending' }, 409)
        current = { ...current, status: req.body.decision === 'approve' ? 'working' : 'in_meeting', pendingApproval: null }; return json({ session: current })
      case 'POST /v1/coworker/sessions/cw_1/pause': current = { ...current, status: 'paused', pendingApproval: null }; return json({ session: current })
      case 'POST /v1/coworker/sessions/cw_1/resume': current = { ...current, status: 'in_meeting' }; return json({ session: current })
      case 'POST /v1/coworker/sessions/cw_1/stop': current = { ...current, status: 'stopping', screenSharing: false }; return json({ session: current })
      case 'GET /v1/coworker/sessions/cw_1/artifacts/art_1/download': return new Response('a,b\n1,2\n', { status: 200, headers: { 'content-type': 'text/csv' } })
      case 'GET /v1/events': return new Response(new ReadableStream<Uint8Array>({
        start(ctrl) {
          sse = ctrl
          init.signal?.addEventListener('abort', () => { try { ctrl.error(new Error('aborted')) } catch { /* closed */ } })
          ctrl.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'))
        },
      }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    return json({ error: 'not_found' }, 404)
  }) as Fetch
  const send = (event: string, data: unknown) => sse!.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
  const coworkerCalls = () => requests.filter((r) => r.path.startsWith('/v1/coworker'))
  return { requests, fetch, send, coworkerCalls, streamOpen: () => !!sse, set: (o: Record<string, unknown>) => { current = { ...current, ...o } } }
}

const dirs: string[] = []
const live: Array<{ team: TeamSync; store: Store }> = []
afterEach(() => {
  for (const { team, store } of live.splice(0)) { team.stop(); store.close() }
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})

function setup(o: { coworker?: boolean; beta?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-coworker-'))
  dirs.push(dir)
  const settingsFile = join(dir, 'settings.json')
  if (o.beta) updateSettings(settingsFile, { coworkerBeta: true })
  const server = fakeServer({ coworker: o.coworker })
  const store = openStore(join(dir, 'yogurt.db'))
  const events: CoworkerEvent[] = [], revealed: string[] = []
  const team: TeamSync = createTeamSync({ store, fetch: server.fetch, seal: (p) => `sealed(${p})`, open: (s) => s.slice(7, -1), openExternal: () => {}, holderName: () => 'Me',
    coworkerEvent: (event, data) => coworker.onServerEvent(event, data) })
  const coworker = createCoworker({ team, beta: () => coworkerBetaOn(loadSettings(settingsFile)), emit: (e) => events.push(e), downloadsDir: () => dir, reveal: (p) => revealed.push(p) })
  live.push({ team, store })
  return { dir, settingsFile, server, store, team, coworker, events, revealed }
}
async function connect(t: ReturnType<typeof setup>) {
  expect(await t.team.connectWithToken({ serverUrl: SERVER, token: 'session-token' })).toMatchObject({ connected: true, orgId: 'org_1' })
}
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true) }

describe('beta switch', () => {
  it('is off by default, also for a profile saved before it existed', () => {
    expect(coworkerBetaOn({})).toBe(false)
    expect(coworkerBetaOn({ coworkerBeta: 'yes' as unknown as boolean })).toBe(false)
    expect(coworkerBetaOn({ coworkerBeta: true })).toBe(true)
  })

  it('blocks startSession while off, before any request, even with a connected server that has the bot', async () => {
    const t = setup({ coworker: true })
    await connect(t)
    expect(t.coworker.availability()).toEqual({ enabled: false, serverSupported: true, connected: true, available: false })
    expect(await t.coworker.startSession({ meetingId: 'm1', meetUrl: 'https://meet.google.com/abc-defg-hij' })).toEqual({ ok: false, error: 'beta_disabled' })
    expect(await t.coworker.listSessions()).toEqual({ ok: false, error: 'beta_disabled' })
    expect(await t.coworker.stopSession('cw_1')).toEqual({ ok: false, error: 'beta_disabled' })
    expect(t.server.coworkerCalls()).toEqual([])
  })

  it('makes no request at all with the beta on but no team connected', async () => {
    const t = setup({ coworker: true, beta: true })
    t.team.start()
    expect(t.coworker.availability()).toEqual({ enabled: true, serverSupported: false, connected: false, available: false })
    expect(await t.coworker.startSession({ meetingId: 'm1', meetUrl: 'https://meet.google.com/abc-defg-hij' })).toEqual({ ok: false, error: 'not_connected' })
    expect(await t.coworker.listSessions('m1')).toEqual({ ok: false, error: 'not_connected' })
    expect(t.server.requests).toEqual([])
  })
})

describe('meet links', () => {
  it('takes only https://meet.google.com/… links', () => {
    expect(meetUrlOf('https://meet.google.com/abc-defg-hij')).toBe('https://meet.google.com/abc-defg-hij')
    expect(meetUrlOf(' https://meet.google.com/abc-defg-hij?authuser=1#x ')).toBe('https://meet.google.com/abc-defg-hij?authuser=1')
    for (const bad of ['http://meet.google.com/abc-defg-hij', 'https://meet.google.com/', 'https://meet.google.com.evil.com/abc-defg-hij', 'https://evil.com/meet.google.com/abc',
      'https://zoom.us/j/123456789', 'https://user:pw@meet.google.com/abc-defg-hij', 'https://meet.google.com:8443/abc-defg-hij', 'javascript:alert(1)', 'not a url', 42, null])
      expect(meetUrlOf(bad)).toBeNull()
  })

  it('rejects a non-Meet link before any request', async () => {
    const t = setup({ coworker: true, beta: true })
    await connect(t)
    expect(await t.coworker.startSession({ meetingId: 'm1', meetUrl: 'https://zoom.us/j/123456789' })).toEqual({ ok: false, error: 'invalid_meet_url' })
    expect(await t.coworker.startSession({ meetingId: 'm1', meetUrl: 'https://meet.google.com.evil.com/abc-defg-hij' })).toEqual({ ok: false, error: 'invalid_meet_url' })
    expect(t.server.coworkerCalls()).toEqual([])
  })
})

describe('capability handshake', () => {
  for (const flag of [undefined, false]) {
    it(`is unavailable on a server whose features.coworker is ${flag}`, async () => {
      const t = setup({ coworker: flag, beta: true })
      await connect(t)
      expect(t.team.status().server?.features.coworker).toBe(flag)
      expect(t.coworker.availability()).toEqual({ enabled: true, serverSupported: false, connected: true, available: false })
      expect(await t.coworker.startSession({ meetingId: 'm1', meetUrl: 'https://meet.google.com/abc-defg-hij' })).toEqual({ ok: false, error: 'coworker_unsupported' })
      expect(t.server.coworkerCalls()).toEqual([])
    })
  }

  it('is available only with all three: beta on, connected, features.coworker', async () => {
    const t = setup({ coworker: true })
    await connect(t)
    expect(t.coworker.availability().available).toBe(false)
    updateSettings(t.settingsFile, { coworkerBeta: true })
    expect(t.coworker.availability()).toEqual({ enabled: true, serverSupported: true, connected: true, available: true })
    await t.team.disconnect()
    expect(t.coworker.availability()).toEqual({ enabled: true, serverSupported: false, connected: false, available: false })
  })
})

describe('a session, start to stop', () => {
  it('starts only on request, takes commands, shares its screen, stops, and passes the live events on', async () => {
    const t = setup({ coworker: true, beta: true })
    await connect(t)
    await until(() => t.server.streamOpen())
    // connecting, syncing and the event stream never start a session
    expect(t.server.coworkerCalls()).toEqual([])

    const started = await t.coworker.startSession({ meetingId: 'm1', meetUrl: 'https://meet.google.com/abc-defg-hij#ignored', title: '  Standup  ' })
    // the server's 'starting' reads as 'joining' here
    expect(started).toMatchObject({ ok: true, value: { id: 'cw_1', status: 'joining', meetUrl: 'https://meet.google.com/abc-defg-hij' } })
    const post = t.server.coworkerCalls()[0]
    expect(post).toMatchObject({ method: 'POST', path: '/v1/coworker/sessions', body: { meetingId: 'm1', meetUrl: 'https://meet.google.com/abc-defg-hij', title: 'Standup' } })
    expect(post.headers).toMatchObject({ authorization: 'Bearer session-token', 'x-mb-org': 'org_1' })

    expect(await t.coworker.listSessions('m1')).toMatchObject({ ok: true, value: [{ id: 'cw_1' }] })
    expect(t.server.coworkerCalls().at(-1)!.path).toBe('/v1/coworker/sessions?meetingId=m1')
    expect((await t.coworker.listSessions('m1') as { ok: true; value: unknown[] }).value).toHaveLength(1)
    expect(await t.coworker.getSession('cw_1')).toMatchObject({ ok: true, value: { status: 'awaiting_admit', artifacts: [{ id: 'art_1', sessionId: 'cw_1', fileName: 'budget.csv', title: 'Budget' }] } })
    expect(await t.coworker.sendCommand('cw_1', 'make a spreadsheet of the budget')).toEqual({ ok: true, value: true })
    expect(t.server.coworkerCalls().at(-1)).toMatchObject({ path: '/v1/coworker/sessions/cw_1/command', body: { text: 'make a spreadsheet of the budget' } })
    expect(await t.coworker.pushTranscript('cw_1', [{ text: 'Let us check the budget', speaker: 'Ana', tsMs: 1000 }])).toEqual({ ok: true, value: true })
    expect(t.server.coworkerCalls().at(-1)!.body).toEqual({ chunks: [{ text: 'Let us check the budget', speaker: 'Ana', tsMs: 1000 }] })
    expect(await t.coworker.setScreenShare('cw_1', true)).toMatchObject({ ok: true, value: { status: 'active', screenSharing: true } })
    expect(await t.coworker.stopSession('cw_1')).toMatchObject({ ok: true, value: { status: 'stopping', screenSharing: false } })
    expect(await t.coworker.getSession('nope')).toEqual({ ok: false, error: 'not_found' })

    // the server's live events, as they come (bare or wrapped), and nothing that isn't one
    t.server.send('coworker.updated', { session: session({ status: 'failed', activity: [{ at: '2026-12-18T09:05:00.000Z', kind: 'spec', text: 'Wrote a spec' }] }) })
    t.server.send('coworker.updated', { session: { id: 'cw_1', status: 'bogus' } })
    t.server.send('coworker.artifact', { sessionId: 'cw_1', meetingId: 'm1', artifact: { id: 'art_1', orgId: 'org_1', sessionId: 'cw_1', meetingId: 'm1', kind: 'table', title: 'Budget',
      fileName: 'budget.csv', mimeType: 'text/csv', sizeBytes: 8, createdAt: '2026-12-18T09:06:00.000Z' } })
    await until(() => t.events.length >= 2)
    expect(t.events).toEqual([
      { type: 'coworker.updated', session: expect.objectContaining({ id: 'cw_1', status: 'error', activity: [{ id: 'cw_1:0', at: '2026-12-18T09:05:00.000Z', kind: 'spec', text: 'Wrote a spec' }] }) },
      { type: 'coworker.artifact', sessionId: 'cw_1', artifact: { id: 'art_1', sessionId: 'cw_1', fileName: 'budget.csv', mimeType: 'text/csv', sizeBytes: 8, createdAt: '2026-12-18T09:06:00.000Z', title: 'Budget' } },
    ])

    // saved to Downloads next to an existing file of the same name, never over it, and shown
    writeFileSync(join(t.dir, 'budget.csv'), 'mine')
    const saved = await t.coworker.saveArtifact('cw_1', 'art_1', '../../budget.csv')
    expect(saved).toEqual({ ok: true, value: { path: join(t.dir, 'budget (1).csv') } })
    expect(readFileSync(join(t.dir, 'budget (1).csv'), 'utf8')).toBe('a,b\n1,2\n')
    expect(readFileSync(join(t.dir, 'budget.csv'), 'utf8')).toBe('mine')
    expect(t.revealed).toEqual([join(t.dir, 'budget (1).csv')])

    // beta switched off: the stream's events stop reaching the window, and calls stop
    updateSettings(t.settingsFile, { coworkerBeta: undefined })
    const before = t.events.length, calls = t.server.coworkerCalls().length
    t.server.send('coworker.updated', session({ status: 'stopped' }))
    t.server.send('lease.updated', { state: 'released' })
    await new Promise((r) => setTimeout(r, 50))
    expect(t.events.length).toBe(before)
    expect(await t.coworker.sendCommand('cw_1', 'hi')).toEqual({ ok: false, error: 'beta_disabled' })
    expect(t.server.coworkerCalls().length).toBe(calls)
  })
})

describe('safety gate, pause and resume', () => {
  const GATE = { id: 'ap1', action: 'Send the summary email', reason: 'Leaves the company', risk: 'high', requestedAt: '2026-12-18T09:03:00.000Z' }

  it('approves or denies the pending question, pauses and resumes, each in one request', async () => {
    const t = setup({ coworker: true, beta: true })
    await connect(t)
    t.server.set({ status: 'awaiting_approval', pendingApproval: GATE })
    expect(await t.coworker.getSession('cw_1')).toMatchObject({ ok: true, value: { pendingApproval: GATE } })

    expect(await t.coworker.approve('cw_1', 'other', 'approve')).toEqual({ ok: false, error: 'approval_not_pending' })
    // the server's 'working' reads as 'active' here
    expect(await t.coworker.approve('cw_1', 'ap1', 'approve')).toMatchObject({ ok: true, value: { status: 'active', pendingApproval: null } })
    expect(t.server.coworkerCalls().at(-1)).toMatchObject({ method: 'POST', path: '/v1/coworker/sessions/cw_1/approve', body: { approvalId: 'ap1', decision: 'approve' },
      headers: { authorization: 'Bearer session-token', 'x-mb-org': 'org_1' } })

    t.server.set({ status: 'awaiting_approval', pendingApproval: { ...GATE, id: 'ap2' } })
    expect(await t.coworker.approve('cw_1', 'ap2', 'deny', 'Not now')).toMatchObject({ ok: true, value: { status: 'active', pendingApproval: null } })
    expect(t.server.coworkerCalls().at(-1)!.body).toEqual({ approvalId: 'ap2', decision: 'deny', reason: 'Not now' })

    expect(await t.coworker.pause('cw_1')).toMatchObject({ ok: true, value: { status: 'paused' } })
    expect(t.server.coworkerCalls().at(-1)).toMatchObject({ method: 'POST', path: '/v1/coworker/sessions/cw_1/pause', body: {} })
    expect(await t.coworker.resume('cw_1')).toMatchObject({ ok: true, value: { status: 'active' } })
    expect(t.server.coworkerCalls().at(-1)).toMatchObject({ method: 'POST', path: '/v1/coworker/sessions/cw_1/resume', body: {} })
  })

  it('sends nothing with the beta off', async () => {
    const t = setup({ coworker: true })
    await connect(t)
    expect(await t.coworker.approve('cw_1', 'ap1', 'approve')).toEqual({ ok: false, error: 'beta_disabled' })
    expect(await t.coworker.pause('cw_1')).toEqual({ ok: false, error: 'beta_disabled' })
    expect(await t.coworker.resume('cw_1')).toEqual({ ok: false, error: 'beta_disabled' })
    expect(t.server.coworkerCalls()).toEqual([])
  })

  it('reads the Freefall statuses and the approval, and drops a malformed one', () => {
    const base = { id: 'cw_1', meetUrl: 'https://meet.google.com/abc-defg-hij' }
    expect(parseSession({ ...base, status: 'in_meeting' })?.status).toBe('active')
    expect(parseSession({ ...base, status: 'working' })?.status).toBe('active')
    expect(parseSession({ ...base, status: 'left' })?.status).toBe('stopped')
    expect(parseSession({ ...base, status: 'paused' })?.status).toBe('paused')
    expect(parseSession({ ...base, status: 'awaiting_approval', pendingApproval: GATE })).toMatchObject({ status: 'awaiting_approval', pendingApproval: GATE })
    expect(parseSession({ ...base, status: 'awaiting_approval', pendingApproval: { ...GATE, risk: 'extreme' } })?.pendingApproval).toBeNull()
    expect(parseSession({ ...base, status: 'active' })).not.toHaveProperty('pendingApproval')
  })
})

describe('file names', () => {
  it('keeps artifacts inside Downloads', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('..\\..\\evil.xlsx')).toBe('evil.xlsx')
    expect(safeFileName('.hidden')).toBe('hidden')
    expect(safeFileName('')).toBe('artifact')
    expect(safeFileName('a:b*c?.md')).toBe('abc.md')
    expect(existsSync(join(tmpdir(), 'passwd'))).toBe(false)
  })
})
