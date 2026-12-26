import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { membersInCall, membersInvited, createOwnAttendance, LEFT_MS } from '../src/main/liveChat/attendance'
import { joinCode, type WireRoom } from '../src/main/liveChat/client'
import { createPresentation, FRESH_MS, type ScreenLine } from '../src/main/liveChat/presentation'
import type { WatchLine } from '../src/main/callNames'
import type { Fetch } from '../src/main/teamSync/client'
import { cutBody, fakeTimers, FOREIGN, FOREIGN_YES, mac, turns, until, UNREADABLE, type Mac } from './helpers/liveChat'

const SECRET = 'Untergrenze-40k-geheim'
const MEMBERS = [{ userId: 'u1', name: 'Nico Schmidt', email: 'nico@team.example' }, { userId: 'u2', name: 'Max Muster', email: 'max@team.example' }]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** answers like the server where a test needs no more than that; test/liveChatServer.test.ts runs the real one */
function fakeServer(o: { liveChat?: boolean } = {}) {
  const live = { room: null as WireRoom | null, fail: {} as Record<string, () => Response>, listed: [] as WireRoom[] }
  const room = (over: Partial<WireRoom> = {}, member: Partial<NonNullable<WireRoom['member']>> = {}): WireRoom => ({
    id: 'r1', rev: 1, meetingId: 'm1', occurrence: null, title: 'Titel', state: 'active', recording: 'recording', startedAt: new Date().toISOString(), host: { userId: 'u1', name: 'Nico Schmidt' }, participantCount: 1, access: 'member',
    member: { joinedAt: new Date().toISOString(), isHost: true, hostEpoch: 1, hostDeviceId: 'mac-Nico', participants: MEMBERS.map((m) => ({ userId: m.userId, name: m.name, isHost: m.userId === 'u1', connection: 'online' as const, joinedAt: '' })),
      invitees: [], code: null, handover: null, lastReadSeq: 0, unread: { count: 0, mentions: 0 }, ...member }, ...over })
  const fetch: Fetch = async (url, init) => {
    const path = new URL(url).pathname, key = `${init?.method ?? 'GET'} ${path}`
    if (live.fail[key]) return live.fail[key]()
    if (path === '/v1/server/info') return json({ features: { liveChat: o.liveChat ?? true }, liveChat: o.liveChat === false ? null : { apiVersion: 1, timing: { heartbeatMs: 15000, disconnectGraceMs: 60000 }, limits: { maxTextLength: 4000, maxFileBytes: 1000, maxFilesPerMessage: 10, maxTitleLength: 200 } } })
    if (path === '/v1/orgs/members') return json({ members: MEMBERS })
    if (path === '/v1/events') return new Response(new ReadableStream({ start(c) { init?.signal?.addEventListener('abort', () => { try { c.error(new Error('aborted')) } catch { /* closed */ } }) } }))
    if (key === 'GET /v1/chat/rooms') return json({ rooms: live.listed, serverTime: new Date().toISOString() })
    if (key === 'POST /v1/chat/rooms') { live.room = room({ title: JSON.parse(String(init!.body)).title }); return json({ room: live.room }, 201) }
    if (path.endsWith('/messages') && init?.method === 'GET') return json({ messages: [], hasMore: false, rev: 1 })
    if (path === '/v1/chat/saved') return json({ items: [], rooms: [] })
    if (path.endsWith('/heartbeat')) return json({ ok: true, rev: 1 })
    if (path.endsWith('/join')) return json({ room: room({}, { isHost: false, hostDeviceId: null }) })
    if (path.endsWith('/stop') || path.endsWith('/leave') || path.endsWith('/read')) return json({ ok: true })
    return json({ room: live.room })
  }
  return { fetch, live, room }
}
const message = (seq: number, over: object = {}) => ({ id: `msg${seq}`, roomId: 'r1', seq, clientId: null, author: { userId: 'u2', name: 'Max Muster' }, text: SECRET, sentAt: new Date().toISOString(), replyTo: null, mentions: [], attachments: [], reactions: [], pinnedItemId: null, ...over })

let open: Mac[] = []
const nico = (server: ReturnType<typeof fakeServer>, o: { enabled?: boolean } = {}) => { const m = mac({ fetch: server.fetch, user: { id: 'u1', name: 'Nico' }, org: 'o1', ...o }); open.push(m); return m }
const ready = async (m: Mac) => { m.chat.start(); await until(() => m.chat.state().availability === 'ready' && m.requests.some((r) => r.path === '/v1/chat/rooms')); await turns() }
const event = (m: Mac, name: string, data: object) => m.s.stream!({ event: name, data: JSON.stringify({ roomId: 'r1', rev: 5, ...data }) })
beforeEach(() => { fakeTimers() })
afterEach(() => { for (const m of open.splice(0)) { m.s.stream = null; m.s.abort?.abort() } vi.useRealTimers(); vi.restoreAllMocks() })

describe('switched off', () => {
  it('asks nothing, starts nothing and opens nothing, whatever happens around it', async () => {
    const m = nico(fakeServer(), { enabled: false })
    const timers = vi.getTimerCount()
    m.chat.start()
    m.chat.sessionChanged(); m.chat.shieldChanged(); m.chat.looked()
    m.record('m1', 'Privat', ['max@team.example'])
    m.chat.people('m1', ['Max Muster'])
    m.chat.recordingChanged()
    await m.chat.setSidebarOpen(true, true); await m.chat.setSavedOpen(true)
    for (const r of [m.chat.join({ code: '123456' }), m.chat.showCode(), m.chat.invite(['u2']), m.chat.send({ text: 'x' }), m.chat.savedFor('m1'), m.chat.savedMeetings(), m.chat.detach(), m.chat.teamMembers()]) expect(await r).toEqual({ ok: false, error: 'disabled' })
    m.stop()
    await turns()
    expect(m.requests).toEqual([])
    expect(m.s).toMatchObject({ stream: null, shieldOn: false, mainProtected: false, windowOpen: false, notices: [], log: [] })
    expect(vi.getTimerCount()).toBe(timers)
    expect(m.chat.state()).toMatchObject({ enabled: false, availability: 'off', room: null, canHost: false })
  })
  it('a server without the feature gets no chat request and no chat stream', async () => {
    const m = nico(fakeServer({ liveChat: false }))
    m.chat.start()
    await until(() => m.chat.state().availability === 'unsupported')
    m.record('m1', 'Privat', ['max@team.example'])
    await turns()
    expect(m.requests.map((r) => r.path)).toEqual(['/v1/server/info'])
    expect(m.s.stream).toBeNull()
  })
})

describe('a recording stays unknown to the server', () => {
  it('without guests, with only outsiders, and when a colleague already records the event', async () => {
    const m = nico(fakeServer())
    await ready(m)
    const before = m.chats().length
    m.record('m1', 'Privat'); await turns(); m.stop()
    m.record('m2', 'Kunde', ['eva@customer.example']); await turns(); m.stop()
    m.s.elsewhere = true
    m.record('m3', 'Doppelt', ['max@team.example']); await turns()
    expect(m.chats().slice(before)).toEqual([])
    expect(JSON.stringify(m.requests)).not.toMatch(/customer|Privat|Kunde|Doppelt/)
  })
  it('until a member is seen in the call, or a code is asked for', async () => {
    const m = nico(fakeServer())
    await ready(m)
    m.record('m1', 'Spontan')
    m.chat.people('m1', ['Max', 'Eva Extern']); await turns()
    expect(m.chat.state()).toMatchObject({ room: null, canHost: true })
    m.chat.people('m1', ['max muster'])
    await until(() => m.chat.state().room)
    expect(JSON.parse(m.requests.find((r) => r.method === 'POST')!.body)).toEqual({ meetingId: 'm1', title: 'Spontan', deviceId: 'mac-Nico', inviteeUserIds: ['u2'], withCode: false })
  })
  it('stopped while the room was being made: the room is stopped too, and never opens', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    let answer!: (r: Response) => void
    const inner = server.fetch
    m.record('m1', 'Kurz')
    const wait = new Promise<Response>((r) => { answer = r })
    server.live.fail['POST /v1/chat/rooms'] = () => wait as unknown as Response
    const asked = m.chat.invite(['u2'])
    await until(() => m.requests.some((r) => r.method === 'POST'))
    m.stop()
    delete server.live.fail['POST /v1/chat/rooms']
    answer(await inner('https://mb.example.com/v1/chat/rooms', { method: 'POST', body: '{"title":"Kurz"}' }))
    expect(await asked).toEqual({ ok: false, error: 'no_recording' })
    await until(() => m.requests.some((r) => r.path.endsWith('/stop')))
    expect(m.chat.state().room).toBeNull()
  })
})

describe('a “Local only” meeting', () => {
  it('stays unknown to the server with a teammate among its guests and in the call, until the person invites or shows a code', async () => {
    const m = nico(fakeServer())
    await ready(m)
    const before = m.chats().length
    m.record('m1', 'Nur lokal', ['max@team.example'], false)
    m.chat.people('m1', ['Max Muster']); m.chat.recordingChanged()
    await turns()
    expect(m.chats().slice(before)).toEqual([])
    expect(JSON.stringify(m.requests)).not.toContain('Nur lokal')
    expect(m.chat.state()).toMatchObject({ room: null, canHost: true })
    await m.chat.showCode()
    expect(JSON.parse(m.requests.find((r) => r.method === 'POST')!.body)).toMatchObject({ title: 'Nur lokal', inviteeUserIds: [], withCode: true })
    // a room made by hand brings nobody else in by itself either
    m.chat.people('m1', ['Max Muster']); m.chat.recordingChanged()
    await turns()
    expect(m.requests.some((r) => r.path.endsWith('/invitees'))).toBe(false)
  })
  it('shared with the team while it records: its guests are looked at then', async () => {
    const m = nico(fakeServer())
    await ready(m)
    m.record('m1', 'Erst lokal', ['max@team.example'], false)
    await turns()
    m.s.recording!.shared = true; m.chat.recordingChanged()
    await until(() => m.chat.state().room)
  })
})

