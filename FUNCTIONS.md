# Functions

Every helper in this project and the file it lives in. Import these, don't write them again.
This list is rebuilt after every merge, so don't edit it by hand.

## app/native/yogurt-audio-linux/smoke/smoke.py

- `def check(ok, what)`
- `def pactl(*a)`
- `def goertzel(x, hz, rate=16000)`
- `def rms(x)`
- `def track_audio(r, track, t_from=0, t_to=1e9)`
- `def ffprobe_seconds(path)`
- `def ffmpeg_clean(path)`
- `def mean_db(path)`
- `def inspect(d)`
- `def input_stream_ids()`

## app/native/yogurt-audio/main.swift

- `func log(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }`
- `func fail(_ s: String) -> Never { log(s); exit(1) }`
- `func nowMs() -> Double { hostMs(mach_absolute_time()) }`
- `func hostMs(_ host: UInt64) -> Double { (Double(host) - Double(startedHost)) * hostMsPerTick }`
- `func writeAll(_ d: Data) -> Bool`
- `func send(_ obj: [String: Any], payload: Data? = nil)`
- `func mono(_ b: AVAudioPCMBuffer, firstOnly: Bool) -> AVAudioPCMBuffer?`
- `func convert(_ conv: AVAudioConverter, _ buf: AVAudioPCMBuffer) -> AVAudioPCMBuffer?`
- `func address(_ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectProperty`
- `func audioProcesses() -> [AudioObjectID]`
- `func pidOf(_ obj: AudioObjectID) -> pid_t`
- `func processObject(pid: pid_t) -> AudioObjectID?`
- `func parentPid(_ pid: pid_t) -> pid_t`
- `func yogurtProcesses() -> [AudioObjectID]`
- `func defaultOutputUID() -> String?`
- `func stringProp(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String?`
- `func defaultInput() -> AudioObjectID?`
- `func micDevice(uid: String) -> AudioObjectID?`
- `func audioCapturePermission() -> Int`
- `func requestAudioCapture(_ done: @escaping (Bool) -> Void)`
- `func speechLocale(_ wanted: String, in list: [Locale]) -> Locale?`
- `func partsOf(_ name: String, in dir: URL) -> [(Int, URL, Double)]`
- `func retainAudio(_ url: URL, in dir: URL) throws`
- `func joinParts(_ dir: URL) -> Int32`
- `func inspectAudio(_ dir: URL)`
- `func playbackAudioFormat(_ description: CMAudioFormatDescription) -> AudioStreamBasicDescription?`
- `func isCompactAudio(_ url: URL) -> Bool`
- `func decodedAudio(_ url: URL, into out: Track? = nil) -> Double?`
- `func compactAudio(_ dir: URL, into destination: URL)`
- `func argValue(_ name: String) -> String?`

## app/native/yogurt-mac/Clipboard.swift

- `func waitForPasteModifiers()`
- `func sendPasteShortcut() -> Bool`
- `func dictationClipboard(_ board: NSPasteboard, automatic: Bool, pasteAutomatically: Bool, restoreClipboard: Bool) -> DictationClipboardStatu`
- `func withDictationClipboard(_ board: some DictationPasteboard, text: String, automatic: Bool,`

## app/native/yogurt-mac/main.swift

- `func out(_ v: Any) { FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: v, options: [.sortedKeys])); print() }`
- `func fail(_ msg: String) -> Never { FileHandle.standardError.write((msg + "\n").data(using: .utf8)!); exit(1) }`
- `func date(_ s: String) -> Date`
- `func status() -> String`
- `func needAccess() { if status() != "granted" { fail("Yogurt doesn't have access to Calendar yet. Allow it in System Settings → Privacy & Sec`
- `func address(_ sel: AudioObjectPropertySelector) -> AudioObjectPropertyAddress`
- `func audioProcesses() -> [AudioObjectID]`
- `func uint(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> UInt32`
- `func bundleId(_ obj: AudioObjectID) -> String`
- `func stringProp(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String?`
- `func defaultInput() -> AudioObjectID`
- `func inputDevices() -> [[String: Any]]`
- `func enclosingAppId(_ pid: pid_t) -> String?`
- `func audioApps(input: Bool) -> [[String: Any]]`
- `func micStatus() -> String`
- `func audioCapturePermission() -> Int`
- `func requestAudioCapture()`
- `func running(_ id: String) -> Bool { !NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty }`
- `func tell(_ id: String, _ what: String) -> String?`
- `func playing(_ id: String) -> Bool { tell(id, "get (player state is playing) as text") == "true" }`
- `func pausePlayers() -> [String]`
- `func resumePlayers(_ ids: [String]) -> [String]`
- `func automation(_ id: String, ask: Bool) -> String`
- `func playerStatus(ask: Bool) -> [[String: String]]`
- `func browserTitle(_ id: String) -> String?`
- `func askTree(_ app: AXUIElement, _ r: NSRunningApplication, force: Bool = false)`
- `func resetTrees()`
- `func axAttr(_ e: AXUIElement, _ name: String) -> AnyObject?`
- `func axText(_ v: AnyObject?) -> String?`
- `func axCopy(_ e: AXUIElement, depth: Int, maxDepth: Int, budget: inout Int, zoom: Bool) -> [String: Any]`
- `func isCallControl(_ e: AXUIElement) -> Bool`
- `func searchButtons(_ e: AXUIElement) -> (AXError, [AXUIElement])`
- `func hasCallControl(_ w: AXUIElement, budget: Int = 1500) -> Bool`
- `func isMeetTitle(_ t: String) -> Bool { t.range(of: #"\bMeet\b"#, options: .regularExpression) != nil }`
- `func callWindows(_ app: AXUIElement, _ id: String) -> (wins: [AXUIElement], tab: String?)`
- `func owningApp(_ pid: pid_t, ids: [String]) -> NSRunningApplication?`
- `func missedWindows(_ app: AXUIElement, _ pid: pid_t) -> (windows: [[String: Any]], mac: Int)`
- `func _AXUIElementGetWindow(_ element: AXUIElement, _ id: UnsafeMutablePointer<CGWindowID>) -> AXError`
- `func windowNumber(_ w: AXUIElement) -> CGWindowID?`
- `func callWindowOutOfSight(_ app: AXUIElement, _ pid: pid_t) -> Bool`
- `func isShareTitle(_ raw: String, teams: Bool) -> Bool`
- `func shareWindow(until: Date) -> Bool?`
- `func watchScreen()`
- `func watchCalls(every: Int, ids: [String], pids: [pid_t] = [])`
- `func watchMic()`
- `func watchFn(_ name: String)`
- `func displayNotch() -> [String: Any]`

## app/native/yogurt-mcp/main.swift

- `func fail(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }`
- `func quitByPerson() -> Bool { FileManager.default.fileExists(atPath: quitMarker) }`
- `func connectOnce() -> Int32?`
- `func writeAll(_ fd: Int32, _ bytes: ArraySlice<UInt8>) -> Bool`
- `func waitForYogurt(tries: Int) -> Int32?`

## app/scripts/asar-check.mjs

- `sourceFolders = (paths) => [...new Set(paths.flatMap((p) => (SOURCE.test(p) ? [p.split('/').slice(0, 2).join('/')] : WORKSPACE.test(p) ? ['/`
- `checkAsar = (file) => sourceFolders(asar.listPackage(file, {}).map((p) => p.replaceAll('\\', '/')))`

## app/scripts/dev.mjs

- `function electronArgs(platform, env, args)`
- `function sandboxProblems({ platform, env, usernsRestricted, sandbox, electronDir })`

## app/scripts/i18n-keys.mjs

- `function i18nKeys()`

## app/scripts/refresh-latest.mjs

- `function refreshLatest(yml)`

## app/scripts/whisperLibs.mjs

- `isWhisperLib = (name, win) => win ? name.endsWith('.dll') : /^lib(ggml|whisper|parakeet).*\.so/.test(name)`

## app/scripts/windows-installer-check.py

- `def check(name: str, ok: bool, detail: object = '') -> None`
- `def screenshot(name: str, win=None) -> None`
- `def setup_windows() -> list`
- `def page_text(win) -> str`
- `def wait(what: str, fn, timeout: float = 180)`
- `def wait_page(win, needle: str, timeout: float = 180) -> str`
- `def click_next(win) -> None`
- `def visible_edit(win)`
- `def read_models_txt() -> str | None`
- `def uninstall_entries(root) -> list[dict]`
- `def run_app_and_read_models_dir() -> str | None`
- `def click_through(label: str, app_dir: Path | None, models_dir: Path | None, expect_models_page: bool = True) -> None`
- `def uninstall(app_dir: Path) -> None`

## app/src/engine/agentControl.ts

- `function cleanAnswer(text: string): string`
- `function streamCleaner(onThought: (text: string) => void = () => {})`
- `hasControlSyntax = (text: string): boolean => [...TAGS, ...RESPONSE_OPENS, ...RESPONSE_ENDS].some(t => text.includes(t)) || !!opener(text.tr`

## app/src/engine/control.ts

- `function cleanAnswer(text: string): string`
- `function streamCleaner(onThought: (text: string) => void = () => {})`

## app/src/engine/handler.ts

- `function createHandler(llm: Llm, send: (e: EngineEvent) => void)`

## app/src/engine/llm.ts

- `function createLlm(o: { platform?: string; log?: EngineLog } = {})`

## app/src/engine/prefix.ts

- `function holds(context: readonly unknown[], text: readonly unknown[], lead = 24): boolean`

## app/src/engine/sampling.ts

- `samplingFor = (arch: string | undefined) => (arch && BY_ARCH[arch]) || QWEN`

## app/src/engine/serial.ts

- `function serial()`

## app/src/engine/threads.ts

- `function engineThreads(platform: string, mathCores: number, logical: number): number | undefined`

## app/src/engine/vram.ts

- `function vramCap(s: { total: number; unifiedSize: number }, platform: string): number | null`

## app/src/main/agents/claude.ts

- `function claudeBinary(config: AgentProviderConfig): string`
- `function claudeEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string | undefined>`
- `async function probeClaude(config: AgentProviderConfig): Promise<AgentProbeResult>`
- `function createClaudeLlm(config: AgentProviderConfig, outerSignal?: AbortSignal): Llm`

## app/src/main/agents/codex.ts

- `function codexBinary(config: AgentProviderConfig): string`
- `async function probeCodex(config: AgentProviderConfig): Promise<AgentProbeResult>`
- `function createCodexLlm(config: AgentProviderConfig, outerSignal?: AbortSignal): Llm`

## app/src/main/agents/index.ts

- `function probeAgent(provider: AgentProviderId, config: AgentProviderConfig): Promise<AgentProbeResult>`
- `function createRoutedNotesModel(o`

## app/src/main/agents/shellPath.ts

- `function ensureShellPath(): Promise<void>`
- `function expandHome(p: string): string`

## app/src/main/analytics.ts

- `function weekStart(at: number): number`
- `function analytics(db: DatabaseSync, o: { now: number; weeks?: number }): Analytics`

## app/src/main/api/index.ts

- `function hookLocalApi(d: Omit<LocalApiDeps, 'token' | 'allowWrites'> & { file: string; seal(plain: string): string; open(sealed: string): st`

## app/src/main/api/server.ts

- `changeOf = (m: Pick<Meeting, 'startedAt' | 'endedAt' | 'updatedAt'>) => Math.max(m.startedAt, m.endedAt ?? m.startedAt, m.updatedAt ?? 0)`
- `newLocalApiToken = () => 'mb_${randomBytes(16).toString('hex')}'`
- `function createLocalApiHandler(d: LocalApiDeps): (req: IncomingMessage, res: ServerResponse) => void`
- `function localApiServer(d: LocalApiDeps)`

## app/src/main/appMenu.ts

- `function appMenuTemplate(name = app.name, sidebar?: { open: boolean | null; toggle(): void }, reopen?: () => void, os = 'darwin'): MenuItemC`
- `function installAppMenu(mainWindow: () => BrowserWindow | undefined, reopen?: () => void, os = 'darwin')`

## app/src/main/asr/aec.ts

- `function createEchoCancel(p`

## app/src/main/asr/aec3.ts

- `function loadAec3(): Promise<void>`
- `function aec3(): Canceller | null`

## app/src/main/asr/appleSpeech.ts

- `appleSpeechAvailable = (h: SpeechHost): boolean => h.platform === 'darwin' && h.arch === 'arm64' && Number(h.osRelease.split('.')[0]) >= 25`
- `languageCode = (whisperName: string | null | undefined): string | null`
- `languageName = (code: string): string => Object.keys(CODES).find((n) => CODES[n] === code) ?? code`
- `function pickSpeechLocale(o: { supported: string[]; detected?: string | null; last?: string | null; ui: string }): string | null`
- `function wantedSpeechLocale(o: { spoken: Spoken; supported: string[]; last?: string | null; ui: string }): string | null`
- `speechFits = (spoken: Spoken, locale: string): boolean => spoken === 'multi' || lang(locale) === isoOf(spoken)`
- `speechDisagrees = (locale: string, detected: string | null | undefined): boolean`
- `function readSpeechLocales(binary: string): Promise<SpeechLocales>`
- `function installSpeechLocale(binary: string, locale: string): Promise<boolean>`

## app/src/main/asr/backfill.ts

- `async function feedRecording(p`
- `async function* helperDecode(binary: string, file: string): AsyncGenerator<Float32Array>`
- `async function* wavDecode(file: string): AsyncGenerator<Float32Array> { yield readWav(file) }`

## app/src/main/asr/chunker.ts

- `function hasVoice(samples: Float32Array, history: number[])`
- `function chunker(onChunk: (c: Chunk) => void, onPartial?: (c: Chunk) => void)`

## app/src/main/asr/cleanMic.ts

- `function wavHeader(samples: number, rate = RATE): Buffer`
- `function createCleanMic(dir: string)`

## app/src/main/asr/echo.ts

- `function tokens(text: string): string[]`
- `function tokenOverlap(a: string, b: string): number`
- `function sharedTokens(a: string, b: string): number`
- `function isVerbatimCopy(m: Seg, them: Seg[]): boolean`
- `function echoConfidence(m: Seg, them: Seg[], o: EchoCheck = {}): false | 'high' | 'uncertain'`
- `function dropEcho<T extends Seg>(me: T[], them: Seg[], o: EchoCheck = {}): T[]`
- `function echoIds<T extends Seg & { id: number; track: 'me' | 'them' }>(segs: T[], o: EchoCheck = {}): number[]`

## app/src/main/asr/fake.ts

- `async function fakeTranscribe(c: Chunk, o?: { partial?: boolean }, prompt = '', language?: string, engine: 'parakeet' | 'whisper' = 'whisper`
- `async function fakeDictation(samples: Float32Array): Promise<string>`

## app/src/main/asr/hallucination.ts

- `function isPromptEcho(text: string, prompt: string): boolean`
- `isSilenceGuess = (text: string): boolean => GUESSES.has(tokens(text).join(' '))`
- `isSubtitleCredit = (text: string): boolean`
- `function withoutPromptLabel(text: string, prompt: string): string`

## app/src/main/asr/index.ts

- `function speechLocaleFor(meetingId?: string): string | null`
- `function spokenChanged()`
- `forgetParakeetTrouble = (): void => { parakeetTrouble = null }`
- `function liveSilentMs(id: string, now = Date.now()): number`
- `transcribeRecorded: Recorded = (id, tracks, stopped, options) => recorded(id, tracks, stopped, options)`
- `function meetingLanguage(id: string): string | null`
- `async function readDictation(samples: Float32Array, o: { signal?: AbortSignal; words: string[] }): Promise<string>`
- `function warmDictation(): Promise<void> | undefined`
- `function onWhisperGpuOff(cb: () => void) { gpuOffListener = cb }`
- `function hookTranscription(p`
- `transcriptOpen = (id: string): boolean => sessions.has(id)`
- `transcriptFinished = (id: string): Promise<void> => sessions.get(id)?.done ?? Promise.resolve()`
- `transcriptPartials = (): TranscriptPartial[] => [...sessions.values()].flatMap((s) => s.pipeline?.partials() ?? [])`
- `transcriptionBacklogMs = (): number => Math.max(0, ...[...sessions.values()].map((s) => s.pipeline?.backlogMs() ?? 0))`
- `transcribing = (): boolean => sessions.size > 0`
- `async function settleTranscription(capMs = 20_000): Promise<void>`
- `async function releaseIdleSpeech(): Promise<void>`
- `function stopTranscriptionServer() { clearTimeout(idleTimer); for (const s of servers.values()) s.srv.kill(); servers.clear() }`

## app/src/main/asr/parakeet.ts

- `function parakeetCovers(language: string | null | undefined): boolean`
- `needsWhisper = (spoken: Spoken, locale: string): boolean => !parakeetCovers(spoken === 'multi' ? locale : spoken)`
- `function asrKillSwitch(env: Record<string, string | undefined>, settings: { asr?: unknown } = {}): string | null`
- `function engineFor(o: { /** Parakeet is downloaded, checked and allowed here */ parakeet: boolean; /** picked or heard; none: not known yet `
- `function parakeetSegments(tokens: ParakeetToken[]): HeardSegment[]`
- `judgeable = (c: { samples: { length: number }; clearMs?: number }): boolean => c.samples.length / 16 >= GARBAGE_MIN_MS && (c.clearMs ?? 0) >`
- `function garbageSignal(tokens: ParakeetToken[], seconds: number): { flagged: boolean; meanLogprob: number | null; tokensPerSecond: number }`
- `shortAndUnsure = (c: { samples: { length: number } }, meanLogprob: number | null): boolean`
- `function garbageWatch<T extends string = string>()`
- `function parakeetPasses(samples: Float32Array): Array<{ offset: number; samples: Float32Array }>`

## app/src/main/asr/phantom.ts

- `function lineLevel(levels: number[], chunkStartMs: number, startMs: number, endMs: number): number`
- `offScript = (text: string, language: string | undefined): boolean => latinLanguage(language) && /(?![\p{Script=Latin}])\p{L}/u.test(text)`
- `function isPhantom(l: { text: string; level: number; language?: string; otherReading?: string }): boolean`

## app/src/main/asr/pipeline.ts

- `function createPipeline(p`

## app/src/main/asr/reread.ts

- `function createRereads(d`

## app/src/main/asr/server.ts

- `function whisperServerPath(): string`
- `function vadModelPath(): string | undefined`
- `function parakeetServerPath(): string`
- `function killStale(pidFile: string, deps: ProcessLookup = realLookup)`
- `function createWhisperServer(o: Opts)`
- `recoverer = (srv: WhisperServer, on: { slow?: () => void; gaveUp?: () => void } = {}) => async (reason: 'gone' | 'timeout', used?: string): `

## app/src/main/asr/speedCheck.ts

- `function speedClipPath(): string | undefined`
- `function readWav(buf: Buffer): Float32Array`
- `function stopTiming() { for (const s of timing) s.kill(); timing.clear() }`
- `async function measureSpeed(model: string, o: MeasureOpts): Promise<{ rtf: number | null; gpuOff: boolean }>`
- `async function measureParakeet(model: string, o: { binary: string; clip: string; cpu?: boolean; pidFile?: string; server?: (model: string) =`
- `async function hearsClip(url: string, samples: Float32Array, fetchFn?: typeof fetch): Promise<boolean>`
- `function clipStart(seconds = 5): Float32Array | null`
- `function speedStore(file: string): Pick<SpeedDeps, 'load' | 'save'> & { forget(): void }`
- `fakeParakeetMeasure = (env = process.env.YOGURT_FAKE_RTF ?? '', trouble = process.env.YOGURT_FAKE_PARAKEET) => async (path: string): Promise`
- `fakeParakeetTry = (trouble = process.env.YOGURT_FAKE_PARAKEET) => fakeParakeetMeasure('', trouble)`
- `function fakeMeasure(env = process.env.YOGURT_FAKE_RTF ?? ''): SpeedDeps['measure']`

## app/src/main/asr/transcribe.ts

- `function wavBytes(samples: Float32Array): Buffer`
- `function isGarbled(text: string): boolean`
- `function wholeSegments(segments: Heard[]): Heard[]`
- `requestTimeoutMs = (samples: number): number => Math.max(30_000, Math.round((samples / 16) * 4))`
- `function createParakeetReader(t: Target, o: { signal?: AbortSignal; fetchFn?: typeof fetch } = {}): (c: Chunk, opt?: { partial?: boolean }) `
- `function createTranscriber(o: Opts): Transcribe`

## app/src/main/attachments.ts

- `cleanExcerpt = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim().slice(0, EXCERPT_MAX)`
- `async function readAttachment(path: string): Promise<ReadAttachment>`
- `function textAttachment(name: string, text: string): ReadAttachment | undefined`

## app/src/main/audio.ts

- `function parseRange(header: string | null, size: number): { start: number; end: number } | null | 'bad'`
- `function audioExts(platform: string, fake: boolean): AudioExt[]`
- `function trackFile(dir: string, track: string, exts: readonly AudioExt[]): string | null`
- `function playbackFile(dir: string, track: string, exts: readonly AudioExt[]): string | null`
- `function createAudioHandler(p: { dirOf: (id: string) => string; known: (id: string) => boolean; ready: (id: string) => Promise<void>; exts: `

## app/src/main/audioUpload.ts

- `async function* uploadedAudio(file: string): AsyncGenerator<Float32Array>`
- `function createAudioUploads(d`

## app/src/main/audioUploadIpc.ts

- `function hookAudioUploads(d:Omit<Parameters<typeof createAudioUploads>[0],'send'>&{window:()=>BrowserWindow|null|undefined; exiting:()=>bool`

## app/src/main/autoExport.ts

- `function exportStem(title: string, startedAt: number): string`
- `function pickName(stem: string, id: string, taken: Set<string>, onDisk: (name: string) => string | null | undefined): string`
- `function idInFile(head: string): string | null`
- `function keepFrontMatter(previous: string, generated: string): string`
- `function audioName(noteName: string, track: Track, source: string): string`
- `function recordingLine(audio: AudioCopies): string`
- `function exportMarkdown(m: Meeting, notes: Notes, segments: Segment[], credit: boolean, audio: AudioCopies = {}, folders: string[] = []): st`
- `function createAutoExporter(d`

## app/src/main/autoExportIpc.ts

- `function hookAutoExport(d: { settingsFile: string; indexFile: string; store: Parameters<typeof createAutoExporter>[0]['store']`

## app/src/main/backup.ts

- `function checkManifest(raw: unknown): 'ok' | 'newer' | 'invalid'`
- `function meetingTables(db: DatabaseSync): Array<{ table: string; column: string }>`
- `function carriedTables(db: DatabaseSync): Array<{ table: string; column: string; where?: string }>`
- `function mergeBackup(into: DatabaseSync, from: DatabaseSync): { added: string[]; skipped: number }`
- `async function exportBackup(o: { db: DatabaseSync; meetingsDir: string; out: string; appVersion: string; now?: number; showRecordingPill?: b`
- `async function importBackup(o: { db: DatabaseSync; meetingsDir: string; zip: string }): Promise<ImportResult>`

## app/src/main/backupIpc.ts

- `function hookBackup(d: { db: DatabaseSync; meetingsDir: string; window: () => BrowserWindow | undefined; recording: () => boolean; getRecord`

## app/src/main/buddyIpc.ts

