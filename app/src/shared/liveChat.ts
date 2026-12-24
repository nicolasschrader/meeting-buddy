import { msg } from './i18n'

/**
 * Live team chat while a meeting is recorded (main/liveChat): what the window sees. Beta, off unless turned on.
 *
 * Nothing here is ever a meeting's content: chat, pins, internal notes and tasks stay out of the database, search, Ask,
 * AI, exports, backups and shares. Main keeps them in memory only and hands them to the main window and the chat window.
 */
/** off: the beta switch; signed-out: no team server, or no team picked; connecting: asking the server; unsupported: it has no live chat, or this system
 * can't tell whether its screen is captured (Windows, Linux: shieldReason 'unsupported'), and then nothing is asked or made */
export type LiveChatAvailability = 'off' | 'signed-out' | 'connecting' | 'unsupported' | 'ready'
/** clear: nothing captures the screen; presenting: something does; uncertain: this computer can't say. Only clear shows any content */
export type LiveChatShield = 'clear' | 'presenting' | 'uncertain'
/** why it isn't clear. accessibility: the permission is missing, which Settings can fix; unsupported: this system can't tell (Windows, Linux);
 * unprotected: the window couldn't be kept out of captures; checking: no fresh answer from the Mac helper (it just started, or failed) */
export type LiveChatShieldReason = 'capture' | 'mirrored' | 'accessibility' | 'unsupported' | 'unprotected' | 'checking'
/** handover: the recording's computer is gone and others are asked to go on; frozen: nobody did, read only until someone records again or the time is up */
export type LiveChatPhase = 'recording' | 'paused' | 'handover' | 'frozen'
export type LiveChatConnection = 'idle' | 'connecting' | 'online' | 'reconnecting'
export type LiveChatPerson = { id: string; name: string }
export type LiveChatParticipant = LiveChatPerson & { host: boolean; me: boolean; online: boolean }

/** a teammate's meeting being recorded now, which this person is invited to */
export type LiveChatMeeting = { roomId: string; title: string; hostName: string; participants: number; startedAt: number; phase: LiveChatPhase
  /** this person's own calendar event of it, when one matches: the live dot in Today and Upcoming */
  eventId: string | null }

export type LiveChatFile = { id: string; name: string; mime: string; size: number; image: boolean }
export type LiveChatReaction = { emoji: string; count: number; mine: boolean; names: string[] }
export type LiveChatMessage = { id: string; author: LiveChatPerson; mine: boolean; sentAt: number; text: string
  /** hidden: a reply to something said before this person joined */
  replyTo: { id: string; authorName: string; excerpt: string } | 'hidden' | null
  files: LiveChatFile[]; reactions: LiveChatReaction[]; mentions: string[]; mentionsMe: boolean; pinned: boolean
  /** sending and failed are this Mac's own, not on the server */
  state: 'sent' | 'sending' | 'failed'
  /** failed: why */
  error?: LiveChatError }
/** kept after the meeting for the chat's own participants, and only there */
export type LiveChatSaved = { id: string
  /** rises with every change; an edit hands back the one it began on (updateSaved) */
  version: number; kind: 'pin' | 'note' | 'task'; text: string; done: boolean; authorName: string; createdAt: number; mine: boolean
  assignee: LiveChatPerson | null; dueAt: number | null; files: LiveChatFile[]; messageId: string | null }
/** a finished meeting's internal area: what its chat's participants kept */
export type LiveChatSavedMeeting = { roomId: string; title: string; startedAt: number; endedAt: number | null; eventId: string | null; items: LiveChatSaved[] }
/** a file chosen for the next message; main keeps the path and the page only this */
export type LiveChatDraftFile = { token: string; name: string; size: number; mime: string }

export type LiveChatRoom = { roomId: string; title: string; hostName: string; phase: LiveChatPhase
  /** this Mac records and decides. It turning false while the meeting goes on means someone else records now, and the recording here has stopped */
  host: boolean
  /** this person is the host, on another device: host controls are there, not here */
  hostElsewhere: boolean
  /** host: a participant asks to take the recording over; answer with transferHost or dismissHostRequest */
  hostRequest: LiveChatPerson | null
  /** who is being asked to go on recording, this person included */
  offeredTo: LiveChatPerson | null
  /** frozen: when the chat closes unless someone records again */
  frozenUntil: number | null
  /** the note being recorded here, when this Mac is the host */
  meetingId: string | null
  participants: LiveChatParticipant[]
  /** host: invited, not joined yet */
  invited: LiveChatPerson[]
  /** only for the host, and only once it was asked for; null while shielded. qr is an SVG as a data: URL */
  invite: { code: string; qr: string } | null
  /** empty while shield is not 'clear'; unread and mentions still count */
  messages: LiveChatMessage[]; saved: LiveChatSaved[]
  /** older messages are on the server (loadOlder) */
  hasOlder: boolean
  unread: number; mentions: number }

