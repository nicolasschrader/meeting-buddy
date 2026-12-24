import type { PreCallState } from '../shared/preCall'
import type { MeterPacket } from '../shared/speechWave'
import type { VoiceModelState } from '../shared/beta'
import { audioUpload } from './audioUpload'
import type { DictationView } from '../shared/dictation'
import type { WidgetLayout } from '../shared/widgetMorph'
import type { SidebarNavId } from '../shared/sidebar'
import { contextBridge, ipcRenderer } from 'electron'
import { capabilities, platformOf } from '../shared/platform'
import type { LiveChatState } from '../shared/liveChat'
import { phoneCompanionOn, type CompanionStatus } from '../shared/companion'
import type { AutoExportState, ChatView, ContactsStatus, GoogleCalendarStatus, RemindersStatus, TeamEvent, TeamLease, ConversationSummary, ConversationView, NoteEdit, NoteView, PromptAction, PromptView, ProposedChange, SetupState, UpdateStatus, WidgetView, YogurtApi } from '../shared/types'

function onLevel(channel: 'widget:level' | 'dictation:level', cb: (packet: MeterPacket) => void) {
  const on = (_event: unknown, packet: MeterPacket) => cb(packet)
  ipcRenderer.on(channel, on)
  return () => { ipcRenderer.off(channel, on) }
}