it('a system that can’t tell whether it is captured asks nothing and makes no room', async () => {
  const m = mac({ fetch: fakeServer().fetch, user: { id: 'u1', name: 'Nico' }, org: 'o1', supported: false })
  open.push(m)
  m.chat.start()
  m.record('m1', 'Titel', ['max@team.example']); m.chat.people('m1', ['Max Muster'])
  expect((await m.chat.invite(['u2'])).ok).toBe(false)
  expect((await m.chat.join({ roomId: 'r1' })).ok).toBe(false)
  await turns()
  expect(m.requests).toEqual([])
  expect(m.chat.state()).toMatchObject({ availability: 'unsupported', canHost: false, room: null })
})

describe('the server gives this Mac the recording, and it doesn’t start', () => {
  const CLAIM = 'POST /v1/chat/rooms/r1/host/claim', ROOM = 'GET /v1/chat/rooms/r1', BEAT = 'POST /v1/chat/rooms/r1/heartbeat'
  const lost = (): Response => { throw new Error('cut') }
  const offered = async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    await m.chat.join({ roomId: 'r1' }); await turns()
    const base = server.room({ rev: 6, state: 'handover', host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null,
      handover: { kind: 'host_lost', hostLostAt: new Date(Date.now() - 60_000).toISOString(), offeredTo: { userId: 'u1', name: 'Nico Schmidt' }, offerExpiresAt: new Date(Date.now() + 30_000).toISOString(), openToAll: false, deadlineAt: null } })
    event(m, 'chat.room.updated', { rev: 6, room: base })
    const mine = server.room({ rev: 7, host: { userId: 'u1', name: 'Nico Schmidt' } }, { hostEpoch: 2 })
    const beats = () => m.requests.filter((r) => r.path.endsWith('/heartbeat'))
    return { server, m, mine, beats }
  }
  it('its answer was lost: the room says so, a heartbeat as host confirms it, and the same press records', async () => {
    const { server, m, mine, beats } = await offered()
    server.live.fail[CLAIM] = () => { server.live.room = mine; return lost() }
    const before = beats().length
    expect(await m.chat.acceptTakeover()).toMatchObject({ ok: true, value: { meetingId: 'taken-1', gap: { from: expect.any(Number), to: expect.any(Number) } } })
    expect(m.s.log).toEqual(['microphone', 'start Titel'])
    expect(JSON.parse(beats()[before].body)).toMatchObject({ hostEpoch: 2 })
    expect(m.chat.state()).toMatchObject({ takeover: null, room: { host: true } })
  })
  it.each(UNREADABLE)('its yes arrived %s: the room is asked, and the same press records once', async (_how, broken) => {
    const { server, m, mine, beats } = await offered()
    server.live.fail[CLAIM] = () => { server.live.room = mine; return broken(200) }
    const before = beats().length
    expect(await m.chat.acceptTakeover()).toMatchObject({ ok: true, value: { meetingId: 'taken-1' } })
    expect(m.s.log).toEqual(['microphone', 'start Titel'])
    expect(JSON.parse(beats()[before].body)).toMatchObject({ hostEpoch: 2 })
  })
  it.each(UNREADABLE)('its yes arrived %s and then nothing more: nothing is recorded here', async (_how, broken) => {
    const { server, m } = await offered()
    server.live.fail[CLAIM] = () => { server.live.fail[ROOM] = lost; return broken(200) }
    const pressed = m.chat.acceptTakeover()
    for (let i = 0; i < 4; i++) { await turns(); await vi.advanceTimersByTimeAsync(2_000) }
    expect(await pressed).toEqual({ ok: false, error: 'network' })
    expect(m.s.log).toEqual(['microphone'])
  })
  it('found out only later: the microphone stays off, this Mac goes silent so another can be asked, and the button still works', async () => {
    const { server, m, mine, beats } = await offered()
    server.live.fail[CLAIM] = lost; server.live.fail[ROOM] = lost
    const pressed = m.chat.acceptTakeover()
    for (let i = 0; i < 4; i++) { await turns(); await vi.advanceTimersByTimeAsync(2_000) }
    expect(await pressed).toEqual({ ok: false, error: 'network' })
    delete server.live.fail[ROOM]
    server.live.room = mine
    server.live.fail[BEAT] = () => json({ ok: true, rev: 7 })
    await vi.advanceTimersByTimeAsync(15_000); await turns()
    expect(m.chat.state()).toMatchObject({ room: null, takeover: { kind: 'own', expiresAt: null } })
    const quiet = beats().length
    await vi.advanceTimersByTimeAsync(120_000); await turns()
    expect(beats().length).toBe(quiet)
    expect(m.s.log).toEqual(['microphone'])
    const claims = m.requests.filter((r) => r.path.endsWith('/claim')).length
    expect((await m.chat.acceptTakeover()).ok).toBe(true)
    expect(m.requests.filter((r) => r.path.endsWith('/claim')).length).toBe(claims)
    expect(m.s.log).toEqual(['microphone', 'microphone', 'start Titel'])
  })
  it('the recorder fails: the others see it paused, no heartbeat keeps the role, and it can be tried again', async () => {
    const { server, m, mine, beats } = await offered()
    server.live.fail[CLAIM] = () => { server.live.room = mine; return json({ room: mine, recordingGap: null }) }
    m.s.starts = false
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'failed' })
    await turns()
    expect(m.requests.filter((r) => r.path.endsWith('/recording')).map((r) => JSON.parse(r.body))).toEqual([{ deviceId: 'mac-Nico', hostEpoch: 2, recording: 'paused' }])
    const quiet = beats().length
    await vi.advanceTimersByTimeAsync(60_000); await turns()
    expect(beats().length).toBe(quiet)
    expect(m.chat.state()).toMatchObject({ room: null, takeover: { kind: 'own' } })
    m.s.starts = true
    expect((await m.chat.acceptTakeover()).ok).toBe(true)
    expect(m.s.recording).toMatchObject({ id: 'taken-1' })
  })
  it('someone else got it, and is gone too: the next claim counts the gap from then, not from the first one', async () => {
    const { server, m } = await offered(), at = (s: number) => new Date(Date.now() - s * 1000).toISOString()
    server.live.fail[CLAIM] = lost; server.live.fail[ROOM] = lost
    const pressed = m.chat.acceptTakeover()
    for (let i = 0; i < 4; i++) { await turns(); await vi.advanceTimersByTimeAsync(2_000) }
    expect(await pressed).toEqual({ ok: false, error: 'network' })
    const theirs = { host: { userId: 'u2', name: 'Max Muster' } }
    event(m, 'chat.room.updated', { rev: 7, room: server.room({ rev: 7, ...theirs }, { isHost: false, hostDeviceId: null, hostEpoch: 2 }) })
    const since = at(10)
    event(m, 'chat.room.updated', { rev: 8, room: server.room({ rev: 8, state: 'handover', ...theirs }, { isHost: false, hostDeviceId: null, hostEpoch: 2,
      handover: { kind: 'host_lost', hostLostAt: since, offeredTo: { userId: 'u1', name: 'Nico Schmidt' }, offerExpiresAt: at(-30), openToAll: false, deadlineAt: null } }) })
    delete server.live.fail[ROOM]
    server.live.fail[CLAIM] = () => { server.live.room = server.room({ rev: 9 }, { hostEpoch: 3 }); return lost() }
    const r = await m.chat.acceptTakeover()
    expect(r.ok && r.value.gap?.from).toBe(Date.parse(since))
  })
  it('someone else got it: nothing is recorded', async () => {
    const { server, m } = await offered()
    server.live.fail[CLAIM] = () => { server.live.room = server.room({ rev: 8, host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null }); return lost() }
    expect((await m.chat.acceptTakeover()).ok).toBe(false)
    await turns()
    expect(m.s.log).toEqual(['microphone'])
    expect(m.chat.state().takeover).toBeNull()
  })
  it('a room whose making was never answered is taken on only after one more yes', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    server.live.fail['POST /v1/chat/rooms'] = lost
    m.record('m1', 'Titel', ['max@team.example']); await turns()
    expect(m.chat.state().room).toBeNull()
    server.live.listed = [server.room()]
    server.live.fail[BEAT] = lost
    m.s.stream!({ event: 'ready', data: '{}' }); await turns()
    expect(m.chat.state().room).toBeNull()
    delete server.live.fail[BEAT]
    m.s.stream!({ event: 'ready', data: '{}' })
    await until(() => m.chat.state().room?.host)
    expect(JSON.parse(m.requests.filter((r) => r.path.endsWith('/heartbeat')).at(-1)!.body)).toMatchObject({ hostEpoch: 1 })
  })
})

