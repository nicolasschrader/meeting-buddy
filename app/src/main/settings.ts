import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { betaOn } from '../shared/beta'
import { isLocale } from '../shared/i18n'
import { spokenOf, type Spoken } from '../shared/spoken'
import { isRecordingIndicator, type AgentProviderConfig, type AgentProviderId, type NotesProvider, type RecordingIndicator, type TranscriptionTiming, type SummaryTiming } from '../shared/types'
import type { MeetingReminders } from '../shared/preCall'
import { cleanSidebarPatch, sidebarOrderOf, sidebarVisibilityOf, type SidebarNavId, type SidebarVisibility } from '../shared/sidebar'

/** theme: light or dark regardless of the system; follows the system when left out. language: the interface's, the computer's when left out */
export type Settings = { theme?: 'light' | 'dark'; language?: string; /** what the person is called in their meetings; their Mac's full name when left out */ myName?: string
  /** the first-run questions were shown (answered or put off): never asked again */
  welcomed?: boolean
  /** Only a new profile gets this marker; it survives permission restarts until onboarding finishes or a reminder choice is made. */
  reminderOnboarding?: 'pending' | 'notifications'
  /** the one-time note that ⌘1 … ⌘9 moved: due on a profile in use before that update, seen once shown or on a new one */
  shortcutsHint?: 'due' | 'seen'
  /** Windows and Linux: private calendar addresses (iCal), sealed with the system's keychain where it has one (calendarLink) */
  calendarLinks?: Array<{ id: string; name: string; host: string; url: string }>
  granolaPromptHidden?: boolean
  /** Ciphertext from Electron safeStorage. Never returned to the renderer. */
  granolaKey?: string
  granolaConnection?: string
  /** An unfinished connected import. Zero means it can resume immediately. */
  granolaResumeAt?: number
  /** the intro screens were read or skipped (kept apart, so a restart halfway through goes on with the permissions) */
  introSeen?: boolean
  /** The optional bigger notes model stays off until explicitly downloaded again. */
  notesUpgradeSkipped?: boolean
  /** no screen sets this: "whisper" turns Parakeet off and transcribes as before it existed (also YOGURT_ASR=whisper) */
  asr?: string
  /** a meeting was in a language Parakeet doesn't cover: the bigger whisper for this computer is kept (and fetched where it is missing) */
  asrWhisperWanted?: boolean
  /** meetings the small whisper read while the bigger one was still downloading: read again from their recordings once it is in (asr/reread.ts) */
  asrReread?: string[]
  /** Windows and Linux: the notes engine found the graphics card with Vulkan, not its default (CUDA) build (#32) */
  notesGpuBackend?: 'vulkan'
  /** Windows and Linux: the most layers this notes model may put on the graphics card, after it ran out of memory with more (#165); 0: the processor */
  notesGpuLayers?: { model: string; layers: number }
  /** home's Finish setup was put away while these were missing; it comes back only when something else is */
  setupDismissed?: import('./permissions').PermissionKind[]
  /** opens when the Mac starts; off unless the person said yes */
  openAtLogin?: boolean
  /** the native menu bar icon; on unless turned off */
  showInMenuBar?: boolean
  /** Show a meeting title beside the icon or in its tooltip. Defaults on. */
  showNextMeeting?: boolean
  recordingIndicator?: RecordingIndicator
  /** The switch saved by earlier versions. */
  showRecordingPill?: boolean
  /** the Dock icon; on unless turned off */
  showInDock?: boolean
  /** a click on the menu bar icon opens the panel (menuPanel.ts); on unless turned off (off: the menu, as before) */
  menuPanel?: boolean
  /** ⌃⌥Space opens the panel from any app; off unless turned on */
  panelShortcut?: boolean
  /** a notification when a task falls due (dueNotifier.ts); on unless turned off */
  dueTaskNotifications?: boolean
  /** a notification with the day ahead at dailyBriefingTime ("08:30" when left out); off unless turned on */
  dailyBriefing?: boolean
  dailyBriefingTime?: string
  /** the Dock icon counts today's and overdue tasks; on unless turned off */
  dockBadge?: boolean
  /** Legacy notification registration fields; current access is read from macOS. */
  notificationsAsked?: boolean
  notificationsAskedFor?: string[]
  /** Accessibility was asked for once (the Mac's prompt shows only the first time; after it, only System Settings) */
  axAsked?: boolean
  /** AI apps on this Mac (Claude, Cursor, …) may read meetings through MCP; off unless the person turned it on */
  aiApps?: boolean
  /** those AI apps may also change meetings, notes and a few settings (never delete for good); off unless turned on */
  aiAppChanges?: boolean
  /** Settings › AI "Ask before applying changes" for Buddy's assistant: on unless false */
  aiConfirmChanges?: boolean
  /** the local REST API on 127.0.0.1 (api/server.ts); off unless turned on */
  localApi?: boolean
  /** it may also write summaries and notes; off unless turned on */
  localApiWrites?: boolean
  /** its port; 47821 when left out */
  localApiPort?: number
  /** its Bearer token, sealed with the system keychain (safeStorage). Never logged */
  localApiToken?: string
  /** a recording stops by itself when its call ends; on unless turned off (false: ask first) */
  stopWhenCallEnds?: boolean
  detectMeetingsAutomatically?: boolean
  meetingReminders?: MeetingReminders
  /** a quiet reminder to ask everyone before recording; on unless turned off */
  recordingReminder?: boolean
  liveTranscript?: boolean
  transcriptionTiming?: TranscriptionTiming
  summaryTiming?: SummaryTiming
  /** Backend for summaries and Ask: 'local' (llama.cpp), 'claude' (Claude Code SDK), 'codex' (Codex app-server), or 'off'. */
  notesProvider?: NotesProvider
  /** Per-agent settings (selected model, optional binary path) for external SDK agents. */
  agentProviders?: Partial<Record<AgentProviderId, AgentProviderConfig>>
  /** beta (shared/beta.ts): after a meeting the speakers are told apart by voice (voices/); off unless turned on */
  tellSpeakersApart?: boolean
  /** beta (liveChat/): the team chat beside a recording; off unless turned on, and then nothing of it runs */
  teamLiveChat?: boolean
  /** this install's own id in the live chat: random, made the first time it is used */
  teamChatDevice?: string
  /** the live chat's room of a note whose recording was taken over: ids only, the newest 200 */
  teamChatRooms?: Record<string, string>
  /** the live chat's rooms this Mac became host of, and its turn as host: ids and numbers only, the newest 20 */
  teamChatHosted?: Record<string, number>
  /** Beta Ask, off unless enabled in Settings. */
  /** Credit on copied summaries and saved Markdown; on unless turned off. */
  includeRecordingCredit?: boolean
  /** the transcript reads clean (no um, uh or stutters) on screen, in copies and exports; on unless turned off (Verbatim) */
  cleanTranscript?: boolean
  /** keep audio after its transcript and summary are saved; on unless turned off */
  keepRecordings?: boolean
  /** Only meetings ending after this opt-out may lose their audio automatically. */
  recordingsOffAt?: number
  /** the mic to record with (its Core Audio UID); Auto, the Mac's own input, when left out or not plugged in */
  mic?: string
  /** Calendars excluded from Yogurt's agenda and meeting detection. Others stay visible. */
  hiddenCalendarIds?: string[]
  /** People from the Mac's Contacts and a CRM (contacts/index.ts); the CRM token sealed with the system keychain, never sent to the window */
  contacts?: import('./contacts/index').ContactsSettings
  /** Apple Reminders sync (reminders/index.ts): off unless turned on; the list ("Meeting Buddy" when left out), when it last synced and why it last failed */
  appleReminders?: import('./reminders/index').RemindersSettings
  /** Google Calendar (googleCalendar/): its OAuth client, and the tokens sealed with the system keychain, never sent to the window */
  googleCalendar?: import('./googleCalendar/index').GoogleCalendarSettings
  /** a colour of the person's own for a calendar (calendar id → "#RRGGBB"); the calendar's own when left out */
  calendarColors?: Record<string, string>
  /** the Tasks page's saved views, as tabs */
  taskViews?: import('../shared/taskViews').SavedTaskView[]
  /** Hide events without a call link; off unless enabled. */
  hideEventsWithoutCallLink?: boolean
  /** the city Today shows the weather of (weather.ts, Open-Meteo); empty or left out: no weather, nothing asked */
  weatherCity?: string
  /** names, products and acronyms to spell right in transcripts and notes (shared/jargon.ts) */
  jargon?: string[]
  /** Settings → Dictation: off until turned on; the shortcut as an Electron accelerator (shared/dictation.ts) */
  dictation?: { on?: boolean; shortcut?: string; pasteDeferred?: boolean; playSounds?: boolean; pasteAutomatically?: boolean; restoreClipboard?: boolean }
  /** the language people speak in meetings: English only unless 'multi' or another language's code (shared/spoken.ts) */
  spoken?: Spoken
  /** the default for newly written summaries; the meeting's language when left out */
  summaryLanguage?: string
  /** a copy of each meeting goes to autoExportFolder as Markdown (autoExport.ts); off unless turned on */
  autoExport?: boolean
  autoExportFolder?: string
  /** the folder whose "Save earlier meetings" was answered: asked again only for a new folder */
  autoExportAsked?: string
  /** each meeting's recording goes to the folder too, next to its Markdown; off unless turned on */
  autoExportAudio?: boolean
  /** new versions download by themselves; on unless turned off */
  autoUpdate?: boolean
  /** when the updater last fetched latest*.yml (ms): checks happen about once a day (updates.ts) */
  lastUpdateCheck?: number
  /** the person's own summary templates (shared/templates.ts); built-ins are never stored */
  summaryTemplates?: import('../shared/templates').SummaryTemplate[]
  /** the template used when neither the meeting nor its workspace picks one; 'standard' when left out */
  defaultTemplateId?: string
  /** the global outgoing webhook (webhooks.ts); off when left out */
  webhookUrl?: string
  /** its HMAC secret, sealed with the system keychain (safeStorage). Never logged or sent to the window */
  webhookSecret?: string
  /** the sidebar pages shown or hidden by the person; only their own choices, over DEFAULT_SIDEBAR_VISIBILITY (sidebarVisibilityOf) */
  visibleSidebarItems?: Partial<SidebarVisibility>
  /** the sidebar pages in the person's order; read through sidebarOrderOf, so a stale list still has every page */
  sidebarOrder?: SidebarNavId[] }

