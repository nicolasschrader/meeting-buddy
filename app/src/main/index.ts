import { stripAnchors } from '../shared/markdown'
import { APP_SCHEME, plainMentions } from '../shared/links'
import { createDeepLinks, deepLinkIn } from './deepLink'
import { hookLinks } from './linksIpc'
import { watchDisplayNotch } from './displayNotch'
import type { DisplayNotch } from '../shared/widgetMorph'
import { createPreCall, preCallIneligible } from './preCall'
import { createPreCallLog } from './preCallLog'
import { createPreCallPresence } from './preCallPresence'
import { createModelStorage, modelsInUse } from './models'
import { importPhoneRecording } from './companion/phoneImport'
import { loadWindowState, placeWindow, saveWindowState } from './windowState'
import { trustSystemCertificates } from './systemCerts'
import { createSavedTranscriptions } from './savedTranscription'
import { transcriptionBusy } from '../shared/transcription'
import { localeTag } from '../shared/dates'
import { hookAudioUploads } from './audioUploadIpc'
import { uploadedAudio } from './audioUpload'
import { hookRendererErrors } from './rendererErrors'
import { hookSearch } from './searchIpc'
import { searchThread } from './searchThread'
import { resolvePeople } from './people'
import { createRangeCache } from './calendarRange'
import { createFolderSuggestions } from './folderSuggestions'
import { speakerColor } from '../shared/speakerColors'
import { createNotificationPermission } from './notificationPermission'
import { createRecordingReminder } from './recordingReminder'
import { closeAction, keepMainWindow } from './mainWindow'
import { setDockVisible } from './dock'
import { titleBarOverlay, windowChrome } from './windowChrome'
import { x11Relaunch } from './display'
import { canonicalRoute, isAppRoute } from '../shared/routes'
import { accelerator } from '../shared/shortcuts'
import { formatElapsed } from '../shared/wave'
import { createMenuPanel } from './menuPanel'
import { createDueNotifier, type DueMemory, type DueNotice } from './dueNotifier'
import { resumesNote } from '../shared/agendaNote'
import { relaunchOptions, stripAppImageEnv } from './relaunch'
import { capabilities, micListHelper, platformOf, supportedKinds } from '../shared/platform'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, net, Notification, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, session, shell, systemPreferences } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isFake, modelsFolder, userDataDir } from './paths'
import { ensureDesktopEntry } from './linuxDesktopEntry'
import { logToFile } from './log'
import { agentConfigSetting, alwaysThereSettings, beginReminderOnboarding, beginShortcutsHint, profileInUse, localLlmEnabled, meetingRemindersSetting, detectsMeetings, includesRecordingCredit, notesProviderSetting, readsClean, tellsSpeakersApart, loadSettings, localeOf, keepsRecording, recordingReminderOn, spokenSetting, stopsWhenCallEnds, teamLiveChatOn, chatHostedHere, chatRoomOf, withChatHosted, withChatRoom, updateSettings, migrateVisibility, visibilityOf, summaryLanguageSetting, weatherCitySetting } from './settings'
import { CALL_GONE_MS, micPids, useCallApps, watchEveryMs, type MicApp } from './detect'
import { systemLocale } from './locale'
import { onLanguage, setLanguage, t } from '../shared/i18n'
import bundledCatalog from '../../../catalog/catalog.json'
import licenses from '../../../catalog/licenses.json'
import { loadCatalog } from './catalog'
import { readSysInfo, toHardware, type GpuProbe } from './hardware'
import { downloadDeps } from './downloader'
import { proxyAwareFetch, proxySwitches } from './proxyFetch'
import { wavOf } from './fakeCapture'
import { askFakeNotifications, chatMeetings, fakeAccess, fakeDownloadDeps, fakeHardware, fakeHelper, fakeNow, installFakeHooks, manyMeetings, messyMeeting, mediaCalls, waitForFakeAudioMetadata } from './fake'
import { createPermissions } from './permissions'
import { hookPreferences, onboardingShowing } from './preferences'
import { BOOT } from '../shared/onboarding'
import { loginItemOn, openedAtLogin, setLoginItem, syncLoginItem } from './loginItem'
import { createMedia } from './media'
import { createTray, linuxTrayHost } from './tray'
import { trayWindowEnd } from './trayMenu'
import { asrFor, SetupController } from './setup'
import { fakeMeasure, fakeParakeetMeasure, fakeParakeetTry, measureParakeet, measureSpeed, speedClipPath, speedStore, stopTiming } from './asr/speedCheck'
import { killStale, parakeetServerPath, vadModelPath, whisperServerPath } from './asr/server'
import { asrKillSwitch, needsWhisper } from './asr/parakeet'
import { createRereads } from './asr/reread'
import { openStore, type Store } from './store'
import { calendars, eventMeta, isHexColor, eventIds, matchesEvent, setCalendarSelection, setCalendarOwnEmail, calendarStatus, createHelperRunner, helperPath, killAllHelpers, refreshCalendarStatus, requestCalendarAccess, runHelper, setCalendarLinkSource, setGoogleCalendarSource, systemCalendarStatus, setCalendarSupported, setHelper, upcoming, type CalEvent } from './calendar'
import { createGoogleCalendar } from './googleCalendar'
import { createWeather } from './weather'
import { hookGoogleCalendar } from './googleCalendar/ipc'
import { isAuthCallback } from './teamSync/client'
import { createTeamSync } from './teamSync/engine'
import { hookTeamSync } from './teamSync/ipc'
import { createTimeTracking, TICK_MS } from './timeTracking'
import { hookTime } from './timeTrackingIpc'
import { createCalendarLinks } from './calendarLink'
import { appleReminders, memoryReminders } from './reminders/apple'
import { createRemindersSync } from './reminders/index'
import { hookReminders } from './reminders/ipc'
import { createContacts } from './contacts/index'
import { hookContacts } from './contacts/ipc'
import { readMacContacts } from './contacts/macos'
import { getCalendar } from './calendarLink/get'
import { createSignals } from './detectSignals'
import { createMicWatch, spawnMicWatch } from './micWatch'
import { Watcher } from './watch'
import { createPrompts } from './prompts'
import { activeMeeting, bindMeetingApp, changeAttendee, getMeeting, initMeetings, onMeetingBound, onMeetingChange, onMeetingStart, onMeetingStop, onMeetingStopSaved, createFolderNote, createNote, publishMeetingChange, refreshEventSnapshots, linkEvent, unlinkEvent, prepareMeeting, startPreparedMeeting, resumeMeeting, pauseMeetingClock, renameMeeting, retryStopSave, setAttendees, startMeeting, stopMeeting, stopSavePending, withStopState } from './meeting'
import { deleteMeeting } from './deleteMeeting'
import { emptyTrash, moveToTrash, purgeTrash } from './trash'
import { hookImportExport } from './importExport'
import { isId, text, rewriteNote } from './ipcArgs'
import { hookMics } from './mics'
import { activeCapture, audioHelperPath, hookCapture, joinParts, onCaptureStart, onRecordingEvent, prepareAppend, recordingFinished, recordingPaused, recordingSettled, rejoinInterrupted, setMicMuted, setRecordingPaused, settleRecording, tell, type WarnCode } from './capture'
import { createWidget } from './widget'
import { liveSilentMs, hookTranscription, transcribing, transcribeRecorded, onWhisperGpuOff, meetingLanguage, settleTranscription, speechLocaleFor, spokenChanged, transcriptionBacklogMs, stopTranscriptionServer, releaseIdleSpeech, transcriptFinished, transcriptOpen, transcriptPartials, readDictation, warmDictation } from './asr'
import { hookCallNames, type Watch } from './callNames'
import { renderSVG } from 'uqr'
import { LIVE_CHAT_TEXTS } from '../shared/liveChat'
import { createOwnAttendance } from './liveChat/attendance'
import { chatMime } from './liveChat/client'
import { createLiveChat, type LiveChat, type LiveChatNotice } from './liveChat/engine'
import { hookLiveChat } from './liveChat/ipc'
import { createPresentation, helperScreenWatch } from './liveChat/presentation'
import { saveReceived } from './liveChat/save'
import { createLiveChatWindow } from './liveChat/window'
import { helperWatch, killAllWatches } from './callNames/watch'
import { macFullName } from './user'
import { setJargon, setOwnerName } from './vocab'
import { cleanJargon } from '../shared/jargon'
import { hookDictation } from './dictation'
import { createKeepAwake } from './keepAwake'
import { setGenericTitles } from './titles'
import { installAppMenu } from './appMenu'
import { backendOrder, engineShim, SHIM, UtilityEngine } from './engine'
import { createNotesModel } from './notes/model'
import { createRoutedNotesModel, probeAgent } from './agents'
import { FakeEngine } from './notes/fake'
import { hookNotes } from './notes'
import { hookVoices } from './voices'
import { voiceModel } from './voices/model'
import { hookPrecompute } from './voices/precompute'
import { passedMeetings } from './voices/passed'
import { embedProcess, voicesProcess } from './voices/process'
import { hookReadAhead, readAheadAllowed } from './notes/readAhead'
import { createQueue, isSmallMac, notesMemory } from './notes/queue'
import type { ContextChip } from '../shared/askContext'
import { Library } from './library/store'
import { createEmbedder } from './library/embedder'
import { createIndexer } from './library/indexer'
import { betaOn } from '../shared/beta'
import { agentEnabled } from './library/agent'
import { hookConversations } from './library/conversations'
import { hookShare } from './share'
import { hookBackup } from './backupIpc'
import { hookAutoExport } from './autoExportIpc'
import { hookFolders } from './foldersIpc'
import { granolaUsed } from './granola'
import { hookGranola } from './granolaIpc'
import { garbledPeople, meetingImporter } from './mcp/importMeeting'
import type { McpApp } from './mcp/server'
import { hookMcp } from './mcp'
import { createProposals } from './proposals'
import { hookLocalApi } from './api'
import { agentMdFor, hookBuddy, templateForMeeting } from './buddyIpc'
import { appEvents } from './events'
import { createWebhooks } from './webhooks'
import { createQuietStart } from './quietStart'
import { createSecretVault, LegacySecretError, stableSignature, VAULT_PREFIX } from './secretVault'
import { startArgs, startReason, type StartReason } from './startReason'
import { quitCalledOff, quitting, recordingQuitGuard, started as startedAfterQuit } from './quitByUser'
import { deleteRecording } from './deleteRecording'
import { AUDIO_SCHEME, audioExts, createAudioHandler, playbackFile, trackFile, type AudioExt } from './audio'
import { helperDecode, wavDecode } from './asr/backfill'
import { finishQuit, hookUpdates, isPreviewBuild, updatesOn } from './updates'
import { companionDeviceName } from './companion/deviceName'
import { createCompanion, type Companion } from './companion'
import { askSources } from './companion/handlers'
import { hookCompanion } from './companion/ipc'
import { companionWanted } from './companion/gate'
import { copyFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import type { ContactsStatus, RecordingIndicator, NoteEdit, NoteEditResult, NoteSaveResult, StartResult } from '../shared/types'
import { DEFAULT_IDEATION_FRAMEWORK, isIdeationFramework, isNoteKind, type IdeationFramework } from '../shared/ideation'

// the transcript's player streams each meeting's audio from here; seeking needs stream support (before ready)
protocol.registerSchemesAsPrivileged([{ scheme: AUDIO_SCHEME, privileges: { standard: true, secure: true, stream: true } }])

app.setName('Meeting Buddy')
// Windows shows notifications only for an app with this id (the installer's shortcut carries the same one, electron-builder appId)
if (process.platform === 'win32') app.setAppUserModelId('so.yogurt.app')
app.setPath('userData', userDataDir())
// before anything goes online: a company's own HTTPS certificate, installed in the system, is trusted too (#115)
const systemCerts = trustSystemCertificates()
// HTTPS_PROXY and the like, which the system's network reads by itself only on Linux (before ready; #199)
if (!isFake()) for (const [name, value] of Object.entries(proxySwitches(process.env))) app.commandLine.appendSwitch(name, value)
mkdirSync(userDataDir(), { recursive: true })
logToFile(join(userDataDir(), 'logs', 'main.log'))
hookRendererErrors()
// logged, never a dialog: one bad message or a failed promise must not stop a recording
process.on('unhandledRejection', (err) => console.error('unhandled rejection', err))
process.on('uncaughtException', (err) => console.error('uncaught exception', err))

// Linux on Wayland: once more through XWayland, so the widget and the card can float (display.ts)
const x11 = x11Relaunch(process.platform, process.argv, process.env, process.execPath)
/**
 * One Yogurt at a time: a second launch hands its arguments to the running one (second-instance) and quits. It does
 * nothing else on the way out (#156: an AI app's --hidden start ran the whole start-up, and wrote its own mcp.pipe).
 */
const primary = !x11 && app.requestSingleInstanceLock()
if (x11) { stripAppImageEnv(); app.relaunch(x11); app.exit(0) }
else if (!primary) app.quit()
let win: BrowserWindow | undefined
/** the iPhone companion once it has started (Settings → iPhone pairs and unpairs through it) */
let companion: Companion | undefined
let allowQuit = false
let presentMain = (_foreground = false) => {}
/** settles once the main window's first screen has handed over; at once with no window at launch */
let launched = Promise.resolve()
let updateMainMenu = () => {}
let menuBar: ReturnType<typeof createTray> | undefined
/** the menu bar panel and the due-task notifications (Phase 6), made with the menu bar icon */
let menuPanel: ReturnType<typeof createMenuPanel> | undefined
let dueNotifier: ReturnType<typeof createDueNotifier> | undefined
let alwaysThereChanged = () => {}
/** tasks changed: the main window and the panel read again, the badge and notifications follow */
const tasksTouched = () => { win?.webContents.send('tasks:changed'); menuPanel?.send('tasks:changed'); void dueNotifier?.refresh() }
let tickRequest = 0
const ticked = new Map<number, () => void>()
/**
 * A task ticked from outside the main window (the menu bar panel, an AI app, the iPhone): in the main window when there
 * is one, so a note open there ticks its line and its autosave keeps it. A main window that doesn't answer in time
 * (hung, gone) leaves it to the app, so nothing waits on it. false: no such task.
 */
async function tickTask(id: string, done: boolean): Promise<boolean> {
  const task = storeRef?.task(id)
  if (!task) return false
  const here = !!win && !win.isDestroyed() && !win.webContents.isLoadingMainFrame() && !win.webContents.isCrashed()
  const answered = here && await new Promise<boolean>((resolve) => {
    const request = ++tickRequest
    const timer = setTimeout(() => { ticked.delete(request); resolve(false) }, 3000)
    ticked.set(request, () => { clearTimeout(timer); ticked.delete(request); resolve(true) })
    win!.webContents.send('panel:toggle-here', request, { id: task.id, meetingId: task.meetingId, anchor: task.anchor }, done)
  })
  if (!answered) { storeRef!.setTaskDone(task.id, done); tasksTouched() }
  return true
}
let editRequest = 0
const edited = new Map<number, (r: NoteEditResult) => void>()
/**
 * A note changed from outside the main window (an AI app, the Local API, Buddy's proposals): a note open there takes it
 * in its editor and saves it ('done', or 'pending' while its save runs), or its next save would undo a write here.
 * 'closed': not open, the app writes it. A main window that doesn't answer in time is 'busy': it changes nothing after
 * `by`, and its answer, once it changed the note, comes well before the wait ends (openNoteTasks.ts).
 */
async function editNote(meetingId: string, edit: NoteEdit): Promise<NoteEditResult> {
  if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame() || win.webContents.isCrashed()) return 'closed'
  return new Promise((resolve) => {
    const request = ++editRequest
    const timer = setTimeout(() => { edited.delete(request); resolve('busy') }, 6000)
    edited.set(request, (r) => { clearTimeout(timer); edited.delete(request); resolve(r) })
    win!.webContents.send('note:edit-here', request, meetingId, edit, Date.now() + 2000)
  })
}
/** test runs: no window on screen, never takes focus from what the person is doing */
const BACKGROUND = process.env.YOGURT_BACKGROUND === '1'
/** how this Yogurt started (#147): an AI app's start waits quietly, with no call watching, until the person opens it */
let quietStart: ReturnType<typeof createQuietStart> | undefined
/** work a quiet Yogurt waits for before quitting by itself (set once notes and setup exist) */
let busyNow = () => !!activeMeeting()
/** Linux: the program that started Yogurt (an older yogurt-mcp passed only --hidden); elsewhere it costs a process to ask */
const parentName = () => { if (process.platform !== 'linux') return undefined; try { return readFileSync(`/proc/${process.ppid}/comm`, 'utf8').trim() } catch { return undefined } }
// an AI app's yogurt-mcp or the login item starting Yogurt while it was still opening (--hidden) brings no window forward
app.on('second-instance', (_e, argv) => {
  const link = deepLinkIn(argv)
  if (link) { receiveLink(link); return }
  if (!app.isReady()) return
  const why: StartReason = startReason({ argv, env: {} })
  console.info('APP', `started again by=${why} args=${startArgs(argv)}`)
  if (why === 'ai-app' || why === 'login') quietStart?.startedAgain(why)
  else showMain()
})

/** meetingbuddy:// addresses (deepLink.ts): a meeting or note opens only if it exists and is out of the Trash, a person only if known */
const deepLinks = createDeepLinks({
  exists: (t) => {
    if (t.kind === 'person') return !!storeRef?.person(t.id)
    const m = storeRef?.meeting(t.id)
    return !!m && m.trashedAt == null
  },
  open: (r) => goTo(r),
})
/** team sign-in's meetingbuddy://auth-callback goes to team sync only (never logged, never opened as a page); set once it runs */
let teamAuthCallback: ((url: string) => void) | undefined
/** the main window's page is gone or new (gone), or in front again (looked): the live team chat (liveChat/) shows nothing in it until told to */
let liveChatPage: { gone(): void; looked(): void } | undefined
const receiveLink = (url: string) => { if (isAuthCallback(url)) teamAuthCallback?.(url); else deepLinks.receive(url) }
// the Mac hands an address over this way, also as the app starts: registered before ready so the first one isn't lost
app.on('open-url', (e, url) => { e.preventDefault(); receiveLink(url) })