describe('taking a recording over', () => {
  const offer = (server: ReturnType<typeof fakeServer>) => server.room({ rev: 6, state: 'handover' }, { isHost: false, hostDeviceId: null,
    handover: { kind: 'host_lost', hostLostAt: null, offeredTo: { userId: 'u1', name: 'Nico Schmidt' }, offerExpiresAt: new Date(Date.now() + 30_000).toISOString(), openToAll: false, deadlineAt: null } })
  it('an offer by itself touches neither the microphone nor the recording; no, a claimed offer or a refused microphone doesn’t either', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    await m.chat.join({ roomId: 'r1' })
    event(m, 'chat.room.updated', { room: { ...offer(server), host: { userId: 'u2', name: 'Max Muster' } } })
    event(m, 'chat.host.offered', { kind: 'host_lost', offerExpiresAt: '' })
    await turns()
    expect(m.chat.state().takeover).toMatchObject({ kind: 'host_lost' })
    expect(m.s.log).toEqual([])
    m.s.mic = false
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'microphone' })
    m.s.mic = true
    server.live.fail['POST /v1/chat/rooms/r1/host/claim'] = () => json({ error: 'claim_not_available' }, 409)
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'taken' })
    expect(m.s.log).toEqual(['microphone', 'microphone'])
    expect(m.s.recording).toBeNull()
  })
  it('a recording of its own is never paused, stopped or replaced by someone else’s meeting', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    await m.chat.join({ roomId: 'r1' })
    m.record('own', 'Eigene')
    event(m, 'chat.room.updated', { room: { ...offer(server), host: { userId: 'u2', name: 'Max Muster' } } })
    expect(m.chat.state().takeover).toBeNull()
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'recording_here' })
    event(m, 'chat.access.lost', { reason: 'removed', rejoin: 'code' })
    await turns()
    expect(m.s.log).toEqual([])
    expect(m.s.recording).toMatchObject({ id: 'own', paused: false })
  })
  it('“not the host” with a successor: the microphone stops at once and what was recorded is saved', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    m.record('m1', 'Titel', ['max@team.example'])
    await until(() => m.chat.state().room?.host)
    server.live.room = server.room({ rev: 9, host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostEpoch: 2, hostDeviceId: null })
    server.live.fail['POST /v1/chat/rooms/r1/heartbeat'] = () => json({ error: 'not_host', host: { userId: 'u2', name: 'Max Muster' } }, 409)
    await vi.advanceTimersByTimeAsync(15_000)
    await until(() => !m.s.recording)
    expect(m.s.log).toEqual(['pause m1', 'stop m1'])
    expect(m.requests.some((r) => r.path.endsWith('/stop'))).toBe(false)
    expect(m.chat.state()).toMatchObject({ takeover: null, heldRecording: null, room: { host: false } })
  })
  it('a pause that fails stops the recording instead of leaving the microphone on', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    m.record('m1', 'Titel', ['max@team.example'])
    await until(() => m.chat.state().room?.host)
    m.s.pauses = false
    server.live.fail['POST /v1/chat/rooms/r1/heartbeat'] = () => json({ error: 'not_host' }, 409)
    await vi.advanceTimersByTimeAsync(15_000)
    await until(() => !m.s.recording)
  })
})

