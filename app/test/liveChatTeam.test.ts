import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLiveChat, type LiveChatDeps } from '../src/main/liveChat/engine'
import { openStore, type Store } from '../src/main/store'
import type { Fetch } from '../src/main/teamSync/client'
import { createTeamSync, type TeamSync } from '../src/main/teamSync/engine'

const SECRET = 'Untergrenze-vierzigtausend-geheim', SERVER = 'https://team.example.com'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const until = async (what: () => unknown) => { for (let i = 0; i < 300; i++) { if (what()) return; await new Promise((r) => setTimeout(r, 10)) } throw new Error(`never: ${String(what)}`) }
const cleanup: Array<() => void> = []
afterEach(() => { cleanup.splice(0).reverse().forEach((f) => f()) })

/** the real team sync and database, with the chat beside them as index.ts wires it */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-livechat-'))
  const store: Store = openStore(join(dir, 'yogurt.db'))
  const paths: string[] = [], s = { on: false, refuse: false, sse: null as ReadableStreamDefaultController<Uint8Array> | null, recording: null as ReturnType<LiveChatDeps['recording']> }
  const at = '2026-12-23T14:00:00.000Z'
  const room = { id: 'r1', rev: 1, meetingId: 'm', occurrence: null, title: 'T', state: 'active', recording: 'recording', startedAt: at, host: { userId: 'u_me', name: 'Me' }, participantCount: 1, access: 'member',
    member: { joinedAt: at, isHost: true, hostEpoch: 1, hostDeviceId: 'mac', participants: [{ userId: 'u_me', name: 'Me', isHost: true, connection: 'online', joinedAt: at }], invitees: [], code: null, handover: null, lastReadSeq: 0, unread: { count: 0, mentions: 0 } } }
  const fetch: Fetch = async (url, init = {}) => {
    const u = new URL(url), key = `${init.method ?? 'GET'} ${u.pathname}`
    paths.push(u.pathname + u.search)
    if (key === 'GET /v1/server/info') return json({ app: 'x', version: '1', mode: 'self-hosted', features: { liveChat: true, recordingLeases: false }, auth: { pkce: true, providers: [] }, liveChat: { apiVersion: 1, timing: { heartbeatMs: 15000, disconnectGraceMs: 60000 }, limits: { maxTextLength: 4000, maxFileBytes: 1000, maxFilesPerMessage: 10, maxTitleLength: 200 } } })
    if (key === 'GET /api/auth/get-session') return json({ user: { id: 'u_me', email: 'me@example.com', name: 'Me' } })
    if (key === 'GET /v1/orgs') return json({ orgs: [{ id: 'o1', name: 'T', slug: 't', createdAt: at }] })
    if (key === 'GET /v1/sync/pull') return json({ epoch: 'e', cursor: 0, serverTime: '', changes: [], more: false })
    if (key === 'POST /v1/sync/push') return json({ results: [], serverTime: '' })
    if (key === 'GET /v1/leases/active') return json({ leases: [] })
    if (key === 'GET /v1/events') return s.refuse ? json({ error: 'unauthenticated' }, 401) : new Response(new ReadableStream<Uint8Array>({ start(c) {
      s.sse = c
      init.signal?.addEventListener('abort', () => { try { c.error(new Error('aborted')) } catch { /* closed */ } })
      c.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'))
    } }))
    if (key === 'GET /v1/chat/rooms') return json({ rooms: [], serverTime: new Date().toISOString() })
    if (u.pathname.endsWith('/heartbeat')) return json({ ok: true, rev: 1 })
    if (u.pathname.endsWith('/messages')) return json({ messages: [], hasMore: false, rev: 1 })
    if (u.pathname === '/v1/chat/saved') return json({ items: [{ id: 's1', roomId: 'r1', kind: 'note', version: 1, text: `${SECRET}-notiz`, createdBy: { userId: 'u_me', name: 'Me' }, createdAt: at, updatedAt: at, source: null, attachments: [], task: null }], rooms: [] })
    return json({ room })
  }
  const team: TeamSync = createTeamSync({ store, fetch, seal: (p) => p, open: (x) => x, openExternal: () => {}, emit: (e) => { if (e.type === 'status') chat.sessionChanged() } })
  const chat = createLiveChat({
    session: () => team.session(), stream: (to) => team.chatStream(to), supported: true, enabled: () => s.on, setEnabled: (on) => { s.on = on }, deviceId: () => 'mac', recording: () => s.recording, lease: (id) => team.heldLease(id), adoptLease: () => {},
    recordedElsewhere: (id) => team.recordedElsewhere(id), eventId: (k) => team.eventOf(k), canRecord: () => true, microphone: async () => true, startRecording: async () => null, pauseRecording: () => true, stopRecording: () => {}, renameMeeting: () => {}, keepRoom: () => {}, keptRoom: () => null, keepHosted: () => {}, hostedHere: () => null,
    shield: { start() {}, stop() {}, state: () => ({ shield: 'clear', reason: null }) }, protectMain: () => true, mainProtected: () => false, mainFocused: () => true, window: { open() {}, close() {}, isOpen: () => false, isFocused: () => false, isProtected: () => true },
    attendance: { start() {}, stop() {} }, notify() {}, clearNotices() {}, qr: (x) => x, readFile: async () => new Uint8Array(), changed() {},
  })
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close(), () => team.stop(), () => { void chat.setEnabled(false) })
  chat.start()
  await team.connectWithToken({ serverUrl: SERVER, token: 'session' })
  await until(() => team.status().live)
  return { dir, store, team, chat, s, paths, streams: () => paths.filter((p) => p.startsWith('/v1/events')) }
}

