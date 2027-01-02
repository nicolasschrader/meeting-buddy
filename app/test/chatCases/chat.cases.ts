import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fetch } from '../../src/main/teamSync/client'
import { cutBody, fakeTimers, mac, turns, until, type Mac } from '../helpers/liveChat'
import { claim } from './claim'

// [B1] and [B2]: the Mac's live chat against the team server's own code (Postgres in PGlite, its clock, its sweep). C-01 to C-41
type User = { id: string; name: string; email: string }
type Harness = {
  app: { request(path: string, init?: RequestInit): Promise<Response> }; chat: { sweep(): Promise<void> }; advance(ms: number): void; now(): Date; close(): Promise<void>
  user(name: string): Promise<User>; team(owner: User, members: Array<[User, string]>): Promise<string>
  call(method: string, path: string, o: object): Promise<{ status: number; json: Record<string, any> }>
}
type Answer = (method: string, path: string) => Response | undefined
const SERVER = 'https://mb.example.com', server = join(__dirname, '../../../server')
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const page = (status: number) => new Response('<html>Sign in</html>', { status, headers: { 'content-type': 'text/html' } })
const yes = () => json({ ok: true }), noRoom = () => json({ error: 'not_found' }, 404)

let h: Harness, nico: User, max: User, org: string
const macs: Mac[] = [], offline = new Set<string>()
/** by person: an answer in the server's place, which then never hears of the request. undefined: this one gets through */
const proxy = new Map<string, Answer>()
/** by person: what becomes of the server's answer on its way back, once it has done what was asked */
const spoil = new Map<string, (path: string, r: Response) => Response>()
/** people whose session the server no longer knows */
const revoked = new Set<string>()

beforeEach(async () => {
  if (!existsSync(join(server, 'node_modules/@electric-sql/pglite'))) throw new Error('The packages of server/ are missing: pnpm -C server install --frozen-lockfile')
  const { harness } = await import(/* @vite-ignore */ join(server, 'test/harness.ts')) as { harness(kind: string, o: object): Promise<Harness> }
  h = await harness('postgres', { env: { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, PUBLIC_URL: SERVER } })
  ;[nico, max] = [await h.user('Nico'), await h.user('Max')]
  org = await h.team(nico, [[max, 'editor']])
  fakeTimers()
})
afterEach(async () => {
  vi.useRealTimers()
  offline.clear(); proxy.clear(); spoil.clear(); revoked.clear()
  for (const m of macs.splice(0)) { m.s.stream = null; m.s.abort?.abort() }
  await turns()
  await h.close()
})

async function open(u: User, o: { hosted?: Map<string, number>; line?: string } = {}) {
  const fetch: Fetch = async (url, init) => {
    if (offline.has(o.line ?? u.id)) throw new Error('offline')
    const path = url.replace(SERVER, ''), between = path.startsWith('/v1/chat/') && proxy.get(u.id)?.(init?.method ?? 'GET', path)
    if (between) return between
    const r = await h.app.request(path, revoked.has(u.id) ? { ...init, headers: { ...init!.headers as Record<string, string>, authorization: 'Bearer session:gone' } } : init)
    return path.startsWith('/v1/events') && r.body ? new Response(r.body.pipeThrough(new TransformStream(), { signal: init!.signal! }), r) : spoil.get(u.id)?.(path, r) ?? r
  }
  const m = mac({ fetch, user: u, org, now: () => h.now().getTime(), ...o })
  macs.push(m)
  m.chat.start()
  await until(() => m.chat.state().availability === 'ready' && m.requests.some((r) => r.path === '/v1/chat/rooms'), 'ready')
  await turns()
  return m
}
/** time for everybody: the server's clock and sweep, and the Macs' own timers */
async function pass(ms: number, each = () => {}) {
  for (let left = ms; left > 0; left -= 5000) { h.advance(Math.min(5000, left)); await vi.advanceTimersByTimeAsync(Math.min(5000, left)); await turns(12); await h.chat.sweep(); await turns(12); each() }
}
/** Nico records. Max is invited, and in the room unless alone */
async function meeting(alone = false) {
  const a = await open(nico), b = await open(max)
  a.record('m1', 'Erfunden', ['max@example.com'])
  await until(() => a.chat.state().room, 'room made')
  await until(() => b.chat.state().liveMeetings.length === 1, 'live meeting seen')
  const roomId = b.chat.state().liveMeetings[0].roomId
  if (!alone) {
    expect(await b.chat.join({ roomId })).toEqual({ ok: true, value: true })
    await until(() => a.chat.state().room?.participants.length === 2, 'both in')
  }
  return { a, b, roomId }
}
const deaf = (m: Mac) => { m.s.stream = null; m.s.abort?.abort() }
const records = (m: Mac) => !!m.s.recording && !m.s.recording.paused
const stops = (m: Mac, roomId: string) => m.requests.filter((r) => r.path === `/v1/chat/rooms/${roomId}/stop`).map((r) => JSON.parse(r.body).hostEpoch as number)
const room = (roomId: string, as = nico) => h.call('GET', `/v1/chat/rooms/${roomId}`, { as, org })
const only = (end: string, answer: () => Response): Answer => (_method, path) => (path.endsWith(end) ? answer() : undefined)

