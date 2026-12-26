import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { chatApi } from '../src/main/liveChat/client'
import { chatHostedHere, chatRoomOf, withChatHosted, withChatRoom, type Settings } from '../src/main/settings'
import { netFetch, TeamClient, TeamHttpError } from '../src/main/teamSync/client'
import { FOREIGN, FOREIGN_YES } from './helpers/liveChat'

const servers: Server[] = []
const listen = async (answer: Parameters<typeof createServer>[1]) => {
  const s = createServer(answer)
  servers.push(s)
  await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r) })
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}
const shut = (s: Server) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()) })
afterEach(async () => { for (const s of servers.splice(0)) await shut(s) })
const make = (serverUrl: string, cut = new AbortController().signal) =>
  chatApi(new TeamClient({ fetch: netFetch, serverUrl, token: 't', orgId: 'o' }), cut).create({ meetingId: 'm1', title: 'T', deviceId: 'd', inviteeUserIds: [], withCode: false }).then(() => null, (e: TeamHttpError) => e)

describe('a request without an answer, over a real connection', () => {
  it('never left when nothing listens there; may have been done when the line was cut after it', async () => {
    const gone = await listen(() => {})
    await shut(servers.pop()!)
    expect(await make(gone)).toMatchObject({ status: 0, extra: { neverSent: true } })
    let heard = ''
    const cuts = await listen((q) => { q.on('data', (b) => { heard += String(b) }); q.on('end', () => q.socket.destroy()) })
    const e = await make(cuts)
    expect(heard).toContain('m1')
    expect(e).toMatchObject({ status: 0, code: 'network', extra: {} })
  })
  it('a status whose body is cut off is no answer: it may have been done, and it was sent', async () => {
    const part = (status: number) => listen((q, r) => { q.resume(); q.on('end', () => { r.writeHead(status, { 'content-type': 'application/json', 'content-length': '500' }); r.write('{"room":{"id"'); setTimeout(() => r.destroy(), 20) }) })
    for (const status of [201, 200, 409]) expect(await make(await part(status))).toMatchObject({ status: 0, code: 'network', extra: {} })
    // every request of the team's one client, not just the chat's
    const e = await new TeamClient({ fetch: netFetch, serverUrl: await part(200), token: 't', orgId: 'o' }).folders().catch((x: unknown) => x)
    expect(e).toMatchObject({ status: 0, code: 'network', extra: {} })
  })
  it.each([['empty', ''], ['not JSON', '<html>'], ['no room', '{}'], ['half a room', '{"room":{"id":"r1"}}']])('a yes to create or claim that names no room of this device (%s) is no answer either', async (_what, body) => {
    const url = await listen((q, r) => { q.resume(); r.writeHead(200); r.end(body) })
    expect(await make(url)).toMatchObject({ status: 0, code: 'network', extra: {} })
    const api = chatApi(new TeamClient({ fetch: netFetch, serverUrl: url, token: 't', orgId: 'o' }), new AbortController().signal)
    expect(await api.claim('r1', 'd').catch((x: unknown) => x)).toMatchObject({ status: 0, code: 'network', extra: {} })
  })
  it('an empty answer that arrived whole stays an answer, but to a Stop it says nothing', async () => {
    for (const status of [200, 204]) {
      const url = await listen((q, r) => { q.resume(); r.writeHead(status); r.end() }), c = new TeamClient({ fetch: netFetch, serverUrl: url, token: 't', orgId: 'o' })
      expect(await c.call('POST', '/v1/x', { body: {} })).toBeNull()
      await c.revokeToken('t1')
      const api = chatApi(c, new AbortController().signal)
      await api.leave('r1', 'd')
      expect(await api.stop('r1', { deviceId: 'd', hostEpoch: 1 }).catch((x: unknown) => x)).toMatchObject({ status: 0, code: 'network', extra: {} })
    }
  })
  it('once the chat is off, a request under way ends and no other starts', async () => {
    let heard = 0
    const line = new AbortController(), url = await listen(() => { heard++; line.abort() })
    expect(await make(url, line.signal)).toMatchObject({ status: 0, extra: {} })
    expect(await make(url, line.signal)).toMatchObject({ status: 0 })
    expect(heard).toBe(1)
  })
})

