import { notesWithoutAnchors } from '../../shared/markdown'
import { restoreMentions } from '../../shared/links'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isMine } from '../../shared/micVoice'
import { clock, iso, speakerName, type SaveOutcome, type ToolRun } from '../mcp/server'
import type { Meeting, Store } from '../store'
import type { TimeEntry, TimeSummary } from '../../shared/types'
import { appEvents, type AppEventBus } from '../events'

/**
 * Meeting Buddy's local REST API, for agents and scripts on this computer that poll for new meetings.
 * Bound to 127.0.0.1 only, off until turned on in Settings → Connections, and every request carries
 * `Authorization: Bearer <token>`. Writing (summary, notes, tasks) needs "Allow changes" too. No CORS headers: a web page
 * can't call it. The token is never logged.
 * Tasks, days and people mirror the AI-app tools: POST /tasks (create_task), POST /tasks/:id (update_task),
 * POST /tasks/:id/complete, GET /days/:date (get_day), POST /days/:date/notes (append_to_note), GET /people/:who
 * (get_person), POST /notes (create_note).
 */

export const DEFAULT_LOCAL_API_PORT = 47821
const MAX_BODY = 1024 * 1024
/** the routes with no meeting id */
/** a task as it leaves: without its line's hidden id */
const withoutAnchor = <T extends { anchor?: string }>({ anchor: _, ...t }: T) => t
const TOP = new Set(['health', 'meetings', 'search', 'folders', 'events', 'tasks', 'timeline', 'time-entries', 'time-summary'])
/** a comment line on the event stream this often, so proxies and clients know it is alive */
export const SSE_HEARTBEAT_MS = 25_000
/** the last change to a meeting, as meetingsSince orders them */
export const changeOf = (m: Pick<Meeting, 'startedAt' | 'endedAt' | 'updatedAt'>) => Math.max(m.startedAt, m.endedAt ?? m.startedAt, m.updatedAt ?? 0)

export const newLocalApiToken = () => `mb_${randomBytes(16).toString('hex')}`

export type LocalApiStore = Pick<Store, 'meeting' | 'meetings' | 'meetingsSince' | 'segments' | 'notes' | 'search' | 'folders' | 'folderMeetingIds' | 'foldersOf' | 'tasks' | 'timeline'>
export type LocalApiDeps = {
  store: LocalApiStore
  version: string
  /** the current Bearer token */
  token(): string
  /** Settings' "Allow changes": off unless the person turned it on */
  allowWrites(): boolean
  /** the person's name, for their own lines in a transcript */
  me(): string
  /** the functions behind the app's own editor, so the windows and Backup see the change */
  setSummary(id: string, md: string): SaveOutcome
  setMyNotes(id: string, md: string): SaveOutcome
  now?(): number
  /** live events for GET /api/v1/events; the app's bus when left out */
  events?: AppEventBus
  /** heartbeat comments on the event stream; 25 s when left out */
  heartbeatMs?: number
  /**
   * The AI-app tools behind the task, day, person and new-note routes (mcp/server.ts), so both say and do the same.
   * Without it those routes answer 404.
   */
  run?(tool: string, args: Record<string, unknown>): Promise<ToolRun>
  /** time tracking (timeTracking.ts) behind /time-entries and /time-summary; without it those answer 404 */
  time?: {
    list(f: { from?: number; to?: number; workspaceId?: string }): TimeEntry[]
    summary(range: { from: number; to: number }): Promise<TimeSummary> | TimeSummary
  }
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const sha = (s: string) => createHash('sha256').update(s).digest()
/** constant time, whatever the lengths */
const sameToken = (given: string, want: string) => !!want && timingSafeEqual(sha(given), sha(want))

const limitOf = (v: string | null, def = 20) => {
  if (v == null || v === '') return def
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'limit must be a whole number from 1 to 100')
  return Math.min(n, 100)
}
/** milliseconds since 1970, or an ISO date */
const sinceOf = (v: string | null, name = 'since') => {
  if (v == null || v === '') return undefined
  const ms = /^\d+$/.test(v) ? Number(v) : Date.parse(v)
  if (!Number.isFinite(ms)) throw new HttpError(400, `${name} must be milliseconds since 1970 or an ISO 8601 date`)
  return ms
}