const api: YogurtApi = {
  reportRendererError: report => ipcRenderer.send('renderer:error', report),
  platform: process.platform,
  os: platformOf(process.platform, process.env),
  capabilities: capabilities(platformOf(process.platform, process.env)),
  fake: process.env.YOGURT_FAKE === '1',
  phone: phoneCompanionOn(process.env),
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    remove: id => ipcRenderer.invoke('models:remove', id),
  },
  setup: {
    state: () => ipcRenderer.invoke('setup:state'),
    onState: (cb) => {
      const on = (_e: unknown, s: SetupState) => cb(s)
      ipcRenderer.on('setup:state', on)
      return () => { ipcRenderer.removeListener('setup:state', on) }
    },
    retry: () => ipcRenderer.invoke('setup:retry'),
    skipUpgrade: () => ipcRenderer.invoke('setup:skip-upgrade'),
    downloadUpgrade: () => ipcRenderer.invoke('setup:download-upgrade'),
    removeUpgrade: () => ipcRenderer.invoke('setup:remove-upgrade'),
  },
  voiceModel: {
    state: () => ipcRenderer.invoke('voices:state'),
    onState: (cb) => {
      const on = (_e: unknown, state: VoiceModelState) => cb(state)
      ipcRenderer.on('voices:state', on)
      return () => { ipcRenderer.removeListener('voices:state', on) }
    },
    retry: () => ipcRenderer.invoke('voices:retry'),
  },
  prompt: {
    state: () => ipcRenderer.invoke('prompt:state'),
    onState: cb => {
      const on = (_e: unknown, view: PromptView) => cb(view)
      ipcRenderer.on('prompt:state', on)
      return () => { ipcRenderer.removeListener('prompt:state', on) }
    },
    act: (a: PromptAction) => { void ipcRenderer.invoke('prompt:act', a) },
  },
  widget: {
    state: () => ipcRenderer.invoke('widget:state'),
    onState: (cb) => {
      const on = (_e: unknown, v: WidgetView | null) => cb(v)
      ipcRenderer.on('widget:state', on)
      return () => { ipcRenderer.removeListener('widget:state', on) }
    },
    onLevel: (cb) => onLevel('widget:level', cb),
    open: () => { ipcRenderer.send('widget:open') },
    stop: () => { ipcRenderer.send('widget:stop') },
    layout: () => ipcRenderer.invoke('widget:layout'),
    onLayout: (cb) => {
      const on = (_e: unknown, layout: WidgetLayout) => cb(layout)
      ipcRenderer.on('widget:layout', on)
      return () => { ipcRenderer.removeListener('widget:layout', on) }
    },
    onPointer: (cb) => {
      const on = (_e: unknown, point: { x: number; y: number }) => cb(point)
      ipcRenderer.on('widget:pointer', on)
      return () => { ipcRenderer.removeListener('widget:pointer', on) }
    },
    onReset: (cb) => {
      ipcRenderer.on('widget:reset', cb)
      return () => { ipcRenderer.removeListener('widget:reset', cb) }
    },
    surface: (rect) => { ipcRenderer.send('widget:surface', rect) },
    pressed: (value) => { ipcRenderer.send('widget:pressed', value) },
    drag: (dx, dy) => { ipcRenderer.send('widget:drag', dx, dy) },
    endDrag: () => { ipcRenderer.send('widget:drag-end') },
    size: (w, h) => { ipcRenderer.send('widget:size', w, h) },
  },
  meetings: {
    takeRecordingReminder: () => ipcRenderer.invoke('meetings:take-recording-reminder'),
    get: (id) => ipcRenderer.invoke('meetings:get', id),
    cards: (o) => ipcRenderer.invoke('meetings:cards', o),
    start: (eventId, folderId) => ipcRenderer.invoke('meetings:start', eventId, folderId),
    createFolderNote: folderId => ipcRenderer.invoke('meetings:folder-note', folderId),
    prepare: (eventId, day) => ipcRenderer.invoke('meetings:prepare', eventId, day),
    startPrepared: (id) => ipcRenderer.invoke('meetings:start-prepared', id),
    resume: (id) => ipcRenderer.invoke('meetings:resume', id),
    stop: (id) => { ipcRenderer.send('meetings:stop', id) },
    setMicMuted: (id, muted) => ipcRenderer.invoke('meetings:set-mic-muted', id, muted),
    setPaused: (id, paused) => ipcRenderer.invoke('meetings:set-paused', id, paused),
    retryStopSave: (id) => ipcRenderer.invoke('meetings:retry-stop-save', id),
    rename: (id, title) => ipcRenderer.invoke('meetings:rename', id, title),
    delete: (id) => ipcRenderer.invoke('meetings:delete', id),
    trash: (id) => ipcRenderer.invoke('meetings:trash', id),
    restore: (id) => ipcRenderer.invoke('meetings:restore', id),
    trashed: () => ipcRenderer.invoke('meetings:trashed'),
    emptyTrash: () => ipcRenderer.invoke('meetings:empty-trash'),
    renameAttendee: (id, index, name, expected, email) => ipcRenderer.invoke('meetings:rename-attendee', id, index, name, expected, email),
    changeAttendee: (id, action, person, index) => ipcRenderer.invoke('meetings:change-attendee', id, action, person, index),
    setAttendees: (id, people) => ipcRenderer.invoke('meetings:set-attendees', id, people),
    linkEvent: (id, eventId, day) => ipcRenderer.invoke('meetings:link-event', id, eventId, day),
    onChange: (cb) => {
      const on = () => cb()
      ipcRenderer.on('meetings:changed', on)
      return () => { ipcRenderer.removeListener('meetings:changed', on) }
    },
  },
  transcript: {
    draft:id=>ipcRenderer.invoke('transcript:draft',id),
    onDraft:cb=>{const listener=(_e:unknown,id:string)=>cb(id);ipcRenderer.on('transcript:draft',listener);return()=>ipcRenderer.removeListener('transcript:draft',listener)},
    onReplaced: cb => {const listener=(_e:unknown,id:string)=>cb(id);ipcRenderer.on('transcript:replaced',listener);return()=>ipcRenderer.removeListener('transcript:replaced',listener)},
    run: (id,again) => ipcRenderer.invoke('transcript:run',id,again),
    stop: id => ipcRenderer.invoke('transcript:stop',id),
    get: (id, o) => ipcRenderer.invoke('transcript:get', id, o),
    restore: (id, ids) => ipcRenderer.invoke('transcript:restore', id, ids),
    onSegment: (cb) => {
      const on = (_e: unknown, seg: Parameters<typeof cb>[0]) => cb(seg)
      ipcRenderer.on('transcript:segment', on)
      return () => { ipcRenderer.removeListener('transcript:segment', on) }
    },
    onSpeakers: (cb) => {
      const on = (_e: unknown, id: string) => cb(id)
      ipcRenderer.on('transcript:speakers', on)
      return () => { ipcRenderer.removeListener('transcript:speakers', on) }
    },
    onPartial: (cb) => {
      const on = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p)
      ipcRenderer.on('transcript:partial', on)
      ipcRenderer.send('transcript:subscribe')
      return () => { ipcRenderer.removeListener('transcript:partial', on) }
    },
  },
  notes: {
    get: (id) => ipcRenderer.invoke('notes:get', id),
    create: (o) => ipcRenderer.invoke('notes:create', o ?? {}),
    list: (o) => ipcRenderer.invoke('notes:list', o),
    setMine: (id, md, revision) => ipcRenderer.invoke('notes:set-mine', id, md, revision),
    setEnhanced: (id, md, revision) => ipcRenderer.invoke('notes:set-enhanced', id, md, revision),
    flushSync: (id, side, md, revision) => ipcRenderer.sendSync('notes:flush-sync', id, side, md, revision),
    settleTasks: (id) => ipcRenderer.send('notes:settle-tasks', id),
    onFlushRequest: (cb) => {
      const run = (_e: unknown, token: number | null) => {
        void cb(token !== null).then((saved) => { if (token !== null) ipcRenderer.send('notes:flushed', token, saved) }, () => { if (token !== null) ipcRenderer.send('notes:flushed', token, false) })
      }
      ipcRenderer.on('notes:flush-request', run)
      return () => { ipcRenderer.removeListener('notes:flush-request', run) }
    },
    keptEdits: (id) => { ipcRenderer.send('notes:kept-edits', id) },
    dismissPeopleChange: (id, membership) => ipcRenderer.invoke('notes:dismiss-people-change', id, membership),
    writeAgain: (id, note) => ipcRenderer.invoke('notes:write-again', id, note),
    stop: (id) => ipcRenderer.invoke('notes:stop', id),
    onChange: (cb) => {
      const on = (_e: unknown, v: NoteView) => cb(v)
      ipcRenderer.on('notes:changed', on)
      return () => { ipcRenderer.removeListener('notes:changed', on) }
    },
  },
  share: {
    appLink: (x, y) => ipcRenderer.invoke('share:app-link', x, y),
    copy: (id, what, side) => ipcRenderer.invoke('share:copy', id, what, side),
    save: (id, side) => ipcRenderer.invoke('share:save', id, side),
  },
  audioUpload,
  audio: {
    delete: (id) => ipcRenderer.invoke('audio:delete', id),
    onDeleted: (cb) => {
      const on = (_e: Electron.IpcRendererEvent, id: string) => cb(id)
      ipcRenderer.on('audio:deleted', on)
      return () => { ipcRenderer.removeListener('audio:deleted', on) }
    },
    tracks: (id) => ipcRenderer.invoke('audio:tracks', id),
    mics: () => ipcRenderer.invoke('audio:mics'),
    setMic: (id) => ipcRenderer.invoke('audio:set-mic', id),
    onMics: (fn) => {
      const on = (_e: unknown, v: { fellBack: boolean }) => fn(v)
      ipcRenderer.on('audio:mics-changed', on)
      return () => { ipcRenderer.removeListener('audio:mics-changed', on) }
    },
  },
  chat: {
    get: (id) => ipcRenderer.invoke('chat:get', id),
    ask: (id, q) => ipcRenderer.invoke('chat:ask', id, q),
    stop: (id) => { ipcRenderer.send('chat:stop', id) },
    clear: (id) => ipcRenderer.invoke('chat:clear', id),
    onChange: (cb) => {
      const on = (_e: unknown, v: ChatView) => cb(v)
      ipcRenderer.on('chat:changed', on)
      return () => { ipcRenderer.removeListener('chat:changed', on) }
    },
  },
  conversations: {
    waitsForMeeting: () => ipcRenderer.invoke('conversations:waits-for-meeting'),
    onRecordingWait: cb => {
      const on = (_e: unknown, waiting: boolean) => cb(waiting)
      ipcRenderer.on('conversations:recording-wait', on)
      return () => { ipcRenderer.removeListener('conversations:recording-wait', on) }
    },
    current: (chips, fresh) => ipcRenderer.invoke('conversations:current', chips, fresh),
    context: (id, chips) => ipcRenderer.invoke('conversations:context', id, chips),
    removeContext: (id, chip) => ipcRenderer.invoke('conversations:remove-context', id, chip),
    draft: (id, text) => ipcRenderer.invoke('conversations:draft', id, text),
    targets: (query) => ipcRenderer.invoke('conversations:targets', query),
    list: () => ipcRenderer.invoke('conversations:list'),
    get: (id) => ipcRenderer.invoke('conversations:get', id),
    ask: (id, q) => ipcRenderer.invoke('conversations:ask', id, q),
    regenerate: (id, turnId) => ipcRenderer.invoke('conversations:regenerate', id, turnId),
    stop: (id) => { ipcRenderer.send('conversations:stop', id) },
    warm: (id) => { ipcRenderer.send('conversations:warm', id) },
    rename: (id, title) => ipcRenderer.invoke('conversations:rename', id, title),
    delete: (id) => ipcRenderer.invoke('conversations:delete', id),
    onChange: (cb) => {
      const on = (_e: unknown, v: ConversationView) => cb(v)
      ipcRenderer.on('conversations:changed', on)
      return () => { ipcRenderer.removeListener('conversations:changed', on) }
    },
    onList: (cb) => {
      const on = (_e: unknown, l: ConversationSummary[]) => cb(l)
      ipcRenderer.on('conversations:list', on)
      return () => { ipcRenderer.removeListener('conversations:list', on) }
    },
  },
  calendar: {
    list: () => ipcRenderer.invoke('calendar:list'),
    setEnabled: (id, enabled) => ipcRenderer.invoke('calendar:set-enabled', id, enabled),
    setColor: (id, color) => ipcRenderer.invoke('calendar:set-color', id, color),
    setHideWithoutLink: (hide) => ipcRenderer.invoke('calendar:set-hide-without-link', hide),
    onChange: (cb) => { ipcRenderer.on('calendar:changed', cb); return () => { ipcRenderer.off('calendar:changed', cb) } },
    comingUp: () => ipcRenderer.invoke('calendar:coming-up'),
    connect: () => ipcRenderer.invoke('calendar:connect'),
    day: (at, purpose) => ipcRenderer.invoke('calendar:day', at, purpose),
    range: (from, to, fresh) => ipcRenderer.invoke('calendar:range', from, to, fresh === true),
    links: () => ipcRenderer.invoke('calendar:links'),
    addLink: (url) => ipcRenderer.invoke('calendar:add-link', url),
    removeLink: (id) => ipcRenderer.invoke('calendar:remove-link', id),
    updateEvent: (id, change) => ipcRenderer.invoke('calendar:update-event', id, change),
  },
  permissions: {
    status: () => ipcRenderer.invoke('permissions:status'),
    request: (k) => ipcRenderer.invoke('permissions:request', k),
    open: (k) => ipcRenderer.invoke('permissions:open', k),
    relaunch: () => ipcRenderer.invoke('permissions:relaunch'),
  },
  onboarding: {
    plan: () => ipcRenderer.invoke('onboarding:plan'),
    introSeen: () => ipcRenderer.invoke('onboarding:intro-seen'),
    shortcutsHint: () => ipcRenderer.invoke('onboarding:shortcuts-hint'),
    done: () => ipcRenderer.invoke('onboarding:done'),
    nudge: () => ipcRenderer.invoke('onboarding:nudge'),
    dismissNudge: () => ipcRenderer.invoke('onboarding:dismiss-nudge'),
    restoreNudge: () => ipcRenderer.invoke('onboarding:restore-nudge'),
  },
  dictation: {
    settings: () => ipcRenderer.invoke('dictation:settings'),
    pick: (start) => ipcRenderer.send('dictation:pick', start),
    fnSystemAction: () => ipcRenderer.invoke('dictation:fn-system-action'),
    onFnPicked: (cb) => { const f = (_e: unknown, valid: boolean) => cb(valid); ipcRenderer.on('dictation:fn-picked', f); return () => { ipcRenderer.off('dictation:fn-picked', f) } },
    set: (patch) => ipcRenderer.invoke('dictation:set', patch),
    history: () => ipcRenderer.invoke('dictation:history'),
    copy: (id) => ipcRenderer.invoke('dictation:copy', id),
    remove: (id) => ipcRenderer.invoke('dictation:remove', id),
    clear: () => ipcRenderer.invoke('dictation:clear'),
    allowPaste: () => ipcRenderer.invoke('dictation:allow-paste'),
    pasteExplanation: (show) => ipcRenderer.invoke('dictation:paste-explanation', show),
    onSettings: (fn) => { const f = () => fn(); ipcRenderer.on('dictation:settings-changed', f); return () => { ipcRenderer.off('dictation:settings-changed', f) } },
    audio: (samples, startedAt) => ipcRenderer.send('dictation:audio', samples, startedAt),
    micError: (blocked) => ipcRenderer.send('dictation:mic-error', blocked),
    size: (problem, w, h) => ipcRenderer.send('dictation:size', problem, w, h),
    onView: (fn) => { const f = (_e: unknown, v: DictationView) => fn(v); ipcRenderer.on('dictation:view', f); return () => { ipcRenderer.off('dictation:view', f) } },
    onLevel: (cb) => onLevel('dictation:level', cb),
    onListen: (fn) => { const on = () => fn(true), off = () => fn(false); ipcRenderer.on('dictation:listen', on); ipcRenderer.on('dictation:stop-listening', off); ipcRenderer.send('dictation:ready'); return () => { ipcRenderer.off('dictation:listen', on); ipcRenderer.off('dictation:stop-listening', off) } },
    onHistory: (fn) => { const f = () => fn(); ipcRenderer.on('dictation:history-changed', f); return () => { ipcRenderer.off('dictation:history-changed', f) } },
  },
  mcp: {
    status: () => ipcRenderer.invoke('mcp:status'),
    set: (on) => ipcRenderer.invoke('mcp:set', on),
    setChanges: (on) => ipcRenderer.invoke('mcp:set-changes', on),
    onClients: (fn) => { const f = (_e: unknown, c: string[]) => fn(c); ipcRenderer.on('mcp:clients', f); return () => { ipcRenderer.off('mcp:clients', f) } },
  },
  proposals: {
    list: () => ipcRenderer.invoke('proposals:list'),
    apply: (id) => ipcRenderer.invoke('proposals:apply', id),
    reject: (id) => ipcRenderer.invoke('proposals:reject', id),
    onChange: (fn) => { const f = (_e: unknown, l: ProposedChange[]) => fn(l); ipcRenderer.on('proposals:changed', f); return () => { ipcRenderer.off('proposals:changed', f) } },
    confirm: () => ipcRenderer.invoke('proposals:confirm'),
    setConfirm: (on) => ipcRenderer.invoke('proposals:set-confirm', on),
  },
  localApi: {
    status: () => ipcRenderer.invoke('local-api:status'),
    set: (on) => ipcRenderer.invoke('local-api:set', on),
    setWrites: (on) => ipcRenderer.invoke('local-api:set-writes', on),
    setPort: (port) => ipcRenderer.invoke('local-api:set-port', port),
    regenerateToken: () => ipcRenderer.invoke('local-api:regenerate-token'),
  },
  companion: {
    openNetworkSettings: () => ipcRenderer.invoke('companion:open-network-settings'),
    status: () => ipcRenderer.invoke('companion:status'),
    startPairing: () => ipcRenderer.invoke('companion:start-pairing'),
    cancelPairing: () => ipcRenderer.invoke('companion:cancel-pairing'),
    unpair: () => ipcRenderer.invoke('companion:unpair'),
    onStatus: (fn) => { const f = (_e: unknown, s: CompanionStatus) => fn(s); ipcRenderer.on('companion:status', f); return () => { ipcRenderer.off('companion:status', f) } },
  },
  updates: {
    status: () => ipcRenderer.invoke('updates:status'),
    set: (on) => ipcRenderer.invoke('updates:set', on),
    check: () => ipcRenderer.invoke('updates:check'),
    restart: () => ipcRenderer.invoke('updates:restart'),
    later: () => ipcRenderer.invoke('updates:later'),
    installDirect: () => ipcRenderer.invoke('updates:install-direct'),
    onStatus: (fn) => { const f = (_e: unknown, s: UpdateStatus) => fn(s); ipcRenderer.on('updates:status', f); return () => { ipcRenderer.off('updates:status', f) } },
  },
  autoExport: {
    get: () => ipcRenderer.invoke('auto-export:get'),
    set: (on) => ipcRenderer.invoke('auto-export:set', on),
    choose: () => ipcRenderer.invoke('auto-export:choose'),
    audio: (on) => ipcRenderer.invoke('auto-export:audio', on),
    open: () => ipcRenderer.invoke('auto-export:open'),
    earlier: (save) => ipcRenderer.invoke('auto-export:earlier', save),
    onState: (fn) => { const f = (_e: unknown, s: AutoExportState) => fn(s); ipcRenderer.on('auto-export:state', f); return () => { ipcRenderer.off('auto-export:state', f) } },
    onProgress: (fn) => { const f = (_e: unknown, p: { done: number; total: number }) => fn(p); ipcRenderer.on('auto-export:progress', f); return () => { ipcRenderer.off('auto-export:progress', f) } },
  },
  granola: {
    connect: importAfterSignIn => ipcRenderer.invoke('granola:connect', importAfterSignIn),
    disconnect: () => ipcRenderer.invoke('granola:disconnect'),
    importConnected: () => ipcRenderer.invoke('granola:import-connected'),
    cancelConnect: () => ipcRenderer.invoke('granola:cancel-connect'),
    cancel: () => ipcRenderer.invoke('granola:cancel'),
    offer: () => ipcRenderer.invoke('granola:offer'),
    dismiss: () => ipcRenderer.invoke('granola:dismiss'),
    status: () => ipcRenderer.invoke('granola:status'),
    list: key => ipcRenderer.invoke('granola:list', key),
    remove: () => ipcRenderer.invoke('granola:remove'),
    importApi: () => ipcRenderer.invoke('granola:api'),
    importCsv: text => ipcRenderer.invoke('granola:csv', text),
    onChange: cb => { ipcRenderer.on('granola:changed', cb); return () => { ipcRenderer.off('granola:changed', cb) } },
  },
  backup: {
    status: () => ipcRenderer.invoke('backup:status'),
    export: () => ipcRenderer.invoke('backup:export'),
    import: () => ipcRenderer.invoke('backup:import'),
    show: () => { ipcRenderer.send('backup:show') },
  },
  preCall: {
    state: () => ipcRenderer.invoke('pre-call:state'),
    cancel: id => ipcRenderer.invoke('pre-call:cancel', id),
    onChange: cb => {
      const on = (_e: unknown, state: PreCallState | null) => cb(state)
      ipcRenderer.on('pre-call:changed', on)
      return () => { ipcRenderer.removeListener('pre-call:changed', on) }
    },
  },
  settings: {
    setMeetingReminders: value => ipcRenderer.invoke('settings:meeting-reminders', value),
    get: () => ipcRenderer.invoke('settings:get'),
    setTheme: (v) => ipcRenderer.invoke('settings:theme', v),
    setShowInMenuBar: (on) => ipcRenderer.invoke('settings:menu-bar', on),
    setShowNextMeeting: (on) => ipcRenderer.invoke('settings:next-meeting', on),
    setWeatherCity: (city) => ipcRenderer.invoke('settings:weather-city', city),
    setRecordingIndicator: (value) => ipcRenderer.invoke('settings:recording-indicator', value),
    onNotchAvailable: (cb) => {
      const on = (_e: unknown, available: boolean) => cb(available)
      ipcRenderer.on('settings:notch-available', on)
      return () => { ipcRenderer.off('settings:notch-available', on) }
    },
    setAppVisibility: (choice) => ipcRenderer.invoke('settings:visibility', choice),
    setOpenAtLogin: (on) => ipcRenderer.invoke('settings:login', on),
    setName: (name) => ipcRenderer.invoke('settings:name', name),
    setDetectMeetingsAutomatically: on => ipcRenderer.invoke('settings:detect-meetings', on),
    setStopWhenCallEnds: (on) => ipcRenderer.invoke('settings:auto-stop', on),
    setIncludeRecordingCredit: (on) => ipcRenderer.invoke('settings:recording-credit', on),
    setCleanTranscript: (on) => ipcRenderer.invoke('settings:clean-transcript', on),
    setBeta: (key, on) => ipcRenderer.invoke('settings:beta', key, on),
    setLiveTranscript: on => ipcRenderer.invoke('settings:live-transcript', on),
    setTranscriptionTiming: value => ipcRenderer.invoke('settings:transcription-timing', value),
    setSummaryTiming: value => ipcRenderer.invoke('settings:summary-timing', value),
    setNotesProvider: provider => ipcRenderer.invoke('settings:notes-provider', provider),
    setAgentConfig: (provider, patch) => ipcRenderer.invoke('settings:agent-config', provider, patch),
    probeAgent: provider => ipcRenderer.invoke('settings:probe-agent', provider),
    setRecordingReminder: (on) => ipcRenderer.invoke('settings:recording-reminder', on),
    setAlwaysThere: (key, value) => ipcRenderer.invoke('settings:always-there', key, value),
    setKeepRecordings: (on) => ipcRenderer.invoke('settings:keep-recordings', on),
    setSidebarVisibility: (patch) => ipcRenderer.invoke('settings:sidebar-visibility', patch),
    setSidebarOrder: (order) => ipcRenderer.invoke('settings:sidebar-order', order),
    onSidebarOrder: (cb) => { const f = (_e: unknown, order: SidebarNavId[]) => cb(order); ipcRenderer.on('settings:sidebar-order-changed', f); return () => { ipcRenderer.off('settings:sidebar-order-changed', f) } },
    setJargon: (terms) => ipcRenderer.invoke('settings:jargon', terms),
    onJargon: (cb) => { const f = (_e: unknown, terms: string[]) => cb(terms); ipcRenderer.on('settings:jargon-changed', f); return () => { ipcRenderer.off('settings:jargon-changed', f) } },
    setLanguage: (id) => ipcRenderer.invoke('settings:language', id),
    setSummaryLanguage: (id) => ipcRenderer.invoke('settings:summary-language', id),
    onLanguage: (cb) => { const f = (_e: unknown, locale: string) => cb(locale); ipcRenderer.on('settings:language', f); return () => { ipcRenderer.off('settings:language', f) } },
    setSpoken: (v) => ipcRenderer.invoke('settings:spoken', v),
  },
  search: {
    query: (q, folder, people) => ipcRenderer.invoke('search:query', q, folder, people),
    page: request => ipcRenderer.invoke('search:page', request),
    people: () => ipcRenderer.invoke('search:people'),
    peopleWithCounts: () => ipcRenderer.invoke('search:people-with-counts'),
    companies: () => ipcRenderer.invoke('search:companies'),
  },
  folders: {
    suggestion: (id) => ipcRenderer.invoke('folders:suggestion', id),
    dismissSuggestion: (id) => ipcRenderer.invoke('folders:dismiss-suggestion', id),
    list: () => ipcRenderer.invoke('folders:list'),
    reorder: (ids) => ipcRenderer.invoke('folders:reorder', ids),
    of: (meetingId) => ipcRenderer.invoke('folders:of', meetingId),
    create: (name, appearance) => ipcRenderer.invoke('folders:create', name, appearance),
    appearance: (id, appearance) => ipcRenderer.invoke('folders:appearance', id, appearance),
    rename: (id, name) => ipcRenderer.invoke('folders:rename', id, name),
    delete: (id) => ipcRenderer.invoke('folders:delete', id),
    meetingChoices: id => ipcRenderer.invoke('folders:meeting-choices', id),
    addMany: (id, ids) => ipcRenderer.invoke('folders:add-many', id, ids),
    add: (id, meetingId) => ipcRenderer.invoke('folders:add', id, meetingId),
    remove: (id, meetingId) => ipcRenderer.invoke('folders:remove', id, meetingId),
    getWorkspace: (id) => ipcRenderer.invoke('folders:get-workspace', id),
    setWorkspace: (id, config) => ipcRenderer.invoke('folders:set-workspace', id, config),
    onChange: (cb) => {
      const on = () => cb()
      ipcRenderer.on('folders:changed', on)
      return () => { ipcRenderer.removeListener('folders:changed', on) }
    },
  },
  sidebar: {
    setOpen: (open) => { ipcRenderer.send('sidebar:state', open) },
    onToggle: (cb) => {
      const on = () => cb()
      ipcRenderer.on('sidebar:toggle', on)
      return () => { ipcRenderer.removeListener('sidebar:toggle', on) }
    },
  },
  panel: {
    now: () => ipcRenderer.invoke('panel:now'),
    onNowChanged: (cb) => { const fn = () => cb(); ipcRenderer.on('panel:now-changed', fn); return () => { ipcRenderer.off('panel:now-changed', fn) } },
    quickTask: (text) => ipcRenderer.invoke('panel:quick-task', text),
    toggleTask: (taskId, done) => ipcRenderer.invoke('panel:toggle-task', taskId, done),
    onToggleHere: (cb) => {
      const fn = (_e: unknown, request: number, task: { id: string; meetingId: string | null; anchor?: string }, done: boolean) =>
        void Promise.resolve(cb(task, done)).then(() => ipcRenderer.send('panel:toggled-here', request), () => {})
      ipcRenderer.on('panel:toggle-here', fn); return () => { ipcRenderer.off('panel:toggle-here', fn) }
    },
    onEditHere: (cb) => {
      const fn = (_e: unknown, request: number, meetingId: string, edit: NoteEdit, by: number) =>
        void cb(meetingId, edit, by).catch(() => 'busy' as const).then((r) => ipcRenderer.send('note:edited-here', request, r))
      ipcRenderer.on('note:edit-here', fn); return () => { ipcRenderer.off('note:edit-here', fn) }
    },
    onClosed: (cb) => { const fn = () => cb(); ipcRenderer.on('panel:closed', fn); return () => { ipcRenderer.off('panel:closed', fn) } },
    openInMain: (route) => ipcRenderer.invoke('panel:open-in-main', route),
    close: () => { ipcRenderer.send('panel:close') },
    takeTab: () => ipcRenderer.invoke('panel:take-tab'),
    onOpened: (cb) => { const fn = () => cb(); ipcRenderer.on('panel:opened', fn); return () => { ipcRenderer.off('panel:opened', fn) } },
    onTab: (cb) => { const fn = (_e: unknown, tab: string) => cb(tab); ipcRenderer.on('panel:tab', fn); return () => { ipcRenderer.off('panel:tab', fn) } },
  },
  win: {
    isFullScreen: () => ipcRenderer.invoke('win:is-full-screen'),
    onFullScreenChange: (cb) => { const fn = (_e: unknown, full: boolean) => cb(full); ipcRenderer.on('win:full-screen', fn); return () => { ipcRenderer.off('win:full-screen', fn) } },
  },
  nav: {
    takeAsk: () => ipcRenderer.invoke('nav:take-ask'),
    onAsk: (cb) => { const fn = () => cb(); ipcRenderer.on('nav:ask', fn); return () => { ipcRenderer.off('nav:ask', fn) } },
    go: (r) => { ipcRenderer.send('nav:go', r) },
    current: () => ipcRenderer.invoke('nav:current'),
    onGo: (cb) => {
      const on = (_e: unknown, r: string, resumeRequested?: boolean) => cb(r, resumeRequested)
      ipcRenderer.on('nav:go', on)
      return () => { ipcRenderer.removeListener('nav:go', on) }
    },
  },
  templates: {
    list: () => ipcRenderer.invoke('templates:list'),
    frameworks: () => ipcRenderer.invoke('templates:frameworks'),
    save: (template) => ipcRenderer.invoke('templates:save', template),
    delete: (id) => ipcRenderer.invoke('templates:delete', id),
    forMeeting: (meetingId) => ipcRenderer.invoke('templates:for-meeting', meetingId),
    setForMeeting: (meetingId, templateId) => ipcRenderer.invoke('templates:set-for-meeting', meetingId, templateId),
    getDefault: () => ipcRenderer.invoke('templates:get-default'),
    setDefault: (templateId) => ipcRenderer.invoke('templates:set-default', templateId),
  },
  ideation: {
    startIdeation: (framework) => ipcRenderer.invoke('ideation:start', framework),
    setNoteKind: (meetingId, kind, framework) => ipcRenderer.invoke('ideation:set-note-kind', meetingId, kind, framework),
    generateIdeationSummary: (meetingId, framework) => ipcRenderer.invoke('ideation:generate-summary', meetingId, framework),
  },
  days: {
    note: (dayKey, create) => ipcRenderer.invoke('days:note', dayKey, create),
  },
  links: {
    backlinks: (kind, id) => ipcRenderer.invoke('links:backlinks', kind, id),
    search: (q) => ipcRenderer.invoke('links:search', q),
  },
  reminders: {
    status: () => ipcRenderer.invoke('reminders:status'),
    lists: () => ipcRenderer.invoke('reminders:lists'),
    configure: (o) => ipcRenderer.invoke('reminders:configure', o),
    syncNow: () => ipcRenderer.invoke('reminders:sync-now'),
    onChange: (cb) => { const h = (_e: unknown, s: RemindersStatus) => cb(s); ipcRenderer.on('reminders:changed', h); return () => { ipcRenderer.off('reminders:changed', h) } },
  },
  contacts: {
    status: () => ipcRenderer.invoke('contacts:status'),
    syncMacContacts: () => ipcRenderer.invoke('contacts:sync-mac'),
    configureCrm: (provider, token) => ipcRenderer.invoke('contacts:configure-crm', provider, token),
    syncCrm: () => ipcRenderer.invoke('contacts:sync-crm'),
    disconnectCrm: () => ipcRenderer.invoke('contacts:disconnect-crm'),
    pushMeetingToCrm: (meetingId) => ipcRenderer.invoke('contacts:push-meeting', meetingId),
    onChange: (cb) => { const h = (_e: unknown, s: ContactsStatus) => cb(s); ipcRenderer.on('contacts:changed', h); return () => { ipcRenderer.off('contacts:changed', h) } },
  },
  people: {
    list: () => ipcRenderer.invoke('people:list'),
    get: (email) => ipcRenderer.invoke('people:get', email),
    update: (email, patch) => ipcRenderer.invoke('people:update', email, patch),
  },
  tasks: {
    list: (filter) => ipcRenderer.invoke('tasks:list', filter),
    timeline: (limit) => ipcRenderer.invoke('tasks:timeline', limit),
    toggle: (taskId, done, written) => ipcRenderer.invoke('tasks:toggle', taskId, done, written),
    update: (taskId, patch) => ipcRenderer.invoke('tasks:update', taskId, patch),
    moveToDay: (taskIds, dayKey) => ipcRenderer.invoke('tasks:move-to-day', taskIds, dayKey),
    moveToToday: (taskIds) => ipcRenderer.invoke('tasks:move-to-today', taskIds),
    create: (input) => ipcRenderer.invoke('tasks:create', input),
    delete: (taskId) => ipcRenderer.invoke('tasks:delete', taskId),
    createReminder: (taskId) => ipcRenderer.invoke('tasks:create-reminder', taskId),
    draftEmail: (taskId) => ipcRenderer.invoke('tasks:draft-email', taskId),
    sendToAgent: (taskId) => ipcRenderer.invoke('tasks:send-to-agent', taskId),
    todayBrief: (dateIso) => ipcRenderer.invoke('tasks:today-brief', dateIso),
    views: () => ipcRenderer.invoke('views:list'),
    saveView: (view) => ipcRenderer.invoke('views:save', view),
    deleteView: (id) => ipcRenderer.invoke('views:delete', id),
    onChange: (cb) => {
      const on = () => cb()
      ipcRenderer.on('tasks:changed', on)
      return () => { ipcRenderer.removeListener('tasks:changed', on) }
    },
    trashed: () => ipcRenderer.invoke('tasks:trashed'),
    restore: (taskId) => ipcRenderer.invoke('tasks:restore', taskId),
    erase: (taskIds) => ipcRenderer.invoke('tasks:erase', taskIds),
    exportCsv: () => ipcRenderer.invoke('tasks:export-csv'),
    setEstimate: (taskId, minutes) => ipcRenderer.invoke('tasks:set-estimate', taskId, minutes),
    schedule: (taskId, block) => ipcRenderer.invoke('tasks:schedule', taskId, block),
    unschedule: (taskId, o) => ipcRenderer.invoke('tasks:unschedule', taskId, o),
    setSubtasks: (taskId, subtasks) => ipcRenderer.invoke('tasks:set-subtasks', taskId, subtasks),
    toggleSubtask: (taskId, subtaskId, done) => ipcRenderer.invoke('tasks:toggle-subtask', taskId, subtaskId, done),
    setUrgency: (taskId, urgency, reason) => ipcRenderer.invoke('tasks:set-urgency', taskId, urgency, reason),
  },
  time: {
    active: () => ipcRenderer.invoke('time:active'),
    start: (o) => ipcRenderer.invoke('time:start', o),
    stop: (entryId, o) => ipcRenderer.invoke('time:stop', entryId, o),
    list: (filter) => ipcRenderer.invoke('time:list', filter),
    summary: (range) => ipcRenderer.invoke('time:summary', range),
    delete: (entryId) => ipcRenderer.invoke('time:delete', entryId),
    exportCsv: (range) => ipcRenderer.invoke('time:export-csv', range),
    onChange: (cb) => { const on = () => cb(); ipcRenderer.on('time:changed', on); return () => { ipcRenderer.removeListener('time:changed', on) } },
  },
  weather: {
    current: () => ipcRenderer.invoke('weather:current'),
  },
  googleCalendar: {
    status: () => ipcRenderer.invoke('google-calendar:status'),
    configure: (o) => ipcRenderer.invoke('google-calendar:configure', o),
    connect: (o) => ipcRenderer.invoke('google-calendar:connect', o),
    disconnect: () => ipcRenderer.invoke('google-calendar:disconnect'),
    syncNow: () => ipcRenderer.invoke('google-calendar:sync-now'),
    onChange: (cb) => { const h = (_e: unknown, s: GoogleCalendarStatus) => cb(s); ipcRenderer.on('google-calendar:changed', h); return () => { ipcRenderer.off('google-calendar:changed', h) } },
  },
  team: {
    status: () => ipcRenderer.invoke('team:status'),
    probeServer: (url) => ipcRenderer.invoke('team:probe-server', url),
    connectPkce: (o) => ipcRenderer.invoke('team:connect-pkce', o),
    connectWithToken: (o) => ipcRenderer.invoke('team:connect-token', o),
    disconnect: () => ipcRenderer.invoke('team:disconnect'),
    selectOrg: (orgId) => ipcRenderer.invoke('team:select-org', orgId),
    createOrg: (o) => ipcRenderer.invoke('team:create-org', o),
    syncNow: () => ipcRenderer.invoke('team:sync-now'),
    listFolders: () => ipcRenderer.invoke('team:list-folders'),
    setFolderSharing: (folderId, o) => ipcRenderer.invoke('team:set-folder-sharing', folderId, o),
    listFolderMembers: (folderId) => ipcRenderer.invoke('team:list-folder-members', folderId),
    addFolderMember: (folderId, email, role) => ipcRenderer.invoke('team:add-folder-member', folderId, email, role),
    updateFolderMemberRole: (folderId, userId, role) => ipcRenderer.invoke('team:update-folder-member-role', folderId, userId, role),
    removeFolderMember: (folderId, userId) => ipcRenderer.invoke('team:remove-folder-member', folderId, userId),
    setMeetingVisibility: (meetingId, visibility) => ipcRenderer.invoke('team:set-meeting-visibility', meetingId, visibility),
    activeLeases: () => ipcRenderer.invoke('team:active-leases'),
    acquireLease: (key) => ipcRenderer.invoke('team:acquire-lease', key),
    releaseLease: (key) => ipcRenderer.invoke('team:release-lease', key),
    decideTaskAssignment: (taskId, decision) => ipcRenderer.invoke('team:decide-task-assignment', taskId, decision),
    listTokens: () => ipcRenderer.invoke('team:list-tokens'),
    createToken: (o) => ipcRenderer.invoke('team:create-token', o),
    revokeToken: (tokenId) => ipcRenderer.invoke('team:revoke-token', tokenId),
    uploadMeetingAudio: (meetingId) => ipcRenderer.invoke('team:upload-meeting-audio', meetingId),
    onChange: (cb) => { const h = (_e: unknown, e: TeamEvent) => cb(e); ipcRenderer.on('team:changed', h); return () => { ipcRenderer.off('team:changed', h) } },
    onLeaseChange: (cb) => { const h = (_e: unknown, l: TeamLease[]) => cb(l); ipcRenderer.on('team:lease-changed', h); return () => { ipcRenderer.off('team:lease-changed', h) } },
  },
  liveChat: {
    state: () => ipcRenderer.invoke('liveChat:state'),
    onChange: (cb) => { const h = (_e: unknown, s: LiveChatState) => cb(s); ipcRenderer.on('liveChat:changed', h); return () => { ipcRenderer.off('liveChat:changed', h) } },
    onOpen: (cb) => { const h = () => cb(); ipcRenderer.on('liveChat:open', h); return () => { ipcRenderer.off('liveChat:open', h) } },
    setEnabled: (on) => ipcRenderer.invoke('liveChat:set-enabled', on),
    join: (o) => ipcRenderer.invoke('liveChat:join', o),
    leave: () => ipcRenderer.invoke('liveChat:leave'),
    dismissClosed: () => ipcRenderer.invoke('liveChat:dismiss-closed'),
    teamMembers: () => ipcRenderer.invoke('liveChat:team-members'),
    invite: (ids) => ipcRenderer.invoke('liveChat:invite', ids),
    showCode: () => ipcRenderer.invoke('liveChat:show-code'),
    removeParticipant: (id) => ipcRenderer.invoke('liveChat:remove-participant', id),
    rename: (title) => ipcRenderer.invoke('liveChat:rename', title),
    acceptTakeover: () => ipcRenderer.invoke('liveChat:accept-takeover'),
    declineTakeover: () => ipcRenderer.invoke('liveChat:decline-takeover'),
    requestHost: () => ipcRenderer.invoke('liveChat:request-host'),
    transferHost: (id) => ipcRenderer.invoke('liveChat:transfer-host', id),
    dismissHostRequest: () => ipcRenderer.invoke('liveChat:dismiss-host-request'),
    send: (o) => ipcRenderer.invoke('liveChat:send', o),
    retry: (id) => ipcRenderer.invoke('liveChat:retry', id),
    discard: (id) => ipcRenderer.invoke('liveChat:discard', id),
    deleteMessage: (id) => ipcRenderer.invoke('liveChat:delete-message', id),
    loadOlder: () => ipcRenderer.invoke('liveChat:load-older'),
    react: (id, emoji) => ipcRenderer.invoke('liveChat:react', id, emoji),
    pickFiles: () => ipcRenderer.invoke('liveChat:pick-files'),
    addFile: (o) => ipcRenderer.invoke('liveChat:add-file', o),
    dropFile: (token) => ipcRenderer.invoke('liveChat:drop-file', token),
    image: (id) => ipcRenderer.invoke('liveChat:image', id),
    saveFile: (id) => ipcRenderer.invoke('liveChat:save-file', id),
    pin: (id, on) => ipcRenderer.invoke('liveChat:pin', id, on),
    addNote: (o) => ipcRenderer.invoke('liveChat:add-note', o),
    addTask: (o) => ipcRenderer.invoke('liveChat:add-task', o),
    setTaskDone: (id, done) => ipcRenderer.invoke('liveChat:set-task-done', id, done),
    updateSaved: (id, o) => ipcRenderer.invoke('liveChat:update-saved', id, o),
    removeSaved: (id) => ipcRenderer.invoke('liveChat:remove-saved', id),
    savedFor: (meetingId) => ipcRenderer.invoke('liveChat:saved-for', meetingId),
    savedMeetings: () => ipcRenderer.invoke('liveChat:saved-meetings'),
    setSidebarOpen: (open, byPerson) => ipcRenderer.invoke('liveChat:set-sidebar-open', open, byPerson),
    setSavedOpen: (open) => ipcRenderer.invoke('liveChat:set-saved-open', open),
    detach: () => ipcRenderer.invoke('liveChat:detach'),
    attach: () => ipcRenderer.invoke('liveChat:attach'),
  },
  favorites: {
    list: () => ipcRenderer.invoke('favorites:list'),
    set: (kind, id, on) => ipcRenderer.invoke('favorites:set', kind, id, on),
    onChange: (cb) => {
      const on = () => cb()
      ipcRenderer.on('favorites:changed', on)
      return () => { ipcRenderer.removeListener('favorites:changed', on) }
    },
  },
  analytics: { get: (weeks) => ipcRenderer.invoke('analytics:get', weeks) },
  markdownImport: {
    pick: () => ipcRenderer.invoke('import:markdown-pick'),
    run: (ids) => ipcRenderer.invoke('import:markdown', ids),
  },
  attachments: {
    list: (meetingId) => ipcRenderer.invoke('attachments:list', meetingId),
    addFile: (meetingId) => ipcRenderer.invoke('attachments:add-file', meetingId),
    addText: (meetingId, name, text) => ipcRenderer.invoke('attachments:add-text', meetingId, name, text),
    remove: (attachmentId) => ipcRenderer.invoke('attachments:remove', attachmentId),
  },
  webhooks: {
    get: () => ipcRenderer.invoke('webhooks:get'),
    set: (config) => ipcRenderer.invoke('webhooks:set', config),
    test: () => ipcRenderer.invoke('webhooks:test'),
  },
  otter: {
    status: () => ipcRenderer.invoke('otter:status'),
    openDraft: (draft) => ipcRenderer.invoke('otter:open-draft', draft),
  },
}
contextBridge.exposeInMainWorld('yogurt', api)