- `customTemplates = (file: string): SummaryTemplate[] => (loadSettings(file).summaryTemplates ?? []).flatMap((t) => cleanTemplate(t) ?? [])`
- `function templateForMeeting(store: Pick<Store, 'meeting' | 'workspacesOf'>, file: string, meetingId: string): SummaryTemplate`
- `agentMdFor = (store: Pick<Store, 'workspacesOf'>, meetingId: string): string`
- `function hookBuddy(d`

## app/src/main/calendar.ts

- `function helperPath(): string`
- `function createHelperRunner(path: () => string)`
- `killAllHelpers = () => real.killAll()`
- `setHelper = (h: Helper) => { helper = h }`
- `runHelper: Helper = (args) => helper(args)`
- `calendarStatus = (): CalendarStatus => status`
- `setCalendarSupported = (on: boolean) => { supported = on; if (!on) status = 'unsupported' }`
- `setCalendarLinkSource = (s: CalendarLinkSource | null, o: { alongside?: boolean } = {})`
- `setGoogleCalendarSource = (s: CalendarLinkSource | null) => { google = s }`
- `systemCalendarStatus = (): CalendarStatus => (links && !alongside ? 'unsupported' : macStatus)`
- `async function refreshCalendarStatus(): Promise<CalendarStatus>`
- `async function requestCalendarAccess(): Promise<CalendarStatus>`
- `meetingLink = (text: string | undefined | null): string | null => text?.match(LINK)?.[0] ?? null`
- `setCalendarOwnEmail = (remember: typeof rememberOwnEmail) => { rememberOwnEmail = remember }`
- `setCalendarSelection = (read: typeof calendarSelection) => { calendarSelection = read }`
- `isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)`
- `function withCalendarColor(c: CalendarSource, picks: Record<string, string> = calendarSelection().calendarColors ?? {}): CalendarSource`
- `function colorEvents(events: CalEvent[]): CalEvent[]`
- `async function calendars(): Promise<CalendarSource[]>`
- `function parseEvents(raw: unknown, hidden: string[] = []): CalEvent[]`
- `visibleEvent = (e: Pick<CalEvent, 'calendar'>, hidden: readonly string[] = []): boolean => !e.calendar || !hidden.includes(e.calendar.id)`
- `eventMeta = (e: CalEvent): EventMeta => ({ calendarId: e.calendar?.id ?? null, calendarName: e.calendar?.name || null, calendarColor: e.cale`
- `async function upcoming(fromMs: number, toMs: number, keep?: 'link-event' | ((event: CalEvent) => boolean), unavailable?: string[], { fullRa`

## app/src/main/calendarLink/get.ts

- `async function getCalendar(url: string, { maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS } = {}): Promise<string>`

## app/src/main/calendarLink/ics.ts

- `function icsName(text: string): { name: string | null; me: string | null }`
- `function icsFeed(text: string, link: LinkRef)`
- `function icsEvents(text: string, fromMs: number, toMs: number, link: LinkRef): RawEvent[]`

## app/src/main/calendarLink/index.ts

- `function createCalendarLinks(d`

## app/src/main/calendarRange.ts

- `function createRangeCache<T>(read: (from: number, to: number) => Promise<{ ok: boolean; value: T }>, o: { ttlMs?: number; max?: number; now?`

## app/src/main/callNames/attribute.ts

- `norm = (s: string)`
- `markedOther = (samples: readonly Marks[], o: Opts = {})`
- `function nameFor(span: { startMs: number; endMs: number }, samples: CallSample[], o: Opts = {}): string | null`
- `function othersIn(samples: CallSample[], o: Opts = {}): string[]`

## app/src/main/callNames/fake.ts

- `fakeWatch = (): Watch => (_ids, onLine)`

## app/src/main/callNames/index.ts

- `watchIds = (app: string | null): string[] => (app ? APPS[app]?.ids ?? [] : Object.values(APPS).flatMap((a) => a.ids))`
- `function kindFor(appId: string, windows: Array<{ title?: string }>, callApp: string | null): CallKind | null`
- `function hookCallNames(p`

## app/src/main/callNames/parse.ts

- `function zoomTile(description: string): { name: string; talking: boolean; muted: boolean | null } | null`
- `function zoomLinuxTile(name: string): { name: string; talking: boolean } | null`
- `function readCall(kind: CallKind, windows: AxWindow[], o: { talkingClasses?: string[]; /** the person's own names (Settings, the computer's)`
- `function redact(text: string): string`
- `function summarize(windows: AxWindow[], max = 60): string`

## app/src/main/callNames/watch.ts

- `killAllWatches = () => { for (const c of running) c.kill('SIGKILL'); running.clear() }`
- `watchArgs = (ids: string[], pids: number[] = []): string[]`
- `helperWatch = (binary: () => string): Watch => (ids, onLine, pids)`

## app/src/main/capture.ts

- `function encodeFrame(f: Frame): Buffer`
- `function audioHelperPath(): string`
- `captureArgs = (dir: string, o?: CaptureOpts): string[]`
- `function startCapture(meetingDir: string, o?: CaptureOpts): Capture`
- `function joinParts(meetingDir: string): Promise<void>`
- `async function prepareAppend(meetingDir: string): Promise<{ part: number; startMs: number }>`
- `activeCapture = (): Capture | null => active`
- `onRecordingEvent = (fn: (e: RecordingEvent) => void) => { recordingListeners.push(fn); return () => { const i = recordingListeners.indexOf(f`
- `tell = (e: RecordingEvent) => { for (const fn of [...recordingListeners]) { try { fn(e) } catch (err) { console.error('recording listener fa`
- `onCaptureStart = (fn: (c: Capture, meetingId: string) => void) => { captureListeners.push(fn); return () => { const i = captureListeners.ind`
- `function setMicMuted(id: string, muted: boolean, source: 'note' | 'widget' = 'note'): boolean`
- `recordingPaused = (id: string): boolean => session?.id === id && session.paused`
- `function setRecordingPaused(id: string, paused: boolean): boolean`
- `recordingFinished = (id: string): Promise<void> => finished.get(id) ?? Promise.resolve()`
- `recordingBusy = (): boolean => !!active || inFlight.size > 0`
- `async function settleRecording(capMs = 30_000): Promise<void>`
- `function foldersToJoin(meetingsDir: string): string[]`
- `async function rejoinInterrupted(meetingsDir: string, join: (dir: string) => Promise<void> = joinParts): Promise<void>`
- `async function recordingSettled(id: string, capMs = 30_000): Promise<void>`
- `function hookCapture(p`

## app/src/main/catalog.ts

- `function loadCatalog(opts: { bundled: unknown; licenses: string[] }): Catalog`

## app/src/main/chat.ts

- `function contextTail(meeting: Pick<Meeting, 'title' | 'attendees'>, notes: Notes, spelling = '', attachments = ''): string`
- `function chatContext(`
- `chatPrefix = (context: string): string => context + '\n'`
- `function chatPrompt(i: { context: string; question: string; history: History; recording: boolean }): string`
- `function warm(d: Deps, meetingId: string): Promise<void>`
- `async function* ask(d: Deps, meetingId: string, question: string, history: History,`
- `function hookChat(p: Deps &`

## app/src/main/companion/advertise.ts

- `function platformAdvertiser(log: (...parts: unknown[]) => void): Advertiser`
- `function darwinAdvertiser(log: (...parts: unknown[]) => void): Advertiser`
- `function bonjourAdvertiser(log: (...parts: unknown[]) => void): Advertiser`

## app/src/main/companion/box.ts

- `function sealBox(key: Uint8Array, plaintext: Uint8Array, ad: Uint8Array): Uint8Array`
- `function openBox(key: Uint8Array, box: Uint8Array, ad: Uint8Array): Uint8Array`

## app/src/main/companion/cpace.ts

- `function lvCat(...parts: Uint8Array[]): Uint8Array`
- `function generatorString(prs: string, ci: Uint8Array, sid: Uint8Array): Uint8Array`
- `function cpaceGenerator(prs: string, ci: Uint8Array, sid: Uint8Array): Uint8Array`
- `function cpaceStart(prs: string, ci: Uint8Array, sid: Uint8Array, ada = EMPTY, testScalar?: Uint8Array): { ya: Uint8Array; secret: CpaceSecr`
- `function cpaceFinish(secret: CpaceSecret, yb: Uint8Array, adb = EMPTY): Uint8Array`
- `function cpaceRespond(prs: string, ci: Uint8Array, sid: Uint8Array, ya: Uint8Array, ada = EMPTY, adb = EMPTY, testScalar?: Uint8Array): { yb`
- `function pairKeys(isk: Uint8Array): { toPhone: Uint8Array; toDesktop: Uint8Array; confirm: Uint8Array }`

## app/src/main/companion/deviceName.ts

- `function companionDeviceName(platform: string = process.platform): string`

## app/src/main/companion/frames.ts

- `function frame(payload: Uint8Array): Buffer`
- `function splitMessage(message: object): Uint8Array[]`
- `function parseJson(bytes: Uint8Array): unknown`

## app/src/main/companion/gate.ts

- `companionWanted = (env: Record<string, string | undefined>, fake: boolean, platform: NodeJS.Platform = process.platform): boolean`

## app/src/main/companion/handlers.ts

- `askSources = (sources: { n: number; meetingId: string; title: string; atMs: number | null; excerpt?: string }[]): AskSource[]`
- `function createHandlers(d: HandlerDeps & { hello: (phoneModel?: unknown) => Hello; uploadDir: string })`

## app/src/main/companion/index.ts

- `async function createCompanion(d: CompanionDeps)`

## app/src/main/companion/ipc.ts

- `function hookCompanion(d: { companion: Promise<Bridge | undefined>; send: (s: CompanionStatus) => void })`

## app/src/main/companion/noise.ts

- `function keyPairFromPrivate(privateKey: Uint8Array): KeyPair`
- `function generateKeyPair(): KeyPair`

## app/src/main/companion/pairing.ts

- `newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')`
- `function readHello(v: Record<string, unknown>): { phoneSession: Uint8Array; phoneName: string }`
- `async function pair(io: PairIo, hello: Record<string, unknown>, ctx: PairCtx): Promise<{ phone: PairedPhone } | { fail: PairFail }>`

## app/src/main/companion/phoneImport.ts

- `isPhoneDraft = (m: Pick<Meeting, 'sourceId'> | undefined): boolean => !!m?.sourceId?.startsWith(DRAFT)`
- `phoneLanguage = (m: Pick<Meeting, 'sourceId' | 'language'> | undefined): string | undefined`
- `phoneDraftReplaced = (store: Pick<Store, 'updateMeeting'>, id: string) => store.updateMeeting(id, { sourceId: 'phone:${id}' })`
- `async function phoneWavOk(path: string): Promise<boolean>`
- `async function importPhoneRecording(`

## app/src/main/companion/phoneModel.ts

- `function iphoneModel(identifier: unknown): string`

## app/src/main/companion/records.ts

- `notesHash = (text: string) => createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex')`
- `function changesSince(store: Store, since: number, limit: number, o: { tasks?: boolean } = {}): { changes: Change[]; cursor: number; more: b`
- `async function applyTaskOp(store: Store, op: TaskOp, deps: TaskOpDeps): Promise<{ applied: true }>`
- `function applyOp(store: Store, op: Op, deps: OpDeps): { applied: true; merged?: true }`

## app/src/main/companion/server.ts

- `function startServer(h: ServerHooks, port: number, host: string): Promise<Listening>`

## app/src/main/companion/sodium.ts

- `async function ready(): Promise<typeof lib>`
- `function sodium(): typeof lib`

## app/src/main/contacts/crm.ts

- `function fetchCrmContacts(crm: CrmName, token: string, fetchImpl: Fetch = fetch)`
- `function pushCrmNote(crm: CrmName, token: string, note: { emails: string[]; title: string; body: string; at: number }, fetchImpl: Fetch = fe`

## app/src/main/contacts/index.ts

- `function createContacts(d`

## app/src/main/contacts/ipc.ts

- `function hookContacts(contacts: Contacts)`

## app/src/main/contacts/macos.ts

- `async function readMacContacts(o: { runner?: ScriptRunner; platform?: string } = {}): Promise<MacContactsResult>`

## app/src/main/crashPolicy.ts

- `function createCrashPolicy(d: CrashDeps)`

## app/src/main/csv.ts

- `csvCell = (v: string | number | null | undefined)`

## app/src/main/deepLink.ts

- `deepLinkIn = (argv: readonly string[]) => argv.find((a) => a.toLowerCase().startsWith('${APP_SCHEME}://'))`
- `function createDeepLinks(o: { open(route: string): void; exists(target: LinkTarget): boolean })`

## app/src/main/deleteMeeting.ts

- `async function deleteMeeting(id: unknown, d`

## app/src/main/deleteRecording.ts

- `async function deleteRecording(id: string, p`

## app/src/main/detect.ts

- `function useCallApps(platform: string)`
- `isOwnMicApp = (bundleId: string): boolean => OWN.includes(bundleId)`
- `callAppId = (bundleId: string): string | null => appOf(bundleId)?.id ?? null`
- `callAppName = (bundleId: string, runningApps?: readonly string[]): string | null => micApp(bundleId, runningApps)?.name ?? null`
- `micPids = (micApps: readonly MicApp[], runningApps: readonly string[] | undefined, app: string): number[]`
- `tabTitleApp = (bundleId: string): string | null`
- `function matchEvent(events: CalEvent[], now: number): CalEvent | null`
- `function decide(s: Signals, now: number, recent: Dismissals): Prompt | null`
- `function ended(micIdleMs: number, silentMs = 0): boolean`
- `watchEveryMs = (recording: boolean): number => (recording ? 1_500 : 3_000)`
- `function callGone(o: { app: string | null; seen: boolean; micIdleMs: number; silentMs: number; graceMs?: number }): boolean`
- `windowGone = (goneMs: number): boolean => goneMs >= WINDOW_GONE_MS`

## app/src/main/detectSignals.ts

- `function createSignals(d: { helper: Helper; micApps?: () => Promise<unknown>; events: (from: number, to: number) => Promise<CalEvent[]>; eve`

## app/src/main/dictation/clipboard.ts

- `function createDictationClipboard()`

## app/src/main/dictation/fn.ts

- `function fnSystemAction(): Promise<boolean | null>`
- `function watchFn(event: (edge: FnEvent) => void, key = 'fn'): () => void`

## app/src/main/dictation/history.ts

- `function createHistory(file: string, max = 500)`

## app/src/main/dictation/index.ts

- `function hookDictation(d: { settingsFile: string; profile: string; canPaste(): Promise<boolean>; allowPaste(): Promise<void>; read(samples: `

## app/src/main/dictation/paste.ts

- `function untilReleased(keys: string, signal: AbortSignal, platform: string = process.platform): Promise<void>`

## app/src/main/dictation/purr.ts

- `function findPurr(samples: Float32Array, expected: number, cue = purrReference()): number | undefined`
- `function outsidePurr(samples: Float32Array, onset: number): Float32Array`
- `function duckPurr(samples: Float32Array, onset: number)`

## app/src/main/dictation/session.ts

- `function createDictation(d`

## app/src/main/dictation/sound.ts

- `function playDictationSound(cue: 'start' | 'done', signal: AbortSignal, started?: (at: number) => void): Promise<void>`

## app/src/main/dictation/speech.ts

- `async function hasDictationSpeech(samples: Float32Array, signal: AbortSignal): Promise<boolean>`

## app/src/main/dictation/startCue.ts

- `function removeStartCue(samples: Float32Array, expected: number, cue = systemStartCue()): boolean`

## app/src/main/dictation/words.ts

- `function spellWords(text: string, words: string[]): string`

## app/src/main/display.ts

- `function x11Relaunch(platform: string, argv: string[], env: Record<string, string | undefined>, execPath: string): { execPath: string; args:`

## app/src/main/displayNotch.ts

- `function watchDisplayNotch(changed: (notch: DisplayNotch | null) => void)`

## app/src/main/dock.ts

- `function setDockVisible(on: boolean, window?: BrowserWindow, os = process.platform)`

## app/src/main/downloader.ts

- `function safeRelPath(p: string): string`
- `function fileNameFor(url: string): string`
- `function partialDownloadGB(dir: string, fileName: string): number`
- `isVerified = (dir: string, fileName: string, sha256?: string)`
- `async function retryStalled(`
- `async function fetchResumable(url: string, path: string, onProgress: (p: Progress) => void, signal: AbortSignal, progressed: () => void, fet`
- `function describeFailure(url: string, err: unknown): string`
- `downloadDeps = (fetchFn: Fetch = fetch): DownloadDeps => (`
- `async function ensureFile(opts: EnsureOpts, deps: DownloadDeps = realDeps): Promise<string>`

## app/src/main/dueNotifier.ts

- `function remindAt(task: Pick<MeetingTask, 'dueAt' | 'hasDueTime'>): number | undefined`
- `reminderKey = (task: Pick<MeetingTask, 'id' | 'dueAt'>) => '${task.id}:${task.dueAt}'`
- `function briefingAt(at: number, time: string): number`
- `function badgeCount(store: Pick<BriefStore, 'dueTasks'>, now: number, me = ''): number`
- `function createDueNotifier(d`

## app/src/main/engine.ts

- `fewerLayers = (layers: number): number => layers >= 8 ? Math.floor(layers / 2) : 0`
- `deviceLost = (message: string): boolean => /ErrorDeviceLost|VK_ERROR_DEVICE_LOST/i.test(message)`
- `engineShim = (platform: string, candidates: string[], exists: (p: string) => boolean): string | undefined`
- `backendOrder = (platform: string, env: Record<string, string | undefined>, saved?: Backend): Backend[]`

## app/src/main/events.ts

- `function createEventBus(now: () => number = Date.now): AppEventBus`

## app/src/main/fake.ts

- `function waitForFakeAudioMetadata(): Promise<void> | undefined`
- `fakeHardware = async (platform = 'darwin'): Promise<Hardware> => (`
- `fakeDownloadDeps = (opts: { freeDiskGB?: number; stepMs?: number; notesMs?: number; notesFailOnce?: boolean } = {}): DownloadDeps`
- `setFakeCalendar = (o: { status?: string; events?: unknown[] | null })`
- `askFakeNotifications = () => { ask('notifications'); return fakeAccess.notifications }`
- `fakeMicList = (): FakeMic[] => fakeMics.map((m) => ({ ...m }))`
- `setFakeMics = (list: FakeMic[] | null) => { fakeMics = list ? list.map((m) => ({ ...m })) : FAKE_MICS }`
- `fakeHelper: Helper = async (args)`
- `fakeNow = () => Date.now() + skew`
- `function installFakeHooks(h: { silence(ms: number | null): Promise<void>; signals(r: Reading): Promise<void>; advance(ms: number): Promise<v`
- `function manyMeetings(store: Store, n: number, clean = false)`
- `function messyMeeting(store: Store): string`
- `function chatMeetings(store: Store): string[]`

## app/src/main/fakeCapture.ts

- `function readWav(file: string): Float32Array`
- `function wavOf(chunks: Float32Array[], rate = RATE): Buffer`
- `function fakeCaptureProc(meetingDir: string, startMs = 0, o: { speech?: boolean; part?: number; mic?: string | null; micMuted?: boolean } = `
- `function fakeAudioDuration(dir: string): number`
- `function joinFakeParts(dir: string): void`

## app/src/main/float.ts

- `function floatOverFullScreen(w: Floating): void`
- `floatingType = (os: string, mac?: 'panel', focusable = true): 'panel' | 'toolbar' | 'notification' | undefined`

## app/src/main/folderSuggestions.ts

- `function createFolderSuggestions(o: { store: Store; queue: Queue; model: Pick<NotesModel, 'llm'>; changed: () => void })`

## app/src/main/foldersIpc.ts

- `function hookFolders(d: { store: Store; changed: () => void })`

## app/src/main/googleCalendar/index.ts

- `function applyTaskBlocks(store: Pick<Store, 'task' | 'setTaskSchedule' | 'setTaskGoogleEvent'>, changes: TaskBlockChange[], o: { readAt?: nu`
- `function createGoogleCalendar(d`

## app/src/main/googleCalendar/ipc.ts

- `function hookGoogleCalendar(google: GoogleCalendar)`

## app/src/main/googleCalendar/oauth.ts

- `function pkcePair()`
- `challengeOf = (verifier: string) => createHash('sha256').update(verifier, 'ascii').digest('base64url')`
- `scopesFor = (write: boolean) => (write ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ])`
- `canWrite = (scope: string) => scope.split(/\s+/).includes(SCOPE_WRITE)`
- `function authorizeUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string; write: boolean })`
- `function callbackOf(redirectUri: string, state: string, requestUrl: string, host: string): { code: string | null; error: string | null } | u`
- `async function loopback(state: string, signal: AbortSignal)`
- `async function connectGoogle(o: { client: GoogleClient; write: boolean; open(url: string): Promise<unknown>; request: typeof fetch; signal?:`
- `async function refreshGoogle(request: typeof fetch, client: GoogleClient, tokens: GoogleTokens, now = Date.now): Promise<GoogleTokens>`
- `async function revokeGoogle(request: typeof fetch, token: string)`

## app/src/main/googleCalendar/sync.ts

- `function googleCalendarTables(db: DatabaseSync)`
- `function timeOf(t: GTime | undefined): { at: number; allDay: boolean } | undefined`
- `async function syncCalendarList(db: DatabaseSync, api: CalendarApi): Promise<{ email: string | null; ids: string[] }>`
- `isRoomAttendee = (a: { email?: string; displayName?: string; resource?: boolean })`
- `async function syncCalendar(db: DatabaseSync, api: CalendarApi, calendarId: string, now: number): Promise<{ changed: number; blocks: TaskBlo`
- `async function syncAll(db: DatabaseSync, api: CalendarApi, now: number): Promise<SyncResult & { email: string | null; errors: string[] }>`
- `function taskBlockBody(task: { id: string; text: string; scheduledStart: number; scheduledEnd: number; scheduledTz?: string })`
- `async function upsertTaskBlock(db: DatabaseSync, api: CalendarApi, calendarId: string,`
- `async function patchEvent(db: DatabaseSync, api: CalendarApi, calendarId: string, eventId: string, change: EventChange): Promise<GEvent | nu`
- `async function deleteTaskBlock(db: DatabaseSync, api: CalendarApi, calendarId: string, eventId: string)`
- `writableRole = (role: unknown) => role === 'owner' || role === 'writer'`
- `localCalendarId = (calendarId: string) => GOOGLE_PREFIX + calendarId`
- `googleCalendarIdOf = (localId: string) => (localId.startsWith(GOOGLE_PREFIX) ? localId.slice(GOOGLE_PREFIX.length) : null)`
- `function googleEventOf(localId: string): { calendarId: string; eventId: string } | null`
- `function cachedCalendars(db: DatabaseSync)`
- `function cachedEvents(db: DatabaseSync, fromMs: number, toMs: number, hidden: string[] = [], canWrite = false)`
- `function clearGoogleCalendar(db: DatabaseSync)`

## app/src/main/granola.ts

- `function granolaUsed(os = process.platform, home = homedir(), env = process.env, now = Date.now())`
- `function granolaDocumentId(id: string)`
- `function granolaCsv(text: string, today = new Date()): GranolaItem[]`
- `function granolaApi(key: string, request = fetch, wait: (ms: number) => Promise<unknown> = ms => delay(ms, undefined, { signal }), signal?: `

## app/src/main/granolaIpc.ts

- `function hookGranola(d`

## app/src/main/granolaMcp.ts