describe('[B1-1] letzter Stop nach Abmelden oder Abschalten', () => {
  const WAYS: Array<[string, (a: Mac) => void]> = [
    ['abgemeldet', (a) => { a.s.signedIn = false; a.chat.sessionChanged() }],
    ['Chat abgeschaltet', (a) => { void a.chat.setEnabled(false) }],
  ]
  describe.each(WAYS)('%s', (_how, go) => {
    describe.each([['fremdes Ja', yes], ['fremdes „Raum weg“', noRoom]])('%s', (_what, foreign) => {
      it('Fund: Max im Raum übernimmt, und nie nehmen beide auf', async () => {
        const { a, b } = await meeting()
        proxy.set(nico.id, foreign)
        go(a)
        await pass(80_000)
        expect(stops(a, b.chat.state().room!.roomId)).toContain(1)
        expect(b.chat.state().takeover).toMatchObject({ kind: 'host_lost' })
        expect((await b.chat.acceptTakeover()).ok).toBe(true)
        expect(records(b)).toBe(true)
        claim(records(a)).toBe(false)
      })
      it('Fund: allein im Raum läuft das Mikrofon nicht über die Minute, solange der Server den Raum noch hat', async () => {
        const { a, roomId } = await meeting(true)
        proxy.set(nico.id, foreign)
        go(a)
        await pass(80_000)
        expect(stops(a, roomId)).toContain(1)
        expect((await room(roomId)).status).toBe(200)
        claim(records(a)).toBe(false)
      })
    })
    it('Kontrolle: das Ja des eigenen Servers beendet den Raum, die Aufnahme läuft weiter', async () => {
      const { a, b, roomId } = await meeting()
      go(a)
      await pass(80_000)
      expect((await room(roomId)).status).toBe(404)
      expect(b.chat.state()).toMatchObject({ takeover: null, closed: { reason: 'ended' } })
      expect([records(a), a.s.log]).toEqual([true, []])
    })
    it('Kontrolle: das Ja ging verloren, das „Raum weg“ des eigenen Servers zählt, die Aufnahme läuft weiter', async () => {
      const { a, roomId } = await meeting()
      let cuts = 0
      spoil.set(nico.id, (path, r) => (path.endsWith('/stop') && !cuts++ ? cutBody(r.status) : r))
      go(a)
      await pass(80_000)
      expect(stops(a, roomId)).toEqual([1, 1])
      expect([records(a), a.s.log]).toEqual([true, []])
    })
    it.each([['eine fremde Anmeldeseite', () => { proxy.set(nico.id, () => page(200)) }], ['gar keine Antwort', () => { offline.add(nico.id) }]])('Kontrolle: %s: das Mikrofon ist aus, bevor jemand gefragt wird', async (_what, disturb) => {
      const { a, b } = await meeting()
      disturb()
      go(a)
      await pass(80_000, () => { if (b.chat.state().takeover) expect(records(a)).toBe(false) })
      expect((await b.chat.acceptTakeover()).ok).toBe(true)
      expect([records(a), records(b)]).toEqual([false, true])
    })
  })
})

