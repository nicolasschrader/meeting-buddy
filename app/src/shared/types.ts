import type { MeetingReminders, PreCallState } from './preCall'
import type { ModelInventory, RemoveModelResult } from './models'
export type TranscriptionTiming = 'live' | 'after-call' | 'manual'
export type SummaryTiming = 'after-call' | 'manual'
/** Which backend writes summaries and answers Ask: local llama.cpp, Claude Code SDK, Codex app-server, or off (no LLM). */
export type NotesProvider = 'local' | 'claude' | 'codex' | 'off'
export type AgentProviderId = 'claude' | 'codex'
export type AgentProviderConfig = {
  /** Model ID chosen for this agent; empty string uses the agent's own default. */
  model?: string
  /** Optional override for the CLI executable path (defaults to `claude` / `codex`). */
  binaryPath?: string
}
export type AgentModelOption = { id: string; label: string; isDefault?: boolean }
export type AgentProbeResult = {
  provider: AgentProviderId
  installed: boolean
  version?: string
  auth?: string
  email?: string
  models: AgentModelOption[]
  error?: string
}
import type { CompanionStatus } from './companion'
import type { MeterPacket } from './speechWave'
import type { AudioUploadFile, AudioUploadStatus } from './audioUpload'
import type { RendererError } from './rendererError'
import type { WidgetLayout, WidgetSurface } from './widgetMorph'
import type { ContextChip, ContextTarget } from './askContext'
import type { FolderAppearance } from './folderAppearance'
import type { CommunicationFramework, SummaryTemplate } from './templates'
import type { LiveWord } from './liveWords'
import type { SavedTaskView } from './taskViews'
import type { IdeationFramework, NoteKind } from './ideation'
import type { Subtask, TaskUrgency } from './structuredTask'
import type { SidebarNavId, SidebarVisibility } from './sidebar'
export type { IdeationFramework, NoteKind } from './ideation'
export type { Subtask, TaskUrgency } from './structuredTask'
export type { SidebarItem, SidebarNavId, SidebarVisibility } from './sidebar'
import type { Meeting, MeetingCard as StoredMeetingCard, Person, Segment, SnippetPart, Folder } from '../main/store'
import type { CalEvent, CalendarSource, CalendarStatus } from '../main/calendar'
import type { WeatherNow } from '../main/weather'
/** a connected calendar link, as the window sees it: never its address */
export type CalendarLinkInfo = { id: string; name: string; host: string }
import type { Access, PermissionKind, PermissionStatus } from '../main/permissions'
import type { Capabilities } from './platform'
export type { Access, PermissionKind, PermissionStatus }
/** one first-run question: a permission, or open at login last */
export type OnboardingStep = { kind: PermissionKind; status: Access }
/** the first run: the intro screens (once), then one step per permission still open */
export type OnboardingPlan = { granola?: boolean; intro: boolean; steps: OnboardingStep[] }
/** a permission still off after the first run, for home's Finish setup */
export type MissingPermission = { kind: PermissionKind; status: Access; essential: boolean }
export type DeleteRecordingResult = 'deleted' | 'missing' | 'recording' | 'not-transcribed' | 'kept' | 'failed'

export type Theme = 'light' | 'dark' | 'system'
export type RecordingIndicator = 'pill' | 'notch' | 'off'
export const isRecordingIndicator = (value: unknown): value is RecordingIndicator => value === 'pill' || value === 'notch' || value === 'off'
export type AppVisibility = 'both' | 'menu-bar' | 'dock'
/** The capture has stopped, but its final database state may still need an explicit retry. */
export type MeetingView = Meeting & { stopSavePending?: true; paused?: true }
export type FolderMeetingChoice = Pick<Meeting, 'id' | 'title' | 'startedAt'> & { inFolder: boolean }
export type MeetingCard = StoredMeetingCard & { paused?: true }

