import { TaskActionMenu } from './TaskActionMenu'
import { TaskDetails, UrgencyBadge } from './TaskDetails'
import { EventDetails } from './EventDetails'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { NoteCover } from './NoteCover'
import { Editor } from './Editor'
import { Link, LineCalendar, LineClose, LineContacts, LineNotes, LineOpenExternal, LineTasks, MeetingFile, Mic } from './Icons'
import { InlineError } from './InlineError'
import { LinkedFrom } from './LinkedFrom'
import { TaskCheck, TaskRow, useTaskToggle } from './Tasks'
import { toasts } from './TrashToast'
import { useTaskList } from '../buddyData'
import { dayLabel, noteDateLabel } from '../dates'
import { eventTimeRange } from '../../../shared/dates'
import { isAllDay } from '../../../shared/calendarLayout'
import { usePeek } from '../peek'
import { appUrl, routeOf, type PeekTarget } from '../../../shared/links'
import { initials } from '../../../shared/people'
import { t } from '../../../shared/i18n'
import type { AgendaEvent, MeetingView, NoteView, PersonView } from '../../../shared/types'

/** a read that can fail or find nothing; reads again when the target or the app's data changes */
export function useRead<T>(read: () => Promise<T | undefined>, key: string) {
  const [state, setState] = useState<{ key: string; value?: T; missing?: true; failed?: true }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    const load = () => void read().then(value => { if (active) setState(value === undefined || value === null ? { key, missing: true } : { key, value }) }, () => { if (active) setState(s => s?.key === key && s.value ? s : { key, failed: true }) })
    load()
    const offs = [window.yogurt.meetings.onChange(load), window.yogurt.tasks.onChange(load)]
    return () => { active = false; offs.forEach(off => off()) }
  }, [key, attempt])
  return { ...(state?.key === key ? state : {}), loaded: state?.key === key, retry: () => setAttempt(n => n + 1) }
}

/**
 * Anything linkable, beside the page: a meeting or note (its notes, tasks and what links to it), a task, a person.
 * Read-only, so it never edits a note the page has open too; ↗ opens it in full.
 */
export function Peek({ target, go, close }: { target: PeekTarget; go: (route: string) => void; close: () => void }) {
  const [title, setTitle] = useState('')
  const [openRoute, setOpenRoute] = useState<string>()
  const kindLabel = { meeting: t('Meeting'), note: t('Note'), task: t('Task'), person: t('Person'), event: t('Event') }[target.kind]
  const Icon = { meeting: MeetingFile, note: LineNotes, task: LineTasks, person: LineContacts, event: LineCalendar }[target.kind]
  const copyLink = () => {
    if (target.kind === 'task' || target.kind === 'event') return
    void navigator.clipboard.writeText(appUrl(target)).then(() => toasts.add({ title: t('Link copied'), data: { testId: 'peek-link-copied' } }), () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))
  }
  const full = openRoute ?? (target.kind === 'task' ? undefined : target.kind === 'event' ? target.event.note && `/note/${target.event.note.id}` : routeOf(target))
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  // Escape closes the peek, unless it is closing a menu or dialog opened from inside it first
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return
    e.preventDefault()
    close()
  }
  return <section className="peek" data-testid="peek" data-kind={target.kind} aria-labelledby="peek-title" onKeyDown={onKeyDown}>
    <header className="peek-head">
      {target.kind === 'note' && <NoteCover id={target.id} />}
      <span className="peek-kind"><Icon size={14} aria-hidden="true" />{kindLabel}</span>
      <span className="peek-actions">
        {full && <button type="button" className="ghost-btn workspace-icon" data-testid="peek-open" aria-label={t('Open in full')} title={t('Open in full')} onClick={() => { close(); go(full) }}><LineOpenExternal size={15} aria-hidden="true" /></button>}
        {target.kind !== 'task' && target.kind !== 'event' && <button type="button" className="ghost-btn workspace-icon" data-testid="peek-copy-link" aria-label={t('Copy link')} title={t('Copy link')} onClick={copyLink}><Link size={15} aria-hidden="true" /></button>}
        <button type="button" className="ghost-btn workspace-icon" data-testid="peek-close" aria-label={t('Close preview')} title={t('Close preview')} onClick={close}><LineClose size={15} aria-hidden="true" /></button>
      </span>
    </header>
    <h2 id="peek-title" ref={heading} tabIndex={-1} className="peek-title" data-testid="peek-title">{title}</h2>
    <div className="peek-scroll" tabIndex={-1}>
      {target.kind === 'person' ? <PersonPeek email={target.id} setTitle={setTitle} go={go} />
        : target.kind === 'task' ? <TaskPeek id={target.id} setTitle={setTitle} setOpenRoute={setOpenRoute} go={route => { close(); go(route) }} />
        : target.kind === 'event' ? <EventPeek event={target.event} setTitle={setTitle} go={go} close={close} />
        : <MeetingPeek id={target.id} setTitle={setTitle} go={go} />}
    </div>
  </section>
}