describe('[B1-2] Lebenszeichen mit Ablehnung', () => {
  const beats = (m: Mac) => m.requests.filter((r) => r.path.endsWith('/heartbeat')).length
  /** half a minute in which somebody else answers the heartbeats; the server would have said yes */
  const half = async (answer: () => Response) => {
    const { a, b, roomId } = await meeting()
    const before = beats(a)
    proxy.set(nico.id, only('/heartbeat', answer))
    await pass(30_000)
    expect(beats(a)).toBeGreaterThan(before)
    expect((await room(roomId)).json.room).toMatchObject({ state: 'active', member: { isHost: true, hostEpoch: 1 } })
    return { a, b, roomId }
  }
  it.each([['„nicht angemeldet“', () => json({ error: 'unauthenticated' }, 401)], ['„nicht der Host“', () => json({ error: 'not_host' }, 409)], ['„Raum weg“', noRoom]])('Fund: fremdes %s, eine halbe Minute lang: die Aufnahme läuft weiter', async (_what, answer) => {
    const { a } = await half(answer)
    claim([records(a), a.s.log]).toEqual([true, []])
  })
  it.each([['eine fremde 404-Seite', () => page(404)], ['eine fremde 401-Seite', () => page(401)], ['„nicht der Host“ mit Status 503', () => json({ error: 'not_host' }, 503)]])('Kontrolle: %s, eine halbe Minute lang: die Aufnahme läuft weiter', async (_what, answer) => {
    const { a, roomId } = await half(answer)
    expect([records(a), a.s.log]).toEqual([true, []])
    proxy.clear()
    await pass(20_000)
    expect(a.chat.state()).toMatchObject({ connection: 'online', room: { roomId, host: true } })
  })
  it('Kontrolle: das eigene „nicht der Host“: jemand hat übernommen, das Mikrofon geht aus, das Aufgenommene ist gespeichert', async () => {
    const { a, b, roomId } = await meeting()
    // within the minute, without events and without the list of rooms: only the heartbeat can tell
    deaf(a)
    proxy.set(nico.id, (_method, path) => (path === '/v1/chat/rooms' ? page(502) : undefined))
    expect((await h.call('POST', `/v1/chat/rooms/${roomId}/host/transfer`, { as: nico, org, body: { deviceId: 'mac-Nico', hostEpoch: 1, userId: max.id } })).status).toBe(200)
    await until(() => b.chat.state().takeover?.kind === 'transfer', 'offered')
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    expect(a.s.log).toEqual([])
    const told: number[] = []
    spoil.set(nico.id, (path, x) => { if (path.endsWith('/heartbeat')) told.push(x.status); return x })
    await pass(20_000)
    expect(told[0]).toBe(409)
    expect([a.s.log, records(b)]).toEqual([['pause m1', 'stop m1'], true])
  })
  it('Kontrolle: das eigene „Raum weg“: die Aufnahme ist beendet und gespeichert', async () => {
    const { a, roomId } = await meeting()
    deaf(a)
    expect((await h.call('POST', `/v1/chat/rooms/${roomId}/stop`, { as: nico, org, body: { deviceId: 'mac-Nico', hostEpoch: 1 } })).status).toBe(200)
    await pass(20_000)
    expect(a.s.log).toEqual(['pause m1', 'stop m1'])
  })
  it('Kontrolle: das eigene „nicht angemeldet“: die Aufnahme pausiert, der Chat ist abgemeldet', async () => {
    const { a } = await meeting()
    revoked.add(nico.id)
    await pass(20_000)
    expect(a.s.log).toEqual(['pause m1'])
    expect(a.chat.state()).toMatchObject({ availability: 'signed-out', heldRecording: { meetingId: 'm1' } })
  })
})