/** What the window sees of the app: window.yogurt (the preload bridge, contextIsolation on) */
export type YogurtApi = {
  reportRendererError(report: RendererError): void
  platform: NodeJS.Platform
  /** the computer the screens are for: the real one, or in fake mode the one YOGURT_FAKE_PLATFORM pretends to be (shortcut keys follow it) */
  os: string
  /** what this computer can do (shared/platform.ts): Windows and Linux hide the calendar and names from calls */
  capabilities: Capabilities
  /** test mode: stand-ins for models, audio and calendars */
  fake: boolean
  /** whether to show iPhone pairing in Settings */
  phone: boolean
  models: {
    list(): Promise<ModelInventory>
    remove(id: string): Promise<RemoveModelResult>
  }
  setup: {
    state(): Promise<SetupState>
    /** called with each change; returns the way to stop listening */
    onState(cb: (s: SetupState) => void): () => void
    retry(): Promise<void>
    skipUpgrade(): Promise<void>
    downloadUpgrade(): Promise<void>
    removeUpgrade(): Promise<void>
  }
  voiceModel: {
    state(): Promise<import('./beta').VoiceModelState>
    onState(cb: (state: import('./beta').VoiceModelState) => void): () => void
    retry(): Promise<void>
  }
  /** the reminder, "Take notes?" and "Stop recording?" card */
  prompt: {
    state(): Promise<PromptView | null>
    onState(cb: (view: PromptView) => void): () => void
    act(action: PromptAction): void
  }
  /** the small recording widget */
  widget: {
    state(): Promise<WidgetView | null>
    onState(cb: (v: WidgetView | null) => void): () => void
    /** sound levels 0..1, about 10 a second */
    onLevel(cb: (lv: MeterPacket) => void): () => void
    open(): void
    stop(): void
    layout(): Promise<WidgetLayout | null>
    onLayout(cb: (layout: WidgetLayout) => void): () => void
    onPointer(cb: (point: { x: number; y: number }) => void): () => void
    onReset(cb: () => void): () => void
    surface(rect: WidgetSurface): void
    pressed(value: boolean): void
    /** moves the widget by screen-space deltas during a pointer drag */
    drag(dx: number, dy: number): void
    /** commits the clamped position after the pointer is released or cancelled */
    endDrag(): void
    /** the resting pill size, keeping its right edge fixed */
    size(w: number, h: number): void
  }
  meetings: {
    /** consumes the initial recording reminder once, never on Resume */
    takeRecordingReminder(): Promise<string | null>
    get(id: string): Promise<MeetingView | undefined>
    /** past and current meetings for home, newest first, a page at a time (before: the last card already shown) */
    cards(o: { before?: { at: number; id: string }; limit: number; /** only the meetings in this folder */ folder?: string }): Promise<MeetingCard[]>
    /** creates a written note without starting the microphone */
    createFolderNote(folderId: string): Promise<string>
    /** starts notes or opens the event's existing note with a guarded resume request */
    start(eventId: string | null, folderId?: string): Promise<StartResult>
    /** opens the note for this occurrence, creating a prepared note if needed; never records */
    prepare(eventId: string, day: number): Promise<StartResult>
    /** records into an existing prepared note, keeping its title, people and typed notes */
    startPrepared(id: string): Promise<StartResult>
    /** adds a new recording session to a finished note without replacing prior audio or transcript */
    resume(id: string): Promise<StartResult>
    /** stops the meeting recording now (the same as the widget's Stop) */
    stop(id: string): void
    /** pauses or resumes this active recording without finishing the note */
    setPaused(id: string, paused: boolean): Promise<boolean>
    setMicMuted(id: string, muted: boolean): Promise<boolean>
    /** retries saving the original stop time without stopping or finalizing the capture again */
    retryStopSave(id: string): Promise<boolean>
    /** the person's own title (tidied; blank keeps the old one) */
    rename(id: string, title: string): Promise<void>
    /** gone for good, audio too; refused while it records */
    delete(id: string): Promise<'deleted' | 'recording' | 'save-pending' | 'missing' | 'failed'>
    /** Delete in a list or a note: to the Trash, out of every list, search and chat until restored; refused while it records */
    trash(id: string): Promise<'trashed' | 'recording' | 'save-pending' | 'missing' | 'failed'>
    /** back from the Trash, in its folders as before */
    restore(id: string): Promise<void>
    /** what is in the Trash, the last moved there first (trashedAt set on each) */
    trashed(): Promise<MeetingCard[]>
    /** every meeting in the Trash deleted for good; failed: ones that couldn't go now */
    emptyTrash(): Promise<{ deleted: number; failed: number }>
    /** who was there, set by hand; unedited notes are written again with them */
    renameAttendee(id: string, index: number, name: string, expected: Person, email?: string | null): Promise<boolean>
    changeAttendee(id: string, action: 'add' | 'remove', person: Person, index?: number): Promise<boolean>
    setAttendees(id: string, people: Person[]): Promise<void>
    /** link: copies this calendar event's title and people; null: unlinks without changing either or rewriting notes */
    linkEvent(id: string, eventId: string | null, day?: number): Promise<void>
    /** called when any meeting starts, stops or changes; returns the way to stop listening */
    onChange(cb: () => void): () => void
  }
  /** the words heard in a meeting, live */
  transcript: {
    draft(meetingId:string):Promise<Segment[]>
    onDraft(cb:(meetingId:string)=>void):()=>void
    onReplaced(cb:(meetingId:string)=>void):()=>void
    run(meetingId:string,again:boolean):Promise<boolean>
    stop(meetingId:string):Promise<void>
    /** the meeting's lines; hidden: the echo lines hidden after the meeting too (each marked hidden); last: only the latest lines */
    get(meetingId: string, o?: { hidden?: boolean; last?: number }): Promise<Segment[]>
    /** brings hidden lines back: the ones given, or all of the meeting's */
    restore(meetingId: string, ids?: number[]): Promise<void>
    /** each line as it is saved (a me line a couple of seconds after it was said); returns the way to stop listening */
    onSegment(cb: (s: Omit<Segment, 'id'>) => void): () => void
    /** the meeting's saved lines changed (names from the call after it, echo lines shown again): read them again with get */
    onSpeakers(cb: (meetingId: string) => void): () => void
    /** current unfinished words are replayed on subscribe, then updated live (text empty: the partial is over) */
    onPartial(cb: (p: TranscriptPartial) => void): () => void
  }
  /** the person's own notes and the enhanced notes written after the meeting (Markdown) */
  notes: {
    get(meetingId: string): Promise<NoteView>
    /** a note of its own, in a folder or in none: its id */
    create(o?: { folderId?: string }): Promise<string>
    /** notes of their own, newest first, as cards */
    list(o?: { limit?: number }): Promise<MeetingCard[]>
    /** saves what the person typed (sent without waiting, so a closing window still gets it out) */
    setMine(meetingId: string, md: string, revision: number): Promise<NoteSaveResult>
    /** saves the person's changes to the enhanced notes */
    setEnhanced(meetingId: string, md: string, revision: number): Promise<NoteSaveResult>
    /** final handoff before a renderer closes/reloads; failed text stays in main for retry */
    flushSync(meetingId: string, side: NoteSide, md: string, revision: number): NoteSaveResult
    /** graceful quit asks the live editor to flush its last debounced edit */
    onFlushRequest(cb: (closing: boolean) => Promise<boolean>): () => void
    /** the open note kept its unsaved edits over notes written again for new people */
    keptEdits(meetingId: string): void
    dismissPeopleChange(meetingId: string, membership: string): Promise<void>
    /** writes the enhanced notes again */
    writeAgain(meetingId: string, note?: string): Promise<void>
    stop(meetingId: string): Promise<void>
    /** the editor lost focus: its "- [ ]" lines are taken as typed (half-typed lines wait for this or a second save) */
    settleTasks(meetingId: string): void
    /** status, the draft as it is written, and the saved notes; returns the way to stop listening */
    onChange(cb: (v: NoteView) => void): () => void
  }
  /** Voice ideation: thinking out loud alone, summarised with a framework instead of as a meeting */
  ideation: {
    /** starts recording a new ideation note (brain_dump when left out) and opens it; while a recording runs: that one (alreadyRecording), untouched */
    startIdeation(framework?: IdeationFramework): Promise<StartResult>
    /** a meeting's notes or a voice ideation note (with its framework; brain_dump when left out); false: no such note */
    setNoteKind(meetingId: string, kind: NoteKind, framework?: IdeationFramework | null): Promise<boolean>
    /** marks the note as ideation with this framework and writes its summary again with it; false: no such note, or it is recording */
    generateIdeationSummary(meetingId: string, framework: IdeationFramework): Promise<boolean>
  }
  /** Today as a note: one per local day ("2026-12-13") */
  days: {
    /** the day's note, made when create is on (the first keystroke); null when there is none yet */
    note(dayKey: string, create?: boolean): Promise<{ id: string } | null>
  }
  /** mentions: what links to a meeting, note or person, and what @ offers */
  links: {
    backlinks(kind: 'meeting' | 'person', id: string): Promise<Backlink[]>
    search(q: string): Promise<LinkSuggestion[]>
  }
  /** tasks and Apple Reminders, both ways: off unless turned on; every two minutes while on */
  reminders: {
    status(): Promise<RemindersStatus>
    /** the lists in Reminders to pick from */
    lists(): Promise<RemindersLists>
    /** on or off, or another list ("" is "Meeting Buddy"); on: syncs at once */
    configure(o: { enabled?: boolean; listName?: string }): Promise<RemindersStatus>
    syncNow(): Promise<RemindersStatus>
    onChange(cb: (s: RemindersStatus) => void): () => void
  }
  /** people from the Mac's Contacts and from a CRM (HubSpot, Attio), listed with those met in meetings */
  contacts: {
    status(): Promise<ContactsStatus>
    syncMacContacts(): Promise<ContactsSyncResult>
    /** keeps the token sealed (never sent back) and syncs at once; a token the CRM refuses is not kept */
    configureCrm(provider: 'hubspot' | 'attio', token: string): Promise<ContactsSyncResult>
    syncCrm(): Promise<ContactsSyncResult>
    disconnectCrm(): Promise<ContactsStatus>
    /** the meeting's summary as a note on its attendees' CRM records */
    pushMeetingToCrm(meetingId: string): Promise<CrmPushResult>
    onChange(cb: (s: ContactsStatus) => void): () => void
  }
  people: {
    list(): Promise<PersonCard[]>
    /** undefined: nobody with this address */
    get(email: string): Promise<PersonView | undefined>
    update(email: string, patch: PersonPatch): Promise<boolean>
  }
  share: {
    /** opens the Mac share menu for the public Yogurt website, anchored in renderer CSS pixels */
    appLink(x: number, y: number): Promise<boolean>
    /** puts the notes or the transcript on the clipboard as text and HTML; nothing: there was nothing to copy */
    copy(meetingId: string, what: 'notes' | 'transcript', side: 'mine' | 'enhanced'): Promise<'copied' | 'nothing' | 'failed'>
    /** asks where to save a Markdown file, then writes it */
    save(meetingId: string, side: 'mine' | 'enhanced'): Promise<'saved' | 'cancelled' | 'failed'>
  }
  /** every meeting in one file and back (Settings): import adds the ones that are not here, never changes one that is */
  /** AI apps on this Mac reading meetings through MCP (Settings) */
  /** Settings → Dictation and its pill (shared/dictation.ts) */
  dictation: {
    settings(): Promise<import('./dictation').DictationSettings>
    pick(start: boolean): void
    fnSystemAction(): Promise<boolean | null>
    onFnPicked(cb: (valid: boolean) => void): () => void
    set(patch: { on?: boolean; shortcut?: string; playSounds?: boolean; pasteAutomatically?: boolean; restoreClipboard?: boolean }): Promise<import('./dictation').DictationSettings>
    history(): Promise<import('./dictation').Dictation[]>
    copy(id: string): Promise<boolean>
    remove(id: string): Promise<import('./dictation').Dictation[]>
    clear(): Promise<import('./dictation').Dictation[]>
    /** Mac: asks for Accessibility so Yogurt can press paste; true once it may */
    allowPaste(): Promise<boolean>
    pasteExplanation(show: boolean): Promise<import('./dictation').DictationSettings>
    onSettings(fn: () => void): () => void
    audio(samples: Float32Array, startedAt: number): void
    micError(blocked: boolean): void
    size(problem: import('./dictation').DictationProblem, width: number, height: number): void
    onView(fn: (v: import('./dictation').DictationView) => void): () => void
    onLevel(cb: (packet: MeterPacket) => void): () => void
    onListen(fn: (on: boolean) => void): () => void
    onHistory(fn: () => void): () => void
  }
  mcp: {
    status(): Promise<McpStatus>
    set(on: boolean): Promise<McpStatus>
    setChanges(on: boolean): Promise<McpStatus>
    onClients(fn: (clients: string[]) => void): () => void
  }
  /** Changes Buddy's assistant proposes (the AI panel's card), and Settings › AI "Ask before applying changes" */
  proposals: {
    list(): Promise<ProposedChange[]>
    apply(id: string): Promise<boolean>
    reject(id: string): Promise<boolean>
    onChange(fn: (list: ProposedChange[]) => void): () => void
    confirm(): Promise<boolean>
    setConfirm(on: boolean): Promise<boolean>
  }
  /** Settings → Connections → Local API: a REST API on 127.0.0.1 for agents that poll for meetings */
  localApi: {
    status(): Promise<LocalApiStatus>
    set(on: boolean): Promise<LocalApiStatus>
    setWrites(on: boolean): Promise<LocalApiStatus>
    setPort(port: number): Promise<LocalApiStatus>
    /** a new token; the old one stops working */
    regenerateToken(): Promise<LocalApiStatus>
  }
  /** Settings → iPhone: pairing the iPhone app with this computer over the local network; null when it isn't running */
  companion: {
    openNetworkSettings(): Promise<void>
    status(): Promise<CompanionStatus | null>
    /** ok: false when it couldn't (the status says why when it knows: keychain, listen) */
    startPairing(): Promise<{ ok: boolean; status: CompanionStatus | null }>
    cancelPairing(): Promise<CompanionStatus | null>
    unpair(): Promise<CompanionStatus | null>
    onStatus(fn: (s: CompanionStatus) => void): () => void
  }
  updates: {
    status(): Promise<UpdateStatus>
    set(on: boolean): Promise<UpdateStatus>
    /** the result arrives through onStatus */
    check(): Promise<void>
    /** quits, installs the downloaded version and reopens; false while recording or with nothing downloaded */
    restart(): Promise<boolean>
    /** hides this version in the title bar until the app restarts; installation is unchanged */
    later(): Promise<void>
    /**
     * macOS builds Squirrel can't update (ad-hoc signed): downloads status.directDownloadUrl, checks its SHA-256 and bundle id,
     * then quits and a helper script puts it in /Applications and reopens it. ok false: why not (nothing changed)
     */
    installDirect(): Promise<DirectInstallResult>
    onStatus(fn: (s: UpdateStatus) => void): () => void
  }
  /** Settings → Backup: a copy of each meeting in a folder */
  autoExport: {
    get(): Promise<AutoExportState>
    /** on without a folder asks for one; cancelled stays off */
    set(on: boolean): Promise<AutoExportState>
    choose(): Promise<AutoExportState>
    /** the recordings too, next to each Markdown file */
    audio(on: boolean): Promise<AutoExportState>
    open(): Promise<void>
    /** answers "Save earlier meetings": true saves them now */
    earlier(save: boolean): Promise<{ saved: number; failed: boolean }>
    onState(fn: (s: AutoExportState) => void): () => void
    onProgress(fn: (p: { done: number; total: number }) => void): () => void
  }
  granola: {
    connect(importAfterSignIn?: boolean): Promise<void>
    disconnect(): Promise<void>
    importConnected(): Promise<void>
    cancelConnect(): Promise<void>
    cancel(): Promise<void>
    offer(): Promise<boolean>
    dismiss(): Promise<void>
    status(): Promise<import('./granola').GranolaStatus>
    list(key?: string): Promise<void>
    remove(): Promise<void>
    importApi(): Promise<void>
    importCsv(text: string): Promise<void>
    onChange(cb: () => void): () => void
  }
  backup: {
    /** import waits while a meeting records */
    status(): Promise<{ recording: boolean }>
    /** asks where to save, then writes the zip */
    export(): Promise<{ ok: true; meetings: number } | { ok: false; error: 'cancelled' | 'failed' } | { ok: false; error: 'unsaved'; meetingId: string }>
    /** asks for a backup, then adds what is new in it */
    import(): Promise<{ ok: true; added: number; skipped: number } | { ok: false; error: 'cancelled' | 'recording' | 'newer' | 'invalid' | 'failed' }>
    /** the file just exported, in Finder */
    show(): void
  }
  /** a meeting's recording, played at yogurt-audio://<meetingId>/<track> */
  audioUpload: {
    pick(): Promise<AudioUploadFile | null>
    inspect(token: string): Promise<number>
    start(token: string, title: string, at: number): Promise<void>
    cancel(token: string): Promise<void>
    onStatus(cb: (token: string, status: AudioUploadStatus) => void): () => void
  }
  audio: {
    delete(id: string): Promise<DeleteRecordingResult>
    onDeleted(cb: (id: string) => void): () => void
    /** the tracks there are to play, once the recording is finished (none while it records) */
    tracks(meetingId: string): Promise<Array<'me' | 'them'>>
    /** every microphone, the one chosen (null: Auto) and the one in use; while recording, what the recorder uses */
    mics(): Promise<MicsView>
    /** records with this mic from now on (null: Auto), the meeting being recorded too; remembered for the next one */
    setMic(id: string | null): Promise<boolean>
    /** the mic in use changed while recording; fellBack: the chosen one went away and Auto took over */
    onMics(fn: (e: { fellBack: boolean }) => void): () => void
  }
  /** questions about one meeting, answered by the notes model from its transcript and notes */
  chat: {
    get(meetingId: string): Promise<ChatView>
    /** asks; the answer streams in through onChange */
    ask(meetingId: string, question: string): Promise<void>
    /** stops the answer being written, keeping what is there */
    stop(meetingId: string): void
    /** forgets the meeting's chat */
    clear(meetingId: string): Promise<void>
    onChange(cb: (v: ChatView) => void): () => void
  }
  /** questions across every meeting, in saved conversations (the Chat page) */
  conversations: {
    waitsForMeeting(): Promise<boolean>
    onRecordingWait(cb: (waiting: boolean) => void): () => void
    /** newest first */
    list(): Promise<ConversationSummary[]>
    current(chips: ContextChip[], fresh?: boolean): Promise<string>
    context(id: string, chips: ContextChip[]): Promise<void>
    removeContext(id: string, chip: ContextChip): Promise<void>
    draft(id: string, text: string): Promise<void>
    targets(query: string): Promise<ContextTarget[]>
    get(id: string): Promise<ConversationView | null>
    /** id null starts a new conversation; resolves to its id once the question is saved (null for an invalid request), or the active recording wait. The answer streams in through onChange */
    ask(id: string | null, question: string): Promise<string | null | { waitsForMeeting: true } | { waitsForTranscript: true }>
    /** a conversation about one meeting opened: its meeting is read into the model ahead of a question */
    warm(id: string): void
    regenerate(id: string, turnId: number): Promise<string | { waitsForMeeting: true } | { waitsForTranscript: true } | null>
    stop(id: string): void
    rename(id: string, title: string): Promise<void>
    delete(id: string): Promise<void>
    onChange(cb: (v: ConversationView) => void): () => void
    onList(cb: (l: ConversationSummary[]) => void): () => void
  }
  /** the Mac's calendar: what is still to come today and tomorrow */
  calendar: {
    /** status: any calendar at all; systemStatus: the Mac's own calendars, apart from calendar links. link: a calendar link (removable) */
    list(): Promise<{ status: CalendarStatus; systemStatus?: CalendarStatus; calendars: (CalendarSource & { enabled: boolean; link?: boolean })[]; hideEventsWithoutCallLink: boolean }>
    setEnabled(id: string, enabled: boolean): Promise<boolean>
    /** a colour of the person's own ("#RRGGBB") for a calendar, drawn everywhere its events are; null: the calendar's own again */
    setColor(id: string, color: string | null): Promise<boolean>
    setHideWithoutLink(hide: boolean): Promise<boolean>
    onChange(cb: () => void): () => void
    comingUp(): Promise<{ status: CalendarStatus; events: CalEvent[] }>
    /** not asked yet: asks; turned off: opens the Mac's settings */
    connect(): Promise<CalendarStatus>
    /** the events on the day of this time, earliest first (none without Calendar access) */
    day(at: number, purpose?: 'link-event'): Promise<{ status: CalendarStatus; events: AgendaEvent[]; unavailable?: string[] }>
    /** the events between two times (at most six weeks), with their calendar's colour; read again at most once a minute */
    range(from: number, to: number, fresh?: boolean): Promise<{ status: CalendarStatus; events: AgendaEvent[] }>
    /** Windows and Linux: the calendar links connected (never their addresses) */
    links(): Promise<CalendarLinkInfo[]>
    /** connect a private calendar address; why not when it can't be */
    addLink(url: string): Promise<{ ok: true; id: string; name: string } | { ok: false; error: 'bad-url' | 'unreachable' | 'not-calendar' | 'public-address' | 'too-big' }>
    removeLink(id: string): Promise<boolean>
    /**
     * Moves or edits an event (times in ms) in its calendar, the copy here and every calendar view at once.
     * read_only: an event the person may not change here (AgendaEvent.editable not true); gone: no longer in the calendar.
     */
    updateEvent(id: string, change: { title?: string; start?: number; end?: number; location?: string }): Promise<{ ok: true } | { ok: false; reason: 'read_only' | 'gone' | 'failed' }>
  }
  /** what Yogurt may use: read it, ask for it (the Mac's own prompt), or open its pane of System Settings */
  permissions: {
    status(): Promise<PermissionStatus>
    request(kind: PermissionKind): Promise<Access>
    open(kind: PermissionKind): Promise<void>
    /** quit and open Yogurt again, for a permission the Mac applies only then; false while recording */
    relaunch(): Promise<boolean>
  }
  /** first run: the intro and the questions still to ask (none once answered or put off); home's Finish setup after */
  onboarding: {
    plan(): Promise<OnboardingPlan>
    /** the intro was read or skipped: never shown again */
    introSeen(): Promise<void>
    /** true once, on a profile used before ⌘1 … ⌘9 moved; false after and on a new profile */
    shortcutsHint(): Promise<boolean>
    done(): Promise<void>
    /** what home's Finish setup lists now (empty: nothing missing, or put away) */
    nudge(): Promise<MissingPermission[]>
    /** put Finish setup away until something else goes missing */
    dismissNudge(): Promise<void>
    restoreNudge(): Promise<void>
  }
  preCall: {
    state(): Promise<PreCallState | null>
    cancel(meetingId: string): Promise<void>
    onChange(cb: (state: PreCallState | null) => void): () => void
  }
  settings: {
    /** myName: what the person is called in meetings (their Mac's full name, macName, when they never changed it) */
    setMeetingReminders(value: MeetingReminders): Promise<void>
    setDetectMeetingsAutomatically(on: boolean): Promise<void>
    get(): Promise<{ meetingReminders: MeetingReminders; detectMeetingsAutomatically: boolean; theme: Theme; openAtLogin: boolean; showInMenuBar: boolean; showNextMeeting: boolean; recordingIndicator: RecordingIndicator; notchAvailable: boolean; appVisibility: AppVisibility; /** the language picked; '' follows the Mac */ language: string; /** the language in use */ locale: string; /** the Mac's language, among Yogurt's */ systemLocale: string; myName: string; macName: string; /** a recording stops by itself when its call ends (off: ask first) */ stopWhenCallEnds: boolean; recordingReminder: boolean; liveTranscript: boolean; transcriptionTiming: TranscriptionTiming; summaryTiming: SummaryTiming; notesProvider: NotesProvider; agentProviders: Record<AgentProviderId, AgentProviderConfig>; includeRecordingCredit: boolean; /** the transcript shows Clean (on) or Verbatim */ cleanTranscript: boolean; /** Settings → Beta: which of the things still being worked on are switched on */ beta: Record<import('./beta').BetaKey, boolean>; /** Settings → Beta: the Co-Worker bot, off unless turned on */ coworkerBeta: boolean; keepRecordings: boolean; /** personal jargon, spelled as typed */ jargon: string[]; /** the language people speak in meetings */ spoken: import('./spoken').Spoken; /** default summary language; '' follows the meeting */ summaryLanguage: string; /** which sidebar pages show (hidden ones stay reachable) */ visibleSidebarItems: SidebarVisibility; /** every sidebar page, in the person's order */ sidebarOrder: SidebarNavId[]; /** the city Today shows the weather of; '' none (weather.current() is then null) */ weatherCity: string } & AlwaysThere>
    /** shows or hides sidebar pages (only the keys given change); gives back the whole set */
    setSidebarVisibility(patch: Partial<SidebarVisibility>): Promise<SidebarVisibility>
    /** saves the sidebar's order (unknown and repeated ids dropped, missing pages appended); gives back the saved order */
    setSidebarOrder(order: SidebarNavId[]): Promise<SidebarNavId[]>
    /** every window hears a new sidebar order */
    onSidebarOrder(cb: (order: SidebarNavId[]) => void): () => void
    /** blank goes back to the Mac's full name */
    setName(name: string): Promise<void>
    setTheme(v: Theme): Promise<void>
    setOpenAtLogin(on: boolean): Promise<void>
    setShowInMenuBar(on: boolean): Promise<void>
    setShowNextMeeting(on: boolean): Promise<void>
    /** '' clears it: no weather, nothing asked */
    setWeatherCity(city: string): Promise<void>
    setRecordingIndicator(value: RecordingIndicator): Promise<void>
    onNotchAvailable(cb: (available: boolean) => void): () => void
    setAppVisibility(choice: AppVisibility): Promise<void>
    setStopWhenCallEnds(on: boolean): Promise<void>
    setLiveTranscript(on: boolean): Promise<void>
    setTranscriptionTiming(value: TranscriptionTiming): Promise<void>
    setSummaryTiming(value: SummaryTiming): Promise<void>
    setNotesProvider(provider: NotesProvider): Promise<void>
    setAgentConfig(provider: AgentProviderId, patch: AgentProviderConfig): Promise<AgentProviderConfig>
    probeAgent(provider: AgentProviderId): Promise<AgentProbeResult>
    setRecordingReminder(on: boolean): Promise<void>
    /** the menu bar panel, its shortcut, due-task notifications, the daily briefing (and its "HH:MM") and the Dock badge */
    setAlwaysThere<K extends keyof AlwaysThere>(key: K, value: AlwaysThere[K]): Promise<void>
    setIncludeRecordingCredit(on: boolean): Promise<void>
    /** Clean or Verbatim, for the transcript on screen, its copy and the Markdown file */
    setCleanTranscript(on: boolean): Promise<void>
    /** switches a beta feature on or off (shared/beta.ts) */
    setBeta(key: import('./beta').BetaKey, on: boolean): Promise<void>
    /** Settings → Beta: the Co-Worker bot (off unless turned on) */
    setCoworkerBeta(enabled: boolean): Promise<void>
    setKeepRecordings(on: boolean): Promise<void>
    /** saves the whole list; gives back what was kept */
    setJargon(terms: string[]): Promise<string[]>
    onJargon(cb: (terms: string[]) => void): () => void
    /** the interface language ('' follows the Mac); gives back the one now in use */
    setLanguage(id: string): Promise<string>
    setSummaryLanguage(id: string): Promise<void>
    /** every window hears the language change, wherever it was picked */
    onLanguage(cb: (locale: string) => void): () => void
    /** English only or Multi-language: the meeting being recorded and the next ones */
    setSpoken(v: import('./spoken').Spoken): Promise<void>
  }
  /** finds meetings by date, title, attendees, folders, transcript and notes; nothing typed: the latest. folder: only the meetings in it */
  search: {
    query(q: string, folder?: string, people?: Person[]): Promise<SearchResult[]>
    page(request: MeetingSearch): Promise<MeetingSearchPage>
    people(): Promise<Person[]>
    peopleWithCounts(): Promise<SearchPerson[]>
    companies(): Promise<{ domain: string; count: number }[]>
  }
  /** named folders of meetings; a meeting can be in several, and deleting a folder keeps its meetings */
  folders: {
    suggestion(meetingId: string): Promise<Folder | null>
    dismissSuggestion(meetingId: string): Promise<void>
    list(): Promise<Folder[]>
    /** All folder IDs in sidebar order. Rejects incomplete or stale lists. */
    reorder(ids: string[]): Promise<boolean>
    /** the folders this meeting is in */
    of(meetingId: string): Promise<Folder[]>
    /** undefined for a blank name */
    create(name: string, appearance?: FolderAppearance): Promise<Folder | undefined>
    appearance(id: string, appearance: FolderAppearance): Promise<boolean>
    rename(id: string, name: string): Promise<void>
    delete(id: string): Promise<void>
    meetingChoices(id: string): Promise<FolderMeetingChoice[]>
    addMany(id: string, meetingIds: string[]): Promise<boolean>
    add(id: string, meetingId: string): Promise<void>
    remove(id: string, meetingId: string): Promise<void>
    /** Smart Workspace settings for a folder; null when it has none */
    getWorkspace(id: string): Promise<WorkspaceConfig | null>
    /** false for an unknown folder or an invalid config */
    setWorkspace(id: string, config: WorkspaceConfig): Promise<WorkspaceConfig | null>
    onChange(cb: () => void): () => void
  }
  sidebar: {
    /** null while the main window is not ready for workspace actions */
    setOpen(open: boolean | null): void
    onToggle(cb: () => void): () => void
  }
  /** the menu bar panel (windows/MenuPanel.tsx) */
  panel: {
    /** the recording on now, for the Now tab; null while none */
    now(): Promise<PanelNow | null>
    onNowChanged(cb: () => void): () => void
    /** a task on the recording, stamped with the time into it */
    quickTask(text: string): Promise<MeetingTask | null>
    /** ticks a task from the panel; the main window does it, so a note open there ticks its line (openNoteTasks.ts) */
    toggleTask(taskId: string, done: boolean): Promise<boolean>
    /** the main window: a tick from the panel to make here */
    onToggleHere(cb: (task: { id: string; meetingId: string | null; anchor?: string }, done: boolean) => Promise<unknown> | void): () => void
    /** a note change from outside (index.ts editNote): the open note's editor makes it and saves, or says it isn't open here */
    onEditHere(cb: (meetingId: string, edit: NoteEdit, by: number) => Promise<NoteEditResult>): () => void
    /** the panel was hidden (blur, ↗, Esc): its clock stops reading */
    onClosed(cb: () => void): () => void
    /** shows a page in the main window and closes the panel; false for an address the window may not go to */
    openInMain(route: string): Promise<boolean>
    close(): void
    /** the tab asked for as it opened, once */
    takeTab(): Promise<string | null>
    onOpened(cb: () => void): () => void
    onTab(cb: (tab: string) => void): () => void
  }
  nav: {
    takeAsk(): Promise<boolean>
    onAsk(cb: () => void): () => void
    /** shows a page in this window: '' for home, /note/<id> */
    go(route: string): void
    /** the page the app was last told to show, e.g. /note/<id>; empty for home */
    current(): Promise<string>
    onGo(cb: (route: string, resumeRequested?: boolean) => void): () => void
  }
  /** Summary templates (built-in + custom from settings) and pre-meeting communication frameworks */
  templates: {
    list(): Promise<SummaryTemplate[]>
    frameworks(): Promise<CommunicationFramework[]>
    /** a custom template; built-in ids are refused (null) */
    save(template: SummaryTemplate): Promise<SummaryTemplate | null>
    delete(id: string): Promise<boolean>
    /** the template a meeting's summary will use: its own choice, else its workspace's default, else the global default */
    forMeeting(meetingId: string): Promise<SummaryTemplate>
    /** null clears the meeting's own choice */
    setForMeeting(meetingId: string, templateId: string | null): Promise<boolean>
    getDefault(): Promise<string>
    setDefault(templateId: string): Promise<boolean>
  }
  /** Structured tasks and timeline extracted from summaries, plus manual tasks */
  tasks: {
    list(filter?: TaskFilter): Promise<MeetingTask[]>
    timeline(limit?: number): Promise<TimelineEntry[]>
    /** written: the open note already ticked its line (an editor transaction); else its line is ticked here */
    toggle(taskId: string, done: boolean, written?: boolean): Promise<MeetingTask | null>
    update(taskId: string, patch: TaskPatch): Promise<MeetingTask | null>
    /** due on that local day ("2026-12-13") */
    moveToDay(taskIds: string[], dayKey: string): Promise<number>
    /** open ones due today, each keeping its time of day if it has one (else today alone); the number moved */
    moveToToday(taskIds: string[]): Promise<number>
    create(input: { meetingId?: string; text: string; owner?: string; dueDate?: string; kind?: TaskKind }): Promise<MeetingTask | null>
    delete(taskId: string): Promise<boolean>
    /** macOS: a real reminder in Reminders.app */
    createReminder(taskId: string): Promise<ReminderResult>
    draftEmail(taskId: string): Promise<EmailDraft | null>
    /** POSTs { event: 'task.dispatched', task, meeting, workspaceAgentMd } to the URL given, else the workspace's, else the global webhook */
    sendToAgent(taskId: string): Promise<WebhookDelivery>
    /** dateIso: any time on the day wanted (local day); today when left out */
    todayBrief(dateIso?: string): Promise<TodayBrief>
    onChange(cb: () => void): () => void
    /** the Tasks page's saved views; saving one with a known id replaces it */
    views(): Promise<SavedTaskView[]>
    saveView(view: SavedTaskView): Promise<SavedTaskView[]>
    deleteView(id: string): Promise<SavedTaskView[]>
    /** the Trash's tasks, the last deleted first (trashedAt set on each) */
    trashed(): Promise<MeetingTask[]>
    restore(taskId: string): Promise<boolean>
    /** for good: those, else every task in the Trash; the number gone */
    erase(taskIds?: string[]): Promise<number>
    /** asks where to save, then writes every task as CSV */
    exportCsv(): Promise<{ ok: true; tasks: number } | { ok: false; error: 'cancelled' | 'failed' }>
    /** minutes it should take (1 to 1440); null clears it. null back: no such task or a bad number */
    setEstimate(taskId: string, minutes: number | null): Promise<MeetingTask | null>
    /** plans it in a block (end after start, at most 24 h); syncToGoogle also writes the "Busy" event to Google Calendar */
    schedule(taskId: string, block: TaskScheduleInput): Promise<TaskScheduleResult>
    /** takes it out of its block; removeFromGoogle also deletes the Google Calendar event */
    unschedule(taskId: string, o?: { removeFromGoogle?: boolean }): Promise<TaskScheduleResult>
    /** replaces its steps (a step without an id gets one); null back: no such task or not a list */
    setSubtasks(taskId: string, subtasks: Array<{ id?: string; text: string; done?: boolean }>): Promise<MeetingTask | null>
    toggleSubtask(taskId: string, subtaskId: string, done: boolean): Promise<MeetingTask | null>
    /** null clears it (and its reason) */
    setUrgency(taskId: string, urgency: TaskUrgency | null, reason?: string | null): Promise<MeetingTask | null>
  }
  /** Time tracking: one running timer at a time, an entry for every recording, plan vs. actual */
  time: {
    /** the running timer, null when none */
    active(): Promise<ActiveTimer | null>
    /** stops a running timer first (where it went idle, if it did), then starts this one; null: an unknown task, meeting or workspace */
    start(o?: { taskId?: string; meetingId?: string; workspaceId?: string; label?: string }): Promise<TimeEntry | null>
    /** the running timer when left out; trimIdle: it ends when the Mac went idle (idleSince), not now. null: nothing running there */
    stop(entryId?: string, o?: { trimIdle?: boolean }): Promise<TimeEntry | null>
    /** entries overlapping from–to (UTC ms), the latest first */
    list(filter?: TimeListFilter): Promise<TimeEntry[]>
    /** null: a bad range (to after from, at most 400 days) */
    summary(range: { from: number; to: number }): Promise<TimeSummary | null>
    delete(entryId: string): Promise<boolean>
    /** RFC 4180 CSV (CRLF): date, source (timer | meeting | plan | calendar), label, workspace, planned_min, tracked_min; planned as summary counts it */
    exportCsv(range?: { from?: number; to?: number }): Promise<string>
    /** a timer started, stopped or went idle, or an entry changed */
    onChange(cb: () => void): () => void
  }
  /** the weather now in Settings' weatherCity (Open-Meteo); null when no city is set, or offline, or anything failed */
  weather: {
    current(): Promise<WeatherNow | null>
  }
  /** Google Calendar (OAuth, calendar scopes only): its calendars and events join calendar.list/range/day */
  googleCalendar: {
    status(): Promise<GoogleCalendarStatus>
    /** the OAuth client of a Google Cloud "Desktop app"; the secret is sealed and never returned */
    configure(o: { clientId: string; clientSecret?: string }): Promise<GoogleCalendarStatus>
    /** opens Google's consent page in the browser and waits for it (5 min); write: also asks to add and change events */
    connect(o?: { write?: boolean }): Promise<GoogleCalendarStatus>
    disconnect(): Promise<GoogleCalendarStatus>
    syncNow(): Promise<GoogleCalendarStatus>
    onChange(cb: (status: GoogleCalendarStatus) => void): () => void
  }
  /** Team sync with a Meeting Buddy server; nothing reaches the network until connect* is called */
  team: {
    status(): Promise<TeamStatus>
    /** the server's capability handshake, without signing in or saving anything */
    probeServer(url: string): Promise<TeamResult<TeamServerInfo>>
    /** opens the server's sign-in in the browser (OAuth 2.0 + PKCE S256), back through meetingbuddy://auth-callback; waits up to 5 min */
    connectPkce(o: { serverUrl: string; provider?: string }): Promise<TeamStatus>
    /** a better-auth session token (not an mb_pat_ token: those are for agents) */
    connectWithToken(o: { serverUrl: string; token: string; orgId?: string }): Promise<TeamStatus>
    /** signs out here: the session, the outbox and the event stream go; every meeting, note and task stays on this Mac */
    disconnect(): Promise<TeamStatus>
    selectOrg(orgId: string): Promise<TeamStatus>
    createOrg(o: { name: string; slug: string }): Promise<TeamStatus>
    syncNow(): Promise<TeamStatus>
    listFolders(): Promise<TeamResult<TeamFolder[]>>
    /** a local folder (its id) made a team folder, or back; its meetings stay private until each is shared */
    setFolderSharing(folderId: string, o: { isShared?: boolean; audioSyncEnabled?: boolean; audioRetentionDays?: number }): Promise<TeamResult<Folder>>
    listFolderMembers(folderId: string): Promise<TeamResult<TeamFolderMember[]>>
    addFolderMember(folderId: string, email: string, role: TeamRole): Promise<TeamResult<TeamFolderMember>>
    updateFolderMemberRole(folderId: string, userId: string, role: TeamRole): Promise<TeamResult<TeamFolderMember>>
    removeFolderMember(folderId: string, userId: string): Promise<TeamResult<true>>
    /** private (the default): never leaves this Mac. shared: it, its notes and its tasks sync to the team */
    setMeetingVisibility(meetingId: string, visibility: 'private' | 'shared'): Promise<TeamResult<'private' | 'shared'>>
    /** the team's recordings now, someone else's included ("Ana is already recording") */
    activeLeases(): Promise<TeamLease[]>
    /** held: this Mac records it (heartbeat every 15 s until released); taken: someone else already does */
    acquireLease(key: TeamLeaseKey & { meetingId?: string }): Promise<TeamResult<{ held: true; lease: TeamLease } | { held: false; holder: { userId: string; name: string; meetingId: string | null; expiresAt: string } }>>
    releaseLease(key: TeamLeaseKey): Promise<TeamResult<true>>
    decideTaskAssignment(taskId: string, decision: 'accept' | 'decline'): Promise<TeamResult<MeetingTask>>
    listTokens(): Promise<TeamResult<TeamToken[]>>
    /** token: the secret, shown this once */
    createToken(o: { name: string; scopes: TeamScope[]; expiresInDays?: number }): Promise<TeamResult<{ token: string; pat: TeamToken }>>
    revokeToken(tokenId: string): Promise<TeamResult<true>>
    /** the recording to the server's storage (S3/R2), only for a shared meeting in a folder with audio sync on */
    uploadMeetingAudio(meetingId: string): Promise<TeamResult<{ objectKey: string }>>
    onChange(cb: (event: TeamEvent) => void): () => void
    onLeaseChange(cb: (leases: TeamLease[]) => void): () => void
  }
  /** the Co-Worker bot (beta): nothing reaches the network unless availability().available, and a session starts only from startSession */
  coworker: {
    /** read here, no request */
    availability(): Promise<CoworkerAvailability>
    listSessions(meetingId?: string): Promise<TeamResult<CoworkerSession[]>>
    getSession(sessionId: string): Promise<TeamResult<CoworkerSession>>
    /** sends the bot into the call; meetUrl must be https://meet.google.com/… */
    startSession(o: { meetingId: string; meetUrl: string; title?: string }): Promise<TeamResult<CoworkerSession>>
    sendCommand(sessionId: string, text: string): Promise<TeamResult<boolean>>
    pushTranscript(sessionId: string, chunks: CoworkerTranscriptChunk[]): Promise<TeamResult<boolean>>
    setScreenShare(sessionId: string, enabled: boolean): Promise<TeamResult<CoworkerSession>>
    /** answers the pending safety-gate question (session.pendingApproval.id); the bot goes on working (approve) or back to listening (deny) */
    approve(sessionId: string, approvalId: string, decision: 'approve' | 'deny', reason?: string): Promise<TeamResult<CoworkerSession>>
    /** the bot stays in the call but stops acting until resume */
    pause(sessionId: string): Promise<TeamResult<CoworkerSession>>
    resume(sessionId: string): Promise<TeamResult<CoworkerSession>>
    /** the bot leaves the call */
    stopSession(sessionId: string): Promise<TeamResult<CoworkerSession>>
    /** downloads it to Downloads and shows it in Finder; path: where it went */
    saveArtifact(sessionId: string, artifactId: string, fileName: string): Promise<TeamResult<{ path: string }>>
    onChange(cb: (event: CoworkerEvent) => void): () => void
  }
  /** starred meetings, notes, tasks and people */
  favorites: {
    list(): Promise<Favorite[]>
    set(kind: FavoriteKind, id: string, on: boolean): Promise<boolean>
    onChange(cb: () => void): () => void
  }
  analytics: { get(weeks?: number): Promise<Analytics> }
  /** Markdown files in as notes: pick reads them for a preview, run makes notes of the ones kept */
  markdownImport: {
    /** dropped: files picked past the most read at a time */
    pick(): Promise<{ ok: true; files: MarkdownImportFile[]; dropped: number } | { ok: false; error: 'cancelled' | 'failed' }>
    run(ids: string[]): Promise<{ notes: number; tasks: number }>
  }
  /** Files and text attached to a meeting, read by summaries and Ask */
  attachments: {
    list(meetingId: string): Promise<MeetingAttachment[]>
    /** opens the system file dialog (.md, .txt, .pdf, .json, .csv); [] when cancelled */
    addFile(meetingId: string): Promise<MeetingAttachment[]>
    addText(meetingId: string, name: string, text: string): Promise<MeetingAttachment | null>
    remove(attachmentId: string): Promise<boolean>
  }
  /** The global outgoing webhook (summary.ready, task.dispatched); workspaces may add their own URL */
  webhooks: {
    get(): Promise<WebhookSettings>
    /** url '' turns it off; secret undefined keeps the current one, '' removes it */
    set(config: { url: string; secret?: string }): Promise<WebhookSettings>
    test(): Promise<WebhookDelivery>
  }
  /** Otter (the mail app) when installed: drafts open there, else in the default mail app */
  otter: {
    status(): Promise<OtterStatus>
    openDraft(draft: { to?: string; subject: string; body: string }): Promise<{ ok: boolean; via: 'otter' | 'mailto'; error?: string }>
  }
}