/** A calendar event: when, which calendar, who; Record while it is still today, else Prepare (or Open, once it has notes) */
export function EventPeek({ event, setTitle, go, close }: { event: AgendaEvent; setTitle: (s: string) => void; go: (route: string) => void; close: () => void }) {
  const day = new Date(event.start)
  const key = [day.getFullYear(), String(day.getMonth()+1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('-')
  const brief = useRead(() => window.yogurt.tasks.todayBrief(key), key).value
  const past = brief?.pastByAttendee[event.id] ?? []
  const related = brief?.openTasks.filter(task => task.meetingId && (task.meetingId === event.note?.id || past.some(p => p.meetingId === task.meetingId))) ?? []
  const toggles = useTaskToggle()
  const [busy, setBusy] = useState(false)
  useEffect(() => setTitle(event.title || t('Meeting')), [event.title])
  const now = Date.now()
  const note = event.note && event.note.state !== 'prepared' ? event.note : undefined
  const recordable = !note && !isAllDay(event) && event.end > now && new Date(event.start).toDateString() === new Date(now).toDateString()
  const failed = (gone = false) => toasts.add({ id: 'peek-event-message', data: { testId: 'peek-event-message' }, title: gone ? t('That meeting is no longer on your calendar.') : t("Yogurt couldn't start the notes. Try again in a moment.") })
  const run = async (what: 'record' | 'prepare') => {
    if (busy) return
    setBusy(true)
    try {
      const r = what === 'record' ? await window.yogurt.meetings.start(event.id) : await window.yogurt.meetings.prepare(event.id, event.start)
      if ('error' in r) { failed(r.error === 'gone'); return }
      close()
      // another recording runs: the app opened that one instead; this event got no note
      if ('alreadyRecording' in r && r.alreadyRecording) { toasts.add({ id: 'peek-event-message', data: { testId: 'peek-event-message' }, title: t('Stop the recording first, then try again.') }); return }
      go(`/note/${r.id}`)
    } catch { failed() } finally { setBusy(false) }
  }
  return <>
    <div className="peek-meta">
      <span className="buddy-chip quiet" data-testid="peek-event-time">{dayLabel(event.start, { weekday: true })} · {eventTimeRange(event.start, event.end)}</span>
    </div>
    <EventDetails event={event} />
    <div className="peek-event-actions">
      {note ? <button type="button" className="workspace-button primary" data-testid="peek-event-open" onClick={() => { close(); go(`/note/${note.id}`) }}>{t('Open')}</button> : <>
        {recordable && <button type="button" className="workspace-button primary" data-testid="peek-event-record" disabled={busy} onClick={() => void run('record')}><Mic size={14} aria-hidden="true" />{t('Record')}</button>}
        <button type="button" className={`workspace-button ${recordable ? '' : 'primary'}`} data-testid="peek-event-prepare" disabled={busy} onClick={() => void run('prepare')}>{event.note ? t('Open') : t('Prepare note')}</button>
      </>}
    </div>
    {past.length > 0 && <section><h3 className="linked-from-head">{t('Earlier with these people')}</h3>
      {past.map(p => <button key={p.meetingId} className="linked-from-row" onClick={() => { close(); go(`/note/${p.meetingId}`) }}>
        <MeetingFile size={15} aria-hidden="true" /><span className="linked-from-title">{p.title || t('Meeting')}</span><time>{noteDateLabel(p.startedAt)}</time>
      </button>)}</section>}
    {related.length > 0 && <section><h3 className="linked-from-head">{t('Still open with them')}</h3>
      <ul className="rail-tasks">{related.map(task => <TaskRow key={task.id} task={task} done={toggles.doneOf(task)} go={go} onToggle={toggles.toggle} />)}</ul></section>}
  </>
}

const Missing = () => <p className="rail-empty" data-testid="peek-missing">{t('This is no longer here. It may be in the Trash.')}</p>

function MeetingPeek({ id, setTitle, go }: { id: string; setTitle: (s: string) => void; go: (route: string) => void }) {
  const peek = usePeek()
  const read = useRead(() => Promise.all([window.yogurt.meetings.get(id), window.yogurt.notes.get(id)]).then(([m, n]) => m && !m.trashedAt ? { m, n } as { m: MeetingView; n: NoteView } : undefined), id)
  const [tab, setTab] = useState<'notes' | 'tasks' | 'linked'>('notes')
  const tasks = useTaskList({ meetingId: id })
  useEffect(() => setTitle(read.value?.m.title ?? ''), [read.value?.m.title])
  if (!read.loaded) return <div aria-hidden="true"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>
  if (read.failed) return <InlineError testId="peek-read-error" retry={read.retry} />
  if (!read.value) return <Missing />
  const { m, n } = read.value
  const notes = n.enhanced?.trim() ? n.enhanced : n.mine
  const tabs = [['notes', t('Notes')], ['tasks', t('Tasks')], ['linked', t('Linked')]] as const
  return <>
    <div className="peek-meta">
      <span className="buddy-chip quiet"><time dateTime={new Date(m.startedAt).toISOString()}>{noteDateLabel(m.startedAt)}</time></span>
      {m.attendees.filter(p => p.name.trim() || p.email).map((p, i) => p.email
        ? <button key={i} type="button" className="buddy-chip quiet" data-testid="peek-person" onClick={() => peek({ kind: 'person', id: p.email! })}>{p.name || p.email}</button>
        : <span key={i} className="buddy-chip quiet">{p.name}</span>)}
    </div>
    <div role="tablist" className="peek-tabs" aria-label={t('Preview')}>
      {tabs.map(([key, label]) => <button key={key} type="button" role="tab" data-testid={`peek-tab-${key}`} aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>)}
    </div>
    <div role="tabpanel" className="peek-panel">
      {tab === 'notes' ? notes.trim() ? <Editor key={id} testId="peek-notes" label={t('Notes')} markdown={notes} editable={false} className="peek-prose" /> : <p className="rail-empty">{t('No notes yet')}</p>
        : tab === 'tasks' ? !tasks.tasks?.length ? <p className="rail-empty">{t('No tasks from this one.')}</p>
          : <ul className="rail-tasks">{tasks.tasks.map(task => <TaskRow key={task.id} task={task} done={tasks.isDone(task)} go={go} onToggle={tasks.toggle} showMeeting={false} />)}</ul>
        : <LinkedFrom kind="meeting" id={id} heading={false} empty={t('Nothing links here yet. Type @ in a note to link it.')} />}
    </div>
  </>
}

export function TaskPeek({ id, setTitle, setOpenRoute, go }: { id: string; setTitle: (s: string) => void; setOpenRoute: (r: string | undefined) => void; go: (route: string) => void }) {
  const list = useTaskList()
  const task = list.tasks?.find(x => x.id === id)
  useEffect(() => { setTitle(task?.text ?? ''); setOpenRoute(task?.meetingId ? `/note/${task.meetingId}` : '/timeline') }, [task?.text, task?.meetingId])
  if (list.failed && !list.tasks) return <InlineError testId="peek-read-error" retry={list.reload} />
  if (!list.tasks) return <div aria-hidden="true"><div className="buddy-skeleton" /></div>
  if (!task) return <Missing />
  return <>
    <div className="flex items-center gap-2">
      <TaskCheck checked={list.isDone(task)} priority={task.priority ?? 0} onChange={done => list.toggle(task, done)}
        label={list.isDone(task) ? t('Mark “{task}” as open', { task: task.text }) : t('Mark “{task}” as done', { task: task.text })} />
      <span className="text-sm">{list.isDone(task) ? t('Done') : t('Open')}</span>
      <UrgencyBadge task={task} />
      <div className="ms-auto"><TaskActionMenu task={task} go={go} /></div>
    </div>
    <TaskDetails key={id} task={task} go={go} />
    {task.body?.trim() && <Editor key={id} testId="peek-task-body" label={t('Description')} markdown={task.body} editable={false} className="peek-prose" />}
  </>
}

function PersonPeek({ email, setTitle, go }: { email: string; setTitle: (s: string) => void; go: (route: string) => void }) {
  const read = useRead<PersonView>(() => window.yogurt.people.get(email), email)
  useEffect(() => setTitle(read.value?.name ?? email), [read.value?.name])
  if (!read.loaded) return <div aria-hidden="true"><div className="buddy-skeleton" /></div>
  if (read.failed) return <InlineError testId="peek-read-error" retry={read.retry} />
  if (!read.value) return <Missing />
  return <PersonDetails person={read.value} go={go} compact />
}

/** A person's meetings, open tasks and what mentions them: the person page and its peek */
export function PersonDetails({ person, go, compact = false }: { person: PersonView; go: (route: string) => void; compact?: boolean }) {
  const peek = usePeek()
  const toggles = useTaskToggle()
  const tasks = person.tasks
  const company = person.company ?? person.domain
  return <div className="person-details" data-compact={compact}>
    {compact && <div className="person-id">
      <span className="person-avatar" aria-hidden="true">{initials(person.name)}</span>
      <span><strong>{person.email}</strong>{(company || person.role) && <span>{[person.role, company].filter(Boolean).join(' · ')}</span>}</span>
    </div>}
    <section aria-labelledby={`person-meetings-${compact}`}>
      <h3 id={`person-meetings-${compact}`} className="linked-from-head">{t('Meetings together')}</h3>
      {!person.meetings.length ? <p className="rail-empty">{t('No meetings together yet.')}</p>
        : <ul>{person.meetings.map(m => <li key={m.id}>
          <button type="button" className="linked-from-row" data-testid="person-meeting" onClick={() => peek({ kind: m.kind === 'note' ? 'note' : 'meeting', id: m.id })}>
            <MeetingFile size={15} aria-hidden="true" /><span className="linked-from-title">{m.title}</span>
            <time dateTime={new Date(m.startedAt).toISOString()}>{noteDateLabel(m.startedAt)}</time>
          </button>
        </li>)}</ul>}
    </section>
    <section aria-labelledby={`person-tasks-${compact}`}>
      <h3 id={`person-tasks-${compact}`} className="linked-from-head">{t('Open tasks')}</h3>
      {!tasks.length ? <p className="rail-empty">{t('No open tasks with them.')}</p>
        : <ul className="rail-tasks" data-testid="person-tasks">{tasks.map(task => <TaskRow key={task.id} task={task} done={toggles.doneOf(task)} go={go} onToggle={(task, done) => void toggles.toggle(task, done)} />)}</ul>}
    </section>
    <LinkedFrom kind="person" id={person.email} />
  </div>
}