/** A missing welcome flag is not a fresh install; a profile with either settings or notes is already in use. */
export const profileInUse = (file: string) => existsSync(file) || existsSync(join(dirname(file), 'yogurt.db'))
export function beginReminderOnboarding(file: string): void {
  if (!profileInUse(file)) updateSettings(file, { reminderOnboarding: 'pending' })
}
/** decided at launch, before anything writes the profile: whether it was in use before the shortcuts moved */
export function beginShortcutsHint(file: string, inUse: boolean): void {
  if (!loadSettings(file).shortcutsHint) updateSettings(file, { shortcutsHint: inUse ? 'due' : 'seen' })
}

/** "English only" unless Multi-language or another language was picked */
export const spokenSetting = (s: Settings): Spoken => spokenOf(s.spoken)

export const transcriptionTimingSetting = (s: Settings): TranscriptionTiming =>
  s.transcriptionTiming === 'manual' || s.transcriptionTiming === 'after-call' || s.transcriptionTiming === 'live' ? s.transcriptionTiming : s.liveTranscript === false ? 'after-call' : 'live'
export const summaryTimingSetting = (s: Settings): SummaryTiming => s.summaryTiming === 'manual' ? 'manual' : 'after-call'
export const isNotesProvider = (v: unknown): v is NotesProvider => v === 'local' || v === 'claude' || v === 'codex' || v === 'off'
export const notesProviderSetting = (s: Settings): NotesProvider => isNotesProvider(s.notesProvider) ? s.notesProvider : 'local'
export const localLlmEnabled = (s: Settings): boolean => notesProviderSetting(s) === 'local'
export const agentConfigSetting = (s: Settings, provider: AgentProviderId): AgentProviderConfig => {
  const raw = s.agentProviders?.[provider]
  return {
    ...(typeof raw?.model === 'string' && raw.model.trim() ? { model: raw.model.trim() } : {}),
    ...(typeof raw?.binaryPath === 'string' && raw.binaryPath.trim() ? { binaryPath: raw.binaryPath.trim() } : {}),
  }
}