/** First-run setup: the models this Mac needs. Ready (recording works) once the speech model is in place; the notes models keep downloading after. */
export type SetupState = {
  phase: 'checking' | 'downloading' | 'ready' | 'error'
  /** 0 to 1 over what ready waits for */
  fraction: number
  message?: string
  /** Speech is ready, but the first notes-model download failed. Recording and transcription still work. */
  notesError?: string
  /** First notes-model progress (0 to 1), retained on failure until retry or completion. */
  notesFraction?: number
  /** Size of the first notes model; ETA is absent until the downloader has an estimate. */
  notesTotalBytes?: number
  notesEtaSec?: number
  /** The first notes model is still downloading after ready, on every system. */
  notesDownloading?: boolean
  /** The better notes model downloads separately while the first one remains usable. */
  notesUpgradeDownloading?: boolean
  notesUpgradeFraction?: number
  notesUpgradeTotalBytes?: number
  notesUpgradeEtaSec?: number
  notesUpgradeError?: string
  /** Catalog size, present only on computers with a separate better model. */
  notesUpgradeBytes?: number
  /** The first model is ready; the embedding download is finishing before the upgrade starts. */
  notesUpgradePending?: boolean
  notesUpgradeSkipped?: boolean
  notesUpgradeInstalled?: boolean
  notesUpgradeChanging?: boolean
  /** Restoring the smaller model before removal; the better model remains usable. */
  notesRestoreFraction?: number
  notesRestoreTotalBytes?: number
  notesRestoreEtaSec?: number
}