/** left: here or on another device; removed: by the host; ended: the recording ended; expired: nobody took over; lost: no connection for a minute */
export type LiveChatClosed = 'left' | 'removed' | 'ended' | 'expired' | 'lost' | 'signed-out'
/**
 * This person may go on recording; nothing records until they press the button (acceptTakeover). host_lost: the server asks
 * them; transfer: the host does; open: frozen, whoever is first; own: this person was the host and nobody has taken over yet, or this Mac
 * got the recording and it didn't start (expiresAt may be null);
 * resume: this Mac still is the host, and its recording was paused while the server couldn't be reached.
 * It is there, and works, whatever the shield says; title and hostName are '' then.
 * Once someone has, there is no "own" any more: only requestHost, and the new host decides.
 */
export type LiveChatTakeover = { roomId: string; title: string; hostName: string; kind: 'host_lost' | 'transfer' | 'open' | 'own' | 'resume'; expiresAt: number | null }

export type LiveChatState = {
  enabled: boolean; availability: LiveChatAvailability; shield: LiveChatShield; shieldReason: LiveChatShieldReason | null; connection: LiveChatConnection
  /** reconnecting: when this Mac gives up and wipes the chat */
  reconnectUntil: number | null
  liveMeetings: LiveChatMeeting[]
  /** a recording runs here and has no room yet: Invite and Show code are possible. Nothing about it is on the server, and only for a
   * meeting shared with the team does a room ever come about by itself (a teammate among its guests or in the call) */
  canHost: boolean
  /**
   * This Mac's recording of a chat's meeting, paused by the chat because someone else may be recording it by now; all of it so far
   * is kept. offline: no answer from the server for a minute; still_host: it answers again and this Mac is still the host;
   * lost_host: it is not, and nobody else is yet. It never goes on by itself: only through acceptTakeover, so while takeover is
   * null there is nothing to press but Stop. Saved by itself once someone else records or the room is gone.
   */
  heldRecording: { meetingId: string; reason: 'offline' | 'still_host' | 'lost_host' } | null
  room: LiveChatRoom | null
  takeover: LiveChatTakeover | null
  closed: { reason: LiveChatClosed; title: string } | null
  /** rises when anything kept may have changed, or may no longer be seen: drop what savedFor and savedMeetings gave, and ask again */
  savedVersion: number
  /** the chat is in its own floating window */
  detached: boolean
  /** the person opened the chat in the main window (setSidebarOpen); content is only there while it is */
  inMain: boolean
  /** the main window is left out of captures already, until the app restarts: opening the chat in it costs nothing more */
  mainProtected: boolean
}
export type LiveChatError = 'disabled' | 'invalid_arguments' | 'not_connected' | 'not_ready' | 'no_room' | 'no_recording' | 'not_host' | 'not_found' | 'frozen' | 'shielded'
  | 'wrong_code' | 'too_many_tries' | 'removed' | 'file_too_large' | 'too_many_files' | 'recording_here' | 'microphone' | 'taken' | 'cannot_host' | 'other_server' | 'other_team' | 'too_fast' | 'conflict' | 'network' | 'failed'
export type LiveChatResult<T = true> = { ok: true; value: T } | { ok: false; error: LiveChatError }

