import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { LiveChatPerson, LiveChatRoom } from '../../../shared/liveChat'
import { Bookmark, ExternalLink, Lock, MessageCircle, Users, X } from '../components/Icons'
import { api, LiveProvider, useLive } from './context'
import { Feedback, useRun } from './actions'
import { Archive, Saved } from './Saved'
import { Conversation } from './Conversation'

export function TeamChatWindow() {
  return <LiveProvider><LivePanel floating /></LiveProvider>
}

export function LivePanel({ floating = false, covered = false }) {
  const { state: s, destination, open, close } = useLive()
  const saved = destination?.saved
  const auto = !floating && !!destination?.auto
  const visible = s.enabled && (floating || !!destination && (!s.detached || auto) && !covered)
  const ready = s.availability === 'ready'
  const warn = !floating && window.yogurt.platform === 'darwin' && !s.mainProtected && !destination?.confirmed
  const requested = visible && !floating && ready && !auto && !warn
  const [archive, protect] = useState<string>()
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (!visible || floating || auto) return
    const focus = document.activeElement
    panel.current?.focus()
    return () => {
      if (focus instanceof HTMLElement && panel.current?.contains(document.activeElement)) focus.focus()
    }
  }, [visible, floating, auto])
  useLayoutEffect(() => {
    if (!requested) return
    if (!saved) {
      void api().setSidebarOpen(true, true)
      return () => { void api().setSidebarOpen(false) }
    }
    let current = true
    void api().setSavedOpen(true).then(() => { if (current) protect(saved) }, () => {})
    return () => {
      current = false
      protect(undefined)
      void api().setSavedOpen(false)
    }
  }, [requested, saved])
  if (!visible) return null
  const clear = ready && s.shield === 'clear' && (floating || requested && (saved ? archive === saved : s.inMain))
  const wiped = s.connection === 'reconnecting' && !s.reconnectUntil
  const title = saved ? t('Saved') : clear && !wiped && s.room ? s.room.title : t('Team chat')
  return <aside ref={panel} tabIndex={-1} aria-label={t('Team chat')} className="lc" data-testid="live-panel" data-floating={floating}
    onDragOver={e => { e.preventDefault(); e.stopPropagation() }} onDrop={e => { e.preventDefault(); e.stopPropagation() }}
    onKeyDown={e => { e.stopPropagation(); if (!floating && e.key === 'Escape' && !e.nativeEvent.isComposing) close() }}>
    <header className="lc-row drag"><MessageCircle /><strong>{title}</strong>
      {floating ? <button className="no-drag" onClick={() => {
        const channel = new BroadcastChannel('live-chat-attach')
        channel.postMessage('open')
        channel.close()
      }}>{t('Open in main window')}</button> : <>
        {clear && !saved && s.room && !wiped && <button className="no-drag" title={t('Detach')} aria-label={t('Detach')} onClick={() => void api().detach()}><ExternalLink /></button>}
        <button className="no-drag" aria-label={t('Close')} onClick={close}><X /></button>
      </>}
    </header>
    <Feedback>
      <Notices details={clear && !wiped} />
      {!ready ? <div className="lc-center" role="status">{s.availability === 'signed-out' ? s.heldRecording ? t('Sign in again to resume recording.') : t('Connect to your team server.') : s.availability === 'connecting' ? t('Loading…') : t('Team chat unavailable')}</div>
        : auto || warn ? <div className="lc-center">
          <Lock size={22} />
          {s.shield !== 'clear' && s.shieldReason !== 'checking' && <Shield />}
          {(!auto || s.room) && <>
            {warn && <span>{t('Opening team chat here may hide this window from screen sharing until you restart the app.')}</span>}
            <button className="lc-primary" onClick={() => open({ saved, join: destination?.join, confirmed: true })}>{t('Open in main window')}</button>
            <button disabled={!s.room || s.shield !== 'clear'} onClick={() => void api().detach()}><ExternalLink />{t('Detach')}</button>
          </>}
        </div>
        : !clear ? <div className="lc-center" role="status"><Lock size={22} /><Shield /></div>
        : wiped ? <div className="lc-center">{t('Check your internet connection and try again.')}</div>
        : saved ? <><button onClick={() => open()}>{t('Live Meetings')}</button><Archive key={saved} id={saved} version={s.savedVersion} /></>
        : s.room ? <Room key={s.room.roomId} room={s.room} /> : <Lobby />}
    </Feedback>
  </aside>
}

function Shield() {
  const { state: s } = useLive()
  if (s.shieldReason === 'checking' || s.shield === 'clear') return t('Loading…')
  return <>{t('Hidden for privacy')}
    {s.shieldReason === 'accessibility' && <button onClick={() => void window.yogurt.permissions.request('accessibility')}>{t('Accessibility')}</button>}
    {(s.shieldReason === 'unsupported' || s.shieldReason === 'unprotected') && t('Team chat unavailable')}
  </>
}

