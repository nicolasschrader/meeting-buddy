import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { localApiServer, newLocalApiToken } from '../src/main/api/server'
import { openStore, type Store } from '../src/main/store'

const TOKEN = newLocalApiToken()
const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })

/** a real store with three meetings (one in the Trash) and the API on a free port */
async function setup(o: { writes?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mb-local-api-'))
  const store: Store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  const base = { endedAt: null, eventId: null, app: 'Zoom', state: 'done' as const }
  const older = store.createMeeting({ ...base, title: 'Budget review', startedAt: Date.parse('2026-11-01T17:00:00Z'), endedAt: Date.parse('2026-11-01T17:25:00Z'), attendees: [{ name: 'Ann Lee', email: 'ann@acme.com' }] })
  const newer = store.createMeeting({ ...base, title: 'Launch plan', startedAt: Date.parse('2026-11-02T16:00:00Z'), endedAt: Date.parse('2026-11-02T16:30:00Z'), attendees: [] })
  const trashed = store.createMeeting({ ...base, title: 'Old sync', startedAt: Date.parse('2026-11-03T09:00:00Z'), endedAt: Date.parse('2026-11-03T09:10:00Z'), attendees: [] })
  store.trashMeeting(trashed.id)
  store.addSegments([
    { meetingId: older.id, track: 'me', startMs: 5_000, endMs: 7_000, text: 'Can we keep travel flat?', speaker: 'me' },
    { meetingId: older.id, track: 'them', startMs: 65_000, endMs: 68_000, text: 'Travel spend is down a little.', speaker: 'Ann Lee' },
  ])
  store.setNotes(older.id, { mine: 'travel flat', enhanced: '## Budget\n- Travel stays flat.' })
  let writes = o.writes ?? false
  const saved: Array<[string, string, string]> = []
  const server = localApiServer({
    store, version: '9.9.9', token: () => TOKEN, allowWrites: () => writes, me: () => 'Sam Rivera', now: () => Date.parse('2026-12-11T10:00:00Z'),
    setSummary: (id, md) => { saved.push(['summary', id, md]); store.setNotes(id, { enhanced: md, edited: true }); return 'saved' },
    setMyNotes: (id, md) => { saved.push(['notes', id, md]); store.setNotes(id, { mine: md }); return 'saved' },
  })
  await server.apply({ enabled: true, port: 0 })
  cleanup.push(() => server.close())
  const url = `http://127.0.0.1:${server.state().port}`
  const call = async (path: string, init: RequestInit & { token?: string | null } = {}) => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) }
    if (init.token !== null) headers.Authorization = `Bearer ${init.token ?? TOKEN}`
    const res = await fetch(url + path, { ...init, headers })
    return { status: res.status, body: await res.json() as any }
  }
  return { store, older, newer, trashed, saved, call, server, allowWrites: (v: boolean) => { writes = v } }
}

