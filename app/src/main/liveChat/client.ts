import type { TeamLeaseKey } from '../../shared/types'
import { TeamHttpError, type TeamClient } from '../teamSync/client'

/**
 * The live chat as the server speaks it (contract 1.0, draft-3): its shapes and routes, and the only file that knows them.
 * Every request goes through the team sync's signed-in client. Nothing here logs: texts, names and codes pass through.
 */
export type WirePerson = { userId: string; name: string }
export type WireRoom = {
  id: string; rev: number; meetingId: string; occurrence: TeamLeaseKey | null; title: string; state: 'active' | 'handover' | 'frozen'
  recording: 'recording' | 'paused'; startedAt: string; host: WirePerson; participantCount: number; access: 'member' | 'joinable'
  member: {
    joinedAt: string; isHost: boolean; hostEpoch: number; hostDeviceId: string | null
    participants: Array<WirePerson & { isHost: boolean; connection: 'online' | 'reconnecting'; joinedAt: string }>
    invitees: Array<WirePerson & { joined: boolean }> | null
    code: { code: string; qrPayload: string } | null
    handover: { kind: 'host_lost' | 'transfer'; hostLostAt: string | null; offeredTo: WirePerson | null; offerExpiresAt: string | null; openToAll: boolean; deadlineAt: string | null } | null
    lastReadSeq: number; unread: { count: number; mentions: number }
  } | null
}
export type WireFile = { id: string; name: string; mimeType: string; kind: 'image' | 'file'; sizeBytes: number }
export type WireMessage = {
  id: string; roomId: string; seq: number; clientId: string | null; author: WirePerson; text: string; sentAt: string
  replyTo: { available: true; messageId: string; author: WirePerson; excerpt: string } | { available: false } | null
  mentions: string[]; attachments: WireFile[]; reactions: Array<{ emoji: string; userIds: string[] }>; pinnedItemId: string | null
}
export type WireSaved = {
  id: string; roomId: string; kind: 'pin' | 'note' | 'task'; version: number; text: string; createdBy: WirePerson; createdAt: string; updatedAt: string
  source: { messageId: string; author: WirePerson; sentAt: string } | null; attachments: WireFile[]
  task: { done: boolean; assignee: WirePerson | null; dueAt: string | null } | null
}
export type WireSavedRoom = { id: string; meetingId: string; occurrence: TeamLeaseKey | null; title: string; startedAt: string; endedAt: string | null }
export type WireInfo = {
  features?: { liveChat?: boolean }
  liveChat?: { apiVersion: number; timing: { heartbeatMs: number; disconnectGraceMs: number }; limits: { maxTextLength: number; maxFileBytes: number; maxFilesPerMessage: number; maxTitleLength: number } } | null
}
export type WireMember = { userId: string; email: string | null; name: string }
/** what a host's request proves itself with: the device and which turn as host this is */
export type HostKey = { deviceId: string; hostEpoch: number }

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown' }
/** what a chosen file says it is; the server looks at an image's bytes itself */
export const chatMime = (path: string) => TYPES[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'

const TIMEOUT_MS = 15_000, FILE_TIMEOUT_MS = 120_000
const id = encodeURIComponent

/** every refusal the server's chat routes have, by status (test/liveChatClient.test.ts compares them with its source) */
const REFUSALS: Record<number, string> = {
  400: 'invalid_json invalid_request invalid_query org_required',
  401: 'unauthenticated invalid_token',
  403: 'session_required not_an_org_member token_org_mismatch insufficient_scope join_required code_required host_required not_allowed',
  404: 'not_found invalid_code',
  409: 'not_host room_exists recording_lease_held room_frozen claim_not_available host_cannot_leave device_not_joined version_conflict room_full',
  413: 'file_too_large room_storage_full',
  422: 'room_not_needed invitee_not_member occurrence_not_shared cannot_remove_self not_a_participant mic_confirmation_required cannot_host mention_not_participant reply_not_found attachment_not_found '
    + 'too_many_reactions assignee_not_eligible pin_is_immutable not_a_task invalid_emoji empty_file invalid_file_name',
  429: 'too_many_attempts too_many_messages',
  500: 'internal_error', 501: 'live_chat_disabled', 503: 'chat_key_unavailable',
}
/**
 * A refusal the server doesn't have, by code and status (a proxy's 404 page), says nothing about the room or the session: it is a
 * lost connection. Whoever refused, the request wasn't done; a 5xx leaves that open, so it stays one, without its words
 */
const known = (path = '') => (e: unknown): never => {
  // only joining by code is refused with invalid_code
  if (!(e instanceof TeamHttpError) || e.status === 0 || (REFUSALS[e.status]?.split(' ').includes(e.code) && (e.code !== 'invalid_code' || path === JOIN))) throw e
  throw e.status >= 500 ? new TeamHttpError(e.status, `http_${e.status}`, e.message) : new TeamHttpError(0, 'network', e.message, { neverSent: true })
}
const JOIN = '/v1/chat/join'
const room = (roomId: string, rest = '') => `/v1/chat/rooms/${id(roomId)}${rest}`

/** cut: ends every request still under way, once and for all (the chat is switched off) */
export function chatApi(c: TeamClient, cut: AbortSignal) {
  const within = (ms: number) => { if (cut.aborted) throw new TeamHttpError(0, 'network'); return AbortSignal.any([cut, AbortSignal.timeout(ms)]) }
  const call = async <T>(method: string, path: string, body?: unknown) => c.call<T>(method, path, { body, signal: within(TIMEOUT_MS) }).catch(known(path))
  const asRoom = async (p: Promise<{ room: WireRoom }>) => (await p).room
  /** a yes that doesn't say which room this device is host of now tells nothing: the server may have done it (contract 4e) */
  const asHosted = async <T extends { room: WireRoom }>(p: Promise<T>, deviceId: string): Promise<T> => {
    const r = await p, m = r?.room?.member
    if (typeof r?.room?.id !== 'string' || !m?.isHost || m.hostDeviceId !== deviceId || !Number.isInteger(m.hostEpoch)) throw new TeamHttpError(0, 'network')
    return r
  }
  const asItem = async (p: Promise<{ item: WireSaved }>) => (await p).item
  const asMessage = async (p: Promise<{ message: WireMessage }>) => (await p).message
  return {
    info: () => call<WireInfo>('GET', '/v1/server/info'),
    members: async () => (await call<{ members: WireMember[] }>('GET', '/v1/orgs/members')).members,

    rooms: async () => {
      const r = await call<{ rooms: WireRoom[]; serverTime: string } | null>('GET', '/v1/chat/rooms')
      if (!Array.isArray(r?.rooms)) throw new TeamHttpError(0, 'network')
      return r
    },
    room: (r: string) => asRoom(call('GET', room(r))),
    /** a meeting's title and id, team members' ids and an occurrence the server already has: nothing else about it is ever sent */
    create: (o: { meetingId: string; title: string; deviceId: string; inviteeUserIds: string[]; withCode: boolean; occurrence?: TeamLeaseKey }) =>
      asRoom(asHosted(call('POST', '/v1/chat/rooms', o), o.deviceId)),
    rename: (r: string, k: HostKey, title: string) => asRoom(call('PATCH', room(r), { ...k, title })),
    invite: (r: string, k: HostKey, userIds: string[]) => asRoom(call('POST', room(r, '/invitees'), { ...k, userIds })),
    code: (r: string, k: HostKey) => asRoom(call('POST', room(r, '/code'), k)),
    remove: (r: string, k: HostKey, userId: string) => asRoom(call('DELETE', room(r, `/participants/${id(userId)}?deviceId=${id(k.deviceId)}&hostEpoch=${k.hostEpoch}`))),
    recording: (r: string, k: HostKey, recording: 'recording' | 'paused') => asRoom(call('POST', room(r, '/recording'), { ...k, recording })),
    /** its yes ends the retries and lets the recording go on past the minute, so it has to be the server's own: a sign-in page is a 200 too */
    stop: async (r: string, k: HostKey) => {
      const a = await call<{ ok: true } | null>('POST', room(r, '/stop'), k)
      if (a?.ok !== true) throw new TeamHttpError(0, 'network')
      return a
    },
    transfer: (r: string, k: HostKey, userId: string) => asRoom(call('POST', room(r, '/host/transfer'), { ...k, userId })),

    join: (r: string, o: { deviceId: string; canHost: boolean }) => asRoom(call('POST', room(r, '/join'), o)),
    joinByCode: (o: { code: string; deviceId: string; canHost: boolean }) => asRoom(call('POST', JOIN, o)),
    /** its yes starts the host's minute anew, so it has to be the server's own, and for this turn as host */
    heartbeat: async (r: string, o: { deviceId: string; canHost: boolean; hostEpoch?: number }) => {
      const a = await call<{ ok: true; rev: number; hostEpoch?: number } | null>('POST', room(r, '/heartbeat'), o)
      if (a?.ok !== true || typeof a.rev !== 'number' || (o.hostEpoch !== undefined && a.hostEpoch !== undefined && a.hostEpoch !== o.hostEpoch)) throw new TeamHttpError(0, 'network')
      return a
    },
    leave: (r: string, deviceId: string) => call('POST', room(r, '/leave'), { deviceId, allDevices: false }),
    /** only after the person pressed "take over" and the microphone is allowed */
    claim: (r: string, deviceId: string) =>
      asHosted(call<{ room: WireRoom; recordingGap: { fromAt: string; toAt: string } | null }>('POST', room(r, '/host/claim'), { deviceId, micConfirmed: true }), deviceId),
    decline: (r: string, deviceId: string) => call('POST', room(r, '/host/decline'), { deviceId }),
    requestHost: (r: string) => call('POST', room(r, '/host/request'), {}),

    messages: (r: string, before?: number) => call<{ messages: WireMessage[]; hasMore: boolean; rev: number }>('GET', room(r, `/messages?limit=200${before === undefined ? '' : `&before=${before}`}`)),
    send: (r: string, o: { clientId: string; text: string; replyToId: string | null; mentions: string[]; attachmentIds: string[] }) => asMessage(call('POST', room(r, '/messages'), o)),
    deleteMessage: (r: string, m: string) => call('DELETE', room(r, `/messages/${id(m)}`)),
    react: (r: string, m: string, emoji: string, on: boolean) => asMessage(call(on ? 'PUT' : 'DELETE', room(r, `/messages/${id(m)}/reactions/${id(emoji)}`))),
    read: (r: string, seq: number) => call('POST', room(r, '/read'), { seq }),

    upload: async (r: string, f: { name: string; mime: string; bytes: Uint8Array }) =>
      (JSON.parse(new TextDecoder().decode(await c.bytes('POST', room(r, '/attachments'), { body: f.bytes, signal: within(FILE_TIMEOUT_MS),
        headers: { 'content-type': f.mime, 'x-mb-file-name': id(f.name) } }).catch(known()))) as { attachment: WireFile }).attachment,
    download: (fileId: string, max: number) => c.bytes('GET', `/v1/chat/attachments/${id(fileId)}/content`, { max, signal: within(FILE_TIMEOUT_MS) }).catch(known()),

    saved: (o: { roomId?: string; meetingId?: string } = {}) => call<{ items: WireSaved[]; rooms: WireSavedRoom[] }>('GET', `/v1/chat/saved?${new URLSearchParams(o)}`),
    pin: (r: string, messageId: string) => asItem(call('POST', room(r, '/pins'), { messageId })),
    note: (r: string, o: { text: string; messageId: string | null }) => asItem(call('POST', room(r, '/notes'), { ...o, keepAttachments: !!o.messageId })),
    task: (r: string, o: { text: string; messageId: string | null; assigneeUserId: string | null; dueAt: string | null }) =>
      asItem(call('POST', room(r, '/tasks'), { ...o, keepAttachments: !!o.messageId })),
    updateSaved: (item: string, o: { baseVersion: number; text?: string; done?: boolean; assigneeUserId?: string | null; dueAt?: string | null }) =>
      asItem(call('PATCH', `/v1/chat/saved/${id(item)}`, o)),
    removeSaved: (item: string) => call('DELETE', `/v1/chat/saved/${id(item)}`),
  }
}
export type ChatApi = ReturnType<typeof chatApi>

/**
 * What a person typed, pasted or scanned to join: six digits, or a QR code's text for this very server and team. A code for
 * another one is refused, and never connects anywhere.
 */
export function joinCode(raw: string, here: { serverUrl: string; orgId: string }): { code: string } | { error: 'wrong_code' | 'other_server' | 'other_team' } {
  if (raw.length > 2000) return { error: 'wrong_code' }
  const digits = raw.replace(/[\s-]/g, '')
  if (/^[0-9]{6}$/.test(digits)) return { code: digits }
  let u: URL
  try { u = new URL(raw.trim()) } catch { return { error: 'wrong_code' } }
  const q = u.searchParams, code = q.get('code') ?? ''
  if (u.protocol !== 'meetingbuddy:' || `${u.host}${u.pathname}` !== 'live-chat/join' || q.get('v') !== '1' || !/^[0-9]{6}$/.test(code)) return { error: 'wrong_code' }
  let server: URL
  try { server = new URL(q.get('server') ?? '') } catch { return { error: 'wrong_code' } }
  // a server may be known by two addresses (public, and at home): the scanned one is never asked, the person can type the six digits instead
  if (server.origin !== new URL(here.serverUrl).origin) return { error: 'other_server' }
  return q.get('org') === here.orgId ? { code } : { error: 'other_team' }
}