describe('a host without an answer for a minute', () => {
  /** both clocks by hand; sleeping moves only the wall clock, as if the other stood still */
  const idle = async () => {
    const server = fakeServer(), clock = { mono: 0, wall: Date.now() }
    const m = mac({ fetch: server.fetch, user: { id: 'u1', name: 'Nico' }, org: 'o1', now: () => clock.wall, mono: () => clock.mono })
    open.push(m)
    await ready(m)
    const pass = async (ms: number) => { for (let left = ms; left > 0; left -= 1000) { clock.mono += 1000; clock.wall += 1000; await vi.advanceTimersByTimeAsync(1000); await turns(4) } }
    const beats = 'POST /v1/chat/rooms/r1/heartbeat'
    return { server, m, clock, pass, down: () => { server.live.fail[beats] = () => { throw new Error('offline') } }, up: () => { delete server.live.fail[beats] }, answer: (r: () => Response) => { server.live.fail[beats] = r }, beats }
  }
  const hosting = async () => {
    const x = await idle()
    x.m.record('m1', 'Titel', ['max@team.example'])
    await until(() => x.m.chat.state().room?.host)
    await turns()
    return x
  }
  it('a full disk keeps nothing of the role, but the minute still counts', async () => {
    const x = await idle()
    x.m.hosted.set = () => { throw new Error('ENOSPC') }
    x.m.record('m1', 'Titel', ['max@team.example'])
    await until(() => x.m.chat.state().room?.host)
    x.down()
    await x.pass(61_000)
    expect(x.m.s.log).toEqual(['pause m1'])
  })
  it('pauses the recording 60 s after the last answered request was sent, not later and not sooner', async () => {
    const { m, pass, down } = await hosting()
    down()
    await pass(59_000)
    expect(m.s.recording).toMatchObject({ paused: false })
    await pass(1_000)
    expect(m.s.log).toEqual(['pause m1'])
    expect(m.chat.holds('m1')).toBe(true)
    expect(m.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'offline' }, takeover: null })
    await pass(600_000)
    expect(m.s.log).toEqual(['pause m1'])
  })
  it.each([...UNREADABLE, ['for another turn as host', () => json({ ok: true, rev: 1, hostEpoch: 2 })] as (typeof UNREADABLE)[number]])('a yes to the heartbeat that arrives %s moves nothing: paused at the minute, and the button doesn’t go on with it either', async (_how, broken) => {
    const { m, pass, answer, up } = await hosting()
    answer(() => broken(200))
    await pass(59_000)
    expect(m.s.log).toEqual([])
    await pass(1_000)
    expect(m.s.log).toEqual(['pause m1'])
    up(); await pass(10_000)
    expect(m.chat.state().takeover).toMatchObject({ kind: 'resume' })
    answer(() => broken(200))
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'network' })
    expect(m.s.recording).toMatchObject({ paused: true })
  })
  it.each(UNREADABLE)('the first heartbeat of a room just made is answered %s: the minute counts from the request that made it', async (_how, broken) => {
    const { m, pass, answer, server } = await idle()
    server.live.listed = [server.room()]
    answer(() => broken(200))
    m.record('m1', 'Titel', ['max@team.example']); await turns()
    await pass(59_000)
    expect(m.s.log).toEqual([])
    await pass(1_000)
    expect(m.s.log).toEqual(['pause m1'])
  })
  it('still the host when the server answers again: nothing goes on until the button, the microphone and one more yes', async () => {
    const { m, pass, down, up, server, beats } = await hosting()
    down(); await pass(70_000); up(); await pass(20_000)
    expect(m.s.log).toEqual(['pause m1'])
    expect(m.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'still_host' }, takeover: { kind: 'resume', expiresAt: null } })
    expect(await m.chat.declineTakeover()).toEqual({ ok: false, error: 'not_ready' })
    m.s.mic = false
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'microphone' })
    m.s.mic = true
    server.live.fail[beats] = () => { throw new Error('offline') }
    expect(await m.chat.acceptTakeover()).toEqual({ ok: false, error: 'network' })
    expect(m.s.recording).toMatchObject({ paused: true })
    delete server.live.fail[beats]
    expect(await m.chat.acceptTakeover()).toEqual({ ok: true, value: { meetingId: 'm1', gap: null } })
    expect(m.s.recording).toMatchObject({ paused: false })
    expect(m.chat.state()).toMatchObject({ heldRecording: null, takeover: null })
    expect(m.requests.some((r) => r.path.endsWith('/claim'))).toBe(false)
  })
  it('says so outside the window while the screen is shared, and can be resumed then, without a name or title', async () => {
    const { m, pass, down, up } = await hosting()
    m.shield({ shield: 'presenting', reason: 'capture' })
    down(); await pass(61_000)
    expect(m.s.notices).toEqual(['paused'])
    m.shield({ shield: 'uncertain', reason: 'checking' })
    expect(m.s.notices).toEqual(['paused'])
    up(); await pass(10_000)
    expect(m.s.notices).toEqual(['takeover'])
    expect(m.chat.state().takeover).toEqual({ roomId: 'r1', title: '', hostName: '', kind: 'resume', expiresAt: null })
    expect((await m.chat.acceptTakeover()).ok).toBe(true)
    expect(m.s.recording).toMatchObject({ paused: false })
    expect(m.s.notices).toEqual([])
  })
  it('stopped without network: the server is told long after the minute, and nobody is offered the finished recording meanwhile', async () => {
    const { m, pass, server } = await hosting()
    const STOP = 'POST /v1/chat/rooms/r1/stop', stops = () => m.requests.filter((r) => r.path.endsWith('/stop')).length
    server.live.fail[STOP] = () => { throw new Error('offline') }
    m.stop()
    await pass(300_000)
    expect(stops()).toBeGreaterThan(50)
    server.live.listed = [server.room({ rev: 9, state: 'frozen' }, { isHost: false, hostDeviceId: null })]
    const tried = stops()
    delete server.live.fail[STOP]
    m.s.stream!({ event: 'ready', data: '{}' }); await turns()
    expect(stops()).toBe(tried + 1)
    expect(m.chat.state()).toMatchObject({ takeover: null, liveMeetings: [], room: null })
    await pass(30_000)
    expect(stops()).toBe(tried + 1)
  })
  it('stopping: the server’s own yes is enough, one that was cut off is asked again', async () => {
    const STOP = 'POST /v1/chat/rooms/r1/stop', stops = (m: Mac) => m.requests.filter((r) => r.path.endsWith('/stop')).length
    const a = await hosting()
    a.server.live.fail[STOP] = () => json({ ok: true, savedItems: 0 })
    a.m.stop(); await a.pass(60_000)
    expect(stops(a.m)).toBe(1)
    const b = await hosting()
    b.server.live.fail[STOP] = () => { b.server.live.fail[STOP] = () => json({ error: 'not_found' }, 404); return cutBody(200) }
    b.m.stop(); await b.pass(60_000)
    expect(stops(b.m)).toBe(2)
  })
  describe.each([...FOREIGN, ...FOREIGN_YES])('%s from something in between', (_what, foreign) => {
    const STOP = 'POST /v1/chat/rooms/r1/stop', stops = (m: Mac) => m.requests.filter((r) => r.path.endsWith('/stop')).length
    it('to the heartbeat: the recording goes on within the minute, and pauses at it', async () => {
      const a = await hosting()
      a.answer(foreign); await a.pass(40_000)
      expect(a.m.chat.state()).toMatchObject({ availability: 'ready', connection: 'reconnecting', room: { host: true } })
      a.up(); await a.pass(60_000)
      expect(a.m.s.log).toEqual([])
      expect(a.m.chat.state()).toMatchObject({ connection: 'online' })
      const b = await hosting()
      b.answer(foreign); await b.pass(59_000)
      expect(b.m.s.log).toEqual([])
      await b.pass(1_000)
      expect(b.m.s.log).toEqual(['pause m1'])
      b.up(); await b.pass(10_000)
      expect(b.m.chat.state()).toMatchObject({ heldRecording: { reason: 'still_host' }, takeover: { kind: 'resume' } })
    })
    it('to Stop: asked again until the server itself says the room is gone', async () => {
      const { m, pass, server } = await hosting()
      server.live.fail[STOP] = foreign
      m.stop(); await pass(120_000)
      const tried = stops(m)
      expect(tried).toBeGreaterThan(20)
      server.live.fail[STOP] = () => json({ error: 'not_found' }, 404)
      await pass(60_000)
      expect(stops(m)).toBe(tried + 1)
    })
    it('to the last word when switched off or signed out: the recording ends or waits at the minute, not before and not never', async () => {
      const a = await hosting()
      a.server.live.fail[STOP] = foreign
      const off = a.m.chat.setEnabled(false)
      await turns(); await a.pass(2_000); await off; await a.pass(57_000)
      expect(a.m.s.log).toEqual([])
      await a.pass(2_000)
      expect(a.m.s.log).toEqual(['stop m1'])
      const out = async () => { const x = await hosting(); x.server.live.fail[STOP] = foreign; x.m.s.signedIn = false; x.m.chat.sessionChanged(); await x.pass(40_000); expect(x.m.s.log).toEqual([]); return x }
      const b = await out()
      await b.pass(21_000)
      expect(b.m.s.log).toEqual(['pause m1'])
      const c = await out()
      delete c.server.live.fail[STOP]; await c.pass(60_000)
      expect(c.m.s.log).toEqual([])
    })
    // a refusal made no room; behind a yes there may be one
    it(`to everything while the room is made: the recording ${foreign().ok ? 'pauses at the minute' : 'goes on without a chat'}`, async () => {
      const { m, pass, server } = await idle(), made = foreign().ok
      server.live.fail['POST /v1/chat/rooms'] = server.live.fail['GET /v1/chat/rooms'] = foreign
      m.record('m1', 'Titel', ['max@team.example']); await pass(59_000)
      expect(m.s.log).toEqual([])
      await pass(61_000)
      expect(m.s.log).toEqual(made ? ['pause m1'] : [])
      expect(m.chat.state()).toMatchObject({ availability: 'ready', room: null, heldRecording: made ? { reason: 'offline' } : null })
    })
  })
  it('signed out before the room was answered for, and the list is a foreign page: nothing is decided before the minute', async () => {
    const { m, pass, server } = await idle()
    server.live.fail['POST /v1/chat/rooms'] = () => { throw new Error('socket hang up') }
    server.live.fail['GET /v1/chat/rooms'] = () => new Response('<html>Sign in</html>', { status: 200 })
    m.record('m1', 'Titel', ['max@team.example']); await turns()
    m.s.signedIn = false; m.chat.sessionChanged(); await pass(50_000)
    expect(m.s.log).toEqual([])
    await pass(11_000)
    expect(m.s.log).toEqual(['pause m1'])
  })
  it.each([['not_host', 503], ['unauthenticated', 502], ['live_chat_disabled', 503], ['code_required', 500]])('a gateway’s %s with %i says nothing about the role, the session or the room: paused at the minute, not before', async (error, status) => {
    const { m, pass, answer } = await hosting()
    answer(() => json({ error }, status)); await pass(59_000)
    expect(m.s.log).toEqual([])
    expect(m.chat.state()).toMatchObject({ availability: 'ready', room: { host: true } })
    await pass(1_000)
    expect(m.s.log).toEqual(['pause m1'])
  })
  describe('stopped after the role was lost', () => {
    const STOP = 'POST /v1/chat/rooms/r1/stop', stops = (m: Mac) => m.requests.filter((r) => r.path.endsWith('/stop'))
    /** over a minute away, back, and not the host any more; nobody has taken over. The room's own epoch is not what this Mac may use */
    const back = async (state: 'handover' | 'frozen' = 'handover') => {
      const x = await hosting()
      x.down(); await x.pass(61_000)
      const room = x.server.room({ rev: 9, state }, { isHost: false, hostDeviceId: null, hostEpoch: 7 })
      x.server.live.room = room; x.server.live.listed = [room]
      x.answer(() => json({ error: 'not_host' }, 409))
      await x.pass(10_000)
      expect(x.m.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'lost_host' }, takeover: { kind: 'own' } })
      return x
    }
    it.each(['handover', 'frozen'] as const)('%s: the server is told with the epoch this Mac had, and nothing offers to go on', async (state) => {
      const { m, pass } = await back(state)
      m.stop()
      expect(m.chat.state()).toMatchObject({ takeover: null, heldRecording: null, room: null, liveMeetings: [] })
      await pass(60_000)
      expect(stops(m).map((r) => JSON.parse(r.body))).toEqual([{ deviceId: 'mac-Nico', hostEpoch: 1 }])
    })
    it('the network goes again: told as soon as it is back', async () => {
      const { m, pass, server } = await back()
      server.live.fail[STOP] = () => { throw new Error('offline') }
      m.stop(); await pass(120_000)
      const tried = stops(m).length
      expect(tried).toBeGreaterThan(10)
      expect(m.chat.state().takeover).toBeNull()
      delete server.live.fail[STOP]
      await pass(30_000)
      expect(stops(m).length).toBe(tried + 1)
    })
    it('somebody took over in that moment: refused, not tried again or with another epoch, and their meeting is there to join', async () => {
      const { m, pass, server } = await back()
      const theirs = server.room({ rev: 12, host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null, hostEpoch: 8 })
      server.live.fail[STOP] = () => { server.live.room = theirs; server.live.listed = [theirs]; return json({ error: 'not_host', hostEpoch: 8 }, 409) }
      m.stop(); await pass(60_000)
      expect(stops(m).map((r) => JSON.parse(r.body).hostEpoch)).toEqual([1])
      expect(m.chat.state()).toMatchObject({ takeover: null, liveMeetings: [{ roomId: 'r1', hostName: 'Max Muster' }] })
    })
    it('saved by itself because somebody took over, or the pause failed: the server is told nothing', async () => {
      const a = await back()
      event(a.m, 'chat.room.updated', { rev: 12, room: a.server.room({ rev: 12, host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null, hostEpoch: 8 }) })
      await a.pass(30_000)
      expect(a.m.s.log).toEqual(['pause m1', 'stop m1'])
      expect(stops(a.m)).toEqual([])
      const b = await hosting()
      b.m.s.pauses = false
      b.answer(() => json({ error: 'not_host' }, 409))
      await b.pass(30_000)
      expect(b.m.s.recording).toBeNull()
      expect(stops(b.m)).toEqual([])
    })
    it('pressed while the recording is being claimed back: the microphone stays off, and the room this Mac just got is ended', async () => {
      const { m, server, pass } = await back()
      let yes!: (r: Response) => void
      server.live.fail['POST /v1/chat/rooms/r1/host/claim'] = () => new Promise<Response>((r) => { yes = r }) as unknown as Response
      server.live.fail[STOP] = () => (JSON.parse(stops(m).at(-1)!.body).hostEpoch === 8 ? json({ ok: true }) : json({ error: 'not_host' }, 409))
      const pressed = m.chat.acceptTakeover()
      await until(() => yes)
      m.stop(); await turns()
      yes(json({ room: server.room({ rev: 12 }, { hostEpoch: 8 }), recordingGap: null }))
      expect(await pressed).toEqual({ ok: false, error: 'no_recording' })
      await pass(30_000)
      expect(m.s.log).toEqual(['pause m1', 'microphone'])
      expect(stops(m).map((r) => JSON.parse(r.body).hostEpoch)).toEqual([1, 8])
      expect(m.chat.state()).toMatchObject({ room: null, takeover: null })
    })
    it('a room this Mac was never told it had: ended with the epoch every room starts with', async () => {
      const x = await idle()
      x.server.live.fail['POST /v1/chat/rooms'] = () => { throw new Error('socket hang up') }
      x.server.live.listed = [x.server.room({ state: 'handover' }, { isHost: false, hostDeviceId: null, hostEpoch: 7 })]
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => x.m.chat.state().takeover)
      x.m.stop(); await x.pass(30_000)
      expect(stops(x.m).map((r) => JSON.parse(r.body).hostEpoch)).toEqual([1])
    })
  })
  it('recording the same note again ends the old chat first, instead of opening it again', async () => {
    const { m, server } = await hosting()
    const STOP = 'POST /v1/chat/rooms/r1/stop'
    server.live.fail[STOP] = () => { throw new Error('offline') }
    m.stop(); await turns()
    const from = m.requests.length
    m.record('m1', 'Titel', ['max@team.example']); await turns()
    expect(m.requests.slice(from).some((r) => r.method === 'POST' && r.path === '/v1/chat/rooms')).toBe(false)
    delete server.live.fail[STOP]
    expect((await m.chat.invite(['u2'])).ok).toBe(true)
    const said = m.requests.slice(from).filter((r) => r.method === 'POST').map((r) => r.path)
    expect(said.indexOf('/v1/chat/rooms')).toBeGreaterThan(said.lastIndexOf('/v1/chat/rooms/r1/stop'))
  })
  it('a pause is told once, however the server answers', async () => {
    const { m, pass } = await hosting()
    m.s.recording!.paused = true; m.chat.recordingChanged()
    await pass(40_000)
    expect(m.requests.filter((r) => r.path.endsWith('/recording')).map((r) => JSON.parse(r.body).recording)).toEqual(['paused'])
  })
  it('counts from when a request was sent: a slow yes moves the minute to its own start, and one slower than that proves nothing', async () => {
    const { m, pass, answer, down } = await hosting()
    let yes!: (r: Response) => void
    answer(() => new Promise<Response>((r) => { yes = r }) as unknown as Response)
    await pass(15_000)
    await pass(30_000)
    down()
    yes(json({ ok: true, rev: 1 })); await turns()
    // sent at 15 s: good until 75 s
    await pass(29_000)
    expect(m.s.log).toEqual([])
    await pass(1_000)
    expect(m.s.log).toEqual(['pause m1'])
  })
  it('an answer that arrives after the minute is over leaves the recording paused', async () => {
    const { m, pass, answer, clock } = await hosting()
    let yes!: (r: Response) => void
    answer(() => new Promise<Response>((r) => { yes = r }) as unknown as Response)
    await pass(15_000)
    clock.mono += 61_000; clock.wall += 61_000
    yes(json({ ok: true, rev: 1 })); await turns()
    await vi.advanceTimersByTimeAsync(60_000); await turns()
    expect(m.s.recording).toMatchObject({ paused: true })
  })
  it('a sleep counts, and so does time when the wall clock is set back', async () => {
    const a = await hosting()
    a.down()
    a.clock.wall += 3 * 3600_000
    a.m.chat.woke()
    expect(a.m.s.log).toEqual(['pause m1'])
    const b = await hosting()
    b.down()
    b.clock.wall -= 3 * 3600_000
    await b.pass(60_000)
    expect(b.m.s.log).toEqual(['pause m1'])
  })
  it('recordings without a room, and stopped ones, are left alone', async () => {
    const { m, pass, down } = await hosting()
    down()
    m.stop()
    m.record('private', 'Privat')
    await pass(120_000)
    expect(m.s.recording).toMatchObject({ id: 'private', paused: false })
    expect(m.s.log).toEqual([])
  })
  it('switched off, or signed out: the recording goes on once the room is stopped, and not past the minute if nobody can say so', async () => {
    const a = await hosting()
    await a.m.chat.setEnabled(false)
    await a.pass(120_000)
    expect(a.m.s.log).toEqual([])
    const b = await hosting()
    b.down()
    b.server.live.fail['POST /v1/chat/rooms/r1/stop'] = () => { throw new Error('offline') }
    const off = b.m.chat.setEnabled(false)
    await turns(); await b.pass(2_000); await off
    await b.pass(57_000)
    expect(b.m.s.log).toEqual([])
    const asked = b.m.requests.length
    await b.pass(2_000)
    expect(b.m.s.log).toEqual(['stop m1'])
    expect(b.m.requests.length).toBe(asked)
    const c = await hosting()
    c.server.live.fail['POST /v1/chat/rooms/r1/stop'] = () => json({ error: 'unauthenticated' }, 401)
    c.m.s.signedIn = false
    c.m.chat.sessionChanged()
    await until(() => c.m.s.log.length)
    expect(c.m.s.log).toEqual(['pause m1'])
    expect(c.m.chat.state()).toMatchObject({ availability: 'signed-out', heldRecording: { meetingId: 'm1', reason: 'offline' }, takeover: null })
  })
  it('the room gone, or signed out by the server: what was recorded is saved, or waits', async () => {
    const a = await hosting()
    a.answer(() => json({ error: 'not_found' }, 404))
    await a.pass(16_000)
    expect(a.m.s.log).toEqual(['pause m1', 'stop m1'])
    const b = await hosting()
    b.answer(() => json({ error: 'unauthenticated' }, 401))
    await b.pass(16_000)
    expect(b.m.s.log).toEqual(['pause m1'])
    expect(b.m.chat.state()).toMatchObject({ availability: 'signed-out', heldRecording: { reason: 'offline' }, takeover: null })
    expect(b.m.chat.holds('m1')).toBe(true)
    await b.m.chat.setEnabled(false)
    expect(b.m.s.log).toEqual(['pause m1', 'stop m1'])
  })

  describe('switched off', () => {
    const hang = () => new Promise<Response>(() => {}) as unknown as Response
    /** what setEnabled(false) has answered by now */
    const off = (m: Mac) => { const x = { done: false }; void m.chat.setEnabled(false).then(() => { x.done = true }); return x }
    it.each([['nothing answers', hang], ['every request fails', () => { throw new Error('offline') }], ['the server is broken', () => json({}, 503)]])('without network (%s): answers after a second and a half, and nothing goes out after that, even once the network is back', async (_how, fail) => {
      const { m, pass, server } = await hosting()
      server.live.fail['POST /v1/chat/rooms/r1/stop'] = fail
      const x = off(m)
      await turns()
      expect(m.chat.state()).toMatchObject({ enabled: false, availability: 'off', room: null })
      expect(x.done).toBe(false)
      await vi.advanceTimersByTimeAsync(1_500); await turns()
      expect(x.done).toBe(true)
      const asked = m.requests.length
      server.live.fail = {}
      await pass(700_000)
      expect(m.requests.length).toBe(asked)
    })
    it('with network: answers as soon as the room is stopped, without waiting for a timer', async () => {
      const { m } = await hosting()
      await m.chat.setEnabled(false)
      expect(m.requests.at(-1)).toMatchObject({ method: 'POST', path: '/v1/chat/rooms/r1/stop' })
    })
    it('a request on its way is cut with it', async () => {
      const { m, server } = await hosting()
      let signal: AbortSignal | null | undefined
      const inner = m.client.call.bind(m.client)
      vi.spyOn(m.client, 'call').mockImplementation((method: string, path: string, o?: { signal?: AbortSignal }) => { if (path.endsWith('/stop')) signal = o?.signal; return inner(method, path, o) as Promise<never> })
      server.live.fail['POST /v1/chat/rooms/r1/stop'] = hang
      off(m); await turns()
      expect(signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1_500); await turns()
      expect(signal?.aborted).toBe(true)
    })
    it('while the room is being made: it is stopped if the answer still comes, and otherwise the recording ends with the minute', async () => {
      const a = await idle()
      let answer!: (r: Response) => void
      a.server.live.fail[MAKE] = () => new Promise<Response>((r) => { answer = r }) as unknown as Response
      a.m.record('m1', 'Titel', ['max@team.example']); await until(() => answer)
      const x = off(a.m); await turns()
      expect(x.done).toBe(false)
      answer(json({ room: a.server.room() }, 201)); await turns()
      expect(x.done).toBe(true)
      expect(a.m.requests.some((r) => r.path === '/v1/chat/rooms/r1/stop')).toBe(true)
      await a.pass(120_000)
      expect(a.m.s.recording).toMatchObject({ id: 'm1', paused: false })
      const b = await idle()
      b.server.live.fail[MAKE] = hang
      b.m.record('m1', 'Titel', ['max@team.example']); await until(() => b.m.requests.some((r) => r.method === 'POST'))
      off(b.m); await b.pass(2_000)
      const asked = b.m.requests.length
      await b.pass(56_000)
      expect(b.m.s.log).toEqual([])
      await b.pass(3_000)
      expect(b.m.s.log).toEqual(['stop m1'])
      expect(b.m.requests.length).toBe(asked)
    })
    it('and on again at once: on only after it is off, and it works', async () => {
      const { m, server } = await hosting()
      server.live.fail['POST /v1/chat/rooms/r1/stop'] = hang
      off(m)
      const on = m.chat.setEnabled(true)
      await turns()
      expect(m.s.enabled).toBe(false)
      await vi.advanceTimersByTimeAsync(1_500)
      expect(await on).toMatchObject({ enabled: true })
      await until(() => m.chat.state().availability === 'ready')
    })
  })

  const MAKE = 'POST /v1/chat/rooms'
  describe('a room asked for without an answer', () => {
    const makes = (m: Mac) => m.requests.filter((r) => r.method === 'POST' && r.path === '/v1/chat/rooms').length
    const cut = () => { throw new Error('socket hang up') }
    const asked = async () => {
      const x = await idle()
      x.server.live.fail[MAKE] = cut
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => makes(x.m) === 2)
      return x
    }
    it('was made: the recording is its host once the server says yes once more, and nothing is made twice', async () => {
      const x = await idle()
      x.server.live.listed = [x.server.room()]
      x.server.live.fail[MAKE] = cut
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => x.m.chat.state().room?.host)
      expect(x.m.requests.some((r) => r.path === '/v1/chat/rooms/r1/heartbeat' && JSON.parse(r.body).hostEpoch === 1)).toBe(true)
      expect(makes(x.m)).toBe(2)
      await x.pass(120_000)
      expect(x.m.s.log).toEqual([])
    })
    it('the second request answers: the minute counts from a heartbeat, not from that answer', async () => {
      const x = await idle()
      let n = 0
      x.server.live.fail[MAKE] = () => { if (!n++) throw new Error('socket hang up'); return json({ room: x.server.room() }) }
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => x.m.chat.state().room?.host)
      const said = x.m.requests.filter((r) => r.method === 'POST').map((r) => r.path)
      expect(said.slice(0, 3)).toEqual(['/v1/chat/rooms', '/v1/chat/rooms', '/v1/chat/rooms/r1/heartbeat'])
    })
    it('was not made: the recording goes on, and the room is made later', async () => {
      const x = await asked()
      await x.pass(5_000)
      delete x.server.live.fail[MAKE]
      await x.pass(30_000)
      expect(x.m.s.log).toEqual([])
      expect(x.m.chat.state().room).toMatchObject({ host: true })
    })
    it('nobody can say: paused at the minute, told once, and free again when the server knows of no such room', async () => {
      const y = await idle()
      y.server.live.fail[MAKE] = cut; y.server.live.fail['GET /v1/chat/rooms'] = cut
      y.m.record('m1', 'Titel', ['max@team.example'])
      await y.pass(58_000)
      expect(y.m.s.log).toEqual([])
      await y.pass(3_000)
      expect(y.m.s.log).toEqual(['pause m1'])
      expect(y.m.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'offline' }, takeover: null })
      expect(y.m.s.notices).toEqual(['paused'])
      delete y.server.live.fail['GET /v1/chat/rooms']
      await y.pass(6_000)
      expect(y.m.chat.state().heldRecording).toBeNull()
      expect(y.m.s.recording).toMatchObject({ id: 'm1', paused: true })
      expect(y.m.s.notices).toEqual([])
    })
    it.each(UNREADABLE)('its yes arrived %s, then the network went: paused 60 s after it was first asked, not sooner and not later', async (_how, broken) => {
      const x = await idle()
      x.server.live.fail[MAKE] = () => { x.server.live.fail['GET /v1/chat/rooms'] = x.server.live.fail['GET /v1/chat/rooms/r1'] = x.server.live.fail[x.beats] = cut; return broken(201) }
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => makes(x.m) === 2); await turns()
      await x.pass(59_000)
      expect(x.m.s.log).toEqual([])
      await x.pass(1_000)
      expect(x.m.s.log).toEqual(['pause m1'])
      expect(x.m.chat.holds('m1')).toBe(true)
      expect(x.m.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'offline' }, takeover: null })
      await x.pass(600_000)
      expect(x.m.s.log).toEqual(['pause m1'])
    })
    it('it lapsed meanwhile: a colleague has it and this recording is saved, or nobody has and it waits for the button', async () => {
      const taken = await idle()
      taken.server.live.fail[MAKE] = cut
      taken.server.live.listed = [taken.server.room({ host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null })]
      taken.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => taken.m.s.log.length === 2)
      expect(taken.m.s.log).toEqual(['pause m1', 'stop m1'])
      const free = await idle()
      free.server.live.fail[MAKE] = cut
      free.server.live.listed = [free.server.room({ state: 'handover' }, { isHost: false, hostDeviceId: null })]
      free.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => free.m.chat.state().takeover)
      expect(free.m.s.log).toEqual(['pause m1'])
      expect(free.m.chat.state()).toMatchObject({ takeover: { kind: 'own', roomId: 'r1' }, heldRecording: { meetingId: 'm1' } })
    })
    it('409 with the room, after a request without an answer: paused before anything else is asked', async () => {
      const x = await idle()
      let n = 0
      x.server.live.fail['GET /v1/chat/rooms'] = cut
      x.server.live.fail[MAKE] = () => { if (!n++) throw new Error('socket hang up'); return json({ error: 'room_exists', roomId: 'r1' }, 409) }
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => x.m.s.log.length)
      expect(x.m.s.log).toEqual(['pause m1'])
      expect(x.m.chat.holds('m1')).toBe(true)
      x.server.live.listed = [x.server.room({ host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null })]
      delete x.server.live.fail['GET /v1/chat/rooms']
      await x.pass(16_000)
      expect(x.m.s.log).toEqual(['pause m1', 'stop m1'])
    })
    it('409 at the first request: a colleague’s room leaves the recording alone, with or without its id', async () => {
      for (const extra of [{ roomId: 'r1' }, {}]) {
        const x = await idle(), theirs = x.server.room({ meetingId: 'theirs', host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null })
        x.server.live.room = theirs; x.server.live.listed = [theirs]
        x.server.live.fail[MAKE] = () => json({ error: 'room_exists', ...extra }, 409)
        x.m.record('m1', 'Titel', ['max@team.example'])
        await until(() => makes(x.m)); await turns()
        await x.pass(120_000)
        expect(x.m.s.log).toEqual([])
        expect(x.m.s.recording).toMatchObject({ paused: false })
      }
    })
    const exists = () => json({ error: 'room_exists', roomId: 'r1' }, 409)
    it.each([['on their phone', { hostDeviceId: null }], ['by this Mac, before the app was restarted', { hostDeviceId: 'mac-Nico' }]])('409 with a room of the same person for another note of this event (%s): the recording goes on without a chat', async (_how, member) => {
      for (const state of ['active', 'handover', 'frozen'] as const) {
        const x = await idle(), old = x.server.room({ meetingId: 'other-note', state }, member)
        x.server.live.room = old; x.server.live.listed = [old]
        x.server.live.fail[MAKE] = exists
        x.m.record('m1', 'Titel', [], false)
        expect(await x.m.chat.invite(['u2'])).toEqual({ ok: false, error: 'taken' })
        await x.pass(120_000)
        expect(x.m.s.log).toEqual([])
        expect(x.m.chat.state()).toMatchObject({ heldRecording: null, takeover: null, room: null })
      }
    })
    it('409 with this very note’s room: whoever made it, somebody else may record it, so this Mac stops, or waits while nobody does', async () => {
      const taken = await idle(), theirs = taken.server.room({ host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null })
      taken.server.live.room = theirs; taken.server.live.listed = [theirs]
      taken.server.live.fail[MAKE] = exists
      taken.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => taken.m.s.log.length === 2)
      expect(taken.m.s.log).toEqual(['pause m1', 'stop m1'])
      const free = await idle(), left = free.server.room({ state: 'handover' }, { isHost: false, hostDeviceId: null })
      free.server.live.room = left; free.server.live.listed = [left]
      free.server.live.fail[MAKE] = exists
      free.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => free.m.chat.state().takeover)
      expect(free.m.s.log).toEqual(['pause m1'])
    })
    it.each([['cut', cut], ['broken', () => json({}, 503)], ['unreadable', () => json({})], ...FOREIGN])('409 and the room can’t be read (%s): paused until the list says whose it is, and never stopped for another note’s room', async (_how, fail) => {
      for (const [meetingId, log] of [['other-note', ['pause m1']], ['m1', ['pause m1', 'stop m1']]] as const) {
        const x = await idle()
        x.server.live.fail[MAKE] = exists
        x.server.live.fail['GET /v1/chat/rooms/r1'] = fail; x.server.live.fail['GET /v1/chat/rooms'] = cut
        x.m.record('m1', 'Titel', ['max@team.example'])
        await until(() => x.m.s.log.length)
        await x.pass(120_000)
        expect(x.m.s.log).toEqual(['pause m1'])
        expect(x.m.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'offline' }, takeover: null })
        x.server.live.listed = [x.server.room({ meetingId, host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null })]
        delete x.server.live.fail['GET /v1/chat/rooms']
        await x.pass(20_000)
        expect(x.m.s.log).toEqual(log)
        // free: the ordinary Resume works again
        expect(x.m.chat.holds('m1')).toBe(false)
      }
    })
    it('a request without an answer, then 409 with another note’s room: paused at once, freed by the list, never stopped, and it doesn’t go on by itself', async () => {
      const x = await idle(), old = x.server.room({ meetingId: 'other-note' }, { hostDeviceId: null })
      let n = 0
      x.server.live.room = old; x.server.live.listed = [old]
      x.server.live.fail[MAKE] = () => { if (!n++) throw new Error('socket hang up'); return exists() }
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => x.m.s.log.length)
      await x.pass(14_000)
      expect(x.m.s.log).toEqual(['pause m1'])
      expect(x.m.chat.holds('m1')).toBe(false)
      expect(x.m.s.recording).toMatchObject({ id: 'm1', paused: true })
    })
    it('409 and the room is gone by the time it is asked for: nobody records there, the recording goes on', async () => {
      const x = await idle()
      x.server.live.fail[MAKE] = exists; x.server.live.fail['GET /v1/chat/rooms/r1'] = () => json({ error: 'not_found' }, 404)
      x.m.record('m1', 'Titel', ['max@team.example'])
      await x.pass(120_000)
      expect(x.m.s.log).toEqual([])
    })
    it('made, but the role went before the first heartbeat: paused', async () => {
      const x = await idle()
      x.answer(() => json({ error: 'not_host' }, 409))
      x.server.live.listed = [x.server.room({ state: 'frozen' }, { isHost: false, hostDeviceId: null })]
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => x.m.chat.state().takeover)
      expect(x.m.s.log).toEqual(['pause m1'])
      expect(x.m.chat.state()).toMatchObject({ takeover: { kind: 'own' }, room: null })
    })
    it('the recording stopped before anyone could say: the room is ended when it turns up', async () => {
      const x = await idle()
      x.server.live.fail[MAKE] = cut; x.server.live.fail['GET /v1/chat/rooms'] = cut
      x.m.record('m1', 'Titel', ['max@team.example'])
      await until(() => makes(x.m) === 2); await turns()
      x.m.stop()
      x.server.live.listed = [x.server.room()]
      delete x.server.live.fail['GET /v1/chat/rooms']
      await x.pass(6_000)
      expect(x.m.requests.some((r) => r.path === '/v1/chat/rooms/r1/stop')).toBe(true)
      expect(x.m.chat.state()).toMatchObject({ room: null, liveMeetings: [], takeover: null })
    })
    it('never sent, as this Mac is offline: the recording is not touched, and the room is made once the server is back', async () => {
      const x = await idle()
      const refused = () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' }) }) }
      x.server.live.fail[MAKE] = refused; x.server.live.fail['GET /v1/chat/rooms'] = refused
      x.m.record('m1', 'Titel', ['max@team.example'])
      await x.pass(600_000)
      expect(x.m.s.log).toEqual([])
      expect(x.m.s.notices).toEqual([])
      x.server.live.fail = {}
      x.m.s.stream!({ event: 'ready', data: '{}' })
      await until(() => x.m.chat.state().room?.host)
    })
  })
})

