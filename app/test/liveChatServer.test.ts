import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fetch } from '../src/main/teamSync/client'
import { cutBody, fakeTimers, FOREIGN, FOREIGN_YES, mac, turns, until, type Mac } from './helpers/liveChat'

/**
 * The Mac's live chat against the team server's own code (server/: its routes, its Postgres schema in PGlite, its clock).
 * Needs server/node_modules (pnpm install in server/), which this workspace doesn't install.
 */
const server = join(__dirname, '../../server')
const there = existsSync(join(server, 'node_modules/@electric-sql/pglite')) && existsSync(join(server, 'src/chat/service.ts'))
type User = { id: string; name: string; email: string }
type Harness = {
  app: { request(path: string, init?: RequestInit): Promise<Response> }; chat: { sweep(): Promise<void> }; advance(ms: number): void; now(): Date; close(): Promise<void>
  user(name: string): Promise<User>; team(owner: User, members: Array<[User, string]>): Promise<string>
  call(method: string, path: string, o: object): Promise<{ status: number; json: Record<string, any> }>
}

describe.skipIf(!there)('live chat with the real server', () => {
  let h: Harness, nico: User, max: User, lea: User, org: string
  const macs: Mac[] = [], offline = new Set<string>()
  /** by person: what becomes of an answer on its way back, once the server has done what was asked */
  const spoil = new Map<string, (method: string, path: string, r: Response) => Response>()
  /** by person: something in between that answers chat requests itself, so the server never hears of them. undefined: this one gets through */
  const proxy = new Map<string, (method: string, path: string) => Response | undefined>()
  const open = async (u: User, o: { device?: string; enabled?: boolean; hosted?: Map<string, number>; line?: string } = {}) => {
    const fetch: Fetch = async (url, init) => { if (offline.has(o.line ?? o.device ?? u.id)) throw new Error('offline'); 
      const between = url.includes('/v1/chat/') && proxy.get(u.id)?.(init?.method ?? 'GET', url.replace('https://mb.example.com', ''))
      if (between) return between
      const r = await h.app.request(url.replace('https://mb.example.com', ''), init)
      // called in process, the server never hears of an abort: the network's part is done here
      return url.includes('/v1/events') && r.body ? new Response(r.body.pipeThrough(new TransformStream(), { signal: init!.signal! }), r) : spoil.get(u.id)?.(init?.method ?? 'GET', url.replace('https://mb.example.com', ''), r) ?? r
    }
    const m = mac({ fetch, user: u, org, now: () => h.now().getTime(), ...o })
    macs.push(m)
    m.chat.start()
    if (o.enabled !== false) await until(() => m.chat.state().availability === 'ready' && m.requests.some((r) => r.path === '/v1/chat/rooms'), 'ready')
    await m.chat.setSidebarOpen(true, true)
    await turns()
    return m
  }
  /** time for everybody: the server's clock and sweep, and the Macs' own timers */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 5000) { h.advance(Math.min(5000, left)); await vi.advanceTimersByTimeAsync(Math.min(5000, left)); await turns(12); await h.chat.sweep(); await turns(12) }
  }
  const cut = (u: User, m: Mac) => { offline.add(u.id); m.s.abort?.abort() }
  /** Nico records, Max is in the calendar event and joins */
  const meeting = async () => {
    const a = await open(nico), b = await open(max)
    a.record('m1', 'Kundenstrategie', ['max@example.com', 'someone@customer.example'])
    await until(() => a.chat.state().room, 'room made')
    await until(() => b.chat.state().liveMeetings.length === 1, 'live meeting seen')
    const roomId = b.chat.state().liveMeetings[0].roomId
    expect(await b.chat.join({ roomId })).toEqual({ ok: true, value: true })
    await until(() => a.chat.state().room?.participants.length === 2, 'both in')
    return { a, b, roomId }
  }

  beforeEach(async () => {
    const path = join(server, 'test/harness.ts')
    const { harness } = await import(/* @vite-ignore */ path) as { harness(kind: string, o: object): Promise<Harness> }
    h = await harness('postgres', { env: { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, PUBLIC_URL: 'https://mb.example.com' } })
    ;[nico, max, lea] = [await h.user('Nico'), await h.user('Max'), await h.user('Lea')]
    org = await h.team(nico, [[max, 'editor'], [lea, 'editor']])
    fakeTimers()
  }, 30_000)
  afterEach(async () => {
    vi.useRealTimers()
    offline.clear(); spoil.clear(); proxy.clear()
    for (const m of macs.splice(0)) { m.s.stream = null; m.s.abort?.abort() }
    // requests still on their way finish before the database closes
    await turns()
    await h.close()
  })

  it('a meeting with a teammate: they see it, join it, and what is said reaches both', async () => {
    const { a, b } = await meeting()
    expect(b.s.recording).toBeNull()
    expect(a.chat.state().room).toMatchObject({ host: true, meetingId: 'm1', title: 'Kundenstrategie', invite: null })
    expect(await a.chat.send({ text: 'Hallo Max', mentions: [max.id] })).toEqual({ ok: true, value: true })
    await until(() => b.texts().includes('Hallo Max'))
    expect(a.chat.state().room!.messages).toHaveLength(1)
    const id = b.chat.state().room!.messages[0].id
    await b.chat.react(id, '👍')
    await until(() => a.chat.state().room!.messages[0].reactions[0]?.names[0] === 'Max')
    await b.chat.send({ text: 'Antwort', replyTo: id })
    await until(() => a.texts().includes('Antwort'))
    expect(a.chat.state().room!.messages[1].replyTo).toMatchObject({ authorName: 'Nico', excerpt: 'Hallo Max' })
    expect(await a.chat.deleteMessage(id)).toEqual({ ok: true, value: true })
    await until(() => !b.texts().includes('Hallo Max'))
  })

  it('tells the server a title, ids and nothing of the guests', async () => {
    const { a } = await meeting()
    const made = a.requests.find((r) => r.method === 'POST' && r.path === '/v1/chat/rooms')!
    expect(Object.keys(JSON.parse(made.body)).sort()).toEqual(['deviceId', 'inviteeUserIds', 'meetingId', 'title', 'withCode'])
    expect(JSON.parse(made.body).inviteeUserIds).toEqual([max.id])
    expect(JSON.stringify(a.requests)).not.toMatch(/@customer|max@example/)
  })

  it('an occurrence goes along only under the lease this Mac holds; refused once, the room is made without it and only once', async () => {
    const key = { icalUid: 'abc@google.com', recurrenceStartUtc: '2026-12-16T10:00:00.000Z' }
    const a = await open(nico)
    a.s.lease = key
    a.record('m1', 'Ohne Lease', ['max@example.com'])
    await until(() => a.chat.state().room)
    const makes = a.requests.filter((r) => r.method === 'POST' && r.path === '/v1/chat/rooms').map((r) => JSON.parse(r.body))
    expect(makes.map((m) => m.occurrence)).toEqual([key, undefined])
    a.stop()
    await until(() => a.requests.some((r) => r.path.endsWith('/stop')))
    await turns()
    await h.call('POST', '/v1/leases/acquire', { as: nico, org, body: { ...key, meetingId: null, holderName: 'Nico' } })
    a.record('m2', 'Mit Lease', ['max@example.com'])
    await until(() => a.chat.state().room)
    const b = await open(max)
    expect(b.chat.state().liveMeetings).toMatchObject([{ title: 'Mit Lease', eventId: 'event:abc@google.com' }])
  })

  it('a code brings in a teammate who was not invited; history starts with them, a wrong or foreign code does nothing', async () => {
    const { a } = await meeting()
    await a.chat.send({ text: 'vorher' })
    await until(() => a.chat.state().room!.messages[0]?.state === 'sent')
    const code = await a.chat.showCode()
    if (!code.ok) throw new Error(code.error)
    expect(code.value.code).toMatch(/^\d{6}$/)
    const c = await open(lea)
    expect(c.chat.state().liveMeetings).toEqual([])
    const before = c.requests.length
    const qr = a.chat.state().room!.invite!.qr.slice(3)
    expect(await c.chat.join({ code: qr.replace('mb.example.com', 'evil.example') })).toEqual({ ok: false, error: 'other_server' })
    expect(await c.chat.join({ code: qr.replace(org, 'other') })).toEqual({ ok: false, error: 'other_team' })
    expect(c.requests.length).toBe(before)
    expect(await c.chat.join({ code: code.value.code === '111111' ? '222222' : '111111' })).toEqual({ ok: false, error: 'wrong_code' })
    expect(await c.chat.join({ code: qr })).toEqual({ ok: true, value: true })
    await a.chat.send({ text: 'nachher' })
    await until(() => c.texts().includes('nachher'))
    expect(c.texts()).toEqual(['nachher'])
    expect(c.chat.state().room!.invite).toBeNull()
  })

  it('removing someone clears their chat at once, and only the code lets them back, to an empty chat', async () => {
    const { a, b, roomId } = await meeting()
    await a.chat.send({ text: 'geheim' })
    await until(() => b.texts().includes('geheim'))
    const kept = b.chat.state().savedVersion
    expect(await a.chat.removeParticipant(max.id)).toEqual({ ok: true, value: true })
    await until(() => !b.chat.state().room)
    expect(b.chat.state()).toMatchObject({ closed: { reason: 'removed' }, liveMeetings: [], takeover: null })
    expect(b.chat.state().savedVersion).toBeGreaterThan(kept)
    expect((await b.chat.join({ roomId })).ok).toBe(false)
    expect(b.chat.state().room).toBeNull()
    const code = await a.chat.showCode()
    expect(await b.chat.join({ code: code.ok ? code.value.code : '' })).toEqual({ ok: true, value: true })
    await turns()
    expect(b.texts()).toEqual([])
  })

  it('pausing and renaming reach everyone; stopping deletes the chat for all, and what was kept stays with them', async () => {
    const { a, b } = await meeting()
    a.s.recording!.paused = true; a.chat.recordingChanged()
    await until(() => b.chat.state().room!.phase === 'paused')
    expect(await a.chat.rename('Neuer Name')).toEqual({ ok: true, value: true })
    await until(() => b.chat.state().room!.title === 'Neuer Name')
    await b.chat.send({ text: 'Untergrenze 40k' })
    await until(() => a.texts().includes('Untergrenze 40k'))
    expect(await a.chat.pin(a.chat.state().room!.messages[0].id, true)).toEqual({ ok: true, value: true })
    expect(await b.chat.addTask({ text: 'Angebot schicken', assigneeId: nico.id })).toEqual({ ok: true, value: true })
    await until(() => a.chat.state().room!.saved.length === 2 && b.chat.state().room!.saved.length === 2)
    a.stop()
    expect(a.chat.state().room).toBeNull()
    await until(() => b.chat.state().closed?.reason === 'ended')
    expect(b.chat.state().room).toBeNull()
    expect(b.s.log).toEqual([])
    expect(await a.chat.savedFor('m1')).toEqual({ ok: false, error: 'shielded' })
    await a.chat.setSavedOpen(true)
    const saved = await a.chat.savedFor('m1')
    expect(saved.ok && saved.value.map((s) => [s.kind, s.text]).sort()).toEqual([['pin', 'Untergrenze 40k'], ['task', 'Angebot schicken']])
    const task = saved.ok ? saved.value.find((s) => s.kind === 'task')! : null
    expect(await a.chat.updateSaved(task!.id, { done: true })).toEqual({ ok: true, value: true })
    const c = await open(lea)
    await c.chat.setSavedOpen(true)
    expect(await c.chat.savedMeetings()).toEqual({ ok: true, value: [] })
  })

  it('a file goes up and comes down again as an image the page can show', async () => {
    const { a, b } = await meeting()
    const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pixels')])
    const f = a.chat.addDraft({ name: 'plan ä.png', mime: 'image/png', size: bytes.length, bytes })
    if (!f.ok) throw new Error(f.error)
    await a.chat.send({ text: '', files: [f.value.token] })
    await until(() => b.chat.state().room!.messages[0]?.files.length === 1)
    const file = b.chat.state().room!.messages[0].files[0]
    expect(file).toMatchObject({ name: 'plan ä.png', image: true })
    expect(await b.chat.image(file.id)).toEqual({ ok: true, value: `data:image/png;base64,${bytes.toString('base64')}` })
  })

  it('a minute without the server wipes a participant’s chat; less than that does not', async () => {
    const { a, b } = await meeting()
    await a.chat.send({ text: 'bleibt' })
    await until(() => b.texts().includes('bleibt'))
    cut(max, b)
    await pass(40_000)
    expect(b.chat.state()).toMatchObject({ connection: 'reconnecting' })
    expect(b.texts()).toEqual(['bleibt'])
    offline.delete(max.id)
    await pass(10_000)
    expect(b.chat.state().connection).toBe('online')
    cut(max, b)
    await pass(75_000)
    expect(b.chat.state()).toMatchObject({ room: null, closed: { reason: 'lost' } })
  }, 20_000)

  it('the host is gone: a participant is asked, records only after the button and the microphone, and the old host never gets it back alone', async () => {
    const { a, b } = await meeting()
    cut(nico, a)
    await pass(70_000)
    expect(b.chat.state().takeover).toMatchObject({ kind: 'host_lost', hostName: 'Nico' })
    expect(b.s.log).toEqual([])
    // by itself, as nobody could tell it: from now on Max may be recording
    expect(a.s.recording?.paused).toBe(true)
    expect(a.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'offline' }, takeover: null })
    expect(await a.chat.acceptTakeover()).toEqual({ ok: false, error: 'not_found' })
    const r = await b.chat.acceptTakeover()
    expect(r).toMatchObject({ ok: true, value: { meetingId: 'taken-1', gap: { from: expect.any(Number), to: expect.any(Number) } } })
    expect(b.s.log).toEqual(['microphone', 'start Kundenstrategie'])
    expect(b.chat.state()).toMatchObject({ takeover: null, room: { host: true, meetingId: 'taken-1' } })
    offline.delete(nico.id)
    await pass(20_000)
    expect(a.s.recording).toBeNull()
    expect(a.s.log).toEqual(['pause m1', 'stop m1'])
    expect(a.chat.state().takeover).toBeNull()
    expect(a.s.log).not.toContain('microphone')
    // back in as a participant, asks, is offered it, and only then takes it
    const live = a.chat.state().liveMeetings
    if (live.length) expect(await a.chat.join({ roomId: live[0].roomId })).toEqual({ ok: true, value: true })
    await until(() => a.chat.state().room)
    expect(a.chat.state().room!.host).toBe(false)
    expect(await a.chat.requestHost()).toEqual({ ok: true, value: true })
    await until(() => b.chat.state().room!.hostRequest?.name === 'Nico')
    expect(a.chat.state().takeover).toBeNull()
    expect(await b.chat.transferHost(nico.id)).toEqual({ ok: true, value: true })
    await until(() => a.chat.state().takeover?.kind === 'transfer')
    expect(b.s.recording).not.toBeNull()
    expect(a.s.recording).toBeNull()
    expect((await a.chat.acceptTakeover()).ok).toBe(true)
    expect(a.s.log.slice(-2)).toEqual(['microphone', 'start Kundenstrategie resume=m1'])
    await until(() => !b.s.recording)
    expect(b.s.log.at(-1)).toBe('stop taken-1')
    expect(b.chat.state().room).toMatchObject({ host: false })
  }, 20_000)

  it('alone and gone for over a minute: the recording waits paused, and goes on only after the button', async () => {
    const a = await open(nico)
    a.record('m1', 'Allein', ['max@example.com'])
    await until(() => a.chat.state().room)
    cut(nico, a)
    await pass(80_000)
    offline.delete(nico.id)
    await pass(10_000)
    expect(a.s.recording).toMatchObject({ id: 'm1', paused: true })
    expect(a.chat.holds('m1')).toBe(true)
    expect(a.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'lost_host' }, takeover: { kind: 'own' } })
    expect(a.s.log).toEqual(['pause m1'])
    a.s.mic = false
    expect(await a.chat.acceptTakeover()).toEqual({ ok: false, error: 'microphone' })
    expect(a.s.recording?.paused).toBe(true)
    a.s.mic = true
    expect(await a.chat.acceptTakeover()).toMatchObject({ ok: true, value: { meetingId: 'm1' } })
    expect(a.s.recording).toMatchObject({ id: 'm1', paused: false })
    expect(a.chat.state()).toMatchObject({ heldRecording: null, room: { host: true, phase: 'recording' } })
  }, 20_000)

  it('alone and nobody takes it in five minutes: the room is gone and the recording is saved, not left paused', async () => {
    const a = await open(nico)
    a.record('m1', 'Allein', ['max@example.com'])
    await until(() => a.chat.state().room)
    cut(nico, a)
    await pass(80_000)
    offline.delete(nico.id)
    await pass(10_000)
    expect(a.s.recording?.paused).toBe(true)
    await pass(330_000)
    expect(a.s.recording).toBeNull()
    expect(a.s.log).toEqual(['pause m1', 'stop m1'])
    expect(a.chat.state()).toMatchObject({ takeover: null, heldRecording: null, liveMeetings: [] })
  }, 30_000)

  it('offered to someone who cannot record: refused, and the host stays the host', async () => {
    const { a, b } = await meeting()
    b.s.recording = { id: 'own', title: 'Eigene', paused: false, shared: false, attendees: [] }
    await pass(20_000)
    expect(await a.chat.transferHost(max.id)).toEqual({ ok: false, error: 'cannot_host' })
    expect(a.chat.state().room!.host).toBe(true)
    expect(a.s.recording).not.toBeNull()
    expect(b.s.recording).toMatchObject({ id: 'own', paused: false })
  })

  it('the host on two devices: only the recording one is the host, and either can go without ending the other', async () => {
    const { a, b, roomId } = await meeting()
    const phone = await open(nico, { device: 'iphone-nico' })
    expect(await phone.chat.join({ roomId })).toEqual({ ok: true, value: true })
    expect(phone.chat.state().room).toMatchObject({ host: false, hostElsewhere: true })
    expect(phone.chat.state().takeover).toBeNull()
    await phone.chat.send({ text: 'vom iPhone' })
    await until(() => a.texts().includes('vom iPhone') && b.texts().includes('vom iPhone'))
    expect(a.chat.state().room!.participants).toHaveLength(2)
    expect(await phone.chat.leave()).toEqual({ ok: true, value: true })
    await pass(20_000)
    expect(a.chat.state().room).toMatchObject({ host: true, phase: 'recording' })
    expect(a.s.log).toEqual([])
    const second = await open(max, { device: 'iphone-max' })
    await second.chat.join({ roomId })
    await b.chat.leave()
    await turns()
    await a.chat.send({ text: 'noch da' })
    await until(() => second.texts().includes('noch da'))
    await a.chat.removeParticipant(max.id)
    await until(() => !second.chat.state().room)
  })

  it('whoever took over finds what was kept in the note it was recorded in, before and after the end; a stranger to the meeting finds nothing', async () => {
    const { a, b } = await meeting(), c = await open(lea)
    await a.chat.addNote({ text: 'Vor der Übergabe' })
    await until(() => b.chat.state().room!.saved.length === 1)
    cut(nico, a)
    await pass(70_000)
    expect(await b.chat.acceptTakeover()).toMatchObject({ ok: true, value: { meetingId: 'taken-1' } })
    await b.chat.addNote({ text: 'Nach der Übergabe' })
    for (const m of [b, c]) await m.chat.setSavedOpen(true)
    const kept = async (m: Mac, id: string) => { const r = await m.chat.savedFor(id); if (!r.ok) throw new Error(r.error); return r.value.map((i) => i.text).sort() }
    const all = ['Nach der Übergabe', 'Vor der Übergabe']
    expect(await kept(b, 'taken-1')).toEqual(all)
    b.stop()
    await until(() => b.requests.some((r) => r.path.endsWith('/stop'))); await turns()
    expect(await kept(b, 'taken-1')).toEqual(all)
    const list = await b.chat.savedMeetings()
    expect(list.ok && list.value.map((x) => x.items.length)).toEqual([2])
    // somebody who was never in it
    expect(await kept(c, 'm1')).toEqual([])
    // the first host sees what was kept while they were in
    offline.delete(nico.id)
    await pass(35_000)
    await a.chat.setSavedOpen(true)
    expect(await kept(a, 'm1')).toContain('Vor der Übergabe')
  }, 20_000)

  it('the yes to making the room is cut off and the network goes with it: the microphone stops before a colleague is offered the recording, and never both record', async () => {
    const a = await open(nico), b = await open(max)
    spoil.set(nico.id, (method, path, r) => { if (method !== 'POST' || path !== '/v1/chat/rooms') return r; cut(nico, a); return cutBody(r.status) })
    a.record('m1', 'Kundenstrategie', ['max@example.com'])
    await until(() => b.chat.state().liveMeetings.length === 1, 'made on the server')
    expect(await b.chat.join({ roomId: b.chat.state().liveMeetings[0].roomId })).toEqual({ ok: true, value: true })
    for (let i = 0; i < 16; i++) {
      await pass(5_000)
      if (b.chat.state().takeover) expect(a.s.recording).toMatchObject({ paused: true })
    }
    expect(b.chat.state().takeover).toMatchObject({ kind: 'host_lost' })
    expect(a.chat.state()).toMatchObject({ heldRecording: { meetingId: 'm1', reason: 'offline' } })
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    expect(a.s.recording).toMatchObject({ paused: true })
    offline.delete(nico.id); spoil.clear()
    await pass(30_000)
    expect(a.s.log).toEqual(['pause m1', 'stop m1'])
    expect(b.s.recording).toMatchObject({ id: 'taken-1', paused: false })
  }, 20_000)

  it('the yes to taking over is cut off: the same press records, and the server sees one host', async () => {
    const { a, b } = await meeting()
    await a.chat.transferHost(max.id)
    await until(() => b.chat.state().takeover)
    spoil.set(max.id, (_method, path, r) => { if (!path.endsWith('/host/claim')) return r; spoil.clear(); return cutBody(r.status) })
    expect(await b.chat.acceptTakeover()).toMatchObject({ ok: true, value: { meetingId: 'taken-1' } })
    await until(() => !a.s.recording)
    await pass(70_000)
    expect(b.s.recording).toMatchObject({ id: 'taken-1', paused: false })
    expect(b.chat.state().room).toMatchObject({ host: true, phase: 'recording' })
  }, 20_000)

  it('Stop after the role was lost ends the meeting for everyone at once; once somebody has taken over, the same request ends nothing', async () => {
    const { a, b, roomId } = await meeting()
    await b.chat.send({ text: 'geheim' })
    cut(nico, a); await pass(70_000)
    offline.delete(nico.id); await pass(10_000)
    expect(a.chat.state()).toMatchObject({ heldRecording: { reason: 'lost_host' }, takeover: { kind: 'own' } })
    a.stop()
    await until(() => b.chat.state().closed?.reason === 'ended')
    expect(b.chat.state()).toMatchObject({ room: null, takeover: null, liveMeetings: [] })
    expect(a.chat.state()).toMatchObject({ room: null, takeover: null, liveMeetings: [] })
    expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: nico, org })).status).toBe(404)
    // the next one: Max is faster than the Stop, which this Mac can only send later
    a.record('m2', 'Zweites', ['max@example.com'])
    await until(() => b.chat.state().liveMeetings.length === 1)
    const second = b.chat.state().liveMeetings[0].roomId
    await b.chat.join({ roomId: second })
    cut(nico, a); await pass(70_000)
    offline.delete(nico.id); await pass(5_000)
    offline.add(nico.id)
    a.stop()
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    offline.delete(nico.id); await pass(30_000)
    expect(a.requests.filter((r) => r.path === `/v1/chat/rooms/${second}/stop`).map((r) => JSON.parse(r.body).hostEpoch)).toContain(1)
    expect(b.s.recording).toMatchObject({ paused: false })
    expect(b.chat.state().room).toMatchObject({ roomId: second, host: true, phase: 'recording' })
    expect((await h.call('POST', `/v1/chat/rooms/${second}/stop`, { as: nico, org, body: { deviceId: 'mac-Nico', hostEpoch: 1 } })).status).toBe(409)
  }, 30_000)

  describe.each([...FOREIGN.slice(0, 4), ...FOREIGN_YES.slice(0, 2)])('%s from a proxy', (_what, foreign) => {
    it('for half a minute: the host stays the host and records on; Stop reaches the server once the proxy is gone', async () => {
      const { a, b, roomId } = await meeting()
      proxy.set(nico.id, foreign); await pass(30_000)
      expect(a.s.log).toEqual([])
      proxy.clear(); await pass(20_000)
      expect(a.chat.state()).toMatchObject({ connection: 'online', room: { roomId, host: true } })
      proxy.set(nico.id, foreign)
      a.stop(); await pass(20_000)
      expect(b.chat.state()).toMatchObject({ closed: null, room: { roomId } })
      proxy.clear(); await pass(10_000)
      expect(b.chat.state()).toMatchObject({ room: null, closed: { reason: 'ended' }, takeover: null })
      const told = a.requests.filter((r) => r.path.endsWith('/stop')).length
      await pass(30_000)
      expect(a.requests.filter((r) => r.path.endsWith('/stop')).length).toBe(told)
    }, 20_000)
    it('for longer than the minute: the microphone stops before a colleague is offered the recording, and never both record', async () => {
      const { a, b } = await meeting()
      proxy.set(nico.id, foreign)
      for (let i = 0; i < 16; i++) {
        await pass(5_000)
        if (b.chat.state().takeover) expect(a.s.recording).toMatchObject({ paused: true })
      }
      expect(a.s.log).toEqual(['pause m1'])
      expect((await b.chat.acceptTakeover()).ok).toBe(true)
      proxy.clear(); await pass(30_000)
      expect(a.s.log).toEqual(['pause m1', 'stop m1'])
      expect(b.s.recording).toMatchObject({ id: 'taken-1', paused: false })
    }, 20_000)
  })
  describe.each([...FOREIGN.slice(1, 2), ...FOREIGN_YES.slice(0, 2)])('%s to the last word of a host who', (_what, foreign) => {
    const records = (m: Mac) => !!m.s.recording && !m.s.recording.paused
    it.each([['signs out', (a: Mac) => { a.s.signedIn = false; a.chat.sessionChanged() }, 'pause m1'], ['switches the chat off', (a: Mac) => { void a.chat.setEnabled(false) }, 'stop m1']] as const)('%s: a colleague takes over, and never both record', async (_how, go, log) => {
      const { a, b } = await meeting()
      proxy.set(nico.id, foreign)
      go(a); await turns()
      for (let i = 0; i < 16; i++) { await pass(5_000); if (b.chat.state().takeover) expect(records(a)).toBe(false) }
      expect((await b.chat.acceptTakeover()).ok).toBe(true)
      await pass(20_000)
      expect([a.s.log, records(a), records(b)]).toEqual([[log], false, true])
    }, 20_000)
  })
  it('the server’s own 404: a heartbeat to an ended room saves the recording, and a Stop whose yes was cut off is asked once more', async () => {
    const codes: string[] = [], own = (method: string, path: string, r: Response) => { if (r.status === 404) void r.clone().json().then((x: { error: string }) => codes.push(`${method} ${path.split('/').at(-1)} ${x.error}`)); return r }
    const { a, roomId } = await meeting()
    spoil.set(nico.id, own)
    // the end is heard of by the heartbeat only
    await pass(5_000)
    a.s.stream = null; a.s.abort?.abort()
    const key = { deviceId: 'mac-Nico', hostEpoch: 1 }
    expect((await h.call('POST', `/v1/chat/rooms/${roomId}/stop`, { as: nico, org, body: key })).status).toBe(200)
    await pass(20_000)
    expect(codes).toEqual(['POST heartbeat not_found'])
    expect(a.s.log).toEqual(['pause m1', 'stop m1'])
    codes.length = 0
    a.record('m2', 'Zweites', ['max@example.com'])
    await until(() => a.chat.state().room?.host)
    let cuts = 0
    spoil.set(nico.id, (method, path, r) => (path.endsWith('/stop') && !cuts++ ? cutBody(r.status) : own(method, path, r)))
    const before = a.requests.filter((r) => r.path.endsWith('/stop')).length
    a.stop(); await pass(30_000)
    expect(codes).toEqual(['POST stop not_found'])
    expect(a.requests.filter((r) => r.path.endsWith('/stop')).length).toBe(before + 2)
  }, 20_000)

  it('another room of the same person for the same event leaves a new recording alone: hosted on their phone, or ended here a moment ago', async () => {
    const key = { icalUid: 'abc@google.com', recurrenceStartUtc: '2026-12-16T10:00:00.000Z' }
    await h.call('POST', '/v1/leases/acquire', { as: nico, org, body: { ...key, meetingId: null, holderName: 'Nico' } })
    expect((await h.call('POST', '/v1/chat/rooms', { as: nico, org, body: { meetingId: 'phone-note', title: 'T', deviceId: 'iphone', inviteeUserIds: [max.id], withCode: false, occurrence: key } })).status).toBe(201)
    const a = await open(nico)
    a.s.lease = key
    a.record('m1', 'Am Mac', [], false)
    expect(await a.chat.invite([max.id])).toEqual({ ok: false, error: 'taken' })
    await pass(20_000)
    expect(a.s.log).toEqual([])
    expect(a.s.recording).toMatchObject({ id: 'm1', paused: false })
    expect(a.chat.state().heldRecording).toBeNull()
  }, 20_000)
  it('stopped offline and a new note of the same event at once: it goes on recording', async () => {
    const key = { icalUid: 'abc@google.com', recurrenceStartUtc: '2026-12-16T10:00:00.000Z' }
    await h.call('POST', '/v1/leases/acquire', { as: nico, org, body: { ...key, meetingId: null, holderName: 'Nico' } })
    const a = await open(nico)
    a.s.lease = key
    a.record('m1', 'Erste Notiz', ['max@example.com'])
    await until(() => a.chat.state().room)
    offline.add(nico.id); a.stop(); await turns(); offline.delete(nico.id)
    a.record('m2', 'Zweite Notiz', ['max@example.com'])
    await pass(30_000)
    expect(a.requests.filter((r) => r.method === 'POST' && r.path === '/v1/chat/rooms')).toHaveLength(2)
    expect(a.s.log).toEqual([])
    expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
  }, 20_000)

  describe('the app went down as host, and a new note of the same event records', () => {
    const key = { icalUid: 'abc@google.com', recurrenceStartUtc: '2026-12-16T10:00:00.000Z' }
    const lease = () => h.call('POST', '/v1/leases/acquire', { as: nico, org, body: { ...key, meetingId: null, holderName: 'Nico' } })
    /** Nico hosts m1 with Max in it, something is said and something kept, and then the app is gone without a word */
    const crashed = async (o: { device?: string } = {}) => {
      await lease()
      const hosted = new Map<string, number>(), a = await open(nico, { hosted, line: 'dead', ...o }), b = await open(max)
      a.s.lease = key
      a.record('m1', 'Erste Notiz', ['max@example.com'])
      await until(() => b.chat.state().liveMeetings.length === 1)
      const roomId = b.chat.state().liveMeetings[0].roomId
      await b.chat.join({ roomId })
      await b.chat.send({ text: 'nur im Chat' })
      expect(await b.chat.addNote({ text: 'aufgehoben' })).toEqual({ ok: true, value: true })
      // a dead process: nothing of it reaches the server any more
      a.s.stream = null; a.s.abort?.abort()
      offline.add('dead')
      const restart = async () => {
        const again = await open(nico, { hosted, ...o })
        await lease()
        again.s.lease = key
        return again
      }
      return { b, roomId, restart }
    }
    const stops = (m: Mac, roomId: string) => m.requests.filter((r) => r.path === `/v1/chat/rooms/${roomId}/stop`).map((r) => JSON.parse(r.body))
    const savedBy = async (u: User) => (await h.call('GET', '/v1/chat/saved', { as: u, org })).json.items.map((i: { text: string }) => i.text)

    it.each([['at once', 5_000, 'active'], ['while Max is being asked', 65_000, 'handover'], ['once anybody may take it', 100_000, 'frozen']])('back %s: the old room ends, nobody is offered it, what was kept stays, and the new note gets a chat', async (_how, ms, state) => {
      const { b, roomId, restart } = await crashed()
      await pass(ms)
      expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: nico, org })).json.room.state).toBe(state)
      const a = await restart()
      a.record('m2', 'Zweite Notiz', ['max@example.com'])
      await until(() => stops(a, roomId).length, 'told')
      await until(() => a.chat.state().room, 'new room')
      expect(stops(a, roomId)[0]).toEqual({ deviceId: 'mac-Nico', hostEpoch: 1 })
      expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: max, org })).status).toBe(404)
      await until(() => b.chat.state().liveMeetings.length === 1 && b.chat.state().liveMeetings[0].title === 'Zweite Notiz', 'Max sees the new one')
      await pass(130_000)
      expect(b.chat.state().takeover).toBeNull()
      expect(b.s.log).toEqual([])
      expect(a.s.log).toEqual([])
      expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
      expect(a.chat.state().room).toMatchObject({ host: true, meetingId: 'm2' })
      expect(await savedBy(max)).toEqual(['aufgehoben'])
      expect(await savedBy(nico)).toEqual(['aufgehoben'])
    }, 30_000)

    describe('“take over” was pressed for the old room first, and its answer was lost', () => {
      const cutLine = (): Response => { throw new Error('socket hang up') }
      /** frozen, this Mac is back and the person presses. claim: what becomes of that; blind: the room can't be read either for as long as the press lasts */
      const pressed = async (claim: 'foreign' | 'cut' | 'done', blind: boolean) => {
        const { b, roomId, restart } = await crashed()
        await pass(100_000)
        const a = await restart(), at = `/v1/chat/rooms/${roomId}`
        await until(() => a.chat.state().takeover?.kind === 'own', 'own room offered')
        proxy.set(nico.id, (method, path) => {
          if (path === `${at}/host/claim` && claim !== 'done') return claim === 'cut' ? cutLine() : FOREIGN[1][1]()
          return blind && method === 'GET' && path === at ? cutLine() : undefined
        })
        if (claim === 'done') spoil.set(nico.id, (_method, path, r) => (path === `${at}/host/claim` ? cutBody(r.status) : r))
        const press = a.chat.acceptTakeover()
        for (let i = 0; i < 4; i++) { await turns(); await vi.advanceTimersByTimeAsync(2_000) }
        expect(await press).toEqual({ ok: false, error: 'network' })
        expect(a.s.recording).toBeNull()
        proxy.clear(); spoil.clear()
        const room = async (as: User) => (await h.call('GET', at, { as, org }))
        expect((await room(max)).json.room.state).toBe(claim === 'done' ? 'active' : 'frozen')
        return { a, b, roomId, room }
      }
      /** the new note records, the old room is over, and Max is asked nothing */
      const alone = async (x: Awaited<ReturnType<typeof pressed>>, epoch: number) => {
        const { a, b, roomId, room } = x
        a.record('m2', 'Zweite Notiz', ['max@example.com'])
        for (let i = 0; i < 30; i++) { await pass(5_000); expect(b.chat.state().takeover).toBeNull() }
        // asked for once more before the new room is made, and only ever with a turn the server is known to have given this Mac (contract 4f)
        expect(stops(a, roomId)).toEqual([epoch, epoch].map((hostEpoch) => ({ deviceId: 'mac-Nico', hostEpoch })))
        expect((await room(max)).status).toBe(404)
        expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
        expect(a.s.log.filter((l) => l !== 'microphone')).toEqual([])
        expect(b.s.log).toEqual([])
        expect(await savedBy(max)).toEqual(['aufgehoben'])
      }
      it.each([['foreign', false], ['cut', false], ['cut', true]] as const)('it never got there (%s, the room unreadable too: %s): the new note ends the old room', async (claim, blind) => {
        await alone(await pressed(claim, blind), 1)
      }, 30_000)
      it('the server had done it: this Mac is host again without recording, and the new note ends that turn', async () => {
        await alone(await pressed('done', true), 2)
      }, 30_000)
      it('the server had done it, the app is started anew, and that turn has run out: ended all the same', async () => {
        const x = await pressed('done', true)
        await pass(5_000)
        x.a.s.stream = null; x.a.s.abort?.abort()
        const a = await open(nico, { hosted: x.a.hosted })
        a.s.lease = key
        await pass(100_000)
        expect((await x.room(max)).json.room.state).toBe('frozen')
        await alone({ ...x, a }, 2)
      }, 30_000)
      it('the server had done it, and that turn has run out as well: ended all the same', async () => {
        const x = await pressed('done', true)
        await pass(100_000)
        expect((await x.room(max)).json.room.state).toBe('frozen')
        await alone(x, 2)
      }, 30_000)
      it('it was done, but the recorder didn’t start: the new note ends that turn', async () => {
        const { b, roomId, restart } = await crashed()
        await pass(100_000)
        const a = await restart()
        await until(() => a.chat.state().takeover?.kind === 'own')
        a.s.starts = false
        expect(await a.chat.acceptTakeover()).toEqual({ ok: false, error: 'failed' })
        a.s.log.length = 0
        await pass(70_000)
        a.record('m2', 'Zweite Notiz', ['max@example.com'])
        await pass(20_000)
        expect(new Set(stops(a, roomId).map((s) => s.hostEpoch))).toEqual(new Set([2]))
        expect(b.chat.state().takeover).toBeNull()
        expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: max, org })).status).toBe(404)
      }, 30_000)
      it.each([['this Mac knows', true], ['this Mac doesn’t know yet', false]])('Max took over meanwhile (%s): his room and recording stay', async (_how, heard) => {
        const { a, b, roomId } = await pressed('cut', true)
        if (!heard) { a.s.stream = null; a.s.abort?.abort() }
        expect((await b.chat.acceptTakeover()).ok).toBe(true)
        await turns()
        a.record('m2', 'Zweite Notiz', [], false)
        await pass(60_000)
        // never with the turn he has: this Mac's own old one, refused once
        expect(stops(a, roomId)).toEqual(heard ? [] : [{ deviceId: 'mac-Nico', hostEpoch: 1 }])
        expect(b.chat.state()).toMatchObject({ closed: null, room: { roomId, host: true } })
        expect(b.s.recording).toMatchObject({ paused: false })
        expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
      }, 30_000)
      it('their phone took it meanwhile, with the very turn this Mac had asked for: never ended from here, recording or gone', async () => {
        const { a, roomId, room } = await pressed('cut', true)
        expect((await h.call('POST', `/v1/chat/rooms/${roomId}/host/claim`, { as: nico, org, body: { deviceId: 'iphone', micConfirmed: true } })).json.room.member.hostEpoch).toBe(2)
        await turns()
        a.record('m2', 'Zweite Notiz', [], false)
        await pass(30_000)
        expect(stops(a, roomId)).toEqual([])
        await pass(70_000)
        expect((await room(nico)).status).toBe(200)
        expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
      }, 30_000)
    })

    it('Max has taken over by then: his room and recording stay, and nothing is asked to stop', async () => {
      const { b, roomId, restart } = await crashed()
      await pass(65_000)
      await until(() => b.chat.state().takeover?.kind === 'host_lost')
      expect((await b.chat.acceptTakeover()).ok).toBe(true)
      const a = await restart()
      a.record('m2', 'Zweite Notiz', ['max@example.com'])
      await pass(30_000)
      expect(stops(a, roomId)).toEqual([])
      expect(b.s.recording).toMatchObject({ paused: false })
      expect(b.chat.state().room).toMatchObject({ roomId, host: true })
      expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
      expect(a.s.log).toEqual([])
    }, 30_000)

    it('Max takes over just before the stop arrives: the server refuses it, once, and both keep what they have', async () => {
      const { b, roomId, restart } = await crashed()
      await pass(65_000)
      const a = await restart()
      // this Mac's list still says nobody has it
      a.s.stream = null; a.s.abort?.abort()
      expect((await b.chat.acceptTakeover()).ok).toBe(true)
      a.record('m2', 'Zweite Notiz', [], false)
      await until(() => stops(a, roomId).length)
      await pass(30_000)
      expect(stops(a, roomId)).toEqual([{ deviceId: 'mac-Nico', hostEpoch: 1 }])
      expect(b.chat.state().room).toMatchObject({ roomId, host: true })
      expect(b.s.recording).toMatchObject({ paused: false })
      expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
    }, 30_000)

    it('it was their other device: never told to stop, in any state', async () => {
      const { roomId } = await crashed({ device: 'iphone' })
      const a = await open(nico)
      a.s.lease = key
      a.record('m2', 'Am Mac', [], false)
      await pass(100_000)
      expect(stops(a, roomId)).toEqual([])
      expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: nico, org })).json.room.state).toBe('frozen')
      expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
    }, 30_000)

    it('their phone took it over after that and is gone too: this Mac’s old turn as host ends nothing', async () => {
      const { roomId, restart } = await crashed()
      await pass(65_000)
      expect((await h.call('POST', `/v1/chat/rooms/${roomId}/host/claim`, { as: nico, org, body: { deviceId: 'iphone', micConfirmed: true } })).status).toBe(200)
      await pass(65_000)
      const a = await restart()
      a.record('m2', 'Zweite Notiz', [], false)
      await pass(20_000)
      expect(stops(a, roomId).filter((s) => s.hostEpoch !== 1)).toEqual([])
      expect(stops(a, roomId).length).toBeLessThanOrEqual(1)
      expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: nico, org })).status).toBe(200)
      expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
    }, 30_000)

    it('Max took it over and has the event’s lease: the room he records for is his, though it names Nico’s note', async () => {
      const { b, roomId } = await crashed()
      await pass(65_000)
      expect((await b.chat.acceptTakeover()).ok).toBe(true)
      b.s.lease = key
      b.chat.recordingChanged()
      await pass(30_000)
      expect(stops(b, roomId)).toEqual([])
      expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: max, org })).status).toBe(200)
      expect(b.chat.state().room).toMatchObject({ roomId, host: true })
      expect(b.s.recording).toMatchObject({ paused: false })
    }, 30_000)
    it('another event, or none: the old room is not touched', async () => {
      const { roomId, restart } = await crashed()
      const a = await restart()
      a.s.lease = null
      a.record('m2', 'Ohne Termin', [], false)
      await pass(10_000)
      a.s.lease = { ...key, recurrenceStartUtc: '2026-12-23T10:00:00.000Z' }
      a.chat.recordingChanged()
      await pass(10_000)
      expect(stops(a, roomId)).toEqual([])
      expect((await h.call('GET', `/v1/chat/rooms/${roomId}`, { as: nico, org })).status).toBe(200)
    }, 30_000)
  })

  it('the recording was handed over and this Mac missed the event: it stops within seconds, not with the ordinary heartbeat', async () => {
    const { a, b } = await meeting()
    await pass(20_000)
    expect(await a.chat.transferHost(max.id)).toEqual({ ok: true, value: true })
    await until(() => b.chat.state().takeover?.kind === 'transfer')
    // the stream is dead without anybody noticing; requests still arrive
    a.s.stream = null; a.s.abort?.abort()
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    await pass(5_000)
    expect(b.s.recording).toMatchObject({ paused: false })
    expect(a.s.log).toEqual(['pause m1', 'stop m1'])
    expect(a.s.log).not.toContain('microphone')
  }, 20_000)
  it('an offer nobody takes: the host beats faster only while it is open, and goes on recording', async () => {
    const { a, roomId } = await meeting()
    const beats = () => a.requests.filter((r) => r.path === `/v1/chat/rooms/${roomId}/heartbeat`).length
    expect(await a.chat.transferHost(max.id)).toEqual({ ok: true, value: true })
    const before = beats()
    await pass(30_000)
    expect(beats() - before).toBeGreaterThanOrEqual(5)
    await pass(10_000)
    const after = beats()
    await pass(60_000)
    expect(beats() - after).toBeLessThanOrEqual(5)
    expect(a.s.log).toEqual([])
    expect(a.chat.state().room).toMatchObject({ host: true })
  }, 20_000)

  it('two people edit the same task: the second is told, sees the first one’s words, and nothing is overwritten unseen', async () => {
    const { a, b } = await meeting()
    await a.chat.addTask({ text: 'v1' })
    await until(() => b.chat.state().room!.saved.length === 1)
    const { id, version } = b.chat.state().room!.saved[0]
    expect(await a.chat.updateSaved(id, { baseVersion: version, text: 'Nicos Fassung' })).toEqual({ ok: true, value: true })
    await until(() => b.chat.state().room!.saved[0].text === 'Nicos Fassung')
    expect(await b.chat.updateSaved(id, { baseVersion: version, text: 'Max' })).toEqual({ ok: false, error: 'conflict' })
    expect(a.chat.state().room!.saved.map((s) => s.text)).toEqual(['Nicos Fassung'])
    expect(await b.chat.updateSaved(id, { baseVersion: b.chat.state().room!.saved[0].version, text: 'Beide' })).toEqual({ ok: true, value: true })
    await until(() => a.chat.state().room!.saved[0].text === 'Beide')
    // ticking off needs no version from the page
    expect(await a.chat.updateSaved(id, { done: true })).toEqual({ ok: true, value: true })
  })

  it('switched off as host: the room is stopped, and then nothing more is asked', async () => {
    const { a, b } = await meeting()
    await a.chat.setEnabled(false)
    await until(() => b.chat.state().closed?.reason === 'ended')
    const n = a.requests.length
    await pass(60_000)
    expect(a.requests.length).toBe(n)
    expect(a.s.recording).toMatchObject({ id: 'm1', paused: false })
    expect(a.chat.state()).toMatchObject({ enabled: false, availability: 'off', room: null, liveMeetings: [] })
  })
})