export function createLocalApiHandler(d: LocalApiDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const now = d.now ?? Date.now
  const brief = (m: Meeting) => ({
    id: m.id, title: m.title, startedAt: iso(m.startedAt), endedAt: iso(m.endedAt), recording: m.state === 'recording', app: m.app ?? null,
    attendees: m.attendees.map((a) => ({ name: a.name, email: a.email ?? null })),
    folders: d.store.foldersOf(m.id).map((f) => ({ id: f.id, name: f.name })),
    ...(m.source === 'import' ? { imported: true } : {}),
  })
  const meetingOf = (id: string) => {
    const m = d.store.meeting(id)
    if (!m || m.trashedAt != null) throw new HttpError(404, `No meeting with id ${JSON.stringify(id)}`)
    return m
  }
  const folderOf = (v: string | null) => {
    const want = v?.trim()
    if (!want) return undefined
    const all = d.store.folders()
    const f = all.find((x) => x.id === want) ?? all.find((x) => x.name.toLowerCase() === want.toLowerCase())
    if (!f) throw new HttpError(404, `No folder ${JSON.stringify(want)}`)
    return f
  }
  /** a date alone is that local day's midnight, as the app shows days; else milliseconds or an ISO time */
  const dayOrTime = (v: string | null, name: string) => { const m = v && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : sinceOf(v, name) }
  const writable = () => { if (!d.allowWrites()) throw new HttpError(403, 'Writing is off. Turn on "Allow changes" in Meeting Buddy: Settings → Connections → Local API.') }
  const saved = (id: string, r: SaveOutcome) => {
    if (r === 'busy') throw new HttpError(409, 'The summary is being written right now. Try again once it is done.')
    if (r === 'too-long') throw new HttpError(413, 'The text is too long to save.')
    if (r === 'failed') throw new HttpError(500, "Couldn't save the text.")
    return { ok: true, id }
  }
  const markdownOf = (body: unknown) => {
    const md = body && typeof body === 'object' ? (body as { markdown?: unknown }).markdown : undefined
    if (typeof md !== 'string') throw new HttpError(400, 'The body must be JSON with a "markdown" string')
    return md
  }

  const get: Record<string, (q: URLSearchParams, id?: string) => unknown> = {
    health: () => ({ ok: true, app: 'Meeting Buddy', version: d.version }),
    meetings: (q) => {
      // taken before the read, so a poller that sends it back as `since` misses nothing that changed meanwhile
      const serverTime = new Date(now()).toISOString()
      const limit = limitOf(q.get('limit'))
      const since = sinceOf(q.get('since'))
      const folder = folderOf(q.get('folder'))
      if (since != null) {
        const found = d.store.meetingsSince({ since, limit, folder: folder?.id })
        // a full page may have more after it: the next poll starts at its last change (inclusive, so dedupe by id)
        const last = found.length === limit ? found[found.length - 1] : undefined
        const nextSince = last ? iso(changeOf(last)) : serverTime
        return { serverTime, nextSince, meetings: found.map(brief) }
      }
      const found = folder
        ? d.store.folderMeetingIds(folder.id).map((id) => d.store.meeting(id)).filter((m): m is Meeting => !!m && m.trashedAt == null && (m.kind ?? 'meeting') === 'meeting').slice(0, limit)
        : d.store.meetings({ limit })
      return { serverTime, meetings: found.map(brief) }
    },
    meeting: (_q, id) => {
      const m = meetingOf(id!)
      const n = notesWithoutAnchors(d.store.notes(m.id))
      const calendarEvent = m.eventId
        ? { id: m.eventId, title: m.eventTitle ?? null, startedAt: iso(m.eventStartedAt ?? null), endedAt: iso(m.eventEndedAt ?? null), calendar: m.eventCalendarName ?? null }
        : null
      return { ...brief(m), calendarEvent, myNotes: n.mine, summary: n.enhanced }
    },
    transcript: (q, id) => {
      const m = meetingOf(id!)
      const format = q.get('format') ?? 'text'
      if (format !== 'text' && format !== 'lines') throw new HttpError(400, 'format must be text or lines')
      const me = d.me()
      const lines = d.store.segments(m.id)
      if (format === 'lines') {
        return { id: m.id, format, lines: lines.map((s) => ({ startMs: s.startMs, endMs: s.endMs, speaker: speakerName(s.speaker, s.track, me), isMe: isMine(s), text: s.text })) }
      }
      return { id: m.id, format, text: lines.map((s) => `[${clock(s.startMs)}] ${speakerName(s.speaker, s.track, me)}: ${s.text}`).join('\n') }
    },
    search: (q) => {
      const query = q.get('q')?.trim()
      if (!query) throw new HttpError(400, 'search needs q')
      const limit = limitOf(q.get('limit'))
      return {
        results: d.store.search(query, limit).flatMap((h) => {
          const m = d.store.meeting(h.meetingId)
          return m && m.trashedAt == null && m.kind !== 'day'
            ? [{ meetingId: m.id, title: m.title, startedAt: iso(m.startedAt), snippet: h.parts.map((p) => (p.hit ? `**${p.text}**` : p.text)).join('') || h.snippet }]
            : []
        }),
      }
    },
    folders: () => ({ folders: d.store.folders().map((f) => ({ id: f.id, name: f.name, meetings: f.count })) }),
    tasks: (q) => {
      const done = q.get('done')
      if (done != null && done !== 'true' && done !== 'false') throw new HttpError(400, 'done must be true or false')
      const meetingId = q.get('meeting')?.trim() || undefined
      if (meetingId) meetingOf(meetingId)
      const priority = q.get('priority')
      if (priority != null && !/^[0-3]$/.test(priority)) throw new HttpError(400, 'priority must be 0 (none), 1 (high), 2 (medium) or 3 (low)')
      // a date alone is that local day (its midnight here), as the app shows due days; a time keeps its own zone
      const dayOf = (v: string | null, name: string) => { const d = v && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return d ? new Date(+d[1], +d[2] - 1, +d[3]).getTime() : sinceOf(v, name) }
      const from = dayOf(q.get('from'), 'from'), to = dayOf(q.get('to'), 'to'), person = q.get('person')?.trim()
      if (q.get('folder') != null && !q.get('folder')!.trim()) throw new HttpError(400, 'folder must be a folder id or name')
      return { tasks: d.store.tasks({ meetingId, ...(done == null ? {} : { done: done === 'true' }), ...(from == null ? {} : { from }), ...(to == null ? {} : { to }),
        ...(priority == null ? {} : { priority: Number(priority) as 0 | 1 | 2 | 3 }), ...(q.get('folder') ? { folderId: folderOf(q.get('folder'))!.id } : {}), ...(person ? { person } : {}) }).map(withoutAnchor) }
    },
    'time-entries': (q) => {
      if (!d.time) throw new HttpError(404, 'Not found')
      const from = dayOrTime(q.get('from'), 'from'), to = dayOrTime(q.get('to'), 'to'), folder = folderOf(q.get('workspace'))
      return { entries: d.time.list({ ...(from == null ? {} : { from }), ...(to == null ? {} : { to }), ...(folder ? { workspaceId: folder.id } : {}) })
        .map((e) => ({ ...e, startedAt: iso(e.startedAt), endedAt: iso(e.endedAt), createdAt: iso(e.createdAt), updatedAt: iso(e.updatedAt) })) }
    },
    'time-summary': async (q) => {
      if (!d.time) throw new HttpError(404, 'Not found')
      const from = dayOrTime(q.get('from'), 'from'), to = dayOrTime(q.get('to'), 'to')
      if (from == null || to == null || to <= from) throw new HttpError(400, 'time-summary needs from and to, to after from')
      if (to - from > 400 * 86_400_000) throw new HttpError(400, 'time-summary reads at most 400 days at once')
      const s = await d.time.summary({ from, to })
      return { ...s, from: iso(s.from), to: iso(s.to) }
    },
    timeline: (q) => {
      const limit = q.get('limit') ? limitOf(q.get('limit')) : 100
      return { timeline: d.store.timeline(limit).map((e) => ({ ...e, meetingStartedAt: iso(e.meetingStartedAt), createdAt: iso(e.createdAt) })) }
    },
  }
  /** GET /api/v1/events: Server-Sent Events, one "event: <type>" per app event, a comment every heartbeat */
  const stream = (req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no' })
    res.write(': connected\n\n')
    let n = 0
    const off = (d.events ?? appEvents).subscribe((e) => {
      // the app's own listeners still need the line's hidden id; it never leaves
      const task = e.data.task && typeof e.data.task === 'object' ? withoutAnchor(e.data.task as { anchor?: string }) : undefined
      res.write(`id: ${++n}\nevent: ${e.type}\ndata: ${JSON.stringify({ type: e.type, at: iso(e.at), ...e.data, ...(task ? { task } : {}) })}\n\n`)
    })
    const beat = setInterval(() => res.write(': heartbeat\n\n'), d.heartbeatMs ?? SSE_HEARTBEAT_MS)
    beat.unref()
    const end = () => { clearInterval(beat); off() }
    req.on('close', end)
    res.on('close', end)
  }
  const post: Record<string, (body: unknown, id: string) => unknown> = {
    summary: (body, id) => { writable(); const md = markdownOf(body); return saved(meetingOf(id).id, d.setSummary(id, md)) },
    notes: (body, id) => {
      writable()
      const md = markdownOf(body)
      const mode = (body as { mode?: unknown }).mode ?? 'replace'
      if (mode !== 'replace' && mode !== 'append') throw new HttpError(400, 'mode must be replace or append')
      const m = meetingOf(id)
      // through the notes tool where there is one: a note open in the window then takes it in its editor (409 when busy)
      if (d.run) return d.run('set_my_notes', { id: m.id, markdown: md, mode }).then((got) => {
        if (!got.ok) throw new HttpError(got.busy ? 409 : got.missing ? 404 : /too long/.test(got.text) ? 413 : 400, got.text)
        return { ok: true, id: m.id }
      })
      const was = d.store.notes(m.id).mine, mine = was.replace(/\s+$/, '')
      // it read mentions as words: those words link again
      const words = restoreMentions(was, md)
      return saved(m.id, d.setMyNotes(m.id, mode === 'append' && mine ? `${mine}\n\n${words}` : words))
    },
  }

  /**
   * The routes answered by an AI-app tool: its method, the tool, and the id the path gives (as `key`). Writes need
   * "Allow changes" like the others.
   */
  const TOOL_ROUTES: Record<string, { method: 'GET' | 'POST'; tool: string; key?: string }> = {
    'POST tasks': { method: 'POST', tool: 'create_task' }, 'POST notes': { method: 'POST', tool: 'create_note' },
    'tasks/:id': { method: 'POST', tool: 'update_task', key: 'id' }, 'tasks/:id/complete': { method: 'POST', tool: 'complete_task', key: 'id' },
    'days/:id': { method: 'GET', tool: 'get_day', key: 'date' }, 'days/:id/notes': { method: 'POST', tool: 'append_to_note', key: 'date' },
    'people/:id': { method: 'GET', tool: 'get_person', key: 'person' },
  }
  const runTool = async (r: { tool: string; key?: string; id?: string; method: string }, body: unknown) => {
    if (!d.run) throw new HttpError(404, 'Not found')
    if (r.method === 'POST') {
      writable()
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'The body must be a JSON object')
    }
    const args = { ...(r.method === 'POST' ? body as Record<string, unknown> : {}), ...(r.key ? { [r.key]: r.id } : {}) }
    const got = await d.run(r.tool, args)
    if (!got.ok) throw new HttpError(got.busy ? 409 : got.missing ? 404 : 400, got.text)
    try { return JSON.parse(got.text) as unknown } catch { return { ok: true, message: got.text } }
  }

  /** routes by name, the meeting id for those under /meetings/:id; tool: one an AI-app tool answers */
  const route = (path: string, method: string): { name: string; id?: string; tool?: { method: 'GET' | 'POST'; tool: string; key?: string } } | undefined => {
    const parts = path.replace(/\/+$/, '').split('/').slice(1)
    if (parts[0] !== 'api' || parts[1] !== 'v1') return undefined
    const [, , first, id, sub, ...rest] = parts
    if (rest.length) return undefined
    let decoded: string | undefined
    if (id) { try { decoded = decodeURIComponent(id) } catch { return undefined } }
    if (first === 'meetings' && decoded) {
      if (!sub) return { name: 'meeting', id: decoded }
      return sub === 'transcript' || sub === 'summary' || sub === 'notes' ? { name: sub, id: decoded } : undefined
    }
    const tool = TOOL_ROUTES[decoded ? `${first}/:id${sub ? `/${sub}` : ''}` : `${method} ${first}`]
    if (tool) return { name: tool.tool, id: decoded, tool }
    return !id && TOP.has(first) ? { name: first } : undefined
  }

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
    res.end(JSON.stringify(body))
  }
  const readJson = (req: IncomingMessage) => new Promise<unknown>((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) { reject(new HttpError(413, 'The body is larger than 1 MB')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')) } catch { reject(new HttpError(400, 'The body is not valid JSON')) }
    })
    req.on('error', reject)
  })

  return (req, res) => {
    void (async () => {
      // only this computer's own addresses: a web page that renamed its host to 127.0.0.1 (DNS rebinding) is turned away
      const host = (req.headers.host ?? '').toLowerCase()
      const port = req.socket.localPort
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: 'Host not allowed' })
      const auth = req.headers.authorization ?? ''
      const given = /^Bearer\s+(\S+)$/i.exec(auth)?.[1] ?? ''
      if (!sameToken(given, d.token())) return send(res, 401, { error: 'Missing or wrong Bearer token' }, { 'WWW-Authenticate': 'Bearer' })
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const r = route(url.pathname, req.method ?? 'GET')
      if (!r) return send(res, 404, { error: 'Not found' })
      if (r.tool) {
        if (req.method !== r.tool.method) return send(res, 405, { error: 'Method not allowed' }, { Allow: r.tool.method })
        return send(res, 200, await runTool({ ...r.tool, id: r.id }, r.tool.method === 'POST' ? await readJson(req) : undefined))
      }
      const isPost = r.name === 'summary' || r.name === 'notes'
      if (r.name === 'events' && req.method === 'GET') return stream(req, res)
      if (req.method === (isPost ? 'POST' : 'GET')) {
        const body = await (isPost ? post[r.name](await readJson(req), r.id!) : get[r.name](url.searchParams, r.id))
        return send(res, 200, body)
      }
      return send(res, 405, { error: 'Method not allowed' }, { Allow: isPost ? 'POST' : 'GET' })
    })().catch((e) => {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message })
      console.error('local API: request failed', e instanceof Error ? e.message : e)
      send(res, 500, { error: 'Internal error' })
    })
  }
}