export type { Meeting, Person, Segment, SnippetPart, Folder } from '../main/store'
export type { WeatherNow } from '../main/weather'
export type { CalEvent, CalendarSource, CalendarStatus } from '../main/calendar'
/** Calendar occurrence with its saved note, if one exists. No inferred or sample meetings. */
export type AgendaEvent = CalEvent & Partial<EventMeta> & { note?: { id: string; state: Meeting['state']; source?: string } }
/**
 * What every calendar surface (calendar.day, calendar.range, Today) says of an event, flat (always set by main; optional on
 * AgendaEvent only so the window can make placeholder events): its calendar, where it is,
 * the link that joins its call (url's twin) and who is invited. null: the calendar didn't say.
 */
export type EventMeta = { calendarId: string | null; calendarName: string | null; calendarColor: string | null; location: string | null; joinUrl: string | null; attendees: EventAttendee[]
  /** Google Calendar only (left out elsewhere): the person's own answer to the invite, and whether they organise it */
  selfStatus?: RsvpStatus; isOrganizer?: boolean }
/** an answer to an invite, as Google Calendar gives it */
export type RsvpStatus = 'accepted' | 'declined' | 'tentative' | 'needsAction'
/**
 * Someone invited, on a calendar surface. status and organizer: Google Calendar only, left out when it didn't say.
 * self: never set today; the person is left out of attendees and their own answer is EventMeta.selfStatus.
 */