- `async function granolaMcpItems(o: { signal?: AbortSignal; token(refresh: boolean): Promise<string>; hasDocument(id: string): boolean; notesO`

## app/src/main/granolaOAuth.ts

- `accessDenied = () => new GranolaDenied(t("Granola denied access. Choose CSV or ask your workspace admin."))`
- `signInAgain = () => new GranolaReconnect(t('Connect Granola again to import your notes.'))`
- `function granolaCallback(uri: string, state: string, requestUrl: string, host: string)`
- `async function connectGranola(open: (url: string) => Promise<void>, signal: AbortSignal, request = fetch, listen = loopback)`
- `async function refreshGranola(connection: GranolaConnection, request = fetch, cancel?: AbortSignal)`

## app/src/main/hardware.ts

- `integratedGpu = (name: string): boolean`
- `function toHardware(sys: SysInfo, probe?: GpuProbe | null): Hardware`
- `async function readSysInfo(diskDir: string): Promise<SysInfo>`

## app/src/main/importExport.ts

- `function decodeText(bytes: Uint8Array): string | undefined`
- `function readMarkdownNote(name: string, raw: string): { title: string; body: string }`
- `function tasksCsv(tasks: MeetingTask[]): string`
- `function hookImportExport(d`

## app/src/main/ipcArgs.ts

- `isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)`
- `text = (x: unknown, max: number): string | undefined => (typeof x === 'string' ? x.slice(0, max) : undefined)`
- `rewriteNote = (x: unknown): string | undefined => x === undefined ? '' : text(x, REWRITE_NOTE_MAX)?.trim()`

## app/src/main/keepAwake.ts

- `function createKeepAwake(blocker: Blocker)`

## app/src/main/levelLog.ts

- `function createLevelLog(everyMs = 60_000)`

## app/src/main/library/agent.ts

- `agentEnabled = (enabled: boolean, modelId?: string): boolean => enabled && MODELS.has(modelId ?? '')`
- `async function runAgent(o: { tools: AskTools; model: AgentModel; question: string; history: History; follow?: string[]; now: number; signal?`

## app/src/main/library/agentPrompt.ts

- `function agentQuestion(question: string, history: History, now: number): string`

## app/src/main/library/agentTools.ts

- `titleMatch = (question: string, title: string): boolean`
- `function createAskTools(d: Deps, o: { now: number; scope?: string[]; locale?: string })`

## app/src/main/library/chunks.ts

- `function chunkTranscript(segments: Segment[]): Chunk[]`

## app/src/main/library/conversations.ts

- `titleOf = (q: string)`
- `function hookConversations(p: Deps)`

## app/src/main/library/embedder.ts

- `function createEmbedder(o: { engine: Pick<Engine, 'embed' | 'unloadEmbed'>; modelPath: () => string | undefined; id: string; dims: number })`

## app/src/main/library/filters.ts

- `function parseFilters(question: string, o: { now: number; names: string[] }): Filters`

## app/src/main/library/indexer.ts

- `function createIndexer(o: { store: Pick<Store, 'meeting' | 'segments'>; library: Library; embedder: Embedder; queue: Pick<Queue, 'enqueue'> `

## app/src/main/library/kind.ts

- `function questionKind(question: string, f: Filters): Kind`

## app/src/main/library/prompt.ts

- `meetingLabel = (i: Pick<Item, 'title' | 'startedAt' | 'note'>): string => '${i.note ? 'Note' : 'Meeting'}: ${i.title || 'Untitled'} · ${day(`
- `function sourceLabel(i: Pick<Item, 'atMs'>, n: number): string`
- `function byMeeting(items: Item[]): Item[]`
- `function libraryPrompt(i: { items: Item[]; question: string; history: History; now: number; spelling: string }): string`

## app/src/main/library/retrieve.ts

- `wordsOf = (q: string) => [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)))]`
- `function narrows(library: Pick<Library, 'wordHits'>, said: string[], rest: string, ids: string[]): boolean`
- `async function retrieve(d: Deps, question: string, o: { now: number; scope?: string[]; context?: string; follow?: string[] }): Promise<Retri`

## app/src/main/library/store.ts

- `function libraryTables(db: DatabaseSync)`
- `function migrateMeetingChats(db: DatabaseSync)`

## app/src/main/library/vectors.ts

- `queryText = (q: string) => 'task: search result | query: ${q}'`
- `docText = (title: string, text: string) => 'title: ${title.trim() || 'none'} | text: ${text}'`
- `function toVector(raw: ArrayLike<number>, dims: number): Float32Array`
- `function fuse(lists: number[][], k = 60): number[]`

## app/src/main/linksIpc.ts

- `function hookLinks(d: { store: Store; changed(): void })`

## app/src/main/linuxDesktopEntry.ts

- `function desktopEntry(exec: string, icon: string, hidden: boolean): string`
- `function execArg(path: string): string`
- `function ensureDesktopEntry(place: DesktopEntryPlace): 'written' | 'current' | 'packaged' | 'skipped'`

## app/src/main/liveChat/attendance.ts

- `function membersInCall(names: string[], members: Member[], me: string | null): string[]`
- `function membersInvited(attendees: Array<{ email: string | null }>, members: Member[], me: string | null): string[]`
- `function createOwnAttendance(d: { watch: Watch; myNames(): string[]; left(): void; now?: () => number })`

## app/src/main/liveChat/client.ts

- `chatMime = (path: string) => TYPES[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'`
- `function chatApi(c: TeamClient, cut: AbortSignal)`
- `function joinCode(raw: string, here: { serverUrl: string; orgId: string }): { code: string } | { error: 'wrong_code' | 'other_server' | 'oth`

## app/src/main/liveChat/engine.ts

- `function createLiveChat(d: LiveChatDeps)`

## app/src/main/liveChat/ipc.ts

- `function hookLiveChat(p`

## app/src/main/liveChat/presentation.ts

- `function createPresentation(d: { watch: ScreenWatch | null; changed(): void; now?: () => number })`
- `helperScreenWatch = (binary: () => string): ScreenWatch => (onLine, onEnd)`

## app/src/main/liveChat/save.ts

- `async function saveReceived(path: string, bytes: Uint8Array, os: string = process.platform): Promise<void>`

## app/src/main/liveChat/window.ts

- `function createLiveChatWindow(d: { os: string; background: boolean; openExternal(url: string): void; focused(): void; closed(): void })`

## app/src/main/localCheck.ts

- `function tooWeak(hw: Hardware, hasPick: boolean): string | null`
- `function tooSlow(os: string): string`

## app/src/main/locale.ts

- `systemLocale = () => matchLocale(process.env.YOGURT_SYSTEM_LANGUAGES?.split(',') ?? app.getPreferredSystemLanguages())`

## app/src/main/log.ts

- `function logLine(level: string, args: unknown[], at = new Date()): string`
- `oldLogFile = (file: string): string => file.replace(/(\.log)?$/, '.old$1')`
- `function writeLog(file: string, line: string, cap = 4_000_000)`
- `function logToFile(file: string)`

## app/src/main/loginItem.ts

- `function loginOnStart(wanted: boolean | undefined, status: MacStatus): 'register' | 'unregister' | 'none'`
- `function pcLoginOnStart(wanted: boolean | undefined, on: boolean): 'register' | 'unregister' | 'none'`
- `autostartFile = (env: Record<string, string | undefined>, home: string): string`
- `function autostartEntry(appImage: string): string`
- `autostartOn = (existing: string | null): boolean => existing !== null && !/^Hidden=true$/m.test(existing)`
- `function autostartPlan(wanted: boolean | undefined, existing: string | null, entry: string): 'write' | 'remove' | 'none'`
- `function setLoginItem(on: boolean)`
- `function loginItemOn(saved: boolean | undefined): boolean`
- `function syncLoginItem(saved: boolean | undefined)`
- `openedAtLogin = (): boolean => os === 'darwin' && real() && app.getLoginItemSettings().wasOpenedAtLogin`

## app/src/main/mainWindow.ts

- `closeAction = (os: string, trayShown: boolean): 'hide' | 'minimize' => (os === 'darwin' || trayShown ? 'hide' : 'minimize')`
- `function keepMainWindow(window: BrowserWindow, d: { background: boolean; canClose(): boolean; activate(): void; closeTo?(): 'hide' | 'minimi`

## app/src/main/mcp/args.ts

- `function str(a: Args, key: string, o: { max: number; required?: boolean; keepSpace?: boolean }): string | undefined`
- `function bool(a: Args, key: string): boolean | undefined`
- `function oneOf<T extends string>(a: Args, key: string, values: readonly T[]): T | undefined`
- `function list(a: Args, key: string, o: { max: number; required?: boolean }): unknown[] | undefined`
- `function time(a: Args, key: string, o: { required?: boolean } = {}): number | undefined`
- `function isoTime(s: string): number | undefined`
- `function day(a: Args, key: string, o: { required?: boolean } = {}): number | undefined`
- `function people(v: unknown[], key: string): Array<{ name: string; email: string | null }>`

## app/src/main/mcp/changes.ts

- `function taskOut(store: Pick<Store, 'db'>, t: MeetingTask)`
- `function changeHandlers({ d, meetingOf, folderOf, summary, log }: Ctx): Record<string, (a: Args) => Promise<string>>`

## app/src/main/mcp/importMeeting.ts

- `garbledPeople = (people: { name: string; email: string | null }[]) => people.length === 1 && !people[0].email && /[@,]/.test(people[0].name)`
- `function meetingImporter(d: ImportDeps, folderOf: Ctx['folderOf'], log: Ctx['log'])`
- `function importHandlers({ d, folderOf, log }: Ctx): Record<string, (a: Args) => Promise<string>>`

## app/src/main/mcp/index.ts

- `function mcpHelperPath(): string`
- `async function hookMcp(d`

## app/src/main/mcp/paths.ts

- `function mcpAddress(platform: string, profile: string, id: string): string`
- `function writeWhole(path: string, text: string)`
- `function publishPipe(platform: string, profile: string, address: string, primary: boolean): boolean`
- `function launchCommand(platform: string, packaged: boolean, execPath: string, env: Record<string, string | undefined>): string | undefined`
- `startedHidden = (_platform: string, argv: string[]): boolean => argv.includes(HIDDEN_ARG)`
- `function helperCopyPath(platform: string, profile: string): string | undefined`
- `function installHelper(src: string, dest: string): boolean`

## app/src/main/mcp/server.ts

- `mcpTools = (platform: string): Tool[] => [...readTools(platform), ...changeTools, ...importTools]`
- `iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString())`
- `clock = (ms: number) => { const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60; const `
- `speakerName = (speaker: string | null, track: Track, me: string)`
- `function createMcp(d: McpDeps): Mcp`

## app/src/main/mcp/socket.ts

- `async function serveMcp(path: string, mcp: Mcp, onClients: (names: string[]) => void)`

## app/src/main/mcp/transcriptImport.ts

- `function clockMs(s: string): number`
- `function parseTranscript(text: string): ImportLine[]`
- `function timedLines(lines: ImportLine[]): Array<{ startMs: number; endMs: number; speaker: string | null; text: string }>`
- `function toSegments(meetingId: string, lines: Array<{ startMs: number; endMs: number; speaker: string | null; text: string }>, me: string): `

## app/src/main/media.ts

- `function createMedia(d: { helper: Helper })`

## app/src/main/meeting.ts

- `function initMeetings(s: Store, settings: () => Settings | boolean = () => ({}))`
- `activeMeeting = (): Meeting | null => active`
- `stopSavePending = (id: string): boolean => pendingStops.has(id)`
- `getMeeting = (id: string): MeetingView | undefined`
- `withStopState = <T extends Meeting>(m: T): T`
- `function startMeeting(p: { title: string; event: CalEvent | null; app: string | null; folderId?: string }): Meeting`
- `function bindMeetingApp(id: string, app: string): Meeting | undefined`
- `function createNote(o: { folderId?: string; title?: string } = {}): Meeting`
- `createFolderNote = (folderId: string): Meeting => createNote({ folderId })`
- `function prepareMeeting(event: CalEvent): Meeting`
- `function startPreparedMeeting(id: string, app: string | null = null): Meeting | undefined`
- `function resumeMeeting(id: string, append: { part: number; startMs: number }): Meeting | undefined`
- `function pauseMeetingClock(id: string, paused: boolean)`
- `function stopMeeting(id: string, by?: StopBy): MeetingView | undefined`
- `function retryStopSave(id: string): boolean`
- `function renameMeeting(id: string, raw: string): Meeting | undefined`
- `tidyPeople = (people: { name?: unknown; email?: unknown }[]) => people.slice(0, PEOPLE_MAX).flatMap(p`
- `function setAttendees(id: string, people: unknown): Meeting | undefined`
- `function changeAttendee(id: string, action: unknown, value: unknown, index?: unknown): boolean`
- `function linkEvent(id: string, event: CalEvent): Meeting | undefined`
- `function refreshEventSnapshots(events: CalEvent[])`
- `function unlinkEvent(id: string): Meeting | undefined`
- `function publishMeetingChange(id: string): Meeting`

## app/src/main/menuPanel.ts

- `function panelBounds(anchor: Rectangle | null, workArea: Rectangle): Rectangle`
- `function createMenuPanel(d: { os: string; background: boolean; now?: () => number; /** a link out of the panel: the browser, never this wind`

## app/src/main/micDevice.ts

- `function parseMicDevices(raw: unknown): MicDevice[]`
- `micToUse = (saved: string | null | undefined, devices: MicDevice[]): string | null`
- `function micsView(devices: MicDevice[], saved: string | null | undefined, live: { uid: string | null; name: string | null } | null): MicsVie`

## app/src/main/micWatch.ts

- `function createMicWatch(d: { start: () => MicWatchProc; poll: () => Promise<unknown>; recording: () => boolean })`
- `spawnMicWatch = (binary: () => string) => (): MicWatchProc`

## app/src/main/mics.ts

- `function hookMics(d: { helper: Helper; settingsFile: string; send: (channel: string, payload: unknown) => void })`

## app/src/main/models.ts

- `function modelFiles(catalog: Catalog, installed?: Installed, parakeetOff = false): ModelFile[]`
- `function modelsInUse(installed?: Installed, loadedNotes?: string, includeLocalLlm = true): string[]`
- `function createModelStorage(o: { dir: string; catalog: Catalog; activity(): ModelActivity; sha256Override?: string })`

## app/src/main/notes/enhance.ts

- `function languageName(code: string | null | undefined): string`
- `function transcriptText(segments: Segment[]): string`
- `peopleRuleFor = (unnamed: boolean, voices = false): string => '- People: use their names when known, and "You" for the person these notes ar`
- `function enhancePrompt(i: PromptInput): string`
- `summaryHead = (n: number) => 'Here is part ${n} of a long meeting's transcript. "You" is the person taking notes.\n<transcript>\n'`
- `function summaryPrompt(part: string, n: number, language: string): string`
- `function splitForContext(transcript: string, maxTokens: number, count: (s: string) => number): string[]`
- `function cutTurn(turn: string, maxTokens: number, count: (s: string) => number): string[]`
- `function guessLanguage(text: string, fallback: string): string`
- `function tidyNotes(md: string, keepProse = false): string`
- `function markMine(md: string, mine: string): string`
- `function withoutCopies(md: string, mine: string): string`
- `noYouIn = (transcript: string): boolean => /^Speaker \d+: /m.test(transcript) && !/^You: /m.test(transcript)`
- `structuredTaskRules = (quotes: boolean): string[] => quotes ? STRUCTURED_TASK_RULES : STRUCTURED_TASK_RULES.slice(0, -1)`
- `titlePrompt = (language: string, me = '', attendees?: Person[])`
- `function cleanTitle(raw: string, me = ''): string`
- `async function wholeBudget(llm: Pick<Llm, 'count' | 'contextSize'>, language: string, mine = ''): Promise<number>`
- `async function partBudget(llm: Pick<Llm, 'count' | 'contextSize'>, language: string): Promise<number>`
- `function reusable(lines: string[], earlier: PartSummary[]): PartSummary[]`
- `async function enhance(input: EnhanceInput, llm: Llm, onToken: (text: string) => void, onPart?: (part: number, of: number) => void, earlier:`

## app/src/main/notes/ideation.ts

- `function ideationPrompt(i: IdeationPromptInput, head: string): string`

## app/src/main/notes/index.ts

- `function hookNotes(p`

## app/src/main/notes/model.ts

- `function heldMatch(held: string, prompt: string): string`
- `function createNotesModel(o: { engine: Engine; modelPath: () => string | undefined; onLoaded?: (path: string) => void`

## app/src/main/notes/queue.ts

- `isSmallMac = (totalBytes: number): boolean => totalBytes < 28 * 2 ** 30`
- `function notesMemory(smallMac: boolean): { contextSize: number; idleMs: number; releaseSpeech: boolean }`
- `function createQueue(o`

## app/src/main/notes/readAhead.ts

- `readAheadAllowed = (totalBytes: number, platform: string = process.platform): boolean => platform === 'darwin' && totalBytes >= 32 * 2 ** 30`
- `function stableTurns(segments: Segment[], nowMs: number, o: { final?: boolean } = {}): { lines: string[]; untilMs: number; segments: Segment`
- `function shouldReadAhead(s: { live: boolean; backlogMs: number; untilMs: number; readMs: number; everyMs?: number }): boolean`
- `readAheadText = (lines: string[]): string => transcriptHead + lines.join('\n')`
- `function finishedParts(lineTokens: number[], maxTokens: number, from: number): number[]`
- `function splitLong(lines: string[], maxTokens: number): string[]`
- `async function readInSteps(held: string, text: string, read: (text: string) => Promise<void>, signal?: AbortSignal, step = STEP_CHARS): Prom`
- `function hookReadAhead(p`

## app/src/main/notificationBridge.ts

- `function macNotificationSettings(request: boolean): Promise<NotificationSettings>`

## app/src/main/notificationPermission.ts

- `function createNotificationPermission(read: (request: boolean) => Promise<NotificationSettings> = macNotificationSettings)`

## app/src/main/otterConnector.ts

- `function otterStatus(o: { home?: string; exists?: (p: string) => boolean } = {}): OtterStatus`
- `mailtoOf = (d: { to?: string; subject: string; body: string })`
- `async function openDraft(d: { to?: string; subject: string; body: string }, o: { openExternal(url: string): Promise<void>; status?: OtterSta`

## app/src/main/paths.ts

- `userDataDir = (): string => process.env.YOGURT_USER_DATA ?? join(electron.app.getPath('appData'), 'Yogurt')`
- `modelsFolder = (): string`
- `isFake = (): boolean => process.env.YOGURT_FAKE === '1'`

## app/src/main/people.ts

- `function rememberPeople(db: DatabaseSync, people: Person[], at = Date.now())`
- `function resolvePeople(db: DatabaseSync, people: Person[]): Person[]`
- `function searchPeopleIndex(db: DatabaseSync)`
- `function backfillPeople(db: DatabaseSync)`
- `function mergePeople(into: DatabaseSync, from: DatabaseSync)`
- `contactSource = (v: unknown): ContactSource => (v === 'macos' || v === 'hubspot' || v === 'attio' ? v : 'meeting')`
- `function upsertContacts(db: DatabaseSync, records: ContactRecord[], source: SyncedSource, at = Date.now()): { imported: number; updated: num`

## app/src/main/permissions.ts

- `function parseStatus(raw: unknown, o: { axAsked?: boolean } = {}): Omit<PermissionStatus, 'notifications'>`
- `function createPermissions(d: { helper: Helper; notifications(): Access | Promise<Access>; askNotifications(): Promise<Access>; open(url: st`

## app/src/main/preCall.ts

- `function preCallIneligible(event: CalEvent): string | null`
- `preCallEligible = (event: CalEvent): boolean => preCallIneligible(event) === null`
- `function createPreCall(d`

## app/src/main/preCallLog.ts

- `function preCallError(error: unknown): string`
- `preCallEventHash = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 16)`
- `function createPreCallLog(write: (line: string) => void = line => console.info(line))`

## app/src/main/preCallPresence.ts

- `function createPreCallPresence(watch: Watch, now: () => number, myNames: () => string[])`

## app/src/main/preferences.ts

- `onboardingShowing = (): boolean => firstRunShowing`
- `function hookPreferences(d: { file: string; permissions: Permissions; ask: boolean; setLogin(on: boolean): void; setTrayVisible(on: boolean)`

## app/src/main/prompts.ts

- `function createPrompts(d`

## app/src/main/proposals.ts

- `function createProposals(d`

## app/src/main/proxyFetch.ts

- `usesProxy = (answer: string): boolean => !!answer.trim() && !/^\s*DIRECT\b/i.test(answer)`
- `function proxyAwareFetch(deps: ProxyDeps): Fetch`
- `function proxySwitches(env: Record<string, string | undefined>): Record<string, string>`

## app/src/main/quietStart.ts

- `function createQuietStart(o: { reason: StartReason; quit(): void; busy(): boolean })`

## app/src/main/quitByUser.ts

- `function recordingQuitGuard(activeId: () => string | undefined, confirm: (signal: AbortSignal) => Promise<boolean>, os = process.platform)`
- `function quitByUser() { asked = true; quitFromMenu() }`
- `function quitCalledOff() { asked = false }`
- `function resetQuitByUser() { asked = false }`
- `function quitting(dir: string)`
- `function started(dir: string, reason: StartReason): boolean`

## app/src/main/recordingReminder.ts

- `function createRecordingReminder(enabled: () => boolean)`

## app/src/main/relaunch.ts

- `function stripAppImageEnv(env: NodeJS.ProcessEnv = process.env)`
- `function relaunchOptions(platform: NodeJS.Platform, packaged: boolean, executable: string, appImage?: string)`

## app/src/main/reminders/apple.ts

- `remindersFailure = (e: unknown): RemindersError`
- `function appleReminders(o: { runner?: ScriptRunner; platform?: string } = {}): RemindersBackend & { lists(): Promise<string[]> }`
- `function memoryReminders(seed: Record<string, ReminderItem[]> = {}): RemindersBackend & { lists(): Promise<string[]>; data: Map<string, Remi`

## app/src/main/reminders/index.ts

- `function createRemindersSync(d`

## app/src/main/reminders/ipc.ts

- `function hookReminders(sync: RemindersSync)`

## app/src/main/reminders/sync.ts

- `toReminderPriority = (p: number | undefined) => (p === 1 ? 1 : p === 2 ? 5 : p === 3 ? 9 : 0)`
- `fromReminderPriority = (p: number) => (p >= 1 && p <= 4 ? 1 : p === 5 ? 2 : p >= 6 && p <= 9 ? 3 : 0)`
- `taskIdIn = (notes: string) => TASK_MARK.exec(notes ?? '')?.[1] ?? null`
- `function reminderNotes(task: Pick<MeetingTask, 'id' | 'meetingId' | 'meetingTitle' | 'meetingKind'>): string`
- `async function syncReminders(d: SyncDeps): Promise<SyncResult>`

## app/src/main/rendererErrors.ts

- `function hookRendererErrors()`

## app/src/main/savedTranscription.ts

- `function createSavedTranscriptions(d`

## app/src/main/searchIpc.ts

- `function hookSearch(store: Store, thread?: ReturnType<typeof searchThread>)`

## app/src/main/searchThread.ts

