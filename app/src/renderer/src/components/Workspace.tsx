import { LiveButton, useLive } from '../liveChat/context'
import { LivePanel } from '../liveChat/Panel'
import { Modal as TaskModal } from './Modal'
import { TaskPeek } from './Peek'
import { SidebarPages, sidebarLabels, sidebarRoutes } from './SidebarChoices'
import { TaskTimer } from '../components/TaskTimer'
import { WorkspaceFolders } from '../folders'
import { AudioUploadHost } from './AudioUpload'
import { toasts } from './TrashToast'
import { askDestination, askOverDialogs } from '../../../shared/askContext'
import { Tooltip } from '@base-ui/react/tooltip'
import { ActionTooltipPopup } from './ActionTooltipPopup'
import { useSidebarPeek } from '../useSidebarPeek'
import * as Sidebar from '@animate-ui/react/primitives/sidebar'
import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { SIDEBAR_WIDTH, useSidebarWidth } from '../sidebarWidth'
import { LineCalendar, LineChevronLeft, LineChevronRight, LineContacts, LineEvents, LineInbox, LineNotes, LineSearch, LineSparkle, LineTasks, LineToday, LineUpcoming, Mic, RailToggle, SidebarToggle } from './Icons'
import type { MeetingView, Folder, WidgetView } from '../../../shared/types'
import type { PeekTarget } from '../../../shared/links'
import { t } from '../../../shared/i18n'
import { keys, onMac, shortcutOf } from '../keys'
import { RecordingReturn } from './RecordingReturn'
import { FavoritesNav } from '../screens/Favorites'
import { FoldersNav } from './FoldersNav'
import { Announcements } from './Announcements'
import { FinishSetup } from './FinishSetup'
import { NotesSetup } from './NotesSetup'
import { CornerMenu } from './CornerMenu'
import { useRailView } from './InboxAgentRail'
import { RightPanel } from './RightPanel'
import { useBuddyCounts } from '../buddyData'

const RAIL_KEY = 'workspace.railOpen'
/** below this the window has no room for a third column */
export const RAIL_MIN_WIDTH = 1040