describe('a refusal', () => {
  const api = (answer: () => Response) => chatApi(new TeamClient({ fetch: async () => answer(), serverUrl: 'https://mb.example.com', token: 't', orgId: 'o' }), new AbortController().signal)
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e: TeamHttpError) => e)
  it('keeps every code the server’s chat routes have', async () => {
    const codes = new Set<string>()
    for (const f of ['chat/service.ts', 'routes/chat.ts', 'auth.ts', 'http.ts', 'app.ts']) {
      for (const m of readFileSync(join(__dirname, '../../server/src', f), 'utf8').matchAll(/(?:ApiError\(\s*\d{3},\s*|\berror: )'([a-z_]+)'/g)) codes.add(m[1])
    }
    expect(codes.size).toBeGreaterThan(40)
    for (const code of codes) expect(await refusal(api(() => new Response(JSON.stringify({ error: code, roomId: 'r9' }), { status: 409 })).stop('r1', { deviceId: 'd', hostEpoch: 1 }))).toMatchObject({ status: 409, code, extra: { roomId: 'r9' } })
  })
  it.each(FOREIGN)('that isn’t the server’s (%s) is no answer, and nothing was done', async (_what, foreign) => {
    const a = api(foreign)
    for (const p of [a.stop('r1', { deviceId: 'd', hostEpoch: 1 }), a.rooms(), a.download('f1', 10), a.upload('r1', { name: 'a.txt', mime: 'text/plain', bytes: new Uint8Array([1]) })]) {
      expect(await refusal(p)).toMatchObject({ status: 0, code: 'network', extra: { neverSent: true } })
    }
  })
})

it('a Stop is done only once the server itself says so; other requests keep the answers they had', async () => {
  const api = (answer: () => Response) => chatApi(new TeamClient({ fetch: async () => answer(), serverUrl: 'https://mb.example.com', token: 't', orgId: 'o' }), new AbortController().signal)
  const stop = (answer: () => Response) => api(answer).stop('r1', { deviceId: 'd', hostEpoch: 1 }).then(() => 'done', (e: TeamHttpError) => [e.status, e.code, e.extra])
  for (const body of ['{"ok":true}', '{"ok":true,"savedItems":2}']) expect(await stop(() => new Response(body))).toBe('done')
  // whether it was done stays open: no neverSent
  for (const [, foreign] of FOREIGN_YES) expect(await stop(foreign)).toEqual([0, 'network', {}])
  for (const body of ['{"ok":false}', '{"ok":1}', 'true', '[]', 'null']) expect(await stop(() => new Response(body))).toEqual([0, 'network', {}])
  await expect(api(() => new Response('{"ok":true,"left":true}')).leave('r1', 'd')).resolves.toMatchObject({ left: true })
  await expect(api(() => new Response(null, { status: 204 })).read('r1', 1)).resolves.toBeNull()
})

it('the rooms this Mac hosted are kept with its turn as host, the newest 20; a broken file says nothing', () => {
  let s = {} as Settings
  expect(chatHostedHere(s, 'r0')).toBeNull()
  for (let i = 0; i <= 20; i++) s = { teamChatHosted: withChatHosted(s, `r${i}`, i + 1) } as Settings
  expect([chatHostedHere(s, 'r0'), chatHostedHere(s, 'r1'), chatHostedHere(s, 'r20')]).toEqual([null, 2, 21])
  s = { teamChatHosted: withChatHosted(s, 'r1', 9) } as Settings
  expect(chatHostedHere(s, 'r1')).toBe(9)
  expect(chatHostedHere({ teamChatHosted: { r1: '9' } } as unknown as Settings, 'r1')).toBeNull()
})
describe('the room a note was recorded for after a takeover', () => {
  it('is kept with the note, the newest 200 of them', () => {
    let s = {} as Settings
    expect(chatRoomOf(s, 'n1')).toBeNull()
    for (let i = 0; i <= 200; i++) s = { ...s, teamChatRooms: withChatRoom(s, `n${i}`, `r${i}`) } as Settings
    expect(chatRoomOf(s, 'n0')).toBeNull()
    expect([chatRoomOf(s, 'n1'), chatRoomOf(s, 'n200')]).toEqual(['r1', 'r200'])
    s = { ...s, teamChatRooms: withChatRoom(s, 'n1', 'other') } as Settings
    expect(chatRoomOf(s, 'n1')).toBe('other')
  })
})