function Timer({ until }: { until?: number | null }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!until) return
    tick(Date.now())
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [until])
  const seconds = Math.max(0, Math.ceil(((until ?? now) - now) / 1000))
  return until ? <bdi dir="ltr">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</bdi> : null
}

function Held() {
  const { state: { heldRecording: held } } = useLive()
  return held && <div className="lc-strip">{held.reason === 'offline' ? t('Recording paused offline. Resume when reconnected.') : t('Recording paused')}
    <button onClick={() => window.yogurt.meetings.stop(held.meetingId)}>{t('Stop recording')}</button></div>
}

function Notices({ details }: { details: boolean }) {
  const { state: s, stopped, dismiss, setGap } = useLive()
  const { room, takeover: offer, closed } = s
  const heading = offer?.kind === 'host_lost' ? t('Reconnecting…') : offer?.kind === 'transfer' ? t('Transfer recording') : s.heldRecording ? '' : t('Recording paused')
  const run = useRun()
  const [busy, setBusy] = useState(false)
  async function accept() {
    setBusy(true)
    const result = await run(api().acceptTakeover())
    if (result?.gap) setGap({ meetingId: result.meetingId, ...result.gap })
    setBusy(false)
  }
  return <div className="lc-notices" role="status">
    {s.connection === 'reconnecting' && <div className="lc-strip">{t('Reconnecting…')} <Timer until={s.reconnectUntil} /></div>}
    <Held />
    {stopped && <div className="lc-strip">{t('Recording stopped and saved on this Mac.')} {details && room?.hostName && <b>{t('Recording')} · {room.hostName}</b>}<button onClick={dismiss}><X />{t('Close')}</button></div>}
    {closed && <div className="lc-strip">{details && closed.title && closed.title + ' · '}{closed.reason === 'left' ? t('Stopped') : closed.reason === 'removed' ? t('Check the code and enter it again.') : closed.reason === 'lost' ? t('Check your internet connection and try again.') : t('Meeting ended')}
      <button aria-label={t('Close')} onClick={() => void api().dismissClosed()}><X /></button></div>}
    {room?.phase === 'frozen' && <div className="lc-strip">{t('Read only')} <Timer until={room.frozenUntil} /></div>}
    {room?.phase === 'paused' && !offer && !s.heldRecording && <div className="lc-strip">{t('Recording paused')}</div>}
    {details && room?.offeredTo && !offer && <div className="lc-strip">{t('Take over recording')} → {room.offeredTo.name}</div>}
    {!details && room?.hostRequest && <div className="lc-strip">{t('Request to record')}</div>}
    {details && room?.hostRequest && <div className="lc-strip">{room.hostRequest.name} · {t('Request to record')}
      <button onClick={() => void run(api().transferHost(room.hostRequest!.id))}>{t('Transfer recording')}</button>
      <button onClick={() => void api().dismissHostRequest()}>{t('Reject')}</button></div>}
    {offer && s.availability !== 'unsupported' && <div className="lc-strip">
      {details ? [offer.title, offer.hostName, heading].filter(Boolean).join(' · ') : heading}
      <Timer until={offer.expiresAt} />
      <button className="lc-primary" disabled={busy} onClick={accept}>{offer.kind === 'resume' || offer.kind === 'own' ? t('Resume recording') : t('Take over recording')} · {t('Microphone')}</button>
      {offer.kind !== 'resume' && !(offer.kind === 'own' && s.heldRecording) && <button disabled={busy} onClick={() => void run(api().declineTakeover())}>{t('Reject')}</button>}
    </div>}
  </div>
}

function Lobby() {
  const { state: s, open, destination } = useLive()
  const [code, type] = useState('')
  const run = useRun()
  const [busy, wait] = useState(false)
  async function join(input: { code: string } | { roomId: string }) {
    wait(true); type('')
    await run(api().join(input))
    wait(false)
  }
  return <div className="lc-scroll">
      {s.canHost && <Host />}
      <h3>{t('Live Meetings')}</h3>
      {!s.liveMeetings.length && <small>{t('Nothing found')}</small>}
      {s.liveMeetings.map(m => <div className="lc-row lc-item" key={m.roomId}>
        <div><b>{m.title}</b><small>{m.hostName} · {m.participants} {m.phase === 'frozen' && t('Read only')}</small></div>
        <button className={destination?.join === m.roomId ? 'lc-primary' : ''} disabled={busy} onClick={() => void join({ roomId: m.roomId })}>{t('Join meeting')}</button>
      </div>)}
      <form className="lc-row" onSubmit={e => { e.preventDefault(); void join({ code: code.trim() }) }}>
        <input aria-label={t('Code')} placeholder={t('Code') + ' · 000 000 / QR'} value={code} autoComplete="off" maxLength={2000} onChange={e => type(e.target.value)} />
        <button className="lc-primary" disabled={!code.trim() || busy}>{t('Join meeting')}</button>
      </form>
      <button onClick={() => open({ saved: '*' })}><Lock />{t('Saved')}</button>
  </div>
}

