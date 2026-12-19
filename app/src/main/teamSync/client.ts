import { createHash, randomBytes } from 'node:crypto'
import type { TeamFolder, TeamFolderMember, TeamLease, TeamOrg, TeamRole, TeamScope, TeamServerInfo, TeamToken } from '../../shared/types'

/**
 * The team server's HTTP API (server/src/routes), and the one place team sync reaches the network: engine.ts,
 * leases.ts and audio.ts get every request through a TeamClient. Nothing here runs unless a person connected a
 * server (engine.ts), so a Mac used alone makes no request at all.
 */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
/** the real network: only engine.ts passes it, and only once a server was given */
export const netFetch: Fetch = (url, init) => fetch(url, init)

export class TeamHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message?: string) { super(message ?? code) }
}

export const AUTH_CALLBACK = 'meetingbuddy://auth-callback'
export const isAuthCallback = (url: string) => url.trim().toLowerCase().startsWith(AUTH_CALLBACK)

/**
 * The desktop sign-in's two routes: the browser goes to authorize, which signs the person in (better-auth: email,
 * magic link, Google, Apple) and redirects to meetingbuddy://auth-callback?code=…&state=…; the app then trades the
 * code and its PKCE verifier for a session token. The server only mounts better-auth under /api/auth/* so far:
 * these two are the contract it still has to serve.
 */
export const pkceRoutes = (serverUrl: string) => ({ authorize: `${serverUrl}/api/auth/desktop/authorize`, token: `${serverUrl}/api/auth/desktop/token` })

/** a server at home: this Mac, a .local (Bonjour) name, or a private LAN or Tailscale (CGNAT) address — never a public host */
export function isPrivateHost(hostname: string): boolean {
  if (['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.local')) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

/** https anywhere; plain http only to a server at home (isPrivateHost), so a session token never crosses the internet in the clear */
export function normalizeServerUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isPrivateHost(u.hostname))) return null
  if (u.username || u.password || u.search || u.hash) return null
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
}

const base64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
/** RFC 7636: a 43-character verifier and its S256 challenge, with a state to match the callback against */
export function pkcePair() {
  const verifier = base64url(randomBytes(32))
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()), state: base64url(randomBytes(16)) }
}
export function authorizeUrl(serverUrl: string, o: { challenge: string; state: string; provider?: string }) {
  const q = new URLSearchParams({ response_type: 'code', code_challenge: o.challenge, code_challenge_method: 'S256', state: o.state, redirect_uri: AUTH_CALLBACK })
  if (o.provider) q.set('provider', o.provider)
  return `${pkceRoutes(serverUrl).authorize}?${q}`
}
export function parseAuthCallback(url: string): { code: string; state: string } | { error: string; state: string | null } | null {
  if (!isAuthCallback(url)) return null
  let u: URL
  try { u = new URL(url.trim()) } catch { return null }
  const state = u.searchParams.get('state'), code = u.searchParams.get('code'), error = u.searchParams.get('error')
  if (error) return { error: error.slice(0, 100), state }
  return code && state ? { code, state } : null
}

/** one Server-Sent Event as /v1/events writes it (comments, such as the heartbeat, are none) */
export type SseEvent = { event: string; data: string }
export function parseSseBlock(block: string): SseEvent | null {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue
    const i = line.indexOf(':'), field = i < 0 ? line : line.slice(0, i), value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  return data.length ? { event, data: data.join('\n') } : null
}

// ---- wire shapes (server/src/types.ts, services/sync.ts) ----
export type Mutation =
  | { type: 'meeting'; id: string; baseVersion: number | null; data: Record<string, unknown> }
  | { type: 'notes'; meetingId: string; kind: 'mine' | 'summary'; baseVersion: number | null; markdown: string }
  | { type: 'task'; id: string; baseVersion: number | null; data: Record<string, unknown> }
  | { type: 'folder'; id: string; data: Record<string, unknown> }
  | { type: 'time_entry'; id: string; data: Record<string, unknown> }
export type MutationResult =
  | { mutationId: string; status: 'ok'; record: unknown }
  | { mutationId: string; status: 'conflict'; serverRecord: unknown; conflictNoteId: string | null }
  | { mutationId: string; status: 'merged'; canonicalId: string; serverRecord: WireMeeting; conflictNoteId: string | null }
  | { mutationId: string; status: 'rejected' | 'forbidden'; reason: string }