- `function validPeople(store: Store, people: unknown): people is Person[] | undefined`
- `function resultCards(store: Store, folder?: string, hits?: SearchHit[]): SearchResult[]`
- `function paletteSearch(store: Store, q: string, folder: string | undefined, people: unknown, locale: SearchOptions): SearchResult[]`
- `function searchThread(file: string, spawn = () => new Worker(join(__dirname, 'search.js'), { workerData: { search: file } }))`

## app/src/main/secretVault.ts

- `function stableSignature(execPath: string, run = (bundle: string)`
- `function createSecretVault(o: { keyFile: string; keychain: boolean; safeStorage: SafeStorageLike; platform?: string }): SecretVault`

## app/src/main/settings.ts

- `profileInUse = (file: string) => existsSync(file) || existsSync(join(dirname(file), 'yogurt.db'))`
- `function beginReminderOnboarding(file: string): void`
- `function beginShortcutsHint(file: string, inUse: boolean): void`
- `spokenSetting = (s: Settings): Spoken => spokenOf(s.spoken)`
- `transcriptionTimingSetting = (s: Settings): TranscriptionTiming`
- `summaryTimingSetting = (s: Settings): SummaryTiming => s.summaryTiming === 'manual' ? 'manual' : 'after-call'`
- `isNotesProvider = (v: unknown): v is NotesProvider => v === 'local' || v === 'claude' || v === 'codex' || v === 'off'`
- `notesProviderSetting = (s: Settings): NotesProvider => isNotesProvider(s.notesProvider) ? s.notesProvider : 'local'`
- `localLlmEnabled = (s: Settings): boolean => notesProviderSetting(s) === 'local'`
- `agentConfigSetting = (s: Settings, provider: AgentProviderId): AgentProviderConfig`
- `summaryLanguageSetting = (s: Settings): string => isLocale(s.summaryLanguage) ? s.summaryLanguage : ''`
- `stopsWhenCallEnds = (s: Settings): boolean => s.stopWhenCallEnds !== false`
- `meetingRemindersSetting = (s: Settings): MeetingReminders`
- `detectsMeetings = (s: Settings): boolean => meetingRemindersSetting(s) !== 'off'`
- `readsClean = (s: Settings): boolean => s.cleanTranscript !== false`
- `includesRecordingCredit = (s: Settings): boolean => s.includeRecordingCredit !== false`
- `tellsSpeakersApart = (s: Settings): boolean => betaOn(s, 'tellSpeakersApart')`
- `recordingReminderOn = (s: Settings): boolean => s.recordingReminder !== false`
- `alwaysThereSettings = (s: Settings) => ({ menuPanel: s.menuPanel !== false, panelShortcut: s.panelShortcut === true,`
- `keepsRecording = (s: Settings, endedAt: number | null): boolean`
- `teamLiveChatOn = (s: Settings): boolean => s.teamLiveChat === true`
- `chatRoomOf = (s: Settings, meetingId: string): string | null => chatRooms(s).find(([k]) => k === meetingId)?.[1] ?? null`
- `withChatRoom = (s: Settings, meetingId: string, roomId: string): Record<string, string>`
- `chatHostedHere = (s: Settings, roomId: string): number | null => chatHosted(s).find(([k]) => k === roomId)?.[1] ?? null`
- `withChatHosted = (s: Settings, roomId: string, epoch: number): Record<string, number>`
- `autoUpdateOn = (s: Settings): boolean => s.autoUpdate !== false`
- `weatherCitySetting = (s: Settings): string => (typeof s.weatherCity === 'string' ? s.weatherCity.trim().slice(0, 100) : '')`
- `sidebarVisibilitySetting = (s: Settings): SidebarVisibility => sidebarVisibilityOf(s.visibleSidebarItems)`
- `function setSidebarVisibility(file: string, patch: unknown): SidebarVisibility`
- `sidebarOrderSetting = (s: Settings): SidebarNavId[] => sidebarOrderOf(s.sidebarOrder)`
- `function setSidebarOrder(file: string, order: unknown): SidebarNavId[]`
- `function visibilityOf(s: Settings, os: string = process.platform): Visibility`
- `function migrateVisibility(file: string, s: Settings, os: string): Visibility`
- `function loadSettings(path: string): Settings`
- `function saveSettings(path: string, s: Settings)`
- `function updateSettings(path: string, patch: Partial<Settings>): Settings`
- `localeOf = (s: Settings, system: string): string => (isLocale(s.language) ? s.language : system)`

## app/src/main/setup.ts

- `function asrFor(i: Installed, spoken: Spoken): { path: string; cpu: boolean; afterMeeting: boolean }`
- `function friendly(err: unknown): string`

## app/src/main/share.ts

- `function hookShare(d: { store: Pick<Store, 'meeting' | 'notes' | 'segments'>; window: () => BrowserWindow | undefined; includeRecordingCredi`

## app/src/main/speakerName.ts

- `function speakerName(value: unknown): string | null`
- `segmentSpeaker = (value: unknown) => value === AUDIO_SPEAKER ? AUDIO_SPEAKER : speakerName(value)`

## app/src/main/startReason.ts

- `function startReason(o: { argv: string[]; env: Record<string, string | undefined>; parent?: string; openedAtLogin?: boolean }): StartReason`
- `function startArgs(argv: string[]): string`

## app/src/main/store.ts

- `readDraftLines = (payload: unknown): Omit<Segment, 'id'>[] => JSON.parse(String(payload)).map(draftLine)`
- `function cleanWorkspace(v: unknown): WorkspaceConfig | undefined`
- `function indexNoteWords(db: DatabaseSync, meetingId: string)`
- `function openStore(file: string): Store { return new Store(file) }`

## app/src/main/systemCerts.ts

- `function trustSystemCertificates(tls: Tls = nodeTls): number`

## app/src/main/tasks.ts

- `function plainInline(s: string): string`
- `function parseTask(raw: string, done = false): ExtractedTask | undefined`
- `function withoutTaskTags(md: string): string`
- `function locateQuote(quote: string, lines: QuoteLine[]): { speaker: string; startMs: number } | undefined`
- `function parseTimeline(raw: string): ExtractedTimeline | undefined`
- `function extractSummaryItems(md: string, o: { /** each task's line index too */ lines?: boolean } = {}): { tasks: ExtractedTask[]; timeline:`
- `function extractNoteTasks(md: string): ExtractedTask[]`
- `taskKey = (t: { text: string; owner: string | null }) => '${(t.owner ?? '').toLowerCase().trim()}|${t.text.toLowerCase().replace(/\s+/g, ' '`
- `looseTaskKey = (t: { text: string; owner: string | null }) => '${words(t.owner ?? '')}|${words(t.text)}'`
- `function typo(a: string, b: string): boolean`
- `function taskDistance(a: string, b: string): number`
- `sameTask = (a: string, b: string)`
- `dayKeyOf = (at: number) => { const d = new Date(at); return '${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getD`
- `function noonOf(dayKey: string): number | undefined`
- `function dueAtOf(text: string, said: number): { at: number; hasTime: boolean } | undefined`
- `osascript: ScriptRunner = (args, env) => new Promise((resolve, reject)`
- `async function createReminder(task: MeetingTask, meeting: Pick<Meeting, 'title' | 'startedAt'> | undefined,`
- `function draftEmail(task: MeetingTask, meeting: Pick<Meeting, 'title' | 'startedAt' | 'attendees'> | undefined, summary: string | null): Ema`
- `function taskDispatchPayload(task: MeetingTask, meeting: Meeting | undefined, summary: string | null, workspaceAgentMd: string | null)`
- `function dayBounds(at: number): { start: number; end: number }`
- `function overdueByDay(store: Pick<BriefStore, 'dueTasks'>, at: number, now = Date.now(), me = ''): TodayBrief['overdueByDay']`
- `function todayBrief(store: BriefStore, events: CalEvent[], at: number, ownEmails: string[] = [], me = ''): TodayBrief`
- `function cleanBlock(raw: unknown): { start: number; end: number; tz: string | null; syncToGoogle?: boolean; calendarId?: string } | undefine`
- `function moveTasksToToday(store: Pick<Store, 'task' | 'updateTask'>, ids: string[], now = Date.now()): number`
- `async function scheduleTask(store: ScheduleStore, google: BlockMirror | undefined, id: string, block: NonNullable<ReturnType<typeof cleanBlo`
- `async function unscheduleTask(store: ScheduleStore, google: BlockMirror | undefined, id: string, o: { removeFromGoogle?: boolean } = {}): Pr`

## app/src/main/teamSync/audio.ts

- `async function uploadAudio(o: { client: TeamClient; info: TeamServerInfo | null; wireMeetingId: string; shared: boolean; audioSyncEnabled: b`
- `async function downloadAudio(client: TeamClient, wireMeetingId: string): Promise<TeamResult<Uint8Array>>`

## app/src/main/teamSync/client.ts

- `netFetch: Fetch = (url, init) => fetch(url, init)`
- `isAuthCallback = (url: string) => url.trim().toLowerCase().startsWith(AUTH_CALLBACK)`
- `pkceRoutes = (serverUrl: string) => ({ authorize: '${serverUrl}/api/auth/desktop/authorize', token: '${serverUrl}/api/auth/desktop/token' })`
- `function isPrivateHost(hostname: string): boolean`
- `function normalizeServerUrl(raw: unknown): string | null`
- `function pkcePair()`
- `function authorizeUrl(serverUrl: string, o: { challenge: string; state: string; provider?: string })`
- `function parseAuthCallback(url: string): { code: string; state: string } | { error: string; state: string | null } | null`
- `function parseSseBlock(block: string): SseEvent | null`

## app/src/main/teamSync/engine.ts

- `function createTeamSync(d: TeamSyncDeps)`

## app/src/main/teamSync/ipc.ts

- `function hookTeamSync(team: TeamSync)`

## app/src/main/teamSync/leases.ts

- `function leaseKey(raw: { icalUid?: unknown; recurrenceStartUtc?: unknown }): TeamLeaseKey | null`
- `function createLeases(d: { client: () => TeamClient | null; holderName: () => string; onChange: (leases: TeamLease[]) => void; now?: () => n`

## app/src/main/teamSync/schema.ts

- `sharedFolder = (meetingId: string, except = "''")`
- `function teamSyncTables(db: DatabaseSync)`

## app/src/main/timeTracking.ts

- `dayOf = (at: number) => { const d = new Date(at); return '${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate`
- `function splitByDay(start: number, end: number): Array<[string, number]>`
- `function createTimeTracking(d`

## app/src/main/timeTrackingIpc.ts

- `function hookTime(d: { tracking: TimeTracking; eventsIn(from: number, to: number): Promise<CalEvent[]> })`

## app/src/main/titles.ts

- `setGenericTitles = (g: Generic) => { local = g }`
- `function genericTitle(title: string): boolean`
- `sourceOf = (title: string, eventId: string | null): TitleSource => (genericTitle(title) ? 'generic' : eventId ? 'calendar' : 'user')`

## app/src/main/trash.ts

- `function moveToTrash(id: unknown, d: { store: { meeting: (id: string) => { state: string } | undefined; trashMeeting: (id: string) => boolea`
- `async function emptyTrash(d: { store: { trashed: () => Array<{ id: string }> }; remove: Remove }): Promise<{ deleted: number; failed: number`
- `async function purgeTrash(d: { store: Pick<Store, 'trashedBefore' | 'eraseTrashedTasks'>; remove: Remove }, now = Date.now()): Promise<void>`

## app/src/main/tray.ts

- `linuxTrayHost = (): Promise<boolean> => new Promise((done)`
- `function createTray(d: { show: boolean; visible?: boolean; showNextMeeting?: boolean; recordingIndicatorVisible?(): boolean`

## app/src/main/trayMenu.ts

- `function trayWindowEnd(now: number): number`
- `function nextTrayEvent(events: CalEvent[], now = Date.now()): CalEvent | undefined`
- `function formatTrayTime(start: number, dated: boolean, locale: string = language(), hour12?: boolean): string`
- `function trayTitle(active: { elapsedMs: number; paused: boolean } | null, next?: CalEvent, now = Date.now(), clock = formatTrayTime): string`
- `function trayItems(active: { id?: string; title: string; paused?: boolean; fallingBehind?: boolean } | null, next?: CalEvent, recent: Recent`
- `function trayLook(os: string, active: { paused: boolean; indicatorShown?: boolean } | null, elapsedMs: number, next?: CalEvent, now = Date.n`
- `hasTrayHost = (stdout: string): boolean => /\bboolean true\b/.test(stdout)`

## app/src/main/updateDirect.ts

- `isVersion = (v: unknown): v is string => typeof v === 'string' && SEMVER.test(v)`
- `function newerVersion(a: string, b: string): boolean`
- `function allowedDownload(url: string, serverUrl?: string | null): boolean`
- `function parseServerManifest(raw: unknown, serverUrl: string, arch: string): DirectUpdate | undefined`
- `function parseGithubRelease(raw: unknown, arch: string): DirectUpdate | undefined`
- `async function findDirectUpdate(o: { current: string; serverUrl?: string | null; github: boolean; repo: string; arch: string; fetchJson: Fet`
- `function dmgPath(version: string): string`
- `async function sha256File(path: string): Promise<string>`
- `async function checksumMatches(path: string, sha256: string | undefined): Promise<boolean>`
- `installArgs = (o: { pid: number; dmg: string; target: string; mount: string; app: string }): string[]`
- `async function prepareDirectInstall(u: DirectUpdate, d: DirectInstallDeps, onPercent: (p: number) => void = () => {},`

## app/src/main/updates.ts

- `function updateCheckDue(o: { now: number; last: number | undefined; jitterMs: number; on: boolean }): boolean`
- `function feedFile(platform: string): string`
- `feedRepo = (env: string | undefined = process.env.MEETING_BUDDY_UPDATE_REPO): string`
- `feedUrl = (platform: string): string => 'https://github.com/${feedRepo()}/releases/latest/download/${feedFile(platform)}'`
- `function describeError(err: unknown): string`
- `function updatesOn(o: { packaged: boolean; fake: boolean; profile: boolean; feed: boolean; platform?: string; appImage?: boolean; preview?: `
- `isPreviewBuild = (packageJson: string): boolean`
- `function finishQuit(): void`
- `async function signedWithDeveloperId(execPath = process.execPath): Promise<boolean>`
- `async function hookUpdates(d: { file: string; available: boolean; recording(): boolean; /** started by an AI app and not opened yet: no noti`

## app/src/main/user.ts

- `function macFullName(platform: string = process.platform): string`

## app/src/main/vocab.ts

- `function companyOf(email: string): string | null`
- `setOwnerName = (f: () => string): void => { ownerName = f }`
- `function noteOwnEmail(email: string | null | undefined): void { if (email?.includes('@')) ownEmails.add(email.toLowerCase()) }`
- `setJargon = (f: () => string[]): void => { jargonOf = f }`
- `forgetOwnEmails = (): void => ownEmails.clear()`
- `function meetingWords(m: Pick<Meeting, 'title' | 'titleSource' | 'attendees'>): MeetingWords`
- `function whisperPrompt(w: MeetingWords): string`
- `function spellingLine(w: MeetingWords): string`
- `function dictionaryFiles(platform: string, resourcesPath: string | undefined): string[]`
- `function respell(text: string, w: MeetingWords): string`

## app/src/main/voices/assign.ts

- `unnamed = (speaker: string | null) => speaker === null || speaker === AUDIO_SPEAKER`
- `function voiceOfLines(lines: NamedLine[], turns: VoiceTurn[]): Map<number, number | null>`
- `function nameVoices(lines: NamedLine[], turns: VoiceTurn[], voices: number, o: { /** a line with no name yet (the mic's lines in a room: as `

## app/src/main/voices/cache.ts

- `function encodeWindows(windows: Embedded[]): Buffer`
- `function decodeWindows(buf: Buffer): Embedded[]`
- `readWindows = (file: string): Embedded[] => { try { return decodeWindows(readFileSync(file)) } catch { return [] } }`
- `appendWindows = (file: string, windows: Embedded[]) => { try { appendFileSync(file, encodeWindows(windows)) } catch (e) { console.warn('voic`
- `forgetWindows = (file: string) => { try { rmSync(file, { force: true }) } catch { /* nothing to remove */ } }`

## app/src/main/voices/cluster.ts

- `function kmeans(points: number[][], k: number, starts = KMEANS_STARTS, seed = 1): number[]`
- `function spectral(affinity: number[][], p: number): Level`
- `function clusterVoices(embeddings: Vec[], anchors?: number[]): { count: number; labels: number[] }`
- `async function clusterVoicesWith(embeddings: Vec[], anchors: number[] | undefined, level: (affinity: number[][], p: number) => Promise<Level`

## app/src/main/voices/floor.ts

- `function foldSmall(lines: Array<{ voice: number; /** how long the line is */ ms: number; /** its embedding, any length */ emb: ArrayLike<num`

## app/src/main/voices/index.ts

- `function hookVoices(p`

## app/src/main/voices/model.ts

- `function voiceModel(p`

## app/src/main/voices/passed.ts

- `function passedMeetings(file: string)`

## app/src/main/voices/precompute.ts

- `function skipRound(o: { running: boolean; backlogMs: number }): string | null`
- `function roundClips(spans: Span[], known: (key: string) => boolean, audio: RecentAudio, end = false): Array<[string, Float32Array]>`
- `function hookPrecompute(p`

## app/src/main/voices/process.ts

- `function nativeDir(platform: string = process.platform, arch: string = process.arch, resolve: (id: string) => string = createRequire(import.`
- `function workerEnv(env: NodeJS.ProcessEnv, platform: string = process.platform, dir = nativeDir(platform)): NodeJS.ProcessEnv`
- `voicesProcess = (workerPath: string): TellApart => (request, signal) => new Promise((resolve, reject)`
- `embedProcess = (workerPath: string) => (request: EmbedRequest): Promise<Array<[string, Float32Array]>> => new Promise((resolve, reject)`

## app/src/main/voices/run.ts

- `function shortWindow(lines: Span[], i: number): [number, number]`
- `function placeShort(short: Array<Span & { emb: ArrayLike<number> | null }>, turns: VoiceTurn[], centres: ArrayLike<number>[]): { turns: Voic`
- `windowKey = (a: number, b: number): string => '${Math.round(a * 1000)}-${Math.round(b * 1000)}'`
- `function planWindows(spans: Span[])`
- `async function voiceTurns(audio: AsyncIterable<Float32Array>, spans: Span[], engine: Engine, onProgress?: (seconds: number) => void, known?:`

## app/src/main/voices/sherpa.ts

- `function sherpaEngine(model: string, threads: number): Engine`

## app/src/main/weather.ts

- `function conditionOf(code: number): WeatherCondition`
- `function createWeather(o: { city: () => string; request?: typeof fetch; now?: () => number })`

## app/src/main/webhooks.ts

- `isWebhookUrl = (url: unknown): url is string`
- `signBody = (body: string, secret: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')`
- `async function dispatchWebhook(url: string, event: string, payload: Record<string, unknown>,`
- `function createWebhooks(d: { file: string; seal(plain: string): string; open(sealed: string): string; fetch?: typeof fetch; timeoutMs?: numb`

## app/src/main/widget.ts

- `function createWidget(d: { open(meetingId: string): void; stop(meetingId: string): void; foreground(): boolean; recordingIndicator?(): Recor`

## app/src/main/windowChrome.ts

- `titleBarOverlay = (dark: boolean)`
- `function windowChrome(os: string, dark: boolean): BrowserWindowConstructorOptions`

## app/src/main/windowState.ts

- `function loadWindowState(file: string): WindowState | null`
- `function saveWindowState(file: string, s: WindowState)`
- `function placeWindow(saved: WindowState | null, screens: Area[], d: Defaults): Placement`

## app/src/main/zip.ts

- `async function pack(dir: string, out: string): Promise<void>`
- `async function unpack(zip: string, dir: string): Promise<void>`
- `async function packPortable(dir: string, out: string): Promise<void>`
- `async function unpackPortable(file: string, dir: string): Promise<void>`

## app/src/preload/audioUpload/decode.ts

- `async function wavInfo(reader: AudioReader)`
- `async function decodeAudioUpload(source: AudioSource, sink: AudioSink, signal: AbortSignal): Promise<void>`

## app/src/preload/audioUpload/inspect.ts

- `async function inspectAudioUpload(source: AudioSource, signal: AbortSignal): Promise<number>`

## app/src/preload/audioUpload/m4a.ts

- `async function m4a(reader: AudioReader): Promise<EncodedAudio & { endSeconds?: number; durationMs: number }>`

## app/src/preload/audioUpload/mp3.ts

- `function mp3Header(b: Uint8Array)`
- `async function mp3(reader: AudioReader): Promise<EncodedAudio>`
- `async function mp3Duration(reader: AudioReader): Promise<number>`

## app/src/preload/audioUpload/read.ts

- `function fail(kind: 'format' | 'read' = 'read'): never { throw new AudioFileError(kind) }`
- `text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))`
- `view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)`
- `u32 = (b: Uint8Array, at: number) => view(b).getUint32(at)`
- `function u64(b: Uint8Array, at: number): number { const n = Number(view(b).getBigUint64(at)); if (!Number.isSafeInteger(n)) fail(); return n`

## app/src/renderer/src/App.tsx

- `function App()`

## app/src/renderer/src/agenda.ts

- `function readAgendaOpen(): boolean`
- `function saveAgendaOpen(open: boolean)`
- `function shiftDay(at: number, offset: number): number`
- `function weekDates(at: number): number[]`
- `function stepAgendaDay(selected: number, weekAnchor: number, offset: -1 | 1)`
- `eventPhase = (event: { start: number; end: number }, now: number)`
- `function recordingChoices(events: AgendaEvent[], now: number): AgendaEvent[]`

## app/src/renderer/src/announcementMotion.ts

- `function advanceAnnouncement(front: HTMLElement, reveal: HTMLElement | null, incoming: HTMLElement | null, edges: HTMLElement[], reduced: bo`

## app/src/renderer/src/askAvailability.ts

- `function watchRecordingWait(api: Pick<YogurtApi['conversations'], 'onRecordingWait' | 'waitsForMeeting'>, update: (waiting: boolean) => void`

## app/src/renderer/src/askClipboard.ts

- `function copyAskSelection(event: ClipboardEvent, root: HTMLElement)`

## app/src/renderer/src/askTracer.ts

- `function attachAskTracer(box: HTMLFormElement)`

## app/src/renderer/src/autoExportProgress.ts

- `function earlierStep(s: Earlier, e: { start: true } | { progress: { done: number; total: number } } | { finished: boolean }): Earlier`
- `function savingText(s: { done: number; total: number }): string`

## app/src/renderer/src/blocks.ts

- `noteNodes = () => [`
- `block = (id: BlockId) => BLOCKS.find((b) => b.id === id)!`
- `function blocksHere(editor: Editor): Block[]`
- `mentionContent = (s: Pick<LinkSuggestion, 'kind' | 'id'>, title: string)`

## app/src/renderer/src/buddyData.ts

- `function itemsOf(brief: TodayBrief): DayItem[]`
- `function useTaskList({ meetingId, open = false, sync }: { meetingId?: string; open?: boolean; /** reads again when this changes: the page sh`
- `function useBuddyCounts(/** the page shown: every move reads the numbers again */ sync: string): { today?: number; openTasks?: number }`
- `function smartOf(folder: Folder)`
- `function smartSummary(folder: Folder): string`
- `function refreshAgentStatus()`
- `useAgentStatus = (): AgentStatus => useSyncExternalStore(subscribe, () => status, () => status)`
- `function agentRows(s: AgentStatus): AgentRow[]`