export const summaryLanguageSetting = (s: Settings): string => isLocale(s.summaryLanguage) ? s.summaryLanguage : ''

/** "Stop recording when the call ends": on by default */
export const stopsWhenCallEnds = (s: Settings): boolean => s.stopWhenCallEnds !== false
export const meetingRemindersSetting = (s: Settings): MeetingReminders =>
  s.meetingReminders === 'off' || s.meetingReminders === 'on-call' || s.meetingReminders === 'before-calendar'
    ? s.meetingReminders : s.detectMeetingsAutomatically === false ? 'off' : 'on-call'
export const detectsMeetings = (s: Settings): boolean => meetingRemindersSetting(s) !== 'off'
export const readsClean = (s: Settings): boolean => s.cleanTranscript !== false
export const includesRecordingCredit = (s: Settings): boolean => s.includeRecordingCredit !== false
/** "Tell speakers apart", in Settings → Beta: off unless the person turned it on */
export const tellsSpeakersApart = (s: Settings): boolean => betaOn(s, 'tellSpeakersApart')
export const recordingReminderOn = (s: Settings): boolean => s.recordingReminder !== false
/** Phase 6's switches as the person sees them: the panel, due-task notifications and the badge on, the briefing off */
export const alwaysThereSettings = (s: Settings) => ({ menuPanel: s.menuPanel !== false, panelShortcut: s.panelShortcut === true,
  dueTaskNotifications: s.dueTaskNotifications !== false, dailyBriefing: s.dailyBriefing === true,
  dailyBriefingTime: typeof s.dailyBriefingTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.dailyBriefingTime) ? s.dailyBriefingTime : '08:30', dockBadge: s.dockBadge !== false })