export type EventAttendee = Person & { status?: RsvpStatus; organizer?: boolean; self?: boolean }
/** Start notes: the meeting's id, or why it didn't start (gone: the event left the calendar) */
export type StartResult = { id: string; alreadyRecording?: true; resumeRequested?: true } | { error: 'gone' | 'failed' }
/** one meeting found: parts is a piece of its notes or transcript, hit on the words matched */
export type SearchPerson = Person & { count: number }
export type SearchField = 'title' | 'mine' | 'summary' | 'transcript'
export type MeetingSearch = {
  text: string; people?: Person[]; folders?: string[]; companies?: string[]; date?: import('./searchQuery').SearchDate
  field?: SearchField; newest?: boolean; offset?: number
}
export type MeetingSearchPage = { results: SearchResult[]; total: number }
export type SearchResult = {
  meetingId: string; title: string; startedAt: number; attendees: Person[]; folder?: Pick<Folder, 'id' | 'name' | 'color'> & Partial<Pick<Folder, 'icon'>>
  preview: string; parts: SnippetPart[]; confident?: boolean; snippetField?: Exclude<SearchField, 'title'>
  /** a note of its own rather than a meeting: labelled so in results */
  kind?: 'note'
}

/**
 * Where a meeting's enhanced notes are: idle (none yet, the meeting may still be on), waiting (for the transcript or
 * the model), writing (draft streaming in), done (enhanced saved), failed, or empty (nothing was said or typed)
 */