## app/src/renderer/src/burst.ts

- `function burst(run: () => void, quiet: number, most: number)`

## app/src/renderer/src/calendarData.ts

- `function useCalendarPages(): boolean`
- `function useCalendarRange(from: number, to: number)`

## app/src/renderer/src/citationHover.ts

- `function citationHover(d`

## app/src/renderer/src/components/AboutYogurt.tsx

- `function AboutYogurt()`

## app/src/renderer/src/components/ActionTooltipPopup.tsx

- `function ActionTooltipPopup({ label, align = 'center' }: { label: string; align?: 'start' | 'center' })`

## app/src/renderer/src/components/AddMeetingsDialog.tsx

- `function AddMeetingsDialog({ folder, onDone }: { folder: Folder; onDone(added: boolean): void })`

## app/src/renderer/src/components/Agenda.tsx

- `function Agenda({ revision, recording, onStart, onOpen, jumpTo }: Actions & { revision: number; jumpTo?: { at: number } })`
- `function Event({ event, me, now, near, initial, selected, onInspect, recording, loading = false }: Pick<Actions, 'recording'> &`

## app/src/renderer/src/components/AgentActivity.tsx

- `function AgentToolCall({ step, onSource, live }: { step: AgentStep; onSource: OpenSource; live: boolean })`
- `function AgentActivity({ turn, onSource, answerVisible = !!turn.answer }: { turn: ConversationTurn; onSource: OpenSource; answerVisible?: bo`

## app/src/renderer/src/components/AiPanel.tsx

- `function modelName(p: { notesProvider: NotesProvider; agentProviders: Partial<Record<AgentProviderId, AgentProviderConfig>> }): string`
- `function ProposedChanges()`
- `function AiPanel({ go }: { go: (route: string) => void })`

## app/src/renderer/src/components/Announcements.tsx

- `function ImportAnnouncementArt()`
- `function AnnouncementCard({ item, dismiss }: { item: Announcement; dismiss(): void })`
- `function admitAnnouncements(admitted: Set<string>, dropped: Set<string>, cards: Announcement[])`
- `function AnnouncementDeck({ cards, covered }: { cards: Announcement[]; covered: boolean })`
- `function Announcements({ covered = false }: { covered?: boolean })`

## app/src/renderer/src/components/AnswerText.tsx

- `function AnswerText({ md, live, sources, onSource, wordLimit, animate = live }`

## app/src/renderer/src/components/AskContext.tsx

- `chipTitle = (c: ContextTarget) => c.title.trim() || (c.kind === 'meeting' ? t('Untitled meeting') : t('Folder'))`
- `scopeLabel = (chips: ContextTarget[]) => (`
- `function ContextIcon({ target }: { target: ContextTarget })`
- `function AskContext({ chips }: { chips: ContextTarget[] })`
- `function AnswerScope({ chips }: { chips: ContextTarget[] })`

## app/src/renderer/src/components/AskConversation.tsx

- `function AskConversation({ id, pendingDraftKey, initial, loadError = false, home = false, panel = false, panelIntro, modelChip, recording = `

## app/src/renderer/src/components/AudioUpload.tsx

- `function AudioUploadDialog({ file, durationMs, status, closing, onStart, onInspect, onCancel }`
- `function AudioUpload({ file, onClose, onCreated }: { file: AudioUploadFile; onClose: () => void; onCreated?: (id: string) => void })`
- `async function openAudioUpload(onCreated?: (id: string) => void)`
- `function AudioUploadHost()`

## app/src/renderer/src/components/AudioUploadWhen.tsx

- `function AudioUploadWhen({at,durationMs,onChange,disabled=false}:{at:number;durationMs:number;onChange:(at:number)=>void;disabled?:boolean})`

## app/src/renderer/src/components/BackButton.tsx

- `function BackButton({ label, onClick }: { label: string; onClick: () => void })`

## app/src/renderer/src/components/BlockBar.tsx

- `function BlockBar({ editor, run, more }: { editor: Editor; run: (b: Block) => void; more: (button: HTMLElement) => void })`

## app/src/renderer/src/components/BootScreen.tsx

- `function BootScreen()`
- `function MacLaunch({ active }: { active: boolean })`

## app/src/renderer/src/components/CalendarLinkForm.tsx

- `function CalendarLinkForm({ onConnected, onCancel, onBusyChange, autoFocus, variant = 'settings', extra, only }`

## app/src/renderer/src/components/CalendarSettings.tsx

- `function CalendarSettings({ connect = false, access, onAccessChanged }: { connect?: boolean; access?: Access; onAccessChanged?(): void } = {`
- `function GoogleSettings({ names }: { names?: string[] })`

## app/src/renderer/src/components/Chat.tsx

- `function Ask({ id, recording, anchor, onSource }: { id: string; recording: boolean; anchor: HTMLElement | null; onSource: (s: LibrarySource,`

## app/src/renderer/src/components/Checkbox.tsx

- `function Checkbox(props: Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'className'>)`

## app/src/renderer/src/components/ConnectionsTileGrid.tsx

- `function ConnectionsTileGrid({ focus, account, go, access, reload }`

## app/src/renderer/src/components/ConnectionsV2Settings.tsx

- `function AgentWebhooks()`
- `function OtterIntegration()`
- `function ConnectionsV2Settings()`

## app/src/renderer/src/components/ContactsConnect.tsx

- `function ContactsConnect({ settings, empty }: { settings?: boolean; empty?: boolean })`

## app/src/renderer/src/components/ConversationActions.tsx

- `function ConversationActions({ id, title, onNew, onDeleted, onEdit, className = '' }`
- `function ConversationDialog({ id, title, kind, container, onClose, onDeleted }`

## app/src/renderer/src/components/CornerMenu.tsx

- `function CornerMenu({ visible, section, recording, go, shortcuts }: { visible: boolean; section: string; recording: boolean; go(route: strin`

## app/src/renderer/src/components/DayNote.tsx

- `function DayNote({ dayKey }: { dayKey: string })`

## app/src/renderer/src/components/DeleteNote.tsx

- `function DeleteNote({ id, title, onDone }: { id: string; title: string; onDone: (deleted: boolean) => void })`

## app/src/renderer/src/components/DictationSettings.tsx

- `function DictationSettings()`

## app/src/renderer/src/components/DownloadBlob.tsx

- `function DownloadBlob({ fraction, paused = false, onShown }`

## app/src/renderer/src/components/Editor.tsx

- `function Editor(p`

## app/src/renderer/src/components/EditorToolbar.tsx

- `function EditorToolbar({ editor }: { editor: Editor })`

## app/src/renderer/src/components/EventDetails.tsx

- `function EventDetails({ event }: { event: Partial<EventMeta> & Pick<AgendaEvent, 'attendees' | 'calendar'> })`

## app/src/renderer/src/components/FinishSetup.tsx

- `function FinishSetup({ onOpenChange }: { onOpenChange?: (open: boolean) => void } = {})`

## app/src/renderer/src/components/FolderAppearance.tsx

- `function FolderGlyph({ appearance, size = 16 }: { appearance: FolderAppearance; size?: number })`
- `function FolderChoices({ value, onChange, disabled }: { value: FolderAppearance; onChange: (value: FolderAppearance) => void; disabled: bool`

## app/src/renderer/src/components/FolderDialogs.tsx

- `function FolderName({ folder, onDone }: { folder?: Folder; onDone: (made?: Folder) => void })`
- `function DeleteFolder({ folder, onDone }: { folder: Folder; onDone: (deleted: boolean) => void })`
- `function FolderAppearanceDialog({ folder, onDone }: { folder: Folder; onDone: () => void })`

## app/src/renderer/src/components/FolderPicker.tsx

- `function FolderPicker({ meetingId, meetingIds, memberships, suggestedId, onNew, testId, autoFocus = false }: { autoFocus?: boolean; meetingI`
- `function FolderChip({ meetingId, onNew, suggestion: manualSuggestion, row, rowFolders, children, onChoose }: { meetingId: string; onNew?: ()`

## app/src/renderer/src/components/FolderShareDialog.tsx

- `function FolderShare({ folder }: { folder: Folder })`

## app/src/renderer/src/components/FoldersNav.tsx

- `function FoldersNav({ folders, route, go }: { folders?: Folder[]; route: string; go: (route: string) => void })`

## app/src/renderer/src/components/GranolaImport.tsx

- `function ImportSettings({ reveal }: { reveal: boolean })`
- `function useGranolaImport()`
- `function quotaMessage(until: number)`
- `function GranolaMethodPicker({ method, onChange, disabled = false }: { method: GranolaMethod; onChange(method: GranolaMethod): void; disable`
- `function GranolaFeedback({ status, error }: { status?: GranolaStatus; error: string })`

## app/src/renderer/src/components/Ideation.tsx

- `function FrameworkPicker({ value, change }: { value: IdeationFramework; change: (v: IdeationFramework) => void })`
- `function IdeationControls({ id, framework, summary, disabled, save, show }`

## app/src/renderer/src/components/InboxAgentRail.tsx

- `function useRailView(route: string)`
- `function InboxRail({ go, route, view, pick }: ReturnType<typeof useRailView> & { go: (route: string) => void; route: string })`

## app/src/renderer/src/components/InlineError.tsx

- `function InlineError({ testId, className = '', children, retry }`
- `function ReadError({ testId, retry, className = '' }`

## app/src/renderer/src/components/InlineText.tsx

- `function InlineText({ marks = [], children }: { marks?: Mark[]; children: ReactNode })`

## app/src/renderer/src/components/Jargon.tsx

- `function Jargon({ description, icon = true }: { description?: string; icon?: boolean })`

## app/src/renderer/src/components/LevelBars.tsx

- `function LevelBars({ height, className = '', testId, paused = false, stillBars = false, restOpacity = REST_OPACITY, source = 'widget' }: Pro`

## app/src/renderer/src/components/LinkedFrom.tsx

- `function LinkedFrom({ kind, id, empty, heading = true, onRead }: { onRead?(links: Backlink[]): void;  kind: 'meeting' | 'person'; id: string`

## app/src/renderer/src/components/Loading.tsx

- `function Loading({ layout, testId = '${layout}-loading' }`

## app/src/renderer/src/components/LoadingContent.tsx

- `function loadingDecoration(children: ReactNode): ReactNode`
- `function LoadingContent({ pending, children, skeleton, testId, className = '', onReady }`

## app/src/renderer/src/components/LocalApiSettings.tsx

- `function LocalApiSettings()`

## app/src/renderer/src/components/Logo.tsx

- `function Logo({ size = 28, className = 'text-accent' }: { size?: number; className?: string })`
- `function Wordmark({ height = 32 }: { height?: number })`
- `function AppIcon({ className }: { className: string })`

## app/src/renderer/src/components/MeetingReminderSetting.tsx

- `function MeetingReminderSetting({ value, disabled, calendar, onChange, onConnect }`

## app/src/renderer/src/components/MeetingRow.tsx

- `function MeetingRow({ id, recording, paused = false, children, selected, targets, memberships, busy, onSelect, onClick, onTrash }`

## app/src/renderer/src/components/MeetingSelectionBar.tsx

- `function MeetingSelectionBar({ ids, memberships, list, busy, clear, trash }`

## app/src/renderer/src/components/MentionMenu.tsx

- `function mentionQuery(before: string): string | null`
- `function mentionAt(state: EditorState): Omit<MentionQuery, 'line'> | null`
- `function mentionPlugin(report: (q: MentionQuery | null) => void, keys: MutableRefObject<((e: KeyboardEvent) => boolean) | null>, dismissed: `
- `function useMenuOwner(owner: HTMLElement, list: string, active: string | undefined)`
- `function MentionMenu({ query, kind, keys, pick, close, owner }: { query: MentionQuery; kind?: LinkSuggestion['kind']; keys: MutableRefObject`

## app/src/renderer/src/components/MicMenu.tsx

- `function MicMenu({ recording, paused, placement = 'above' }: { recording: boolean; paused?: boolean; placement?: 'above' | 'below' })`

## app/src/renderer/src/components/MicToggle.tsx

- `function MicToggle({ id, state, paused, pill, tooltip }: { id: string; state?: MicState; paused?: boolean; pill?: boolean; tooltip?: string `
- `function MicFeedback({ state, paused }: { state?: MicState; paused?: boolean })`
- `function useMicFeedback(state?: MicState, paused?: boolean)`

## app/src/renderer/src/components/Modal.tsx

- `function Modal({ title, description, children, onCancel, busy = false, closing=false, role = 'dialog', testId, container }`

## app/src/renderer/src/components/ModelsSettings.tsx

- `function modelSize(bytes: number)`
- `function ModelsSettings()`

## app/src/renderer/src/components/NoteAttachments.tsx

- `function NoteAttachments({ meetingId }: { meetingId: string })`

## app/src/renderer/src/components/NoteCover.tsx

- `function NoteCover({ id }: { id: string })`

## app/src/renderer/src/components/NoteDate.tsx

- `function NoteDate({ m }: { m: Meeting })`

## app/src/renderer/src/components/NoteMenu.tsx

- `function summaryAction({ hasSummary, hasContent, recording, busy, downloading, trashed }`
- `function NoteMenu({ conversion, recordingActions, onResume, onRecord, resumeDisabled, transcription, recording, savePending, onRename, onDel`

## app/src/renderer/src/components/NoteReadingPane.tsx

- `function NoteReadingPane({ active, summary, generating, writing, resetting = false, scroll, children }`

## app/src/renderer/src/components/NotesModelWait.tsx

- `function NotesModelWait({ children, downloading }: { children: ReactNode; downloading?: (percent: string) => ReactNode })`

## app/src/renderer/src/components/NotesProviderSettings.tsx

- `function NotesProviderSettings(`

## app/src/renderer/src/components/NotesSetup.tsx

- `function NotesSetup({ go }: { go: (route: string) => void })`

## app/src/renderer/src/components/OnboardingArt.tsx

- `function WelcomeArt()`
- `function ScreenArt({ kind }: { kind: PermissionKind })`
- `function GranolaArt({ status }: { status?: GranolaStatus })`
- `function SpeakerNamesArt()`
- `function SettingsWindowArt({ pane, section }: { pane: string; section?: string })`

## app/src/renderer/src/components/Peek.tsx

- `function useRead<T>(read: () => Promise<T | undefined>, key: string)`
- `function Peek({ target, go, close }: { target: PeekTarget; go: (route: string) => void; close: () => void })`
- `function EventPeek({ event: original, setTitle, go, close, standalone }: { event: AgendaEvent; setTitle: (s: string) => void; go: (route: st`
- `function TaskPeek({ checkSlot, menuSlot, id, setTitle, setOpenRoute, go }: { checkSlot?: HTMLElement | null; menuSlot?: HTMLElement | null; `
- `function PersonDetails({ person, go, compact = false, children, refresh, starSlot }`

## app/src/renderer/src/components/People.tsx

- `function personName(name: string): string`
- `function parsePerson(raw: string): Person | null`
- `function peopleSummary(people: Person[], me: string, limit = 3): string`
- `function peopleChipSummary(people: Person[], me: string)`
- `function useMyName()`
- `function People({ m }: { m: Meeting })`

## app/src/renderer/src/components/PermissionRow.tsx

- `function PermissionRow({ kind, status, onAsk }: { kind: PermissionKind; status?: Access; onAsk(): void })`

## app/src/renderer/src/components/PhoneSettings.tsx

- `function PhoneSettings()`

## app/src/renderer/src/components/Player.tsx

- `function Player(props: PlayerProps) { return props.tracks.length ? <MeetingPlayer key={props.id} {...props} /> : null }`
- `function DeleteRecording({ id, onCancel, onDeleted }: { id: string; onCancel: () => void; onDeleted: () => void })`

## app/src/renderer/src/components/PreparedRecording.tsx

- `function usePreCall(meetingId: string)`
- `function preCallStatus(state: PreCallState, now: number)`
- `function PreCallStatus({ state }: { state: PreCallState })`
- `function PreparedRecording({ state, starting, onStart, onCancel }`

## app/src/renderer/src/components/RecordingAction.tsx

- `function RecordingAction({ label, tooltip = label, ...button }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tooltip?: string `

## app/src/renderer/src/components/RecordingHint.tsx

- `function RecordingHint({ hint }: { hint: NonNullable<WidgetView['note']> })`

## app/src/renderer/src/components/RecordingLeaseBanner.tsx

- `function RecordingLeaseBanner({ events, meeting, day }: { events?: AgendaEvent[]; meeting?: Meeting; day?: number })`
- `function MeetingVisibility({ meeting }: { meeting: Meeting })`

## app/src/renderer/src/components/RecordingMenuItems.tsx

- `function RecordingMenuItems({ actions, close, className }: { actions?: RecordingMenuActions; close: () => void; className?: string })`

## app/src/renderer/src/components/RecordingPill.tsx

- `function RecordingPill({ time, expanded, muted, illustration, className = '', children, ...props }: Props)`

## app/src/renderer/src/components/RecordingReturn.tsx

- `function RecordingReturn({ view, go }: { view: WidgetView; go: (route: string) => void })`

## app/src/renderer/src/components/RecordingTime.tsx

- `function RecordingTime({ view, testId = 'note-elapsed', className = 'note-elapsed' }: { view: WidgetView | null; testId?: string; className?`

## app/src/renderer/src/components/RegenerateForm.tsx

- `function RegenerateForm({ active, edited, disabled, hasSummary, onClose, onSubmit }`

## app/src/renderer/src/components/RemindersSyncCard.tsx

- `function useReminders()`
- `function RemindersButton({ go }: { go(route: string): void })`
- `function RemindersSyncCard()`

## app/src/renderer/src/components/RendererGuard.tsx

- `function RendererRecovery()`
- `function RendererFailureTest({ children }: { children: ReactNode })`

## app/src/renderer/src/components/RightPanel.tsx

- `function RightPanel({ go, route, peek, closePeek, lists }: { lists: ReturnType<typeof useRailView>; go: (route: string) => void; route: stri`

## app/src/renderer/src/components/RolloverCard.tsx

- `function RolloverCard({ dayKey, days, go, isDone, toggle }`

## app/src/renderer/src/components/ScrollFade.tsx

- `function ScrollFade({ children, enabled = true, size = 20 }: { children: ReactElement; enabled?: boolean; size?: number })`

## app/src/renderer/src/components/Search.tsx

- `function Marked({ parts }: { parts: SnippetPart[] })`
- `function smartTaskDetails(task: SmartTask): string[]`
- `function Search({ task = false, onSearchAll, initial, recent, inSettings = false, folder, folders, onOpen, onNavigate, onSettingsChange, onS`

## app/src/renderer/src/components/SearchFilter.tsx

- `function SearchFilter({ label, values = [], choices, change, multiple = false, ariaLabel = label }`

## app/src/renderer/src/components/SettingsGuide.tsx

- `function SettingsGuide({ kind, onOpenAgain, canRelaunch, art = true }: { kind: PermissionKind; onOpenAgain(): void; canRelaunch: boolean; /*`
- `function SettingsArt({ kind }: { kind: PermissionKind })`

## app/src/renderer/src/components/SettingsOverlay.tsx

- `function SettingsOverlay({ close, sidebar, children }: { close(): void; sidebar: ReactNode; children: ReactNode })`

## app/src/renderer/src/components/SettingsSidebar.tsx

- `function SettingsSidebar({ focus, go, onFilter }`

## app/src/renderer/src/components/SettingsToggle.tsx

- `function SettingsToggle({ onClick, ...props }: Omit<ComponentProps<'button'>, 'onClick'> & { onClick(): void | Promise<void> })`

## app/src/renderer/src/components/SetupStatus.tsx

- `transcriptionPhase = (state: SetupState) => state.phase === 'downloading' && state.fraction < 1`
- `transcriptionPercent = (state: SetupState) => new Intl.NumberFormat(language(), { style: 'percent', maximumFractionDigits: 0 }).format(Math.`
- `function setupItems(state: SetupState): StatusItem[]`
- `function SetupStatus({ state }: { state: SetupState })`

## app/src/renderer/src/components/ShareMenu.tsx

- `function ShareMenu({ id, shown, status, hasEnhanced, beforeUse }: { id: string; shown: 'mine' | 'enhanced'; status: NoteStatus; hasEnhanced:`

## app/src/renderer/src/components/Shortcuts.tsx

- `function useShortcutGroups(): (readonly [string, readonly (readonly [string, string])[]])[]`
- `function Shortcuts({ onClose }: { onClose(): void })`

## app/src/renderer/src/components/SidebarChoices.tsx

- `sidebarLabels = () => ({ today: t('Today'), upcoming: t('Upcoming'), calendar: t('Calendar'), notes: t('Notes'), tasks: t('Tasks'), meetings`
- `function useSidebarPages(calendar: boolean)`
- `function useSidebarChoices()`
- `function useSidebarOrder()`
- `function SidebarChoices()`

## app/src/renderer/src/components/SlashMenu.tsx

- `function slashQuery(before: string): string | null`
- `function slashAt(state: EditorState): Omit<SlashQuery, 'line'> | null`
- `function slashPlugin(report: (q: SlashQuery | null) => void, keys: MutableRefObject<((e: KeyboardEvent) => boolean) | null>, dismissed: Muta`
- `matchBlocks = (blocks: Block[], query: string)`
- `function SlashMenu({ blocks, line, keys, pick, close, label, owner }`

## app/src/renderer/src/components/SourceCitation.tsx

- `function SourceCitationCard({ source, sentence, triggerId, open, animate, onOpen, additionalSources = [] }`

## app/src/renderer/src/components/SpokenMenu.tsx

- `function useSpoken(): readonly [Spoken | undefined, (v: Spoken) => void]`
- `SpokenMenu = () => <SpokenPicker state={useSpoken()} />`
- `function SpokenPicker({ state: [spoken, pick], settings = false }: { state: ReturnType<typeof useSpoken>; settings?: boolean })`

## app/src/renderer/src/components/SpokenSetting.tsx

- `function SpokenSetting()`

## app/src/renderer/src/components/StartRecording.tsx

- `function StartRecording({ folderId, onUploaded, onGone, emptyActions, testId = 'start-recording' }: { folderId?: string; emptyActions?: HTML`

## app/src/renderer/src/components/StopIcon.tsx

- `function StopIcon()`

## app/src/renderer/src/components/SummaryTemplatePicker.tsx

- `function SummaryTemplatePicker({ meetingId, hasSummary, onRewrite }: { meetingId: string; hasSummary: boolean; /** absent while a summary ca`

## app/src/renderer/src/components/SummaryWaiting.tsx

- `function SummaryWaiting({ part, outline = true }: { part?: NoteView['part']; outline?: boolean })`

## app/src/renderer/src/components/Swap.tsx

- `function Swap<K extends string>({ show, options, className }: { show: K; options: Record<K, ReactNode>; className?: string })`
- `function SwapText({ text, widest }: { text: string; widest?: string })`

## app/src/renderer/src/components/TaskActionMenu.tsx

- `async function sendTaskToAgent(task: MeetingTask, go: (route: string) => void): Promise<boolean>`
- `function TaskActionMenu({ task, go }: { task: MeetingTask; go: (route: string) => void })`

## app/src/renderer/src/components/TaskBoard.tsx

- `async function moveTask(task: MeetingTask, patch: TaskPatch)`
- `function TaskBoard({ columns, isDone, toggle }: { columns: BoardColumn[]; isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask`
- `function CardMeta({ task }: { task: MeetingTask })`

