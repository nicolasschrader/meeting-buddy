import { randomUUID } from 'node:crypto'
import { LIVE_CHAT_TEXT_MAX, type LiveChatClosed, type LiveChatDraftFile, type LiveChatError, type LiveChatFile, type LiveChatMeeting, type LiveChatMessage, type LiveChatPhase,
  type LiveChatResult, type LiveChatSaved, type LiveChatSavedMeeting, type LiveChatState, type LiveChatTakeover } from '../../shared/liveChat'
import type { TeamLeaseKey } from '../../shared/types'
import { TeamHttpError, type SseEvent, type TeamClient } from '../teamSync/client'
import { membersInCall, membersInvited } from './attendance'
import { chatApi, joinCode, type ChatApi, type HostKey, type WireFile, type WireMember, type WireMessage, type WireRoom, type WireSaved } from './client'
import type { Shield } from './presentation'

export type LiveChatSession = { client: TeamClient; userId: string; orgId: string; key: string }
export type LiveChatSurface = 'main' | 'window'
export type LiveChatNotice = 'mention' | 'takeover' | 'paused'
export type LiveChatDeps = {
  session(): LiveChatSession | null
  /** the team's one event stream, with the chat's events while there is someone to give them to */
  stream(to: ((ev: SseEvent) => void) | null): void
  /** this system can say whether its screen is captured. Where it can't the chat could never be shown, so nothing is asked and no room is made */
  supported: boolean
  enabled(): boolean
  setEnabled(on: boolean): void
  deviceId(): string
  /** the meeting recorded on this Mac now. shared: with the team, by this person's choice. Any other meeting is unknown to the server until they invite someone or show a code */
  recording(): { id: string; title: string; paused: boolean; shared: boolean; attendees: Array<{ email: string | null }> } | null
  /** the calendar occurrence whose recording lease this Mac holds, else null */
  lease(meetingId: string): TeamLeaseKey | null
  adoptLease(meetingId: string, key: TeamLeaseKey): void
  recordedElsewhere(meetingId: string): boolean
  /** this person's own calendar event of an occurrence */
  eventId(o: TeamLeaseKey): string | null
  /** it could record a meeting now, or ask to */
  canRecord(): boolean
  /** asks for the microphone when it wasn't yet; only ever called from acceptTakeover, so after a click */
  microphone(): Promise<boolean>
  /** resume: this Mac's own note of the same meeting */
  startRecording(o: { title: string; resume: string | null }): Promise<string | null>
  /** pauses it, or goes on; false: it couldn't */
  pauseRecording(meetingId: string, paused: boolean): boolean
  stopRecording(meetingId: string): void
  renameMeeting(meetingId: string, title: string): void
  /** the room a note here took over: the server knows it by the first host's note only. Kept, so what was saved in it is found after the meeting */
  keepRoom(meetingId: string, roomId: string): void
  keptRoom(meetingId: string): string | null
  /** a room this Mac became host of, and its turn as host. Survives the app: once the host's minute is over the server names neither any more */
  keepHosted(roomId: string, epoch: number): void
  hostedHere(roomId: string): number | null
  shield: { start(): void; stop(): void; state(): Shield }
  /** keeps the main window out of captures, or lets it back; false: it couldn't. macOS 27.2 doesn't let a window back until it is made anew */
  protectMain(on: boolean): boolean
  /** it is left out of captures already */
  mainProtected(): boolean
  /** the person is looking at the main window */
  mainFocused(): boolean
  window: { open(): void; close(): void; isOpen(): boolean; isFocused(): boolean; isProtected(): boolean }
  attendance: { start(hostName: string): void; stop(): void }
  /** paused: a chat's recording waits for the server; takeover: it needs this person. Both concern the microphone and say no name, so no shield hides them */
  notify(kind: LiveChatNotice): void
  clearNotices(kinds: LiveChatNotice[]): void
  /** a QR code as an image the page may load */
  qr(text: string): string
  readFile(path: string): Promise<Uint8Array>
  changed(): void
  now?: () => number
  /** a clock nobody sets, in ms */
  mono?: () => number
}

/** when a request was sent, by both clocks: the wall clock also counts a sleep, the other can't be turned back */
type Stamp = { mono: number; wall: number }
/** title and paused: what the server was last told */
type Hosting = { meetingId: string; epoch: number; title: string; paused: boolean }
type Pending = { clientId: string; text: string; replyTo: string | null; mentions: string[]; files: Array<Draft & { uploaded?: { id: string; at: number } }>; at: number; state: 'sending' | 'failed'; error?: LiveChatError }
/** ends: the note whose recording is over, or before whose own room this one has to go */
type Bye = { tell(): Promise<unknown>; ends: string | null; dropped: boolean; wake(): void }
type Draft = LiveChatDraftFile & { path?: string; bytes?: Uint8Array }
type Joined = {
  id: string; room: WireRoom; hosting: Hosting | null
  messages: Map<string, { m: WireMessage; rev: number }>; gone: Set<string>; saved: Map<string, { item: WireSaved; rev: number }>; goneSaved: Set<string>
  pending: Map<string, Pending>; hasOlder: boolean; unread: { count: number; mentions: number }; readSeq: number
  /** the highest rev heard of */
  rev: number
  /** nothing up to this rev is missing here. An event that skips one doesn't raise it: the heartbeat then has everything fetched again */
  whole: number; sent: Stamp; reconnecting: boolean; wiped: boolean; hostRequest: { id: string; name: string } | null
  beat: ReturnType<typeof setTimeout> | null; deadline: ReturnType<typeof setTimeout> | null
}

const RETRY_MS = 5_000, MEMBERS_MS = 5 * 60_000, UPLOAD_KEPT_MS = 9 * 60_000, FAREWELL_TRIES = 12, STOP_TRIES = 120, CLAIM_TRIES = 3, CLAIM_WAIT_MS = 2_000, CLAIM_MS = 20_000, LAST_WORDS_MS = 1_500, DRAFTS_MAX = 20
const ok = <T>(value: T): LiveChatResult<T> => ({ ok: true, value })
const no = (error: LiveChatError): { ok: false; error: LiveChatError } => ({ ok: false, error })
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null)
const same = (a: TeamLeaseKey | null, b: TeamLeaseKey | null) => !!a && !!b && a.icalUid === b.icalUid && Date.parse(a.recurrenceStartUtc) === Date.parse(b.recurrenceStartUtc)

const ERRORS: Record<string, LiveChatError> = {
  network: 'network', unauthenticated: 'not_connected', session_required: 'not_connected', not_an_org_member: 'not_connected', live_chat_disabled: 'not_ready', chat_key_unavailable: 'not_ready',
  not_found: 'not_found', join_required: 'no_room', device_not_joined: 'no_room', code_required: 'removed', host_required: 'not_host', not_host: 'not_host', invalid_code: 'wrong_code',
  too_many_attempts: 'too_many_tries', too_many_messages: 'too_fast', room_frozen: 'frozen', claim_not_available: 'taken', room_exists: 'taken', recording_lease_held: 'taken',
  cannot_host: 'cannot_host', not_a_participant: 'cannot_host', version_conflict: 'conflict', file_too_large: 'file_too_large', room_storage_full: 'file_too_large',
}
/** the server has no such room for this person */
const gone = (e: unknown): boolean => e instanceof TeamHttpError && e.status === 404 && e.code === 'not_found'
/** no answer, or none that says whether it was done */
const lost = (e: unknown): boolean => e instanceof TeamHttpError && (e.status === 0 || e.status >= 500)
/** it can't have been done: the request never left this Mac */
const unsent = (e: unknown): boolean => e instanceof TeamHttpError && e.extra.neverSent === true
const errorOf = (e: unknown): LiveChatError => (e instanceof TeamHttpError ? ERRORS[e.code] ?? (e.status === 0 || e.status >= 500 ? 'network' : 'failed') : 'failed')

/**
 * The live team chat (shared/liveChat.ts) of one signed-in Mac. Switched off, nothing of it runs: no request, no timer, no
 * window. On, it lists the team's live meetings, and a recording made here stays unknown to the server until a team member
 * is found invited or in the call, or the person asks for a code. Chat lives in this closure only and goes with access:
 * leaving, removal, the end of the recording, signing out, another team, or a minute without the server.
 */