export type LiveChatApi = {
  state(): Promise<LiveChatState>
  onChange(cb: (state: LiveChatState) => void): () => void
  /** a notification of the chat was clicked: show the chat */
  onOpen(cb: () => void): () => void
  /** the beta switch. Off leaves the room, closes the window and forgets everything at once */
  setEnabled(on: boolean): Promise<LiveChatState>

  /** only from a click: a live meeting, a six-digit code (spaces allowed), or the text of a scanned QR code */
  join(o: { roomId: string } | { code: string }): Promise<LiveChatResult>
  leave(): Promise<LiveChatResult>
  dismissClosed(): Promise<void>

  /** the team's other members, for the invite picker */
  teamMembers(): Promise<LiveChatResult<LiveChatPerson[]>>
  /** the first invite or code puts the meeting on the server; before it nothing about a recording that isn't shared with the team leaves this Mac */
  invite(memberIds: string[]): Promise<LiveChatResult>
  showCode(): Promise<LiveChatResult<{ code: string; qr: string }>>
  removeParticipant(userId: string): Promise<LiveChatResult>
  /** the meeting's new name, for everyone; the host's note is renamed with it */
  rename(title: string): Promise<LiveChatResult>
  /** the button of state.takeover, and only that: asks for the microphone, claims the recording, then starts it. gap: nothing was recorded then */
  acceptTakeover(): Promise<LiveChatResult<{ meetingId: string; gap: { from: number; to: number } | null }>>
  declineTakeover(): Promise<LiveChatResult>
  /** a participant (an earlier host too) asks the host for the recording */
  requestHost(): Promise<LiveChatResult>
  /** the host offers it to a participant, and goes on recording until they accept */
  transferHost(userId: string): Promise<LiveChatResult>
  dismissHostRequest(): Promise<void>

  send(o: { text: string; replyTo?: string; mentions?: string[]; files?: string[] }): Promise<LiveChatResult>
  retry(messageId: string): Promise<LiveChatResult>
  discard(messageId: string): Promise<LiveChatResult>
  /** the author's own, or any for the host */
  deleteMessage(messageId: string): Promise<LiveChatResult>
  loadOlder(): Promise<LiveChatResult>
  /** turns the person's reaction on or off */
  react(messageId: string, emoji: string): Promise<LiveChatResult>
  /** the open dialog; [] when cancelled */
  pickFiles(): Promise<LiveChatResult<LiveChatDraftFile[]>>
  /** a pasted or dropped file */
  addFile(o: { name: string; mime: string; bytes: Uint8Array }): Promise<LiveChatResult<LiveChatDraftFile>>
  dropFile(token: string): Promise<void>
  /** an image as a data: URL (the page may load nothing from the network) */
  image(fileId: string): Promise<LiveChatResult<string>>
  /** the save dialog, then the file; false when cancelled */
  saveFile(fileId: string): Promise<LiveChatResult<boolean>>

  /** kept for the chat's participants after the meeting */
  pin(messageId: string, on: boolean): Promise<LiveChatResult>
  addNote(o: { text: string; messageId?: string }): Promise<LiveChatResult>
  addTask(o: { text: string; messageId?: string; assigneeId?: string; dueAt?: number }): Promise<LiveChatResult>
  setTaskDone(id: string, done: boolean): Promise<LiveChatResult>
  /** a note's text (its author), a task's text, assignee and day (anyone in it). Only what was changed. baseVersion: the item's version when the
   * editor opened; 'conflict' if somebody changed it since, and the state then has theirs. Without it their change would be overwritten unseen */
  updateSaved(id: string, o: { baseVersion?: number; text?: string; assigneeId?: string | null; dueAt?: number | null }): Promise<LiveChatResult>
  removeSaved(id: string): Promise<LiveChatResult>
  /** the internal area of a note recorded here; [] for anyone who wasn't in its chat. 'shielded' unless setSavedOpen(true) and shield is clear */
  savedFor(meetingId: string): Promise<LiveChatResult<LiveChatSaved[]>>
  /** the same for every meeting this person was in the chat of, whoever recorded it */
  savedMeetings(): Promise<LiveChatResult<LiveChatSavedMeeting[]>>

  /** the chat is on screen in the main window: protects that window, which macOS doesn't undo until the app restarts, and clears unread.
   * state.room has messages there only while it is. byPerson: true only when they opened it themselves; without it opening does nothing */
  setSidebarOpen(open: boolean, byPerson?: boolean): Promise<void>
  /** an internal area (savedFor, savedMeetings) is on screen in the main window: protects it */
  setSavedOpen(open: boolean): Promise<void>
  /** the floating window (the page at #team-chat) */
  detach(): Promise<LiveChatResult>
  attach(): Promise<LiveChatResult>
}

/** what a page gets before it hears from main, and all there is while the switch is off */
export const LIVE_CHAT_OFF: LiveChatState = { enabled: false, availability: 'off', shield: 'uncertain', shieldReason: 'checking', connection: 'idle', reconnectUntil: null,
  liveMeetings: [], canHost: false, heldRecording: null, room: null, takeover: null, closed: null, savedVersion: 0, detached: false, inMain: false, mainProtected: false }
export const LIVE_CHAT_HASH = 'team-chat'
export const LIVE_CHAT_TEXT_MAX = 4000
/** main's own texts, never with a name or content but the automatic title's */
export const LIVE_CHAT_TEXTS = { mention: msg('You were mentioned in a live meeting.'), paused: msg('Recording paused offline. Resume when reconnected.'), takeover: msg('The recording needs someone to go on. Open Yogurt to take over.'), title: msg('Meeting with {name} · {time}') }