/** Links open in the user's browser, never inside the app window. */
function openExternally(url: string) {
  // fake mode opens nothing (tests), unless a person trying it by hand asks for links (YOGURT_FAKE_OPEN_LINKS=1)
  if ((!isFake() || process.env.YOGURT_FAKE_OPEN_LINKS === '1') && /^https:\/\//.test(url)) void shell.openExternal(url)
}

let updateWidgetVisibility = () => {}
let detectionChanged = (_on: boolean) => {}
let recordingIndicatorChanged = (_value: RecordingIndicator) => {}
let displayNotch: DisplayNotch | null = null
let sendWidgetTranscript = (_channel: string, _value: unknown) => {}
/** the app's logo for a Linux window: packed next to the app (electron-builder.yml's linux extraResources), or the build folder's in dev */
function linuxWindowIcon(): string {
  const packed = process.resourcesPath && join(process.resourcesPath, 'icon.png')
  return packed && existsSync(packed) ? packed : join(__dirname, '../../build/icons/256x256.png')
}

function createWindow() {
  // the size and place it was left at (windowState.ts); test runs (fake mode) always start at the default, so one
  // test's resize never carries into the next
  const remember = !isFake()
  const stateFile = join(userDataDir(), 'window.json')
  const place = placeWindow(remember ? loadWindowState(stateFile) : null, screen.getAllDisplays().map((d) => d.workArea), { width: 1100, height: 760, minWidth: 720, minHeight: 520 })
  win = new BrowserWindow({
    x: place.x, y: place.y, width: place.width, height: place.height, minWidth: 720, minHeight: 520,
    title: 'Meeting Buddy',
    // Linux takes the dock and Alt+Tab icon from the window itself when no installed .desktop file claims it
    // (an AppImage, or pnpm dev); without one the desktop shows a generic gear
    ...(process.platform === 'linux' ? { icon: linuxWindowIcon() } : {}),
    ...windowChrome(process.platform, nativeTheme.shouldUseDarkColors),
    show: false,
    // hidden pages would otherwise pause timers and animations
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, ...(BACKGROUND ? { backgroundThrottling: false } : {}) },
  })
  presentMain = keepMainWindow(win, { background: BACKGROUND, canClose: () => allowQuit, activate: () => app.focus({ steal: true }),
    closeTo: () => closeAction(process.platform, menuBar?.shown() ?? true), glass: process.platform === 'darwin', lift: process.platform === 'darwin', maximize: place.maximized })
  // the launch's catch-up reads the whole library on this thread: it waits for the first screen to hand over (BOOT), or 10 s
  launched = new Promise((resolve) => { setTimeout(resolve, 10_000); win!.once('ready-to-show', () => setTimeout(resolve, BOOT.showAfterMs + BOOT.minShownMs)) })
  if (process.platform !== 'darwin') {
    win.setMenuBarVisibility(false)
    // the window buttons follow light and dark mode
    const recolor = () => { if (win && !win.isDestroyed()) { win.setTitleBarOverlay(titleBarOverlay(nativeTheme.shouldUseDarkColors)); win.setBackgroundColor(titleBarOverlay(nativeTheme.shouldUseDarkColors).color) } }
    nativeTheme.on('updated', recolor)
    win.on('closed', () => nativeTheme.off('updated', recolor))
  }
  if (remember) {
    // saved a moment after a move or resize settles, and whenever the window is hidden or closed
    const w = win
    let timer: NodeJS.Timeout | undefined
    const save = () => { clearTimeout(timer); if (!w.isDestroyed() && !w.isFullScreen()) saveWindowState(stateFile, { ...w.getNormalBounds(), maximized: w.isMaximized() }) }
    const later = () => { clearTimeout(timer); timer = setTimeout(save, 500) }
    w.on('resize', later); w.on('move', later)
    w.on('hide', save); w.on('close', save)
  }
  win.webContents.setWindowOpenHandler(({ url }) => { openExternally(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => {
    const ownPage = process.env.ELECTRON_RENDERER_URL ? url.startsWith(process.env.ELECTRON_RENDERER_URL) : url === pathToFileURL(join(__dirname, '../renderer/index.html')).toString()
    if (ownPage) return
    e.preventDefault()
    openExternally(url)
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  const visibilityChanged = () => { updateWidgetVisibility(); updateMainMenu() }
  win.on('focus', visibilityChanged)
  win.on('focus', () => liveChatPage?.looked())
  win.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) liveChatPage?.gone() })
  win.webContents.on('render-process-gone', () => liveChatPage?.gone())
  win.on('blur', visibilityChanged)
  win.on('show', visibilityChanged)
  win.on('hide', visibilityChanged)
  win.on('minimize', visibilityChanged)
  win.on('restore', visibilityChanged)
  win.on('closed', () => { win = undefined; visibilityChanged(); liveChatPage?.gone() })
  // the page clears the traffic lights only while windowed (macOS hides them in full screen)
  const fullScreen = (full: boolean) => () => { if (win && !win.isDestroyed()) win.webContents.send('win:full-screen', full) }
  win.on('enter-full-screen', fullScreen(true))
  win.on('leave-full-screen', fullScreen(false))
  // a page still loading misses a go-to sent to it: tell it again once it is up
  win.webContents.on('did-finish-load', () => { if (route) win?.webContents.send('nav:go', route, resumeRequested) })
  presentMain()
}

/** how every model file is fetched */
const modelDownloads = () => downloadDeps(proxyAwareFetch({
  // behind a system proxy (Clash, v2rayN, a company's) the downloads go through it, as the browser does (#199)
  resolveProxy: (url) => session.defaultSession.resolveProxy(url),
  systemFetch: (url, init) => net.fetch(url, init),
}))
/** First-run downloads: speech, speaker and notes models. Fake mode swaps in instant downloads and a fixed Mac. */
/** Windows and Linux: what graphics the notes engine can use; null when it can't tell (or crashed checking: it then runs without them) */
let probeGpu: () => Promise<GpuProbe | null> = async () => null
function createSetup(): SetupController {
  const modelsDir = modelsFolder()
  // the Windows installer may have put them on another drive: the log says where they are looked for
  console.info(`MODELS dir=${modelsDir}`)
  return new SetupController({
    modelsDir,
    localLlmEnabled: () => localLlmEnabled(loadSettings(join(userDataDir(), 'settings.json'))),
    upgradePreference: {
      load: () => loadSettings(join(userDataDir(), 'settings.json')).notesUpgradeSkipped === true,
      save: (skipped) => { updateSettings(join(userDataDir(), 'settings.json'), { notesUpgradeSkipped: skipped }) },
    },
    // Windows and Linux: the notes engine checks the graphics first (a Mac shares its memory with them, no check)
    getHardware: isFake() ? () => fakeHardware(platform) : async () => toHardware(await readSysInfo(userDataDir()), process.platform === 'darwin' ? undefined : await probeGpu()),
    // the one in this build: new models come with app updates
    getCatalog: async () => loadCatalog({ bundled: bundledCatalog, licenses }),
    download: isFake() ? fakeDownloadDeps({ stepMs: Number(process.env.YOGURT_FAKE_STEP_MS ?? 5), notesMs: Number(process.env.YOGURT_FAKE_NOTES_MODEL_MS ?? 0), notesFailOnce: process.env.YOGURT_FAKE_NOTES_MODEL_FAIL_ONCE === '1' }) : modelDownloads(),
    ...(isFake() ? { sha256Override: 'FAKE' } : {}),
    // Windows and Linux: speech models timed on this computer (asr/speedCheck.ts); a Mac never is
    ...(platform === 'darwin' ? {} : { speed: { ...speedStore(speedFile()), measure: isFake() ? fakeMeasure() : (model: string, o?: { cpu?: boolean }) => measureSpeed(model, { binary: whisperServerPath(), vadModel: vadModelPath(), clip: speedClipPath() ?? '', cpu: o?.cpu, pidFile: timingPid() }) } }),
    // Parakeet for the languages it covers, tried on the bundled clip before it is used, the way meetings run it:
    // Windows and Linux time it on the processor, like the whisper models; a Mac runs it once on its graphics (Metal)
    parakeet: {
      off: parakeetOff,
      measure: isFake() ? (platform === 'darwin' ? fakeParakeetTry() : fakeParakeetMeasure()) : (model: string) => measureParakeet(model, { binary: parakeetServerPath(), clip: speedClipPath() ?? '', cpu: process.platform !== 'darwin', pidFile: timingPid() }),
      wantsWhisper,
      quiet: () => !transcribing(),
    },
  })
}
/** why Parakeet is not used: the kill switch (YOGURT_ASR=whisper, or "asr": "whisper" in settings.json), or a build without parakeet-server */
const parakeetOff = (): string | null => asrKillSwitch(process.env, loadSettings(join(userDataDir(), 'settings.json')))
  ?? (isFake() || existsSync(parakeetServerPath()) ? null : 'parakeet-server is not in this build')
/**
 * The bigger whisper is wanted next to Parakeet: a meeting was in a language Parakeet doesn't cover, or the spoken
 * language picked needs it (needsWhisper).
 */
const wantsWhisper = (): boolean => {
  const s = loadSettings(join(userDataDir(), 'settings.json'))
  return s.asrWhisperWanted === true || needsWhisper(spokenSetting(s), localeOf(s, systemLocale()))
}
/** the speech program being timed keeps its pid here: one left running when Yogurt quit mid-timing is ended at the next start */
const timingPid = () => join(userDataDir(), 'speech-timing.pid')
/** what the speed check found (Windows and Linux) */
const speedFile = () => join(userDataDir(), 'speech-speed.json')

/** What this computer can do (fake mode can pretend with YOGURT_FAKE_PLATFORM): Windows and Linux read their calendar from a calendar link */
const platform = platformOf(process.platform, process.env)
const caps = capabilities(platform)
setCalendarSupported(caps.calendar)
// the call apps yogurt-system names on this computer (fake mode's helper speaks in a Mac's ids)
useCallApps(isFake() ? 'darwin' : process.platform)
/** Windows and Linux: the recorder lists the mics itself (yogurt-audio mic-devices) */
const audioHelper = createHelperRunner(audioHelperPath)
/** Windows: the recorder said the mic is blocked (Privacy & security), until a recording hears it again */
let micBlocked = false
onCaptureStart(() => { micBlocked = false })
onRecordingEvent((e) => { if (e.t === 'warn' && e.code === 'no-mic') micBlocked = true })

/**
 * Microphone, call audio, calendar and Accessibility (names from calls) through the Mac helper.
 * Notifications read authorization in this app process, for the current bundle and signer.
 */
const preCallLog = createPreCallLog()
const notificationPermission = createNotificationPermission()
const permissions = createPermissions({
  helper: (a) => runHelper(a),
  // Requested before is not proof that permission was granted.
  notifications: () => isFake() ? fakeAccess.notifications : notificationPermission.status(),
  askNotifications: async () => isFake() ? askFakeNotifications() : notificationPermission.request(),
  open: (url) => { if (isFake()) systemSettings.push(url); else void shell.openExternal(url) },
  axAsked: () => !!loadSettings(join(userDataDir(), 'settings.json')).axAsked,
  setAxAsked: () => updateSettings(join(userDataDir(), 'settings.json'), { axAsked: true }),
  platform, micBlocked: () => micBlocked,
})

/** Reuse the hidden main window, including its route, scroll, drafts and position. */
function showMain() {
  quietStart?.opened()
  if (!win) { createWindow(); presented++ }
  presentMain(true)
}

/** Where the app was last told to go (e.g. /note/<id>); the window asks for it when it opens */
let route = ''
let resumeRequested = false
let pendingAsk = false
function askFromMenu() {
  pendingAsk = true
  showMain()
  win?.webContents.send('nav:ask')
}
function goTo(next: string, resume = false) {
  quietStart?.opened()
  route = next
  resumeRequested = resume
  if (!win) createWindow()
  win?.webContents.send('nav:go', route, resumeRequested)
  presented++
  // The card and widget never take focus, so their explicit navigation brings Yogurt forward.
  presentMain(true)
}
/** how many times the window was asked to come forward (tests run it hidden, so they check this) */
let presented = 0
/** fake mode: how many times the Mac's Calendar settings would have opened */
let settingsOpened = 0
/** the calendar views' weeks and months: read once a minute at most, colours from the calendars they are in */
const calendarRanges = createRangeCache<CalEvent[]>(async (from, to) => {
  const events = await upcoming(from, to, event => eventIds(event).some(id => !!storeRef?.meetingForEvent(id)), undefined, { fullRange: true })
  if (calendarStatus() !== 'granted') return { ok: false, value: events }
  const colors = new Map((await calendars()).flatMap(c => c.color ? [[c.id, c.color] as const] : []))
  return { ok: true, value: events.map(e => e.calendar && colors.has(e.calendar.id) ? { ...e, calendar: { ...e.calendar, color: colors.get(e.calendar.id) } } : e) }
})
let refreshCalendarConsumers = () => calendarRanges.clear()
/** a call is on (recording or not): the corner never offers Restart then */
/** fake mode: the System Settings panes the permission steps and Settings would have opened */
const systemSettings: string[] = []
/** fake mode: how many times Yogurt would have quit and opened again for a permission */
let relaunched = 0
/** fake mode: how many times Yogurt would have restarted to install a new version */
let updateRestarts = 0

async function readCalendar(...range: Parameters<typeof upcoming>): Promise<CalEvent[]> {
  const events = await upcoming(...range)
  refreshEventSnapshots(events)
  return events
}

/** What is still to come today and tomorrow (meetings on now included), soonest first */
async function comingUp(): Promise<CalEvent[]> {
  const now = isFake() ? fakeNow() : Date.now()
  const end = new Date(now); end.setDate(end.getDate() + 2); end.setHours(0, 0, 0, 0)
  return (await readCalendar(now, end.getTime())).filter((e) => e.end > now && e.start < end.getTime()).sort((a, b) => a.start - b.start)
}

/** The events on the day of this time, earliest first */
async function eventsOn(at: number, purpose?: 'link-event', unavailable?: string[]): Promise<CalEvent[]> {
  const from = new Date(at); from.setHours(0, 0, 0, 0)
  const to = new Date(from); to.setDate(to.getDate() + 1)
  return (await readCalendar(from.getTime(), to.getTime(), purpose ?? (event => eventIds(event).some(id => !!storeRef?.meetingForEvent(id))), unavailable)).sort((a, b) => a.start - b.start)
}

/** the Mac's full name: who "You" is unless Settings says otherwise (fake mode: a fixed one) */
/** fake mode's call (callNames/fake.ts), loaded only in fake mode */
const fakeCallWatch: Watch = (ids, onLine) => {
  let inner: { stop(): void } | undefined, stopped = false
  void import('./callNames/fake').then((m) => { if (!stopped) inner = m.fakeWatch()(ids, onLine) })
  return { stop: () => { stopped = true; inner?.stop() } }
}
const macName = () => (isFake() ? process.env.YOGURT_FAKE_FULL_NAME ?? 'Sam Rivera' : macFullName())

/** starting and pausing a recording the way home and the widget do, for AI apps (set once detection starts) */
/** a recording the live team chat paused: another person may be recording that meeting by now (liveChat/) */
let heldForChat: (id: string) => boolean = () => false
let recordingControls: { start(o: { eventId?: string; title?: string }): Promise<StartResult>; pause(id: unknown, paused: unknown): boolean } | undefined

/** the processes of a call app on the mic at the last reading (set once detection starts): names come only from them (#98) */
let micPidsNow: (app: string) => number[] = () => []

/** the meeting's call window as the call names reader sees it (set once call names start). Mac and Windows: their
 * readers also say when the call window is just minimised or on another desktop, so that is never taken for the call
 * ending (#83: on Windows a recording started from the agenda never ended by itself) */
let callWindowOf: (meetingId: string) => { goneMs: number } | null = () => null
let lookForCallOf: (app: string, back: () => void) => void = () => {}

/** fake mode's hooks reach the store and the notes through these */
let storeRef: Store | undefined
let indexerRef: { schedule(): Promise<unknown> } | undefined

/** Notice calls, offer to take notes, stop when the call ends (or ask, with that setting off). Starts nothing without a click. */
function startDetection(refreshCalendarLinks: () => void) {
  if (isFake()) setHelper(fakeHelper)
  // Start the native watcher on the first authorized read, including after a quiet launch or re-enabling detection.
  let micWatch: ReturnType<typeof createMicWatch> | undefined
  const makeSignals = () => createSignals({ helper: runHelper, events: (from, to) => readCalendar(from, to, undefined, undefined, {
    fullRange: true,
    diagnostics: {
      source: (source, access, count) => preCallLog(`calendar-${source}`, `access=${access} window=${count}`),
      event: (event, source, excluded) => preCallLog(`calendar-${source}`, `gate=${excluded ?? preCallIneligible(event) ?? 'candidate'} link=${!!event.url} guests=${event.attendees.some(p => !event.ownEmail || p.email?.toLowerCase() !== event.ownEmail.toLowerCase())} me=${!!event.ownEmail} solo=${!!event.solo} declined=${!!event.declined}`, event.id),
    },
  }),
    micApps: process.platform === 'darwin' && !isFake() ? () => {
      micWatch ??= createMicWatch({ start: spawnMicWatch(helperPath), poll: () => runHelper(['mic-apps']), recording: () => !!activeMeeting() })
      return micWatch.read()
    } : undefined,
  })
  let signals = makeSignals()
  app.on('will-quit', () => micWatch?.stop())
  refreshCalendarConsumers = () => { calendarRanges.clear(); signals.invalidateCalendar() }
  let lastReading: { micApps: MicApp[]; runningApps?: string[] } | undefined
  // yogurt-system (Windows, Linux) reads no single process yet; the Mac helper does
  if (process.platform === 'darwin') micPidsNow = (app) => (lastReading ? micPids(lastReading.micApps, lastReading.runningApps, app) : [])
  const now = isFake() ? fakeNow : Date.now
  let fakeSilence: number | undefined
  const watcher: Watcher = new Watcher({
    read: async at => {
      const current = signals
      const reading = await current.read(at)
      if (signals === current) { lastReading = reading; await preCall.tick(reading) }
      return reading
    }, now, active: activeMeeting, bindApp: bindMeetingApp,
    offer: (p) => { if (!preCall.armed()) prompts.offer(p) }, askStop: (m) => prompts.askStop(m), hide: () => prompts.hide(),
    // the call ended: the same stop as the widget's Stop button, then say so
    autoStop: (m) => { widget.callEnded(m.id); stopMeeting(m.id, 'call-ended'); prompts.stopped(m) },
    silentMs: () => { if (isFake() && fakeSilence !== undefined) return fakeSilence; const m = activeMeeting(); return m ? liveSilentMs(m.id) : 0 },
    autoStopOn: () => stopsWhenCallEnds(loadSettings(join(userDataDir(), 'settings.json'))),
    // no "Take notes?" while onboarding is still on screen
    ready: () => !onboardingShowing(),
    // fake mode: tests can shorten the grace
    graceMs: isFake() && process.env.YOGURT_FAKE_CALL_GONE_MS ? Number(process.env.YOGURT_FAKE_CALL_GONE_MS) : CALL_GONE_MS,
    callWindow: (id) => callWindowOf(id),
    lookForCall: (m, back) => { if (m.app) lookForCallOf(m.app, back) },
  })
  onMeetingStop(() => { watcher.cleared() })
  const prompts = createPrompts({
    windowVisible: () => !!win && win.isVisible() && !win.isMinimized(),
    takeNotes: (p) => begin({ title: p.title || t('{app} call', { app: p.app ?? '' }).trim(), event: p.event, app: p.app }),
    stop: (id) => { stopMeeting(id, 'card') },
    dismissed: (key) => watcher.dismiss(key),
    keepGoing: () => watcher.keepGoing(),
    dismissStop: () => watcher.dismissStop(),
    open: (id) => goTo(`/note/${id}`),
    os: process.platform,
  })
  const presence = createPreCallPresence(!caps.callNames ? () => ({ stop() {} }) : isFake() ? fakeCallWatch : helperWatch(helperPath), now,
    () => [loadSettings(join(userDataDir(), 'settings.json')).myName ?? '', macName()])
  let suspended = false, locked = !isFake() && powerMonitor.getSystemIdleState(1) === 'locked'
  const preCall = createPreCall({
    now,
    enabled: () => meetingRemindersSetting(loadSettings(join(userDataDir(), 'settings.json'))) === 'before-calendar',
    ready: () => BACKGROUND ? 'background' : suspended ? 'suspended' : locked ? 'locked' : onboardingShowing() ? 'onboarding' : activeMeeting() ? 'recording' : true,
    diagnose: (event, gate) => preCallLog('gate', `state=${gate}`, event.id),
    read: () => signals.read(now()),
    freshEvents: async () => {
      refreshCalendarLinks(); signals.invalidateCalendar()
      const unavailable: string[] = []
      const events = await readCalendar(now() - 60 * 60_000, now() + 30 * 60_000, undefined, unavailable)
      if (calendarStatus() !== 'granted' || unavailable.length) throw new Error('Calendar unavailable')
      return events
    },
    available: event => eventIds(event).every(id => {
      const m = storeRef?.meetingForEvent(id)
      return !m || m.state === 'prepared' && m.trashedAt == null
    }),
    prepare: event => { const m = prepareMeeting(event); return m.state === 'prepared' && m.trashedAt == null ? m.id : null },
    valid: (id, event) => { const m = storeRef?.meeting(id); return m?.state === 'prepared' && m.trashedAt == null && matchesEvent(event, m.eventId) && m.eventStartedAt === event.start },
    open: id => { prompts.hide(); goTo(`/note/${id}`) },
    unavailable: () => goTo(''),
    join: async url => { if (!isFake() && /^https:\/\//.test(url)) await shell.openExternal(url) },
    earlyStart: async () => caps.callNames && (await permissions.status()).accessibility === 'granted',
    canRecord: async () => {
      const status = await permissions.status()
      return status.mic === 'granted' && status.systemAudio === 'granted'
    },
    start: (id, app) => {
      if (activeMeeting()) return false
      const m = startPreparedMeeting(id, app)
      if (!m || m.id !== id) return false
      watcher.joined(id)
      return true
    },
    notify: (event, accept) => {
      const close = prompts.remind(event, accept)
      preCallLog('card', 'state=created', event.id)
      return close
    },
    observe: (call, reading) => presence.update(call, reading),
    othersPresent: presence.present,
    changed: state => { win?.webContents.send('pre-call:changed', state); if (!preCall.armed()) watcher.cleared() },
  })
  ipcMain.handle('pre-call:state', () => preCall.state())
  ipcMain.handle('pre-call:cancel', (_e, id: unknown) => { if (typeof id === 'string' && preCall.state()?.meetingId === id) preCall.cancel() })
  powerMonitor.on('suspend', () => { suspended = true; preCall.cancel() })
  powerMonitor.on('lock-screen', () => { locked = true; preCall.cancel() })
  powerMonitor.on('resume', () => { suspended = false; signals.invalidateCalendar() })
  powerMonitor.on('unlock-screen', () => { locked = false; signals.invalidateCalendar() })
  onMeetingStart(() => preCall.clear())
  // no idle sleep while a meeting records (#254)
  const keepAwake = createKeepAwake(powerSaveBlocker)
  onMeetingStart(() => keepAwake.started())
  onMeetingStop(() => keepAwake.stopped())
  app.on('will-quit', () => preCall.clear())
  const preferences = loadSettings(join(userDataDir(), 'settings.json'))
  detectionChanged = on => {
    preCall.cancel()
    watcher.setDetectionEnabled(on)
    if (on) return
    micWatch?.stop()
    micWatch = undefined
    signals = makeSignals()
    lastReading = undefined
  }
  detectionChanged(detectsMeetings(preferences))
  if (!isFake() && process.platform === 'darwin' && meetingRemindersSetting(preferences) === 'before-calendar') void notificationPermission.status()
  const visibility = visibilityOf(preferences, platform)
  let recordingIndicator = visibility.recordingIndicator
  const widget = createWidget({
    recordingIndicator: () => recordingIndicator,
    notch: () => displayNotch,
    os: platform, windowOs: process.platform,
    open: (id) => goTo(`/note/${id}`),
    stop: (id) => { stopMeeting(id, 'widget') },
    foreground: () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused(),
    // one live timer on screen: the menu bar drops its time while the pill or notch shows it
    onScreenChanged: () => menuBar?.indicatorChanged(),
  })
  onMeetingStart(() => { prompts.hide(); watcher.cleared() })
  // Recording needs the mic and the call audio: one never asked is asked now (the Mac's own prompt, as any app does
  // when it first records); one still off says so under the note, where its button turns it on.
  onMeetingStart((m) => void (async () => {
    // Windows and Linux have no prompts: the recorder itself says when the mic is blocked
    if (!caps.permissionPrompts) return
    for (const [kind, code] of [['mic', 'no-mic'], ['systemAudio', 'no-system-audio']] as const) {
      let access = (await permissions.status())[kind]
      if (access === 'unknown') access = await permissions.request(kind)
      if (access !== 'granted' && activeMeeting()?.id === m.id) tell({ t: 'warn', code })
    }
  })().catch((e) => console.warn("couldn't check what recording needs", e)))
  updateWidgetVisibility = widget.visibilityChanged
  sendWidgetTranscript = widget.transcript
  /** The one way notes start: the card's Take notes, and home's Start notes and New note. Opens the note. */
  function begin(p: { title: string; event: CalEvent | null; app: string | null; folderId?: string }) {
    const alreadyRecording = !!activeMeeting()
    const m = startMeeting(p)
    const resume = resumesNote(m)
    prompts.hide(); watcher.cleared(); goTo(`/note/${m.id}`, resume)
    return { id: m.id, ...(resume ? { resumeRequested: true as const } : {}), ...(alreadyRecording ? { alreadyRecording: true as const } : {}) }
  }
  // home: Start notes for a calendar event (looked up here, never taken from the page), or New note with none; an AI
  // app's start_recording the same way, with its own title if it gave one
  // gone: the event left the calendar since the page showed it (moved, cancelled); failed: anything else, in plain words on the page
  const startNotes = async (o: { eventId?: string; title?: string; folderId?: string }): Promise<StartResult> => {
    try {
      const cur = activeMeeting()
      if (cur) { goTo(`/note/${cur.id}`); return { id: cur.id, alreadyRecording: true } }
      let event: CalEvent | null = null
      if (o.eventId !== undefined) {
        event = (await comingUp()).find((e) => matchesEvent(e, o.eventId!)) ?? null
        if (!event) return { error: 'gone' }
      }
      return begin({ title: o.title ?? event?.title ?? '', event, app: null, folderId: o.folderId })
    } catch (e) {
      console.error('start notes failed', e)
      return { error: 'failed' }
    }
  }
  ipcMain.handle('ideation:start', async (_e, framework?: unknown): Promise<StartResult> => {
    if (framework !== undefined && !isIdeationFramework(framework)) return { error: 'failed' }
    const r = await startNotes({})
    // a recording already running is that one, as it was: never made an ideation note
    if ('id' in r && !r.alreadyRecording && storeRef?.setNoteKind(r.id, 'ideation', framework ?? DEFAULT_IDEATION_FRAMEWORK)) win?.webContents.send('meetings:changed')
    return r
  })
  ipcMain.handle('meetings:start', (_e, eventId: unknown, folderId?: unknown): Promise<StartResult> | StartResult => {
    if (folderId !== undefined && !isId(folderId)) return { error: 'failed' }
    return startNotes({ eventId: typeof eventId === 'string' ? eventId : undefined, folderId })
  })
  ipcMain.handle('meetings:folder-note', (_e, folderId: unknown) => {
    if (!isId(folderId)) throw new Error('Invalid folder')
    return createFolderNote(folderId).id
  })
  ipcMain.handle('notes:create', (_e, o: unknown) => {
    const folderId = o && typeof o === 'object' ? (o as { folderId?: unknown }).folderId : undefined
    if (folderId !== undefined && !isId(folderId)) throw new Error('Invalid folder')
    return createNote({ folderId }).id
  })
  ipcMain.handle('meetings:prepare', async (_e, eventId: unknown, at: unknown): Promise<StartResult> => {
    if (typeof eventId !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || !Number.isFinite(new Date(at).getTime())) return { error: 'gone' }
    try {
      const event = (await eventsOn(at)).find((e) => matchesEvent(e, eventId))
      if (!event) return { error: 'gone' }
      const m = prepareMeeting(event)
      goTo(`/note/${m.id}`)
      return { id: m.id }
    } catch (e) {
      console.error('prepare notes failed', e)
      return { error: 'failed' }
    }
  })
  ipcMain.handle('meetings:start-prepared', (_e, id: unknown): StartResult => {
    if (!isId(id)) return { error: 'gone' }
    try {
      const m = startPreparedMeeting(id)
      if (!m) return { error: 'gone' }
      prompts.hide(); watcher.cleared(); goTo(`/note/${m.id}`)
      return { id: m.id }
    } catch (e) {
      console.error('start prepared notes failed', e)
      return { error: 'failed' }
    }
  })
  // the note's own Stop button: the same stop as the widget and the menu bar
  ipcMain.on('meetings:stop', (_e, id: unknown) => { if (isId(id) && activeMeeting()?.id === id) stopMeeting(id, 'note') })
  const pauseRecording = (id: unknown, paused: unknown) => {
    if (!isId(id) || typeof paused !== 'boolean' || activeMeeting()?.id !== id || (!paused && heldForChat(id))) return false
    const changed = setRecordingPaused(id, paused)
    if (changed) { pauseMeetingClock(id, paused); win?.webContents.send('meetings:changed') }
    return changed
  }
  ipcMain.handle('meetings:set-paused', (_e, id: unknown, paused: unknown) => pauseRecording(id, paused))
  ipcMain.handle('meetings:set-mic-muted', (e, id: unknown, muted: unknown) => {
    if (e.senderFrame !== e.sender.mainFrame || (e.sender !== win?.webContents && !widget.owns(e.sender))) return false
    return isId(id) && typeof muted === 'boolean' && activeMeeting()?.id === id && setMicMuted(id, muted, e.sender === win?.webContents ? 'note' : 'widget')
  })
  recordingControls = { start: startNotes, pause: pauseRecording }
  ipcMain.handle('meetings:retry-stop-save', (_e, id: unknown) => isId(id) && retryStopSave(id))
  // the menu bar panel: a click on the icon opens it (menuPanel.ts); off in Settings, the click shows the menu as before
  const settingsPath = join(userDataDir(), 'settings.json')
  const alwaysThere = () => alwaysThereSettings(loadSettings(settingsPath))
  const panel = menuPanel = createMenuPanel({ os: process.platform, background: BACKGROUND, now, openExternal: openExternally })
  // the menu bar: open, new note or stop, quit; Yogurt stays there with its window closed
  const tray = createTray({
    panel: { on: () => alwaysThere().menuPanel, toggle: (bounds) => panel.toggle(bounds) },
    show: !BACKGROUND, visible: visibility.showInMenuBar, showNextMeeting: preferences.showNextMeeting,
    recordingIndicatorVisible: () => recordingIndicator !== 'off',
    recordingIndicatorShown: widget.onScreen,
    open: () => { presented++; showMain() },
    newNote: () => { if (!activeMeeting()) begin({ title: '', event: null, app: null }) },
    stop: (id) => { stopMeeting(id, 'menu') },
    pause: pauseRecording,
    ask: askFromMenu, settings: () => goTo('/settings'),
    openNote: (id) => { const note = storeRef?.meeting(id); if (note && note.trashedAt == null) goTo(`/note/${id}`) },
    recent: () => storeRef?.meetingCards({ limit: 5 }) ?? [],
    events: () => {
      const at = now()
      return readCalendar(at, trayWindowEnd(at), undefined, undefined, { fullRange: true })
    },
    now,
    elapsed: widget.elapsed,
    os: platform,
    host: process.platform === 'linux' && !BACKGROUND ? linuxTrayHost : undefined,
    event: (event, join) => {
      const m = begin({ title: event.title, event, app: null })
      if (join && m) watcher.joined(m.id)
      if (join && event.url) openExternally(event.url.trim())
    },
  })
  refreshCalendarConsumers = () => { calendarRanges.clear(); signals.invalidateCalendar(); void tray.refreshCalendar() }
  menuBar = tray
  /** what the panel's Now tab shows: the recording, its clock and its latest lines */
  const panelNow = () => {
    const m = activeMeeting()
    if (!m) return null
    return { id: m.id, title: m.title, startedAt: m.startedAt, elapsedMs: widget.elapsed(), paused: recordingPaused(m.id),
      eventStart: m.eventStartedAt ?? null, eventEnd: m.eventEndedAt ?? null,
      lines: (storeRef?.segments(m.id, { last: 4 }) ?? []).map((l) => ({ speaker: l.speaker, track: l.track, text: l.text, startMs: l.startMs })) }
  }
  ipcMain.handle('panel:now', panelNow)
  ipcMain.handle('panel:take-tab', () => panel.takeTab() ?? null)
  ipcMain.on('panel:close', () => panel.hide())
  // ↗: the page in the main window, never anywhere the window may not go
  ipcMain.handle('panel:open-in-main', (_e, r: unknown) => {
    if (!isAppRoute(r)) return false
    panel.hide()
    goTo(canonicalRoute(r))
    return true
  })
  // Assuming: the time into the recording goes in the task's body ("⏱ 12:03"), so no new column is needed
  ipcMain.handle('panel:quick-task', (_e, raw: unknown) => {
    const m = activeMeeting(), body = typeof raw === 'string' ? raw.trim().slice(0, 2000) : ''
    if (!m || !body || !storeRef) return null
    const at = widget.elapsed()
    // stamped as it is made, so task.created (webhooks, the Local API) carries the time too
    const task = storeRef.createTask({ meetingId: m.id, text: body, body: `⏱ ${formatElapsed(at)}` })
    tasksTouched()
    return task ?? null
  })
  ipcMain.on('panel:toggled-here', (e, request: unknown) => { if (e.sender === win?.webContents && typeof request === 'number') ticked.get(request)?.() })
  ipcMain.on('note:edited-here', (e, request: unknown, r: unknown) => {
    if (e.sender === win?.webContents && typeof request === 'number' && (r === 'done' || r === 'pending' || r === 'closed' || r === 'busy')) edited.get(request)?.(r)
  })
  ipcMain.handle('panel:toggle-task', (_e, id: unknown, done: unknown) => (isId(id) && typeof done === 'boolean' ? tickTask(id, done) : false))
  onMeetingChange(() => panel.send('panel:now-changed'))
  // due tasks, the daily briefing and the Dock badge (dueNotifier.ts); test runs collect what would show
  const dueFile = join(userDataDir(), 'due-notifications.json')
  const notices: DueNotice[] = [], shownNotices = new Set<Notification>()
  let badge = 0
  dueNotifier = createDueNotifier({
    store: storeRef!, settings: alwaysThere, now, me: () => loadSettings(settingsPath).myName?.trim() || macName(),
    eventsToday: async () => (await eventsOn(now())).filter((e) => !e.declined).length,
    notify: (n) => {
      if (isFake() || BACKGROUND) { notices.push(n); return }
      if (!Notification.isSupported()) return
      const note = new Notification({ title: n.title, body: n.body })
      // held until closed, or a click would find it collected
      shownNotices.add(note)
      // a notification macOS never reports closed is let go after a while
      if (shownNotices.size > 20) shownNotices.delete(shownNotices.values().next().value!)
      note.on('click', () => { shownNotices.delete(note); goTo(n.route) })
      note.on('close', () => shownNotices.delete(note))
      note.show()
    },
    badge: (count) => { badge = count; if (!isFake()) app.setBadgeCount(count) },
    load: () => (existsSync(dueFile) ? JSON.parse(readFileSync(dueFile, 'utf8')) as DueMemory : { sent: {} }),
    save: (m) => { writeFileSync(dueFile + '.tmp', JSON.stringify(m)); renameSync(dueFile + '.tmp', dueFile) },
  })
  void dueNotifier.refresh()
  powerMonitor.on('resume', () => void dueNotifier?.refresh())
  app.on('will-quit', () => dueNotifier?.stop())
  // ⌃⌥Space opens the panel from any app, only when turned on in Settings
  let panelKeys = false
  const syncPanelShortcut = () => {
    const s = alwaysThere(), on = s.panelShortcut && s.menuPanel && visibilityOf(loadSettings(settingsPath), platform).showInMenuBar && !isFake()
    if (on === panelKeys) return
    panelKeys = on
    if (on && !globalShortcut.register(accelerator('menu-panel'), () => panel.toggle(null))) { panelKeys = false; console.warn('panel shortcut is taken by another app') }
    if (!on) globalShortcut.unregister(accelerator('menu-panel'))
  }
  syncPanelShortcut()
  alwaysThereChanged = () => { tray.refresh(); if (!alwaysThere().menuPanel || !tray.shown()) panel.hide(); syncPanelShortcut(); void dueNotifier?.refresh() }
  recordingIndicatorChanged = (value) => {
    recordingIndicator = value
    widget.visibilityChanged()
    tray.refresh()
  }
  // cheap, and only while Yogurt runs; more often while recording, so the end of a quiet call is noticed promptly
  let timer: NodeJS.Timeout | undefined
  const watchLoop = () => { timer = setTimeout(() => { void quietStart!.detect(() => watcher.tick()).catch((e) => console.error('detect failed', e)).finally(watchLoop) }, watchEveryMs(!!activeMeeting())) }
  watchLoop()
  app.on('will-quit', () => clearTimeout(timer))
  if (isFake()) {
    installFakeHooks({
      silence: async (ms) => { fakeSilence = ms ?? undefined; await watcher.tick() },
      signals: async (r) => { signals.override(r); await watcher.tick() },
      advance: () => watcher.tick(),
      widget: () => widget.snapshot(),
      main: () => ({ presented, visible: !!win?.isVisible(), route, settingsOpened, systemSettings, mediaCalls, relaunched, updateRestarts }),
      go: (r) => goTo(r),
      warn: (code) => tell({ t: 'warn', code: code as WarnCode }),
      // a long finished meeting: n lines half a second apart, voices taking turns, with quiet low-rate audio to play
      bigMeeting: (n) => {
        const store = storeRef!
        const startedAt = Date.now() - n * 500
        const m = store.createMeeting({ title: 'Long meeting', startedAt, endedAt: startedAt + n * 500, eventId: null, app: null, attendees: [], state: 'done' })
        store.addSegments(Array.from({ length: n }, (_, i) => {
          const track = i % 7 < 3 ? 'me' as const : 'them' as const
          return { meetingId: m.id, track, startMs: i * 500, endMs: i * 500 + 400, text: `Line ${i + 1} of the long meeting.`, speaker: track === 'them' ? (i % 14 < 7 ? 'Ann Lee' : 'Bo Park') : 'me' }
        }))
        const dir = join(userDataDir(), 'meetings', m.id)
        mkdirSync(dir, { recursive: true })
        for (const t of ['me', 'them']) writeFileSync(join(dir, `${t}.wav`), wavOf([new Float32Array(Math.ceil(n * 0.5 * 4000))], 4000))
        return m.id
      },
      manyMeetings: (o) => (typeof o === 'number' ? manyMeetings(storeRef!, o) : manyMeetings(storeRef!, o.n, o.clean)),
      calendarChanged: () => refreshCalendarConsumers(),
      tray: () => tray.items(),
      panelOpen: (tab) => panel.show(null, typeof tab === 'string' ? tab : undefined),
      panelBlur: () => panel.hide(),
      panel: () => ({ open: panel.isOpen(), bounds: panel.window()?.getBounds() ?? null }),
      dueNotices: () => notices,
      dueBadge: () => badge,
      dueRefresh: () => dueNotifier?.refresh(),
      trayClick: (id) => tray.click(id as Parameters<typeof tray.click>[0]),
      trayAccelerators: () => tray.accelerators(),
      permissions: () => permissions.status(),
      notice: () => prompts.notice(),
      noticeClick: () => prompts.clickNotice(),
      chatMeetings: async () => { const ids = chatMeetings(storeRef!); await indexerRef?.schedule(); return ids },
      messyMeeting: () => messyMeeting(storeRef!),
      crashCapture: () => { (activeCapture() as unknown as { proc: { kill(s: NodeJS.Signals): boolean } } | null)?.proc.kill('SIGKILL') },
    })
  }
}

app.whenReady().then(() => {
  if (!primary) return
  console.info('APP', `trusting ${systemCerts} certificates from the system on top of the built-in ones`)
  // #147: which start this was (login, an AI app, an update, the person), so a log says what opened Yogurt
  const started = startReason({ argv: process.argv, env: process.env, parent: parentName(), openedAtLogin: openedAtLogin() })
  console.info('APP', `started by=${started} args=${startArgs(process.argv)}`)
  // #147: the person quit Yogurt, so an AI app (an older yogurt-mcp) doesn't start it until they open it themselves
  if (startedAfterQuit(userDataDir(), started)) { console.info('APP the person quit Yogurt: not starting for an AI app'); app.quit(); return }
  app.on('will-quit', () => quitting(userDataDir()))
  quietStart = createQuietStart({ reason: started, quit: () => app.quit(), busy: () => busyNow() })
  // Local Electron launches need the same Dock icon as the packaged application.
  if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(join(__dirname, '../../build/icon.png'))
  // GNOME shows the dock icon only from an installed desktop file; an AppImage or pnpm dev has none (test runs leave the home folder alone)
  if (process.platform === 'linux' && !isFake()) {
    try {
      const dataHome = process.env.XDG_DATA_HOME || join(os.homedir(), '.local', 'share')
      const dataDirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean)
      console.info('APP', `desktop file: ${ensureDesktopEntry({ dataHome, dataDirs, icon: linuxWindowIcon(), appImage: process.env.APPIMAGE, execPath: process.execPath })}`)
    } catch (e) { console.warn('APP', 'desktop file not written', e) }
  }
  const askOnboarding = !isFake() || !!process.env.YOGURT_FAKE_PERMISSIONS
  const inUse = profileInUse(join(userDataDir(), 'settings.json'))
  if (askOnboarding) beginReminderOnboarding(join(userDataDir(), 'settings.json'))
  // test runs seed settings.json as if in use; only the hint's own test asks for it
  if (!isFake() || process.env.YOGURT_FAKE_SHORTCUTS_HINT) beginShortcutsHint(join(userDataDir(), 'settings.json'), inUse)
  const settings = loadSettings(join(userDataDir(), 'settings.json'))
  // Repair conflicting saved choices before the first window or recording.
  const visible = migrateVisibility(join(userDataDir(), 'settings.json'), settings, platform)
  setDockVisible(visible.showInDock)
  // the theme picked in Settings; the system's when none
  nativeTheme.themeSource = settings.theme ?? 'system'
  setLanguage(localeOf(settings, systemLocale()))
  updateMainMenu = installAppMenu(() => win, showMain, process.platform)
  // the interface language's generic titles, so one Yogurt gave in that language is known as generic
  const generic = () => setGenericTitles({ meeting: t('Meeting'), appCall: t('{app} call', { app: '\u0000' }) })
  generic()
  onLanguage(generic)
  if (isFake()) setHelper(fakeHelper)
  if (platform === 'darwin') watchDisplayNotch(notch => {
    const availabilityChanged = !!displayNotch !== !!notch
    displayNotch = notch
    updateWidgetVisibility()
    if (availabilityChanged) win?.webContents.send('settings:notch-available', !!notch)
  })
  // a moved or reinstalled Yogurt loses its login item: put it back if the person wanted it
  if (!isFake()) syncLoginItem(settings.openAtLogin)
  // Windows and Linux: the calendar is a pasted private calendar address, kept sealed with the system keychain
  // a Mac: the same links, next to its own calendars (Settings → Calendars → Add a calendar link)
  // no keychain (Linux without a secret service): scrambled, not encrypted, so a secret isn't readable at a glance
  // every secret goes through secretVault: the keychain on a stably signed Mac, Windows and Linux; an ad-hoc Mac copy
  // seals with a local key instead and never asks the keychain, so no update asks for the password or drops a sign-in
  const vault = createSecretVault({ keyFile: join(userDataDir(), 'local-vault.key'), safeStorage,
    keychain: process.platform !== 'darwin' || (app.isPackaged && !isFake() && stableSignature(process.execPath)) })
  console.info('APP', `secrets sealed with=${vault.mode}`)
  const sealSecret = (plain: string) => (vault.mode === 'local' ? vault.seal(plain)
    : safeStorage.isEncryptionAvailable() ? `k:${safeStorage.encryptString(plain).toString('base64')}` : `b:${Buffer.from(plain).toString('base64')}`)
  const openSecret = (sealed: string) => (sealed.startsWith(VAULT_PREFIX) ? vault.open(sealed)
    : sealed.startsWith('k:') ? (vault.mode === 'local' ? (() => { throw new LegacySecretError() })() : safeStorage.decryptString(Buffer.from(sealed.slice(2), 'base64')))
    : sealed.startsWith('b:') ? Buffer.from(sealed.slice(2), 'base64').toString() : sealed.replace(/^p:/, ''))
  const calendarLinks = caps.calendar ? createCalendarLinks({
    file: join(userDataDir(), 'settings.json'), get: getCalendar, seal: sealSecret, open: openSecret,
  }) : null
  if (calendarLinks) setCalendarLinkSource(calendarLinks, { alongside: !caps.calendarLink })
  const usedGranola = isFake() ? process.env.YOGURT_FAKE_GRANOLA === '1' : granolaUsed()
  // set once the voice model and notes provider handler exist, further down
  let speakersApartChanged: (() => void) | undefined
  let notesProviderChanged: ((provider: import('../shared/types').NotesProvider) => Promise<void>) | undefined
  const preferences = hookPreferences({
    betaChanged: (key) => { if (key === 'tellSpeakersApart') speakersApartChanged?.(); },
    detectionChanged: on => detectionChanged(on),
    onNotesProvider: (provider) => notesProviderChanged?.(provider),
    probeAgent: (provider, config) => probeAgent(provider, config),
    usedGranola,
    recordingIndicatorChanged: value => recordingIndicatorChanged(value),
    alwaysThereChanged: () => alwaysThereChanged(),
    notchAvailable: () => !!displayNotch,
    file: join(userDataDir(), 'settings.json'), permissions, kinds: supportedKinds(caps), os: platform,
    ...(calendarLinks && caps.calendarLink ? { calendarLinked: () => calendarLinks.status() === 'granted' } : {}),
    // fake mode asks the first-run questions only when a test sets the permissions
    ask: askOnboarding,
    calendarConnected: async () => (await calendarList()).calendars.some(c => c.enabled),
    setLogin: (on) => { if (!isFake()) setLoginItem(on) },
    setTrayVisible: (on) => { menuBar?.setVisible(on); alwaysThereChanged() },
    setShowNextMeeting: (on) => menuBar?.setShowNextMeeting(on),
    setDockVisible: (on) => setDockVisible(on, win),
    loginOn: (saved) => (isFake() ? !!saved : loginItemOn(saved)),
    macName,
    // never mid-meeting: quitting would end the recording
    relaunch: () => {
      if (activeMeeting()) return false
      if (isFake()) { relaunched++; return true }
      stripAppImageEnv()
      app.relaunch(relaunchOptions(process.platform, app.isPackaged, process.execPath, process.env.APPIMAGE)); app.quit()
      return true
    },
    slowStartMs: isFake() ? Number(process.env.YOGURT_FAKE_BOOT_MS ?? 0) : 0,
    onSpoken: () => { spokenChanged(); if (wantsWhisper()) setup.wantWhisper() },
  })
  // Music and Spotify pause while a meeting records, and play again after
  const media = createMedia({ helper: runHelper })
  // Windows and Linux: no player is paused yet (capabilities.mediaPause); resume() then has nothing to do
  if (caps.mediaPause) {
    onMeetingStart(() => void media.pause())
    onMeetingStop(() => void media.resume())
  }
  if (!isFake()) killStale(timingPid())
  const setup = createSetup()
  setup.onState((st) => win?.webContents.send('setup:state', st))
  ipcMain.handle('setup:state', () => setup.state)
  ipcMain.handle('setup:retry', () => setup.retry())
  ipcMain.handle('setup:skip-upgrade', () => setup.skipUpgrade())
  ipcMain.handle('setup:download-upgrade', () => setup.downloadUpgrade())
  const store = openStore(join(userDataDir(), 'yogurt.db'))
  storeRef = store
  // typed task lines became tasks, or went: the Inbox, Today and the timeline read again
  store.onTasksChanged = tasksTouched
  store.markInterrupted()
  const settingsFile = join(userDataDir(), 'settings.json')
  initMeetings(store, () => loadSettings(settingsFile))
  // Google Calendar over OAuth, next to the Mac's calendars and the links; nothing is requested until the person connects
  // tokens sealed by secretVault (above): none on Linux without a secret service, so Google is not connected there
  const googleCalendar = createGoogleCalendar({ db: store.db, store, settingsFile, openExternal: (url) => shell.openExternal(url),
    seal: (plain) => { try { return vault.seal(plain) } catch { throw new Error('No system keychain to keep the Google Calendar sign-in in.') } },
    open: (sealed) => vault.open(sealed),
    envClientId: process.env.GOOGLE_CALENDAR_CLIENT_ID, tasksChanged: () => tasksTouched(),
    eventsChanged: () => { refreshCalendarConsumers(); win?.webContents.send('calendar:changed') },
    notify: (s) => { if (win && !win.isDestroyed()) win.webContents.send('google-calendar:changed', s) } })
  setGoogleCalendarSource(googleCalendar.source)
  hookGoogleCalendar(googleCalendar)
  // the weather in the city typed in Settings; nothing is asked without one
  const weather = createWeather({ city: () => weatherCitySetting(loadSettings(settingsFile)) })
  ipcMain.handle('weather:current', () => weather.current())
  googleCalendar.start()
  app.on('will-quit', () => googleCalendar.stop())
  // time tracking: the system's idle time guards a timer left running; each recording becomes an entry when it stops
  const timeTracking = createTimeTracking({ db: store.db, store, getIdleSeconds: () => (isFake() ? 0 : powerMonitor.getSystemIdleTime()),
    changed: () => { if (win && !win.isDestroyed()) win.webContents.send('time:changed') } })
  const timeTick = setInterval(() => { try { timeTracking.tick() } catch (e) { console.warn('time: tick failed', e instanceof Error ? e.message : e) } }, TICK_MS)
  timeTick.unref()
  const plannedEvents = (from: number, to: number) => upcoming(from, to, 'link-event', undefined, { fullRange: true })
  hookTime({ tracking: timeTracking, eventsIn: plannedEvents })
  // the person's own names, never given to the other side: the one in Settings and the Mac's
  setCalendarSelection(() => loadSettings(settingsFile))
  setCalendarOwnEmail(email => {
    try { if (store.rememberOwnEmail(email)) win?.webContents.send('meetings:changed') }
    catch (e) { console.warn('could not save own calendar address', e) }
  })
  const me = () => loadSettings(settingsFile).myName?.trim() || macName()
  setOwnerName(me)
  setJargon(() => cleanJargon(loadSettings(settingsFile).jargon))
  // Settings → Dictation: the same speech models type into any app (Mac and Windows)
  // a dictation pauses model work (a summary, Ask) so it reads at once; on a small Mac the notes model is let go for it
  let dictating = false, onDictation: (() => void) | undefined
  const dictation = hookDictation({ settingsFile, profile: userDataDir(),
    active: (on) => { dictating = on; onDictation?.() },
    canPaste: async () => (await permissions.status()).accessibility === 'granted',
    allowPaste: () => permissions.openSettings('accessibility'),
    words: () => cleanJargon(loadSettings(settingsFile).jargon),
    read: (samples, signal, words) => readDictation(samples, { signal, words }), warm: warmDictation })
  app.on('will-quit', () => dictation.stop())
  // names from the call: the call app is read while a meeting records, and each line of the other side gets the name talking then
  let liveChat: LiveChat | undefined
  const callNames = hookCallNames({
    store, watch: !caps.callNames ? () => ({ stop() {} }) : isFake() ? fakeCallWatch : helperWatch(helperPath), myNames: () => [me(), macName()],
    transcribed: async (id) => { await recordingFinished(id); await transcriptFinished(id) },
    // people seen in the call joined the meeting: unedited notes already written get written again for them
    changed: (id) => { win?.webContents.send('transcript:speakers', id); sendWidgetTranscript('transcript:speakers', id); win?.webContents.send('meetings:changed'); notes.applyPeople(id) },
    onStart: onMeetingStart, onStop: onMeetingStop, onCapture: onCaptureStart, onBind: onMeetingBound, micPids: (app) => micPidsNow(app),
    people: (id, names) => liveChat?.people(id, names),
  })
  if (process.platform === 'darwin' || process.platform === 'win32') callWindowOf = (id) => callNames.callWindow(id)
  if (process.platform === 'darwin' || process.platform === 'win32') lookForCallOf = (app, back) => callNames.lookForCall(app, back)
  // Windows and Linux: whisper left the graphics card in a meeting, so the speed check (timed with it) runs again next start
  onWhisperGpuOff(() => speedStore(speedFile()).forget())
  // the speech model for the spoken language: where base keeps up live but is poor outside English, Multi-language
  // meetings are read with a better one from the recording after they end (#107)
  let rereads: ReturnType<typeof createRereads> | undefined
  const asrNow = () => { const i = setup.installed(); return i && asrFor(i, spokenSetting(loadSettings(settingsFile))) }
  // Abort notes before any recording path can warm speech (including capture restarts and Resume).
  onMeetingStart(() => queue.recordingChanged())
  hookTranscription({ store, modelPath: () => asrNow()?.path, smallerModels: () => setup.installed()?.smallerAsr ?? [],
    beforeLoad: () => queue.beforeSpeech(),
    // Parakeet for the languages it covers, once it is downloaded and checked (whisper reads everything until then, and with the kill switch)
    parakeet: () => { const i = setup.installed(); return i?.parakeet && i.lid && !parakeetOff() ? { model: i.parakeet, lid: i.lid } : undefined },
    parakeetOff,
    // parakeet-server failed in a meeting: whisper reads instead, and the bigger one is fetched where there is only the small one
    wantWhisper: () => setup.wantWhisper(),
    // read by the small whisper because the bigger one is still on its way: read again from the recording once it is in
    weakWhisper: (id) => rereads?.note(id),
    // a language Parakeet doesn't cover: remembered, and the bigger whisper is fetched where there is only the small one
    uncovered: (language) => {
      if (!loadSettings(settingsFile).asrWhisperWanted) { console.info('ASR', `a meeting is in ${language}, which Parakeet does not cover: the bigger whisper is kept for it`); updateSettings(settingsFile, { asrWhisperWanted: true }) }
      setup.wantWhisper()
    },
    // the speed check's findings: whisper on the processor (faster there than on built-in graphics), or after the meeting
    cpuOnly: () => !!asrNow()?.cpu, afterMeeting: () => !!asrNow()?.afterMeeting, send: (seg) => {
    const order = seg.track === 'them' && seg.speaker ? store.speakerOrder(seg.meetingId, seg.speaker) : []
    const colored = { ...seg, speakerColor: speakerColor(seg.track, seg.speaker, order) }
    win?.webContents.send('transcript:segment', colored); sendWidgetTranscript('transcript:segment', colored)
  },
    nameOf: (id, a, b) => callNames.nameFor(id, a, b),
    refresh: (id) => { win?.webContents.send('transcript:speakers', id); sendWidgetTranscript('transcript:speakers', id) },
    sendPartial: (part) => { win?.webContents.send('transcript:partial', part); sendWidgetTranscript('transcript:partial', part) },
    warn: (code) => tell({ t: 'warn', code }), pidFile: join(userDataDir(), 'whisper-server.pid'),
    // whisper-server went down mid-meeting (#127): the rest is read from the saved recording once the transcript is settled
    queued: () => { void savedTranscriptions.pump() },
    // the mic without the other side's echo is kept beside the recording, for listening back (#166)
    meetingDir: (id) => join(userDataDir(), 'meetings', id),
    // English only (the default) or Multi-language, read on each chunk so the footer's picker counts at once
    spoken: () => spokenSetting(loadSettings(settingsFile)),
    // Apple's on-device speech for the live words (macOS 26, Apple Silicon); fake mode has a stand-in when a test asks
    speech: {
      host: { platform: process.platform, arch: process.arch, osRelease: isFake() ? (process.env.YOGURT_FAKE_SPEECH === '1' ? '25.4.0' : '24.0.0') : os.release() }, binary: audioHelperPath(),
      ui: () => localeOf(loadSettings(join(userDataDir(), 'settings.json')), systemLocale()), last: () => store.lastLanguage(),
      ...(isFake() ? { locales: async () => ({ available: true, supported: ['en-US', 'es-ES'], installed: ['en-US'] }), install: async () => true } : {}),
    } })
  ipcMain.handle('transcript:draft',(e,id:unknown)=>{
    if(e.sender!==win?.webContents||!isId(id)||!store.meeting(id)?.transcriptionAgain)return []
    const order=store.speakerOrder(id)
    return store.transcriptionDraft(id).map((s,i)=>({...s,id:-i-1,speakerColor:speakerColor(s.track,s.speaker,order)}))
  })
  ipcMain.handle('transcript:get', (_e, id: unknown, o: unknown) => {
    if (!isId(id)) return []
    const order = store.speakerOrder(id)
    const opts = (o && typeof o === 'object' ? o : {}) as { hidden?: unknown; last?: unknown }
    const last = Number.isInteger(opts.last) && (opts.last as number) > 0 ? Math.min(opts.last as number, 1000) : undefined
    return store.segments(id, { hidden: opts.hidden === true, last })
      .map(s => ({ ...s, speakerColor: speakerColor(s.track, s.speaker, order) }))
  })
  // Replay through the live channel so a stale async reply cannot overtake newer words or finals.
  ipcMain.on('transcript:subscribe', (e) => { for (const part of transcriptPartials()) e.sender.send('transcript:partial', part) })
  // hidden echo lines back into the transcript (and search)
  ipcMain.handle('transcript:restore', (_e, id: unknown, ids: unknown) => {
    if (!isId(id)) return
    store.showSegments(id, Array.isArray(ids) ? ids.filter((x): x is number => Number.isInteger(x)) : undefined)
    void indexer.schedule()
    win?.webContents.send('transcript:speakers', id)
    sendWidgetTranscript('transcript:speakers', id)
    notes.refresh(id)
  })
  // each meeting's audio lives in its own folder; a crash keeps what was recorded up to the last 5 s flush
  hookCapture({ dirOf: (id) => join(userDataDir(), 'meetings', id), onStart: onMeetingStart, onStop: onMeetingStop, speech: (id) => speechLocaleFor(id),
    beforeSpeech: () => queue.beforeSpeech(),
    mic: () => loadSettings(settingsFile).mic ?? null,
    // recording that can't go on ends the meeting, with the notes kept
    stopMeeting: (id) => { stopMeeting(id, 'recorder') } })
  // 32 GB and up: the notes model reads each meeting in as it happens (notes/readAhead.ts)
  const readsAhead = !isFake() && readAheadAllowed(os.totalmem())
  // the notes model: one job at a time, recording first; loaded when needed, the best one downloaded
  // Linux: the shim that keeps the engine from crashing on the processor (#32); without it, the card is the only way
  const shim = engineShim(process.platform, [process.resourcesPath && join(process.resourcesPath, 'bin', SHIM), join(__dirname, '../../resources/bin', SHIM)].filter((x): x is string => !!x), existsSync)
  if (process.platform === 'linux') console.info('NOTES', shim ? `big allocations go through ${shim}` : `${SHIM} is missing: the notes engine can crash on the processor`)
  // Windows and Linux: a CUDA build that won't start finds no card; Vulkan is tried next, and kept when it finds one (#32)
  const saved = loadSettings(settingsFile)
  const backends = backendOrder(process.platform, process.env, saved.notesGpuBackend)
  const engine = isFake() ? new FakeEngine() : new UtilityEngine(join(__dirname, 'engine.js'), {
    gpuFallback: process.platform !== 'darwin', cpuCrashes: process.platform === 'linux' && !shim, ...(shim ? { preload: shim } : {}),
    backends, onBackend: (b) => { console.info('NOTES', `graphics found with ${b === 'auto' ? 'the default build' : b}; kept for next time`); updateSettings(settingsFile, { notesGpuBackend: b === 'vulkan' ? b : undefined }) },
    // the card ran out of memory (#165): fewer layers from the next launch on, too
    ...(saved.notesGpuLayers ? { gpuLayers: saved.notesGpuLayers } : {}), onGpuLayers: (l) => updateSettings(settingsFile, { notesGpuLayers: l }),
  })
  if (engine instanceof UtilityEngine) probeGpu = () => engine.probe().then((g) => {
    console.info('NOTES', `graphics: ${g.gpuType || 'none'}${g.gpuNames.length ? ` (${g.gpuNames.join(', ')})` : ''}, ${g.vramTotalGB.toFixed(1)} GB`)
    return g
  }, (e) => { console.warn("couldn't check the graphics", e); return null })
  // fake mode: the fixed Mac (a bigger one) unless a test asks for a 16 GB one
  const smallMac = isFake() ? process.env.YOGURT_FAKE_SMALL_MAC === '1' : isSmallMac(os.totalmem())
  const memory = notesMemory(smallMac)
  const currentNotesProvider = () => notesProviderSetting(loadSettings(settingsFile))
  const notesReady = () => {
    const p = currentNotesProvider()
    if (p === 'off') return false
    if (p === 'claude' || p === 'codex') return true
    return !!setup.notesPath()
  }
  const localModel = createNotesModel({ engine, modelPath: () => setup.notesPath(), onLoaded: path => setup.notesModelLoaded(path), contextSize: memory.contextSize, ...(memory.releaseSpeech ? { beforeLoad: releaseIdleSpeech } : {}) })
  const model = createRoutedNotesModel({
    local: localModel,
    provider: currentNotesProvider,
    config: (id) => agentConfigSetting(loadSettings(settingsFile), id),
  })
  // first run: the notes model lands after recording already works; jobs wait in the queue for it
  // the embedding model (meaning search across meetings) runs in the same worker and is let go with the notes model
  const embedder = createEmbedder({ engine, modelPath: () => setup.installed()?.embed, id: bundledCatalog.embedding.id, dims: bundledCatalog.embedding.dims })
  const queue = createQueue({ recording: () => !!activeMeeting(), smallMac, idleMs: memory.idleMs, backlogMs: transcriptionBacklogMs, onIdle: async () => { await Promise.all([model.unload().catch(e => console.error('letting the notes model go failed', e)), embedder.unload()]) }, modelReady: notesReady, dictating: () => dictating })
  onDictation = () => queue.dictationChanged()
  // set once the voice model exists, further down
  let voiceActivity: (() => { file: string; inUse: boolean; fraction?: number } | undefined) | undefined
  const modelStorage = createModelStorage({ dir: modelsFolder(), catalog: loadCatalog({ bundled: bundledCatalog, licenses }),
    activity: () => {
      const activity = setup.modelActivity(), voice = voiceActivity?.()
      const useLocal = currentNotesProvider() === 'local'
      // the voice model counts as in use while Tell speakers apart is on, and as downloading while it is fetched
      return { ...activity, downloads: voice?.fraction === undefined ? activity.downloads : new Map([...activity.downloads, [voice.file, voice.fraction]]),
        inUse: [...modelsInUse(setup.installed(), model.loaded(), useLocal), ...(voice?.inUse ? [voice.file] : [])], installed: setup.installed(), parakeetOff: !!parakeetOff() }
    },
    ...(isFake() ? { sha256Override: 'FAKE' } : {}),
  })
  notesProviderChanged = async (provider) => {
    if (provider === 'local') {
      setup.enableLocalNotes()
    } else {
      setup.disableLocalNotes()
      await Promise.all([
        localModel.unload().catch(e => console.error('unloading local notes model failed', e)),
        embedder.unload().catch(() => {}),
      ])
    }
    queue.modelArrived()
    conversations.refresh()
  }
  ipcMain.handle('models:list', () => modelStorage.list())
  ipcMain.handle('models:remove', (event, id: unknown) => event.sender === win?.webContents ? modelStorage.remove(id) : 'failed')
  ipcMain.handle('setup:remove-upgrade', () => setup.removeUpgrade(remove => queue.enqueue(async () => {
    await model.unload()
    remove()
  }, 'enhance')))
  setup.onNotesModel(() => { queue.modelArrived(); conversations.refresh() })
  // chat across meetings: every finished meeting chunked and embedded in the background, last in the queue
  const library = new Library(store.db)
  const indexer = createIndexer({ store, library, embedder, queue })
  indexerRef = indexer
  // found on disk at every launch: the catch-up's pass covers that (one pass, not two: each reads every transcript line)
  let launchIndexed = false
  setup.onEmbedModel(() => { if (launchIndexed) void indexer.schedule() })
  onMeetingStop(() => queue.recordingChanged())
  // the meeting is read into the model as it happens, so its notes start within seconds of stopping
  const readAhead = hookReadAhead({
    store, queue, model, live: readsAhead, backlogMs: transcriptionBacklogMs, language: meetingLanguage,
    transcribed: async (id) => { await recordingFinished(id); await transcriptFinished(id) }, onStart: onMeetingStart, onStop: onMeetingStop,
  })
  const folderSuggestions = createFolderSuggestions({ store, queue, model, changed: () => win?.webContents.send('folders:changed') })
  let resumingId: string | null = null
  const removeRecording = (id: string, automatic = false) => deleteRecording(id, {
    store, dirOf: id => join(userDataDir(), 'meetings', id),
    busy: id => resumingId === id || stopSavePending(id),
    // the voices are told apart from the recording: it stays until that is done
    settle: async id => { await rejoined; await recordingFinished(id); await transcriptFinished(id); await voices.settled(id) },
    removed: id => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('audio:deleted', id) },
    ...(automatic ? { keep: endedAt => keepsRecording(loadSettings(settingsFile), endedAt) } : {}),
  })
  // who is who by voice on the other side, once a meeting is finished: before its summary (voices/)
  // off unless turned on in Settings → Beta (a test asks for its stand-in with YOGURT_FAKE_VOICES)
  const speakersApart = () => tellsSpeakersApart(loadSettings(settingsFile)) || (isFake() && process.env.YOGURT_FAKE_VOICES === '1')
  // its model comes in the background once recording works, like the other models after the first (never in fake mode)
  const voicesModel = voiceModel({
    item: bundledCatalog.voices, dir: modelsFolder(), download: modelDownloads(), on: speakersApart,
    ready: () => !isFake() && setup.state.phase === 'ready',
    changed: state => win?.webContents.send('voices:state', state),
  })
  // once it is here, meetings recorded earlier whose recording is still on the computer are told apart by themselves
  const fetchVoiceModel = () => { if (setup.state.phase === 'ready') void voicesModel.ensure().then(() => voices.catchUp()) }
  setup.onState(fetchVoiceModel)
  speakersApartChanged = () => { win?.webContents.send('voices:state', voicesModel.state()); fetchVoiceModel() }
  voiceActivity = () => {
    const file = voicesModel.file, state = voicesModel.state()
    return file ? { file, inUse: state.phase !== 'off', ...(state.phase === 'downloading' ? { fraction: state.fraction } : {}) } : undefined
  }
  ipcMain.handle('voices:state', () => voicesModel.state())
  ipcMain.handle('voices:retry', () => { void voicesModel.retry().then(() => voices.catchUp()) })
  // the slow part, listening, is done while the meeting records, so little is left when it stops (voices/precompute.ts).
  // Not on a small Mac: the speech models need its memory while it records, and the pass does it all afterwards
  const early = hookPrecompute({
    store, on: () => !isFake() && !smallMac && speakersApart(), model: voicesModel.path, backlogMs: transcriptionBacklogMs,
    onStart: onMeetingStart, onStop: onMeetingStop,
    onAudio: (fn) => onCaptureStart((c, id) => fn(id, (cb) => c.on('pcm', (track, ms, samples) => cb(track, ms, samples)))),
    embed: embedProcess(join(__dirname, 'voices.js')), dirOf: (id) => join(userDataDir(), 'meetings', id),
  })
  const voices = hookVoices({
    early,
    store, queue, on: speakersApart, model: voicesModel.path, off: isFake() && process.env.YOGURT_FAKE_VOICES !== '1', fake: isFake(),
    trackFile: (id, track) => trackFile(meetingDir(id), track, audioKinds),
    passed: passedMeetings(join(userDataDir(), 'voices-passed.json')),
    meetings: () => store.meetings({ limit: 1000 }).filter(m => m.state === 'stopped' || m.state === 'done').map(m => m.id),
    helper: audioHelperPath, tellApart: voicesProcess(join(__dirname, 'voices.js')),
    changed: (id) => { win?.webContents.send('transcript:speakers', id); sendWidgetTranscript('transcript:speakers', id); win?.webContents.send('meetings:changed'); notes.applyPeople(id) },
  })
  // every finished meeting, whenever its summary is written (or never): once its transcript and the call's names are in.
  // One transcribed later from its recording gets its turn then (savedTranscriptions)
  onMeetingStopSaved((m) => {
    if (m.transcriptionDeferred) return
    void recordingFinished(m.id).then(() => transcriptFinished(m.id)).then(() => callNames.finished(m.id)).then(() => voices.run(m.id)).then(() => voices.catchUp()).catch((e) => console.error('voices: could not start after the meeting', e))
  })
  /** task.created for a finished summary's tasks, whose lines get their anchors: an open note with no edits since takes them */
  const announce = (id: string) => {
    const was = store.notes(id).enhanced
    store.announceTasks(id)
    if (was != null && store.notes(id).enhanced !== was) notes.stamped(id, 'enhanced', was)
  }
  // Meeting Buddy v2: outgoing webhooks, fed by the app's live events (the Local API streams the same events)
  const webhooks = createWebhooks({ file: settingsFile, seal: sealSecret, open: openSecret })
  const summaryReady = (id: string) => {
    const m = store.meeting(id)
    if (!m) return
    store.touchMeeting(id)
    announce(id)
    const workspaces = store.workspacesOf(id)
    const summary = store.notes(id).enhanced
    const payload = { meeting: { id: m.id, title: m.title, startedAt: new Date(m.startedAt).toISOString(), endedAt: m.endedAt == null ? null : new Date(m.endedAt).toISOString(), attendees: m.attendees },
      workspaceId: workspaces[0]?.folderId ?? null, agentMd: agentMdFor(store, id) || null, summary: summary == null ? null : plainMentions(stripAnchors(summary)), tasks: store.tasks({ meetingId: id }), timeline: store.timeline(1000, id) }
    appEvents.emit('summary.ready', payload)
    void webhooks.dispatch('summary.ready', payload, workspaces.map((w) => w.config.webhookUrl)).catch(() => {})
    tasksTouched()
  }
  onMeetingStopSaved((m) => {
    try { timeTracking.recordMeeting(m.id) } catch (e) { console.error('time: no entry for a meeting', e) }
    appEvents.emit('meeting.stopped', { meetingId: m.id, title: m.title })
    void recordingFinished(m.id).then(() => transcriptFinished(m.id)).then(() => appEvents.emit('transcript.ready', { meetingId: m.id, title: m.title })).catch(() => {})
  })
  const notes = hookNotes({
    voiced: (id) => voices.forSummary(id),
    summarized: id => { folderSuggestions.schedule(id); void removeRecording(id, true); summaryReady(id) },
    context: (id) => {
      const m = store.meeting(id)
      // a voice ideation note is summarised with its framework, never as a meeting
      if (m?.noteKind === 'ideation') return { ideation: m.ideationFramework ?? DEFAULT_IDEATION_FRAMEWORK }
      return { structured: true, template: templateForMeeting(store, settingsFile, id), agentMd: agentMdFor(store, id), attachments: store.attachmentsText(id) }
    },
    // Windows and Linux: a note waiting while the model loads says so (a Mac shows what it always did)
    showLoading: platform !== 'darwin',
    summaryLanguage: () => summaryLanguageSetting(loadSettings(settingsFile)),
    disabled: () => currentNotesProvider() === 'off',
    store, queue, model, language: meetingLanguage, onStop: onMeetingStopSaved, named: (id) => callNames.finished(id), earlier: (id) => readAhead.parts(id), me,
    transcribed: async (id) => { await recordingFinished(id); await transcriptFinished(id) },
    send: (v) => win?.webContents.send('notes:changed', v),
    // the notes are written: the meeting goes into the library for chat across meetings
    changed: () => { win?.webContents.send('meetings:changed'); void indexer.schedule() },
  })
  let finishing = false, discardUnsaved = false
  // transcribing a saved recording (an upload, a meeting transcribed after the call) counts too: quitting lost it (#241)
  busyNow = () => !!activeMeeting() || transcribing() || queue.busy() || setup.state.phase === 'checking' || setup.state.phase === 'downloading'
  const savedTranscriptions = createSavedTranscriptions({
    store, ready: () => !!setup.installed()?.asr, recording: () => !!activeMeeting() || !!resumingId || finishing, live: transcriptOpen,
    tracks: async id => {
      await recordingSettled(id)
      const tracks: Partial<Record<'me'|'them',AsyncIterable<Float32Array>>> = {}
      for(const track of ['me','them'] as const) {
        const file=trackFile(meetingDir(id),track,audioKinds)
        if(file?.endsWith('.wav'))tracks[track]=uploadedAudio(file)
        else if(file)tracks[track]=helperDecode(audioHelperPath(),file)
      }
      return tracks
    },
    transcribe: async (id, tracks, options) => {
      await callNames.finished(id)
      return transcribeRecorded(id, tracks, undefined, { ...options, nameOf: callNames.savedNames(id) })
    },
    draft:id=>win?.webContents.send('transcript:draft',id),
    changed: (id,replaced) => {
      win?.webContents.send('meetings:changed');if(replaced){win?.webContents.send('transcript:replaced',id);void indexer.schedule()}
      // read again with the bigger whisper: notes nobody edited were written from the small one's transcript, so they are written again
      if(replaced&&!store.meeting(id)?.summaryManual&&rereads?.reread(id)&&store.notes(id).enhanced?.trim()&&!store.notes(id).edited)void notes.writeAgain(id)
    },
    // a recording transcribed from its saved audio (an upload, a meeting transcribed after the call or by hand) is
    // finished too: its voices are told apart then, and its summary waits for them as after a meeting (notes/index.ts)
    transcribed: id => { void voices.run(id) },
    summarize: id => { void voices.forSummary(id).then(() => notes.writeAgain(id)); conversations.refresh() },
  })
  const uploads = hookAudioUploads({
    root: join(userDataDir(), 'meetings'), store, window: () => win, exiting: () => allowQuit,
    recording: () => !!activeMeeting() || !!resumingId || finishing,
    prepared: id => {void savedTranscriptions.start(id)}, changed: () => win?.webContents.send('meetings:changed'),
  })
  // meetings the small whisper read while the bigger one downloaded (a language Parakeet doesn't cover on a new install)
  rereads = createRereads({
    load: () => loadSettings(settingsFile).asrReread ?? [], save: (ids) => { updateSettings(settingsFile, { asrReread: ids }) },
    ready: () => { const i = setup.installed(); return !!i?.lid && i.asr !== i.lid },
    meeting: (id) => {
      const m = store.meeting(id)
      if (!m || m.trashedAt != null) return null
      return { busy: m.state === 'recording' || transcriptOpen(id) || savedTranscriptions.owns(id) || !!m.transcriptionPending, audio: (['me', 'them'] as const).some((t) => !!trackFile(meetingDir(id), t, audioKinds)) }
    },
    start: (id) => savedTranscriptions.start(id, true),
  })
  setup.onWhisper(() => void rereads?.run())
  onMeetingStopSaved((m) => { void recordingFinished(m.id).then(() => transcriptFinished(m.id)).then(() => rereads?.run()).catch((e) => console.error('reading a meeting again failed', e)) })
  let rereadAtStart = false
  setup.onState((s) => { if (s.phase === 'ready' && !rereadAtStart) { rereadAtStart = true; void rereads?.run() } })
  setup.onState(() => {uploads.resume();savedTranscriptions.resume()})
  onMeetingStart(m => {store.clearTranscriptionState(m.id);savedTranscriptions.pause()})
  onMeetingStopSaved(() => {uploads.resume();savedTranscriptions.resume()})
  ipcMain.handle('transcript:run', (e,id:unknown,again:unknown) => {
    if(e.sender!==win?.webContents||!isId(id)||typeof again!=='boolean')return false
    const meeting=store.meeting(id)
    if(!meeting||stopSavePending(id)||transcriptionBusy(meeting.transcriptionState))return false
    return savedTranscriptions.start(id,again)
  })
  ipcMain.handle('transcript:stop', async (e,id:unknown) => {
    if(e.sender!==win?.webContents||!isId(id))return
    const preparing=uploads.preparing(id)
    if(preparing){await uploads.cancel(preparing.owner,preparing.file.token);return}
    savedTranscriptions.stop(id)
  })
  const resumeRecording = async (id: unknown): Promise<StartResult> => {
    if (!isId(id)) return { error: 'gone' }
    const current = activeMeeting()
    if (current) { goTo(`/note/${current.id}`); return { id: current.id } }
    const existing = store.meeting(id)
    // shortcut: imports keep one WAV; add a safe native-recording merge before offering Resume.
    if (!existing || existing.source === 'audio-file' || uploads.owns(id) || existing.trashedAt != null || (existing.state !== 'stopped' && existing.state !== 'done')) return { error: 'gone' }
    if (transcriptionBusy(existing.transcriptionState) || resumingId || stopSavePending(id) || finishing || !notes.retryDrafts(id)) return { error: 'failed' }
    resumingId = id
    const analysis = notes.suspendForResume(id)
    let started = false, timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        Promise.all([recordingFinished(id), transcriptFinished(id), callNames.finished(id), analysis.settled]),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Previous recording is still finishing')), 30_000) }),
      ])
      clearTimeout(timer)
      await rejoined
      if (finishing || !store.meeting(id)) return { error: 'failed' }
      const append = await prepareAppend(join(userDataDir(), 'meetings', id))
      // Deleted audio must not restart a retained transcript at zero.
      if (!append.startMs) append.startMs = store.segments(id, { hidden: true }).reduce((end, s) => Math.max(end, s.endMs), Math.max(append.startMs, store.meeting(id)?.durationMs ?? 0))
      // Another explicit start may have happened while the old files were settling.
      if (finishing || activeMeeting()) return { error: 'failed' }
      const m = resumeMeeting(id, append)
      if (!m) return { error: 'failed' }
      started = true; goTo(`/note/${id}`)
      return { id }
    } catch (e) {
      console.error('resume recording failed; previous note and recording retained', id, e)
      return { error: 'failed' }
    } finally {
      clearTimeout(timer); resumingId = null; analysis.release(!started)
    }
  }
  ipcMain.handle('meetings:resume', (_e, id: unknown) => resumeRecording(id))
  const waitsForMeeting = () => smallMac && !!activeMeeting()
  const askUnavailable = () => platform === 'darwin' && waitsForMeeting()
  ipcMain.handle('conversations:waits-for-meeting', askUnavailable)
  if (platform === 'darwin' && smallMac) {
    const changed = () => win?.webContents.send('conversations:recording-wait', askUnavailable())
    onMeetingStart(changed)
    onMeetingStop(changed)
  }
  // Both Ask surfaces share saved conversations and the same recording-first model queue.
  const conversations = hookConversations({
    betaEnabled: () => true,
    locale: () => localeTag(app.getSystemLocale()),
    // test mode's stand-in model makes no tool calls: it answers the one-shot way
    agentEnabled: () => !isFake() && agentEnabled(true, bundledCatalog.models.find(m => m.builds.some(b => basename(setup.notesPath() ?? '') === b.url.split('/').pop()))?.id) && currentNotesProvider() === 'local',
    store, library, indexer, embedder, queue, model, onProcessor: () => currentNotesProvider() === 'local' && 'onProcessor' in engine && engine.onProcessor(),
    send: (v) => {
      win?.webContents.send('conversations:changed', v)
      if (v.chips.length === 1 && v.chips[0].kind === 'meeting') win?.webContents.send('chat:changed', { ...v, meetingId: v.chips[0].id })
    }, sendList: (l) => win?.webContents.send('conversations:list', l),
    waitsForMeeting, waitsForModel: () => !notesReady(),
    // a meeting read in ahead during a recording only where reading ahead is allowed (32 GB and up; the fake Mac is big)
    warmAllowed: () => !activeMeeting() || (isFake() ? !smallMac : readAheadAllowed(os.totalmem())),
    propose: (tool, args) => proposals.propose(tool, args),
  })
  // what the assistant proposes waits on the AI panel's card; Apply runs that very AI-app tool
  const proposals = createProposals({ store, run: (tool, args) => runTool(tool, args, 'assistant'), send: (l) => win?.webContents.send('proposals:changed', l),
    confirm: () => loadSettings(settingsFile).aiConfirmChanges !== false, changes: () => !!loadSettings(settingsFile).aiAppChanges })
  ipcMain.handle('proposals:list', () => proposals.list())
  ipcMain.handle('proposals:apply', (_e, id: unknown) => typeof id === 'string' && proposals.apply(id))
  ipcMain.handle('proposals:reject', (_e, id: unknown) => typeof id === 'string' && proposals.reject(id))
  ipcMain.handle('proposals:confirm', () => loadSettings(settingsFile).aiConfirmChanges !== false)
  ipcMain.handle('proposals:set-confirm', (_e, on: unknown) => {
    if (typeof on === 'boolean') updateSettings(settingsFile, { aiConfirmChanges: on ? undefined : false })
    return loadSettings(settingsFile).aiConfirmChanges !== false
  })
  // tests: the stand-in model makes no tool calls, so a proposal comes in as the agent's would
  if (isFake()) Object.assign(((globalThis as Record<string, unknown>).__fake__ ??= {}) as object, { propose: (o: { tool: string; args: unknown }) => proposals.propose(o.tool, o.args) })
  const validChips = (value: unknown): value is ContextChip[] => Array.isArray(value) && value.length <= 40 && value.every(c =>
    c && (c.kind === 'meeting' || c.kind === 'folder') && isId(c.id)) && new Set(value.map(c => `${c.kind}:${c.id}`)).size === value.length
  ipcMain.handle('conversations:current', (_e, chips: unknown, fresh: unknown) => {
    if (!validChips(chips)) throw new Error('Invalid context')
    const id = library.current(chips.map(({ kind, id }) => ({ kind, id })), fresh === true)
    win?.webContents.send('conversations:list', conversations.list())
    return id
  })
  ipcMain.handle('conversations:context', (_e, id: unknown, chips: unknown) => {
    if (!isId(id) || !validChips(chips)) throw new Error('Invalid context')
    conversations.context(id, chips.map(({ kind, id }) => ({ kind, id })))
  })
  ipcMain.handle('conversations:remove-context', (_e, id: unknown, chip: unknown) => {
    const chips = [chip]
    if (!isId(id) || !validChips(chips)) throw new Error('Invalid context')
    conversations.removeContext(id, { kind: chips[0].kind, id: chips[0].id })
  })
  ipcMain.handle('conversations:draft', (_e, id: unknown, text: unknown) => {
    if (!isId(id) || typeof text !== 'string' || text.length > 4000) throw new Error('Invalid draft')
    conversations.draft(id, text)
  })
  ipcMain.handle('conversations:targets', (_e, query: unknown) => library.targets(typeof query === 'string' ? query.slice(0, 200) : ''))
  // Compatibility bridge for older renderer clients; all storage and answers now use conversations.
  const meetingChat = (id: string) => library.current([{ kind: 'meeting', id }])
  ipcMain.handle('chat:get', (_e, id: unknown) => isId(id) && store.meeting(id) ? { ...conversations.view(meetingChat(id)), meetingId: id } : undefined)
  ipcMain.handle('chat:ask', (_e, id: unknown, q: unknown) => { if (!askUnavailable() && isId(id) && store.meeting(id) && typeof q === 'string') conversations.ask(meetingChat(id), q) })
  ipcMain.on('chat:stop', (_e, id: unknown) => { if (isId(id) && store.meeting(id)) conversations.stop(meetingChat(id)) })
  ipcMain.handle('chat:clear', (_e, id: unknown) => { if (isId(id) && store.meeting(id)) {
    conversations.stop(meetingChat(id))
    library.current([{ kind: 'meeting', id }], true); conversations.refresh()
  } })
  ipcMain.handle('conversations:list', () => conversations.list())
  ipcMain.handle('conversations:get', (_e, id: unknown) => (isId(id) ? conversations.view(id) ?? null : null))
  ipcMain.handle('conversations:ask', (_e, id: unknown, q: unknown) => {
    if ((id !== null && !isId(id)) || typeof q !== 'string' || !q.trim()) return null
    if (askUnavailable()) return { waitsForMeeting: true }
    // the person's own question: the agent may propose changes for them to apply
    const result = conversations.ask(id, q, { propose: true })
    return result.waitsForTranscript ? { waitsForTranscript: true } : result.id
  })
  ipcMain.on('conversations:stop', (_e, id: unknown) => { if (isId(id)) conversations.stop(id) })
  ipcMain.handle('conversations:regenerate', (_e, id: unknown, turnId: unknown) => {
    if (!isId(id) || typeof turnId !== 'number' || !Number.isSafeInteger(turnId) || turnId <= 0) return null
    if (askUnavailable()) return { waitsForMeeting: true }
    const result = conversations.regenerate(id, turnId)
    return result.waitsForTranscript ? { waitsForTranscript: true } : result.id
  })
  ipcMain.on('conversations:warm', (_e, id: unknown) => { if (isId(id)) conversations.warm(id) })
  ipcMain.handle('conversations:rename', (_e, id: unknown, title: unknown) => { if (isId(id) && typeof title === 'string') conversations.rename(id, title) })
  ipcMain.handle('conversations:delete', (_e, id: unknown) => { if (isId(id)) conversations.remove(id) })
  // a meeting's two tracks, once recording has finished them (fake mode writes wav stand-ins)
  const audioKinds: AudioExt[] = isFake() && process.env.YOGURT_FAKE_AUDIO_M4A === '1' ? ['m4a'] : audioExts(process.platform, isFake())
  const meetingDir = (id: string) => join(userDataDir(), 'meetings', id)
  const finishedMeeting = (id: string) => { const m = store.meeting(id); return !!m && m.state !== 'recording' }
  protocol.handle(AUDIO_SCHEME, createAudioHandler({ dirOf: meetingDir, known: finishedMeeting, ready: async (id) => { await rejoined; await recordingSettled(id); if (isFake()) await waitForFakeAudioMetadata() }, exts: audioKinds }))
  ipcMain.handle('audio:delete', (_e, id: unknown) => isId(id) ? removeRecording(id) : 'missing')
  ipcMain.handle('audio:tracks', async (_e, id: unknown) => {
    if (!isId(id) || !finishedMeeting(id)) return []
    // a join (after the meeting, or left over from a crash and redone at launch) rewrites the files: wait for it, 30 s at most
    await Promise.all([recordingSettled(id), rejoined])
    return (['me', 'them'] as const).filter((t) => !!trackFile(meetingDir(id), t, audioKinds))
  })
  // the mic picker under the note's bar: the mics, the chosen one, and switching while recording
  hookMics({ helper: micListHelper(process.platform) === 'system' || isFake() ? runHelper : audioHelper.run, settingsFile, send: (channel, payload) => win?.webContents.send(channel, payload) })
  hookShare({ store, window: () => win, includeRecordingCredit: () => includesRecordingCredit(loadSettings(settingsFile)), clean: () => readsClean(loadSettings(settingsFile)) })
  const foldersChanged = () => { win?.webContents.send('folders:changed'); folderSuggestions.refresh() }
  hookFolders({ store, changed: foldersChanged })
  hookBuddy({ store, file: settingsFile, webhooks, eventsOn: (at) => eventsOn(at), window: () => win, changed: () => { win?.webContents.send('meetings:changed'); menuPanel?.send('tasks:changed'); void dueNotifier?.refresh() }, me, google: () => googleCalendar,
    ...(isFake() ? { reminders: async () => 'fake-reminder' } : {}) })
  hookLinks({ store, changed: () => win?.webContents.send('meetings:changed') })
  // tasks and Apple Reminders both ways, off unless turned on; fake mode keeps its reminders in memory
  const remindersSync = createRemindersSync({ store, settingsFile, backend: isFake() ? memoryReminders() : appleReminders(), supported: process.platform === 'darwin' || isFake(),
    tick: tickTask, editNote, tasksChanged: tasksTouched, notify: (s) => { if (win && !win.isDestroyed()) win.webContents.send('reminders:changed', s) } })
  hookReminders(remindersSync)
  remindersSync.start()
  app.on('will-quit', () => remindersSync.stop())
  // people from the Mac's Contacts and a CRM; the CRM token only with a real keychain (no scrambled fallback), never sent back
  const sendContacts = (status: ContactsStatus) => { if (win && !win.isDestroyed()) win.webContents.send('contacts:changed', status) }
  const strictKeychain = () => safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  const contacts = createContacts({ store, settingsFile, macSupported: process.platform === 'darwin' && !isFake(),
    readMac: () => readMacContacts(),
    seal: (plain) => { if (!strictKeychain()) throw new Error('no keychain'); return safeStorage.encryptString(plain).toString('base64') },
    open: (sealed) => { if (!strictKeychain()) throw new Error('no keychain'); return safeStorage.decryptString(Buffer.from(sealed, 'base64')) },
    peopleChanged: () => sendContacts(contacts.status()), notify: sendContacts })
  hookContacts(contacts)
  // every meeting to one file and back; what an import adds shows up on home
  /** a finished meeting's recordings as they were made, one per side: what AI apps are given and what the export folder gets */
  const recordingFiles = async (id: string) => {
    await rejoined; await recordingSettled(id)
    return (['me', 'them'] as const).flatMap((track) => { const path = trackFile(meetingDir(id), track, audioKinds); return path ? [{ track, path }] : [] })
  }
  hookBackup({ getRecordingIndicator: () => visibilityOf(loadSettings(settingsFile), platform).recordingIndicator,
    setRecordingIndicator: preferences.setRecordingIndicator, db: store.db, meetingsDir: join(userDataDir(), 'meetings'), window: () => win, recording: () => !!activeMeeting() || !!resumingId,
    changed: () => { win?.webContents.send('meetings:changed'); win?.webContents.send('conversations:list', conversations.list()); void indexer.refresh(); folderSuggestions.refresh() },
    beforeExport: () => { notes.retryDrafts(); return notes.pendingDraftId() } })
  // a copy of each meeting in the person's own folder, kept up to date; the database itself stays here
  hookAutoExport({ settingsFile, indexFile: join(userDataDir(), 'auto-export.json'), store, window: () => win, audio: recordingFiles,
    credit: () => includesRecordingCredit(loadSettings(settingsFile)), busy: (id) => ['waiting', 'writing'].includes(notes.view(id).status) })
  // team sync with a Meeting Buddy server (teamSync/): nothing at all happens until the person connects one. The session
  // token only ever sealed (secretVault, as Google's); meetings stay private unless shared one by one
  const teamSync = createTeamSync({ store, openExternal: (url) => shell.openExternal(url), holderName: me,
    seal: (plain) => vault.seal(plain), open: (sealed) => vault.open(sealed),
    localChanged: ({ meetings, tasks, time }) => { if (meetings) { win?.webContents.send('meetings:changed'); liveChat?.recordingChanged() } if (tasks) tasksTouched(); if (time) win?.webContents.send('time:changed') },
    emit: (e) => { if (win && !win.isDestroyed()) win.webContents.send('team:changed', e); if (e.type === 'status') liveChat?.sessionChanged() },
    emitLeases: (l) => { if (win && !win.isDestroyed()) win.webContents.send('team:lease-changed', l) },
    // the server keeps one recording per meeting: the larger side's
    audioFile: async (id) => {
      const sized = await Promise.all((await recordingFiles(id)).map(async (f) => ({ path: f.path, size: (await stat(f.path).catch(() => null))?.size ?? 0 })))
      return sized.sort((a, b) => b.size - a.size)[0]?.path ?? null
    } })
  teamAuthCallback = (url) => { teamSync.handleAuthCallback(url) }
  // a calendar meeting's recording holds the team's lease for it; alone or offline this does nothing and never holds up recording
  onMeetingStart((m) => {
    const lease = teamSync.recordingStarted(m.id).catch((e) => console.warn('TEAM lease failed', e instanceof Error ? e.message : e))
    // the chat's room may name the calendar event only once the lease is held; five seconds at most
    void Promise.race([lease, new Promise((r) => setTimeout(r, 5000))]).then(() => { if (activeMeeting()?.id === m.id) liveChat?.recordingStarted() })
  })
  onMeetingStop((m) => { void teamSync.recordingStopped(m.id).catch((e) => console.warn('TEAM lease release failed', e instanceof Error ? e.message : e)) })
  hookTeamSync(teamSync)
  teamSync.start()
  // the live team chat beside a recording (liveChat/): beta, and off nothing of it runs. A meeting is unknown to the server
  // until a team member is found in it or a code is asked for
  const chatShield = createPresentation({ watch: platform === 'darwin' && !isFake() ? helperScreenWatch(helperPath) : null, changed: () => liveChat?.shieldChanged() })
  const chatWindow = createLiveChatWindow({ os: platform, background: BACKGROUND, openExternal: openExternally, focused: () => liveChat?.looked(), closed: () => liveChat?.windowClosed() })
  const attendance = createOwnAttendance({ watch: !caps.callNames || isFake() ? () => ({ stop() {} }) : helperWatch(helperPath), myNames: () => [me(), macName()], left: () => liveChat?.leftCall() })
  const chatNotices = new Map<Notification, LiveChatNotice>()
  const chat = liveChat = createLiveChat({
    session: () => teamSync.session(), stream: (to) => teamSync.chatStream(to),
    supported: platform === 'darwin',
    enabled: () => teamLiveChatOn(loadSettings(settingsFile)), setEnabled: (on) => { updateSettings(settingsFile, { teamLiveChat: on }) },
    deviceId: () => {
      const id = loadSettings(settingsFile).teamChatDevice ?? randomUUID()
      if (loadSettings(settingsFile).teamChatDevice !== id) updateSettings(settingsFile, { teamChatDevice: id })
      return id
    },
    recording: () => {
      const id = activeMeeting()?.id, m = id ? store.meeting(id) : undefined
      if (!m) return null
      const title = m.titleSource === 'generic' ? t(LIVE_CHAT_TEXTS.title, { name: me(), time: new Date(m.startedAt).toLocaleTimeString(localeTag(app.getSystemLocale()), { hour: '2-digit', minute: '2-digit' }) }) : m.title
      return { id: m.id, title, paused: recordingPaused(m.id), shared: m.visibility === 'shared', attendees: m.attendees }
    },
    lease: (id) => teamSync.heldLease(id), adoptLease: (id, key) => { void teamSync.adoptLease(id, key).catch(() => undefined) },
    recordedElsewhere: (id) => teamSync.recordedElsewhere(id), eventId: (key) => teamSync.eventOf(key),
    canRecord: () => !activeMeeting() && !resumingId && !finishing && !!setup.installed()?.asr && !['denied', 'restricted'].includes(platform === 'linux' ? '' : systemPreferences.getMediaAccessStatus('microphone')),
    microphone: async () => {
      const access = (await permissions.status()).mic
      return (access === 'unknown' ? await permissions.request('mic') : access) === 'granted'
    },
    startRecording: async ({ title, resume }) => {
      const again = resume ? await resumeRecording(resume) : null
      const r = again && 'id' in again ? again : await recordingControls?.start({ title })
      return r && 'id' in r && !('alreadyRecording' in r && r.alreadyRecording) ? r.id : null
    },
    pauseRecording: (id, paused) => recordingControls?.pause(id, paused) ?? false,
    stopRecording: (id) => { if (activeMeeting()?.id === id) stopMeeting(id, 'team-chat') },
    renameMeeting: (id, title) => { renameMeeting(id, title) },
    keptRoom: (id) => chatRoomOf(loadSettings(settingsFile), id), keepRoom: (id, room) => { updateSettings(settingsFile, { teamChatRooms: withChatRoom(loadSettings(settingsFile), id, room) }) },
    hostedHere: (room) => chatHostedHere(loadSettings(settingsFile), room), keepHosted: (room, epoch) => { updateSettings(settingsFile, { teamChatHosted: withChatHosted(loadSettings(settingsFile), room, epoch) }) },
    shield: chatShield, window: chatWindow, attendance,
    protectMain: (on) => {
      if (!win || win.isDestroyed() || platform === 'linux') return false
      if (win.isContentProtected() !== on) win.setContentProtection(on)
      return win.isContentProtected()
    },
    mainProtected: () => !!win && !win.isDestroyed() && win.isContentProtected(),
    mainFocused: () => !!win && !win.isDestroyed() && win.isVisible() && win.isFocused(),
    // never a name, a title or a word of the chat
    notify: (kind) => {
      if (isFake() || BACKGROUND || !Notification.isSupported()) return
      const n = new Notification({ title: 'Meeting Buddy', body: t(LIVE_CHAT_TEXTS[kind]), silent: true })
      chatNotices.set(n, kind)
      n.on('click', () => { chatNotices.delete(n); showMain(); win?.webContents.send('liveChat:open') })
      n.on('close', () => chatNotices.delete(n))
      n.show()
    },
    clearNotices: (kinds) => { for (const [n, kind] of chatNotices) if (kinds.includes(kind)) { chatNotices.delete(n); n.close() } },
    qr: (text) => `data:image/svg+xml;base64,${Buffer.from(renderSVG(text, { border: 2 })).toString('base64')}`,
    readFile: (path) => readFile(path),
    changed: () => {
      if (win && !win.isDestroyed()) win.webContents.send('liveChat:changed', chat.state('main'))
      if (chatWindow.isOpen()) chatWindow.send('liveChat:changed', chat.state('window'))
    },
  })
  const chatParent = () => BrowserWindow.getFocusedWindow() ?? win
  hookLiveChat({
    chat, surface: (sender) => (win && !win.isDestroyed() && sender === win.webContents ? 'main' : chatWindow.owns(sender) ? 'window' : null),
    pick: async () => {
      const o = { properties: ['openFile' as const, 'multiSelections' as const] }, parent = chatParent()
      const r = parent ? await dialog.showOpenDialog(parent, o) : await dialog.showOpenDialog(o)
      return r.canceled ? [] : Promise.all(r.filePaths.map(async (path) => ({ path, name: basename(path), size: (await stat(path)).size, mime: chatMime(path) })))
    },
    save: async (_surface, name, bytes) => {
      const o = { defaultPath: join(app.getPath('downloads'), basename(name)) }, parent = chatParent()
      const r = parent ? await dialog.showSaveDialog(parent, o) : await dialog.showSaveDialog(o)
      if (r.canceled || !r.filePath) return false
      const b = await bytes()
      if (!b) return null
      await saveReceived(r.filePath, b)
      return true
    },
  })
  liveChatPage = { gone: () => { void chat.setSidebarOpen(false); void chat.setSavedOpen(false) }, looked: chat.looked }
  heldForChat = chat.holds
  onMeetingStop((m) => chat.recordingStopped(m.id))
  onMeetingChange(() => chat.recordingChanged())
  onRecordingEvent((e) => { if (e.t === 'paused') chat.recordingChanged() })
  powerMonitor.on('resume', () => chat.woke())
  chat.start()
  app.on('will-quit', () => teamSync.stop())
  // AI apps change things only through the functions behind the app's own buttons
  const noteSaved = (id: string, r: ReturnType<typeof notes.replace>) => {
    if (r === 'saved') { store.touchMeeting(id); announce(id); win?.webContents.send('meetings:changed'); tasksTouched() }
    return r
  }
  hookImportExport({
    window: () => win, tasks: () => store.tasks(), tasksOf: (id) => store.tasks({ meetingId: id }).length, imported: (title, mine) => store.hasNote(title, mine),
    createNote: (title, mine) => { const m = createNote({ title }); return noteSaved(m.id, notes.replace(m.id, 'mine', mine)) === 'saved' ? m.id : undefined },
  })
  const meetingActions: McpApp = {
    ask: (question, chips) => conversations.askOnce(question, chips),
    comingUp: () => calendarComingUp(),
    calendarDay: (at) => calendarDay(at),
    settings: () => preferences.read(),
    changed: (what) => { if (what === 'folders') foldersChanged(); else if (what === 'tasks') tasksTouched(); else win?.webContents.send('meetings:changed') },
    tickTask,
    editNote,
    // a meeting from another notes app: on home, in the library for Ask, and offered a folder like any other
    imported: (id) => { win?.webContents.send('meetings:changed'); void indexer.schedule(); folderSuggestions.schedule(id) },
    rename: (id, title) => !!renameMeeting(id, title),
    setAttendees: (id, people) => setPeople(id, people),
    linkEvent: (id, eventId, day) => linkMeetingEvent(id, eventId, day).catch(() => false),
    unlinkEvent: (id) => !!unlinkEvent(id),
    trash: (id) => trashMeeting(id),
    restore: (id) => restoreMeeting(id),
    createNote: (o) => createNote(o),
    setMyNotes: (id, md) => noteSaved(id, notes.replace(id, 'mine', md)),
    setSummary: (id, md) => noteSaved(id, notes.replace(id, 'enhanced', md)),
    rewriteSummary: (id, instruction) => (['waiting', 'writing'].includes(notes.view(id).status) || !writeAgain(id, instruction) ? 'busy' : 'queued'),
    notesReady,
    startRecording: (o) => recordingControls?.start(o) ?? Promise.resolve({ error: 'failed' as const }),
    pauseRecording: (id, paused) => recordingControls?.pause(id, paused) ?? false,
    stopRecording: (id) => { if (activeMeeting()?.id !== id) return false; stopMeeting(id, 'ai-app'); return true },
    recording: () => activeMeeting(),
    setJargon: (terms) => preferences.setJargon(terms),
    setSpoken: (v) => preferences.setSpoken(v),
    setSummaryLanguage: (v) => preferences.setSummaryLanguage(v),
    setTranscriptionTiming: v => preferences.setTranscriptionTiming(v),
    setSummaryTiming: v => preferences.setSummaryTiming(v),
  }
  const importer = meetingImporter({ store, me, app: meetingActions }, () => undefined, () => {})
  const granolaRows = () => store.db.prepare("SELECT source_id, attendees FROM meetings WHERE source = 'import' AND source_id GLOB 'granola:*'").all() as { source_id: string; attendees: string }[]
  hookGranola({
    settingsFile, usedGranola, window: () => win, save: importer.one,
    sourceIds: () => granolaRows().map(row => row.source_id),
    garbledSourceIds: () => granolaRows().filter(row => garbledPeople(JSON.parse(row.attendees))).map(row => row.source_id),
    recording: () => !!activeMeeting() || !!resumingId,
    previouslyImported: () => !!store.db.prepare("SELECT 1 FROM meetings WHERE source = 'import' AND source_id GLOB 'granola:*' LIMIT 1").get(),
  })
  const mcpHook = hookMcp({
    store, profile: userDataDir(), me, version: app.getVersion(),
    enabled: () => !!loadSettings(settingsFile).aiApps, setEnabled: (on) => { updateSettings(settingsFile, { aiApps: on || undefined }) },
    changesEnabled: () => !!loadSettings(settingsFile).aiAppChanges, setChangesEnabled: (on) => { updateSettings(settingsFile, { aiAppChanges: on || undefined }) },
    app: meetingActions,
    audio: recordingFiles,
    send: (clients) => { quietStart?.clients(clients.length); win?.webContents.send('mcp:clients', clients) },
  })
  // agents on this computer polling for meetings over HTTP (Settings → Connections → Local API): writes go through the same functions
  // its task, day, person and new-note routes are the AI-app tools themselves
  const runTool = async (tool: string, args: Record<string, unknown>, from: 'local-api' | 'assistant' = 'local-api') => (await mcpHook).run(tool, args, from)
  hookLocalApi({ file: settingsFile, store, version: app.getVersion(), me, seal: sealSecret, open: openSecret,
    setSummary: meetingActions.setSummary, setMyNotes: meetingActions.setMyNotes, run: runTool,
    time: { list: (f) => timeTracking.list(f), summary: async (r) => timeTracking.summary(r, await plannedEvents(r.from, r.to).catch(() => [])) } })
  // notes only for a meeting that exists: saving one for an unknown id would throw (its row must exist)
  const known = (id: unknown): id is string => isId(id) && !!store.meeting(id)
  ipcMain.handle('notes:get', (_e, id: unknown) => (isId(id) ? notes.view(id) : undefined))
  const saveEdit = (id: unknown, side: unknown, md: unknown, revision: unknown): NoteSaveResult => {
    if (!isId(id) || typeof md !== 'string' || !Number.isSafeInteger(revision) || Number(revision) < 1 || (side !== 'mine' && side !== 'enhanced')) return { revision: Number(revision) || 0, status: 'failed', retained: false }
    if (side === 'mine') return notes.setMine(id, md, Number(revision))
    const r = notes.setEnhanced(id, md, Number(revision))
    // its tasks and timeline were read again (store.setNotes): Today and Timeline follow
    if (r.status === 'saved') tasksTouched()
    return r
  }
  ipcMain.handle('notes:set-mine', (_e, id: unknown, md: unknown, revision: unknown) => saveEdit(id, 'mine', md, revision))
  ipcMain.handle('notes:set-enhanced', (_e, id: unknown, md: unknown, revision: unknown) => saveEdit(id, 'enhanced', md, revision))
  // the editor is going away (unmount, a closing window): its typed task lines are taken as they are
  ipcMain.on('notes:flush-sync', (e, id: unknown, side: unknown, md: unknown, revision: unknown) => {
    const r = saveEdit(id, side, md, revision)
    if (side === 'mine' && r.status === 'saved' && known(id)) store.settleNoteTasks(id)
    e.returnValue = r
  })
  ipcMain.on('notes:settle-tasks', (_e, id: unknown) => { if (known(id)) store.settleNoteTasks(id) })
  ipcMain.on('notes:kept-edits', (_e, id: unknown) => { if (known(id)) notes.keptEdits(id) })
  ipcMain.handle('notes:dismiss-people-change', (_e, id: unknown, membership: unknown) => {
    if (known(id) && typeof membership === 'string') notes.dismissPeopleChange(id, membership)
  })
  ipcMain.handle('notes:stop', (_e, id: unknown) => { if (known(id)) return notes.stop(id) })
  // "Write again", from the note or an AI app; false when it can't start now
  const writeAgain = (id: unknown, note: unknown): boolean => {
    const instruction = rewriteNote(note)
    if (!known(id) || instruction === undefined || transcriptionBusy(store.meeting(id)?.transcriptionState)) return false
    void notes.writeAgain(id, instruction, true)
    return true
  }
  ipcMain.handle('notes:write-again', (_e, id: unknown, note: unknown) => { writeAgain(id, note) })
  // voice ideation: a recording of one person thinking out loud, summarised with a framework (notes/ideation.ts)
  const setNoteKind = (id: unknown, kind: unknown, framework?: unknown): boolean => {
    if (!known(id) || !isNoteKind(kind) || (framework != null && !isIdeationFramework(framework))) return false
    const ok = store.setNoteKind(id, kind, framework as IdeationFramework | null | undefined)
    if (ok) win?.webContents.send('meetings:changed')
    return ok
  }
  ipcMain.handle('ideation:set-note-kind', (_e, id: unknown, kind: unknown, framework?: unknown) => setNoteKind(id, kind, framework))
  ipcMain.handle('ideation:generate-summary', (_e, id: unknown, framework: unknown) => {
    if (!isIdeationFramework(framework) || !known(id) || activeMeeting()?.id === id) return false
    return setNoteKind(id, 'ideation', framework) && writeAgain(id, undefined)
  })
  app.on('will-quit', () => engine.dispose())
  // an earlier quit or crash may have left parts unjoined: try again now
  const rejoined = rejoinInterrupted(join(userDataDir(), 'meetings'), async dir => {
    const id = basename(dir), meeting = store.meeting(id)
    if (!meeting || meeting.trashedAt != null || activeMeeting() || resumingId) return
    await joinParts(dir)
  })
  // meetings whose notes a quit or crash cut short: caught up once the models are ready, one at a time
  let caughtUp = false
  // and meetings not in the library yet (or changed since) are indexed, once nothing else is waiting
  const catchUp = () => { if (!caughtUp && setup.state.phase === 'ready') { caughtUp = true; void Promise.all([rejoined.catch(e => console.warn('audio startup repair retained its files', e)), launched]).then(() => { notes.recover(); folderSuggestions.refresh(); launchIndexed = true; void indexer.schedule() }) } }
  setup.onState(catchUp)
  // meetings recorded before the speech model was in (#30): transcribed from their saved recording once it is, one at
  // a time and never while recording (a new recording pauses it; it carries on after)
  const transcribeWaiting = async () => {await rejoined.catch(()=>{});await savedTranscriptions.pump()}
  setup.onState(() => void transcribeWaiting())
  // at launch too, when the model is already in and setup has nothing new to say
  void transcribeWaiting()
  // tests: a recorded meeting back to "recorded before the speech model was in", and the catch-up run now
  if (isFake()) Object.assign(((globalThis as Record<string, unknown>).__fake__ ??= {}) as object, {
    untranscribe: () => { const id = store.meetings({ limit: 1 })[0].id; store.deleteSegments(store.segments(id).map((x) => x.id)); store.updateMeeting(id, { transcriptionPending: true }); return id },
    transcribeWaiting: () => transcribeWaiting(),
  })
  onMeetingStopSaved(() => void transcribeWaiting())
  app.on('will-quit', killAllWatches)
  app.on('will-quit', killAllHelpers)
  let flushToken = 0
  const flushRenderer = (): Promise<boolean> => {
    const window = win
    if (!window || window.isDestroyed() || window.webContents.isLoadingMainFrame()) return Promise.resolve(true)
    const token = ++flushToken
    return new Promise((resolve) => {
      const done = (saved: boolean) => { clearTimeout(timer); ipcMain.removeListener('notes:flushed', heard); resolve(saved) }
      const heard = (e: Electron.IpcMainEvent, reply: unknown, saved: unknown) => { if (e.sender === window.webContents && reply === token) done(saved === true) }
      const timer = setTimeout(() => done(false), 5000)
      ipcMain.on('notes:flushed', heard)
      window.webContents.send('notes:flush-request', token)
    })
  }
  // The active meeting keeps its id while paused and clears it on stop.
  const waitForRecordingChoice = recordingQuitGuard(() => activeMeeting()?.id, async signal => {
    showMain()
    const options = { type: 'question' as const, message: t('Stop recording and quit?'),
      buttons: [t('Cancel'), t('Stop and Quit')], defaultId: 0, cancelId: 0, noLink: true, signal }
    const answer = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    return answer.response === 1
  })
  let sessionEnding = false
  // On macOS this also covers logout. Other platforms only prompt for an explicit menu command.
  if (process.platform === 'darwin') powerMonitor.on('shutdown', () => { sessionEnding = true; app.quit() })
  // Flush the last keystroke and retained drafts before the existing recording/transcription shutdown.
  const resumeEditing = () => {
    finishing = false; allowQuit = false; discardUnsaved = false; sessionEnding = false
    // a quit called off: the next one is the person's only if they ask again (#147)
    quitCalledOff()
    uploads.resume(); savedTranscriptions.resume()
    win?.webContents.send('notes:flush-request', null)
  }
  app.on('browser-window-created', (_e, window) => {
    window.webContents.on('will-prevent-unload', (e) => {
      if (window !== win) return
      // Only the explicit native discard choice may override the renderer's final handoff veto.
      if (allowQuit && discardUnsaved) e.preventDefault()
      else if (finishing || allowQuit) resumeEditing()
    })
  })
  app.on('before-quit', (e) => {
    if (allowQuit) return
    e.preventDefault()
    if (finishing || waitForRecordingChoice(sessionEnding)) return
    finishing = true
    // #127: a quit left no line of its own, so what it stopped (whisper-server loading) looked like a crash
    console.info('APP quitting')
     savedTranscriptions.shutdown()
    void (async () => {
      const flushed = await flushRenderer()
      const saved = notes.retryDrafts()
      if (!flushed || !saved) {
        const options = { type: 'warning' as const, title: t("Yogurt couldn't finish saving"),
          message: t("Yogurt couldn't finish saving"), detail: t('Return to your notes to try again. Quitting now may discard your latest changes.'),
          buttons: [t('Return to notes'), t('Quit without saving')], defaultId: 0, cancelId: 0, noLink: true }
        const answer = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
        if (answer.response !== 1) {
          const id = notes.pendingDraftId()
          if (id) goTo(`/note/${id}`); else showMain()
          return
        }
        discardUnsaved = true
      }
      try { store.settlePendingNoteTasks() } catch (err) { console.error('could not settle typed tasks on quit', err) }
      // If final unload is vetoed, the resumed UI must describe the same stopped capture.
      const recording = activeMeeting()
      if (recording) stopMeeting(recording.id, 'quit')
      // Music, recorder files and transcription still receive the same bounded graceful shutdown.
      // the companion says goodbye on the network (so the phone sees the computer leave), for half a second at most
      const companionStopped = Promise.race([companion?.stop(), new Promise((r) => setTimeout(r, 500))])
      await Promise.all([media.resume(), settleRecording().then(() => settleTranscription()), companionStopped, liveChat?.quit()])
      allowQuit = true
      finishQuit()
    })().catch((err) => console.error('quit was cancelled because saving or shutdown failed', err)).finally(() => {
      if (!allowQuit) resumeEditing()
    })
  })
  app.on('will-quit', stopTranscriptionServer)
  app.on('will-quit', stopTiming)
  const reminder = createRecordingReminder(() => recordingReminderOn(loadSettings(settingsFile)))
  onMeetingStart(reminder.started)
  onMeetingStop(reminder.stopped)
  ipcMain.handle('meetings:take-recording-reminder', () => reminder.take())
  onMeetingChange(() => win?.webContents.send('meetings:changed'))
  ipcMain.handle('meetings:get', (_e, id: unknown) => {
    const m = isId(id) ? getMeeting(id) : undefined
    if (m) store.noteOpened(m.id)
    return m && { ...m, ...(recordingPaused(m.id) ? { paused: true } : {}) }
  })
  // the person's own title for a note
  ipcMain.handle('meetings:rename', (_e, id: unknown, title: unknown) => { if (isId(id) && typeof title === 'string') renameMeeting(id, title) })
  // who was there, by hand, or from a calendar event picked for the note: unedited notes are written again with them
  ipcMain.handle('meetings:rename-attendee', (_e, id: unknown, index: unknown, name: unknown, expected: unknown, email: unknown) => {
    if (email !== undefined && email !== null && typeof email !== 'string') return false
    if (!isId(id) || typeof index !== 'number' || typeof name !== 'string') return false
    const before = store.meeting(id)
    const person = before?.attendees[index]
    if (!person || !expected || typeof expected !== 'object') return false
    const previous = expected as { name?: unknown; email?: unknown }
    if (person.email ? previous.email !== person.email : previous.email != null || previous.name !== person.name) return false
    if (!store.renameAttendee(id, index, name, email)) return false
    notes.renamed(id, before.attendees, publishMeetingChange(id).attendees)
    win?.webContents.send('calendar:changed')
    void indexer.refresh()
    return true
  })
  ipcMain.handle('meetings:change-attendee', (_e, id: unknown, action: unknown, person: unknown, index: unknown) => {
    if (!isId(id) || !changeAttendee(id, action, person, index)) return false
    notes.applyPeople(id)
    return true
  })
  const setPeople = (id: unknown, people: unknown): boolean => {
    if (!isId(id) || !setAttendees(id, people)) return false
    notes.applyPeople(id)
    return true
  }
  ipcMain.handle('meetings:set-attendees', (_e, id: unknown, people: unknown) => { setPeople(id, people) })
  /** true: linked (null unlinks); an event not on the calendar that day throws */
  const linkMeetingEvent = async (id: unknown, eventId: unknown, day?: unknown): Promise<boolean> => {
    const m = isId(id) ? store.meeting(id) : undefined
    if (!m) return false
    if (eventId === null) return !!unlinkEvent(m.id)
    if (typeof eventId !== 'string') return false
    const at = day ?? m.eventStartedAt ?? m.startedAt
    if (typeof at !== 'number' || !Number.isFinite(at) || !Number.isFinite(new Date(at).getTime())) throw new Error('Invalid calendar day')
    const event = (await eventsOn(at, 'link-event')).find((e) => matchesEvent(e, eventId))
    if (!event) throw new Error('Calendar event unavailable')
    if (!linkEvent(m.id, event)) return false
    notes.applyPeople(m.id)
    return true
  }
  ipcMain.handle('meetings:link-event', async (_e, id: unknown, eventId: unknown, day?: unknown) => { await linkMeetingEvent(id, eventId, day) })
  // gone for good, audio too; never while it records
  const removeForGood = (id: unknown) => id === resumingId ? Promise.resolve('failed' as const) : isId(id) && stopSavePending(id) ? Promise.resolve('save-pending' as const) : deleteMeeting(id, {
    store, dirOf: meetingDir,
    cancel: (id) => { queue.cancel(id); conversations.forgetMeeting(id); indexer.forget(id) },
    // Actual writer completion: deleteMeeting refuses deletion if this wait times out.
    settle: async (id) => { await Promise.all([recordingFinished(id), transcriptFinished(id)]) },
    removed: (id) => {
      notes.forgetDrafts(id)
      win?.webContents.send('meetings:changed'); win?.webContents.send('folders:changed')
      // the note on screen was this one: back home
      if (route === `/note/${id}`) { route = ''; win?.webContents.send('nav:go', route) }
    },
  })
  ipcMain.handle('meetings:delete', (_e, id: unknown) => removeForGood(id))
  // Delete in a list or a note: to the Trash, kept until restored or deleted for good there (30 days at most)
  const trashMeeting = (id: unknown) => id === resumingId ? 'failed' as const : isId(id) && stopSavePending(id) ? 'save-pending' as const : moveToTrash(id, {
    store,
    moved: (id) => {
      indexer.forget(id)
      win?.webContents.send('meetings:changed'); win?.webContents.send('folders:changed')
      if (route === `/note/${id}`) { route = ''; win?.webContents.send('nav:go', route) }
    },
  })
  ipcMain.handle('meetings:trash', (_e, id: unknown) => trashMeeting(id))
  const restoreMeeting = (id: unknown): boolean => {
    if (!isId(id) || store.meeting(id)?.trashedAt == null) return false
    store.restoreMeeting(id); indexer.restored(id)
    win?.webContents.send('meetings:changed'); win?.webContents.send('folders:changed')
    return true
  }
  ipcMain.handle('meetings:restore', (_e, id: unknown) => { restoreMeeting(id) })
  ipcMain.handle('meetings:trashed', () => store.trashed())
  ipcMain.handle('meetings:empty-trash', () => emptyTrash({ store, remove: removeForGood }))
  // a meeting in the Trash for 30 days goes for good: at launch, and twice a day for a Yogurt that stays open
  const purge = () => void purgeTrash({ store, remove: removeForGood })
  purge(); setInterval(purge, 12 * 60 * 60 * 1000).unref()
  const tidyPrepared = () => {
    try {
      // Keep on-screen drafts and any on-disk capture, even if its state was never saved.
      const discussed = new Set(library.conversations().filter(c => c.draft || c.draftChips.length || library.turns(c.id).length)
        .flatMap(c => [...c.chips, ...c.draftChips, ...(c.firstChips ?? [])].filter(chip => chip.kind === 'meeting').map(chip => chip.id)))
      if (store.tidyPrepared(Date.now(), id => route === `/note/${id}` || existsSync(meetingDir(id)) || discussed.has(id))) {
        win?.webContents.send('meetings:changed'); win?.webContents.send('folders:changed')
      }
    } catch (e) { console.warn('tidying prepared notes failed', e) }
  }
  tidyPrepared(); setInterval(tidyPrepared, 60_000).unref()
  // The companion starts listening only when a phone is paired or Settings starts pairing.
  app.on('will-quit', () => { void companion?.stop() })
  const meetingsChanged = () => { win?.webContents.send('meetings:changed'); win?.webContents.send('folders:changed') }
  const companionOn = companionWanted(process.env, isFake())
  // Linux without a secret service: the key is only scrambled on disk (the file is the person's own, mode 600)
  if (companionOn && vault.mode === 'keychain' && !safeStorage.isEncryptionAvailable()) console.warn('COMPANION key not sealed: no system keychain')
  const companionReady = !companionOn ? Promise.resolve(undefined) : createCompanion({
    store, userDataDir: userDataDir(), seal: sealSecret, open: openSecret, appVersion: app.getVersion(),
    deviceName: companionDeviceName, recording: () => !!activeMeeting(),
    log: (...parts) => console.info(...parts),
    // the phone's question asked like one in Ask (it is kept there too), answered once it's written
    ask: async (question, scope) => {
      if (askUnavailable()) throw new Error('waits for the meeting')
      const meetingIds = scope?.meetingIds ?? (scope?.folderId ? store.folderMeetingIds(scope.folderId) : undefined)
      const { id, done } = conversations.ask(null, question, meetingIds ? { scope: meetingIds } : {})
      await done
      const turn = conversations.view(id)?.turns.at(-1)
      if (!turn || turn.status !== 'done') throw new Error('no answer')
      return { answer: turn.answer, sources: askSources(turn.sources) }
    },
    // a meeting recorded on the phone: its audio goes where an imported file's would, then it is transcribed and its
    // notes written the same way; the phone's transcript and draft notes show until this computer's replace them
    importRecording: (m, audioPath, draft) => importPhoneRecording({ store, meetingDir, changed: meetingsChanged,
      start: (id, again) => savedTranscriptions.start(id, again) }, m, audioPath, draft),
    audioFiles: async (id) => {
      await rejoined; await recordingSettled(id)
      // the iPhone plays what the note's player plays: the mic without echo where there is one (#166)
      return (['me', 'them'] as const).flatMap((track) => { const path = playbackFile(meetingDir(id), track, audioKinds); return path ? [{ track, path }] : [] })
    },
    ops: {
      // a new revision; an open note takes it unless it was typed in since (then both texts are kept)
      notesRewrite: (id, mine) => { notes.phoneMine(id, mine) },
      // the same refusals and follow-ups as the window's own Delete and Restore
      trashBlocked: (id) => id === resumingId || stopSavePending(id),
      trashed: (id) => {
        indexer.forget(id)
        meetingsChanged()
        if (route === `/note/${id}`) { route = ''; win?.webContents.send('nav:go', route) }
      },
      restored: (id) => { indexer.restored(id); meetingsChanged() },
      foldersChanged: () => { win?.webContents.send('folders:changed'); folderSuggestions.refresh() },
      // ticked on the phone as on the rail: an open note's line is ticked by its editor
      tickTask, tasksChanged: tasksTouched,
    },
  }).then((c) => { companion = c; return c }, (err) => { console.error('COMPANION could not start', (err as Error).name); return undefined })
  hookCompanion({ companion: companionReady, send: (s) => { if (win && !win.isDestroyed()) win.webContents.send('companion:status', s) } })
  ipcMain.handle('meetings:cards', (_e, o: { before?: { at: number; id: string }; limit?: number; folder?: string }) => {
    const limit = Math.max(1, Math.min(1000, Number(o?.limit) || 40))
    const b = o?.before
    return store.meetingCards({ limit, before: b && typeof b.at === 'number' && typeof b.id === 'string' ? b : undefined, ...(isId(o?.folder) ? { folder: o.folder } : {}) })
      .map((m) => ({ ...withStopState(m), ...(recordingPaused(m.id) ? { paused: true } : {}) }))
  })
  ipcMain.handle('notes:list', (_e, o: { limit?: number } | undefined) => store.meetingCards({ limit: Math.max(1, Math.min(1000, Number(o?.limit) || 200)), kind: 'note' }))
  const calendarList = async () => {
    const list = await calendars(), settings = loadSettings(settingsFile), hidden = settings.hiddenCalendarIds ?? []
    const linkIds = new Set(calendarLinks?.list().map((l) => l.id) ?? [])
    return { status: calendarStatus(), systemStatus: systemCalendarStatus(), hideEventsWithoutCallLink: settings.hideEventsWithoutCallLink === true,
      calendars: list.map((c) => ({ ...c, enabled: !hidden.includes(c.id), ...(linkIds.has(c.id) ? { link: true } : {}) })) }
  }
  ipcMain.handle('calendar:list', calendarList)
  ipcMain.handle('calendar:set-enabled', async (_e, id: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || id.length > 1024 || typeof enabled !== 'boolean') return false
    if (!(await calendars()).some((c) => c.id === id)) return false
    const hidden = new Set(loadSettings(settingsFile).hiddenCalendarIds ?? [])
    if (enabled) hidden.delete(id); else hidden.add(id)
    updateSettings(settingsFile, { hiddenCalendarIds: [...hidden] })
    refreshCalendarConsumers()
    win?.webContents.send('calendar:changed')
    return true
  })
  // a colour of the person's own for a calendar; null: its own colour again
  ipcMain.handle('calendar:set-color', async (_e, id: unknown, color: unknown) => {
    if (typeof id !== 'string' || id.length > 1024 || (color !== null && !isHexColor(color))) return false
    if (!(await calendars()).some((c) => c.id === id)) return false
    const { [id]: _was, ...picks } = loadSettings(settingsFile).calendarColors ?? {}
    updateSettings(settingsFile, { calendarColors: color === null ? (Object.keys(picks).length ? picks : undefined) : { ...picks, [id]: color.toUpperCase() } })
    refreshCalendarConsumers()
    win?.webContents.send('calendar:changed')
    return true
  })
  ipcMain.handle('calendar:set-hide-without-link', (_e, hide: unknown) => {
    if (typeof hide !== 'boolean') return false
    updateSettings(settingsFile, { hideEventsWithoutCallLink: hide })
    refreshCalendarConsumers()
    win?.webContents.send('calendar:changed')
    return true
  })
  const calendarDay = async (at: unknown, purpose?: unknown) => {
    if (typeof at !== 'number' || !Number.isFinite(at) || !Number.isFinite(new Date(at).getTime())) return { status: 'error' as const, events: [] }
    const unavailable: string[] = []
    const events = (await eventsOn(at, purpose === 'link-event' ? 'link-event' : undefined, unavailable)).map((event) => {
      const meeting = eventIds(event).map((id) => store.meetingForEvent(id)).find(Boolean)
      const note = meeting && withStopState(meeting)
      const attendees = resolvePeople(store.db, event.attendees)
      return { ...event, ...eventMeta({ ...event, attendees }), ...(note ? { note: { id: note.id, state: note.state, ...(note.source ? { source: note.source } : {}) } } : {}) }
    })
    return { status: calendarStatus(), events, unavailable }
  }
  ipcMain.handle('calendar:day', (_e, at: unknown, purpose?: unknown) => calendarDay(at, purpose))
  // Upcoming and Calendar: up to six weeks at once
  ipcMain.handle('calendar:range', async (_e, from: unknown, to: unknown, fresh: unknown) => {
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 43 * 86_400_000) return { status: 'error' as const, events: [] }
    const events = (await calendarRanges.get(from, to, fresh === true)).map((event) => {
      const meeting = eventIds(event).map((id) => store.meetingForEvent(id)).find(Boolean)
      const note = meeting && withStopState(meeting)
      const attendees = resolvePeople(store.db, event.attendees)
      return { ...event, ...eventMeta({ ...event, attendees }), ...(note ? { note: { id: note.id, state: note.state, ...(note.source ? { source: note.source } : {}) } } : {}) }
    })
    return { status: calendarStatus(), events }
  })
  const calendarComingUp = async () => {
    const events = (await comingUp()).map(event => ({ ...event, attendees: resolvePeople(store.db, event.attendees) }))
    return { status: calendarStatus(), events }
  }
  ipcMain.handle('calendar:coming-up', calendarComingUp)
  // not asked yet: the Mac's own question; turned off: the Mac's settings, where only the person can turn it on
  ipcMain.handle('calendar:links', () => calendarLinks?.list() ?? [])
  ipcMain.handle('calendar:add-link', async (_e, url: unknown) => {
    if (!calendarLinks || typeof url !== 'string' || url.length > 4096) return { ok: false, error: 'bad-url' }
    const got = await calendarLinks.add(url)
    if (got.ok) { await refreshCalendarStatus(); refreshCalendarConsumers(); win?.webContents.send('calendar:changed') }
    return got
  })
  // an event moved or edited in Calendar or its peek: only Google events the person may write to (the rest is read-only here)
  ipcMain.handle('calendar:update-event', async (_e, id: unknown, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const time = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isFinite(v))
    const text = (v: unknown, max: number) => v === undefined || (typeof v === 'string' && v.length <= max)
    if (typeof id !== 'string' || id.length > 2048 || !time(o.start) || !time(o.end) || !text(o.title, 1000) || !text(o.location, 1000)
      || (typeof o.start === 'number' && typeof o.end === 'number' && o.end <= o.start)) return { ok: false, reason: 'failed' }
    return googleCalendar.updateEvent(id, { ...(o.title !== undefined ? { title: o.title as string } : {}), ...(o.location !== undefined ? { location: o.location as string } : {}),
      ...(o.start !== undefined ? { start: o.start as number } : {}), ...(o.end !== undefined ? { end: o.end as number } : {}) })
  })
  ipcMain.handle('calendar:remove-link', async (_e, id: unknown) => {
    if (!calendarLinks || typeof id !== 'string') return false
    calendarLinks.remove(id)
    await refreshCalendarStatus(); refreshCalendarConsumers(); win?.webContents.send('calendar:changed')
    return true
  })
  ipcMain.handle('calendar:connect', async () => {
    // a calendar link is pasted in Settings' calendars: the same form as the first run's
    if (calendarLinks && caps.calendarLink) { goTo('/settings/calendar-link'); return refreshCalendarStatus() }
    const was = await refreshCalendarStatus()
    if (was === 'notDetermined') return requestCalendarAccess()
    if (was === 'denied') {
      if (isFake()) settingsOpened++
      else void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars')
    }
    return was
  })
  hookSearch(store, searchThread(join(userDataDir(), 'yogurt.db')))
  // the window's own moves (home, a note from the list): remembered here so a reload stays where it was
  ipcMain.on('nav:go', (_e, r: unknown) => {
    if (!isAppRoute(r)) return
    route = r
    resumeRequested = false
    win?.webContents.send('nav:go', route)
  })
  ipcMain.handle('nav:current', () => route)
  ipcMain.handle('win:is-full-screen', (event) => BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false)
  ipcMain.handle('nav:take-ask', () => { const pending = pendingAsk; pendingAsk = false; return pending })
  // opened at login: just the menu bar, until a call or a click
  // opened by an AI app's yogurt-mcp: the same, so no window jumps in front of it, and no call watching either (#147)
  // the person's own start or an update's: brought to the front (shown, focused, the app activated) once it has painted,
  // since a copy started from a script (the direct updater's open) otherwise came up behind the active app
  if (quietStart!.window()) { createWindow(); showMain() }
  // after the window: an address that came with the start opens in it, not in a second one. Windows and Linux pass it as an argument
  const launchLink = deepLinkIn(process.argv)
  if (launchLink) receiveLink(launchLink)
  deepLinks.ready()
  // a test or a copy run from source must not take the address over from the installed app
  if (app.isPackaged && !isFake()) app.setAsDefaultProtocolClient(APP_SCHEME)
  startDetection(() => calendarLinks?.invalidate())
  void setup.start()
  // new versions from GitHub Releases, downloaded in the background and installed on quit
  const updateBuild = { packaged: app.isPackaged, fake: isFake(), profile: !!process.env.YOGURT_USER_DATA,
    preview: app.isPackaged && isPreviewBuild((() => { try { return readFileSync(join(app.getAppPath(), 'package.json'), 'utf8') } catch { return '' } })()) }
  const updatesAvailable = updatesOn({ ...updateBuild, platform: process.platform, appImage: !!process.env.APPIMAGE,
    feed: app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml')) })
  hookUpdates({ file: join(userDataDir(), 'settings.json'), available: updatesAvailable, recording: () => !!activeMeeting(), quiet: () => !!quietStart?.quiet(),
    // a Mac copy not signed with a Developer ID updates itself directly, release feed or not (a local build has none)
    directAvailable: process.platform === 'darwin' && updatesOn({ ...updateBuild, feed: true }),
    // a connected team server can offer builds of its own (GET /v1/app/update), asked before GitHub
    serverUrl: () => { const t = teamSync.status(); return t.connected ? t.serverUrl : null },
    // fake mode: a test pretends a version downloaded
    fake: isFake() && process.env.YOGURT_FAKE_UPDATE ? { version: process.env.YOGURT_FAKE_UPDATE, restarted: () => { updateRestarts++ } } : undefined })
    .catch((err) => console.warn("couldn't start looking for new versions", err))
  // the Dock icon: the main window, even while the widget is up
  app.on('activate', showMain)
})

// Yogurt lives on in the menu bar / notification area with no window, so it still notices calls; Quit is in its menu.
// The listener must stay (without one Electron quits by itself). Quitting here on Windows ended a Yogurt started at
// login: its main window never opened, so clicking "Take notes" on the call card closed its only window and quit.
app.on('window-all-closed', () => {})