export function Workspace({ route, meeting, folders, go, back, forward, search, shortcuts, dismissDialogs, collapsed, sidebarMotion, toggleSidebar, settings, peekTarget, closePeek, children }: {
  meeting?: Pick<MeetingView, 'id' | 'title'>
  folders?: Folder[]
  /** the Settings sheet, over the page: everything under it is inert while it is open */
  settings?: ReactNode
  route: string; go: (route: string) => void; back?: () => void; forward?: () => void; search: () => void; shortcuts: () => void; children: ReactNode
  /** closes Search and Keyboard shortcuts */
  dismissDialogs: () => void
  collapsed: boolean; sidebarMotion: boolean; toggleSidebar: (animate?: boolean) => void
  /** what the right panel shows beside the page instead of its lists */
  peekTarget?: PeekTarget; closePeek?: () => void
}) {
  const { destination: chat, close: closeChat } = useLive()
  const [setupOpen, setSetupOpen] = useState(false)
  const [recording, setRecording] = useState<WidgetView | null>(null)
  useEffect(() => {
    let active = true, updated = false
    const off = window.yogurt.widget.onState((view) => { updated = true; setRecording(view) })
    void window.yogurt.widget.state().then((view) => { if (active && !updated) setRecording(view) })
    return () => { active = false; off() }
  }, [])
  const covered = !!settings || undefined
  const counts = useBuddyCounts(route)
  const pages = useContext(SidebarPages)
  const [taskTitle, setTaskTitle] = useState('')
  // the Inbox rail: open unless closed by hand, and only where the window has room for it
  const [railWanted, setRailWanted] = useState(() => { try { return window.localStorage.getItem(RAIL_KEY) !== 'false' } catch { return true } })
  const [roomy, setRoomy] = useState(() => (globalThis.window?.innerWidth ?? 0) >= RAIL_MIN_WIDTH)
  useEffect(() => {
    const wide = window.matchMedia(`(min-width: ${RAIL_MIN_WIDTH}px)`)
    const read = () => setRoomy(wide.matches)
    read()
    wide.addEventListener('change', read)
    return () => wide.removeEventListener('change', read)
  }, [])
  // a peek opens the panel even when it was closed by hand
  const rail = (railWanted || !!peekTarget) && roomy && !chat
  const lists = useRailView(route)
  useEffect(() => {
    if (peekTarget) closeChat()
  }, [peekTarget])
  const setRail = (next: boolean) => {
    if (next) closeChat()
    if (!next) closePeek?.()
    setRailWanted(next)
    try { window.localStorage.setItem(RAIL_KEY, String(next)) } catch { /* Still works for this visit. */ }
  }
  const live = recording?.kind === 'recording'
  const [starting, setStarting] = useState(false)
  const quickRecord = async () => {
    if (live) { go(`/note/${recording.meetingId}`); return }
    if (starting) return
    setStarting(true); toasts.close('start-recording-message')
    const failed = (gone: boolean) => toasts.add({ id: 'start-recording-message', data: { testId: 'start-recording-message' }, title: gone ? t('That meeting is no longer on your calendar.') : t("Yogurt couldn't start the notes. Try again in a moment.") })
    try {
      const result = await window.yogurt.meetings.start(null)
      if ('error' in result) failed(result.error === 'gone')
    } catch { failed(false) }
    finally { setStarting(false) }
  }
  /** what ⌘J does, for the Ask button in the bar */
  const askNow = useRef<() => void>(() => {})
  const peek = useSidebarPeek(collapsed, route)
  const sidebarVisible = !collapsed || peek.open
  const sidebarLabel = collapsed ? t('Show sidebar') : t('Hide sidebar')
  const navigate = (next: string) => { if (peek.open) peek.dismiss(); go(next) }
  const sidebar = useSidebarWidth(collapsed)
  const sidebarTransition = { duration: sidebarMotion ? 0.2 : 0, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] }
  const note = route.startsWith('/note/')
  // a saved chat (/chat/<id>) is still under Chat
  const section = settings ? '/settings' : route.startsWith('/chat/') ? '/chat' : route.startsWith('/person/') ? '/people' : route
  const returnToRecording = recording?.kind === 'recording' && route !== `/note/${recording.meetingId}`
  useEffect(() => {
    const dialogs = () => askOverDialogs([...document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="alertdialog"]')].map(d => d.dataset.testid))
    let waiting = 0
    const ask = (tries = 0) => {
      const over = dialogs()
      if (over === 'blocked') return
      // Keyboard shortcuts closes first; Ask opens once it's gone, so its focus return can't undo it.
      if (over === 'dismiss') {
        if (!tries) dismissDialogs()
        if (tries < 30) waiting = requestAnimationFrame(() => ask(tries + 1))
        return
      }
      const target = askDestination(route)
      if (target.kind === 'focus') document.getElementById('library-question')?.focus({ preventScroll: true })
      else if (target.kind === 'panel') document.getElementById('meeting-ask')?.click()
      else void window.yogurt.conversations.current(target.chips).then(id => go(`/chat/${id}`)).catch(error => {
        console.error('Opening Ask failed', error)
        toasts.add({ title: t("Yogurt couldn't make that change. Try again.") })
      })
    }
    const key = (e: KeyboardEvent) => {
      const id = shortcutOf(e)?.id
      if ((id !== 'ask' && id !== 'ask-toggle') || e.defaultPrevented) return
      e.preventDefault()
      if (!e.repeat && !e.isComposing) ask()
    }
    const fromMenu = () => { void window.yogurt.nav.takeAsk().then(pending => { if (pending) ask() }) }
    const off = window.yogurt.nav.onAsk(fromMenu)
    askNow.current = () => ask()
    fromMenu()
    window.addEventListener('keydown', key)
    return () => { off(); cancelAnimationFrame(waiting); window.removeEventListener('keydown', key) }
  }, [route, go, dismissDialogs])
  const labels = sidebarLabels()
  const links: Array<{ route: string; label: string; Icon: typeof LineNotes; testId: string; count?: number; countLabel?: string }> = [
    { route: sidebarRoutes.today, label: labels.today, Icon: LineToday, testId: 'nav-today', count: counts.today, countLabel: t('{count} meetings and open tasks today', { count: counts.today ?? 0 }) },
    { route: sidebarRoutes.upcoming, label: labels.upcoming, Icon: LineUpcoming, testId: 'nav-upcoming' },
    { route: sidebarRoutes.calendar, label: labels.calendar, Icon: LineCalendar, testId: 'nav-calendar' },
    { route: sidebarRoutes.notes, label: labels.notes, Icon: LineNotes, testId: 'nav-notes' },
    { route: sidebarRoutes.tasks, label: labels.tasks, Icon: LineTasks, testId: 'nav-timeline', count: counts.openTasks, countLabel: t('{count} open tasks', { count: counts.openTasks ?? 0 }) },
    { route: sidebarRoutes.meetings, label: labels.meetings, Icon: LineEvents, testId: 'nav-home' },
    { route: sidebarRoutes.people, label: labels.people, Icon: LineContacts, testId: 'nav-people' },
    { route: sidebarRoutes.ask, label: labels.ask, Icon: LineSparkle, testId: 'nav-chat' },
  ]
  const folder = route.startsWith('/folder/') ? folders?.find((s) => route === `/folder/${s.id}`) : undefined
  const current = links.find((link) => link.route === section) ?? (route.startsWith('/folder/') ? { label: folder?.name ?? t('Folder') } : undefined)
  const label = note ? (meeting && route === `/note/${meeting.id}` ? meeting.title : t('Meeting')) : route === '/favorites' ? t('Favorites') : route === '/search' ? t('Search meetings') : current?.label ?? t('Meetings')
  const nav = (link: typeof links[number], shortcut: string) => <button key={link.route} data-testid={link.testId}
    data-sidebar="menu-button" title={`${link.route === '/timeline' ? t('Timeline & Tasks') : link.label} (${shortcut})`} aria-label={link.label} className="workspace-nav" aria-current={section === link.route || link.route === '' && route === '/meetings' ? 'page' : undefined} onClick={() => navigate(link.route)}>
    <link.Icon size={18} aria-hidden="true" /><span>{link.label}</span>
    {!!link.count && <span className="workspace-nav-count" data-testid={`${link.testId}-count`} title={link.countLabel}>{link.count > 99 ? '99+' : link.count}</span>}
  </button>
  const askLabel = t('Ask Buddy'), recordLabel = live ? t('Open recording') : t('Quick record'), railLabel = rail ? t('Hide Inbox') : t('Show Inbox')

  const recordButton = <Tooltip.Root>
    <Tooltip.Trigger type="button" className="chrome-circle record no-drag" data-testid="chrome-record" data-live={live} data-paused={live && !!recording.paused} disabled={starting}
      aria-label={recordLabel} delay={600} onClick={() => void quickRecord()}>
      {live ? <i className="chrome-live-dot" aria-hidden="true" /> : <Mic size={17} aria-hidden="true" />}
    </Tooltip.Trigger>
    <ActionTooltipPopup label={recordLabel} />
  </Tooltip.Root>

  return <div className={`workspace ${collapsed ? 'sidebar-collapsed' : ''}`} data-testid="workspace" data-shell="card" data-rail={rail} {...peek.buttonPathHandlers} data-sidebar-motion={sidebarMotion} data-peeking={peek.open} data-peek-motion={peek.pointerMotion}>
    <div className="workspace-window-bar" inert={covered} onPointerEnter={peek.cancel} onPointerLeave={peek.leave}>
      <div className="workspace-drag-region drag" data-testid="titlebar" aria-hidden="true" />
      <Tooltip.Root>
        <Tooltip.Trigger ref={peek.toggle} {...peek.buttonHandlers} className="ghost-btn workspace-icon workspace-sidebar-toggle no-drag" data-testid={collapsed ? 'sidebar-expand' : 'sidebar-collapse'}
          onClick={e => { peek.cancel(); toggleSidebar(e.detail > 0) }}
          onKeyDown={e => { if (collapsed && e.key === 'ArrowDown') { e.preventDefault(); peek.keyboard() } }}
          aria-expanded={sidebarVisible} aria-controls="workspace-sidebar" aria-keyshortcuts={onMac() ? 'Control+Meta+S' : 'Control+Shift+S'}
          aria-label={sidebarLabel} delay={1000}>
          <SidebarToggle className="flex-none sidebar-toggle-glyph rtl:-scale-x-100" size={16} aria-hidden="true" />
        </Tooltip.Trigger>
        <ActionTooltipPopup label={`${sidebarLabel} (${keys('⌃⌘S')})`} />
      </Tooltip.Root>
    </div>
    <Sidebar.Gap className="workspace-sidebar-gap" transition={sidebarTransition} ref={sidebar.gap} style={{ '--sidebar-width': `${sidebar.width}px` } as CSSProperties}>
      <div ref={peek.panel} id="workspace-sidebar" className="workspace-sidebar" role="complementary" aria-label={t('Main navigation')}
        inert={!sidebarVisible || !!settings} aria-hidden={!sidebarVisible} onPointerEnter={peek.cancel} onPointerLeave={peek.leave}>
        <div className="workspace-sidebar-inner">
          <div className="workspace-sidebar-body">
            <nav aria-label={t('Workspace')}>{pages.map((id, index) => {
              const shortcut = keys(`⌘${index + 1}`)
              if (id === 'favorites') return <FavoritesNav shortcut={shortcut} key={id} route={route} go={navigate} />
              const link = links.find(item => item.route === sidebarRoutes[id])
              return link && nav(link, shortcut)
            })}<LiveButton sidebar /></nav>
            <FoldersNav folders={folders} route={route} go={navigate} />
          </div>
          <div className="workspace-sidebar-footer">
            <Announcements covered={setupOpen || recording?.kind === 'recording'} />
            <FinishSetup onOpenChange={setSetupOpen} />
            {roomy && recordButton}
            <CornerMenu visible={sidebarVisible} section={section} recording={recording?.kind === 'recording'} go={navigate} shortcuts={shortcuts} />
          </div>
        </div>
        {!collapsed && <div className="workspace-sidebar-resize no-drag" data-testid="sidebar-resize" role="separator" aria-orientation="vertical" tabIndex={0}
          aria-label={t('Resize sidebar')} aria-controls="workspace-sidebar" aria-valuemin={SIDEBAR_WIDTH.min} aria-valuemax={sidebar.max} aria-valuenow={sidebar.width}
          {...sidebar.separator} />}
      </div>
    </Sidebar.Gap>
    {/* The bar spans the window, so search centres in it and the history buttons sit beside the sidebar's. */}
    <header className="workspace-toolbar" inert={covered} data-note={note} data-recording-return={returnToRecording}>
      <div className="workspace-breadcrumb drag">
        <span className="workspace-history">
          <button data-testid="nav-back" className="ghost-btn workspace-icon no-drag" disabled={!back && !note} onClick={back ?? (() => go(''))} aria-label={t('Back')} title={`${t('Back')} (${keys('⌘[')})`}><LineChevronLeft size={18} className="rtl:-scale-x-100" aria-hidden="true" /></button>
          <button data-testid="nav-forward" className="ghost-btn workspace-icon no-drag" disabled={!forward} onClick={forward} aria-label={t('Forward')} title={`${t('Forward')} (${keys('⌘]')})`}><LineChevronRight size={18} className="rtl:-scale-x-100" aria-hidden="true" /></button>
        </span>
        <span data-testid="workspace-heading" aria-current="page" title={label}>{label}</span>
      </div>
      <button type="button" className="workspace-search-pill no-drag" data-testid="search-open" aria-label={t('Search')} aria-keyshortcuts={onMac() ? 'Meta+K' : 'Control+K'} title={`${t('Search')} (${keys('⌘K')})`} onClick={search}>
        <LineSearch className="flex-none" size={17} aria-hidden="true" /><span>{t('Search, or create anything…')}</span><kbd>{keys('⌘K')}</kbd>
      </button>
      <div className="workspace-toolbar-end">
        <LiveButton />
        <TaskTimer />
        <NotesSetup go={go} />
        {returnToRecording && <RecordingReturn view={recording} go={go} />}
      </div>
    </header>
    <div className="workspace-content" inert={covered} {...peek.edgeHandlers}>
      {/* The page keeps the box it always had; the card shows it from under the bar down, rounded. */}
      <div className="workspace-card"><div className="workspace-card-page"><WorkspaceFolders value={folders}>{children}</WorkspaceFolders></div>
        <div id="workspace-actions" className="recording-dock" />
      </div>
      <AudioUploadHost />
    </div>
    <LivePanel covered={covered} />
    <div className="workspace-rail-gap" data-open={rail} inert={covered}>
      {rail && <RightPanel lists={lists} go={go} route={route} peek={peekTarget} closePeek={() => closePeek?.()} />}
    </div>
    <div className="workspace-chrome-actions" role="toolbar" aria-label={t('Quick actions')} inert={covered}>
      {roomy ? <Tooltip.Root>
        <Tooltip.Trigger type="button" className="chrome-circle no-drag" data-testid="chrome-inbox" aria-label={t('Inbox')} aria-pressed={rail && !peekTarget && lists.view === 'inbox'} delay={600}
          onClick={() => { closePeek?.(); lists.pick('inbox'); setRail(true) }}>
          <LineInbox size={18} aria-hidden="true" />
        </Tooltip.Trigger>
        <ActionTooltipPopup label={t('Inbox')} />
      </Tooltip.Root> : recordButton}
      <Tooltip.Root>
        <Tooltip.Trigger type="button" className="chrome-circle no-drag" data-testid="chrome-ask" aria-label={askLabel} aria-keyshortcuts={onMac() ? 'Meta+J' : 'Control+J'} delay={600} onClick={() => askNow.current()}>
          <LineSparkle size={18} aria-hidden="true" />
        </Tooltip.Trigger>
        <ActionTooltipPopup label={`${askLabel} (${keys('⌘J')})`} />
      </Tooltip.Root>
      {roomy && <Tooltip.Root>
        <Tooltip.Trigger type="button" className="chrome-circle no-drag" data-testid="chrome-rail" aria-label={railLabel} aria-expanded={rail} aria-controls="workspace-rail" delay={600} onClick={() => setRail(!rail)}>
          <RailToggle size={18} aria-hidden="true" />
        </Tooltip.Trigger>
        <ActionTooltipPopup label={railLabel} />
      </Tooltip.Root>}
    </div>
    {!roomy && peekTarget?.kind === 'task' && closePeek && <TaskModal title={taskTitle || t('Task')} onCancel={closePeek}>
      <TaskPeek key={peekTarget.id} id={peekTarget.id} setTitle={setTaskTitle} setOpenRoute={() => {}} go={route => { closePeek(); go(route) }} />
    </TaskModal>}
    {settings && <WorkspaceFolders value={folders}>{settings}</WorkspaceFolders>}
  </div>
}