export type LocalApiServerState = { running: boolean; port?: number; error?: 'port-in-use' | 'failed' }

/** Starts, stops and moves the server as Settings changes; one change at a time */
export function localApiServer(d: LocalApiDeps) {
  const handler = createLocalApiHandler(d)
  let server: Server | undefined
  let error: LocalApiServerState['error']
  let queue: Promise<unknown> = Promise.resolve()
  const port = () => { const a = server?.address(); return a && typeof a === 'object' ? a.port : undefined }
  const close = () => new Promise<void>((resolve) => {
    const s = server
    server = undefined
    if (!s) return resolve()
    s.close(() => resolve())
    s.closeAllConnections()
  })
  const listen = (want: number) => new Promise<Server>((resolve, reject) => {
    const s = createServer(handler)
    s.once('error', reject)
    s.listen(want, '127.0.0.1', () => { s.off('error', reject); resolve(s) })
  })
  const apply = async (o: { enabled: boolean; port: number }) => {
    if (server && (!o.enabled || (o.port !== 0 && port() !== o.port))) await close()
    if (!o.enabled) { error = undefined; return }
    if (server) return
    try { server = await listen(o.port); error = undefined } catch (e) {
      error = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'port-in-use' : 'failed'
      console.warn('local API: could not listen', (e as NodeJS.ErrnoException).code ?? '')
    }
  }
  return {
    apply: (o: { enabled: boolean; port: number }) => (queue = queue.then(() => apply(o))) as Promise<void>,
    state: (): LocalApiServerState => ({ running: !!server, port: port(), ...(error ? { error } : {}) }),
    close: () => (queue = queue.then(close)) as Promise<void>,
  }
}