export type SyncChange = { seq: number; entity: string; id: string; deleted: boolean; data: unknown }
export type PullPage = { epoch: string; cursor: number; serverTime: string; changes: SyncChange[]; more: boolean }
export type WireMeeting = { id: string; ownerUserId: string; folderId: string | null; visibility: 'private' | 'shared'; icalUid: string | null; recurrenceStartUtc: string | null
  title: string; startedAt: string | null; endedAt: string | null; attendees: Array<{ email?: string | null; name?: string | null }>; transcript: unknown; version: number; deletedAt: string | null
  /** present only from a server that stores them: an absent key leaves the local value as it is */
  noteKind?: unknown; ideationFramework?: unknown }
export type WireNote = { id: string; meetingId: string; userId: string; kind: 'mine' | 'summary' | 'conflict'; markdown: string; version: number }
export type WireTask = { id: string; meetingId: string | null; creatorUserId: string; assigneeUserId: string | null; assignmentStatus: 'accepted' | 'proposed' | 'declined'
  text: string; ownerLabel: string | null; dueAt: string | null; hasDueTime: boolean; priority: string | null; estimatedMinutes: number | null; scheduledStart: string | null
  scheduledEnd: string | null; scheduledTz: string | null; googleEventId: string | null; done: boolean; version: number; deletedAt: string | null
  /** structured tasks, present only from a server that stores them: an absent key leaves the local value as it is */
  subtasks?: unknown; sourceQuote?: unknown; sourceSpeaker?: unknown; sourceTsMs?: unknown; urgency?: unknown; urgencyReason?: unknown }
export type WireTimeEntry = { id: string; userId: string; taskId: string | null; meetingId: string | null; workspaceId: string | null; label: string; startedAt: string
  endedAt: string | null; source: 'timer' | 'meeting'; note: string | null; updatedAt: string; deletedAt: string | null }
export type WireFolder = { id: string; name: string; icon: string | null; color: string | null; isShared: boolean; audioSyncEnabled: boolean; audioRetentionDays: number; deletedAt: string | null }
export type WireLeaseResult = { ok: true; lease: TeamLease } | { ok: false; activeHolder: { userId: string; name: string; meetingId: string | null; expiresAt: string } }
export type PresignedUpload = { method: 'PUT'; url: string; headers: Record<string, string>; objectKey: string; expiresAt: string; meetingVersion: number }

type CallOptions = { body?: unknown; auth?: boolean; org?: boolean; signal?: AbortSignal }

export class TeamClient {
  constructor(private readonly o: { fetch: Fetch; serverUrl: string; token?: string | null; orgId?: string | null }) {}

  get serverUrl() { return this.o.serverUrl }
  withOrg(orgId: string | null) { return new TeamClient({ ...this.o, orgId }) }

  private headers(o: CallOptions): Record<string, string> {
    const h: Record<string, string> = { accept: 'application/json' }
    if (o.auth !== false && this.o.token) h.authorization = `Bearer ${this.o.token}`
    if (o.org !== false && this.o.orgId) h['x-mb-org'] = this.o.orgId
    if (o.body !== undefined) h['content-type'] = 'application/json'
    return h
  }

  async call<T>(method: string, path: string, o: CallOptions = {}): Promise<T> {
    let res: Response
    try {
      res = await this.o.fetch(`${this.o.serverUrl}${path}`, { method, headers: this.headers(o), body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: o.signal })
    } catch (e) {
      throw new TeamHttpError(0, 'network', e instanceof Error ? e.message : String(e))
    }
    const text = await res.text().catch(() => '')
    let body: unknown = null
    try { body = text ? JSON.parse(text) : null } catch { body = null }
    // a lease taken by someone else is an answer, not a failure
    if (!res.ok && !(res.status === 409 && path.startsWith('/v1/leases/'))) {
      const err = body && typeof body === 'object' ? body as { error?: unknown; message?: unknown } : {}
      throw new TeamHttpError(res.status, typeof err.error === 'string' ? err.error : `http_${res.status}`, typeof err.message === 'string' ? err.message : undefined)
    }
    return body as T
  }