function Host({ room }: { room?: LiveChatRoom }) {
  const run = useRun()
  const [members, list] = useState<LiveChatPerson[]>()
  const [selected, select] = useState<string[]>([])
  const [title, rename] = useState(room?.title ?? '')
  const { codeOpen: show, toggleCode: toggle } = useLive()
  const invite = room?.invite
  return <section>
    {!room && <p>{t('Inviting or showing a code shares the title and invitees with your team server.')}</p>}
    <div className="lc-row">
      <button onClick={async () => list(members ? undefined : await run(api().teamMembers()))}><Users />{t('Invite')}</button>
      <button onClick={async () => { toggle(!show); if (!invite && !show && !await run(api().showCode())) toggle(false) }}>{invite && show ? t('Hide') : t('Code')} · QR</button>
    </div>
    {members && <div className="lc-item">
      {members.filter(m => !room?.participants.some(p => p.id === m.id) && !room?.invited.some(p => p.id === m.id)).map(m =>
        <label key={m.id}><input type="checkbox" checked={selected.includes(m.id)} onChange={e => select(e.target.checked ? [...selected, m.id] : selected.filter(id => id !== m.id))} /> {m.name}</label>)}
      <button className="lc-primary" disabled={!selected.length} onClick={async () => { if (await run(api().invite(selected))) { list(undefined); select([]) } }}>{t('Invite')} · {selected.length}</button>
    </div>}
    {invite && show && <div className="lc-code"><img alt="QR" src={invite.qr} /><bdi dir="ltr">{invite.code}</bdi></div>}
    {room && <form className="lc-row" onSubmit={e => { e.preventDefault(); void run(api().rename(title.trim())) }}>
      <input maxLength={200} aria-label={t('Rename')} value={title} onChange={e => rename(e.target.value)} /><button disabled={!title.trim() || title.trim() === room.title}>{t('Rename')}</button>
    </form>}
  </section>
}

function Room({ room }: { room: LiveChatRoom }) {
  const { codeOpen, toggleCode } = useLive()
  const [page, pick] = useState(codeOpen && room.host ? 'people' : 'messages')
  const run = useRun()
  const writable = room.phase !== 'frozen'
  return <>
    <nav className="lc-row">
      <button aria-pressed={page === 'messages'} onClick={() => { toggleCode(false); pick('messages') }}><MessageCircle />{t('Team chat')}</button>
      <button aria-label={t('Participants')} title={t('Participants')} aria-pressed={page === 'people'} onClick={() => pick('people')}><Users />{room.participants.length}</button>
      <button aria-pressed={page === 'saved'} onClick={() => { toggleCode(false); pick('saved') }}><Bookmark />{t('Saved')}</button>
    </nav>
    <div className="lc-conversation" hidden={page !== 'messages'}><Conversation room={room} active={page === 'messages'} /></div>
    {page === 'people' && <div className="lc-scroll">
      {room.host && writable && <Host room={room} />}
      {room.hostElsewhere && <p>{t('Recording')} · {room.hostName} · {t('You')}</p>}
      <h3>{t('Participants')}</h3>
      {room.participants.map(p => <div className="lc-item" key={p.id}><b>{p.name}</b> {p.me && t('You')} {p.host && t('Recording')} {!p.online && t('Reconnecting…')}
        {room.host && writable && !p.me && <div className="lc-row">
          <button disabled={!p.online} onClick={() => void run(api().transferHost(p.id))}>{t('Transfer recording')}</button>
          <button onClick={() => void run(api().removeParticipant(p.id))}>{t('Remove')}</button>
        </div>}
      </div>)}
      {!!room.invited.length && <><h3>{t('Invited')}</h3>{room.invited.map(p => <p key={p.id}>{p.name}</p>)}</>}
      {!room.host && !room.hostElsewhere && <div className="lc-row">
        {writable && <button onClick={() => void run(api().requestHost())}>{t('Request to record')}</button>}
        <button onClick={() => void run(api().leave())}>{t('Leave')}</button>
      </div>}
    </div>}
    {page === 'saved' && <div className="lc-scroll"><Saved items={room.saved} room={room} /></div>}
  </>
}