describe('while the screen is captured, or nobody can say', () => {
  const chatting = async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    await m.chat.setSidebarOpen(true, true)
    m.record('m1', 'Titel', ['max@team.example'])
    await until(() => m.chat.state().room)
    await turns()
    event(m, 'chat.message.created', { message: message(1) })
    return m
  }
  it.each([{ shield: 'presenting', reason: 'capture' }, { shield: 'uncertain', reason: 'checking' }, { shield: 'uncertain', reason: 'accessibility' }] as const)('$reason: no text, file, code or window, and nothing chosen is kept', async (v) => {
    const m = await chatting()
    expect(m.texts()).toEqual([SECRET])
    m.s.windowFocused = true
    expect((await m.chat.detach()).ok).toBe(true)
    const f = m.chat.addDraft({ name: 'a.txt', mime: 'text/plain', size: 3, bytes: new Uint8Array(3) })
    m.s.notices.push('mention')
    m.shield(v)
    expect(m.s).toMatchObject({ windowOpen: false, notices: [] })
    for (const s of ['main', 'window'] as const) expect(JSON.stringify(m.chat.state(s))).not.toContain(SECRET)
    expect(m.chat.state()).toMatchObject({ shield: v.shield, shieldReason: v.reason, room: { invite: null, messages: [], saved: [] } })
    expect(await m.chat.send({ text: 'x' })).toEqual({ ok: false, error: 'shielded' })
    expect(await m.chat.showCode()).toEqual({ ok: false, error: 'shielded' })
    event(m, 'chat.message.created', { message: message(2, { mentions: ['u1'] }) })
    expect(m.s.notices).toEqual([])
    expect(m.chat.state().room).toMatchObject({ unread: 1, mentions: 1 })
    m.shield({ shield: 'clear', reason: null })
    expect(m.s.windowOpen).toBe(true)
    expect(await m.chat.send({ text: 'x', files: [f.ok ? f.value.token : ''] })).toEqual({ ok: false, error: 'invalid_arguments' })
  })
  it('a window the system won’t keep out of captures shows nothing either, nor does a sidebar that isn’t open', async () => {
    const m = await chatting()
    m.s.protects = false
    expect(m.chat.state()).toMatchObject({ shield: 'uncertain', shieldReason: 'unprotected', room: { messages: [] } })
    expect(m.chat.shown('main')).toBe(false)
    m.s.protects = true
    await m.chat.setSidebarOpen(false)
    expect(m.s.mainProtected).toBe(false)
    expect(m.chat.state().room!.messages).toEqual([])
  })
  it('notifies of a mention only, without a word of it, and not while the chat is in view', async () => {
    const m = await chatting()
    event(m, 'chat.message.created', { message: message(2) })
    expect(m.s.notices).toEqual([])
    event(m, 'chat.message.created', { message: message(3, { mentions: ['u1'] }) })
    expect(m.s.notices).toEqual(['mention'])
    m.s.focused = true
    m.chat.looked()
    expect(m.chat.state().room).toMatchObject({ unread: 0, mentions: 0 })
    event(m, 'chat.message.created', { message: message(4, { mentions: ['u1'] }) })
    expect(m.s.notices).toEqual([])
  })
  it('an offer is said and can be answered whatever the shield says; who and what stays unsaid', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    await m.chat.join({ roomId: 'r1' }); await turns()
    m.shield({ shield: 'presenting', reason: 'capture' })
    event(m, 'chat.room.updated', { room: server.room({ rev: 6, state: 'handover', title: SECRET, host: { userId: 'u2', name: 'Max Muster' } }, { isHost: false, hostDeviceId: null,
      handover: { kind: 'host_lost', hostLostAt: null, offeredTo: { userId: 'u1', name: 'Nico' }, offerExpiresAt: new Date(Date.now() + 30_000).toISOString(), openToAll: false, deadlineAt: null } }) })
    expect(m.s.notices).toEqual(['takeover'])
    expect(m.chat.state().takeover).toMatchObject({ kind: 'host_lost', title: '', hostName: '' })
    expect((await m.chat.declineTakeover()).ok).toBe(true)
    expect(m.s.notices).toEqual([])
  })
  it('a panel that opened by itself neither protects the main window nor gets a word', async () => {
    const m = await chatting()
    await m.chat.setSidebarOpen(false)
    await m.chat.setSidebarOpen(true)
    expect(m.s.mainProtected).toBe(false)
    expect(m.texts()).toEqual([])
    expect(m.chat.state()).toMatchObject({ inMain: false, mainProtected: false, room: { unread: 1 } })
    await m.chat.setSidebarOpen(true, true)
    expect(m.texts()).toEqual([SECRET])
    expect(m.chat.state()).toMatchObject({ inMain: true, mainProtected: true })
  })
  it('a chat window nobody is at leaves messages unread, and mentions are said', async () => {
    const m = await chatting()
    await m.chat.detach()
    event(m, 'chat.message.created', { message: message(2, { mentions: ['u1'] }) })
    expect(m.chat.state('window').room).toMatchObject({ unread: 2, mentions: 1 })
    expect(m.s.notices).toEqual(['mention'])
    m.s.windowFocused = true
    m.chat.looked()
    expect(m.chat.state('window').room).toMatchObject({ unread: 0, mentions: 0 })
    expect(m.s.notices).toEqual([])
  })
  it('leaves nothing in the log', async () => {
    const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}))
    const m = await chatting()
    event(m, 'chat.message.created', { message: null })
    m.s.stream!({ event: 'chat.message.created', data: `{${SECRET}` })
    await m.chat.send({ text: SECRET })
    await turns()
    for (const s of said) expect(s).not.toHaveBeenCalled()
  })
})