describe('live chat beside team sync', () => {
  it('shares the one event stream, and asks for chat events only while it is on', async () => {
    const { chat, streams, paths, team } = await setup()
    expect(streams()).toEqual(['/v1/events'])
    expect(paths.filter((p) => p.includes('chat'))).toEqual([])
    await chat.setEnabled(true)
    await until(() => streams().length === 2 && team.status().live)
    expect(streams()[1]).toBe('/v1/events?chat=1')
    await chat.setEnabled(false)
    await until(() => streams().length === 3 && team.status().live)
    expect(streams()[2]).toBe('/v1/events')
  })

  it('a stream the server refuses signs the chat out too', async () => {
    const { chat, s, team } = await setup()
    await chat.setEnabled(true)
    await until(() => team.status().live)
    s.refuse = true
    s.sse!.error(new Error('cut'))
    await until(() => chat.state().availability === 'signed-out')
    expect(team.session()).toBeNull()
  })

  it('nothing said or kept in it reaches the database, a backup copy of it, search, or the sync queue', async () => {
    const { chat, s, store, team, dir } = await setup()
    await chat.setEnabled(true)
    await until(() => team.status().live && chat.state().availability === 'ready')
    await chat.setSidebarOpen(true, true)
    const m = store.createMeeting({ title: 'Runde', startedAt: Date.now(), endedAt: null, eventId: null, app: null, attendees: [], state: 'recording' })
    s.recording = { id: m.id, title: 'Runde', paused: false, shared: false, attendees: [] }
    expect((await chat.invite(['u2'])).ok).toBe(true)
    s.sse!.enqueue(new TextEncoder().encode(`event: chat.message.created\ndata: ${JSON.stringify({ roomId: 'r1', rev: 3, message: { id: 'x', roomId: 'r1', seq: 1, clientId: null, author: { userId: 'u2', name: 'Max' }, text: SECRET, sentAt: new Date().toISOString(), replyTo: null, mentions: [], attachments: [], reactions: [], pinnedItemId: null } })}\n\n`))
    await until(() => chat.state().room?.messages.length === 1 && chat.state().room?.saved.length === 1)
    await team.syncNow()
    store.db.exec(`VACUUM INTO '${join(dir, 'copy.db')}'`)
    expect(readFileSync(join(dir, 'copy.db')).includes(SECRET)).toBe(false)
    // the check itself finds what is there
    store.setNotes(m.id, { mine: SECRET })
    store.db.exec(`VACUUM INTO '${join(dir, 'copy2.db')}'`)
    expect(readFileSync(join(dir, 'copy2.db')).includes(SECRET)).toBe(true)
  })

  it('matches a live meeting to this Mac’s calendar by UID and original start only', async () => {
    const { store, team } = await setup()
    const start = Date.parse('2026-12-23T14:00:00Z')
    store.db.exec('CREATE TABLE IF NOT EXISTS google_calendar_events (calendar_id TEXT, event_id TEXT, ical_uid TEXT, recurrence_start_utc INTEGER, title TEXT, start_at INTEGER, end_at INTEGER)')
    store.db.prepare('INSERT INTO google_calendar_events (calendar_id, event_id, ical_uid, recurrence_start_utc, title, start_at, end_at) VALUES (?,?,?,?,?,?,?)').run('cal', 'ev1', 'uid@google.com', start, 'Runde', start + 3600_000, start + 7200_000)
    expect(team.eventOf({ icalUid: 'uid@google.com', recurrenceStartUtc: '2026-12-23T15:00:00.000+01:00' })).toBe('google:cal/ev1')
    expect(team.eventOf({ icalUid: 'uid@google.com', recurrenceStartUtc: '2026-12-23T15:00:00.000Z' })).toBeNull()
    expect(team.eventOf({ icalUid: 'other', recurrenceStartUtc: '2026-12-23T14:00:00.000Z' })).toBeNull()
  })
})