## app/src/renderer/src/components/TaskDetails.tsx

- `urgencyLabel = (u: TaskUrgency) => ({ do_first: t('Do First'), schedule: t('Schedule'), delegate: t('Delegate'), backlog: t('Backlog') })[u]`
- `byUrgency = (a: MeetingTask, b: MeetingTask)`
- `function UrgencyBadge({ task }: { task: MeetingTask })`
- `function TaskDetails({ task, go, subtaskRef }: { subtaskRef?: Ref<HTMLInputElement>; task: MeetingTask; go: (route: string) => void })`

## app/src/renderer/src/components/TaskTable.tsx

- `priorityLabel = (p: number) => [t('No priority'), t('High'), t('Medium'), t('Low')][p] ?? t('No priority')`
- `function TaskTable({ tasks, urgencySort, sortBy, isDone, toggle }: { tasks: MeetingTask[]; urgencySort?: boolean; sortBy: TaskSortBy; isDone`

## app/src/renderer/src/components/TaskTimer.tsx

- `function TaskTimer({ task }: { task?: MeetingTask })`

## app/src/renderer/src/components/Tasks.tsx

- `thumbSpring = (reduced: boolean) => reduced ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 36 }`
- `function TaskCheck({ checked, onChange, label, priority }: { checked: boolean; onChange: (next: boolean) => void; label: string`
- `function Segmented<T extends string>({ label, value, onChange, options, layoutId, bare = false }`
- `function TaskChips({ task, set }: { task: MeetingTask; set: boolean })`
- `function FolderPills({ id, fallback = true }: { id: string | null; fallback?: boolean })`
- `function TaskTiming({ task, now, badgeOnly }: { task: MeetingTask; now: number; badgeOnly?: boolean })`
- `function TaskRow({ task, done = task.done, go, onToggle, showMeeting = true, canSchedule, action }`
- `function useTaskToggle()`
- `function QuickAddTask({ meetingId, dueDate, autoFocus = false, onAdded, children, placeholder, compact = false }`

## app/src/renderer/src/components/TasksCard.tsx

- `function TasksCard({ title, testId, list, tasks = list.tasks, go, meetingId, add, showMeeting = true, empty, foldKey, rowAction, footer }`

## app/src/renderer/src/components/TeamServerSettings.tsx

- `function TeamServerSettings()`

## app/src/renderer/src/components/ThinkingDots.tsx

- `function ThinkingDots()`

## app/src/renderer/src/components/TimeBlock.tsx

- `function taskDrag(task: MeetingTask)`
- `async function schedule(task: MeetingTask, start: number, minutes = duration(task), syncToGoogle?: boolean)`
- `function TimeBlock({ task, close }: { task: MeetingTask; close: () => void })`
- `function UnscheduledTasks({ tasks }: { tasks: MeetingTask[] })`

## app/src/renderer/src/components/Transcript.tsx

- `function LiveWords({ said }: { said: LiveSaid })`
- `function Transcript({ id, notice, processing=false, replacing=false, recording, inline = false, active = true, onClose, focus, toolbar }`

## app/src/renderer/src/components/TranscriptFind.tsx

- `function TranscriptFind({ lines, list, active, playbackInset, beforeScroll, onFinding, toolbar, onClose, tools }: Props)`

## app/src/renderer/src/components/TranscriptMode.tsx

- `function useCleanRead(): [boolean, (on: boolean) => void]`
- `function TranscriptMode({ clean, onChange }: { clean: boolean; onChange: (clean: boolean) => void })`
- `function CopyTranscriptButton({ id, disabled }: { id: string; disabled: boolean })`

## app/src/renderer/src/components/Transcription.tsx

- `function TranscriptionControl({state,onStop}:{state?:TranscriptionState;onStop?:()=>void})`
- `function transcriptionNotice(state: TranscriptionState | null | undefined, run: () => void, disabled: boolean): TranscriptNotice | undefined`
- `function TranscriptionNotice({ notice, centered, hasLines }: { notice: TranscriptNotice; centered: boolean; hasLines: boolean })`

## app/src/renderer/src/components/TrashToast.tsx

- `function setToastDialog(dialog: HTMLDialogElement | null, beside = false, animate = false)`
- `function retryToast(id: string, title: string, actionTestId: string, retry: () => Promise<void>, testId = id)`
- `async function recordingDeletedToast()`
- `async function moveToTrash(id: string, from?: string): Promise<boolean>`
- `async function moveMeetingsToTrash(ids: string[], from?: string, bulk = true): Promise<string[]>`
- `function TrashToast({ go }: { go: (route: string) => void })`

## app/src/renderer/src/components/TurnOn.tsx

- `function TurnOn({ kind, status, onOn, recording = false, className = 'workspace-button primary', testId = 'turn-on', label, descriptionId }`

## app/src/renderer/src/components/UpdateProgress.tsx

- `function updateLabel(status?: UpdateStatus)`
- `function UpdateProgress({ status }: { status: UpdateStatus })`

## app/src/renderer/src/components/ViewMenu.tsx

- `layoutLabel = (v: TaskViewConfig['layout']) => ({ list: t('List'), board: t('Board'), table: t('Table') })[v]`
- `showLabel = (v: TaskViewConfig['show']) => ({ open: t('To do'), done: t('Done'), email: t('Email'), reminder: t('Reminder'), all: t('All') }`
- `function ViewMenu({ view, change, remove }: { view: TaskViewConfig; change: (next: TaskViewConfig) => void; remove?: () => void })`

## app/src/renderer/src/components/VoiceModelStatus.tsx

- `function VoiceModelStatus()`

## app/src/renderer/src/components/Workspace.tsx

- `function Workspace({ route, meeting, folders, go, back, forward, search, shortcuts, dismissDialogs, collapsed, sidebarMotion, toggleSidebar,`

## app/src/renderer/src/components/WorkspaceSettingsDialog.tsx

- `function WorkspaceSettingsDialog({ folder, onDone, agentFields = false }: { folder: Folder; onDone: () => void; agentFields?: boolean })`

## app/src/renderer/src/components/calendar/CalendarItems.tsx

- `calendarTint = (event: AgendaEvent) => ({ '--cal': event.calendarColor ?? event.calendar?.color ?? 'var(--cal-none)' }) as CSSProperties`
- `function EventCard({ event, variant = 'card', style }: { event: AgendaEvent; variant?: 'card' | 'grid' | 'chip'; style?: CSSProperties })`
- `function TaskCard({ task, done, toggle, compact = false, style, now }: { now?: number; task: MeetingTask; done: boolean; toggle: (task: Meet`
- `function CalendarOff({ status, reload }: { status?: CalendarStatus; reload: () => void })`
- `function dayItems(events: AgendaEvent[], tasks: MeetingTask[])`

## app/src/renderer/src/components/calendar/CalendarPicker.tsx

- `function CalendarColor({ calendar, disabled, onError, inPicker }: { calendar: CalendarSource; disabled?: boolean; inPicker?: boolean; onErro`
- `function CalendarPicker()`

## app/src/renderer/src/components/calendar/eventEdit.ts

- `function editableEvent(event: AgendaEvent)`
- `async function updateEvent(id: string, change: EventChange)`
- `function moveEvent(event: AgendaEvent, start: number)`

## app/src/renderer/src/components/cornerMenuModel.ts

- `function restartState(status: UpdateStatus | undefined, recording: boolean)`
- `function newerRelease(candidate?: string, opened?: string | null)`

## app/src/renderer/src/dates.ts

- `function useDay(): string`
- `function useBoundaryTime(end: number | null | undefined, start?: number): number`

## app/src/renderer/src/focusNavigation.ts

- `function installFocusNavigation(doc: Document)`

## app/src/renderer/src/folderSelection.ts

- `function folderCheck(ids: readonly string[], memberships: FolderMemberships, folder: string): FolderCheck`
- `nextFolderCheck = (checked: FolderCheck) => checked !== true`
- `function reconcileFolderChecks(pending: PendingFolderChecks, ids: readonly string[], memberships: FolderMemberships): PendingFolderChecks`

## app/src/renderer/src/folders.ts

- `function useFolders(meetingId?: string | null): Folder[] | undefined`
- `function useFolderRead(meetingId?: string | null)`
- `async function addMeetingsToFolder(folder: string, ids: string[])`
- `async function setMeetingsInFolder(folder: string, ids: string[], on: boolean)`

## app/src/renderer/src/followLatest.ts

- `function attachFollowLatest(el: HTMLElement, body: HTMLElement, stuck: { current: boolean }, behind: (value: boolean) => void)`

## app/src/renderer/src/i18n.tsx

- `function applyLanguage(id: string)`
- `useLanguage = () => useSyncExternalStore(onLanguage, language)`
- `function tx(text: string, parts: Record<string, ReactNode>): ReactNode[]`
- `compactCount = (count: number) => <bdi dir="ltr">{'+${count}'}</bdi>`

## app/src/renderer/src/keys.ts

- `keys = (mac: string): string => shortcutLabel(mac, os())`
- `command = (e: { metaKey: boolean; ctrlKey: boolean }): boolean => commandKey(e, os())`
- `onMac = (): boolean => os() === 'darwin'`
- `osWords = (w: OsWords): string => forOs(w, os())`
- `keysOf = (id: string): string => shortcutKeys(id, os())`
- `shortcutOf = (e: KeyboardEvent) => appShortcutOf(e, os())`

## app/src/renderer/src/liveChat/Conversation.tsx

- `function Conversation({ room, active }: { room: LiveChatRoom; active: boolean })`

## app/src/renderer/src/liveChat/Panel.tsx

- `function TeamChatWindow()`
- `function LivePanel({ floating = false, covered = false })`

## app/src/renderer/src/liveChat/Saved.tsx

- `function Files({ files }: { files: LiveChatFile[] })`
- `function Editor({ room, item, message, task, close, drafts }`
- `function Saved({ items, room, drafts: archive }: { drafts?: Drafts; items: LiveChatSaved[]; room?: LiveChatRoom })`
- `function Archive({ id, version }: { id: string; version: number })`

## app/src/renderer/src/liveChat/actions.tsx

- `function reason(error: LiveChatError)`
- `useRun = () => useContext(Actions)`
- `function Feedback({ children }: { children: ReactNode })`

## app/src/renderer/src/liveChat/context.tsx

- `useLive = () => useContext(Live)`
- `api = () => window.yogurt.liveChat`
- `function LiveProvider({ children }: { children: ReactNode })`
- `function LiveButton({ sidebar, note, recording }: { sidebar?: boolean; note?: string; recording?: boolean })`
- `function LiveEvent({ id }: { id?: string | null })`
- `function LiveIndex()`
- `function Gap({ id }: { id: string })`
- `clock = (at: number) => new Date(at).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' })`

## app/src/renderer/src/meetingDateJump.ts

- `function resolveMeetingDate(at: number, cards: Card[], more: boolean, now = Date.now()): Destination`
- `function landOnHeading(root: HTMLElement, heading: HTMLElement, top: number)`
- `function useMeetingDateJump(request: { at: number } | undefined, past`

## app/src/renderer/src/meetingRowKeys.ts

- `function deleteMeetingFromKey(event: RowKey, rowFocused: boolean, recording: boolean, trash: () => void)`

## app/src/renderer/src/meetingRowMotion.ts

- `async function changeMeetingRows<T>(kind: Change['kind'], ids: string[], change: () => Promise<T>, changed: (result: T) => string[] = () => `
- `function onMeetingPause(listen: (id: string, paused: boolean) => void)`
- `async function changeMeetingPause(id: string, paused: boolean, change: () => Promise<boolean>)`
- `async function readMeetingRows<T>(read: () => Promise<T>): Promise<T>`
- `function captureMeetingRows(root: HTMLElement, next: MeetingCard[], pending: Map<string, boolean>): Snapshot | undefined`
- `function playMeetingRows(root: HTMLElement, snapshot: Snapshot): () => void`
- `function useMeetingRowMotion(root: RefObject<HTMLElement | null>, scope: string)`

## app/src/renderer/src/meetingSelection.ts

- `function meetingSelection(state: MeetingSelection, action: Action): MeetingSelection`
- `selectsMeeting = (selected: number, command: boolean, shift: boolean) => selected > 0 || command || shift`
- `meetingTargets = (selected: string[], id: string) => selected.includes(id) ? selected : [id]`
- `function draggedMeetings(value: string): string[]`

## app/src/renderer/src/mentionPlacement.ts

- `function mentionPosition(line: { left: number; top: number; bottom: number }, menu: { width: number; height: number }, viewport: { width: nu`
- `function textareaMentionRect(input: HTMLTextAreaElement, start: number)`

## app/src/renderer/src/motion.ts

- `scrollBehavior = (): ScrollBehavior`
- `function useReducedMotion(): boolean`
- `function glide(el: HTMLElement, top: number, done: () => void, ms: number = motion.surface): () => void`
- `function followGlide(el: HTMLElement, done: () => void)`
- `function usePopoverPresence<T>(open: T, animate = true, exitMs: number = motion.micro)`

## app/src/renderer/src/noteAutosave.ts

- `registerAutosave = (save: NoteAutosave) => { open.add(save); return () => { if (save.dispose()) open.delete(save) } }`
- `flushOpenNotes = async (): Promise<boolean> => (await Promise.all([...open].map((s) => s.flush()))).every(Boolean)`
- `handoffOpenNotes = (): boolean => [...open].map((s) => s.flushSync()).every(Boolean)`

## app/src/renderer/src/noteLifecycle.ts

- `function installNoteLifecycle()`

## app/src/renderer/src/noteMerge.ts

- `function mergeNoteView(cur: NoteView | undefined, v: NoteView): { view: NoteView; /** a rewrite was turned down for edits on screen */ keptE`

## app/src/renderer/src/notesSetup.ts

- `notesPercent = (fraction: number) => new Intl.NumberFormat(language(), { style: 'percent', maximumFractionDigits: 0 })`
- `notesUpgradeActive = (setup: SetupState) => !setup.notesDownloading && !setup.notesError && !!(setup.notesUpgradePending || setup.notesUpgra`
- `notesUpgradeSize = (bytes: number) => new Intl.NumberFormat(language(), { maximumFractionDigits: 1 }).format(bytes / 1e9)`
- `notesDownloadVisible = (setup?: SetupState) => !!setup && !!(setup.notesDownloading || setup.notesError || notesUpgradeActive(setup))`
- `function notesDownloadText(setup: SetupState)`
- `function notesReadyNotice()`

## app/src/renderer/src/onlineMeeting.ts

- `function isOnlineMeetingLocation(location?: string | null): boolean`
- `function meetingPlace(location?: string | null, joinUrl?: string | null)`

## app/src/renderer/src/openNoteTasks.ts

- `function onNoteTick(meetingId: string, tick: Tick, kind: 'editor' | 'page' = 'editor'): () => void`
- `function installPanelTicks(): () => void`
- `function tickInOpenNote(task: Pick<MeetingTask, 'meetingId' | 'anchor'>, done: boolean): boolean`
- `function onNoteEdit(meetingId: string, edit: Edit, kind: 'editor' | 'page' = 'editor'): () => void`
- `async function editInOpenNote(meetingId: string, edit: NoteEdit, by = Infinity): Promise<NoteEditResult>`
- `function installNoteEdits(): () => void`

## app/src/renderer/src/paging.ts

- `async function loadUpTo<C extends { id: string; startedAt: number }>(fetch: Fetch<C>, target: number, page: number): Promise<{ cards: C[]; m`

## app/src/renderer/src/peek.tsx

- `usePeek = () => useContext(PeekContext)`

## app/src/renderer/src/permissionCopy.ts

- `permissionCopy = (k: PermissionKind): { icon: typeof Mic; name: string; reason: string; pane: string; where: string }`
- `function finishSetupReason(k: PermissionKind): string`
- `screenCopy = (id: 'welcome' | PermissionKind | 'ready'): { title: string; text: string }`

## app/src/renderer/src/permissionFlow.ts

- `function usePermissionFlow(kind: PermissionKind, initial: Access | undefined, done?: () => void)`

## app/src/renderer/src/playerVisibility.ts

- `function attachPlayerVisibility(list: HTMLElement, dock: HTMLElement)`

## app/src/renderer/src/rendererErrors.ts

- `function reportRendererError(error: unknown, componentStack?: string | null)`
- `function installRendererErrors()`

## app/src/renderer/src/screens/Agents.tsx

- `function AgentStatusOverview()`
- `function AgentsSettings({ go }: { go: (route: string) => void })`

## app/src/renderer/src/screens/Analytics.tsx

- `share = (part: number, whole: number) => whole ? new Intl.NumberFormat(language(), { style: 'percent' }).format(part / whole) : '–'`
- `function Analytics({ heading }: { heading: ReactNode })`

## app/src/renderer/src/screens/Calendar.tsx

- `function Calendar()`

## app/src/renderer/src/screens/ChatPage.tsx

- `function ChatPage({ id, go, openSource }: { id: string | null; go: (route: string) => void; openSource: (s: LibrarySource, match?: string) =`

## app/src/renderer/src/screens/Favorites.tsx

- `favoriteKind = (f: Pick<Favorite, 'kind'>): FavoriteKind => f.kind === 'note' ? 'meeting' : f.kind`
- `favoriteRoute = (f: Favorite) => f.kind === 'task' ? '/timeline' : routeOf({ kind: f.kind === 'person' ? 'person' : 'meeting', id: f.id })`
- `function useFavorites()`
- `function Favorites({ go }: { go(route: string): void })`
- `function FavoriteToggle({ kind, id, on, onChange, testId = 'favorite-toggle', className = 'ghost-btn workspace-icon' }`
- `function FavoritesNav({ route, go, shortcut }: { shortcut: string; route: string; go(route: string): void })`

## app/src/renderer/src/screens/Folder.tsx

- `function Folder({ folder, open, onUploaded, go }: { folder: FolderRow; open: (id: string) => void; onUploaded: (id: string) => void; go: (ro`

## app/src/renderer/src/screens/Home.tsx

- `function Home({ open, openSearch, openFolder, agendaJump, searching }: { open: (id: string) => void; openSearch: () => void; openFolder?: (i`
- `function LibraryEmpty({ testId, icon, title, description, retry, children }`
- `function usePastNotes(folder?: string)`
- `function PastNotes({ cards, day, more, sentinel, onOpen, openFolder, showFolders = true, loading = false }: { loading?: boolean; cards: Meet`
- `function PastCard({ c, onOpen, openFolder, openFolders, more, when, fixed, me, selected, dragIds, showFolders = true, loading = false }: { m`
- `function MeetingListLoading({ grouped = true, showFolders = true }: { grouped?: boolean; showFolders?: boolean })`

## app/src/renderer/src/screens/MeetingSearch.tsx

- `function MeetingSearch({ state, change, position, folders, back, open }`

## app/src/renderer/src/screens/Note.tsx

- `function Note({ id, onTitleChange, at, folderSuggestion, onSource, onResumeRequested, go = route => window.yogurt.nav.go(route) }`

## app/src/renderer/src/screens/Notes.tsx

- `function Notes({ open }: { open: (id: string) => void })`
- `function cardTitle(card: { title: string; titleSource?: string | null; preview?: string }): string`

## app/src/renderer/src/screens/Onboarding.tsx

- `function Onboarding({ state, plan, onDone }: { state: SetupState; plan: OnboardingPlan; onDone(): void })`

## app/src/renderer/src/screens/People.tsx

- `function People({ go }: { go: (route: string) => void })`
- `function Person({ email, go }: { email: string; go: (route: string) => void })`

## app/src/renderer/src/screens/Settings.tsx

- `function NextMeetingSetting({ visible, on, onChange }: { visible: boolean; on: boolean; onChange(on: boolean): void | Promise<void> })`
- `function ThemeSwitch({ value, disabled, onChange }: { value: Theme; disabled?: boolean; onChange(v: Theme): void })`
- `function Settings({ revision = 0, indexing = false, focus, shortcuts, go }: { revision?: number; indexing?: boolean; focus?: string; shortcu`
- `function RecordingSetting({ on, disabled, onChange, reveal = false }: { on: boolean; disabled?: boolean; onChange: (on: boolean) => Promise<`

## app/src/renderer/src/screens/Tasks.tsx

- `function Tasks({ go }: { go: (route: string) => void })`

## app/src/renderer/src/screens/Timeline.tsx

- `function TimelineRail({ go }: { go: (route: string) => void })`

## app/src/renderer/src/screens/Today.tsx

- `function Today({ go }: { go: (route: string) => void })`

## app/src/renderer/src/screens/Trash.tsx

- `function Trash({ open }: { open: (id: string) => void })`

## app/src/renderer/src/screens/Upcoming.tsx

- `function Upcoming()`

## app/src/renderer/src/screens/settings/AiApps.tsx

- `function AiApps()`
- `function AssistantChanges()`

## app/src/renderer/src/screens/settings/DataPages.tsx

- `function TasksPage()`
- `function DataPage()`

## app/src/renderer/src/screens/settings/ShortcutsPage.tsx

- `function ShortcutsPage({ open }: { open?(): void })`

## app/src/renderer/src/screens/settings/Updates.tsx

- `function Updates()`

## app/src/renderer/src/screens/settings/useSettingSave.ts

- `function useSettingSave(actionId: string, refresh: () => void)`

## app/src/renderer/src/scrollActivity.ts

- `function installScrollActivity(root: Document)`

## app/src/renderer/src/searchFilters.ts

- `function searchDateCommand(at: number | undefined, query: string)`
- `function searchDateLabel(date: SearchDate, locale = language())`
- `function searchFilterHighlights(query: string, people: SearchPersonMatch[], date?: { start: number; end: number })`
- `function searchFilterEmptyMessage(people: Person[], date?: string)`

## app/src/renderer/src/searchRanking.ts

- `byMeetings = (a: { count: number; latestAt?: number }, b: { count: number; latestAt?: number }) => b.count - a.count || (b.latestAt ?? 0) - `
- `function scoreCommand(command: Command, query: string): number`
- `function isSearchQuestion(query: string): boolean`
- `function searchPalette<C extends Command, M extends Meeting, P extends SearchPersonMatch = SearchPersonMatch>(`

## app/src/renderer/src/settingsSections.ts

- `shownSections = (): (keyof typeof sections)[] => [`
- `function sectionFor(focus?: string)`

## app/src/renderer/src/shortcutsHint.ts

- `async function showShortcutsHint(openShortcuts: () => void): Promise<void>`

## app/src/renderer/src/sidebarWidth.ts

- `clampSidebarWidth = (width: number): number`
- `function readSidebarWidth(): number`
- `function saveSidebarWidth(width: number)`
- `function sidebarWidthForKey(width: number, key: string, rtl: boolean): number | undefined`
- `function useSidebarWidth(collapsed: boolean)`

## app/src/renderer/src/summaryPresentation.ts

- `function summaryPresentation(notes: Pick<NoteView, 'status' | 'enhanced' | 'draft'>)`
- `function useSummaryPresentation(notes: NoteView | undefined, reduced: boolean)`

## app/src/renderer/src/team.ts

- `function publishStatus(next: TeamStatus)`
- `useTeam = () => useSyncExternalStore(subscribe, () => status, () => undefined)`
- `async function result<T>(request: Promise<TeamResult<T>>)`
- `function useTeamAction()`

## app/src/renderer/src/transcriptCopy.ts

- `function copyAsShown(e: ClipboardEvent<HTMLElement>): void`