/** Old recordings stay, even if their summaries are saved or rewritten after opting out. */
export const keepsRecording = (s: Settings, endedAt: number | null): boolean =>
  s.keepRecordings !== false || typeof s.recordingsOffAt !== 'number' || !Number.isFinite(s.recordingsOffAt) || endedAt == null || endedAt <= s.recordingsOffAt

export const teamLiveChatOn = (s: Settings): boolean => s.teamLiveChat === true
const chatRooms = (s: Settings) => Object.entries(s.teamChatRooms && typeof s.teamChatRooms === 'object' ? s.teamChatRooms : {}).filter(([, v]) => typeof v === 'string')
export const chatRoomOf = (s: Settings, meetingId: string): string | null => chatRooms(s).find(([k]) => k === meetingId)?.[1] ?? null
export const withChatRoom = (s: Settings, meetingId: string, roomId: string): Record<string, string> =>
  Object.fromEntries([...chatRooms(s).filter(([k]) => k !== meetingId), [meetingId, roomId]].slice(-200))
const chatHosted = (s: Settings) => Object.entries(s.teamChatHosted && typeof s.teamChatHosted === 'object' ? s.teamChatHosted : {}).filter(([, v]) => Number.isInteger(v))
export const chatHostedHere = (s: Settings, roomId: string): number | null => chatHosted(s).find(([k]) => k === roomId)?.[1] ?? null
export const withChatHosted = (s: Settings, roomId: string, epoch: number): Record<string, number> =>
  Object.fromEntries([...chatHosted(s).filter(([k]) => k !== roomId), [roomId, epoch]].slice(-20))