  // ---- handshake and sign-in ----
  info() { return this.call<TeamServerInfo>('GET', '/v1/server/info', { auth: false, org: false }) }
  /** better-auth's own session read: who the token signs in as (null when it can't say) */
  async me(): Promise<{ id: string; email: string; name: string } | null> {
    const r = await this.call<{ user?: { id?: unknown; email?: unknown; name?: unknown } } | null>('GET', '/api/auth/get-session', { org: false }).catch(() => null)
    const u = r?.user
    return u && typeof u.id === 'string' ? { id: u.id, email: String(u.email ?? ''), name: String(u.name ?? '') } : null
  }
  async exchangeCode(code: string, verifier: string): Promise<string> {
    const r = await this.call<{ token?: unknown; access_token?: unknown }>('POST', pkceRoutes('').token, { auth: false, org: false,
      body: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: AUTH_CALLBACK } })
    const token = typeof r?.token === 'string' ? r.token : typeof r?.access_token === 'string' ? r.access_token : ''
    if (!token) throw new TeamHttpError(502, 'no_token')
    return token
  }

  // ---- orgs and folders ----
  async orgs() { return (await this.call<{ orgs: TeamOrg[] }>('GET', '/v1/orgs', { org: false })).orgs }
  async createOrg(input: { name: string; slug: string }) { return (await this.call<{ org: TeamOrg }>('POST', '/v1/orgs', { org: false, body: input })).org }
  async folders() { return (await this.call<{ folders: TeamFolder[] }>('GET', '/v1/folders')).folders }
  async folderMembers(folderId: string) { return (await this.call<{ members: TeamFolderMember[] }>('GET', `/v1/folders/${encodeURIComponent(folderId)}/members`)).members }
  async addFolderMember(folderId: string, email: string, role: TeamRole) {
    return (await this.call<{ member: TeamFolderMember }>('POST', `/v1/folders/${encodeURIComponent(folderId)}/members`, { body: { email, role } })).member
  }
  async setFolderMemberRole(folderId: string, userId: string, role: TeamRole) {
    return (await this.call<{ member: TeamFolderMember }>('PATCH', `/v1/folders/${encodeURIComponent(folderId)}/members/${encodeURIComponent(userId)}`, { body: { role } })).member
  }
  async removeFolderMember(folderId: string, userId: string) {
    await this.call('DELETE', `/v1/folders/${encodeURIComponent(folderId)}/members/${encodeURIComponent(userId)}`)
  }

  // ---- sync ----
  push(mutations: Array<Mutation & { mutationId: string }>) { return this.call<{ results: MutationResult[]; serverTime: string }>('POST', '/v1/sync/push', { body: { mutations } }) }
  pull(cursor: number, limit = 500) { return this.call<PullPage>('GET', `/v1/sync/pull?cursor=${cursor}&limit=${limit}`) }
  async decideAssignment(taskId: string, decision: 'accept' | 'decline') {
    return (await this.call<{ task: WireTask }>('POST', `/v1/tasks/${encodeURIComponent(taskId)}/assignment`, { body: { decision } })).task
  }

  // ---- recording leases ----
  acquireLease(input: { icalUid: string; recurrenceStartUtc: string; meetingId?: string | null; holderName?: string }) { return this.call<WireLeaseResult>('POST', '/v1/leases/acquire', { body: input }) }
  heartbeatLease(key: { icalUid: string; recurrenceStartUtc: string }) { return this.call<WireLeaseResult | { ok: false; reason: string }>('POST', '/v1/leases/heartbeat', { body: key }) }
  releaseLease(key: { icalUid: string; recurrenceStartUtc: string }) { return this.call<{ ok: true; released: boolean }>('POST', '/v1/leases/release', { body: key }) }
  async activeLeases() { return (await this.call<{ leases: TeamLease[] }>('GET', '/v1/leases/active')).leases }

  // ---- tokens ----
  async tokens() { return (await this.call<{ tokens: TeamToken[] }>('GET', '/v1/tokens')).tokens }
  createToken(input: { name: string; scopes: TeamScope[]; expiresInDays?: number | null }) { return this.call<{ token: string; pat: TeamToken }>('POST', '/v1/tokens', { body: input }) }
  async revokeToken(id: string) { await this.call('DELETE', `/v1/tokens/${encodeURIComponent(id)}`) }

  // ---- audio (S3/R2, presigned) ----
  presignUpload(input: { meetingId: string; contentType: string; ext: string }) { return this.call<PresignedUpload>('POST', '/v1/audio/presign-upload', { body: input }) }
  presignDownload(meetingId: string) { return this.call<{ method: 'GET'; url: string; expiresAt: string }>('GET', `/v1/audio/${encodeURIComponent(meetingId)}/presign-download`) }
  /** straight to the bucket: the presigned URL carries the signature, so no session header goes there */
  async putObject(url: string, headers: Record<string, string>, body: Uint8Array) {
    let res: Response
    try { res = await this.o.fetch(url, { method: 'PUT', headers, body: body as unknown as BodyInit }) } catch (e) { throw new TeamHttpError(0, 'network', e instanceof Error ? e.message : String(e)) }
    if (!res.ok) throw new TeamHttpError(res.status, 'upload_failed')
  }
  async getObject(url: string): Promise<Uint8Array> {
    let res: Response
    try { res = await this.o.fetch(url, { method: 'GET' }) } catch (e) { throw new TeamHttpError(0, 'network', e instanceof Error ? e.message : String(e)) }
    if (!res.ok) throw new TeamHttpError(res.status, 'download_failed')
    return new Uint8Array(await res.arrayBuffer())
  }

  // ---- co-worker bot (server/src/routes/coworker.ts; only ever called from coworker.ts) ----
  async coworkerSessions(meetingId?: string) {
    const q = meetingId ? `?meetingId=${encodeURIComponent(meetingId)}` : ''
    return (await this.call<{ sessions: unknown[] }>('GET', `/v1/coworker/sessions${q}`)).sessions
  }
  /** the session with its artifacts in it (the server sends them beside it) */
  async coworkerSession(id: string) {
    const r = await this.call<{ session: unknown; artifacts?: unknown }>('GET', `/v1/coworker/sessions/${encodeURIComponent(id)}`)
    return r.session && typeof r.session === 'object' && Array.isArray(r.artifacts) ? { ...r.session, artifacts: r.artifacts } : r.session
  }
  async startCoworker(input: { meetingId: string; meetUrl: string; title?: string }) { return (await this.call<{ session: unknown }>('POST', '/v1/coworker/sessions', { body: input })).session }
  async coworkerCommand(id: string, text: string) { await this.call('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/command`, { body: { text } }) }
  async coworkerTranscript(id: string, chunks: unknown[]) { await this.call('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/transcript`, { body: { chunks } }) }
  async coworkerScreenShare(id: string, enabled: boolean) {
    return (await this.call<{ session: unknown }>('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/screen-share`, { body: { enabled } })).session
  }
  async coworkerApprove(id: string, approvalId: string, decision: 'approve' | 'deny', reason?: string) {
    return (await this.call<{ session: unknown }>('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/approve`, { body: { approvalId, decision, ...(reason ? { reason } : {}) } })).session
  }
  async coworkerPause(id: string) { return (await this.call<{ session: unknown }>('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/pause`, { body: {} })).session }
  async coworkerResume(id: string) { return (await this.call<{ session: unknown }>('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/resume`, { body: {} })).session }
  async stopCoworker(id: string) { return (await this.call<{ session: unknown }>('POST', `/v1/coworker/sessions/${encodeURIComponent(id)}/stop`)).session }
  /** an artifact's bytes: straight from the server, or through the presigned { url } it answers with */
  async coworkerArtifact(sessionId: string, artifactId: string): Promise<Uint8Array> {
    const url = `${this.o.serverUrl}/v1/coworker/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/download`
    let res: Response
    try { res = await this.o.fetch(url, { method: 'GET', headers: { ...this.headers({}), accept: '*/*' } }) } catch (e) { throw new TeamHttpError(0, 'network', e instanceof Error ? e.message : String(e)) }
    if (!res.ok) throw new TeamHttpError(res.status, res.status === 404 ? 'not_found' : `http_${res.status}`)
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      const body = await res.json().catch(() => null) as { url?: unknown } | null
      if (typeof body?.url === 'string' && body.url.startsWith('https://')) return this.getObject(body.url)
      throw new TeamHttpError(502, 'bad_artifact')
    }
    return new Uint8Array(await res.arrayBuffer())
  }

  // ---- live events ----
  async *events(signal: AbortSignal): AsyncGenerator<SseEvent> {
    let res: Response
    try { res = await this.o.fetch(`${this.o.serverUrl}/v1/events`, { method: 'GET', headers: { ...this.headers({}), accept: 'text/event-stream' }, signal }) } catch (e) {
      throw new TeamHttpError(0, 'network', e instanceof Error ? e.message : String(e))
    }
    if (!res.ok || !res.body) throw new TeamHttpError(res.status, `http_${res.status}`)
    const reader = res.body.getReader(), decoder = new TextDecoder()
    let buf = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buf = (buf + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n')
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const ev = parseSseBlock(buf.slice(0, i))
          buf = buf.slice(i + 2)
          if (ev) yield ev
        }
      }
    } finally { reader.releaseLock() }
  }
}