## app/src/renderer/src/transcriptFindRanges.ts

- `function transcriptFindRanges(list: HTMLElement, lines: ReadonlyArray<{ track: string; startMs: number; text: string }>, query: string)`

## app/src/renderer/src/trashMeetings.ts

- `async function trashMeetings(ids: string[], trash: (id: string) => Promise<Result>)`
- `async function restoreMeetings(ids: string[], restore: (id: string) => Promise<void>)`

## app/src/renderer/src/useAgendaCard.ts

- `function useAgendaCard(panel: RefObject<HTMLDialogElement | null>, opener: HTMLButtonElement | null, onClose: (restoreFocus?: boolean) => vo`
- `function positionAgendaCard(el: HTMLElement, row: HTMLElement, list: HTMLElement, column: HTMLElement, onClose: (restoreFocus?: boolean) => `

## app/src/renderer/src/useAnswerReveal.ts

- `function useAnswerReveal(text: string, live: boolean, done: boolean, sources: LibrarySource[])`

## app/src/renderer/src/useCitationIntent.ts

- `function selectionIn(element: HTMLElement)`
- `function useCitationIntent(options: Options)`

## app/src/renderer/src/useDialogFocus.ts

- `function useDialogFocus()`

## app/src/renderer/src/useFollowLatest.ts

- `function useFollowLatest(scroll: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, enabled: boolean, initiallyFollowing`

## app/src/renderer/src/useJoinWindow.ts

- `function useJoinWindow(start: number, end: number | null | undefined): boolean`

## app/src/renderer/src/useLoadingState.ts

- `function useLoadingState(pending: boolean)`

## app/src/renderer/src/useNoteCalendar.ts

- `function useNoteCalendar(m: Meeting)`

## app/src/renderer/src/useNotePopover.ts

- `function useNotePopover(card: RefObject<HTMLDivElement | null>, chip: RefObject<HTMLButtonElement | null>, onClose: (restore?: boolean) => v`

## app/src/renderer/src/useRecordingControls.ts

- `function useRecordingControls(id: string, recording: boolean, paused: boolean)`

## app/src/renderer/src/useScrollMemory.ts

- `rememberedScroll = (key: string) => positions.get(key)`
- `function rememberScrollPositions()`
- `function useScrollMemory<T extends HTMLElement>(key: string, ready = true)`

## app/src/renderer/src/useSearchRecents.ts

- `function useSearchRecents(folder?: string)`

## app/src/renderer/src/useSidebarPeek.ts

- `function useSidebarPeek(collapsed: boolean, route: string)`

## app/src/renderer/src/useSmoothText.ts

- `function useSmoothText(text: string, live: boolean, opts: { minCommitMs?: number; startShown?: boolean; finish?: boolean } = {}): string`

## app/src/renderer/src/useThinkingWord.ts

- `function useThinkingWord(run: string | number, active: boolean)`

## app/src/renderer/src/windows/Dictation.tsx

- `function Dictation()`
- `function DictationPill({ view }: { view: DictationView })`

## app/src/renderer/src/windows/MenuPanel.tsx

- `function MenuPanel()`

## app/src/renderer/src/windows/Prompt.tsx

- `function Prompt()`
- `function reminderTime(start: number, now: number): string`
- `function PromptCard({ view, onAction }: { view: PromptView; onAction(action: PromptAction): void })`

## app/src/renderer/src/windows/Widget.tsx

- `function Widget()`
- `function RecordingNotch({ view, time, layout }: RecordingProps)`

## app/src/renderer/src/windows/menuPanelState.ts

- `isPanelTab = (v: unknown): v is PanelTab => PANEL_TABS.includes(v as PanelTab)`
- `openingTab = (recording: boolean, asked?: string | null): PanelTab => isPanelTab(asked) ? asked : recording ? 'now' : 'today'`
- `function tabRoute(tab: PanelTab, now?: Pick<PanelNow, 'id'> | null): string`
- `taskRoute = (task: Pick<MeetingTask, 'meetingId' | 'meetingKind'>)`
- `function matches(text: string, query: string): boolean`
- `function progressOf(now: Pick<PanelNow, 'eventStart' | 'eventEnd'>, at: number): { fraction: number; leftMs: number } | null`
- `function groupTasks(tasks: MeetingTask[], at: number): TaskGroup[]`

## app/src/renderer/src/windows/widgetMorph.ts

- `function widgetPillWidth(readout: HTMLElement, withMic = false)`
- `function useWidgetLayout()`
- `function useWidgetMorph(card: React.RefObject<HTMLDivElement | null>, layout: WidgetLayout, warning: boolean, time: string, muted: boolean, `

## app/src/shared/agendaCard.ts

- `function agendaCardSpace(column: Rect, list: Rect, row: Rect, viewport: { width: number; height: number })`
- `function agendaCardSide(space: { top: number; bottom: number }, previous?: AgendaCardSide): AgendaCardSide`

## app/src/shared/agendaNote.ts

- `resumesNote = (note: AgendaEvent['note']): boolean => note?.source !== 'audio-file' && (note?.state === 'stopped' || note?.state === 'done')`
- `function agendaNoteAction(event: AgendaEvent, recording: MeetingCard | undefined, now: number): 'start' | 'open' | 'prepare' | null`
- `function unusedPreparedNote(p: { state: string; eventEnd: number | null; openedAt: number | null; mine: string; enhanced: string | null; seg`

## app/src/shared/agentAskStep.ts

- `function thinkingWords(random = Math.random)`
- `function stepText(step: AskStep | undefined, tick: number): string`

## app/src/shared/answerPreamble.ts

- `function withoutPreamble(text: string, o: { streaming?: boolean } = {}): string`

## app/src/shared/answerReveal.ts

- `function completeAnswerMarkdown(text: string): string`
- `function answerWordCount(node: PMNode): number`
- `function revealAnswerDoc(doc: PMNode, limit: number): PMNode`

## app/src/shared/askAgent.ts

- `function agentStepText(step: AgentStep): string`
- `function recordAgentStep(steps: AgentStep[], step: AgentStep): AgentStep[]`

## app/src/shared/askContext.ts

- `function attachContext<T extends ContextChip>(scope: T[], draft: T[]): T[]`
- `function contextKey(chips: ContextChip[]): string { return JSON.stringify(chips.map(c => '${c.kind}:${c.id}').sort()) }`
- `function chipScope(chips: ContextChip[], meeting: (id: string) => boolean, folder: (id: string) => string[]): string[] | undefined`
- `function askDestination(route: string): AskDestination`
- `function askOverDialogs(dialogs: (string | undefined)[]): 'ask' | 'dismiss' | 'blocked'`
- `function mentionAt(value: string, caret: number): { start: number; end: number; query: string } | undefined`

## app/src/shared/askPresentation.ts

- `async function askHomeConversation(api`
- `function recentHistory<T extends { title: string; draft: string; updatedAt: number }>(list: T[], limit = 30, now = Date.now())`

## app/src/shared/askStep.ts

- `function stepText(step: AskStep | undefined, tick: number): string`

## app/src/shared/askTracer.ts

- `function createTracerSchedule(initial: TracerState, play: () => number, stop: () => void)`

## app/src/shared/audioUpload.ts

- `function uploadDate(at: number): string`
- `function uploadStartedAt(value: string, original: number): number | undefined`
- `function uploadTime(at: number): string`
- `function uploadDateTime(date: string, time: string, original: number): number | undefined`
- `function uploadDayAllowed(at:number,now=Date.now())`
- `function uploadClock(value:string,at:number,locale:string):number|undefined`
- `function stepUploadClock(at:number,minutes:number):number`

## app/src/shared/beta.ts

- `isBetaKey = (key: unknown): key is BetaKey => BETA_FEATURES.some((f) => f.key === key)`
- `betaOn = (settings: Partial<Record<BetaKey, unknown>>, key: BetaKey): boolean => settings[key] === true`

## app/src/shared/calendarIdentity.ts

- `eventIds = (event: CalendarIdentity): string[] => [event.id, ...(event.aliases ?? [])]`
- `matchesEvent = (event: CalendarIdentity, id: string | null): boolean => !!id && eventIds(event).includes(id)`

## app/src/shared/calendarLayout.ts

- `startOfDay = (ms: number, add = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime() `
- `startOfWeek = (ms: number, weekStart = 1) => startOfDay(ms, -((new Date(ms).getDay() - weekStart + 7) % 7))`
- `function calendarRange(mode: CalendarMode, anchor: number, weekStart = 1): { from: number; to: number; days: number[] }`
- `function stepAnchor(mode: CalendarMode, anchor: number, step: 1 | -1): number`
- `function isoWeek(ms: number): number`
- `isAllDay = (e: Timed) => e.end - e.start >= 86_400_000 - 3_600_000 && atMidnight(e.start) && atMidnight(e.end)`
- `function wallMinutes(ms: number, day: number): number`
- `onDay = <T extends Timed>(items: T[], day: number): T[] => { const next = startOfDay(day, 1); return items.filter(e => e.start < next && (e.`
- `function layoutDay<T extends Timed>(items: T[], day: number): Placed<T>[]`
- `function snapToEvent(placed: Array<{ top: number; height: number }>, minute: number): number`

## app/src/shared/calendarLink.ts

- `function calendarAddress(raw: string): URL | null`

## app/src/shared/calendarPicker.ts

- `function shiftCalendarDay(at: number, days: number): number`
- `function nearestEvents<T extends { start: number }>(events: T[], at: number): T[]`

## app/src/shared/citationCard.ts

- `function citationCardPassage(source: LibrarySource, answerSentence: string)`
- `function citationLineWindow(heights: number[], match: number): { start: number; end: number }`

## app/src/shared/citationHighlights.ts

- `function citationHighlights(node: PMNode): PMNode`

## app/src/shared/citations.ts

- `citedIn = (answer: string): number[] => [...new Set(numbers(answer))]`
- `function normalizeCitations(answer: string, sources: Array<{ n: number }>): string`
- `function tidyCitations(answer: string, sources: Array<{ n: number; meetingId: string }>): string`
- `function citationDoc(answer: string, sources: Array<{ n: number; meetingId: string }>, live = false, collapseParagraph = true): PMNode`
- `tidyAgentCitations = (answer: string, sources: Array<{ n: number; meetingId: string }>) => tidyCitations(normalizeCitations(answer, sources)`
- `function agentCitationDoc(answer: string, sources: Array<{ n: number; meetingId: string }>, live = false, collapseParagraph = true): PMNode`
- `function citationExcerptLines(text: string): PMNode[][]`
- `citationExcerptText = (text: string): string => citationExcerptLines(text).map(line => line.map(n => n.text ?? '').join('')).join('\n')`
- `function citationPassage(excerpt: string, answerSentence: string): { before: string; match: string; after: string }`
- `function citationTargetIndex(lines: string[], match: string, near = 0): number`

## app/src/shared/cleanRead.ts

- `function cleanLine(text: string, english: boolean): string`
- `function isBackchannel(text: string): boolean`
- `function looksEnglish(texts: string[]): boolean`
- `function cleanLines<L extends Said>(lines: L[], english: boolean): L[]`
- `function readClean<L extends Said>(lines: L[]): L[]`

## app/src/shared/comingUp.ts

- `function pickNext(events: CalEvent[], now: number): string | undefined`
- `canJoinEvent = (start: number, end: number | null | undefined, now: number): boolean`

## app/src/shared/companion.ts

- `phoneCompanionOn = (env: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform): boolean`

## app/src/shared/dates.ts

- `function localeTag(tag: string): string | undefined`
- `daysAgo = (ms: number, now = Date.now())`
- `function dayLabel(ms: number, opts: { weekday?: boolean } = {}): string`
- `function noteDateLabel(ms: number): string`
- `timeOf = (ms: number) => new Date(ms).toLocaleTimeString(language(), { hour: 'numeric', minute: '2-digit' })`
- `function eventTimeRange(start: number, end: number | null | undefined, locale = language()): string`

## app/src/shared/dayTimeStats.ts

- `function computeDayTimeStats(events: ReadonlyArray<{ start: number; end: number }>, dayStartMs: number, nowMs: number, workdayEndHour = 18):`

## app/src/shared/dictation.ts

- `dictationAvailable = (platform: string): boolean => platform === 'darwin' || platform === 'win32'`
- `function acceleratorOf(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolea`
- `soloKeyOf = (shortcut: string): string | undefined => SOLO_KEYS[shortcut]`
- `function soloShortcutFrom(e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }, mac: boolean): string`
- `function shortcutLabel(accel: string, mac: boolean): string`
- `function heldKeys(accel: string, mac: boolean): string`

## app/src/shared/downloadBlob.ts

- `function flight(phase: number) { const a = TAU * phase / LAP; return [51 - 25 * Math.cos(a), -22 * Math.sin(a)]; }`
- `firmAt = (p: number) => clamp((p - .70) / (LAST_HOME - .70)) ** 3;`
- `function createMotion(value = 0): BlobMotion { return { real: value, shown: Math.min(value, LAST_HOME), time: 0, home: DROPS.map(() => false`
- `function setReal(m: BlobMotion, value: number)`
- `function stepMotion(m: BlobMotion, dt: number)`
- `function shapeAt(m: BlobMotion, reduced = false)`

## app/src/shared/engine-protocol.ts

- `outOfGraphicsMemory = (message: string): boolean`

## app/src/shared/exportNotes.ts

- `toPlainText = (md: string): string => docText(mdToDoc(md))`
- `function toClipboard(md: string, includeCredit = false): { text: string; html: string }`
- `function questionAnswerClipboard(question: string, answer: string): { text: string; html: string }`
- `function transcriptClipboard(lines: Segment[]): { text: string; html: string }`
- `function transcriptDoc(lines: Segment[], o: { gap?: boolean } = {}): PMNode`
- `withHead = (meeting: Pick<Meeting, 'title' | 'startedAt' | 'attendees'>, md: string): string => '${headLines(meeting, false).join('\n')}\n\n`
- `function toMarkdownFile(meeting: Meeting, notes: string, segments: Segment[], includeCredit = true, myNotes = '', line = ''): string`
- `function fileNameFor(title: string, startedAt: number): string`
- `function shareTarget(shown: 'mine' | 'enhanced', status: NoteStatus, hasEnhanced = false): { side: 'mine' | 'enhanced'; writing: boolean; fe`

## app/src/shared/folderAppearance.ts

- `isFolderIcon = (v: unknown): v is FolderIconId => typeof v === 'string' && Object.hasOwn(FOLDER_ICONS, v)`
- `isFolderColor = (v: unknown): v is FolderColor => typeof v === 'string' && Object.hasOwn(FOLDER_COLORS, v)`
- `function isFolderAppearance(v: unknown): v is FolderAppearance`

## app/src/shared/folderSuggestion.ts

- `function folderSuggestionPrompt(folders: SuggestionFolder[], meeting: { title: string; attendees: { name: string }[]; summary: string }): st`
- `function parseFolderSuggestion(raw: string, folders: Pick<SuggestionFolder, 'id' | 'name'>[]): { folderId: string | null; confidence: number`
- `function shouldSuggestFolder(o: { hasFolders: boolean; filed: boolean; trashed: boolean; recording: boolean; summary: boolean; state: string`

## app/src/shared/follow.ts

- `function inView(row: Box, v: View): boolean`
- `function followTarget(row: Box, v: View, always = false): number | null`
- `function followMotion(from: number, duration: number, ease: (progress: number) => number)`

## app/src/shared/highlight.ts

- `function markWords(text: string, query: string): SnippetPart[]`

## app/src/shared/i18n.ts

- `isLocale = (id: unknown): id is string => typeof id === 'string' && LOCALES.some((l) => l.id === id)`
- `dirOf = (id: string): 'rtl' | 'ltr' => (LOCALES.find((l) => l.id === id)?.rtl ? 'rtl' : 'ltr')`
- `function matchLocale(preferred: readonly string[]): string`
- `function translate(source: Record<string, Table>, lang: string, text: string, vars?: Vars): string`
- `language = () => current`
- `function setLanguage(id: string)`
- `function onLanguage(l: () => void)`
- `t = (text: string, vars?: Vars) => translate(tables, current, text, vars).replace(/\bYogurt\b/g, 'Meeting Buddy')`
- `msg = (text: string) => text`
- `moreItems = (count: number) => t('and {count} others', { count })`

## app/src/shared/ideation.ts

- `isNoteKind = (v: unknown): v is NoteKind => v === 'meeting' || v === 'ideation'`
- `isIdeationFramework = (v: unknown): v is IdeationFramework => IDEATION_FRAMEWORKS.some((f) => f.id === v)`

## app/src/shared/jargon.ts

- `function addTerm(list: string[], term: string): string[]`
- `function cleanJargon(v: unknown): string[]`

## app/src/shared/links.ts

- `appUrl = (t: LinkTarget) => '${APP_SCHEME}://${t.kind}/${encode(t.id)}'`
- `personAddress = (x: unknown): string | null => typeof x === 'string' && EMAIL.test(x.trim()) ? x.trim().toLowerCase() : null`
- `function parseAppUrl(url: unknown): LinkTarget | null`
- `routeOf = (t: LinkTarget) => t.kind === 'person' ? '/person/${encode(t.id)}' : '/note/${t.id}'`
- `function personOfRoute(route: string): string | null`
- `function deepLinkRoute(url: unknown): string | null`
- `function linksIn(md: string): Array<{ toKind: 'meeting' | 'person'; toId: string }>`
- `plainMentions = (md: string) => md.replace(MENTION, (_m, label: string) => /^meetingbuddy:\/\//i.test(label.replace(/\\(.)/g, '$1')) ? '' : `
- `function restoreMentions(previous: string, next: string): string`

## app/src/shared/liveWords.ts

- `function wordsOf(h: Heard): LiveWord[]`
- `joinWords = (ws: LiveWord[]): string => ws.map((w, i) => (i === 0 || w.glue ? w.text : ' ' + w.text)).join('')`
- `function replaceWords(cur: LiveWord[], incoming: LiveWord[], drop: (w: LiveWord) => boolean): LiveWord[]`
- `function afterFinal(ws: LiveWord[], f: { endMs: number; text: string }): LiveWord[]`

## app/src/shared/markdown.ts

- `function splitAnchor(text: string): { text: string; anchor: string | null }`
- `stripAnchors = (md: string) => md.replace(/[ \t]\^t[0-9a-z]{8}[ \t]*$/gm, '')`
- `notesWithoutAnchors = <T extends { mine: string; enhanced: string | null }>(n: T, o: { links?: boolean } = {}): T`
- `function newAnchor(): string`
- `function setBoxByAnchor(md: string, anchor: string, done: boolean): string | undefined`
- `taskLineBody = (t: { owner: string | null; dueDate: string | null }, text: string)`
- `function setLineByAnchor(md: string, anchor: string, body: string): string | undefined`
- `function mdToDoc(md: string, o: Opts = {}): PMNode`
- `escapeText = (t: string) => t.replace(/[\\*_[\]]/g, '\\$&').replace(/<(?=\/?mine>)/g, '\\<').replace(/~~/g, '\\~\\~')`
- `function docToMd(doc: PMNode): string`

## app/src/shared/micVoice.ts

- `micBlank = (speaker: string | null | undefined): boolean => speaker == null || speaker === 'me'`
- `micVoice = (l: Line): string | null`
- `isMine = (l: Line): boolean => l.track === 'me' && micVoice(l) === null`
- `function inRoom(segments: Array<{ track: string; text: string }>): boolean`

## app/src/shared/onboarding.ts

- `isEssential = (k: PermissionKind) => ESSENTIAL.includes(k)`
- `function firstRunPlan(o: { granola?: boolean; ask: boolean; welcomed: boolean; introSeen: boolean; status: PermissionStatus; kinds?: readonl`
- `function screensOf(steps: readonly OnboardingStep[]): OnboardingScreen[]`
- `viaSystemSettings = (k: PermissionKind, a: Access) => a === 'denied' || k === 'accessibility'`
- `function missing(st: PermissionStatus, kinds: readonly PermissionKind[] = PERMISSION_KINDS): Missing[]`
- `function nudge(st: PermissionStatus, dismissed: readonly PermissionKind[], kinds: readonly PermissionKind[] = PERMISSION_KINDS): Missing[]`
- `function bootHoldMs(readyAt: number): number`

## app/src/shared/people.ts

- `normalizedEmail = (value: unknown): string | null => typeof value === 'string' && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value.trim()) ? va`
- `function matchingOwnEmail(people: Person[], emails: string[]): string | null`
- `personEmail = (email: string) => email.trim().toLowerCase()`
- `function isRoom(person: { name?: string | null; email?: string | null }, type?: unknown): boolean`
- `attendeePrivacy = (focused: boolean, text: string) => focused || text.includes('@')`
- `attendeeMembership = (people: Person[]) => membership(people.map(p => p.email?.trim() ? 'email:${personEmail(p.email)}' : 'name:${p.name}'))`
- `sameAttendeeMembership = (a: string | null, b: string) => a === b || (a != null && normalizedMembership(a) === normalizedMembership(b))`
- `function emailName(email: string): string`
- `function resolvedPersonName(email: string, display: string | null, seen: string[]): string`
- `function matchingEmailAttendee(name: string, people: Person[]): Person | undefined`
- `function companyDomain(person: Person): string`
- `function groupPeople<Row extends { p: Person }>(rows: Row[])`
- `function initials(name: string): string`
- `roomAttendee = (name: string | null, email: string | null)`

## app/src/shared/platform.ts

- `function capabilities(platform: string): Capabilities`
- `function settingsPage(platform: string, kind: PermissionKind): boolean`
- `function platformOf(real: string, env: Record<string, string | undefined>): string`
- `function helperFile(kind: HelperKind, platform: string): string`
- `micListHelper = (platform: string): HelperKind => (platform === 'darwin' ? 'system' : 'audio')`
- `function supportedKinds(c: Capabilities): PermissionKind[]`
- `function shortcutLabel(mac: string, platform: string): string`
- `commandKey = (e: { metaKey: boolean; ctrlKey: boolean }, platform: string): boolean`
- `function forOs(w: OsWords, platform: string): string`

## app/src/shared/preCall.ts

- `preCallCopy = (title: string) => (`

## app/src/shared/rendererError.ts

- `function rendererError(error: unknown, componentStack?: string | null): RendererError`

## app/src/shared/routes.ts

- `settingsRoute = (section: SettingsSection) => section === 'general' ? '/settings' : '/settings/' + section`
- `isSettingsRoute = (route: string) => route === '/settings' || route.startsWith('/settings/')`
- `canonicalRoute = (route: string) => route === '/agents' ? settingsRoute('connections') : route === '/trash' ? settingsRoute('trash') : route`
- `isAppRoute = (route: unknown): route is string => typeof route === 'string' &&`

## app/src/shared/said.ts

- `unspaced = (ch: string | undefined): boolean => !!ch && NO_SPACE.test(ch)`
- `function joinSaid(texts: string[]): string`

## app/src/shared/searchPeople.ts

- `searchPersonKey = (person: Person) => person.email?.trim() ? 'email:${personEmail(person.email)}' : 'name:${nameKey(person.name)}'`
- `uniqueSearchPeople = <P extends Person>(people: P[]) => [...new Map(people.map(p => [searchPersonKey(p), p])).values()]`
- `removeSearchSpan = (query: string, span: { start: number; end: number }) => (query.slice(0, span.start) + ' ' + query.slice(span.end)).repla`
- `completeSearchPerson = (query: string, match: SearchPersonMatch) => query.slice(0, match.start) + (match.person.name.trim() || match.person.`
- `function matchSearchPeople<P extends Person>(query: string, people: P[], chosen: Person[] = [], options: SearchOptions = {})`
- `function attendeeSuggestions(query: string, known: Person[], attendees: Person[], me: string, events: CalEvent[] = [], eventId?: string | nu`

