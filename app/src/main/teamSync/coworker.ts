import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { CoworkerApproval, CoworkerArtifact, CoworkerAvailability, CoworkerEvent, CoworkerSession, CoworkerSessionStatus, CoworkerTranscriptChunk, TeamResult, TeamStatus } from '../../shared/types'
import { TeamHttpError, type TeamClient } from './client'

/**
 * The Co-Worker bot (beta): a team server's worker joins a Google Meet call as a silent participant. It never starts
 * by itself: a session begins only from startSession (the person's button), never from a recording or a calendar
 * event. Every call checks availability first and makes no request without it, so with the beta off or no team
 * connected nothing here reaches the network; the server's live events reach the window only while the beta is on.
 */
export type CoworkerDeps = {
  team: { status(): TeamStatus; client(): TeamClient | null }
  /** Settings → Beta: the Co-Worker switch */
  beta(): boolean
  emit?(event: CoworkerEvent): void
  /** where saved artifacts go (Downloads) */
  downloadsDir(): string
  /** shows a saved file in Finder */
  reveal?(path: string): void
}
export type Coworker = ReturnType<typeof createCoworker>

export const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024
const STATUSES: readonly CoworkerSessionStatus[] = ['joining', 'needs_login', 'awaiting_admit', 'active', 'awaiting_approval', 'paused', 'stopping', 'stopped', 'error']
/** the server's own names (server/src/types.ts COWORKER_STATUSES) for the ones the window knows */
const SERVER_STATUS: Record<string, CoworkerSessionStatus> = { starting: 'joining', waiting: 'awaiting_admit', failed: 'error', in_meeting: 'active', working: 'active', left: 'stopped' }
const RISKS: readonly CoworkerApproval['risk'][] = ['low', 'medium', 'high']
const statusOf = (x: unknown): CoworkerSessionStatus | null => typeof x !== 'string' ? null : (STATUSES as readonly string[]).includes(x) ? x as CoworkerSessionStatus : SERVER_STATUS[x] ?? null
const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null)
const str = (x: unknown): string | null => (typeof x === 'string' ? x : null)
const errorCode = (e: unknown) => e instanceof TeamHttpError ? (e.status === 401 ? 'unauthorized' : e.status === 0 ? 'network' : e.code) : 'failed'

/** a Google Meet link, and only that: https, meet.google.com, a meeting path. Gives back the link without its #fragment */
export function meetUrlOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.protocol !== 'https:' || u.hostname !== 'meet.google.com' || u.port || u.username || u.password || !/^\/[\w-]{3,}(\/[\w-]+)*$/.test(u.pathname)) return null
  u.hash = ''
  return u.href
}

/** a file name safe to write in Downloads: no folders, no control characters, at most 200 characters */
export function safeFileName(raw: unknown): string {
  const name = basename(String(raw ?? '').replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '').replace(/^\.+/, '').trim().slice(0, 200)
  return name || 'artifact'
}

/** name, then name (1), name (2)…: an existing file is never overwritten */
export function freePath(dir: string, name: string): string {
  const ext = extname(name), stem = name.slice(0, name.length - ext.length)
  let p = join(dir, name)
  for (let i = 1; existsSync(p) && i < 1000; i++) p = join(dir, `${stem} (${i})${ext}`)
  return p
}

export function parseArtifact(x: unknown, sessionId?: string): CoworkerArtifact | null {
  const a = obj(x), id = str(a?.id), sid = str(a?.sessionId) ?? sessionId ?? null, fileName = str(a?.fileName)
  if (!a || !id || !sid || !fileName) return null
  return { id, sessionId: sid, fileName, mimeType: str(a.mimeType), sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : null,
    createdAt: str(a.createdAt) ?? '', ...(a.title !== undefined ? { title: str(a.title) } : {}) }
}

/** the safety-gate question as the server sends it; null when it isn't one */
export function parseApproval(x: unknown): CoworkerApproval | null {
  const a = obj(x), id = str(a?.id), action = str(a?.action), risk = RISKS.find((r) => r === a?.risk)
  return a && id && action && risk ? { id, action, reason: str(a.reason) ?? '', risk, requestedAt: str(a.requestedAt) ?? '' } : null
}

/** a session as the server sends it, its status in the window's names; null when it isn't one (an unknown status included) */
export function parseSession(x: unknown): CoworkerSession | null {
  const s = obj(x), id = str(s?.id), status = statusOf(s?.status)
  if (!s || !id || !status) return null
  // the server's activity has no ids: its place in the list is one
  const activity = Array.isArray(s.activity) ? s.activity.flatMap((a, i) => {
    const o = obj(a), text = str(o?.text)
    return o && text != null ? [{ id: str(o.id) ?? `${id}:${i}`, at: str(o.at) ?? '', kind: str(o.kind) ?? 'info', text }] : []
  }) : undefined
  const artifacts = Array.isArray(s.artifacts) ? s.artifacts.flatMap((a) => parseArtifact(a, id) ?? []) : undefined
  return { id, meetingId: str(s.meetingId), meetUrl: str(s.meetUrl) ?? '', title: str(s.title), status, screenSharing: s.screenSharing === true,
    previewUrl: str(s.previewUrl), error: str(s.error), createdAt: str(s.createdAt) ?? '', updatedAt: str(s.updatedAt) ?? '',
    ...(activity ? { activity } : {}), ...(artifacts ? { artifacts } : {}), ...('pendingApproval' in s ? { pendingApproval: parseApproval(s.pendingApproval) } : {}) }
}