describe('[B1-3] Stop gedrückt', () => {
  it.each([['Ja', yes], ['„Raum weg“', noRoom]])('Fund: fremdes %s: sobald der eigene Server wieder antwortet, endet der Raum', async (_what, answer) => {
    const { a, roomId } = await meeting()
    proxy.set(nico.id, only('/stop', answer))
    a.stop()
    await pass(20_000)
    expect(stops(a, roomId).length).toBeGreaterThan(0)
    expect((await room(roomId, max)).status).toBe(200)
    proxy.clear()
    await pass(20_000)
    claim((await room(roomId, max)).status).toBe(404)
  })
  it('Kontrolle: das eigene Ja: einmal gesagt, und niemand wird gefragt', async () => {
    const { a, b, roomId } = await meeting()
    a.stop()
    await pass(80_000)
    expect(stops(a, roomId)).toEqual([1])
    expect((await room(roomId, max)).status).toBe(404)
    expect(b.chat.state()).toMatchObject({ takeover: null, closed: { reason: 'ended' } })
  })
  it('Kontrolle: das Ja ging verloren: einmal nachgefragt, dann Ruhe', async () => {
    const { a, roomId } = await meeting()
    let cuts = 0
    spoil.set(nico.id, (path, r) => (path.endsWith('/stop') && !cuts++ ? cutBody(r.status) : r))
    a.stop()
    await pass(60_000)
    expect(stops(a, roomId)).toEqual([1, 1])
  })
  it.each([['eine fremde Anmeldeseite', () => { proxy.set(nico.id, only('/stop', () => page(200))) }], ['gar keine Antwort', () => { offline.add(nico.id) }]])('Kontrolle: %s: wiederholt, bis der eigene Server den Raum beendet', async (_what, disturb) => {
    const { a, roomId } = await meeting()
    disturb()
    a.stop()
    await pass(20_000)
    expect((await room(roomId, max)).status).toBe(200)
    proxy.clear(); offline.clear()
    await pass(20_000)
    expect((await room(roomId, max)).status).toBe(404)
  })
})

describe('[B1-4] zwischengespeicherte Antwort und toter Strom', () => {
  it('Fund: ein altes Ja auf jedes Lebenszeichen: das Mikrofon ist aus, bevor Max übernimmt', async () => {
    const { a, b } = await meeting()
    // the whole answer with its headers, as a cache would repeat it
    let old: Response | null = null
    spoil.set(nico.id, (path, r) => { if (path.endsWith('/heartbeat') && r.ok) old = r.clone(); return r })
    await pass(20_000)
    expect(await old!.clone().text()).toMatch(/"ok":true/)
    deaf(a)
    proxy.set(nico.id, (_method, path) => (path.endsWith('/heartbeat') ? old!.clone() : page(502)))
    let both = false
    await pass(80_000, () => { if (b.chat.state().takeover && records(a)) both = true })
    expect(b.chat.state().takeover).toMatchObject({ kind: 'host_lost' })
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    expect(records(b)).toBe(true)
    claim([both, records(a)]).toEqual([false, false])
  })
  it('Kontrolle: toter Strom, aber der eigene Server antwortet: die Aufnahme läuft über die Minute weiter', async () => {
    const { a, b } = await meeting()
    deaf(a)
    await pass(120_000)
    expect([records(a), a.s.log, b.chat.state().takeover]).toEqual([true, [], null])
  })
  it.each([['ein Ja für eine andere Runde', () => json({ ok: true, rev: 1, hostEpoch: 2 })], ['gar keine Antwort', null]])('Kontrolle: toter Strom und %s: das Mikrofon ist aus, bevor jemand gefragt wird', async (_what, answer) => {
    const { a, b } = await meeting()
    deaf(a)
    if (answer) proxy.set(nico.id, (_method, path) => (path.endsWith('/heartbeat') ? answer() : page(502))); else offline.add(nico.id)
    await pass(80_000, () => { if (b.chat.state().takeover) expect(records(a)).toBe(false) })
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    expect([records(a), records(b)]).toEqual([false, true])
  })
})