/** failed: the folder couldn't be written last time (tried again on the next change); audio: recordings are saved there too */
export type AutoExportState = { on: boolean; folder: string | null; failed: boolean; offerEarlier: boolean; audio: boolean }
export type NoteStatus = 'idle' | 'waiting' | 'writing' | 'done' | 'failed' | 'empty' | 'stopped'
export type NoteSide = 'mine' | 'enhanced'
export type NoteSaveResult = { revision: number; status: 'saved' | 'failed'; retained?: boolean; reason?: 'too-long' }
export type NoteView = {
  meetingId: string; mine: string; enhanced: string | null; edited: boolean; status: NoteStatus; draft: string
  /** a long meeting is read in parts before the notes are written: which one */
  part?: { part: number; of: number }
  /**
   * What a waiting note waits for. loading: Windows and Linux, the notes model loads (it can take a while there).
   * transcribing: after Stop, until the summary is queued: the transcript is finished and the speakers told apart.
   */
  step?: 'loading' | 'transcribing'
  /** Show the notice for a changed attendee list until this membership is dismissed. */
  peopleChanged: boolean
  /** the notes were just written again (for new people): what they replaced, so an open editor with no edits since takes them */
  rewrittenFrom?: string
  /** My notes were just changed from the iPhone: what they replaced, so an open editor with no edits since takes them */
  mineFrom?: string
  /** anchors were just written into a side's task lines: what they replaced, so an open editor with no edits since takes them */
  stamped?: { side: NoteSide; from: string }
  /** latest acknowledged edit revision on each side; failed text is retained in main and overlaid above */
  saves?: Partial<Record<NoteSide, NoteSaveResult>>
}

/** The words of a chunk still being spoken, read quickly: shown at once in a lighter style, replaced by the final line */
/**
 * What one side said that is not in a final line yet (one per track, replaced each time; text empty: nothing).
 * words: the same on meeting time, so a final line that arrives can take its own words away at once.
 */
export type TranscriptPartial = { meetingId: string; track: 'me' | 'them'; startMs: number; text: string; words?: LiveWord[] }

/** What the small card at the top right of the screen shows */
export type PromptView =
  | { kind: 'reminder'; key: string; title: string; start: number; end: number }
  | { kind: 'start'; key: string; app: string | null; /** the event's title; empty when there is none */ title: string }
  | { kind: 'stop'; meetingId: string; title: string }
export type PromptAction = 'join-record' | 'take-notes' | 'close' | 'stop' | 'keep-going'

/** A microphone on this Mac: its Core Audio UID, its name, and whether the Mac uses it now (Auto records with that one) */
export type MicDevice = { id: string; name: string; isDefault: boolean }
/** The mic picker: the mics, the chosen one (null: Auto), the name in use, and the default's name for Auto */
export type MicsView = { devices: MicDevice[]; choice: string | null; using: string | null; defaultName: string | null }

/** What the recording widget shows: recording (time, hints) or the card after stopping */
export type MicState = 'on' | 'muting' | 'off' | 'unmuting' | 'still-off' | 'unconfirmed' | 'restoring-off'
export const micIsOff = (state?: MicState) => state === 'off' || state === 'still-off' || state === 'unmuting' || state === 'restoring-off'
export const micPendingAction = (state?: MicState) => state === 'restoring-off' ? 'muting' : state === 'muting' || state === 'unmuting' ? state : undefined

export type WidgetView = {
  transcriptionManual?: boolean; transcriptionDeferred?: boolean
  micState?: MicState
  kind: 'recording' | 'captured'
  paused?: true
  meetingId: string
  title: string
  /** time recorded as of `at` (main's clock); the page counts on from there while recording */
  elapsedMs: number
  at: number
  note: { tone: 'hint' | 'hiccup'; text: string; /** which warning a hint is for */ code?: 'no-mic' | 'no-system-audio'; missingAudio?: ('mic' | 'systemAudio')[]; /** it has been shown long enough: the recorder may close, and shows it again when pointed at */ passed?: true } | null
  /** the recording stopped because the audio helper kept failing */
  crashed: boolean
  /** the recording stopped by itself because the call ended */
  callEnded?: true
}

/** One question about a meeting and its answer: waiting (for the model), answering (streaming), done, stopped (by the person), failed */
export type ChatTurn = { id: number; question: string; answer: string; status: 'waiting' | 'answering' | 'done' | 'stopped' | 'failed' }
export type ChatView = {
  meetingId: string; turns: ChatTurn[]
  /** a Mac with little memory is recording: answers wait for the meeting to end */
  waitsForMeeting: boolean
  /** the first run is still downloading the notes model: answers wait for it */
  waitsForModel: boolean
}

/** [n] in the answer. atMs is the transcript position (null: notes); older saved sources have no excerpt. */
export type LibrarySource = {
  n: number; meetingId: string; title: string; startedAt: number; atMs: number | null; excerpt?: string
  /** Actual chunk segments and the note's stable speaker order; absent on older saved answers. */
  transcript?: { lines: Array<{ text: string; track: 'me' | 'them'; speaker: string | null; startMs: number }>; speakers: string[] }
}

/** One question across meetings and its answer as it is written; sources: what [1], [2]… in the answer point to */
/** what an answer is doing before its first words: the model loading, searching meetings, or reading what it found */
export type AskStep = { kind: 'loading' | 'searching' | 'reading' | 'thinking'; title?: string; meetings?: number }
export type ConversationTurn = { id: number; question: string; answer: string; scope?: ContextTarget[]; status: ChatTurn['status']; sources: LibrarySource[]; step?: AskStep; askBeta?: boolean; startedAt?: number; steps?: import('./askAgent').AgentStep[] }
export type ConversationView = {
  askBeta?: boolean
  waitsForTranscript?: boolean
  id: string; title: string; chips: ContextTarget[]; draft: string; draftChips: ContextTarget[]; firstChips: ContextTarget[] | null; turns: ConversationTurn[]
  /** a Mac with little memory is recording: answers wait for the meeting to end */
  waitsForMeeting: boolean
  /** the first run is still downloading the notes model: answers wait for it */
  waitsForModel: boolean
}
/** a saved conversation in the Chat page's list */
export type ConversationSummary = { id: string; title: string; updatedAt: number; chips: ContextTarget[]; draft: string }

