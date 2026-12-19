import { ReadError } from './components/InlineError'
import { LoadingContent } from './components/LoadingContent'
import { MeetingListLoading } from './screens/Home'
import { StartRecording } from './components/StartRecording'
import { useCallback, useEffect, useRef, useState } from 'react'
import { rememberScrollPositions } from './useScrollMemory'
import { Onboarding } from './screens/Onboarding'
import { Note } from './screens/Note'
import { Home } from './screens/Home'
import { Settings } from './screens/Settings'
import { SettingsSidebar } from './components/SettingsSidebar'
import { Shortcuts } from './components/Shortcuts'
import { Search } from './components/Search'
import { MeetingSearch } from './screens/MeetingSearch'
import { RAIL_MIN_WIDTH, Workspace } from './components/Workspace'
import { PeekContext, TranscriptJump } from './peek'
import { People, Person } from './screens/People'
import { personOfRoute, routeOf, type PeekTarget } from '../../shared/links'
import { shortcutOf } from './keys'
import { SidebarPages, sidebarRoutes, useSidebarPages } from './components/SidebarChoices'
import { useCalendarPages } from './calendarData'
import { showShortcutsHint } from './shortcutsHint'
import { TrashToast, toasts } from './components/TrashToast'
import { ChatPage } from './screens/ChatPage'
import { BootScreen, MacLaunch } from './components/BootScreen'
import { bootHoldMs } from '../../shared/onboarding'
import { Folder } from './screens/Folder'
import { Today } from './screens/Today'
import { Tasks } from './screens/Tasks'
import { Upcoming } from './screens/Upcoming'
import { Calendar } from './screens/Calendar'
import { Notes } from './screens/Notes'
import { Favorites } from './screens/Favorites'
import { SettingsOverlay } from './components/SettingsOverlay'
import { AskRecordingWait, watchRecordingWait } from './askAvailability'
import { useFolderRead } from './folders'
import { useSearchRecents } from './useSearchRecents'
import { canonicalRoute, isSettingsRoute } from '../../shared/routes'
import { t } from '../../shared/i18n'
import type { LibrarySource, MeetingSearch as SearchRequest, MeetingView, OnboardingPlan, SetupState } from '../../shared/types'

/** pages whose new item (⌘N) is a task */
const TASK_PAGES = ['/today', '/timeline', '/upcoming', '/calendar', '/people']

function watchFullScreen() {
  const win = window.yogurt?.win
  const root = document.documentElement
  let native = false
  let pending = true
  const sync = () => {
    if (native || document.fullscreenElement) root.dataset.fullscreen = 'true'
    else delete root.dataset.fullscreen
  }
  const unsubscribe = win?.onFullScreenChange?.(full => {
    pending = false
    native = full
    sync()
  })
  document.addEventListener('fullscreenchange', sync)
  sync()
  void win?.isFullScreen?.().then(full => {
    if (pending && full) { native = true; sync() }
  }, () => {})
  return () => {
    pending = false
    unsubscribe?.()
    document.removeEventListener('fullscreenchange', sync)
    delete root.dataset.fullscreen
  }
}