it('an event that never arrived is fetched at the next heartbeat, also when a later one did; quiet ones fetch nothing', async () => {
  const server = fakeServer(), m = nico(server), LIST = 'GET /v1/chat/rooms/r1/messages'
  await ready(m)
  await m.chat.setSidebarOpen(true, true)
  await m.chat.join({ roomId: 'r1' }); await turns()
  const asked = () => m.requests.filter((r) => r.path.includes('/messages')).length, first = asked()
  await vi.advanceTimersByTimeAsync(45_000); await turns()
  expect(asked()).toBe(first)
  event(m, 'chat.message.created', { rev: 2, message: message(2, { text: 'zwei' }) })
  // rev 3 is missed
  event(m, 'chat.message.created', { rev: 4, message: message(4, { text: 'vier' }) })
  expect(m.texts()).toEqual(['zwei', 'vier'])
  server.live.room = server.room({ rev: 4 }, { isHost: false, hostDeviceId: null })
  server.live.fail['POST /v1/chat/rooms/r1/heartbeat'] = () => json({ ok: true, rev: 4 })
  server.live.fail[LIST] = () => { throw new Error('cut') }
  await vi.advanceTimersByTimeAsync(15_000); await turns()
  // the fetch itself failed: the next one tries again
  server.live.fail[LIST] = () => json({ messages: [message(2, { text: 'zwei' }), message(3, { text: 'drei' }), message(4, { text: 'vier' })], hasMore: false, rev: 4 })
  await vi.advanceTimersByTimeAsync(15_000); await turns()
  expect(m.texts()).toEqual(['zwei', 'drei', 'vier'])
  const settled = asked()
  await vi.advanceTimersByTimeAsync(45_000); await turns()
  expect(asked()).toBe(settled)
})

