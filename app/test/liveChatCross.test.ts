import { appendFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Fetch } from '../src/main/teamSync/client'
import { fakeTimers, mac, type Mac } from './helpers/liveChat'

/**
 * Mac and iPhone in one room: the team server's own code on loopback with synthetic people, and this app's live chat as Macs that
 * LiveChatCrossTests (ios/YogurtKit) works from outside, beside its iPhones. Only runs with a port:
 *   cd app && LIVE_CHAT_CROSS_PORT=18791 npx vitest run test/liveChatCross.test.ts
 *   cd ios/YogurtKit && LIVE_CHAT_CROSS_SERVER=http://127.0.0.1:18791 swift test --filter LiveChatCrossTests
 *   curl http://127.0.0.1:18791/__test/quit
 * LIVE_CHAT_CROSS_LOG: a file for every request with its answer's status and error code.
 */
const port = Number(process.env.LIVE_CHAT_CROSS_PORT ?? 0), logFile = process.env.LIVE_CHAT_CROSS_LOG
const server = join(__dirname, '../../server')
type User = { id: string; name: string; email: string }
type Harness = {
  app: { fetch(req: Request): Promise<Response> }; chat: { sweep(): Promise<void> }; advance(ms: number): void; now(): Date; close(): Promise<void>
  user(name: string): Promise<User>; team(owner: User, members: Array<[User, string]>): Promise<string>
}
type Listener = { close(): void; closeAllConnections(): void }

it.skipIf(!port || !existsSync(join(server, 'node_modules/@electric-sql/pglite')))('serves one room to Macs and iPhones', async () => {
  const path = join(server, 'test/harness.ts'), url = `http://127.0.0.1:${port}`
  const { harness } = await import(/* @vite-ignore */ path) as { harness(kind: string, o: object): Promise<Harness> }
  const { serve } = createRequire(join(server, 'package.json'))('@hono/node-server') as { serve(o: object): Listener }
  const h = await harness('postgres', { env: { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `k1:${Buffer.alloc(32, 7).toString('base64')}`, PUBLIC_URL: url } })
  const macs = new Map<string, { m: Mac; user: User; offline: boolean }>(), wire: Array<{ user: string; call: string; status: number; error: string }> = []
  const real = globalThis.setTimeout
  let teams = 0, busy = 0, quit = () => {}
  const over = new Promise<void>((r) => { quit = r })
  /** until every request of the Macs has its answer */
  const quiet = async () => { for (let i = 0, still = 0; i < 500 && still < 3; i++) { await new Promise((r) => { real(r, 1) }); still = busy ? 0 : still + 1 } }

  const open = async (name: string, user: User, org: string) => {
    const it = { m: null as unknown as Mac, user, offline: false }
    const fetch: Fetch = async (to, init) => {
      if (it.offline) throw new Error('offline')
      busy++
      try { return await globalThis.fetch(to, init) } finally { busy-- }
    }
    it.m = mac({ fetch, user, org, server: url, now: () => h.now().getTime() })
    macs.set(name, it)
    it.m.chat.start()
    await quiet()
    await it.m.chat.setSidebarOpen(true, true)
  }
  const orders: Record<string, (o: Record<string, any>) => unknown> = {
    async team() {
      teams += 1 // an email belongs to one person
      const people = [await h.user(`Nico${teams}`), await h.user(`Max${teams}`), await h.user(`Eva${teams}`)]
      return { org: await h.team(people[0], [[people[1], 'editor'], [people[2], 'editor']]), people }
    },
    /** the server's clock goes first: nothing arrives before it was sent */
    tick(o) { h.advance(o.ms); return { now: h.now().getTime() } },
    /** the Macs' timers up to that time, then the server's own sweep */
    async advance(o) { await vi.advanceTimersByTimeAsync(o.ms); await quiet(); await h.chat.sweep(); await quiet(); return {} },
    async open(o) { await open(o.mac, o.user, o.org); return {} },
    async call(o) {
      const chat = macs.get(o.mac)!.m.chat as unknown as Record<string, (...a: unknown[]) => unknown>
      const r = await chat[o.method](...o.args)
      await quiet()
      return r ?? {}
    },
    addDraft(o) { const bytes = Buffer.from(o.base64, 'base64'); return macs.get(o.mac)!.m.chat.addDraft({ name: o.name, mime: o.mime, size: bytes.length, bytes }) },
    async record(o) { macs.get(o.mac)!.m.record(o.id, o.title); await quiet(); return {} },
    async pause(o) { const { m } = macs.get(o.mac)!; m.s.recording!.paused = o.on; m.chat.recordingChanged(); await quiet(); return {} },
    async stop(o) { macs.get(o.mac)!.m.stop(); await quiet(); return {} },
    /** the network is gone, or back */
    offline(o) { const x = macs.get(o.mac)!; x.offline = o.on; if (o.on) x.m.s.abort?.abort(); return {} },
    state(o) { const { m } = macs.get(o.mac)!; return { chat: m.chat.state('main'), recording: m.s.recording, log: m.s.log } },
    wire: () => wire,
    quit: () => { real(quit, 10); return {} },
  }
  const listener = serve({ port, hostname: '127.0.0.1', fetch: async (req: Request) => {
    const to = new URL(req.url)
    if (to.pathname.startsWith('/__test/')) {
      try {
        const body = req.method === 'POST' ? await req.json() as Record<string, any> : {}
        return Response.json(await orders[to.pathname.slice(8)](body))
      } catch (e) { return Response.json({ failed: String(e) }, { status: 500 }) }
    }
    const res = await h.app.fetch(req)
    const line = { user: /session:([^#]+)/.exec(req.headers.get('authorization') ?? '')?.[1] ?? '', call: `${req.method} ${to.pathname}${to.search}`, status: res.status,
      error: res.status >= 400 ? (await res.clone().json().catch(() => ({})) as { error?: string }).error ?? '' : '' }
    wire.push(line)
    if (logFile) appendFileSync(logFile, `${line.status} ${line.error.padEnd(20)} ${[...macs.values()].some((x) => x.user.id === line.user) ? 'mac   ' : 'iphone'} ${line.call}\n`)
    return res
  } })
  fakeTimers()
  await over
  for (const { m } of macs.values()) { m.s.stream = null; m.s.abort?.abort() }
  vi.useRealTimers()
  listener.closeAllConnections()
  listener.close()
  await h.close()
  expect(teams).toBeGreaterThan(0)
}, 15 * 60_000)