export function App() {
  const [setupFailed, setSetupFailed] = useState(false)
  const [setupAttempt, setSetupAttempt] = useState(0)
  const [recordingWait, setRecordingWait] = useState<boolean>()
  useEffect(() => watchRecordingWait(window.yogurt.conversations, setRecordingWait), [])
  const [setup, setSetup] = useState<SetupState>()
  // where the app was told to go, e.g. /note/<id>
  const [route, setRouteNow] = useState('')
  const settings = isSettingsRoute(route)
  const settingsFocus = route.startsWith('/settings/') ? route.slice('/settings/'.length) : undefined
  const [agendaJump, setAgendaJump] = useState<{ at: number }>()
  const [resumeRequested, setResumeRequested] = useState(false)
  const [meeting, setMeeting] = useState<Pick<MeetingView, 'id' | 'title'>>()
  /** Back and forward keep the same note routes; a new destination starts a new branch. */
  const history = useRef<string[]>([])
  const future = useRef<string[]>([])
  const echoes = useRef<string[]>([])
  const routeRef = useRef('')
  const setRoute = (to: string, agendaDate?: number) => {
    const r = canonicalRoute(to)
    // A fresh request lets the same date reset a day changed with the arrows.
    setAgendaJump(agendaDate === undefined ? undefined : { at: agendaDate })
    setResumeRequested(false)
    rememberScrollPositions()
    // A visit to Settings occupies one history entry, including its sections and deep links.
    if (r !== routeRef.current && !(isSettingsRoute(r) && isSettingsRoute(routeRef.current))) {
      history.current = [...history.current, routeRef.current].slice(-50)
      future.current = []
    }
    routeRef.current = r
    setRouteNow(r)
  }
  const rememberRoute = (r: string) => { echoes.current.push(r); window.yogurt.nav.go(r) }
  const go = (r: string, agendaDate?: number) => { setRoute(r, agendaDate); rememberRoute(canonicalRoute(r)) }
  const back = () => {
    const prev = history.current.pop() ?? (isSettingsRoute(routeRef.current) ? '' : undefined)
    if (prev === undefined) return
    setAgendaJump(undefined)
    setResumeRequested(false)
    rememberScrollPositions()
    future.current.push(routeRef.current)
    routeRef.current = prev; setRouteNow(prev); rememberRoute(prev)
  }
  const forward = () => {
    const next = future.current.pop()
    if (next === undefined) return
    setAgendaJump(undefined)
    setResumeRequested(false)
    rememberScrollPositions()
    history.current.push(routeRef.current)
    routeRef.current = next; setRouteNow(next); rememberRoute(next)
  }
  useEffect(() => {
    // a go-to that arrives while the first ask is on its way wins over the older answer
    let told = false
    const off = window.yogurt.nav.onGo((r, resume) => {
      told = true
      // Main echoes our moves for persistence; delayed echoes must not create new history entries.
      if (echoes.current[0] === r) { echoes.current.shift(); return }
      setRoute(r)
      setResumeRequested(!!resume)
    })
    void window.yogurt.nav.current().then((r) => { if (!told) { routeRef.current = canonicalRoute(r); setRouteNow(routeRef.current) } })
    return off
  }, [])
  useEffect(() => {
    let active = true
    const stop = window.yogurt.setup.onState(s => { setSetupFailed(false); setSetup(s) })
    void window.yogurt.setup.state().then(s => { if (active) { setSetupFailed(false); setSetup(cur => cur ?? s) } }, () => { if (active) setSetupFailed(true) })
    return () => { active = false; stop() }
  }, [setupAttempt])

  // first run: the intro and the questions still to ask; nothing on later launches
  const [plan, setPlan] = useState<OnboardingPlan>()
  useEffect(() => { void window.yogurt.onboarding.plan().then(setPlan, () => setPlan({ intro: false, steps: [] })) }, [])
  const firstRunDone = !!plan && !plan.intro && !plan.granola && plan.steps.length === 0
  const ready = setup?.phase === 'ready' && firstRunDone
  // the launch screen: up while Yogurt starts, and once it has shown, long enough to be seen
  // a later launch also waits for the models on disk to be checked
  const booted = !!setup && !!plan && !(setup.phase === 'checking' && firstRunDone)
  const [holding, setHolding] = useState(true)
  useEffect(() => {
    if (!booted) return
    const ms = bootHoldMs(performance.now())
    if (!ms) { setHolding(false); return }
    const timer = setTimeout(() => setHolding(false), ms)
    return () => clearTimeout(timer)
  }, [booted])
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.innerWidth < 900)
  const [sidebarMotion, setSidebarMotion] = useState(false)
  const toggleSidebar = (animate = false) => {
    if (isSettingsRoute(routeRef.current)) return
    setSidebarMotion(animate); setSidebarCollapsed(value => !value)
  }
  useEffect(() => {
    // Close it only when the window narrows past 900px, so later resizes keep a sidebar the person opened.
    let wide = window.innerWidth >= 900
    const resize = () => {
      setSidebarMotion(false)
      if (wide && window.innerWidth < 900 && !isSettingsRoute(routeRef.current)) setSidebarCollapsed(true)
      wide = window.innerWidth >= 900
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => { window.yogurt.sidebar.setOpen(ready && !holding && !settings ? !sidebarCollapsed : null) }, [ready, holding, settings, sidebarCollapsed])
  useEffect(() => {
    if (!ready || holding) return
    return window.yogurt.sidebar.onToggle(() => {
      if (!document.querySelector('dialog:modal, [aria-modal="true"]')) toggleSidebar()
    })
  }, [ready, holding])
  const [shortcuts, setShortcuts] = useState(false)
  const openShortcuts = () => { setSearching(undefined); setShortcuts(true) }
  const [meetingSearch, setMeetingSearch] = useState<SearchRequest>({ text: '' })
  const searchScroll = useRef(0)
  // task: ⌃⌘T, ⌘N on a task page: what is typed becomes a task, with its date, time, priority and person read from it
  const [searching, setSearching] = useState<{ from: string; task?: true }>()
  const searchOrigin = useRef('')
  const openSearch = () => setSearching({ from: routeRef.current })
  const newTask = () => setSearching({ from: routeRef.current, task: true })
  const newNote = async () => {
    try { const id = await window.yogurt.notes.create(); setSearching(undefined); go(`/note/${id}`) }
    catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
  }
  const calendarPages = useRef(false)
  calendarPages.current = useCalendarPages()
  const pages = useSidebarPages(calendarPages.current)
  const sidebarPages = useRef(pages)
  sidebarPages.current = pages
  const dismissDialogs = useCallback(() => { setSearching(undefined); setShortcuts(false) }, [])
  const [indexSettings, setIndexSettings] = useState(false)
  const [settingsRevision, setSettingsRevision] = useState(0)
  const { folders, failed: foldersFailed, retry: retryFolders } = useFolderRead()
  const [suggestedFolders, setSuggestedFolders] = useState<Record<string, string>>({})
  const dismissFolderSuggestion = (id: string) => setSuggestedFolders((current) => {
    const next = { ...current }; delete next[id]; return next
  })
  // ⌘K from any screen, also while typing in a note; by the key's place, so it works with any keyboard layout
  useEffect(() => {
    if (!ready || holding) return
    // Let fields and dialogs consume Escape before handling it as Settings Back.
    const escapeSettings = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat || !isSettingsRoute(routeRef.current)) return
      // Native select popups can pass Escape through without marking it handled: the first Escape only lets go of the select, the next one closes Settings.
      const focused = document.activeElement as HTMLElement | null
      if (focused?.tagName === 'SELECT') { focused.blur?.(); return }
      if (document.querySelector('dialog[open], [aria-modal="true"]:not(.settings-sheet), [role="menu"], [role="dialog"]:not(dialog, .settings-sheet)')) return
      e.preventDefault()
      back()
    }
    const onKey = (e: KeyboardEvent) => {
      // every shortcut is in shared/shortcuts.ts; held keys must match exactly, so ⌥⌘1 (a block in a note) is never ⌘1
      const shortcut = shortcutOf(e)
      if (e.isComposing || !shortcut || document.querySelector('dialog:modal, .app-modal[aria-modal="true"]')) return
      const id = shortcut.id
      const handle = (run: () => void) => { e.preventDefault(); e.stopPropagation(); if (!e.repeat) run() }
      // a Mac's ⌃⌘ is Ctrl+Shift on Windows and Linux
      if (id === 'agenda' || id === 'sidebar' || id === 'new-task' || id === 'record') {
        if (document.querySelector('[aria-modal="true"]')) return
        if (id === 'agenda' && calendarPages.current) handle(() => { setSearching(undefined); go('/upcoming') })
        else if (id === 'sidebar') handle(() => toggleSidebar())
        else if (id === 'new-task') handle(() => newTask())
        else if (id === 'record') handle(() => {
          // the same message the Start button gives when it can't start
          const failed = () => toasts.add({ id: 'start-recording-message', data: { testId: 'start-recording-message' }, title: t("Yogurt couldn't start the notes. Try again in a moment.") })
          void window.yogurt.meetings.start(null).then((r) => { if ('error' in r) failed() }, failed)
        })
        return
      }
      if (id === 'search') return handle(() => setSearching((s) => s ? undefined : { from: routeRef.current }))
      // in a note's editor ⌘/ is More blocks (Editor.tsx)
      if (id === 'shortcuts') { if (!document.activeElement?.closest('[data-blocks]')) handle(openShortcuts); return }
      if (shortcut.route !== undefined && !document.querySelector('[aria-modal="true"]:not([data-testid="search"], .settings-sheet)')) {
        const position = /^⌘([1-9])$/.exec(shortcut.keys)
        const page = position && sidebarPages.current[Number(position[1]) - 1]
        if (position && !page) return
        const destination = page ? sidebarRoutes[page] : shortcut.route
        // ⌘, over the open sheet leaves it as it is, as its item in the corner menu does
        handle(() => { if (!(id === 'settings' && isSettingsRoute(routeRef.current))) { setSearching(undefined); go(destination) } })
        return
      }
      if (document.querySelector('[aria-modal="true"]:not(.settings-sheet)')) return
      if (id === 'new-item' || id === 'new-note') {
        if (isSettingsRoute(routeRef.current)) return
        // ⌘N: what the page makes (a folder's note, a task on the task pages), else a note
        const button = id === 'new-item' && document.getElementById('folder-new-note')
        if (button) handle(() => button.click())
        else if (id === 'new-item' && TASK_PAGES.includes(routeRef.current)) handle(newTask)
        else handle(() => void newNote())
        return
      }
      if (id === 'back') { e.preventDefault(); back() }
      if (id === 'forward') { e.preventDefault(); forward() }
    }
    // a mouse's side buttons (a Logitech's back and forward) are buttons 3 and 4, and do what ⌘[ and ⌘] do
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      if (document.querySelector('dialog:modal, [aria-modal="true"]:not(.settings-sheet)')) return
      if (e.button === 3) back(); else forward()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keydown', escapeSettings)
    window.addEventListener('mouseup', onMouse, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keydown', escapeSettings)
      window.removeEventListener('mouseup', onMouse, true)
    }
  }, [ready, holding])
  // once, for someone who used the app before: ⌘2 and ⌘3 lead elsewhere now
  const settled = ready && !holding
  useEffect(() => { if (settled) void showShortcutsHint(openShortcuts) }, [settled])
  const open = (id: string) => { setSearching(undefined); go(`/note/${id}`) }
  // beside the page where the window has room for the panel, else in full; the page itself is never peeked
  const [peekTarget, setPeekTarget] = useState<PeekTarget>()
  // what opened the peek gets the focus back when it closes
  const peekOpener = useRef<HTMLElement | null>(null)
  const peek = (target: PeekTarget) => {
    const full = target.kind === 'task' ? undefined : target.kind === 'event' ? target.event.note && `/note/${target.event.note.id}` : routeOf(target)
    if (full && full === routeRef.current) return
    // no room beside the page: it opens in full; a task opens in a dialog, and an event without
    // notes shows its card's own popover (calendar/CalendarItems.tsx), so a click never writes anything
    if (window.innerWidth < RAIL_MIN_WIDTH && target.kind !== 'task') { if (full) go(full); return }
    if (!peekTarget) peekOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPeekTarget(target)
  }
  const closePeek = () => {
    const opener = peekOpener.current
    peekOpener.current = null
    setPeekTarget(undefined)
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }) })
  }
  useEffect(() => { if (peekTarget && peekTarget.kind !== 'task' && peekTarget.kind !== 'event' && routeOf(peekTarget) === route) setPeekTarget(undefined) }, [route])
  useEffect(watchFullScreen, [])
  /** A citation opens its matching notes paragraph or transcript segment. */
  const [jump, setJump] = useState<{ id: string; ms: number | null; match?: string; seq: number }>()
  const openSource = (s: LibrarySource, match?: string) => jumpTo(s.meetingId, s.atMs, match)
  const jumpTo = (id: string, ms: number | null, match?: string) => {
    setJump((cur) => ({ id, ms, match, seq: (cur?.seq ?? 0) + 1 }))
    open(id)
  }

  // Settings is a sheet over the page it was opened from, which stays mounted beneath it.
  const pageRoute = settings ? history.current[history.current.length - 1] ?? '' : route
  const noteId = pageRoute.startsWith('/note/') ? pageRoute.slice(6) : null
  const chatId = pageRoute === '/chat' ? null : pageRoute.startsWith('/chat/') ? pageRoute.slice(6) : undefined
  const folderId = pageRoute.startsWith('/folder/') ? pageRoute.slice('/folder/'.length) : null
  const folder = folderId ? folders?.find((s) => s.id === folderId) : undefined
  const searchRecents = useSearchRecents(folder?.id)
  const searchAll = (state: SearchRequest) => {
    if (searching && searching.from !== '/search') searchOrigin.current = searching.from
    searchScroll.current = 0
    setMeetingSearch(state); setSearching(undefined); go('/search')
  }
  const suggestedFolder = noteId ? folders?.find((s) => s.id === suggestedFolders[noteId]) : undefined
  // a folder's page waits for the list; a folder that is gone shows Meetings
  const folderScreen = folderId && (folder ? <Folder key={folder.id} folder={folder} open={open} go={go} onUploaded={(id) => setSuggestedFolders((current) => ({ ...current, [id]: folder.id }))} /> : foldersFailed ? <div className="native-library"><ReadError className="library-empty" testId="folder-list-error" retry={retryFolders} /></div> : !folders ? <div className="native-folder"><StartRecording folderId={folderId} /><div className="native-library"><LoadingContent pending testId="meetings-loading" skeleton={<><div className="library-page-heading"><h1><span className="loading-bar" style={{ width: 140 }} /></h1></div><MeetingListLoading showFolders={false} /></>} /></div></div> : null)
  const screen = noteId ? <Note key={noteId} id={noteId} go={go} onSource={openSource} onTitleChange={setMeeting} at={jump?.id === noteId ? jump : undefined}
    onResumeRequested={resumeRequested ? () => { setResumeRequested(false); rememberRoute(pageRoute) } : undefined}
    folderSuggestion={suggestedFolder ? { folder: suggestedFolder, dismiss: () => dismissFolderSuggestion(noteId) } : undefined} />
    : chatId !== undefined ? <ChatPage id={chatId} go={go} openSource={openSource} />
    : pageRoute === '/search' ? <MeetingSearch state={meetingSearch} change={setMeetingSearch} position={searchScroll} folders={folders} back={() => go(searchOrigin.current)} open={open} />
    : pageRoute === '/today' ? <Today go={go} /> : pageRoute === '/timeline' ? <Tasks go={go} />
    : pageRoute === '/upcoming' ? <Upcoming /> : pageRoute === '/calendar' ? <Calendar /> : pageRoute === '/notes' ? <Notes open={open} /> : pageRoute === '/favorites' ? <Favorites go={go} />
    : pageRoute === '/people' ? <People go={go} /> : personOfRoute(pageRoute) ? <Person key={pageRoute} email={personOfRoute(pageRoute)!} go={go} />
    : folderScreen || <Home open={open} openSearch={openSearch} openFolder={(id) => go(`/folder/${id}`)} agendaJump={agendaJump} searching={!!searching} />
  const mac = window.yogurt.platform === 'darwin'
  const startupError = !setup && setupFailed
  const launching = mac && !startupError && (!booted || holding)
  const boot = mac ? null : <BootScreen />
  const starting = !setup || !plan || holding
  const inWorkspace = !starting && ready
  const page = starting
    ? <><TitleBar />{startupError ? <ReadError testId="setup-read-error" retry={() => setSetupAttempt(n => n + 1)} /> : boot}</>
    : ready ? <Workspace route={pageRoute} meeting={meeting} folders={folders} go={go} back={settings || history.current.length ? back : undefined} forward={future.current.length ? forward : undefined} search={openSearch} shortcuts={openShortcuts} dismissDialogs={dismissDialogs}
        settings={settings && <SettingsOverlay close={back} sidebar={<SettingsSidebar onFilter={setIndexSettings} focus={settingsFocus} go={go} />}>
          <Settings indexing={indexSettings} shortcuts={openShortcuts} revision={settingsRevision} focus={settingsFocus} go={go} />
        </SettingsOverlay>}
        collapsed={sidebarCollapsed} sidebarMotion={sidebarMotion} toggleSidebar={toggleSidebar} peekTarget={peekTarget} closePeek={closePeek}>{screen}</Workspace>
    : <><TitleBar />{setup.phase === 'checking' && firstRunDone ? boot : <Onboarding state={setup} plan={plan} onDone={() => setPlan({ intro: false, steps: [] })} />}</>
  return <SidebarPages.Provider value={pages}><AskRecordingWait value={recordingWait}>
    {mac && <MacLaunch active={launching} />}
    <div data-testid="app-shell" inert={launching || undefined} className={starting ? 'app-shell flex h-full flex-col bg-bg' : `app-shell h-full text-ink ${ready ? 'bg-transparent' : 'bg-bg'}`}>
      <PeekContext.Provider value={peek}><TranscriptJump.Provider value={(id, ms, match) => { closePeek(); jumpTo(id, ms, match) }}>{page}</TranscriptJump.Provider></PeekContext.Provider>
      {inWorkspace && searching && <Search key={searching.task ? 'task' : 'search'} task={searching.task} onSearchAll={searchAll} recent={searchRecents} inSettings={settings} folder={folder} folders={folders} onOpen={open} onNavigate={go} onShortcuts={openShortcuts} onSettingsChange={() => setSettingsRevision((v) => v + 1)} onClose={() => setSearching(undefined)} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={settings ? undefined : toggleSidebar} />}
      {inWorkspace && shortcuts && <Shortcuts onClose={() => setShortcuts(false)} />}
      {inWorkspace && <TrashToast go={go} />}
    </div>
  </AskRecordingWait></SidebarPages.Provider>
}

/** Keep the native traffic-light strip clear during setup; draggable, and the page's own colour so first run reads as one surface. */
function TitleBar() {
  return <div data-testid="titlebar" className="drag fixed inset-x-0 top-0 z-50 h-12" />
}
