import { useEffect, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { CoworkerAvailability, CoworkerSession, Meeting, TeamResult } from '../../../shared/types'
import { useNoteCalendar } from '../useNoteCalendar'
import { FileText, Pause, Play, Sparkles } from './Icons'
import { toasts } from './TrashToast'

export function useCoworkerAvailability() {
  const [state, set] = useState<CoworkerAvailability>()
  useEffect(() => {
    let revision = 0
    const refresh = () => {
      const current = ++revision
      void window.yogurt.coworker?.availability().then(value => {
        if (revision === current) set(value)
      }, () => { if (revision === current) set(undefined) })
    }
    refresh()
    const prefs = new BroadcastChannel('coworker-beta')
    prefs.onmessage = refresh
    const team = window.yogurt.team.onChange(e => { if (e.type === 'status') refresh() })
    window.addEventListener('focus', refresh)
    return () => { revision++; prefs.close(); team(); window.removeEventListener('focus', refresh) }
  }, [])
  return state
}

function meet(url?: string | null): url is string {
  return !!url && /^https:\/\/meet\.google\.com\/[^/?#\s]/i.test(url)
}

function failed() {
  toasts.add({ title: t("Yogurt couldn't make that change. Try again.") })
}

export function SendBuddy({ meetingId, meetUrl, title, opened, idle = false }: {
  meetingId: string; meetUrl: string; title: string; opened: (s: CoworkerSession) => Promise<void>; idle?: boolean
}) {
  const gate = useCoworkerAvailability()
  const [busy, setBusy] = useState(false)
  if (!gate?.enabled || !gate.available || !meet(meetUrl)) return null
  const start = async () => {
    setBusy(true)
    try {
      const result = await window.yogurt.coworker.startSession({ meetingId, meetUrl, title })
      if (result.ok) await opened(result.value)
      else toasts.add({ title: result.error })
    } catch { failed() }
    finally { setBusy(false) }
  }
  const label = t('Send Buddy to this Google Meet (Beta)')
  return <button type="button" className="workspace-button cw-invite" disabled={busy} title={label} onClick={start}>
    <Sparkles size={14} />{idle ? label : t('Send Buddy')}
  </button>
}

export async function openBuddyNote(event: { id: string; start: number }, noteId: string | undefined, go: (route: string) => void) {
  if (!noteId) {
    const result = await window.yogurt.meetings.prepare(event.id, event.start)
    if ('error' in result) { failed(); return }
    noteId = result.id
  }
  go('/note/' + noteId)
}

export function CoworkerPanel({ meeting }: { meeting: Meeting }) {
  const gate = useCoworkerAvailability()
  return gate?.enabled && gate.available ? <SessionPanel meeting={meeting} /> : null
}

function SessionPanel({ meeting }: { meeting: Meeting }) {
  const { details } = useNoteCalendar(meeting)
  const event = details?.result.events.find(e => e.id === meeting.eventId || (meeting.eventId && e.aliases?.includes(meeting.eventId)))
  const api = window.yogurt.coworker
  const [session, show] = useState<CoworkerSession | null>()
  const [busy, setBusy] = useState(false)
  const [approvalError, setApprovalError] = useState<{ id: string; message: string }>()
  const [draft, setDraft] = useState('')
  useEffect(() => {
    const ids = [...new Set([meeting.id, meeting.eventId, event?.id].filter((id): id is string => !!id))]
    let revision = 0
    const refresh = async () => {
      const current = ++revision
      try {
        const lists = await Promise.all(ids.map(id => api.listSessions(id)))
        if (lists.some(r => !r.ok)) return
        const latest = lists.flatMap(r => r.ok ? r.value : []).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
        const result = latest && await api.getSession(latest.id)
        if (current === revision) show(result?.ok ? result.value : latest ?? null)
      } catch { /* Keep the last known state until reconnect. */ }
    }
    const off = api.onChange(e => {
      if (e.type === 'coworker.updated' && e.session.meetingId && !ids.includes(e.session.meetingId)) return
      void refresh()
    })
    void refresh()
    return () => { revision++; off() }
  }, [api, meeting.id, meeting.eventId, event?.id])
  if (!session) return session === null && meet(event?.joinUrl) ?
    <div className="cw-card"><SendBuddy idle meetingId={meeting.id} meetUrl={event.joinUrl} title={meeting.title} opened={async s => show(s)} /></div> : null

  const run = async <T,>(request: () => Promise<TeamResult<T>>, done?: (value: T) => void, onError?: (message: string) => void) => {
    setBusy(true)
    try {
      const result = await request()
      if (result.ok) done?.(result.value)
      else if (onError) onError(result.error)
      else toasts.add({ title: result.error })
    } catch {
      if (onError) onError(t("Yogurt couldn't make that change. Try again."))
      else failed()
    }
    finally { setBusy(false) }
  }
  const { id, status, screenSharing, previewUrl, activity, artifacts, pendingApproval } = session
  const awaiting = status === 'awaiting_approval' || !!pendingApproval
  const working = status === 'active' && !awaiting
  const decide = (decision: 'approve' | 'deny') => {
    if (!pendingApproval || busy) return
    setApprovalError(undefined)
    void run(() => api.approve(id, pendingApproval.id, decision), show,
      message => setApprovalError({ id: pendingApproval.id, message }))
  }
  const risks = { low: t('Low risk'), medium: t('Medium risk'), high: t('High risk') }
  const labels = { joining: t('Joining…'), needs_login: t('Sign in required'), awaiting_admit: t('Waiting to be admitted'),
    awaiting_approval: t('Awaiting approval'), paused: t('Paused'),
    active: t('Active in call'), stopping: t('Stopping…'), stopped: t('Stopped'), error: t('Error') }
  const live = status !== 'stopped' && status !== 'error' && status !== 'stopping'
  const desktop = previewUrl && /^https?:\/\//i.test(previewUrl) && <a className="workspace-button" href={previewUrl} target="_blank" rel="noopener noreferrer">
    {status === 'needs_login' ? t('Open Live Desktop') : t('Live Desktop')}</a>
  return <section className="cw-card" aria-label={t('Live Co-Worker Bot')}>
    <div className="cw-row"><Sparkles size={16} /><strong>{t('Live Co-Worker Bot')}</strong><span className="cw-badge">{t('Beta')}</span>
      <span className="cw-status" role="status" data-state={status}>{labels[status]}</span></div>
    {session.error && <p role="alert" className="text-danger">{session.error}</p>}
    {status === 'needs_login' && <div className="cw-row cw-login">{t('Google sign-in needed once on the Co-Worker desktop')}{desktop}</div>}
    {awaiting && <div className="cw-approval">
      {pendingApproval ? <>
        <div className="cw-row">
          <strong>{t('Safety check')}</strong>
          <span className="cw-badge" data-risk={pendingApproval.risk}>{risks[pendingApproval.risk]}</span>
        </div>
        <div className="cw-request" dir="auto">{pendingApproval.action}</div>
        <p dir="auto">{pendingApproval.reason}</p>
        {approvalError?.id === pendingApproval.id && <div className="text-danger" role="alert">{approvalError.message}</div>}
        <div className="cw-row">
          <button type="button" className="workspace-button primary" disabled={busy} onClick={() => decide('approve')}>{t('Approve')}</button>
          <button type="button" className="workspace-button" disabled={busy} onClick={() => decide('deny')}>{t('Deny')}</button>
        </div>
      </> : <p role="status">{t('Waiting for request details…')}</p>}
    </div>}
    {live && <div className="cw-row">
      {working && <button className="workspace-button" disabled={busy} onClick={() => run(() => api.pause(id), show)}><Pause size={13} />{t('Pause')}</button>}
      {status === 'paused' && <button className="workspace-button primary" disabled={busy} onClick={() => run(() => api.resume(id), show)}><Play size={13} />{t('Resume')}</button>}
      <button className="workspace-button" disabled={busy || !working} aria-pressed={screenSharing}
        onClick={() => run(() => api.setScreenShare(id, !screenSharing), show)}>{screenSharing ? t('Stop Sharing') : t('Share Screen')}</button>
      {status !== 'needs_login' && desktop}
      <button className="workspace-button cw-leave" disabled={busy} onClick={() => run(() => api.stopSession(id), show)}>{t('Leave Meeting')}</button>
    </div>}
    {working && <form className="cw-row" onSubmit={e => {
      e.preventDefault()
      if (draft.trim() && !busy) void run(() => api.sendCommand(id, draft.trim()), () => setDraft(''))
    }}>
      <input disabled={busy} value={draft} onChange={e => setDraft(e.target.value)} aria-label={t('Ask Buddy')} placeholder={t('Ask Buddy to research, draft a spec, or build an Excel…')} />
      <button className="workspace-button primary" disabled={busy || !draft.trim()}>{t('Send')}</button>
    </form>}
    {!!activity?.length && <div><strong>{t('Live Activity')}</strong><ul className="cw-feed">{activity.slice(-5).reverse().map(a => <li key={a.id}>{a.text}</li>)}</ul></div>}
    {!!artifacts?.length && <div><strong>{t('Artifacts')}</strong>{artifacts.map(a => <div className="cw-row cw-file" key={a.id}>
      <FileText size={15} /><span>{a.fileName}</span><button className="workspace-button" disabled={busy} onClick={() => run(() => api.saveArtifact(id, a.id, a.fileName))}>{t('Save')}</button>
    </div>)}</div>}
    {(status === 'stopped' || status === 'error') && meet(event?.joinUrl) && <SendBuddy idle meetingId={meeting.id} meetUrl={event.joinUrl} title={meeting.title} opened={async s => show(s)} />}
  </section>
}