/** a coworker.updated / coworker.artifact event's data: the record itself or wrapped ({ session } / { sessionId, artifact }) */
export function parseCoworkerEvent(event: string, data: unknown): CoworkerEvent | null {
  const o = obj(data)
  if (event === 'coworker.updated') {
    const session = parseSession(o && 'session' in o ? o.session : data)
    return session ? { type: 'coworker.updated', session } : null
  }
  if (event === 'coworker.artifact') {
    const artifact = parseArtifact(o && 'artifact' in o ? o.artifact : data, str(o?.sessionId) ?? undefined)
    return artifact ? { type: 'coworker.artifact', sessionId: artifact.sessionId, artifact } : null
  }
  return null
}

export function createCoworker(d: CoworkerDeps) {
  /** read here: settings, the team's status and the handshake it already made; no request */
  function availability(): CoworkerAvailability {
    const enabled = d.beta(), serverSupported = d.team.status().server?.features?.coworker === true, connected = !!d.team.client()
    return { enabled, serverSupported, connected, available: enabled && serverSupported && connected }
  }

  /** the client when every gate is open; otherwise why not, before any request */
  async function run<T>(fn: (c: TeamClient) => Promise<T>): Promise<TeamResult<T>> {
    const a = availability(), c = d.team.client()
    if (!a.enabled) return { ok: false, error: 'beta_disabled' }
    if (!a.connected || !c) return { ok: false, error: 'not_connected' }
    if (!a.serverSupported) return { ok: false, error: 'coworker_unsupported' }
    try { return { ok: true, value: await fn(c) } } catch (e) { return { ok: false, error: errorCode(e) } }
  }
  const sessionOf = (x: unknown): CoworkerSession => {
    const s = parseSession(x)
    if (!s) throw new TeamHttpError(502, 'bad_session')
    return s
  }

  return {
    availability,
    listSessions: (meetingId?: string) => run(async (c) => (await c.coworkerSessions(meetingId)).flatMap((s) => parseSession(s) ?? [])),
    getSession: (sessionId: string) => run(async (c) => sessionOf(await c.coworkerSession(sessionId))),
    /** the only way a session starts: the person's own click */
    async startSession(o: { meetingId: string; meetUrl: string; title?: string }): Promise<TeamResult<CoworkerSession>> {
      if (!d.beta()) return { ok: false, error: 'beta_disabled' }
      const meetUrl = meetUrlOf(o.meetUrl)
      if (!meetUrl) return { ok: false, error: 'invalid_meet_url' }
      const title = o.title?.trim().slice(0, 300)
      return run(async (c) => sessionOf(await c.startCoworker({ meetingId: o.meetingId, meetUrl, ...(title ? { title } : {}) })))
    },
    sendCommand: (sessionId: string, text: string) => run(async (c) => { await c.coworkerCommand(sessionId, text); return true }),
    pushTranscript: (sessionId: string, chunks: CoworkerTranscriptChunk[]) => run(async (c) => { await c.coworkerTranscript(sessionId, chunks); return true }),
    setScreenShare: (sessionId: string, enabled: boolean) => run(async (c) => sessionOf(await c.coworkerScreenShare(sessionId, enabled))),
    approve: (sessionId: string, approvalId: string, decision: 'approve' | 'deny', reason?: string) =>
      run(async (c) => sessionOf(await c.coworkerApprove(sessionId, approvalId, decision, reason))),
    pause: (sessionId: string) => run(async (c) => sessionOf(await c.coworkerPause(sessionId))),
    resume: (sessionId: string) => run(async (c) => sessionOf(await c.coworkerResume(sessionId))),
    stopSession: (sessionId: string) => run(async (c) => sessionOf(await c.stopCoworker(sessionId))),
    saveArtifact: (sessionId: string, artifactId: string, fileName: string) => run(async (c) => {
      const bytes = await c.coworkerArtifact(sessionId, artifactId)
      if (bytes.byteLength > MAX_ARTIFACT_BYTES) throw new TeamHttpError(413, 'too_large')
      const path = freePath(d.downloadsDir(), safeFileName(fileName))
      await writeFile(path, bytes, { flag: 'wx' })
      d.reveal?.(path)
      return { path }
    }),
    /** a server event from the team's stream (engine.ts): to the window only while the beta is on */
    onServerEvent(event: 'coworker.updated' | 'coworker.artifact', data: unknown) {
      if (!d.beta()) return
      const e = parseCoworkerEvent(event, data)
      if (e) d.emit?.(e)
    },
  }
}
