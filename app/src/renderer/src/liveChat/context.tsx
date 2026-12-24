import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { LIVE_CHAT_HASH, LIVE_CHAT_OFF, type LiveChatState } from '../../../shared/liveChat'
import { t } from '../../../shared/i18n'
import { MessageCircle, Lock } from '../components/Icons'
import './live.css'

export type Destination = { saved?: string; join?: string; auto?: boolean; confirmed?: boolean }
type Context = {
  codeOpen: boolean
  toggleCode: (on: boolean) => void
  state: LiveChatState
  open: (destination?: Destination) => void
  close: () => void
  destination?: Destination
  stopped: boolean
  dismiss: () => void
  gap?: { meetingId: string; from: number; to: number }
  setGap: (gap: Context['gap']) => void
}
const Live = createContext<Context>({ codeOpen: false, toggleCode() {}, state: LIVE_CHAT_OFF, open() {}, close() {}, stopped: false, dismiss() {}, setGap() {} })
export const useLive = () => useContext(Live)
export const api = () => window.yogurt.liveChat

export function LiveProvider({ children }: { children: ReactNode }) {
  const [codeOpen, toggleCode] = useState(false)
  const [state, set] = useState(LIVE_CHAT_OFF)
  const [destination, show] = useState<Destination>()
  const [stopped, stop] = useState(false)
  const [gap, saveGap] = useState<Context['gap']>()
  const previous = useRef(LIVE_CHAT_OFF)
  const epoch = useRef(0)
  const generation = epoch.current
  const setGap = (value: Context['gap']) => {
    if (generation === epoch.current && previous.current.shield === 'clear') saveGap(value)
  }
  useEffect(() => {
    const chat = api()
    if (!chat) return
    let initial = true
    function receive(next: LiveChatState) {
      initial = false
      const old = previous.current
      previous.current = next
      // Commit the redaction before another IPC event can restore a clear state.
      flushSync(() => {
        if (!next.enabled || next.shield !== 'clear' || next.availability !== 'ready') {
          epoch.current++
          saveGap(undefined)
        }
        set(next)
        const ready = next.availability === 'ready'
        if (!ready || next.shield !== 'clear' || next.detached || old.room && old.room.roomId !== next.room?.roomId ||
          next.connection === 'reconnecting' && !next.reconnectUntil) toggleCode(false)
        if (!next.enabled) { show(undefined); stop(false); return }
        const lost = old.room?.host && !next.room?.host && old.room.roomId === next.room?.roomId && !next.heldRecording
        const ended = lost || old.heldRecording && !next.heldRecording && !next.room?.host
        if (ended) stop(true)
        else if (next.room?.roomId !== old.room?.roomId || next.room?.host) stop(false)
        const notice = ended || next.takeover || next.heldRecording || next.closed || next.room?.hostRequest
        const changed = ended || next.takeover && (next.takeover.kind !== old.takeover?.kind || next.takeover.roomId !== old.takeover?.roomId) ||
          next.heldRecording && next.heldRecording.reason !== old.heldRecording?.reason ||
          next.closed && !old.closed || next.room?.hostRequest && next.room.hostRequest.id !== old.room?.hostRequest?.id
        if (next.detached && next.shield === 'clear') show(undefined)
        else if (!ready && old.availability === 'ready') show(notice ? { auto: true } : undefined)
        else if (changed || notice && old.detached && old.shield === 'clear') show(current => current ?? { auto: true })
      })
    }
    const change = chat.onChange(receive)
    function requested() {
      if (previous.current.detached) void chat.attach()
      show({})
    }
    const open = chat.onOpen(requested)
    // Closing a floating window is not consent to protect the main window.
    const channel = location.hash === '#' + LIVE_CHAT_HASH ? null : new BroadcastChannel('live-chat-attach')
    if (channel) channel.onmessage = event => { if (event.data === 'open' && previous.current.detached) requested() }
    void chat.state().then(s => { if (initial) receive(s) }, () => {})
    return () => { initial = false; change(); open(); channel?.close() }
  }, [])
  function open(to: Destination = {}) {
    if (state.detached) void api().attach()
    show(to)
  }
  return <Live.Provider value={{ state, codeOpen, toggleCode, destination, open, close: () => { toggleCode(false); show(undefined) }, stopped, dismiss: () => stop(false), gap, setGap }}>{children}</Live.Provider>
}

export function LiveButton({ sidebar, note, recording }: { sidebar?: boolean; note?: string; recording?: boolean }) {
  const { state: s, destination, open, close } = useLive()
  if (!s.enabled) return null
  const archive = note && !recording
  const label = archive ? t('Saved') : sidebar ? t('Live Meetings') : t('Team chat')
  const count = s.room ? s.room.unread : s.liveMeetings.length
  return <button type="button" className={sidebar ? 'workspace-nav' : 'ghost-btn workspace-icon no-drag lc-trigger'}
    aria-label={label} title={label} aria-expanded={!!destination} data-testid={sidebar ? 'live-nav' : note ? 'live-note' : 'live-toolbar'}
    onClick={() => destination && !note ? close() : open(archive ? { saved: note } : {})}>
    {archive ? <Lock /> : <MessageCircle size={sidebar ? 18 : 16} />}
    {sidebar && <span>{label}</span>}
    {!archive && (!!count || s.takeover || s.heldRecording) && <span className={sidebar ? 'workspace-nav-count' : 'lc-dot'}>{s.room?.mentions ? '@' : ''}{count || '!'}</span>}
  </button>
}

export function LiveEvent({ id }: { id?: string | null }) {
  const { state, open } = useLive()
  const match = id && state.enabled && state.liveMeetings.find(m => m.eventId === id)
  return match ? <button className="lc-event" onClick={() => open({ join: match.roomId })}><i />{t('Join meeting')}</button> : null
}

export function LiveIndex() {
  const { state, open } = useLive()
  return state.enabled && state.liveMeetings.length ? <button className="lc-event" onClick={() => open()}><i />{t('Live Meetings')} · {state.liveMeetings.length}</button> : null
}

export function Gap({ id }: { id: string }) {
  const { gap } = useLive()
  return gap?.meetingId === id ? <p role="status">{t('Recording paused')} · {clock(gap.from)} – {clock(gap.to)}</p> : null
}
export const clock = (at: number) => new Date(at).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' })