describe('[B2] eigener alter Raum nach verlorener Übernahme', () => {
  const key = { icalUid: 'abc@example.com', recurrenceStartUtc: '2026-12-16T10:00:00.000Z' }
  const lease = () => h.call('POST', '/v1/leases/acquire', { as: nico, org, body: { ...key, meetingId: null, holderName: 'Nico' } })
  /**
   * Nico's app dies as host, comes back when the room is frozen, and "take over" is pressed: the answer never comes back, and then
   * the connection is gone until the test brings it back. reached: whether the server got the press
   */
  const pressed = async (reached: boolean) => {
    await lease()
    const hosted = new Map<string, number>(), dead = await open(nico, { hosted, line: 'dead' }), b = await open(max)
    dead.s.lease = key
    dead.record('m1', 'Erste Notiz', ['max@example.com'])
    await until(() => b.chat.state().liveMeetings.length === 1)
    const roomId = b.chat.state().liveMeetings[0].roomId
    await b.chat.join({ roomId })
    deaf(dead); offline.add('dead')
    await pass(100_000)
    expect((await room(roomId, max)).json.room.state).toBe('frozen')
    const a = await open(nico, { hosted })
    await until(() => a.chat.state().takeover?.kind === 'own', 'own room offered')
    a.s.abort?.abort()
    const claimed = (path: string) => path.endsWith('/host/claim')
    proxy.set(nico.id, (_method, path) => { if (claimed(path) && reached) return undefined; throw new Error('socket hang up') })
    spoil.set(nico.id, (path, r) => { if (claimed(path)) offline.add(nico.id); return claimed(path) ? cutBody(r.status) : r })
    const press = a.chat.acceptTakeover()
    for (let i = 0; i < 5; i++) { await turns(); await vi.advanceTimersByTimeAsync(2_000) }
    expect(await press).toEqual({ ok: false, error: 'network' })
    expect((await room(roomId, max)).json.room.state).toBe(reached ? 'active' : 'frozen')
    // the event stream too: what happens from now on is no news to this Mac
    deaf(a); offline.add(nico.id); proxy.clear(); spoil.clear()
    return { a, b, roomId, hosted }
  }
  /** the line is back, and Nico records another note of the same event */
  const again = async (a: Mac) => {
    await lease()
    a.s.lease = key
    a.record('m2', 'Zweite Notiz', ['max@example.com'])
    await pass(30_000)
    expect(a.s.recording).toMatchObject({ id: 'm2', paused: false })
  }
  it.each([['in derselben Sitzung der App', false], ['nach einem Neustart der App', true]])('Fund: die Übernahme kam an, ihre Runde ist ungehört abgelaufen, %s: die neue Notiz beendet den alten Raum', async (_how, restart) => {
    const x = await pressed(true)
    await pass(100_000)
    expect((await room(x.roomId, max)).json.room.state).toBe('frozen')
    if (restart) deaf(x.a)
    offline.delete(nico.id)
    const a = restart ? await open(nico, { hosted: x.hosted }) : x.a
    await again(a)
    claim((await room(x.roomId, max)).status).toBe(404)
  })
  it('Kontrolle: die Übernahme kam nie an: die neue Notiz beendet den alten Raum', async () => {
    const { a, roomId } = await pressed(false)
    offline.delete(nico.id)
    await again(a)
    expect(stops(a, roomId)).toContain(1)
    expect((await room(roomId, max)).status).toBe(404)
  })
  it('Kontrolle: die Übernahme kam an, und der Mac erfährt es noch rechtzeitig: die neue Notiz beendet den alten Raum', async () => {
    const { a, roomId } = await pressed(true)
    offline.delete(nico.id)
    await again(a)
    expect(stops(a, roomId)).toContain(2)
    expect((await room(roomId, max)).status).toBe(404)
  })
  it('Kontrolle: Max hat inzwischen übernommen: sein Raum und seine Aufnahme bleiben', async () => {
    const { a, b, roomId } = await pressed(false)
    expect((await b.chat.acceptTakeover()).ok).toBe(true)
    offline.delete(nico.id)
    await again(a)
    // it asks with the turn it knows, is refused, and leaves it at that
    expect(new Set(stops(a, roomId))).toEqual(new Set([1]))
    expect(b.chat.state()).toMatchObject({ closed: null, room: { roomId, host: true } })
    expect(records(b)).toBe(true)
  })
  it('Kontrolle: das eigene iPhone hat inzwischen übernommen: sein Raum bleibt', async () => {
    const { a, roomId } = await pressed(false)
    expect((await h.call('POST', `/v1/chat/rooms/${roomId}/host/claim`, { as: nico, org, body: { deviceId: 'iphone', micConfirmed: true } })).json.room.member.hostEpoch).toBe(2)
    offline.delete(nico.id)
    await again(a)
    expect(new Set(stops(a, roomId))).toEqual(new Set([1]))
    expect((await room(roomId)).json.room).toMatchObject({ state: 'active', member: { hostDeviceId: 'iphone', hostEpoch: 2 } })
  })
})