it('an edit goes to the server with the version it began on, or the newest known one when the page names none; a refused one brings theirs', async () => {
  const server = fakeServer(), m = nico(server), PATCH = 'PATCH /v1/chat/saved/s1'
  const item = (version: number, text: string) => ({ id: 's1', roomId: 'r1', kind: 'task', version, text, createdBy: { userId: 'u1', name: 'Nico' }, createdAt: '', updatedAt: '', source: null, attachments: [], task: { done: false, assignee: null, dueAt: null } })
  await ready(m)
  await m.chat.setSidebarOpen(true, true)
  await m.chat.join({ roomId: 'r1' }); await turns()
  event(m, 'chat.saved.updated', { item: item(1, 'eins') })
  const began = m.chat.state().room!.saved[0].version
  expect(began).toBe(1)
  event(m, 'chat.saved.updated', { rev: 6, item: item(2, 'von Max') })
  server.live.fail[PATCH] = () => json({ error: 'version_conflict', item: item(3, 'noch neuer') }, 409)
  expect(await m.chat.updateSaved('s1', { baseVersion: began, text: 'meins' })).toEqual({ ok: false, error: 'conflict' })
  expect(m.chat.state().room!.saved).toMatchObject([{ version: 3, text: 'noch neuer' }])
  server.live.fail[PATCH] = () => json({ item: item(4, 'meins') })
  expect((await m.chat.updateSaved('s1', { text: 'meins' })).ok).toBe(true)
  expect(m.requests.filter((r) => r.method === 'PATCH').map((r) => JSON.parse(r.body))).toEqual([{ baseVersion: 1, text: 'meins' }, { baseVersion: 3, text: 'meins' }])
})

