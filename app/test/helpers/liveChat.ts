import { vi } from 'vitest'
import { createLiveChat, type LiveChatDeps, type LiveChatNotice } from '../../src/main/liveChat/engine'
import type { Shield } from '../../src/main/liveChat/presentation'
import { TeamClient, type Fetch, type SseEvent } from '../../src/main/teamSync/client'
import type { TeamLeaseKey } from '../../src/shared/types'

export type Recording = { id: string; title: string; paused: boolean; shared: boolean; attendees: Array<{ email: string | null }> }

/** One Mac with the live chat and everything around it faked but the server, which is behind `fetch`. */
export function mac(o: { fetch: Fetch; user: { id: string; name: string }; org: string; token?: string; device?: string; now?: () => number; mono?: () => number; enabled?: boolean; server?: string; supported?: boolean; hosted?: Map<string, number> }) {
  const requests: Array<{ method: string; path: string; body: string }> = []
  const counted: Fetch = (url, init) => {
    requests.push({ method: init?.method ?? 'GET', path: url.replace(o.server ?? 'https://mb.example.com', ''), body: typeof init?.body === 'string' ? init.body : '' })
    return o.fetch(url, init)
  }
  const client = new TeamClient({ fetch: counted, serverUrl: o.server ?? 'https://mb.example.com', token: o.token ?? `session:${o.user.id}`, orgId: o.org })
  const s = {
    enabled: o.enabled ?? true, signedIn: true, recording: null as Recording | null, lease: null as TeamLeaseKey | null, elsewhere: false,
    shield: { shield: 'clear', reason: null } as Shield, shieldOn: false, mainProtected: false, protects: true, focused: false, mic: true, starts: true, pauses: true,
    windowOpen: false, windowFocused: false, stream: null as ((ev: SseEvent) => void) | null, abort: null as AbortController | null, notices: [] as LiveChatNotice[], attending: null as string | null,
    log: [] as string[], changes: 0,
  }
  /** what teamSync's event loop does: one stream, opened with chat=1, its events handed over */
  const stream: LiveChatDeps['stream'] = (to) => {
    s.stream = to
    s.abort?.abort()
    s.abort = null
    if (!to) return
    void (async () => {
      while (s.stream === to) {
        const abort = s.abort = new AbortController()
        // a cut connection says nothing more, whatever was on its way
        try { for await (const ev of client.events(abort.signal, { chat: true })) { if (abort.signal.aborted || s.stream !== to) break; to(ev) } } catch { /* closed */ }
        if (s.stream === to) await new Promise((r) => { setTimeout(r, 2000) })
      }
    })()
  }
  let meetings = 0
  const kept = new Map<string, string>(), hosted = o.hosted ?? new Map<string, number>()
  const deps: LiveChatDeps = {
    session: () => (s.signedIn ? { client, userId: o.user.id, orgId: o.org, key: `${o.org}|${o.user.id}` } : null), stream,
    supported: o.supported ?? true, enabled: () => s.enabled, setEnabled: (on) => { s.enabled = on }, deviceId: () => o.device ?? `mac-${o.user.name}`,
    recording: () => s.recording, lease: () => s.lease, adoptLease: (id, key) => { s.log.push(`lease ${id} ${key.icalUid}`) }, recordedElsewhere: () => s.elsewhere, eventId: (k) => `event:${k.icalUid}`,
    canRecord: () => !s.recording, microphone: async () => { s.log.push('microphone'); return s.mic },
    startRecording: async (r) => {
      s.log.push(`start ${r.title}${r.resume ? ` resume=${r.resume}` : ''}`)
      if (!s.starts) return null
      s.recording = { id: r.resume ?? `taken-${++meetings}`, title: r.title, paused: false, shared: false, attendees: [] }
      chat.recordingStarted()
      return s.recording.id
    },
    pauseRecording: (id, paused) => {
      s.log.push(`${paused ? 'pause' : 'unpause'} ${id}`)
      if (!s.pauses || s.recording?.id !== id) return false
      s.recording.paused = paused
      chat.recordingChanged()
      return true
    },
    stopRecording: (id) => { s.log.push(`stop ${id}`); if (s.recording?.id === id) { s.recording = null; chat.recordingStopped(id) } },
    keepRoom: (id, room) => { kept.set(id, room) }, keptRoom: (id) => kept.get(id) ?? null,
    keepHosted: (room, epoch) => { hosted.set(room, epoch) }, hostedHere: (room) => hosted.get(room) ?? null,
    renameMeeting: (_id, title) => { if (s.recording) { s.recording.title = title; chat.recordingChanged() } },
    shield: { start: () => { s.shieldOn = true }, stop: () => { s.shieldOn = false }, state: () => (s.shieldOn ? s.shield : { shield: 'uncertain', reason: 'checking' }) },
    protectMain: (on) => { s.mainProtected = on && s.protects; return s.mainProtected }, mainProtected: () => s.mainProtected, mainFocused: () => s.focused,
    window: { open: () => { s.windowOpen = true }, close: () => { s.windowOpen = false; chat.windowClosed() }, isOpen: () => s.windowOpen, isFocused: () => s.windowOpen && s.windowFocused, isProtected: () => s.protects },
    attendance: { start: (h) => { s.attending = h }, stop: () => { s.attending = null } },
    notify: (k) => { s.notices.push(k) }, clearNotices: (kinds) => { s.notices = s.notices.filter((n) => !kinds.includes(n)) }, qr: (text) => `qr:${text}`, readFile: async () => new Uint8Array(),
    changed: () => { s.changes++ }, now: o.now, mono: o.mono ?? o.now,
  }
  const chat = createLiveChat(deps)
  return {
    chat, s, requests, client, hosted,
    chats: () => requests.filter((r) => r.path.startsWith('/v1/chat')),
    /** a meeting shared with the team, unless said otherwise: "Local only" is the app's own default, and is asked for by name in the tests about it */
    record(id: string, title: string, emails: string[] = [], shared = true) { s.recording = { id, title, paused: false, shared, attendees: emails.map((email) => ({ email })) }; chat.recordingStarted() },
    stop() { const id = s.recording!.id; s.recording = null; chat.recordingStopped(id) },
    shield(v: Shield) { s.shield = v; chat.shieldChanged() },
    texts: () => chat.state('main').room?.messages.map((m) => m.text) ?? [],
  }
}
export type Mac = ReturnType<typeof mac>
/** real turns of the event loop, with the fake timers standing still */
export const turns = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise<void>((r) => { setImmediate(r) }) }
export const until = async (what: () => unknown, label = String(what)) => {
  for (let i = 0; i < 400; i++) { if (what()) return; await turns(2) }
  throw new Error(`never: ${label}`)
}
/** the server did it and its status arrived, but not what it said: the line went inside the body, or something on the way answered in its place */
export const cutBody = (status: number) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"room":{"id":"r')); c.error(new TypeError('terminated')) } }), { status, headers: { 'content-type': 'application/json' } })
export const UNREADABLE: Array<[string, (status: number) => Response]> = [
  ['cut off', cutBody], ['empty', (status) => new Response('', { status })], ['not JSON', (status) => new Response('<html>Sign in</html>', { status })],
  ['without a room', (status) => new Response('{}', { status })], ['with half a room', (status) => new Response('{"room":{"id":"r1"}}', { status })],
]
/** a refusal the team's server never wrote: a proxy, a sign-in page or another app answered in its place */
export const FOREIGN: Array<[string, () => Response]> = [
  ['an empty 404', () => new Response('', { status: 404 })],
  ['an HTML 404', () => new Response('<html>404 Not Found</html>', { status: 404, headers: { 'content-type': 'text/html' } })],
  ['another app’s JSON 404', () => new Response('{"error":"Not Found","path":"/"}', { status: 404, headers: { 'content-type': 'application/json' } })],
  ['a 404 with a code the server has for another status', () => new Response('{"error":"invalid_request"}', { status: 404 })],
  ['a 404 with the code of a crash', () => new Response('{"error":"internal_error"}', { status: 404 })],
  ['a 404 only joining by code gets', () => new Response('{"error":"invalid_code"}', { status: 404 })],
  ['“not found” with another status', () => new Response('{"error":"not_found"}', { status: 409 })],
  ['“not the host” with another status', () => new Response('{"error":"not_host"}', { status: 403 })],
  ['“signed out” with another status', () => new Response('{"error":"unauthenticated"}', { status: 400 })],
  ['an HTML 401', () => new Response('<html>Sign in</html>', { status: 401 })],
  ['an HTML 403', () => new Response('<html>Blocked</html>', { status: 403 })],
]
/** a yes the team's server never wrote: a sign-in page or a hotspot answered in its place */
export const FOREIGN_YES: Array<[string, () => Response]> = [
  ['a 200 sign-in page', () => new Response('<html>Sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } })],
  ['an empty 200', () => new Response('', { status: 200 })],
  ['an empty 204', () => new Response(null, { status: 204 })],
  ['a 200 {}', () => new Response('{}', { status: 200 })],
  ['a 200 {"ok":"true"}', () => new Response('{"ok":"true"}', { status: 200 })],
]
export const TIMERS = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const
export const fakeTimers = () => vi.useFakeTimers({ toFake: [...TIMERS] })