describe('local API', () => {
  it('listens on 127.0.0.1 only and turns away requests without the right Bearer token', async () => {
    const { call, server } = await setup()
    expect(server.state()).toMatchObject({ running: true })
    expect((await call('/api/v1/health', { token: null })).status).toBe(401)
    expect((await call('/api/v1/health', { token: 'mb_' + '0'.repeat(32) })).status).toBe(401)
    expect((await call('/api/v1/meetings', { token: null })).status).toBe(401)
    expect((await call('/api/v1/health', { headers: { Authorization: TOKEN } as any, token: null })).status).toBe(401)
  })

  it('answers the health check with the app and its version', async () => {
    const { call } = await setup()
    expect(await call('/api/v1/health')).toEqual({ status: 200, body: { ok: true, app: 'Meeting Buddy', version: '9.9.9' } })
  })

  it('polls incrementally: meetings that started or ended since, oldest first, never the Trash', async () => {
    const { call, older, newer } = await setup()
    const all = await call('/api/v1/meetings')
    expect(all.status).toBe(200)
    expect(all.body.serverTime).toBe('2026-12-11T10:00:00.000Z')
    expect(all.body.meetings.map((m: { id: string }) => m.id)).toEqual([newer.id, older.id])

    // in ms and as an ISO date: the older meeting ended before this, the newer one after
    const since = Date.parse('2026-11-02T00:00:00Z')
    for (const s of [String(since), '2026-11-02T00:00:00Z']) {
      const r = await call(`/api/v1/meetings?since=${encodeURIComponent(s)}`)
      expect(r.status).toBe(200)
      expect(r.body.meetings).toEqual([expect.objectContaining({ id: newer.id, title: 'Launch plan', startedAt: '2026-11-02T16:00:00.000Z', endedAt: '2026-11-02T16:30:00.000Z' })])
    }
    // ended at or after since counts too, though it started before
    const ended = await call(`/api/v1/meetings?since=${Date.parse('2026-11-01T17:20:00Z')}`)
    expect(ended.body.meetings.map((m: { id: string }) => m.id)).toEqual([older.id, newer.id])
    // a full page points past itself: walking nextSince reaches every meeting (ids may repeat at the boundary)
    const first = (await call('/api/v1/meetings?since=2026-11-01T17:20:00Z&limit=1')).body
    expect(first.meetings.map((m: { id: string }) => m.id)).toEqual([older.id])
    expect(first.nextSince).toBe('2026-11-01T17:25:00.000Z')
    const second = (await call(`/api/v1/meetings?since=${first.nextSince}&limit=1`)).body
    expect(second.meetings.map((m: { id: string }) => m.id)).toEqual([older.id])
    const third = (await call(`/api/v1/meetings?since=${first.nextSince}&limit=2`)).body
    expect(third.meetings.map((m: { id: string }) => m.id)).toEqual([older.id, newer.id])
    expect(third.nextSince).toBe('2026-11-02T16:30:00.000Z')
    const done = (await call(`/api/v1/meetings?since=${Date.parse('2026-11-02T16:30:00Z') + 1}`)).body
    expect(done).toEqual({ serverTime: '2026-12-11T10:00:00.000Z', nextSince: '2026-12-11T10:00:00.000Z', meetings: [] })
    expect((await call('/api/v1/meetings?since=2026-12-01')).body.meetings).toEqual([])
    expect((await call('/api/v1/meetings?since=yesterday')).status).toBe(400)
    expect((await call('/api/v1/meetings?limit=0')).status).toBe(400)
  })

  it('filters by folder, by id or name', async () => {
    const { call, store, older } = await setup()
    const f = store.createFolder('Finance')
    store.addToFolder(f.id, older.id)
    for (const folder of [f.id, 'finance']) {
      const r = await call(`/api/v1/meetings?folder=${folder}&since=0`)
      expect(r.body.meetings.map((m: { id: string }) => m.id)).toEqual([older.id])
      expect(r.body.meetings[0].folders).toEqual([{ id: f.id, name: 'Finance' }])
    }
    expect((await call('/api/v1/meetings?folder=nope')).status).toBe(404)
    expect((await call('/api/v1/folders')).body).toEqual({ folders: [{ id: f.id, name: 'Finance', meetings: 1 }] })
  })

  it('gives a meeting with its notes and summary, and 404 for one in the Trash', async () => {
    const { call, older, trashed } = await setup()
    const r = await call(`/api/v1/meetings/${older.id}`)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ id: older.id, title: 'Budget review', attendees: [{ name: 'Ann Lee', email: 'ann@acme.com' }], calendarEvent: null, myNotes: 'travel flat', summary: '## Budget\n- Travel stays flat.' })
    expect((await call(`/api/v1/meetings/${trashed.id}`)).status).toBe(404)
    expect((await call('/api/v1/meetings/missing')).status).toBe(404)
  })

  it('gives the transcript as text or as lines', async () => {
    const { call, older } = await setup()
    const text = await call(`/api/v1/meetings/${older.id}/transcript`)
    expect(text).toEqual({ status: 200, body: { id: older.id, format: 'text', text: '[00:05] Sam Rivera: Can we keep travel flat?\n[01:05] Ann Lee: Travel spend is down a little.' } })
    const lines = await call(`/api/v1/meetings/${older.id}/transcript?format=lines`)
    expect(lines.body.lines).toEqual([
      { startMs: 5_000, endMs: 7_000, speaker: 'Sam Rivera', isMe: true, text: 'Can we keep travel flat?' },
      { startMs: 65_000, endMs: 68_000, speaker: 'Ann Lee', isMe: false, text: 'Travel spend is down a little.' },
    ])
    expect((await call(`/api/v1/meetings/${older.id}/transcript?format=srt`)).status).toBe(400)
  })

  it('searches', async () => {
    const { call, older } = await setup()
    const r = await call('/api/v1/search?q=travel&limit=5')
    expect(r.status).toBe(200)
    expect(r.body.results[0]).toMatchObject({ meetingId: older.id, title: 'Budget review' })
    expect((await call('/api/v1/search')).status).toBe(400)
  })

  it('writes a summary only with changes allowed: 403, then 200 through the app’s own save', async () => {
    const { call, older, saved, store, allowWrites } = await setup()
    const post = (path: string, body: unknown) => call(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    const refused = await post(`/api/v1/meetings/${older.id}/summary`, { markdown: '## New' })
    expect(refused.status).toBe(403)
    expect(saved).toEqual([])
    allowWrites(true)
    expect(await post(`/api/v1/meetings/${older.id}/summary`, { markdown: '## New' })).toEqual({ status: 200, body: { ok: true, id: older.id } })
    expect(store.notes(older.id).enhanced).toBe('## New')
    expect((await post(`/api/v1/meetings/${older.id}/summary`, { md: 'x' })).status).toBe(400)
    expect((await post('/api/v1/meetings/missing/summary', { markdown: 'x' })).status).toBe(404)
    expect((await call(`/api/v1/meetings/${older.id}/summary`)).status).toBe(405)

    expect((await post(`/api/v1/meetings/${older.id}/notes`, { markdown: 'follow up', mode: 'append' })).status).toBe(200)
    expect(store.notes(older.id).mine).toBe('travel flat\n\nfollow up')
    expect((await post(`/api/v1/meetings/${older.id}/notes`, { markdown: 'fresh' })).status).toBe(200)
    expect(store.notes(older.id).mine).toBe('fresh')
    expect(saved.map(([kind]) => kind)).toEqual(['summary', 'notes', 'notes'])
  })

  it('notes written back as the words it read keep their mentions', async () => {
    const { call, older, store, allowWrites } = await setup({ writes: true })
    allowWrites(true)
    store.setNotes(older.id, { mine: 'call [Ann Lee](meetingbuddy://person/ann%40acme.com)' })
    expect((await call(`/api/v1/meetings/${older.id}`)).body.myNotes).toBe('call Ann Lee')
    const post = (body: unknown) => call(`/api/v1/meetings/${older.id}/notes`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    expect((await post({ markdown: 'call Ann Lee today' })).status).toBe(200)
    expect(store.notes(older.id).mine).toBe('call [Ann Lee](meetingbuddy://person/ann%40acme.com) today')
    expect(store.backlinks('person', 'ann@acme.com').map((b) => b.id)).toEqual([older.id])
  })

  it('turns away other host names (DNS rebinding) and stops when turned off', async () => {
    const { server } = await setup()
    const port = server.state().port!
    const { request } = await import('node:http')
    const status = await new Promise<number>((resolve, reject) => {
      request({ host: '127.0.0.1', port, path: '/api/v1/health', headers: { Host: `evil.example:${port}`, Authorization: `Bearer ${TOKEN}` } }, (res) => { res.resume(); resolve(res.statusCode!) }).on('error', reject).end()
    })
    expect(status).toBe(403)
    await server.apply({ enabled: false, port: 0 })
    expect(server.state().running).toBe(false)
    await expect(fetch(`http://127.0.0.1:${port}/api/v1/health`)).rejects.toThrow()
  })
})