it('an upload that is cut off asks the room why: removed meanwhile, the chat goes', async () => {
  const server = fakeServer(), m = nico(server)
  await ready(m)
  await m.chat.setSidebarOpen(true, true)
  await m.chat.join({ roomId: 'r1' }); await turns()
  const f = m.chat.addDraft({ name: 'a.txt', mime: 'text/plain', size: 3, bytes: new Uint8Array(3) })
  server.live.fail['POST /v1/chat/rooms/r1/attachments'] = () => { throw new Error('cut') }
  server.live.fail['GET /v1/chat/rooms/r1'] = () => json({ error: 'not_found' }, 404)
  await m.chat.send({ text: 'x', files: [f.ok ? f.value.token : ''] })
  await until(() => !m.chat.state().room)
})

describe('signing out and changing the team', () => {
  it('wipes the chat, tells the old server goodbye and asks nothing more', async () => {
    const m = nico(fakeServer())
    await ready(m)
    await m.chat.join({ roomId: 'r1' })
    m.s.signedIn = false
    m.chat.sessionChanged()
    await until(() => m.requests.some((r) => r.path.endsWith('/leave')))
    expect(m.chat.state()).toMatchObject({ availability: 'signed-out', room: null, liveMeetings: [], closed: { reason: 'signed-out' } })
    const n = m.requests.length
    await vi.advanceTimersByTimeAsync(120_000); await turns()
    expect(m.requests.length).toBe(n)
  })
  it('a refused session does the same, and is not tried again', async () => {
    const server = fakeServer(), m = nico(server)
    await ready(m)
    await m.chat.join({ roomId: 'r1' })
    server.live.fail['POST /v1/chat/rooms/r1/heartbeat'] = () => json({ error: 'unauthenticated' }, 401)
    await vi.advanceTimersByTimeAsync(15_000)
    await until(() => !m.chat.state().room)
    m.chat.sessionChanged()
    const n = m.requests.length
    await vi.advanceTimersByTimeAsync(120_000); await turns()
    expect(m.requests.length).toBe(n)
  })
})

describe('presentation', () => {
  const line = (over: Partial<ScreenLine> = {}): ScreenLine => ({ t: Date.now(), watched: false, mirrored: false, sharing: false, trusted: true, ...over })
  const start = () => {
    const w = { line: (_l: ScreenLine) => {}, end: () => {}, runs: 0, stopped: 0 }, changed = vi.fn()
    let at = Date.now()
    const p = createPresentation({ watch: (onLine, onEnd) => { w.runs++; w.line = onLine; w.end = onEnd; return { stop: () => { w.stopped++ } } }, changed, now: () => at })
    p.start()
    return { p, w, changed, later: (ms: number) => { at += ms }, at: () => at }
  }
  it('is clear only when every check says no, freshly', () => {
    const { p, w } = start()
    expect(p.state()).toEqual({ shield: 'uncertain', reason: 'checking' })
    w.line(line()); expect(p.state()).toEqual({ shield: 'clear', reason: null })
    for (const [over, shield, reason] of [[{ watched: true }, 'presenting', 'capture'], [{ sharing: true }, 'presenting', 'capture'], [{ mirrored: true }, 'presenting', 'mirrored'], [{ watched: null, sharing: true }, 'presenting', 'capture'],
      [{ watched: null }, 'uncertain', 'checking'], [{ mirrored: null }, 'uncertain', 'checking'], [{ sharing: null }, 'uncertain', 'checking'], [{ sharing: null, trusted: false }, 'uncertain', 'accessibility']] as const) {
      w.line(line(over)); expect(p.state()).toEqual({ shield, reason })
    }
  })
  it('a helper that goes silent or away hides everything, and is started again', () => {
    const { p, w, changed, later, at } = start()
    w.line(line({ t: at() }))
    later(FRESH_MS); vi.advanceTimersByTime(1000)
    expect(p.state().shield).toBe('uncertain')
    w.line(line({ t: at() })); expect(p.state().shield).toBe('clear')
    changed.mockClear()
    w.end()
    expect(changed).toHaveBeenCalled()
    expect(p.state().shield).toBe('uncertain')
    vi.advanceTimersByTime(1000)
    expect(w.runs).toBe(2)
    p.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('is hidden the moment the last answer is too old, counted from before it was asked', () => {
    const { p, w, changed, later, at } = start()
    // 600 ms of reading had passed when this line came
    later(600); w.line(line({ t: at() - 600 }))
    expect(p.state().shield).toBe('clear')
    changed.mockClear()
    later(FRESH_MS - 601); vi.advanceTimersByTime(FRESH_MS - 601)
    expect(changed).not.toHaveBeenCalled()
    later(1); vi.advanceTimersByTime(1)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(p.state()).toEqual({ shield: 'uncertain', reason: 'checking' })
    p.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('a system that can’t tell never shows anything', () => {
    const p = createPresentation({ watch: null, changed: () => {} })
    p.start()
    expect(p.state()).toEqual({ shield: 'uncertain', reason: 'unsupported' })
  })
})

describe('who is in', () => {
  const team = [{ id: 'u1', name: 'Nico Schmidt', email: 'Nico@team.example' }, { id: 'u2', name: 'Max Muster', email: 'max@team.example' }, { id: 'u3', name: 'Anna Berg' }, { id: 'u4', name: 'Anna Berg' }, { id: 'u5', name: 'Kim' }]
  it('a name counts when it is one member’s full name; guests are matched by address here', () => {
    expect(membersInCall(['Max Muster', 'max muster', 'Anna Berg', 'Kim', 'Nico Schmidt', 'Eva Extern'], team, 'u1')).toEqual(['u2'])
    expect(membersInvited([{ email: 'MAX@team.example ' }, { email: 'nico@team.example' }, { email: null }, { email: 'x@y.example' }], team, 'u1')).toEqual(['u2'])
  })
  it('without ever having been seen in the host’s call, nothing says a person left it', () => {
    let on = (_l: WatchLine) => {}
    const left = vi.fn()
    let at = 0
    const a = createOwnAttendance({ watch: (_ids, onLine) => { on = onLine; return { stop() {} } }, myNames: () => ['Nico Schmidt'], left, now: () => at })
    a.start('Max Muster')
    on({ t: 0, error: 'no-call-window' } as WatchLine); at = LEFT_MS * 3; on({ t: at, error: 'no-call-window' } as WatchLine)
    expect(left).not.toHaveBeenCalled()
    a.stop()
  })
  it('a QR code is only good for this server and team, and is otherwise never followed', () => {
    const here = { serverUrl: 'https://mb.example.com/base', orgId: 'o1' }
    const qr = (o: Record<string, string> = {}) => `meetingbuddy://live-chat/join?${new URLSearchParams({ v: '1', server: 'https://mb.example.com/base', org: 'o1', code: '048213', ...o })}`
    expect(joinCode(qr(), here)).toEqual({ code: '048213' })
    expect(joinCode(' 048 213 ', here)).toEqual({ code: '048213' })
    expect(joinCode(qr({ server: 'http://192.168.1.4:8787' }), here)).toEqual({ error: 'other_server' })
    expect(joinCode(qr({ org: 'o2' }), here)).toEqual({ error: 'other_team' })
    for (const bad of [qr({ v: '2' }), qr({ code: '12345' }), qr({ server: 'nope' }), qr().replace('meetingbuddy', 'https'), qr().replace('live-chat', 'other'), '', '12345', 'x'.repeat(3000)]) expect(joinCode(bad, here)).toEqual({ error: 'wrong_code' })
  })
})