/** enabled: in Settings. clients: apps connected now. command: the program to give an AI app */
/** changes: AI apps may also change meetings, notes and a few settings (off unless turned on) */
export type McpStatus = { enabled: boolean; changes: boolean; clients: string[]; command: string }
/** A change Buddy's assistant proposes, through an AI-app tool for tasks and notes: the person applies or rejects it */
/** A change to a note open in the window, made by its editor: a task line's new words (its body, no box or anchor), or Markdown added under My notes or replacing them */
export type NoteEdit = { kind: 'line'; anchor: string; markdown: string } | { kind: 'append' | 'replace'; markdown: string }
/** done: made and saved; pending: made, its save still running; closed: the note isn't open; busy: open, nothing changed */
export type NoteEditResult = 'done' | 'pending' | 'closed' | 'busy'
export type ProposedChange = { id: string; tool: 'create_task' | 'update_task' | 'complete_task' | 'append_to_note'; args: Record<string, unknown>
  /** the task's words, or the note's title or day, when it was proposed */
  subject: string
  /** create_task's meeting or note, by its title */
  target?: string
  status: 'pending' | 'applying' | 'applied' | 'rejected' | 'failed'
  /** why applying failed, in the tool's words */
  error?: string
  createdAt: number }
/** Settings → Connections → Local API (main/api): error says why it isn't running while turned on */
/** A folder's Smart Workspace: calendars whose meetings land in it, its summary template, agent instructions and webhook */
export type WorkspaceConfig = { calendarIds: string[]; defaultTemplateId?: string; agentMd?: string; webhookUrl?: string; autoAssign: boolean }
export type TaskKind = 'action' | 'follow-up' | 'decision'
/** A task from a summary's "Next steps" / "- [ ]" lines (source 'summary') or made by hand ('manual'); meetingId null for a standalone task */
export type MeetingTask = { id: string; meetingId: string | null; text: string; owner: string | null; email: string | null; dueDate: string | null; kind: TaskKind
  /** note: a "- [ ]" line someone typed (My notes, a note, a day) */
  done: boolean; reminderId: string | null; source: 'summary' | 'manual' | 'note'; createdAt: number; updatedAt: number
  /** when it was ticked; null while open */
  completedAt: number | null
  meetingTitle?: string; meetingStartedAt?: number
  /** the note it came from is a day's (Today), not a meeting */
  meetingKind?: 'meeting' | 'note' | 'day'
  /** the hidden id of its line, and which side of the note the line is on */
  anchor?: string; side?: NoteSide
  /** when it is due: a day alone is that day's local noon (hasDueTime off) */
  dueAt?: number; hasDueTime?: true
  priority?: TaskPriority
  body?: string
  /** marked as waiting on someone else, since then */
  waitingSince?: number
  /** starred: on the Favorites page */
  favoritedAt?: number
  /** in the Trash since then (only tasks:trashed lists these) */
  trashedAt?: number
  /** timeblocking: minutes it should take; the block it is planned in (UTC ms) and that block's IANA zone */
  estimatedMinutes?: number; scheduledStart?: number; scheduledEnd?: number; scheduledTz?: string
  /** the Google Calendar event mirroring its block ("Busy", extendedProperties.private.meetingBuddyTaskId = id) */
  googleEventId?: string; googleCalendarId?: string
  /** a team task (teamSync): proposed to this person by assignedBy (a server user id), then accepted or declined */
  assignmentStatus?: 'proposed' | 'accepted' | 'declined'; assignedBy?: string
  /** the steps of a multi-step task, in order (none: left out) */
  subtasks?: Subtask[]
  /** where it was said: the transcript's own words, who said them, and when (ms from the recording's start) to jump to */
  sourceQuote?: string; sourceSpeaker?: string; sourceTsMs?: number
  /** Eisenhower matrix (do_first: urgent and important; schedule: important; delegate: urgent; backlog: neither), and why in a few words */
  urgency?: TaskUrgency; urgencyReason?: string }
/** tasks.schedule: the block, in UTC ms; syncToGoogle: mirror it as a "Busy" event (calendarId: the primary one when left out) */
export type TaskScheduleInput = { start: number; end: number; tz?: string; syncToGoogle?: boolean; calendarId?: string }
/**
 * tasks.schedule / tasks.unschedule. task: as saved here (null: no such task or a bad block, nothing saved).
 * google: what happened in Google Calendar; the local change stands even when it is 'failed' (error says why)
 */
export type TaskScheduleResult = { task: MeetingTask | null
  google: 'synced' | 'removed' | 'skipped' | 'not-connected' | 'read-only' | 'failed'; error?: string }
/** One stretch of tracked time. timer: started and stopped by hand; meeting: a recording, made when it stops. endedAt null: running */
export type TimeEntry = { id: string; taskId: string | null; meetingId: string | null; workspaceId: string | null; label: string | null
  startedAt: number; endedAt: number | null; source: 'timer' | 'meeting'; note: string | null; createdAt: number; updatedAt: number }
/** the running timer; idleSince: the Mac went idle, asleep or quiet since then (stop with trimIdle to end it there) */
export type ActiveTimer = TimeEntry & { idleSince?: number }
export type TimeTotals = { plannedMinutes: number; trackedMinutes: number; timerMinutes: number; meetingMinutes: number }
/** Plan vs. actual between from and to (UTC ms). day: local "YYYY-MM-DD". workspaceId null: in no workspace */
export type TimeSummary = TimeTotals & { from: number; to: number
  byDay: Array<TimeTotals & { day: string }>
  byWorkspace: Array<TimeTotals & { workspaceId: string | null; name: string | null }>
  byTask: Array<TimeTotals & { taskId: string; text: string; estimatedMinutes: number | null }> }
export type TimeListFilter = { from?: number; to?: number; taskId?: string; workspaceId?: string }
/** Team sync (main/teamSync): a self-hosted or hosted Meeting Buddy server, off until a person connects one */
export type TeamRole = 'admin' | 'editor' | 'viewer'
export type TeamScope = 'meetings:read' | 'meetings:write' | 'tasks:read' | 'tasks:write' | 'time:read'
/** GET /v1/server/info: what the server offers, read before any team feature is shown */
export type TeamServerInfo = { app: string; version: string; mode: 'hosted' | 'self-hosted'
  features: { teamFolders: boolean; googleCalendar: boolean; recordingLeases: boolean; audioStorage: boolean; agentApi: boolean
    /** the Co-Worker bot (server/src/routes/coworker.ts); absent on servers from before it */
    coworker?: boolean }
  auth: { pkce: boolean; providers: string[] } }
/** the server's capability flags, as GET /v1/server/info sends them */
export type ServerCapabilities = TeamServerInfo['features']
/** the Co-Worker bot in a Google Meet call (main/teamSync/coworker.ts, server/src/routes/coworker.ts) */
export type CoworkerSessionStatus = 'joining' | 'needs_login' | 'awaiting_admit' | 'active' | 'awaiting_approval' | 'paused' | 'stopping' | 'stopped' | 'error'
export type CoworkerStatus = CoworkerSessionStatus
/** a Freefall safety-gate action waiting for a person's yes or no (only while status is awaiting_approval) */
export type CoworkerApproval = { id: string; action: string; reason: string; risk: 'low' | 'medium' | 'high'; requestedAt: string }
export type CoworkerActivity = { id: string; at: string; kind: string; text: string }
export type CoworkerArtifact = { id: string; sessionId: string; fileName: string; mimeType: string | null; sizeBytes: number | null; createdAt: string; title?: string | null }
/** previewUrl: the bot's desktop live (noVNC), when the server offers one */
export type CoworkerSession = { id: string; meetingId: string | null; meetUrl: string; title: string | null; status: CoworkerSessionStatus; screenSharing: boolean
  previewUrl?: string | null; error?: string | null; createdAt: string; updatedAt: string; activity?: CoworkerActivity[]; artifacts?: CoworkerArtifact[]
  pendingApproval?: CoworkerApproval | null }
/** available only with all three: the beta switch on, a connected team (session and org) and a server with features.coworker */
export type CoworkerAvailability = { enabled: boolean; serverSupported: boolean; connected: boolean; available: boolean }
export type CoworkerTranscriptChunk = { text: string; speaker?: string; tsMs?: number }
/** what coworker:changed carries: the server's live events, passed on while the beta is on */
export type CoworkerEvent = { type: 'coworker.updated'; session: CoworkerSession } | { type: 'coworker.artifact'; sessionId: string; artifact: CoworkerArtifact }
export type TeamOrg = { id: string; name: string; slug: string; createdAt: string; role?: TeamRole }
/** a folder on the server as the signed-in person sees it (myRole) */
export type TeamFolder = { id: string; orgId: string; name: string; icon: string | null; color: string | null; isShared: boolean; audioSyncEnabled: boolean
  audioRetentionDays: number; myRole: TeamRole; createdAt: string; updatedAt: string; deletedAt: string | null }
export type TeamFolderMember = { folderId: string; userId: string; role: TeamRole; addedAt: string; email?: string; name?: string }
/** a recording lease: holderName is recording this calendar occurrence (keyed by iCal UID and its start, ISO UTC) until expiresAt */
export type TeamLeaseKey = { icalUid: string; recurrenceStartUtc: string }
export type TeamLease = TeamLeaseKey & { orgId: string; meetingId: string | null; holderUserId: string; holderName: string; expiresAt: string; updatedAt: string }
/** a personal access token for agents; its secret is only ever in createToken's answer */
export type TeamToken = { id: string; orgId: string; userId: string; name: string; scopes: TeamScope[]; expiresAt: string | null; lastUsedAt: string | null
  revokedAt: string | null; createdAt: string }
/**
 * connected: signed in to serverUrl (a session sealed in the keychain); orgId: the team this Mac syncs with (null: choose
 * or create one). pending: local changes waiting to go up; quarantined: ones the server refused (they stay on this Mac).
 * live: the event stream is open. error: the last thing that went wrong, as a code (unauthorized, network, no_keychain, …)
 */