## app/src/shared/searchQuery.ts

- `function weekStartOf(locale: string): number`
- `searchWords = (text: string) => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !stopWords.has(w))`
- `function parseSearchQuery(query: string, { now = new Date(), locale = new Intl.DateTimeFormat().resolvedOptions().locale, language = locale,`
- `function oneEdit(a: string, b: string): boolean`

## app/src/shared/shortcuts.ts

- `shortcutsFor = (os: string) => SHORTCUTS.filter((s) => os === 'darwin' || !s.macOnly)`
- `macKeys = (id: string): string => byId.get(id)!.keys`
- `shortcutKeys = (id: string, os: string): string => shortcutLabel(macKeys(id), os)`
- `function matchesShortcut(s: Shortcut, e: Keys, os: string): boolean`
- `appShortcutOf = (e: Keys, os: string): Shortcut | undefined => SHORTCUTS.find((s) => !s.editor && matchesShortcut(s, e, os))`
- `accelerator = (id: string): string`

## app/src/shared/sidebar.ts

- `isSidebarItem = (v: unknown): v is SidebarItem => SIDEBAR_ITEMS.includes(v as SidebarItem)`
- `function sidebarVisibilityOf(saved: unknown): SidebarVisibility`
- `function cleanSidebarPatch(raw: unknown): Partial<SidebarVisibility> | undefined`
- `function sidebarOrderOf(saved: unknown): SidebarNavId[]`

## app/src/shared/smartInput.ts

- `function parseSmartInput(line: string, { now = new Date(), language = 'en' }: { now?: Date; language?: string } = {}): SmartTask`

## app/src/shared/smoothText.ts

- `stillShown = (shown: string, text: string) => (text.startsWith(shown) ? shown : text.slice(0, whole(text, common(shown, text))))`

## app/src/shared/softPair.ts

- `function softPairAlpha(x: number, y: number, phase: number): number`

## app/src/shared/speakerColors.ts

- `function speakerOrder(previous: readonly string[], names: readonly (string | null)[]): string[]`
- `function speakerColor(track: string, name: string | null | undefined, order: readonly string[]): number | undefined`

## app/src/shared/speechWave.ts

- `function speechAt(anchor: SpeechAnchor, now: number)`
- `function pcmLevel(samples: Float32Array): number`
- `function micFloor(recent: number[], input: { me: number })`
- `function speechSample(previous: SpeechAnchor, input: { me: number; them: number }, now: number, floor = -Infinity): SpeechAnchor`
- `function recordingSpeech(previous: SpeechAnchor, levels: { me: number; them: number }, floors: { me: number[]; them: number[] }, muted: bool`
- `function speechBars({ drive, phase }: ReturnType<typeof speechAt>, reduced: boolean, restOpacity = REST_OPACITY)`
- `function speechRestAt(anchor: SpeechAnchor)`

## app/src/shared/spoken.ts

- `isSpoken = (v: unknown): v is Spoken => v === 'multi' || (WHISPER_CODES as readonly unknown[]).includes(v)`
- `spokenOf = (v: unknown): Spoken => (isSpoken(v) ? v : 'en')`
- `whisperLanguage = (s: Spoken): string | undefined => (s === 'multi' ? undefined : s)`
- `isoOf = (code: string): string => ISO[code] ?? code`
- `function spokenLanguageName(code: string, ui: string): string`
- `function pickableLanguages(ui: string): Array<{ code: Spoken; name: string }>`

## app/src/shared/structuredTask.ts

- `isTaskUrgency = (v: unknown): v is TaskUrgency => TASK_URGENCIES.includes(v as TaskUrgency)`
- `function cleanSubtasks(raw: unknown, newId: () => string): Subtask[] | undefined`
- `function readSubtasks(json: unknown): Subtask[]`

## app/src/shared/taskViews.ts

- `function taskViewOf(raw: unknown): TaskViewConfig`
- `function savedViewOf(raw: unknown): SavedTaskView | null`
- `function shows(task: MeetingTask, show: TaskShow): boolean`
- `function dateBucket(task: MeetingTask, now = Date.now()): string`
- `priorityBucket = (task: MeetingTask) => 'p:${task.priority ?? 0}'`
- `function bucketKeys(groupBy: TaskGroupBy): string[]`
- `function sortTasks(tasks: MeetingTask[], sortBy: TaskSortBy, desc = false): MeetingTask[]`
- `function groupTasks(tasks: MeetingTask[], view: Pick<TaskViewConfig, 'groupBy' | 'sortBy'>, now = Date.now()): Array<{ key: string; tasks: M`
- `function withWaiting(groups: Array<{ key: string; tasks: MeetingTask[] }>): Array<{ key: string; tasks: MeetingTask[] }>`
- `isDropTarget = (key: string) => key !== 'overdue' && key !== 'earlier'`
- `function dropPatch(task: MeetingTask, key: string, now = Date.now()): TaskPatch | null`
- `function undoPatch(task: MeetingTask, patch: TaskPatch): TaskPatch`
- `function stillMoved(moved: MeetingTask, now: MeetingTask | undefined, patch: TaskPatch): boolean`

## app/src/shared/templates.ts

- `function cleanTemplate(v: unknown): SummaryTemplate | undefined`
- `allTemplates = (custom: SummaryTemplate[] = []): SummaryTemplate[] => [...SUMMARY_TEMPLATES, ...custom.filter((t) => !SUMMARY_TEMPLATES.some`
- `findTemplate = (id: string | null | undefined, custom: SummaryTemplate[] = []): SummaryTemplate | undefined`
- `function templateInstructions(t: SummaryTemplate | undefined): string[]`

## app/src/shared/transcript.ts

- `function echoRuns<L extends { track: string; hidden?: boolean; echoConfident?: boolean }>(lines: L[]): Array<{ echo: boolean; lines: L[] }>`
- `function clock(ms: number): string`
- `function turns<L extends Pick<Said, 'track' | 'startMs' | 'speaker'> & { endMs?: number }>(lines: L[]): L[][]`
- `function transcriptRowKey(track: Said['track'], previous?: Pick<Said, 'track' | 'startMs'>): string`
- `function lineAt(lines: Array<{ startMs: number }>, ms: number): number`
- `function bubbles<L extends Said>(lines: L[]): L[][]`
- `function withLive<L extends Said>(lines: L[], live: LiveSaid[]): Array<L | (Said & { live: LiveSaid })>`
- `function stableKeys(prev: string[], prevKeys: number[], next: string[], nextKey: number): { keys: number[]; next: number }`
- `function recentRuns<L extends object, R extends { lines: L[] }>(runs: R[], cap: number, step: number): { runs: R[]; earlier: number }`
- `transcriptSpeaker = (line: { track: string; speaker?: string | null }): string => line.speaker === AUDIO_SPEAKER ? t('Audio') : line.track =`

## app/src/shared/transcriptFind.ts

- `function transcriptMatches(lines: ReadonlyArray<{ track: string; startMs: number; text: string }>, query: string): TranscriptMatch[]`
- `function transcriptMatchIndex(matches: TranscriptMatch[], selected: TranscriptMatch | null): number`
- `function stepTranscriptMatch(current: number, step: number, count: number): number`
- `function transcriptFindScrollTop(hit: { top: number; bottom: number }, view: { top: number; bottom: number; scrollTop: number }): number | n`

## app/src/shared/transcriptReplacement.ts

- `function transcriptReplacement(saved:Line[],draft:Line[]):Line[]`
- `function previousSpeaker(lines:Line[],track:Segment['track'],startMs:number,endMs:number):string|null`

## app/src/shared/transcription.ts

- `transcriptionBusy = (state?: TranscriptionState | null) => !!state && ['preparing','queued','transcribing','waiting-model','waiting-recordin`
- `function transcriptionLabel(state?: TranscriptionState | null)`

## app/src/shared/trash.ts

- `trashCutoff = (now: number) => now - TRASH_DAYS * DAY`

## app/src/shared/types.ts

- `isRecordingIndicator = (value: unknown): value is RecordingIndicator => value === 'pill' || value === 'notch' || value === 'off'`
- `micIsOff = (state?: MicState) => state === 'off' || state === 'still-off' || state === 'unmuting' || state === 'restoring-off'`
- `micPendingAction = (state?: MicState) => state === 'restoring-off' ? 'muting' : state === 'muting' || state === 'unmuting' ? state : undefin`

## app/src/shared/wave.ts

- `function formatElapsed(ms: number): string`

## app/src/shared/widgetGesture.ts

- `function widgetDragDelta(press: WidgetPress, x: number, y: number)`
- `function isWidgetClick(press: WidgetPress, x: number, y: number, at: number)`

## app/src/shared/widgetMorph.ts

- `function notchLayout(display: { id: number; bounds: WidgetRect }, notch: DisplayNotch | null): WidgetLayout | null`
- `function widgetLayout(pill: WidgetRect, area: WidgetRect): WidgetLayout`
- `function widgetSizedPill({ pill, open, bounds }: WidgetLayout, measured: number): WidgetRect`
- `function widgetDragLayout(frame: WidgetLayout, surface: WidgetRect, dx: number, dy: number, area: WidgetRect): WidgetLayout`
- `function widgetRestLayout(frame: WidgetLayout, area: WidgetRect, height: number): WidgetLayout`
- `function widgetExpanded(layout: WidgetLayout, warning: boolean): WidgetRect`
- `function widgetContains(rect: WidgetSurface, x: number, y: number): boolean`
- `widgetSettings = (note: WidgetView['note']) => note?.code === 'no-mic' ? 'mic' : note?.code === 'no-system-audio' ? 'systemAudio' : null`

## integrations/mcp/src/find.mjs

- `function profileFolder(platform, env, home)`
- `function helperPlaces(platform, env, home, read = readText)`
- `function findHelper(`

## integrations/mcp/src/offline.mjs

- `function answers(said = NOT_INSTALLED)`
- `function serve(input, output, said)`

## integrations/obsidian/src/find.ts

- `function findHelper(`

## integrations/obsidian/src/notes.ts

- `function ownProperties(m: Meeting): Own`
- `function noteName(title: string, start: string): string`
- `function freePath(folder: string, stem: string, taken: Set<string>): string`
- `function noteBody(markdown: string, includeTranscript: boolean): string`
- `function yogurtIdOf(text: string): string | undefined`
- `function noteContent(existing: string | undefined, own: Own, body: string): string`

## integrations/obsidian/src/sync.ts

- `async function importMeetings(`

## integrations/obsidian/src/yogurt.ts

- `function openYogurt(): Promise<Yogurt>`
- `async function connect(command: string, args: string[] = [], env: NodeJS.ProcessEnv = process.env): Promise<Yogurt>`

## integrations/raycast/src/ask-yogurt.tsx

- `function AskYogurt(`

## integrations/raycast/src/components/meeting-list.tsx

- `function MeetingList()`

## integrations/raycast/src/components/meeting.tsx

- `async function perform(action: () => Promise<unknown>)`
- `function MeetingActions({ row }: { row: MeetingRow })`
- `function MeetingPane({ id }: { id: string })`
- `function MeetingDetail({ row }: { row: MeetingRow })`

## integrations/raycast/src/lib/errors.ts

- `function refusal(message: string): YogurtError`
- `function errorMessage(error: unknown): string`

## integrations/raycast/src/lib/export.ts

- `async function saveMarkdown(`

## integrations/raycast/src/lib/mcp.ts

- `function createCaller(options?: Options): Call`

## integrations/raycast/src/lib/meetings.ts

- `function meetingsApi(call: Call = callYogurt)`
- `function dateLabel(value: string): string`
- `function markdownText(value: string): string`
- `function meetingMarkdown(value: Meeting): string`
- `function answerMarkdown(value: Answer): string`

## integrations/raycast/src/lib/recording-command.ts

- `async function recordingCommand(action: RecordingAction)`

## integrations/raycast/src/lib/use-load.ts

- `function useLoad<T>(`

## integrations/raycast/src/pause-recording.ts

- `async function Command()`

## integrations/raycast/src/recent-meetings.tsx

- `function RecentMeetings()`

## integrations/raycast/src/resume-recording.ts

- `async function Command()`

## integrations/raycast/src/search-meetings.tsx

- `function SearchMeetings()`

## integrations/raycast/src/start-recording.ts

- `async function Command()`

## integrations/raycast/src/stop-recording.ts

- `async function Command()`

## integrations/raycast/src/tools/ask.ts

- `async function ask(input: Input)`

## integrations/raycast/src/tools/get-meeting.ts

- `async function getMeeting(input: Input)`

## integrations/raycast/src/tools/get-transcript.ts

- `async function getTranscript(input: Input)`

## integrations/raycast/src/tools/list-meetings.ts

- `async function listMeetings(input: Input)`

## integrations/raycast/src/tools/search.ts

- `async function search(input: Input)`

## integrations/raycast/src/tools/start-recording.ts

- `confirmation: Tool.Confirmation<Input> = async (input) => (`
- `async function startRecording(input: Input)`

## integrations/raycast/src/tools/stop-recording.ts

- `async function stopRecording()`

## integrations/raycast/src/tools/upcoming-meetings.ts

- `async function upcomingMeetings()`

## integrations/raycast/src/upcoming-meetings.tsx

- `function UpcomingMeetings()`

## ios/Yogurt/Recording/LiveTranscriber.swift

- `func languageName(_ locale: Locale) -> String`

## ios/YogurtKit/Sources/YogurtKit/Ask/LocalAsk.swift

- `func citedNumbers(_ text: String) -> [Int] { text.matches(of: citation).flatMap { numbers($0.output.1) } }`
- `func renumber(_ raw: String, lookup: (Int) -> Cited?) -> (String, [AskSource])`

## ios/YogurtKit/Sources/YogurtKit/Crypto/Sodium.swift

- `func wipe(_ d: inout Data)`

## ios/YogurtKit/Sources/YogurtKit/LiveChatUI/LiveChatEntry.swift

- `func chatText(_ key: String) -> String`

## ios/YogurtKit/Sources/YogurtKit/Recording/Level.swift

- `public func micLevel(dbfs: Double) -> Double`
- `public func dbfs(rms samples: UnsafeBufferPointer<Float>) -> Double`
- `public func dbfs(rms samples: [Float]) -> Double { samples.withUnsafeBufferPointer { dbfs(rms: $0) } }`

## ios/YogurtKit/Sources/YogurtKit/Store/Database.swift

- `func clampedInt64(_ d: Double) -> Int64`

## ios/YogurtKit/Sources/YogurtKit/Store/Models.swift

- `public func notesHash(_ text: String) -> String`

## ios/YogurtKit/Sources/YogurtKit/Store/Search.swift

- `func ftsQuery(_ query: String) -> String?`

## ios/YogurtKit/Sources/YogurtKit/Store/ServerMirror.swift

- `func serverDate(_ value: JSONValue?) -> Date?`

## ios/YogurtKit/Sources/YogurtKit/Store/Store.swift

- `func ms(_ d: Date) -> Int64 { clampedInt64(d.timeIntervalSince1970 * 1000) }`
- `func json<T: Encodable>(_ v: T) -> String { String(decoding: (try? JSONEncoder().encode(v)) ?? Data("null".utf8), as: UTF8.self) }`

## ios/YogurtKit/Sources/YogurtKit/Summary/Summarizer.swift

- `public func cleanNotes(_ raw: String) -> String`
- `public func cleanTitle(_ raw: String) -> String`

## ios/YogurtKit/Sources/YogurtKit/Sync/Discovery.swift

- `func eachEndpoint<E: Sendable, T>(_ endpoints: [E], isolation: isolated (any Actor)? = #isolation, soft: (Error) -> Bool,`

## ios/YogurtKit/Sources/YogurtKit/Sync/Pairing.swift

- `func pairExchange(_ t: Transport, code: String, phoneName: String, phoneKey: Data, phoneId: String, phoneModel: String? = nil) async throws `

## ios/YogurtKit/Sources/YogurtKit/Sync/PhoneModel.swift

- `func phoneModelIdentifier(environment: [String: String] = ProcessInfo.processInfo.environment) -> String`

## ios/YogurtKit/Sources/YogurtKit/Sync/Status.swift

- `public func relativeTime(_ date: Date, now: Date = Date()) -> String`

## ios/YogurtKit/Sources/YogurtKit/Sync/Transport.swift

- `public func isLocalNetworkDenied(_ error: NWError) -> Bool`

## ios/YogurtKit/Sources/YogurtKit/Text/Markdown.swift

- `public func markdownBlocks(_ markdown: String) -> [MarkdownBlock]`

## packages/picker/src/asr.ts

- `function pickAsr(hw: Hardware, c: Catalog, opts: { exclude?: string[] } = {}): AsrChoice`
- `parakeetKeepsUp = (rtf: number | null | undefined): boolean => typeof rtf === 'number' && rtf <= KEEPS_UP_RTF`
- `function asrCandidates(hw: Hardware, c: Catalog, opts: { exclude?: string[] } = {}): CatalogAsr[]`
- `async function pickBySpeed<M extends { id: string }>(candidates: M[], measure: (m: M, onCpu?: boolean) => Promise<number | null>, opts: { la`
- `speedKey = (hw: Hardware): string => [SPEED_CHECK_VERSION, hw.os, hw.arch, hw.cpuModel, hw.cores ?? '', hw.gpu.kind, hw.gpu.name].join('|')`

## packages/picker/src/bandwidth.ts

- `function bandwidthGBs(hw: Hardware, device: 'gpu' | 'cpu'): number`

## packages/picker/src/catalog-schema.ts

- `function validateCatalog(raw: unknown, allowedLicenses: string[]): { ok: true; catalog: Catalog } | { ok: false; errors: string[] }`

## packages/picker/src/pick.ts

- `function pick(hw: Hardware, models: CatalogModel[], opts: { minTokPerSec?: number } = {}): PickResult`

## server/src/access.ts

- `function maxRole(...roles: Array<Role | null | undefined>): Role | null`
- `function canWrite(role: Role | null | undefined): boolean`
- `function atLeast(role: Role | null | undefined, min: Role): boolean`
- `function folderRole(input: { memberRole: Role | null; isShared: boolean; orgRole: Role | null }): Role | null`
- `function meetingRole(input`
- `function opensFolder(before: Place, after: Place): boolean`
- `function sharedLast(before: Place, after: Place, recorded: string | null): string | null`
- `function managesMeeting(input: { isOwner: boolean; folderRole: Role | null }): boolean`
- `function changesMoreThanContent(before: Meeting, patch: MeetingWrite): boolean`

## server/src/app.ts

- `function createApp(deps: Deps)`

## server/src/audio/s3.ts

- `function uriEncode(value: string, keepSlash = false): string`
- `function presignS3(cfg: S3Config, input: PresignInput): string`
- `function audioObjectKey(input: { retentionDays: number; orgId: string; meetingId: string; fileId: string; ext: string })`

## server/src/auth.ts

- `function hashSecret(secret: string): Buffer`
- `function parsePat(token: string): { id: string; secret: string } | null`
- `async function mintPat(`
- `async function verifyPat(repo: Repo, token: string, now: Date): Promise<PatRecord | null>`
- `function authenticate(deps: Deps): MiddlewareHandler<AppEnv>`
- `function requireOrg(deps: Deps): MiddlewareHandler<AppEnv>`
- `function requireScope(scope: Scope): MiddlewareHandler<AppEnv>`
- `sessionOnly: MiddlewareHandler<AppEnv> = async (c, next)`
- `hasAllowlist = (cfg: Pick<Config, 'allowedEmails' | 'allowedDomains'>) => cfg.allowedEmails.length > 0 || cfg.allowedDomains.length > 0;`
- `function createBetterAuth(cfg: Config, database: BetterAuthOptions['database'])`

## server/src/chat/crypto.ts

- `function parseChatKeys(raw: string | undefined): ChatKey[] | null`
- `function seal(key: Buffer, aad: string, plain: Buffer | string): Buffer`
- `function open(key: Buffer, aad: string, sealed: Uint8Array): Buffer`
- `roomTag = (key: Buffer, value: string): string => createHmac('sha256', key).update(value, 'utf8').digest('hex');`

## server/src/config.ts

- `function loadConfig(env: Record<string, string | undefined> = process.env): Config`
- `function isEmailAllowed(email: string, cfg: Pick<Config, 'allowedEmails' | 'allowedDomains'>): boolean`
- `function authProviders(cfg: Config): string[]`

## server/src/db/migrate.ts

- `async function migrate(pool: pg.Pool): Promise<void>`

## server/src/db/pgRepo.ts

- `function nodePgDb(pool: pg.Pool): SqlDb`

## server/src/events.ts

- `isChatEvent = (type: EventType): type is ChatEventType => type.startsWith('chat.');`

## server/src/http.ts

- `async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>>`
- `function listQuery(c: Context): { since?: string; afterId?: string; limit: number }`
- `function nextPage<T extends { id: string }>(rows: T[], limit: number, ts: (row: T) => string): { since: string; after: string } | null`

## server/src/routes/agent.ts

- `function agentRoutes(deps: Deps, sync: SyncService)`

## server/src/routes/audio.ts

- `function audioRoutes(deps: Deps)`

## server/src/routes/chat.ts

- `function chatRoutes(deps: Deps)`

## server/src/routes/info.ts

- `function infoRoutes(deps: Deps)`

## server/src/routes/leases.ts

- `function leaseRoutes(deps: Deps)`

## server/src/routes/orgs.ts

- `function orgRoutes(deps: Deps, sync: SyncService)`

## server/src/routes/pages.ts

- `function pageRoutes(deps: Deps)`
- `function sendPage(c: Context, render: (nonce: string) => string)`
- `function escapeHtml(s: string): string`
- `function signInPage(o: { returnTo: string; providers: string[]; provider: string | null; nonce: string; forApp: boolean; signUp: boolean })`
- `function accountPage(o`

## server/src/routes/pkce.ts

- `function pkceRoutes(deps: Deps)`

## server/src/routes/sync.ts

- `function syncRoutes(deps: Deps, sync: SyncService)`

## server/src/routes/tokens.ts

- `function tokenRoutes(deps: Deps)`

## server/src/routes/updates.ts

- `function updateRoutes(deps: Deps)`

## share/src/api.ts

- `function network(ip: string): string`
- `function createApi(store: Store, o: ApiOptions = {})`

## share/src/client.ts

- `newShareKey = (): string => b64(crypto.getRandomValues(new Uint8Array(32)))`
- `async function seal(key: string, part: Part, value: unknown): Promise<Sealed>`
- `async function open<T>(key: string, part: Part, sealed: Sealed): Promise<T>`
- `shareLink = (origin: string, id: string, key: string): string => '${origin.replace(/\/$/, '')}/s/${id}#${key}'`
- `function parseLink(link: string): { id: string; key: string } | null`

## share/src/db.ts

- `async function openDb(url: string | undefined, dir: string | undefined): Promise<Db>`

## share/src/ids.ts

- `newId = (): string => randomBytes(16).toString('base64url')`
- `newOwnerToken = (): string => randomBytes(32).toString('base64url')`
- `hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')`

## share/src/store.ts

- `function createStore(db: Db)`