export const autoUpdateOn = (s: Settings): boolean => s.autoUpdate !== false
/** the weather's city as typed, at most 100 characters; '' when none */
export const weatherCitySetting = (s: Settings): string => (typeof s.weatherCity === 'string' ? s.weatherCity.trim().slice(0, 100) : '')

/** which sidebar pages show: the person's choices over the defaults */
export const sidebarVisibilitySetting = (s: Settings): SidebarVisibility => sidebarVisibilityOf(s.visibleSidebarItems)
/** shows or hides sidebar pages; only known pages with true or false change. Gives back the whole set */
export function setSidebarVisibility(file: string, patch: unknown): SidebarVisibility {
  const clean = cleanSidebarPatch(patch)
  const s = loadSettings(file)
  if (!clean) return sidebarVisibilitySetting(s)
  const saved = { ...(s.visibleSidebarItems && typeof s.visibleSidebarItems === 'object' ? s.visibleSidebarItems : {}), ...clean }
  return sidebarVisibilitySetting(updateSettings(file, { visibleSidebarItems: saved }))
}

/** the sidebar pages in the person's order (default SIDEBAR_ITEMS) */
export const sidebarOrderSetting = (s: Settings): SidebarNavId[] => sidebarOrderOf(s.sidebarOrder)
/** saves an order: unknown and repeated ids dropped, missing pages appended. Gives back the saved order */
export function setSidebarOrder(file: string, order: unknown): SidebarNavId[] {
  const clean = sidebarOrderOf(order)
  updateSettings(file, { sidebarOrder: clean })
  return clean
}

/** The Dock icon and the menu bar icon, as the person sees them: at least one stays visible, so the app always has an entry point. */
export type Visibility = { showInMenuBar: boolean; showInDock: boolean; recordingIndicator: RecordingIndicator }
/** Restore the Dock if both entry points are hidden. A Mac needs its menu bar indicator to turn the background control off. */
export function visibilityOf(s: Settings, os: string = process.platform): Visibility {
  const showInMenuBar = s.showInMenuBar !== false
  const choice = isRecordingIndicator(s.recordingIndicator) ? s.recordingIndicator : s.showRecordingPill === false ? 'off' : 'pill'
  const unavailable = (choice === 'off' && os === 'darwin' && !showInMenuBar) || (choice === 'notch' && os !== 'darwin')
  return { showInMenuBar, showInDock: !showInMenuBar || s.showInDock !== false, recordingIndicator: unavailable ? 'pill' : choice }
}

/** Upgrade the old switch and repair conflicting icon settings in one atomic write. */
export function migrateVisibility(file: string, s: Settings, os: string): Visibility {
  const visible = visibilityOf(s, os)
  if (s.showRecordingPill !== undefined || (s.recordingIndicator && s.recordingIndicator !== visible.recordingIndicator) || (visible.showInDock && s.showInDock === false)) {
    updateSettings(file, { showRecordingPill: undefined, recordingIndicator: visible.recordingIndicator === 'pill' ? undefined : visible.recordingIndicator,
      ...(visible.showInDock && { showInDock: undefined }) })
  }
  return visible
}

export function loadSettings(path: string): Settings {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {} } catch { return {} }
}
export function saveSettings(path: string, s: Settings) {
  // write-then-rename so a crash mid-save never leaves a half-written file
  writeFileSync(path + '.tmp', JSON.stringify(s, null, 2))
  renameSync(path + '.tmp', path)
}

/** Merge a patch into the saved settings; undefined values remove a key. */
export function updateSettings(path: string, patch: Partial<Settings>): Settings {
  const next = { ...loadSettings(path), ...patch }
  saveSettings(path, next)
  return next
}

/** The language picked in Settings; the computer's when none (or one Yogurt no longer has) */
export const localeOf = (s: Settings, system: string): string => (isLocale(s.language) ? s.language : system)