export type TeamStatus = { connected: boolean; serverUrl: string | null; server: TeamServerInfo | null
  user: { id: string; email: string; name: string } | null; orgs: TeamOrg[]; orgId: string | null
  syncing: boolean; signingIn: boolean; live: boolean; lastSyncedAt: number | null; pending: number; quarantined: number; error: string | null }
/** what team:changed carries: the status, or a server event as applied here */
export type TeamEvent = { type: 'status'; status: TeamStatus }
  | { type: 'task.updated' | 'task.proposed'; taskId: string; task: MeetingTask | null }
  | { type: 'meeting.updated'; meetingId: string }
  | { type: 'conflict'; noteId: string; title: string }
  /** a recording started here while a teammate already records the same calendar occurrence: it records here all the same */
  | { type: 'lease.busy'; meetingId: string; holder: { userId: string; name: string; meetingId: string | null; expiresAt: string } }
export type TeamResult<T> = { ok: true; value: T } | { ok: false; error: string }
/** Settings › Calendars › Google Calendar; tokens never leave the main process */
export type GoogleCalendarStatus = { connected: boolean; email?: string; hasClientId: boolean; writeEnabled: boolean
  lastSyncAt?: number; lastError?: string; calendarsCount: number; syncing?: boolean }
/** What can be starred; a note is a meeting row of its own kind */
/** Settings › Analytics (main/analytics.ts); ms: recorded time. talk: who spoke, by the transcript's lines */
export type Analytics = { from: number; to: number; meetings: number; ms: number; withoutNotes: number
  weeks: Array<{ start: number; meetings: number; ms: number }>
  folders: Array<{ id: string; name: string; meetings: number; ms: number }>
  people: Array<{ name: string; email: string | null; meetings: number; ms: number }>
  talk: { meMs: number; themMs: number }
  /** created and done in the weeks shown; dueDone: done ones that had a due date, onTime: of those, done by then */
  tasks: { created: number; done: number; dueDone: number; onTime: number } }
/** a Markdown file read for the import's preview; id: what import:markdown takes back. too-big files are listed, never imported */
/** duplicate: a note with this title and these notes is there already. error: too big for a note, or no UTF-8 text */
export type MarkdownImportFile = { id: string; name: string; title: string; preview: string; tasks: number; duplicate?: true; error?: 'too-big' | 'not-text' }
export type FavoriteKind = 'meeting' | 'task' | 'person'
/** A starred thing on the Favorites page. at: a meeting's start, a task's due date (else when made), when a person was last met */
export type Favorite = { kind: 'meeting' | 'note' | 'task' | 'person'; id: string; title: string; at: number; favoritedAt: number; titleSource?: 'generic'; dayKey?: string }
/** 1 high, 2 medium, 3 low; none is 0 (left out) */
/** a meeting, note or day whose notes mention something */
export type Backlink = { id: string; title: string; kind: 'meeting' | 'note' | 'day'; startedAt: number; dayKey?: string; titleSource?: 'generic'; preview?: string }
/** what typing @ offers in a note */
export type LinkSuggestion = { kind: 'meeting' | 'note' | 'person'; id: string; title: string; detail?: string; at?: number; titleSource?: 'generic'; preview?: string }
/** someone met: an attendee (by the search's identity) or a task's owner with an address; no email, no page of their own */
/** source: where the person comes from (a contact synced from the Mac or a CRM, else a meeting); externalUrl: their CRM record */
export type PersonCard = { email: string | null; name: string; company: string | null; role: string | null; domain: string | null; meetings: number; openTasks: number
  source?: ContactSource; externalUrl?: string | null }
export type PersonView = { email: string; name: string; company: string | null; role: string | null; phone: string | null; notes: string; domain: string | null; favoritedAt?: number
  source?: ContactSource; externalUrl?: string | null
  meetings: Array<{ id: string; title: string; startedAt: number; kind: 'meeting' | 'note' | 'day' }>; tasks: MeetingTask[] }
/** a person's own fields (people:update); blank clears */
export type PersonPatch = { company?: string | null; role?: string | null; phone?: string | null; notes?: string | null }
export type TaskPriority = 1 | 2 | 3
/** Which tasks to list: due from (inclusive) to (exclusive); priority 0 is none; person: an owner's name or address */
export type TaskFilter = { meetingId?: string; done?: boolean; from?: number; to?: number; priority?: TaskPriority | 0; folderId?: string; person?: string }
/** What a task can be changed to (tasks:update); null clears */
export type TaskPatch = { priority?: TaskPriority | 0; dueAt?: number | null; hasDueTime?: boolean; text?: string; body?: string | null; waiting?: boolean }
export type TimelineKind = 'milestone' | 'decision' | 'follow-up' | 'event'
/** A line of a summary's "## Timeline", with its meeting */
export type TimelineEntry = { id: string; meetingId: string; label: string; detail: string | null; kind: TimelineKind; atText: string | null; createdAt: number
  meetingTitle: string; meetingStartedAt: number; folders: Array<{ id: string; name: string }> }
export type ReminderResult = { ok: boolean; reminderId?: string; listName: string; error?: string }
export type EmailDraft = { to: string | null; subject: string; body: string; mailtoUrl: string }
export type WebhookDelivery = { ok: boolean; at: number; url?: string; status?: number; error?: string; event?: string }
export type WebhookSettings = { url: string; hasSecret: boolean; lastDelivery: WebhookDelivery | null }
export type MeetingAttachment = { id: string; meetingId: string; name: string; kind: 'md' | 'txt' | 'pdf' | 'json' | 'csv' | 'text'; path: string | null; textExcerpt: string; createdAt: number }
export type OtterStatus = { installed: boolean; appPath: string | null; devRepo: string | null }
/** Today: calendar events, meetings recorded that day, open tasks, and past meetings with the same people (pre-meeting briefs) */
export type TodayBrief = {
  date: string
  events: Array<{ id: string; title: string; start: number; end: number; url: string | null; attendees: Person[]; noteId: string | null } & EventMeta>
  meetings: Array<Pick<Meeting, 'id' | 'title' | 'startedAt' | 'endedAt' | 'state' | 'attendees'>>
  openTasks: MeetingTask[]
  /** open tasks due on the day */
  dueTasks: MeetingTask[]
  /** open tasks due on days before today, oldest day first (only for today) */
  overdueByDay: Array<{ day: string; tasks: MeetingTask[] }>
  /** by event id: earlier meetings that shared an attendee (email, else name), newest first */
  pastByAttendee: Record<string, Array<{ meetingId: string; title: string; startedAt: number; preview: string; sharedWith: string[] }>>
}
export type LocalApiStatus = { enabled: boolean; allowWrites: boolean; port: number; baseUrl: string; token: string; running: boolean; error?: 'port-in-use' | 'failed' }
/** Settings → Updates. available: this build updates itself (not in development or a preview); next: the version found */
export type UpdateStatus = { version: string; available: boolean; on: boolean; state: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'error'; next?: string; dismissed?: boolean
  /** while downloading: 0–100 */
  downloadPercent?: number
  /** the same 0–100 as downloadPercent (both set together) */
  progress?: number
  /** a direct install (installDirect), while state is 'downloading': downloading, then checking the file, then handing over to the installer, then quitting to reopen */
  phase?: 'downloading' | 'verifying' | 'installing' | 'restarting'
  /** after an error: what went wrong, in words for the person (updates.ts describeError) */
  errorMessage?: string
  /** a newer version (next) installUpdate can download and put in place directly (macOS builds Squirrel can't update) */
  directDownloadUrl?: string
  /** the release's notes, as the server or GitHub gave them (Markdown) */
  releaseNotes?: string
  /** where next was found: the connected team server, GitHub Releases, or electron-updater (Squirrel) */
  source?: 'server' | 'github' | 'squirrel' }

export type DirectInstallResult = { ok: true } | { ok: false; error: 'unsupported' | 'recording' | 'nothing-new' | 'download-failed' | 'checksum' | 'bundle' | 'failed'; message?: string }
/** Phase 6 switches (Settings → General and Notifications) */
export type AlwaysThere = { menuPanel: boolean; panelShortcut: boolean; dueTaskNotifications: boolean; dailyBriefing: boolean; dailyBriefingTime: string; dockBadge: boolean }
/** the panel's Now tab: the recording on now */
export type PanelNow = { id: string; title: string; startedAt: number; elapsedMs: number; paused: boolean; eventStart: number | null; eventEnd: number | null
  lines: Array<{ speaker: string | null; track: 'me' | 'them'; text: string; startMs: number }> }

/** Apple Reminders sync, both ways (main/reminders). pulled: tasks whose words, date or priority came from Reminders */
export type RemindersSyncResult = { created: number; updated: number; removed: number; imported: number; ticked: number; pulled: number; binned: number }
/** supported: a Mac; lastError: why the last sync failed (null: it worked); last: what the last sync in this session did */
export type RemindersStatus = { supported: boolean; enabled: boolean; listName: string; lastSyncAt: number | null; lastError: string | null; syncing: boolean; last?: RemindersSyncResult }
export type RemindersLists = { ok: true; lists: string[] } | { ok: false; error: string; denied?: true }

/** Contacts (main/contacts): where a person on the People page comes from */
export type ContactSource = 'macos' | 'hubspot' | 'attio' | 'meeting'
export type CrmProvider = 'none' | 'hubspot' | 'attio'
/** The token is never sent to the window: connected says there is one. count: people the last sync brought */
export type ContactsStatus = {
  mac: { supported: boolean; lastSyncAt: number | null; count: number; lastError: string | null; permissionDenied: boolean }
  crm: { provider: CrmProvider; connected: boolean; lastSyncAt: number | null; count: number; lastError: string | null }
  syncing: boolean
}
/** imported: new people; updated: people known before; skipped: contacts without an email address */
export type ContactsSyncResult = { ok: true; imported: number; updated: number; skipped: number } | { ok: false; error: string; permissionDenied?: true }
export type CrmPushResult = { ok: true; pushed: number } | { ok: false; error: string }
