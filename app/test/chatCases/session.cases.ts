import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../../src/main/store'
import type { Fetch } from '../../src/main/teamSync/client'
import { createTeamSync, type TeamSync } from '../../src/main/teamSync/engine'
import { teamServer } from '../teamSyncMacs'
import { claim } from './claim'

// [R4]: who may sign the team session out? One Mac's real team sync against the team server's own code. S-01 to S-16
type User = { id: string; email: string; name: string }
type Harness = { app: { request(path: string, init: RequestInit): Promise<Response> }; close(): Promise<void>; user(name: string): Promise<User>; team(owner: User, members: Array<[User, string]>): Promise<string> }
const SERVER = 'https://team.example.com'
const page = (status: number) => new Response('<html>Sign in</html>', { status, headers: { 'content-type': 'text/html' } })
const until = async (what: () => unknown) => { for (let i = 0; i < 800; i++) { if (what()) return; await new Promise((r) => setTimeout(r, 10)) } throw new Error(`never: ${String(what)}`) }

type Net = { /** answers this one route in the server's place */ foreign: (() => Response) | null; /** the server no longer knows the session */ revoked: boolean; met: number; stream: AbortController | null }
type Mac = { team: TeamSync; store: Store; net: Net }
/** each way to the server: its path, and how the Mac comes to ask there */
const ROUTES: Array<[string, string, (m: Mac) => Promise<unknown>]> = [
  ['Abruf', '/v1/sync/pull', (m) => m.team.syncNow()],
  ['Senden', '/v1/sync/push', async (m) => {
    const id = m.store.createMeeting({ title: 'Erfunden', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [], state: 'done' }).id
    await m.team.setMeetingVisibility(id, 'shared')
    await m.team.syncNow()
  }],
  ['Ereignisstrom', '/v1/events', async (m) => { const before = m.net.met; m.net.stream!.abort(); await until(() => m.net.met > before) }],
  ['Seitenaufruf', '/v1/folders', (m) => m.team.listFolders()],
]

describe.each(ROUTES)('[R4] %s', (_name, path, ask) => {
  let h: Harness, m: Mac, dir: string
  beforeEach(async () => {
    h = await teamServer<Harness>('memory')
    const nico = await h.user('Nico'), org = await h.team(nico, []), net: Net = { foreign: null, revoked: false, met: 0, stream: null }
    const fetch = (async (url: string, init: RequestInit = {}) => {
      const to = url.replace(SERVER, '')
      if (to === '/api/auth/get-session') return new Response(JSON.stringify({ user: nico }))
      // only the way under test is disturbed: nothing else may be what signs out
      const here = to.split('?')[0] === path
      if (here) net.met++
      if (here && net.foreign) return net.foreign()
      const r = await h.app.request(to, here && net.revoked ? { ...init, headers: { ...init.headers as Record<string, string>, authorization: 'Bearer session:gone' } } : init)
      if (!to.startsWith('/v1/events') || !r.body) return r
      net.stream = new AbortController()
      return new Response(r.body.pipeThrough(new TransformStream(), { signal: AbortSignal.any([init.signal!, net.stream.signal]) }), r)
    }) as Fetch
    dir = mkdtempSync(join(tmpdir(), 'mb-r4-'))
    const store = openStore(join(dir, 'yogurt.db'))
    m = { store, net, team: createTeamSync({ store, fetch, seal: (x) => x, open: (x) => x, openExternal: () => undefined }) }
    expect(await m.team.connectWithToken({ serverUrl: SERVER, token: `session:${nico.id}`, orgId: org })).toMatchObject({ orgId: org, error: null })
    await until(() => m.team.status().live)
    await m.team.syncNow()
    net.met = 0
  })
  afterEach(async () => { m.team.stop(); await new Promise((r) => setTimeout(r, 20)); m.store.close(); await h.close(); rmSync(dir, { recursive: true, force: true }) })

  const signedIn = () => m.team.session() !== null
  it.each([['eine Anmeldeseite', () => page(401)], ['der Wortlaut des eigenen Servers', () => new Response('{"error":"unauthenticated"}', { status: 401 })]])('Fund: fremdes 401, %s: die Team-Sitzung bleibt', async (_what, foreign) => {
    m.net.foreign = foreign
    await ask(m)
    expect(m.net.met).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 50))
    claim([signedIn(), m.team.status().error === 'unauthorized']).toEqual([true, false])
  })
  it('Kontrolle: das 401 des eigenen Servers meldet ab', async () => {
    m.net.revoked = true
    await ask(m)
    await until(() => !signedIn())
    expect(m.net.met).toBeGreaterThan(0)
    expect(m.team.status().error).toBe('unauthorized')
  })
  it('Kontrolle: eine fremde 502-Seite meldet nicht ab, und danach geht es weiter', async () => {
    m.net.foreign = () => page(502)
    await ask(m)
    expect(m.net.met).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(signedIn()).toBe(true)
    m.net.foreign = null
    const before = m.net.met
    // the stream comes back by itself; what was to be sent waits for its next try
    for (let i = 0; i < 100 && m.net.met === before; i++) { if (path === '/v1/folders') await ask(m); else await m.team.syncNow(); await new Promise((r) => setTimeout(r, 100)) }
    expect(m.net.met).toBeGreaterThan(before)
    if (path === '/v1/folders') expect(await m.team.listFolders()).toMatchObject({ ok: true })
    expect(m.team.status().error).toBe(null)
    await until(() => m.team.status().live)
  })
})