export function createLiveChat(d: LiveChatDeps) {
  const now = d.now ?? Date.now, mono = d.mono ?? (() => performance.now())
  const stamp = (): Stamp => ({ mono: mono(), wall: now() })
  const since = (s: Stamp) => Math.max(mono() - s.mono, now() - s.wall)
  let session: LiveChatSession | null = null, refused: TeamClient | null = null, api: ChatApi | null = null
  /** a new one with every sign-in, team or switch: an answer to an older one is dropped */
  let gen = 0
  let availability: LiveChatState['availability'] = 'off'
  let grace = 60_000, heartbeat = 15_000, limits = { text: LIVE_CHAT_TEXT_MAX, file: 10 * 1024 * 1024, files: 10, title: 200 }
  /** the server's clock minus this one */
  let skew = 0
  let rooms = new Map<string, WireRoom>()
  let joined: Joined | null = null
  let closed: LiveChatState['closed'] = null
  let sidebarOpen = false, savedOpen = false, wantWindow = false, closingWindow = false, savedVersion = 0
  let creating: Promise<LiveChatResult<Joined>> | null = null, accepting = false, syncing = false, syncAgain = false
  let connectTimer: ReturnType<typeof setTimeout> | null = null, expiryTimer: ReturnType<typeof setTimeout> | null = null
  let members: { at: number; list: Promise<WireMember[]> } | null = null
  /** what the first look at a recording found, so nobody is invited twice, or again after being removed */
  let looked: { meetingId: string; emails: string; ids: Set<string> } | null = null
  /** notes this Mac recorded as a room's host, to go on in if it gets the recording back */
  const recordedHere = new Map<string, string>()
  /**
   * the recording of a room whose host this Mac may not be any more: paused until this Mac has it for certain and the person says so
   * (acceptTakeover), or somebody else does, and then it is saved. roomId '': whether there is a room at all isn't known yet (making).
   * epoch: this Mac's own last one, once the role is lost. Never the room's, which may be a successor's by now
   */
  let held: { roomId: string; meetingId: string; epoch?: number } | null = null
  let heldTimer: ReturnType<typeof setTimeout> | null = null
  const declined = new Set<string>()
  const drafts = new Map<string, Draft>()
  /** files of the internal areas read last, and their items' versions */
  let areas = new Map<string, WireSaved>()
  /**
   * rooms the server gave this Mac, or may have, without a recording having started here: the answer was lost, or the recorder failed.
   * Only the button goes on. since: when nothing is recorded any more. epoch: the turn as host the claim would bring, only to tell whether somebody else has had it
   */
  const claimed = new Map<string, { since: number | null; epoch: number | null }>()
  /** recordings whose room was asked for without a clear answer, and since when: it may exist, and after a minute somebody else may record there */
  const making = new Map<string, Stamp>()
  let makingTimer: ReturnType<typeof setTimeout> | null = null
  /** every request goes through it, so nothing is under way any more once the chat is off */
  let line = new AbortController(), switching: Promise<unknown> = Promise.resolve()
  const farewells = new Set<Promise<void>>()
  /** what the server hasn't been told yet, by room. ends: the recording is over here, so the room is as good as gone */
  const byes = new Map<string, Bye>()
  /** rooms of an earlier run of the app that were told to end, with the turn as host: a refusal is final */
  const orphans = new Set<string>()
  let hurry = false

  /** what the person was last told outside the window */
  let told = ''
  function changed() { remind(); d.changed() }
  /** once for each reason, and away again with it */
  function remind() {
    const t = takeover(), offered = t && (held || t.kind === 'host_lost' || t.kind === 'transfer')
    const next = offered ? `takeover ${offerKey(t)}` : held && heldReason() === 'offline' ? `paused ${held.roomId}` : ''
    if (next === told) return
    told = next
    d.clearNotices(['takeover', 'paused'])
    if (next && !d.mainFocused()) d.notify(offered ? 'takeover' : 'paused')
  }

  const live = (g: number) => g === gen
  const me = () => session?.userId ?? ''
  const key = (h: Hosting): HostKey => ({ deviceId: d.deviceId(), hostEpoch: h.epoch })
  const local = (iso: string | null | undefined) => { const at = ms(iso); return at === null ? null : at - skew }

  // ---------- what may be shown ----------
  /** content is on the main window's page */
  const inMain = () => (sidebarOpen && !!joined) || savedOpen
  const wantsShield = () => d.enabled() && (!!joined || sidebarOpen || savedOpen)
  function shieldOf(surface: LiveChatSurface): Shield {
    const s = d.shield.state()
    if (s.shield !== 'clear') return s
    const kept = surface === 'window' ? !d.window.isOpen() || d.window.isProtected() : !inMain() || d.protectMain(true)
    return kept ? s : { shield: 'uncertain', reason: 'unprotected' }
  }
  const clear = () => d.shield.state().shield === 'clear'
  /** the person is at the chat: nothing to count or to notify. A window that merely floats there proves nothing */
  const looking = () => clear() && (d.window.isFocused() || (sidebarOpen && d.mainFocused()))
  function closeWindow() { closingWindow = true; try { d.window.close() } finally { closingWindow = false } }
  /** the watcher runs only while there is something to protect */
  function watchScreen() {
    if (wantsShield()) d.shield.start(); else d.shield.stop()
    d.protectMain(d.enabled() && inMain())
  }
  /** anything but clear: the window goes, with it every mention, chosen file and code. The page drops what was typed (state.shield) */
  function shieldChanged() {
    if (!clear()) { if (d.window.isOpen()) closeWindow(); d.clearNotices(['mention']); drafts.clear(); areas = new Map() }
    else if (wantWindow && joined && !d.window.isOpen()) d.window.open()
    changed()
    markRead()
  }

  // ---------- leaving, and everything that has to go with it ----------
  function wipe(reason: LiveChatClosed | null) {
    const j = joined
    if (!j) return
    if (j.beat) clearTimeout(j.beat)
    if (j.deadline) clearTimeout(j.deadline)
    joined = null
    d.attendance.stop()
    drafts.clear()
    areas = new Map()
    d.clearNotices(['mention'])
    wantWindow = false
    if (d.window.isOpen()) closeWindow()
    savedVersion++
    if (reason) closed = { reason, title: j.room.title }
    watchScreen()
    changed()
  }
  /**
   * tells the server once access here is already gone: again for a while when it can't be reached, a single second try when in a hurry.
   * ends: the note whose recording is over. That is told until no server would still have the room
   */
  function farewell(roomId: string, tell: () => Promise<unknown>, o: { ends?: string; told?: (how: 'done' | 'refused' | 'unreached') => void } = {}) {
    const bye: Bye = { tell, ends: o.ends ?? null, dropped: false, wake: () => {} }, told = o.told ?? (() => {}), cut = line.signal, tries = o.ends ? STOP_TRIES : FAREWELL_TRIES
    byes.set(roomId, bye)
    const run = (async () => {
      for (let i = 0; i < (hurry ? 2 : tries) && !bye.dropped && !cut.aborted; i++) {
        try { await tell(); told('done'); return } catch (e) { if (!lost(e)) { told(gone(e) ? 'done' : 'refused'); return } }
        await new Promise<void>((r) => { bye.wake = r; setTimeout(r, hurry ? 1000 : RETRY_MS).unref?.() })
      }
      told('unreached')
    })().finally(() => { farewells.delete(run); if (byes.get(roomId) === bye) byes.delete(roomId) })
    farewells.add(run)
  }
  const over = (roomId: string) => !!byes.get(roomId)?.ends
  /** the host's recording is over (stop deletes the chat for everyone), or this device goes */
  function goodbye(reason: LiveChatClosed | null) {
    const j = joined, a = api, user = me(), asking = creating
    if (!a) return
    for (const [meetingId, sent] of making) {
      const tell = async () => {
        // as long as the request is under way, a list without the room proves nothing
        await asking
        const room = (await a.rooms()).rooms.find((r) => r.meetingId === meetingId && r.host.userId === user)
        if (room) await a.stop(room.id, { deviceId: d.deviceId(), hostEpoch: room.member?.hostEpoch ?? 1 })
      }
      if (d.recording()?.id === meetingId && !held) outlive('', meetingId, sent, tell); else farewell(`made ${meetingId}`, tell)
    }
    making.clear()
    if (!j) return
    const h = j.hosting, k = h && key(h), device = d.deviceId()
    wipe(reason)
    if (k) rooms.delete(j.id)
    if (!h || !k || held || d.recording()?.id !== h.meetingId) { if (h && k) farewell(j.id, () => a.stop(j.id, k), { ends: h.meetingId }); else farewell(j.id, () => a.leave(j.id, device)); return }
    outlive(j.id, h.meetingId, j.sent, () => a.stop(j.id, k))
  }
  /**
   * the recording outlives its room (signed out, switched off). It goes on for good once the server says the room is over;
   * otherwise somebody else may have it after the minute: then it waits, or without a chat to wait in, is saved
   */
  function outlive(roomId: string, meetingId: string, sent: Stamp, tell: () => Promise<unknown>) {
    const lapse = () => {
      clearTimeout(timer)
      if (d.recording()?.id !== meetingId || joined?.hosting?.meetingId === meetingId) return
      if (!d.enabled()) { d.stopRecording(meetingId); return }
      if (!roomId) making.set(meetingId, sent)
      hold(roomId, meetingId); changed(); void sync()
    }
    const timer = setTimeout(lapse, Math.max(1, grace - since(sent)))
    timer.unref?.()
    farewell(roomId || `made ${meetingId}`, tell, { told: (how) => { if (how === 'done') clearTimeout(timer); else if (how === 'refused') lapse() } })
  }
  /** no session, or not this one any more. A held recording is saved, unless signing in again may still tell whose it is */
  function reset(reason: LiveChatClosed | null, keepHeld = false) {
    gen++
    wipe(reason)
    if (heldTimer) clearTimeout(heldTimer)
    heldTimer = null
    if (held && !keepHeld) { const h = held; held = null; d.stopRecording(h.meetingId) }
    if (connectTimer) clearTimeout(connectTimer)
    if (expiryTimer) clearTimeout(expiryTimer)
    if (makingTimer) clearTimeout(makingTimer)
    connectTimer = expiryTimer = makingTimer = null
    making.clear()
    d.stream(null)
    session = null; api = null; members = null; looked = null
    rooms = new Map(); orphans.clear(); declined.clear(); recordedHere.clear(); claimed.clear(); drafts.clear(); areas = new Map()
    creating = null; syncing = syncAgain = false
    savedVersion++
  }
  function signedOut(reason: 'signed-out' | 'unsupported') {
    refused = session?.client ?? null
    // the room goes on without this Mac, and with another host in a minute; without live chat on the server nobody can be one
    if (joined && reason === 'signed-out') demote(joined)
    const unsure = [...making]
    reset('signed-out', reason === 'signed-out')
    if (reason === 'signed-out') for (const [id, sent] of unsure) if (d.recording()?.id === id) { making.set(id, sent); hold('', id) }
    availability = reason
    changed()
  }
  /** the server says this Mac is not the host any more: its microphone stops at once. Whether for good, settle() finds out */
  function demote(j: Joined) {
    const h = j.hosting
    if (!h) return
    j.hosting = null
    j.hostRequest = null
    recordedHere.set(j.id, h.meetingId)
    hold(j.id, h.meetingId)
    if (held?.meetingId === h.meetingId) held.epoch = h.epoch
    settleLater()
    changed()
  }
  /** the microphone stops now, and everything recorded stays. A pause that fails is a stop: it must not go on */
  function hold(roomId: string, meetingId: string) {
    if (held) return
    held = { roomId, meetingId }
    if (d.recording()?.id !== meetingId || !d.pauseRecording(meetingId, true)) { held = null; d.stopRecording(meetingId) }
  }
  /** stopped by hand after the role was lost: the server ends the room as long as nobody has taken over (contract 4d), and refuses this epoch once somebody has */
  function stopLost(a: ChatApi, roomId: string, meetingId: string, epoch: number) {
    if (joined?.id === roomId) wipe('ended')
    rooms.delete(roomId)
    farewell(roomId, () => a.stop(roomId, { deviceId: d.deviceId(), hostEpoch: epoch }), { ends: meetingId, told: (how) => { if (how === 'refused') void sync() } })
  }
  /**
   * The app went down as host, and another note of the same event records here now. Nobody keeps that room alive, so within a minute
   * somebody else would be asked to record beside this Mac: it is ended, as Stop would have done (what was kept in it stays).
   * Only with this Mac's own turn as host: the server names it while this Mac is the host, afterwards only this Mac knows it
   * (hostedHere). The server refuses it once anybody has taken over.
   */
  function endOrphans() {
    const rec = d.recording(), a = api, lease = rec && d.lease(rec.id)
    if (!rec || !a || !lease || availability !== 'ready' || accepting || held) return
    for (const r of [...rooms.values()]) {
      if (r.meetingId === rec.id || !same(r.occurrence, lease) || r.host.userId !== me() || byes.has(r.id) || (joined?.id === r.id && joined.hosting)) continue
      const epoch = r.state !== 'active' ? d.hostedHere(r.id) : hostHere(r) ? r.member!.hostEpoch : null
      if (epoch === null || (r.member && r.member.hostEpoch !== epoch) || orphans.has(`${r.id} ${epoch}`)) continue
      orphans.add(`${r.id} ${epoch}`)
      stopLost(a, r.id, rec.id, epoch)
    }
  }
  /** nobody has it yet and this person may still claim it: the recording waits, paused. Anything else saves it as it is */
  const recoverable = (r: WireRoom | undefined) => !!r && r.host.userId === me() && (r.state !== 'active' || stranded(r))
  const hostHere = (r: WireRoom) => r.state === 'active' && !!r.member?.isHost && r.member.hostDeviceId === d.deviceId()
  /** the server counts on this Mac, and it records nothing for that room */
  const stranded = (r: WireRoom) => claimed.has(r.id) && hostHere(r)
  /** a full disk must not cost the host its minute: without this only a crash is answered less well */
  function keepTurn(roomId: string, epoch: number) { try { if (d.hostedHere(roomId) !== epoch) d.keepHosted(roomId, epoch) } catch { /* not kept */ } }
  /**
   * What a room says about this Mac's turn as host. One the server gave it is kept, whether the answer to the claim came or not. A claim
   * is over only once somebody else had that turn: until then it may still arrive
   */
  function weigh(r: WireRoom) {
    const c = claimed.get(r.id), m = r.member
    if (!m) return
    if (hostHere(r)) { keepTurn(r.id, m.hostEpoch); if (c) c.epoch = m.hostEpoch; return }
    if (c && c.epoch !== null && (m.hostEpoch > c.epoch || (m.hostEpoch === c.epoch && (r.state === 'active' || r.host.userId !== me())))) claimed.delete(r.id)
  }
  /**
   * There is no way to hand such a room back but silence: a heartbeat, even a participant's, may keep the server from asking somebody
   * else. So this Mac is out of it, and in again with the button (takeover "own").
   */
  function hush() { if (joined && !joined.hosting && !accepting && stranded(joined.room)) wipe(null) }
  const heldReason = () => (held && !held.roomId ? 'offline' as const : !joined?.hosting ? session ? 'lost_host' as const : 'offline' as const : joined.reconnecting ? 'offline' as const : 'still_host' as const)
  function settle(room: WireRoom | undefined) {
    const h = held
    // still this Mac's as far as anyone knows: the heartbeat finds out
    if (!h || !h.roomId || accepting || (joined?.id === h.roomId && joined.hosting)) return
    if (recoverable(room)) { if (!heldTimer) settleLater(); return }
    held = null
    d.stopRecording(h.meetingId)
  }
  /** the event stream may be down as well: asked for until it is settled */
  function settleLater() {
    if (heldTimer) clearTimeout(heldTimer)
    heldTimer = setTimeout(() => { heldTimer = null; if (held && session) { settleLater(); void sync() } }, heartbeat)
    heldTimer.unref?.()
  }
  function removed(roomId: string) {
    rooms.delete(roomId)
    recordedHere.delete(roomId)
    savedVersion++
    if (joined?.id === roomId) { demote(joined); wipe('removed') } else changed()
    if (held?.roomId === roomId) settle(undefined)
  }
  /** what an error says about this session or room; false: nothing, it was the network or the request itself */
  function heed(e: unknown, j: Joined | null, roomRoute = false): boolean {
    if (!(e instanceof TeamHttpError)) return false
    if (e.status === 401 || e.code === 'session_required' || e.code === 'not_an_org_member') { signedOut('signed-out'); return true }
    if (e.code === 'live_chat_disabled') { signedOut('unsupported'); return true }
    if (!j || joined !== j) return false
    if (e.code === 'code_required') { removed(j.id); return true }
    if (e.code === 'not_host') { demote(j); void refresh(j); return true }
    if (e.code === 'join_required') { demote(j); wipe('lost'); void sync(); return true }
    if (e.code === 'device_not_joined') { wipe('lost'); void sync(); return true }
    if (roomRoute && gone(e)) { rooms.delete(j.id); demote(j); wipe('ended'); if (held?.roomId === j.id) settle(undefined); return true }
    return false
  }

  // ---------- connecting ----------
  async function connect() {
    if (!d.enabled()) return
    if (!d.supported) { availability = 'unsupported'; changed(); return }
    const s = d.session()
    if (session && s?.client === session.client && s.key === session.key) return
    if (s && s.client === refused) return
    if (session) { goodbye('signed-out'); reset('signed-out') }
    refused = null
    if (!s) { availability = 'signed-out'; changed(); return }
    session = s; api = chatApi(s.client, line.signal); availability = 'connecting'
    changed()
    await handshake(++gen)
  }
  async function handshake(g: number) {
    let info
    try { info = await api!.info() } catch {
      if (live(g)) { connectTimer = setTimeout(() => void handshake(g), 30_000); connectTimer.unref?.() }
      return
    }
    if (!live(g)) return
    const c = info.features?.liveChat === true ? info.liveChat : null
    // reset() is not needed: nothing was opened yet
    if (!c || c.apiVersion !== 1) { availability = 'unsupported'; changed(); return }
    heartbeat = c.timing.heartbeatMs; grace = c.timing.disconnectGraceMs
    limits = { text: Math.min(LIVE_CHAT_TEXT_MAX, c.limits.maxTextLength), file: c.limits.maxFileBytes, files: c.limits.maxFilesPerMessage, title: c.limits.maxTitleLength }
    availability = 'ready'
    d.stream((ev) => onEvent(g, ev))
    changed()
    await sync()
    if (live(g)) void look()
  }

  /** the list of live meetings, and the open one's content: at first, on every connection of the stream (it replays nothing), and when in doubt */
  async function sync(): Promise<void> {
    if (!api || availability !== 'ready') return
    if (syncing) { syncAgain = true; return }
    syncing = true
    const g = gen
    try {
      do {
        syncAgain = false
        const r = await api.rooms()
        if (!live(g)) return
        // a room event came meanwhile: the answer may be older than it
        if (syncAgain) continue
        skew = (ms(r.serverTime) ?? now()) - now()
        rooms = new Map(r.rooms.filter((x) => !over(x.id)).map((x) => [x.id, x]))
        for (const x of rooms.values()) weigh(x)
        made()
        if (held) settle(rooms.get(held.roomId))
        endOrphans()
        const j = joined
        if (j) {
          const room = rooms.get(j.id)
          if (room?.member) { applyRoom(room); if (joined === j) await load(j) } else await refresh(j)
          if (!live(g)) return
        } else await adopt(g)
      } while (syncAgain)
    } catch (e) { if (live(g)) heed(e, joined) } finally { if (live(g)) { syncing = false; changed() } }
  }
  /** a room was asked for: until that is answered for certain the list is asked, and at the minute the recording pauses, as a host's would */
  function chase() {
    if (makingTimer || !making.size) return
    const id = d.recording()?.id, sent = !held && id ? making.get(id) : undefined
    makingTimer = setTimeout(() => {
      makingTimer = null
      const now = d.recording()?.id, asked = now ? making.get(now) : undefined
      if (now && asked && !held && since(asked) >= grace) { hold('', now); changed() }
      if (session) { void sync(); chase() }
    }, sent ? Math.max(1, Math.min(RETRY_MS, grace - since(sent))) : RETRY_MS)
    makingTimer.unref?.()
  }
  /** what the list of rooms says about them */
  function made() {
    const a = api
    if (creating || !a) return
    for (const id of [...making.keys()]) {
      const room = [...rooms.values()].find((r) => r.meetingId === id), here = d.recording()?.id === id
      if (room && here && room.state === 'active' && room.member?.isHost && room.member.hostDeviceId === d.deviceId()) continue // adopt
      making.delete(id)
      if (!room) {
        // nobody else can be recording it. A pause stays one until the person goes on
        if (held?.meetingId === id && !held.roomId) held = null
        if (here && looked?.meetingId === id) { looked.emails = ''; const g = gen; setTimeout(() => { if (live(g)) void look() }, heartbeat).unref?.() }
      } else if (!here) {
        if (room.host.userId === me()) { rooms.delete(room.id); farewell(room.id, () => a.stop(room.id, { deviceId: d.deviceId(), hostEpoch: room.member?.hostEpoch ?? 1 }), { ends: id }) }
      } else {
        lapsed(room.id, id)
      }
    }
  }
  /** it was made, and isn't this Mac's any more: the microphone stops first, and settle() finds out who has it. Every room starts with epoch 1 */
  function lapsed(roomId: string, meetingId: string, epoch = 1) {
    making.delete(meetingId)
    recordedHere.set(roomId, meetingId)
    if (held?.meetingId === meetingId) held.roomId = roomId; else hold(roomId, meetingId)
    if (held?.meetingId === meetingId) held.epoch ??= epoch
    settleLater()
    changed()
  }
  /** a room this Mac made whose answer never came back. Its minute runs since then: the server has to say yes once more before it counts anew here */
  async function adopt(g: number) {
    const rec = d.recording(), a = api
    const room = rec && !creating && !accepting ? [...rooms.values()].find((r) => r.member?.isHost && r.member.hostDeviceId === d.deviceId() && r.meetingId === rec.id) : undefined
    if (!rec || !room || !a) return
    const sent = stamp(), epoch = room.member!.hostEpoch
    await a.heartbeat(room.id, { deviceId: d.deviceId(), canHost: true, hostEpoch: epoch })
    if (live(g) && !joined && !creating && !accepting && d.recording()?.id === rec.id) open(room, sent, { meetingId: rec.id, epoch, title: room.title, paused: room.recording === 'paused' })
  }

  // ---------- the open room ----------
  /** sent: when the request was sent that says so. The minute counts from there */
  function open(room: WireRoom, sent: Stamp, hosting: Hosting | null): Joined {
    const keepWindow = wantWindow && joined?.id === room.id
    if (joined) wipe(null)
    const bye = byes.get(room.id)
    if (bye) bye.dropped = true
    if (hosting) { claimed.delete(room.id); making.delete(hosting.meetingId); if (held?.meetingId === hosting.meetingId) held.roomId = room.id }
    const j: Joined = { id: room.id, room, hosting, messages: new Map(), gone: new Set(), saved: new Map(), goneSaved: new Set(), pending: new Map(), hasOlder: false,
      unread: room.member?.unread ?? { count: 0, mentions: 0 }, readSeq: room.member?.lastReadSeq ?? 0, rev: room.rev, whole: -1, sent, reconnecting: false, wiped: false, hostRequest: null, beat: null, deadline: null }
    joined = j
    closed = null
    rooms.set(room.id, room)
    minute(j)
    nextBeat(j, Math.max(0, heartbeat - since(sent)))
    if (hosting) keepTurn(room.id, hosting.epoch)
    watchScreen()
    if (!hosting && !d.recording()) d.attendance.start(room.host.name)
    if (keepWindow && clear()) { wantWindow = true; d.window.open() }
    void load(j)
    changed()
    return j
  }
  function nextBeat(j: Joined, after: number) {
    if (j.beat) clearTimeout(j.beat)
    j.beat = setTimeout(() => void beat(j), after)
    j.beat.unref?.()
  }
  /** this Mac offered the recording to somebody: once they take it only the next heartbeat may say so, and until then both record */
  const offering = (j: Joined) => !!j.hosting && j.room.state === 'active' && j.room.member?.handover?.kind === 'transfer'
  const pace = (j: Joined) => (offering(j) ? Math.min(RETRY_MS, heartbeat) : heartbeat)
  /** its own timer, whatever becomes of the heartbeats */
  function minute(j: Joined) {
    if (j.deadline) clearTimeout(j.deadline)
    j.deadline = setTimeout(() => { if (joined !== j) return; if (since(j.sent) >= grace) expire(j); else minute(j) }, Math.max(1, grace - since(j.sent)))
    j.deadline.unref?.()
  }
  /** the server said yes to a request sent then: the minute counts from there. An answer that took longer than that proves nothing */
  function alive(j: Joined, sent: Stamp) {
    if (sent.mono < j.sent.mono || since(sent) >= grace) return
    j.sent = sent
    minute(j)
    if (!j.reconnecting) return
    j.reconnecting = false
    if (j.wiped) { j.wiped = false; void load(j) }
    changed()
  }
  /** a minute without the server: what was read here goes, and a host's microphone stops, as somebody else may be recording from now on */
  function expire(j: Joined) {
    if (joined !== j || j.wiped) return
    if (!j.hosting) { wipe('lost'); return }
    hold(j.id, j.hosting.meetingId)
    if (joined !== j) return
    j.wiped = j.reconnecting = true
    j.whole = -1
    j.messages.clear(); j.saved.clear(); j.pending.clear(); drafts.clear(); d.clearNotices(['mention'])
    changed()
  }
  async function beat(j: Joined) {
    if (joined !== j || !api) return
    // the Mac slept, or the timers were late
    if (since(j.sent) >= grace) expire(j)
    if (joined !== j) return
    const h = j.hosting, sent = stamp()
    try {
      const r = await api.heartbeat(j.id, { deviceId: d.deviceId(), canHost: !!h || d.canRecord(), ...(h ? { hostEpoch: h.epoch } : {}) })
      if (joined !== j) return
      nextBeat(j, pace(j))
      // it answered for a role this Mac no longer has, or didn't have yet
      if (j.hosting !== h) return
      alive(j, sent)
      if (r.rev > j.whole && await refresh(j) && joined === j) await load(j, r.rev)
      reconcile(j)
    } catch (e) {
      if (joined !== j) return
      if (j.hosting !== h) { nextBeat(j, heartbeat); return }
      if (heed(e, j, true)) { if (joined === j) nextBeat(j, heartbeat); return }
      j.reconnecting = true
      nextBeat(j, RETRY_MS)
      changed()
    }
  }
  async function refresh(j: Joined): Promise<boolean> {
    if (joined !== j || !api) return false
    try { const room = await api.room(j.id); if (joined === j) applyRoom(room); return true } catch (e) { if (joined === j) heed(e, j, true); return false }
  }
  function applyRoom(room: WireRoom) {
    if (over(room.id)) return
    const known = rooms.get(room.id)
    if (known && room.rev < known.rev) return
    rooms.set(room.id, room)
    weigh(room)
    const j = joined
    if (j?.id !== room.id && held?.roomId === room.id) settle(room)
    // one that was made after all, late
    if (!j && !creating && !accepting && !claimed.has(room.id) && room.member?.isHost && room.member.hostDeviceId === d.deviceId() && room.meetingId === d.recording()?.id) void sync()
    if (j?.id === room.id) {
      if (!room.member) { demote(j); wipe('lost'); return }
      const offered = offering(j)
      j.room = room
      j.rev = Math.max(j.rev, room.rev)
      if (room.member.lastReadSeq >= j.readSeq) { j.readSeq = room.member.lastReadSeq; j.unread = room.member.unread }
      const h = j.hosting
      if (h && (!room.member.isHost || room.member.hostDeviceId !== d.deviceId() || room.member.hostEpoch !== h.epoch)) demote(j)
      if (held?.roomId === room.id) settle(room)
      if (j.hostRequest && !room.member.participants.some((p) => p.userId === j.hostRequest!.id)) j.hostRequest = null
      reconcile(j)
      if (!offered && offering(j)) nextBeat(j, pace(j))
      hush()
    }
    endOrphans()
    changed()
  }
  /** brings the server up to the recording's own title and pause, whichever way they changed */
  function reconcile(j: Joined) {
    const h = j.hosting, rec = d.recording(), a = api
    if (!h || !a || rec?.id !== h.meetingId || j.reconnecting) return
    // undone: the next heartbeat tries it again
    const after = (p: Promise<WireRoom>, undo: () => void) => void p.then((r) => { if (joined === j) applyRoom(r) }, (e) => { if (joined === j && !heed(e, j)) undo() })
    if (h.paused !== rec.paused) { h.paused = rec.paused; after(a.recording(j.id, key(h), rec.paused ? 'paused' : 'recording'), () => { h.paused = !h.paused }) }
    const title = rec.title.slice(0, limits.title)
    if (h.title !== title) { h.title = title; after(a.rename(j.id, key(h), title), () => { h.title = '' }) }
  }
  /** the newest messages and everything kept: replaces what was here, but for what arrived while asking. rev: what the server had before it was asked */
  async function load(j: Joined, rev = j.room.rev) {
    const a = api
    if (!a) return
    try {
      const [page, saved] = await Promise.all([a.messages(j.id), a.saved({ roomId: j.id })])
      if (joined !== j || j.wiped) return
      const next = new Map(page.messages.filter((m) => !j.gone.has(m.id)).map((m) => [m.id, { m, rev: page.rev }]))
      for (const [id, x] of j.messages) if (x.rev > page.rev) next.set(id, x)
      j.messages = next
      j.hasOlder = page.hasMore
      const items = new Map(saved.items.filter((i) => !j.goneSaved.has(i.id)).map((item) => [item.id, { item, rev: page.rev }]))
      for (const [id, x] of j.saved) if (x.rev > page.rev) items.set(id, x)
      j.saved = items
      j.whole = Math.max(j.whole, rev)
      for (const p of j.pending.keys()) if (page.messages.some((m) => m.clientId === p)) j.pending.delete(p)
      changed()
      markRead()
    } catch (e) { if (joined === j) heed(e, j) }
  }
  function putMessage(j: Joined, m: WireMessage, rev: number) {
    if (j.gone.has(m.id) || (j.messages.get(m.id)?.rev ?? -1) > rev) return
    j.messages.set(m.id, { m, rev })
    if (m.clientId) j.pending.delete(m.clientId)
  }
  function putSaved(j: Joined, item: WireSaved, rev: number) {
    if (j.goneSaved.has(item.id) || (j.saved.get(item.id)?.item.version ?? -1) > item.version) return
    j.saved.set(item.id, { item, rev })
  }
  function markRead() {
    const j = joined, a = api
    if (!j || !a || !looking()) return
    const seq = Math.max(0, ...[...j.messages.values()].map((x) => x.m.seq))
    if (seq <= j.readSeq) return
    j.readSeq = seq
    j.unread = { count: 0, mentions: 0 }
    d.clearNotices(['mention'])
    changed()
    void a.read(j.id, seq).catch(() => undefined)
  }

  // ---------- events ----------
  function onEvent(g: number, ev: SseEvent) {
    if (!live(g)) return
    if (ev.event === 'ready') { for (const b of byes.values()) b.wake(); void sync().then(() => { if (live(g)) void look() }); return }
    let v: Record<string, unknown>
    try { v = JSON.parse(ev.data) as Record<string, unknown> } catch { return }
    if (!v || typeof v.roomId !== 'string' || typeof v.rev !== 'number') return
    const roomId = v.roomId, rev = v.rev, j = joined?.id === roomId ? joined : null
    if (syncing && ev.event.startsWith('chat.room.') || ev.event === 'chat.access.lost') syncAgain = true
    if (j) { j.rev = Math.max(j.rev, rev); if (rev === j.whole + 1) j.whole = rev }
    switch (ev.event) {
      case 'chat.room.updated': if (v.room) applyRoom(v.room as WireRoom); return
      case 'chat.room.ended': {
        rooms.delete(roomId)
        recordedHere.delete(roomId)
        savedVersion++
        if (j) { demote(j); wipe(v.reason === 'host_timeout' ? 'expired' : 'ended') } else changed()
        if (held?.roomId === roomId) settle(undefined)
        return
      }
      case 'chat.access.lost': {
        if (v.rejoin === 'code' && v.reason === 'removed') { removed(roomId); return }
        if (v.rejoin === 'code') rooms.delete(roomId)
        if (j) { demote(j); wipe(v.reason === 'left' ? 'left' : v.reason === 'org_removed' ? 'signed-out' : 'lost') }
        void sync()
        return
      }
      case 'chat.host.offered': if (j) void refresh(j); return
      case 'chat.saved.updated': case 'chat.saved.deleted': savedVersion++; break
    }
    // the host's connection was gone for over a minute: nothing is shown before it is known to be still in
    if (!j || j.wiped) { changed(); return }
    switch (ev.event) {
      case 'chat.message.created': case 'chat.message.updated': {
        const m = v.message as WireMessage | undefined
        if (!m?.id) return
        const fresh = !j.messages.has(m.id) && !j.gone.has(m.id) && m.seq > j.readSeq && m.author.userId !== me()
        putMessage(j, m, rev)
        if (ev.event === 'chat.message.created' && fresh) {
          const mention = m.mentions.includes(me())
          if (!looking()) {
            j.unread = { count: j.unread.count + 1, mentions: j.unread.mentions + (mention ? 1 : 0) }
            if (mention && clear()) d.notify('mention')
          }
        }
        break
      }
      case 'chat.message.deleted': if (typeof v.messageId === 'string') { j.gone.add(v.messageId); j.messages.delete(v.messageId) } break
      case 'chat.read': if (typeof v.lastReadSeq === 'number' && v.lastReadSeq >= j.readSeq) { j.readSeq = v.lastReadSeq; j.unread = v.unread as Joined['unread'] ?? j.unread } break
      case 'chat.saved.updated': { const item = v.item as WireSaved | undefined; if (item?.id) putSaved(j, item, rev); break }
      case 'chat.saved.deleted': if (typeof v.itemId === 'string') { j.goneSaved.add(v.itemId); j.saved.delete(v.itemId) } break
      case 'chat.host.requested': { const p = v.from as { userId?: string; name?: string } | undefined; if (j.hosting && p?.userId) j.hostRequest = { id: p.userId, name: String(p.name ?? '') }; break }
      default: return
    }
    changed()
    markRead()
  }

  // ---------- a recording here ----------
  function team(): Promise<WireMember[]> {
    if (!members || now() - members.at > MEMBERS_MS) {
      const list = api!.members()
      members = { at: now(), list }
      list.catch(() => { if (members?.list === list) members = null })
    }
    return members.list
  }
  /** team members among the guests of a recording that is shared with the team. Being invited is all this means: they are in only once they join */
  async function look() {
    const rec = d.recording(), g = gen
    if (!rec || availability !== 'ready' || accepting || held) return
    // looked at again once it is shared
    if (!rec.shared) { if (looked?.meetingId === rec.id) looked.emails = ''; return }
    if (looked?.meetingId !== rec.id) looked = { meetingId: rec.id, emails: '', ids: new Set() }
    const emails = rec.attendees.map((a) => a.email ?? '').filter(Boolean).sort().join('\n')
    if (!emails || looked.emails === emails) return
    looked.emails = emails
    const list = await team().catch(() => null)
    if (!list) { if (looked?.meetingId === rec.id) looked.emails = ''; return }
    if (live(g)) await found(rec.id, membersInvited(rec.attendees, list.map((m) => ({ id: m.userId, name: m.name, email: m.email })), me()))
  }
  /** people the call app shows on this Mac's own call (callNames) */
  async function people(meetingId: string, names: string[]) {
    const g = gen
    if (availability !== 'ready' || accepting || held || !names.length || d.recording()?.id !== meetingId || !d.recording()?.shared) return
    const list = await team().catch(() => null)
    if (list && live(g)) await found(meetingId, membersInCall(names, list.map((m) => ({ id: m.userId, name: m.name })), me()))
  }
  async function found(meetingId: string, ids: string[]) {
    if (d.recording()?.id !== meetingId || !d.recording()?.shared || looked?.meetingId !== meetingId && looked) return
    looked ??= { meetingId, emails: '', ids: new Set() }
    const fresh = ids.filter((id) => !looked!.ids.has(id))
    if (!fresh.length) return
    if (joined && joined.hosting?.meetingId !== meetingId) return
    // a colleague records this very event and has its chat, or will
    const lease = d.lease(meetingId)
    if (!joined && (d.recordedElsewhere(meetingId) || [...rooms.values()].some((r) => same(r.occurrence, lease)))) return
    for (const id of fresh) looked.ids.add(id)
    const r = await ensure(fresh, false)
    if (!r.ok && r.error === 'network' && looked?.meetingId === meetingId) { looked.emails = ''; for (const id of fresh) looked.ids.delete(id) }
  }
  /** the room of the recording here, made if there is none yet, with these people invited */
  async function ensure(invitees: string[], withCode: boolean): Promise<LiveChatResult<Joined>> {
    if (!api || availability !== 'ready') return no('not_ready')
    if (creating) await creating
    const j = joined, a = api
    if (j) {
      if (!j.hosting) return no('not_host')
      const known = new Set([...j.room.member?.participants ?? [], ...j.room.member?.invitees ?? []].map((p) => p.userId)), fresh = invitees.filter((id) => !known.has(id))
      try {
        if (fresh.length) { const r = await a.invite(j.id, key(j.hosting), fresh); if (joined === j) applyRoom(r) }
        if (withCode && !j.room.member?.code && j.hosting) { const r = await a.code(j.id, key(j.hosting)); if (joined === j) applyRoom(r) }
        return joined === j ? ok(j) : no('no_room')
      } catch (e) { heed(e, j); return no(errorOf(e)) }
    }
    if (accepting || held) return no('not_ready')
    const made = create(invitees, withCode)
    creating = made
    try { return await made } finally { if (creating === made) creating = null }
  }
  /** the note a room belongs to; '' when there is none for this person any more, null when nobody can say */
  async function noteOf(a: ChatApi, roomId: string): Promise<string | null> {
    try { const { meetingId } = await a.room(roomId); return typeof meetingId === 'string' ? meetingId : null } catch (e) { return e instanceof TeamHttpError && !lost(e) ? '' : null }
  }
  async function create(inviteeUserIds: string[], withCode: boolean): Promise<LiveChatResult<Joined>> {
    // the chat of an earlier recording of this note goes first: the server would give the same room back, with everything in it
    const ended = [...byes].find(([, b]) => b.ends !== null && b.ends === d.recording()?.id)
    if (ended) { try { await ended[1].tell() } catch (e) { if (lost(e)) return no('network') } }
    const rec = d.recording(), a = api, g = gen
    if (!rec || !a) return no('no_recording')
    const occurrence = d.lease(rec.id), title = rec.title.slice(0, limits.title)
    const body = { meetingId: rec.id, title, deviceId: d.deviceId(), inviteeUserIds, withCode }
    // asked before without an answer: the room may be as old as that
    let room: WireRoom, unsure = making.has(rec.id), sent = making.get(rec.id) ?? stamp()
    making.set(rec.id, sent)
    chase()
    try {
      try { room = await a.create(occurrence ? { ...body, occurrence } : body) } catch (e) {
        // the lease ended or never reached this server: once more without the event. The same request again otherwise (it never makes a second room)
        if (occurrence && e instanceof TeamHttpError && e.code === 'occurrence_not_shared') { if (!unsure) making.set(rec.id, sent = stamp()); room = await a.create(body) }
        else if (e instanceof TeamHttpError && e.status === 0 && live(g) && d.recording()?.id === rec.id) { if (!unsent(e)) unsure = true; room = await a.create(occurrence ? { ...body, occurrence } : body) }
        else throw e
      }
    } catch (e) {
      if (live(g)) {
        const other = e instanceof TeamHttpError && e.code === 'room_exists' && typeof e.extra.roomId === 'string' ? e.extra.roomId : null
        if (other) {
          const here = () => live(g) && d.recording()?.id === rec.id
          // it may be the one that was asked for: the microphone stops before anything else is asked
          if (unsure) hold('', rec.id)
          const whose = await noteOf(a, other)
          // another note's (this person's phone, a colleague, an earlier note of this event): the recording goes on without a chat
          if (whose === rec.id) { if (here()) lapsed(other, rec.id) } else if (whose === null) { if (here()) hold('', rec.id) } else if (!unsure && live(g)) making.delete(rec.id)
          // whatever is open still, the list settles (made)
          if (live(g)) { changed(); void sync() }
          return no('taken')
        }
        if (lost(e) && !unsent(e)) unsure = true
        if (!unsure) making.delete(rec.id)
        if (!heed(e, null) && unsure) void sync()
      }
      return no(errorOf(e))
    }
    if (live(g) && d.recording()?.id === rec.id) {
      // it may be an older request's room, whose minute runs since then: only a host's heartbeat starts it anew
      const confirmed = stamp()
      try { await a.heartbeat(room.id, { deviceId: d.deviceId(), canHost: true, hostEpoch: room.member?.hostEpoch ?? 1 }); sent = confirmed } catch (e) {
        if (live(g)) { if (e instanceof TeamHttpError && e.code === 'not_host' && d.recording()?.id === rec.id) lapsed(room.id, rec.id, room.member?.hostEpoch); if (!heed(e, null)) void sync() }
        // switched off meanwhile, or stopped: it is ended below
        if (live(g) && d.recording()?.id === rec.id) return no(errorOf(e))
      }
    }
    const h = { meetingId: rec.id, epoch: room.member?.hostEpoch ?? 1, title, paused: false }
    // it ended, or the chat was switched off, while the server answered
    if (!live(g) || d.recording()?.id !== rec.id || joined) {
      if (live(g)) making.delete(rec.id)
      farewell(room.id, () => a.stop(room.id, key(h)), { ends: rec.id })
      return no('no_recording')
    }
    return ok(open(room, sent, h))
  }

  // ---------- taking the recording over ----------
  const offerKey = (t: { roomId: string; kind: string; expiresAt: number | null }) => `${t.roomId} ${t.kind} ${t.kind === 'host_lost' || t.kind === 'transfer' ? t.expiresAt : ''}`
  /** a recording of its own runs here (one that is held for a room is that room's) */
  const recordsElse = () => { const rec = d.recording(); return !!rec && rec.id !== held?.meetingId }
  function takeover(): LiveChatTakeover | null {
    if (recordsElse() || !session) return null
    const list = joined ? [joined.room] : [...rooms.values()]
    for (const r of list) {
      if (held && r.id !== held.roomId) continue
      const h = r.member?.handover, base = { roomId: r.id, title: r.title, hostName: r.host.name }
      let t: LiveChatTakeover | null = null
      if (held && joined?.hosting) { if (!joined.reconnecting) t = { ...base, kind: 'resume', expiresAt: null } }
      else if (h?.offeredTo?.userId === me()) t = { ...base, kind: h.kind, expiresAt: local(h.offerExpiresAt) }
      else if (recoverable(r)) t = { ...base, kind: 'own', expiresAt: local(h?.deadlineAt) }
      else if (r.state === 'frozen' && r.member && h?.openToAll) t = { ...base, kind: 'open', expiresAt: local(h.deadlineAt) }
      if (t && (t.expiresAt === null || t.expiresAt > now()) && !declined.has(offerKey(t))) return t
    }
    return null
  }
  /** still the host: asked for once more, now that the person wants to go on */
  async function goOn(a: ChatApi): Promise<LiveChatResult<{ meetingId: string; gap: null }>> {
    const j = joined, h = j?.hosting, sent = stamp()
    if (!j || !h) return no('taken')
    try { await a.heartbeat(j.id, { deviceId: d.deviceId(), canHost: true, hostEpoch: h.epoch }) } catch (e) { if (joined === j && j.hosting === h) heed(e, j, true); return no(errorOf(e)) }
    if (joined !== j || j.hosting !== h || held?.meetingId !== h.meetingId) return no('taken')
    alive(j, sent)
    if (since(j.sent) >= grace) return no('network')
    held = null
    if (!d.pauseRecording(h.meetingId, false)) { d.stopRecording(h.meetingId); return no('failed') }
    changed()
    return ok({ meetingId: h.meetingId, gap: null })
  }
  /**
   * The claim's answer was lost, or belongs to an earlier press: the room says whether this Mac got the recording, and a heartbeat as
   * its host that it still has it, from which the minute counts. null: it doesn't, or nobody can say within the time of one press.
   */
  async function regain(a: ChatApi, roomId: string, g: number): Promise<{ room: WireRoom; sent: Stamp } | null> {
    const began = stamp()
    for (let i = 0; i < CLAIM_TRIES && since(began) < CLAIM_MS; i++) {
      if (i) await new Promise<void>((r) => { setTimeout(r, CLAIM_WAIT_MS).unref?.() })
      if (!live(g)) return null
      try {
        const room = await a.room(roomId)
        if (!live(g)) return null
        applyRoom(room)
        if (!stranded(room)) return null
        const sent = stamp()
        await a.heartbeat(roomId, { deviceId: d.deviceId(), canHost: true, hostEpoch: room.member!.hostEpoch })
        return live(g) ? { room, sent } : null
      } catch (e) { if (!lost(e)) { if (live(g) && !heed(e, null)) void sync(); return null } }
    }
    return null
  }
  /** the only way this Mac's microphone starts for a chat: the button, then the permission, then the server's yes */
  async function acceptTakeover(): Promise<LiveChatResult<{ meetingId: string; gap: { from: number; to: number } | null }>> {
    const t = takeover(), a = api, g = gen
    if (recordsElse()) return no('recording_here')
    if (!t || !a) return no('not_found')
    if (accepting) return no('not_ready')
    accepting = true
    try {
      if (!await d.microphone()) {
        if (t.kind === 'host_lost' || t.kind === 'transfer') void a.decline(t.roomId, d.deviceId()).catch(() => undefined)
        return no('microphone')
      }
      const still = takeover()
      if (!live(g) || !still || offerKey(still) !== offerKey(t)) return no(recordsElse() ? 'recording_here' : 'taken')
      if (t.kind === 'resume') return await goOn(a)
      const before = rooms.get(t.roomId), sent = stamp(), waiting = held
      let got: { room: WireRoom; sent: Stamp } | null = null, gap: { from: number; to: number } | null = null, error: unknown = null
      // the server gave it to this Mac already? It wouldn't a second time
      if (!before || !stranded(before)) try {
        const r = await a.claim(t.roomId, d.deviceId())
        got = { room: r.room, sent }
        if (r.recordingGap) gap = { from: ms(r.recordingGap.fromAt)!, to: ms(r.recordingGap.toAt)! }
      } catch (e) {
        error = e
        if (live(g) && lost(e)) {
          const c = claimed.get(t.roomId), last = before?.member?.hostEpoch ?? d.hostedHere(t.roomId)
          claimed.set(t.roomId, { since: c ? c.since : t.kind === 'transfer' ? null : ms(before?.member?.handover?.hostLostAt), epoch: last === null ? null : last + 1 })
        }
      }
      if (!got && live(g) && claimed.has(t.roomId)) {
        got = await regain(a, t.roomId, g)
        const from = claimed.get(t.roomId)?.since
        if (got && from != null) gap = { from, to: now() + skew }
      }
      if (!got) {
        if (live(g) && error && !heed(error, joined?.id === t.roomId ? joined : null)) {
          if (error instanceof TeamHttpError && error.code === 'code_required') removed(t.roomId)
          else void sync()
        }
        return no(error ? errorOf(error) : 'network')
      }
      const { room } = got, resume = recordedHere.get(room.id) ?? null
      // stopped meanwhile: what the server just gave back is over
      if (live(g) && waiting && held !== waiting) { stopLost(a, room.id, waiting.meetingId, room.member!.hostEpoch); return no('no_recording') }
      let meetingId: string | null = null
      if (live(g) && held?.roomId === room.id && d.recording()?.id === held.meetingId) {
        // the same recording goes on, now that the server gave it back
        const h = held
        held = null
        if (d.pauseRecording(h.meetingId, false)) meetingId = h.meetingId; else d.stopRecording(h.meetingId)
      } else if (live(g) && !d.recording()) meetingId = await d.startRecording({ title: room.title, resume }).catch(() => null)
      if (!meetingId || !live(g)) {
        if (meetingId) d.stopRecording(meetingId)
        if (live(g)) {
          // host without a recording (hush): the others see that nothing is recorded, and this person may try once more
          claimed.set(room.id, { since: gap?.from ?? null, epoch: room.member?.hostEpoch ?? null })
          applyRoom(room)
          void a.recording(room.id, { deviceId: d.deviceId(), hostEpoch: room.member?.hostEpoch ?? 1 }, 'paused').catch(() => undefined)
        }
        return no('failed')
      }
      const title = d.recording()?.title.slice(0, limits.title) ?? room.title
      open(room, got.sent, { meetingId, epoch: room.member?.hostEpoch ?? 1, title, paused: room.recording === 'paused' })
      reconcile(joined!)
      if (meetingId !== room.meetingId) d.keepRoom(meetingId, room.id)
      if (room.occurrence) d.adoptLease(meetingId, room.occurrence)
      return ok({ meetingId, gap })
    } finally { accepting = false; hush(); if (held) settle(joined?.id === held.roomId ? joined.room : rooms.get(held.roomId)); changed() }
  }

  // ---------- requests from a page ----------
  /** in a room, still allowed to write, and nobody watching the screen */
  function writing(): { j: Joined; a: ChatApi } | LiveChatError {
    if (!d.enabled()) return 'disabled'
    if (!joined || !api) return 'no_room'
    if (!clear()) return 'shielded'
    if (joined.wiped) return 'network'
    return joined.room.state === 'frozen' ? 'frozen' : { j: joined, a: api }
  }
  async function act<T>(fn: (j: Joined, a: ChatApi) => Promise<T>, apply?: (v: T, j: Joined) => void): Promise<LiveChatResult> {
    const w = writing()
    if (typeof w === 'string') return no(w)
    try {
      const v = await fn(w.j, w.a)
      if (joined !== w.j) return no('no_room')
      apply?.(v, w.j)
      changed()
      return ok(true)
    } catch (e) {
      // gone or not found: the heartbeat finds out which
      if (joined === w.j && !heed(e, w.j) && e instanceof TeamHttpError && e.status === 404) nextBeat(w.j, 0)
      return no(errorOf(e))
    }
  }
  async function hostAct(fn: (a: ChatApi, j: Joined, k: HostKey) => Promise<WireRoom>): Promise<LiveChatResult> {
    const j = joined, a = api
    if (!d.enabled()) return no('disabled')
    if (!j || !a) return no('no_room')
    if (!j.hosting) return no('not_host')
    try { const r = await fn(a, j, key(j.hosting)); if (joined === j) applyRoom(r); return ok(true) } catch (e) { if (joined === j) heed(e, j); return no(errorOf(e)) }
  }
  async function deliver(j: Joined, p: Pending) {
    const a = api
    if (!a) return
    try {
      for (const f of p.files) {
        if (f.uploaded && now() - f.uploaded.at < UPLOAD_KEPT_MS) continue
        const bytes = f.bytes ?? await d.readFile(f.path!).catch(() => null)
        if (joined !== j) return
        if (!bytes) throw new TeamHttpError(404, 'file_gone')
        if (bytes.length > limits.file) throw new TeamHttpError(413, 'file_too_large')
        const up = await a.upload(j.id, { name: f.name, mime: f.mime, bytes })
        if (joined !== j) return
        f.uploaded = { id: up.id, at: now() }
      }
      if (joined !== j || !j.pending.has(p.clientId)) return
      const m = await a.send(j.id, { clientId: p.clientId, text: p.text, replyToId: p.replyTo, mentions: p.mentions, attachmentIds: p.files.map((f) => f.uploaded!.id) })
      if (joined !== j) return
      j.pending.delete(p.clientId)
      putMessage(j, m, j.rev)
      markRead()
    } catch (e) {
      if (joined !== j || heed(e, j) && joined !== j) return
      // a refused upload may just be cut off: the room says why
      if (p.files.length && e instanceof TeamHttpError && e.status === 0) void refresh(j)
      p.state = 'failed'
      p.error = errorOf(e)
    }
    changed()
  }
  function addDraft(f: { name: string; mime: string; size: number; path?: string; bytes?: Uint8Array }): LiveChatResult<LiveChatDraftFile> {
    const w = writing()
    if (typeof w === 'string') return no(w)
    if (f.size > limits.file) return no('file_too_large')
    if (!f.size) return no('failed')
    if (drafts.size >= DRAFTS_MAX) return no('too_many_files')
    const token = randomUUID()
    drafts.set(token, { token, ...f })
    return ok({ token, name: f.name, size: f.size, mime: f.mime })
  }
  const fileOf = (id: string): WireFile | undefined => [...joined ? [...joined.messages.values()].flatMap((x) => x.m.attachments) : [], ...joined ? [...joined.saved.values()].flatMap((x) => x.item.attachments) : [],
    ...[...areas.values()].flatMap((i) => i.attachments)].find((f) => f.id === id)
  async function download(id: string): Promise<LiveChatResult<{ file: WireFile; bytes: Uint8Array }>> {
    const a = api, g = gen, file = fileOf(id)
    if (!d.enabled()) return no('disabled')
    if (!clear()) return no('shielded')
    if (!a || !file) return no('not_found')
    try {
      const bytes = await a.download(id, limits.file)
      if (!live(g) || !fileOf(id)) return no('not_found')
      return clear() ? ok({ file, bytes }) : no('shielded')
    } catch (e) { if (live(g)) heed(e, null); return no(errorOf(e)) }
  }
  const savedItem = (id: string) => joined?.saved.get(id)?.item ?? areas.get(id)
  async function readAreas(filter: { meetingId?: string; roomId?: string }) {
    const a = api, g = gen
    if (!d.enabled()) return no('disabled')
    if (!a || availability !== 'ready') return no('not_connected')
    const seen = () => savedOpen && shieldOf('main').shield === 'clear'
    if (!seen()) return no('shielded')
    try {
      const r = await a.saved(filter)
      if (!live(g)) return no('not_connected')
      if (!seen()) return no('shielded')
      for (const i of r.items) areas.set(i.id, i)
      return ok(r)
    } catch (e) { if (live(g)) heed(e, null); return no(errorOf(e)) }
  }
  async function changeSaved(id: string, fn: (a: ChatApi, item: WireSaved) => Promise<WireSaved | null>): Promise<LiveChatResult> {
    const a = api, g = gen, item = savedItem(id)
    if (!d.enabled()) return no('disabled')
    if (!clear()) return no('shielded')
    if (!a || !item) return no('not_found')
    const put = (next: WireSaved | null) => {
      const j = joined?.id === item.roomId ? joined : null
      if (next) { if (areas.has(id)) areas.set(id, next); if (j) putSaved(j, next, j.rev) } else { areas.delete(id); if (j) { j.goneSaved.add(id); j.saved.delete(id) } }
      savedVersion++
      changed()
    }
    try { const next = await fn(a, item); if (live(g)) put(next); return ok(true) } catch (e) {
      if (live(g) && !heed(e, null) && e instanceof TeamHttpError && e.code === 'version_conflict' && e.extra.item) put(e.extra.item as WireSaved)
      return no(errorOf(e))
    }
  }

  // ---------- what a page sees ----------
  const person = (p: { userId: string; name: string }) => ({ id: p.userId, name: p.name })
  const file = (f: WireFile): LiveChatFile => ({ id: f.id, name: f.name, mime: f.mimeType, size: f.sizeBytes, image: f.kind === 'image' })
  const savedView = (i: WireSaved): LiveChatSaved => ({ id: i.id, version: i.version, kind: i.kind, text: i.text, done: !!i.task?.done, authorName: (i.kind === 'pin' ? i.source?.author.name : undefined) ?? i.createdBy.name,
    createdAt: local(i.createdAt) ?? 0, mine: i.createdBy.userId === me(), assignee: i.task?.assignee ? person(i.task.assignee) : null, dueAt: ms(i.task?.dueAt), files: i.attachments.map(file), messageId: i.source?.messageId ?? null })
  const phase = (r: WireRoom): LiveChatPhase => (r.state === 'active' ? r.recording : r.state)
  function messagesView(j: Joined): LiveChatMessage[] {
    const names = new Map([...j.room.member?.participants ?? [], ...[...j.messages.values()].map((x) => x.m.author)].map((p) => [p.userId, p.name]))
    const sent = [...j.messages.values()].map((x) => x.m).sort((a, b) => a.seq - b.seq).map((m): LiveChatMessage => ({
      id: m.id, author: person(m.author), mine: m.author.userId === me(), sentAt: local(m.sentAt) ?? 0, text: m.text,
      replyTo: !m.replyTo ? null : m.replyTo.available ? { id: m.replyTo.messageId, authorName: m.replyTo.author.name, excerpt: m.replyTo.excerpt } : 'hidden',
      files: m.attachments.map(file), reactions: m.reactions.map((r) => ({ emoji: r.emoji, count: r.userIds.length, mine: r.userIds.includes(me()), names: r.userIds.flatMap((u) => names.get(u) ?? []) })),
      mentions: m.mentions, mentionsMe: m.mentions.includes(me()), pinned: !!m.pinnedItemId, state: 'sent' }))
    return [...sent, ...[...j.pending.values()].map((p): LiveChatMessage => {
      const to = p.replyTo ? j.messages.get(p.replyTo)?.m : undefined
      return { id: p.clientId, author: { id: me(), name: names.get(me()) ?? '' }, mine: true, sentAt: p.at, text: p.text, replyTo: to ? { id: to.id, authorName: to.author.name, excerpt: to.text.slice(0, 140) } : null,
        files: p.files.map((f) => ({ id: f.token, name: f.name, mime: f.mime, size: f.size, image: f.mime.startsWith('image/') })), reactions: [], mentions: p.mentions, mentionsMe: false, pinned: false, state: p.state, ...(p.error ? { error: p.error } : {}) }
    })]
  }
  const liveMeeting = (r: WireRoom): LiveChatMeeting => ({ roomId: r.id, title: r.title, hostName: r.host.name, participants: r.participantCount, startedAt: local(r.startedAt) ?? 0, phase: phase(r),
    eventId: r.occurrence ? d.eventId(r.occurrence) : null })
  /** content only for the surface that is on screen, and only while nothing captures it */
  function state(surface: LiveChatSurface = 'main'): LiveChatState {
    const on = d.enabled(), s = on ? shieldOf(surface) : { shield: 'uncertain' as const, reason: 'checking' as const }
    const j = joined, asked = takeover(), offer = asked && s.shield !== 'clear' ? { ...asked, title: '', hostName: '' } : asked, show = s.shield === 'clear' && (surface === 'window' || sidebarOpen), m = j?.room.member
    if (expiryTimer) { clearTimeout(expiryTimer); expiryTimer = null }
    if (offer?.expiresAt) { expiryTimer = setTimeout(() => changed(), Math.min(offer.expiresAt - now() + 50, 2 ** 31 - 1)); expiryTimer.unref?.() }
    return {
      enabled: on, availability: on ? availability : 'off', shield: s.shield, shieldReason: s.reason,
      connection: !j ? 'idle' : j.reconnecting ? 'reconnecting' : 'online', reconnectUntil: j?.reconnecting && !j.wiped ? j.sent.wall + grace : null,
      liveMeetings: [...rooms.values()].filter((r) => r.id !== j?.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).map(liveMeeting),
      heldRecording: held && { meetingId: held.meetingId, reason: heldReason() },
      canHost: on && availability === 'ready' && !j && !held && !!d.recording(),
      room: j && m ? {
        roomId: j.id, title: j.room.title, hostName: j.room.host.name, phase: phase(j.room), host: !!j.hosting, hostElsewhere: !j.hosting && m.isHost && m.hostDeviceId !== d.deviceId() && j.room.state === 'active', hostRequest: j.hosting ? j.hostRequest : null,
        offeredTo: m.handover?.offeredTo ? person(m.handover.offeredTo) : null, frozenUntil: j.room.state === 'frozen' ? local(m.handover?.deadlineAt) : null, meetingId: j.hosting?.meetingId ?? null,
        participants: m.participants.map((p) => ({ ...person(p), host: p.isHost, me: p.userId === me(), online: p.connection === 'online' })),
        invited: (m.invitees ?? []).filter((p) => !p.joined).map(person), invite: show && j.hosting && m.code ? { code: m.code.code, qr: d.qr(m.code.qrPayload) } : null,
        messages: show ? messagesView(j) : [], saved: show ? [...j.saved.values()].map((x) => savedView(x.item)).sort((a, b) => a.createdAt - b.createdAt) : [],
        hasOlder: show && j.hasOlder, unread: j.unread.count, mentions: j.unread.mentions,
      } : null,
      takeover: offer, closed, savedVersion, detached: wantWindow, inMain: sidebarOpen, mainProtected: on && d.mainProtected(),
    }
  }

  /** what still has to be said to the server, for a second and a half at most; after that not a byte more */
  async function lastWords(asking: Promise<unknown> | null) {
    const said = async () => { await asking; while (farewells.size) await Promise.allSettled([...farewells]) }
    await Promise.race([said(), new Promise((r) => { setTimeout(r, LAST_WORDS_MS).unref?.() })])
    for (const b of byes.values()) { b.dropped = true; b.wake() }
    line.abort()
  }
  async function turn(on: boolean) {
    if (on === d.enabled()) return
    if (on) { hurry = false; line = new AbortController(); d.setEnabled(true); watchScreen(); await connect(); changed(); return }
    const asking = creating
    hurry = true; goodbye(null); reset(null); closed = null; refused = null; availability = 'off'; sidebarOpen = savedOpen = false
    d.setEnabled(false)
    watchScreen()
    changed()
    await lastWords(asking)
  }

  return {
    state,
    /** this page may be given content now: it shows the chat or an internal area, protected, and nothing captures the screen */
    shown: (surface: LiveChatSurface) => d.enabled() && shieldOf(surface).shield === 'clear' && (surface === 'window' ? d.window.isOpen() : sidebarOpen || savedOpen),
    start: () => { availability = d.enabled() ? 'signed-out' : 'off'; void connect() },
    /** the team connection changed: signed in or out, another team */
    sessionChanged: () => { if (d.enabled()) void connect() },
    shieldChanged,
    /** the main or the chat window came to the front */
    looked: () => { if (d.enabled()) markRead() },
    /** the chat window was closed by hand: the chat is back in the sidebar */
    windowClosed() { if (closingWindow) return; wantWindow = false; changed() },
    people: (meetingId: string, names: string[]) => { if (d.enabled()) void people(meetingId, names) },
    /** the Mac woke up: how long it slept counts */
    woke: () => { const j = joined; if (!j) return; if (since(j.sent) >= grace) expire(j); if (joined === j) nextBeat(j, 0) },
    /** a paused recording that may only go on through acceptTakeover */
    holds: (meetingId: string) => held?.meetingId === meetingId,
    /** this Mac left the host's call */
    leftCall: () => { if (joined && !joined.hosting) goodbye('left') },
    recordingStarted: () => { if (d.enabled()) { endOrphans(); changed(); void look() } },
    /** its title, guests or pause changed */
    recordingChanged: () => { if (!d.enabled() || !d.recording()) return; if (joined) reconcile(joined); endOrphans(); void look() },
    recordingStopped(meetingId: string) {
      if (looked?.meetingId === meetingId) looked = null
      // only the person's own Stop: whatever saves a held recording by itself has let go of it before
      const h = held?.meetingId === meetingId ? held : null
      if (h) held = null
      if (joined?.hosting?.meetingId === meetingId) goodbye('ended')
      else if (h?.epoch && api) stopLost(api, h.roomId, meetingId, h.epoch)
      if (d.enabled()) changed()
    },
    /** the app quits: whoever hosts has stopped by now; a participant leaves. At most a second and a half */
    async quit() {
      const asking = creating
      hurry = true
      goodbye(null)
      reset(null)
      await lastWords(asking)
      d.shield.stop()
    },

    /** off: everything here is gone at once, and once this answers nothing more goes to the server */
    async setEnabled(on: boolean) {
      const run = switching.then(() => turn(on))
      switching = run.catch(() => undefined)
      await run
      return state()
    },
    async join(o: { roomId: string } | { code: string }): Promise<LiveChatResult> {
      const a = api, g = gen, s = session
      if (!d.enabled()) return no('disabled')
      if (!a || !s || availability !== 'ready') return no('not_connected')
      if (joined?.hosting || creating || accepting) return no('recording_here')
      if ('roomId' in o && joined?.id === o.roomId) return ok(true)
      const code = 'code' in o ? joinCode(o.code, { serverUrl: s.client.serverUrl, orgId: s.orgId }) : null
      if (code && 'error' in code) return no(code.error)
      const as = { deviceId: d.deviceId(), canHost: d.canRecord() }, sent = stamp()
      if ('roomId' in o) { const bye = byes.get(o.roomId); if (bye) bye.dropped = true }
      try {
        const room = code ? await a.joinByCode({ code: code.code, ...as }) : await a.join((o as { roomId: string }).roomId, as)
        if (!live(g) || joined?.hosting || creating) { farewell(room.id, () => a.leave(room.id, as.deviceId)); return no('not_connected') }
        // the meeting this Mac just ended: the server hears of it in a moment
        if (over(room.id)) return no('not_found')
        if (joined && joined.id !== room.id) goodbye(null)
        open(room, sent, null)
        return ok(true)
      } catch (e) {
        if (live(g) && !heed(e, null)) {
          if (e instanceof TeamHttpError && e.code === 'code_required') removed((o as { roomId: string }).roomId)
          else if (e instanceof TeamHttpError && e.status === 404) void sync()
        }
        return no(errorOf(e))
      }
    },
    async leave(): Promise<LiveChatResult> {
      if (!joined) return no('no_room')
      if (joined.hosting) return no('recording_here')
      goodbye('left')
      void sync()
      return ok(true)
    },
    async dismissClosed() { closed = null; changed() },

    async teamMembers() {
      if (!d.enabled()) return no('disabled')
      if (!api || availability !== 'ready') return no('not_connected')
      try { return ok((await team()).filter((m) => m.userId !== me()).map((m) => ({ id: m.userId, name: m.name || m.email || '' }))) } catch (e) { return no(errorOf(e)) }
    },
    async invite(ids: string[]): Promise<LiveChatResult> {
      if (!d.enabled()) return no('disabled')
      if (!joined && !d.recording()) return no('no_recording')
      const r = await ensure(ids.filter((id) => id !== me()), false)
      return r.ok ? ok(true) : r
    },
    async showCode(): Promise<LiveChatResult<{ code: string; qr: string }>> {
      if (!d.enabled()) return no('disabled')
      if (!clear() && joined) return no('shielded')
      if (!joined && !d.recording()) return no('no_recording')
      const r = await ensure([], true)
      if (!r.ok) return r
      const c = r.value.room.member?.code
      return !c ? no('failed') : clear() ? ok({ code: c.code, qr: d.qr(c.qrPayload) }) : no('shielded')
    },
    removeParticipant: (userId: string) => hostAct((a, j, k) => { looked?.ids.add(userId); return a.remove(j.id, k, userId) }),
    rename: async (title: string): Promise<LiveChatResult> => {
      const h = joined?.hosting
      if (!d.enabled()) return no('disabled')
      if (!joined) return no('no_room')
      if (!h) return no('not_host')
      // the note's own rename comes back through recordingChanged and goes to the server from there
      d.renameMeeting(h.meetingId, title.slice(0, limits.title))
      if (joined) reconcile(joined)
      return ok(true)
    },
    acceptTakeover,
    async declineTakeover(): Promise<LiveChatResult> {
      const t = takeover()
      if (!t || !api) return no('not_found')
      // the paused recording would be left without a button: it can be stopped instead
      if (held && (t.kind === 'own' || t.kind === 'resume')) return no('not_ready')
      declined.add(offerKey(t))
      changed()
      if (t.kind === 'open' || t.kind === 'own') return ok(true)
      try { await api.decline(t.roomId, d.deviceId()); return ok(true) } catch (e) { return no(errorOf(e)) }
    },
    async requestHost(): Promise<LiveChatResult> {
      const j = joined
      if (!j || !api) return no('no_room')
      if (j.hosting || j.room.state !== 'active') return no('not_ready')
      try { await api.requestHost(j.id); return ok(true) } catch (e) { heed(e, j); return no(errorOf(e)) }
    },
    async transferHost(userId: string): Promise<LiveChatResult> {
      const r = await hostAct((a, j, k) => a.transfer(j.id, k, userId))
      if (r.ok && joined?.hostRequest?.id === userId) { joined.hostRequest = null; changed() }
      return r
    },
    async dismissHostRequest() { if (joined) { joined.hostRequest = null; changed() } },

    async send(o: { text: string; replyTo?: string; mentions?: string[]; files?: string[] }): Promise<LiveChatResult> {
      const w = writing()
      if (typeof w === 'string') return no(w)
      const text = o.text.trim(), tokens = [...new Set(o.files ?? [])], files = tokens.flatMap((t) => drafts.get(t) ?? [])
      if (text.length > limits.text || files.length !== tokens.length || (!text && !files.length)) return no('invalid_arguments')
      if (files.length > limits.files) return no('too_many_files')
      const present = new Set(w.j.room.member?.participants.map((p) => p.userId))
      const p: Pending = { clientId: randomUUID(), text, replyTo: o.replyTo && w.j.messages.has(o.replyTo) ? o.replyTo : null, mentions: [...new Set(o.mentions ?? [])].filter((m) => present.has(m)), files, at: now(), state: 'sending' }
      for (const t of tokens) drafts.delete(t)
      w.j.pending.set(p.clientId, p)
      changed()
      void deliver(w.j, p)
      return ok(true)
    },
    async retry(id: string): Promise<LiveChatResult> {
      const w = writing(), p = joined?.pending.get(id)
      if (typeof w === 'string') return no(w)
      if (p?.state !== 'failed') return no('not_found')
      p.state = 'sending'; delete p.error
      changed()
      void deliver(w.j, p)
      return ok(true)
    },
    async discard(id: string): Promise<LiveChatResult> {
      if (joined?.pending.get(id)?.state !== 'failed') return no('not_found')
      joined.pending.delete(id); changed()
      return ok(true)
    },
    deleteMessage: (id: string) => act((j, a) => a.deleteMessage(j.id, id), (_v, j) => { j.gone.add(id); j.messages.delete(id) }),
    loadOlder: () => {
      const oldest = joined && Math.min(...[...joined.messages.values()].map((x) => x.m.seq))
      return act((j, a) => a.messages(j.id, Number.isFinite(oldest) ? oldest! : undefined), (page, j) => {
        for (const m of page.messages) if (!j.messages.has(m.id)) putMessage(j, m, page.rev)
        j.hasOlder = page.hasMore
      })
    },
    react: (id: string, emoji: string) => act((j, a) => a.react(j.id, id, emoji, !j.messages.get(id)?.m.reactions.some((r) => r.emoji === emoji && r.userIds.includes(me()))), (m, j) => putMessage(j, m, j.rev)),
    /** the open dialog may be asked for */
    canAddFiles: (): LiveChatResult => { const w = writing(); return typeof w === 'string' ? no(w) : ok(true) },
    addDraft,
    async dropFile(token: string) { drafts.delete(token) },
    async image(id: string): Promise<LiveChatResult<string>> {
      if (fileOf(id)?.kind !== 'image') return no('not_found')
      const r = await download(id)
      return r.ok ? ok(`data:${/^image\/[\w.+-]+$/.test(r.value.file.mimeType) ? r.value.file.mimeType : 'image/png'};base64,${Buffer.from(r.value.bytes).toString('base64')}`) : r
    },
    download,
    fileName: (id: string) => fileOf(id)?.name,

    pin: (id: string, on: boolean) => {
      const item = joined?.messages.get(id)?.m.pinnedItemId
      if (!on && item && !savedItem(item)) return act((_j, a) => a.removeSaved(item))
      if (!on) return item ? changeSaved(item, async (a) => { await a.removeSaved(item); return null }) : Promise.resolve(no('not_found'))
      return act((j, a) => a.pin(j.id, id), (i, j) => putSaved(j, i, j.rev))
    },
    addNote: (o: { text: string; messageId?: string }) => act((j, a) => a.note(j.id, { text: o.text, messageId: o.messageId ?? null }), (i, j) => putSaved(j, i, j.rev)),
    addTask: (o: { text: string; messageId?: string; assigneeId?: string; dueAt?: number }) => act((j, a) => a.task(j.id, { text: o.text, messageId: o.messageId ?? null, assigneeUserId: o.assigneeId ?? null,
      dueAt: o.dueAt === undefined ? null : new Date(o.dueAt).toISOString() }), (i, j) => putSaved(j, i, j.rev)),
    updateSaved: (id: string, o: { baseVersion?: number; text?: string; done?: boolean; assigneeId?: string | null; dueAt?: number | null }) => changeSaved(id, (a, item) => a.updateSaved(id, { baseVersion: o.baseVersion ?? item.version,
      ...(o.text !== undefined ? { text: o.text } : {}), ...(o.done !== undefined ? { done: o.done } : {}), ...(o.assigneeId !== undefined ? { assigneeUserId: o.assigneeId } : {}),
      ...(o.dueAt !== undefined ? { dueAt: o.dueAt === null ? null : new Date(o.dueAt).toISOString() } : {}) })),
    removeSaved: (id: string) => changeSaved(id, async (a) => { await a.removeSaved(id); return null }),
    async savedFor(meetingId: string): Promise<LiveChatResult<LiveChatSaved[]>> {
      const roomId = d.enabled() ? d.keptRoom(meetingId) : null
      const [own, taken] = await Promise.all([readAreas({ meetingId }), roomId ? readAreas({ roomId }) : null])
      if (!own.ok) return own
      if (taken && !taken.ok) return taken
      return ok([...own.value.items, ...taken?.value.items ?? []].map(savedView))
    },
    async savedMeetings(): Promise<LiveChatResult<LiveChatSavedMeeting[]>> {
      const r = await readAreas({})
      return r.ok ? ok(r.value.rooms.map((x) => ({ roomId: x.id, title: x.title, startedAt: ms(x.startedAt) ?? 0, endedAt: ms(x.endedAt), eventId: x.occurrence ? d.eventId(x.occurrence) : null,
        items: r.value.items.filter((i) => i.roomId === x.id).map(savedView) }))) : r
    },

    /** byPerson: they opened it here themselves. Protecting the window can't be undone, so a panel that opened by itself gets no content */
    async setSidebarOpen(open: boolean, byPerson = false) { if (!d.enabled() || (open && !byPerson)) return; sidebarOpen = open; watchScreen(); changed(); markRead() },
    async setSavedOpen(open: boolean) { if (!d.enabled()) return; savedOpen = open; if (!open) areas = new Map(); watchScreen(); changed() },
    async detach(): Promise<LiveChatResult> {
      if (!d.enabled()) return no('disabled')
      if (!joined) return no('no_room')
      if (!clear()) return no('shielded')
      wantWindow = true
      d.window.open()
      changed(); markRead()
      return ok(true)
    },
    async attach(): Promise<LiveChatResult> { wantWindow = false; if (d.window.isOpen()) closeWindow(); changed(); return ok(true) },
  }
}
export type LiveChat = ReturnType<typeof createLiveChat>
