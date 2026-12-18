import { SendBuddy, openBuddyNote } from '../components/CoworkerPanel'
import { Menu } from '@base-ui/react/menu'
import { createPortal } from 'react-dom'
import { FavoriteToggle } from '../screens/Favorites'
import { CalendarDays, Check, Ellipsis, Lock, Mail, Plus, Copy } from './Icons'
import { TaskActionMenu } from './TaskActionMenu'
import { TaskDetails, UrgencyBadge } from './TaskDetails'
import { editableEvent, updateEvent } from './calendar/eventEdit'
import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react'
import { NoteCover } from './NoteCover'
import { Editor } from './Editor'
import { Link, LineCalendar, LineClose, LineContacts, LineNotes, LineOpenExternal, LineTasks, MeetingFile, MapPin, Pencil } from './Icons'
import { InlineError } from './InlineError'
import { LinkedFrom } from './LinkedFrom'
import { TaskChips, FolderPills, TaskCheck, TaskRow, useTaskToggle } from './Tasks'
import { toasts } from './TrashToast'
import { useTaskList } from '../buddyData'
import { noteDateLabel } from '../dates'
import { eventTimeRange } from '../../../shared/dates'
import { usePeek } from '../peek'
import { appUrl, routeOf, type PeekTarget } from '../../../shared/links'
import { initials } from '../../../shared/people'
import { language, t } from '../../../shared/i18n'
import type { Backlink, EventAttendee, AgendaEvent, MeetingView, NoteView, PersonView } from '../../../shared/types'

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
  const [starSlot, setStarSlot] = useState<HTMLSpanElement | null>(null)
  const [checkSlot, setCheckSlot] = useState<HTMLSpanElement | null>(null)
  const [menuSlot, setMenuSlot] = useState<HTMLSpanElement | null>(null)
  const [title, setTitle] = useState('')
  const [openRoute, setOpenRoute] = useState<string>()
  const kindLabel = { meeting: t('Meeting'), note: t('Note'), task: t('Task'), person: t('Person'), event: t('Event') }[target.kind]
  const Icon = { meeting: MeetingFile, note: LineNotes, task: LineTasks, person: LineContacts, event: LineCalendar }[target.kind]
  const copyLink = () => {
    if (target.kind === 'task' || target.kind === 'event') return
    void navigator.clipboard.writeText(appUrl(target)).then(() => toasts.add({ title: t('Link copied'), data: { testId: 'peek-link-copied' } }), () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }))
  }
  const full = openRoute ?? (target.kind === 'task' ? undefined : target.kind === 'event' ? target.event.note ? `/note/${target.event.note.id}` : '/calendar' : routeOf(target))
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
      {target.kind === 'task' ? <span ref={setCheckSlot} /> : target.kind === 'event' ? <i className="peek-dot" style={{ background: target.event.calendarColor || target.event.calendar?.color || 'var(--muted)' }} /> :
        target.kind !== 'note' && <span className="peek-kind"><Icon size={14} aria-hidden="true" />{kindLabel}</span>}
      <span className="peek-actions">
        {target.kind === 'person' && <span ref={setStarSlot} />}
        {full && <button type="button" className="ghost-btn workspace-icon" data-testid="peek-open" aria-label={t('Open in full')} title={t('Open in full')} onClick={() => { close(); go(full) }}><LineOpenExternal size={15} aria-hidden="true" /></button>}
        {target.kind === 'task' ? <span ref={setMenuSlot} /> : <Menu.Root modal={false}>
          <Menu.Trigger className="ghost-btn workspace-icon" aria-label={t('More')}><Ellipsis /></Menu.Trigger>
          <Menu.Portal><Menu.Positioner align="end" sideOffset={6} className="ask-menu-positioner">
            <Menu.Popup className="menu-entry ask-actions-menu buddy-menu">
              {target.kind === 'event' ? <Menu.Item onClick={() => void navigator.clipboard.writeText([title, eventTimeRange(target.event.start, target.event.end), target.event.joinUrl].filter(Boolean).join('\n'))}><Copy />{t('Copy')}</Menu.Item>
                : <Menu.Item data-testid="peek-copy-link" onClick={copyLink}><Link />{t('Copy link')}</Menu.Item>}
            </Menu.Popup>
          </Menu.Positioner></Menu.Portal>
        </Menu.Root>}
        <button type="button" className="ghost-btn workspace-icon" data-testid="peek-close" aria-label={t('Close preview')} title={t('Close preview')} onClick={close}><LineClose size={15} aria-hidden="true" /></button>
      </span>
    </header>
    {target.kind === 'note' && <LineNotes size={26} className="note-mark" />}
    <h2 id="peek-title"  ref={heading} tabIndex={-1} className="peek-title" data-testid="peek-title">{title}</h2>
    <div className="peek-scroll" tabIndex={-1}>
      {target.kind === 'person' ? <PersonPeek key={target.id} starSlot={starSlot} email={target.id} setTitle={setTitle} go={go} />
        : target.kind === 'task' ? <TaskPeek checkSlot={checkSlot} menuSlot={menuSlot} id={target.id} setTitle={setTitle} setOpenRoute={setOpenRoute} go={route => { close(); go(route) }} />
        : target.kind === 'event' ? <EventPeek key={target.event.id} event={target.event} setTitle={setTitle} go={go} close={close} />
        : <MeetingPeek note={target.kind === 'note'} id={target.id} setTitle={setTitle} go={go} />}
    </div>
  </section>
}

const localDate = (at: number) => {
  const d = new Date(at)
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}

export function EventPeek({ event: original, setTitle, go, close, standalone }: { event: AgendaEvent; setTitle: (s: string) => void; go: (route: string) => void; close: () => void; standalone?: boolean }) {
  const [saved, setSaved] = useState<AgendaEvent>()
  const event = saved ?? original
  const [editing, edit] = useState(false)
  const [error, setError] = useState('')
  const peek = usePeek()
  const key = localDate(event.start)
  const endDate = localDate(event.end)
  const venue = event.location?.trim()
  const physical = venue && !/(?:[a-z][\w+.-]*:\/\/|www\.|\b[\w.-]+\.[a-z]{2,}(?:\/|$)|^(?:mailto:|tel:|zoom$|online$|microsoft teams$|google meet$))/i.test(venue)
  const join = event.joinUrl && /^https?:\/\//i.test(event.joinUrl) ? event.joinUrl : undefined
  const calendar = event.calendarName || event.calendar?.name
  const [expanded, expand] = useState(false)
  const [locationFocus, focusLocation] = useState(false)
  const status = { accepted: t('Going'), tentative: t('Maybe'), declined: t('Declined'), needsAction: t('Invited') }
  const people: EventAttendee[] = event.attendees.filter(p => p.name.trim() || p.email)
  const brief = useRead(() => window.yogurt.tasks.todayBrief(key), key).value
  const past = brief?.pastByAttendee[event.id] ?? []
  const related = brief?.openTasks.filter(task => task.meetingId && (task.meetingId === event.note?.id || past.some(p => p.meetingId === task.meetingId))) ?? []
  const toggles = useTaskToggle()
  const [busy, setBusy] = useState(false)
  useEffect(() => setTitle(event.title || t('Meeting')), [event.title])
  const prepare = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.yogurt.meetings.prepare(event.id, event.start)
      if ('error' in result) {
        setError(result.error === 'gone' ? t('That meeting is no longer on your calendar.') : t("Yogurt couldn't start the notes. Try again in a moment."))
        return
      }
      close()
      go('/note/' + result.id)
    } catch { setError(t("Yogurt couldn't start the notes. Try again in a moment.")) }
    finally { setBusy(false) }
  }
  const save = async (data: FormData) => {
    if (busy || !editableEvent(event)) return
    const field = (name: string) => String(data.get(name) ?? '').trim()
    const title = field('title'), location = field('location')
    const start = new Date(field('date') + 'T' + field('start')).getTime()
    const end = new Date((field('endDate') || field('date')) + 'T' + field('end')).getTime()
    if (!title || !(end > start)) { setError(t('Enter a title and an end time after the start.')); return }
    setBusy(true)
    const patch = { title, location, start, end }
    try {
      const result = await updateEvent(event.id, patch)
      if (!result.ok) { setError(result.error || t("Yogurt couldn't make that change. Try again.")); return }
      setSaved({ ...event, ...patch })
      edit(false)
      setError('')
    } catch { setError(t("Yogurt couldn't make that change. Try again.")) }
    finally { setBusy(false) }
  }
  if (editing) return <form className="event-edit" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)) }}>
    <label>{t('Title')}<input autoFocus={!locationFocus} required name="title" defaultValue={event.title} /></label>
    <label>{t('Date')}<input required type="date" name="date" defaultValue={key} /></label>
    {key !== endDate && <label>{t('End date')}<input required type="date" name="endDate" defaultValue={endDate} /></label>}
    <div className="event-times">{(['start', 'end'] as const).map(k => <label key={k}>{k === 'start' ? t('Start time') : t('End time')}
      <input required type="time" name={k} defaultValue={new Date(event[k]).toTimeString().slice(0,5)} /></label>)}</div>
    <label>{t('Location')}<input autoFocus={locationFocus} name="location" defaultValue={event.location ?? ''} /></label>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="peek-event-actions">
      <button className="workspace-button primary" disabled={busy}>{t('Save')}</button>
      <button type="button" className="workspace-button" disabled={busy} onClick={() => { edit(false); setError('') }}>{t('Cancel')}</button>
    </div>
  </form>
  return <>
    {standalone && <h3>{event.title || t('Meeting')}</h3>}
    {!editableEvent(event) && !event.isOrganizer && <p className="invite-lock"><Lock size={14} />{t('Only the organizer can move or rename this invitation.')}</p>}
    <div className="peek-meta event-info">
      <time className="buddy-chip neutral" data-testid="peek-event-time"><CalendarDays size={14} />{new Date(event.start).toLocaleDateString(language(), { weekday: 'short', month: 'short', day: 'numeric' })} · {eventTimeRange(event.start, event.end)}</time>
      {calendar && <div className="buddy-chip neutral"><i className="cal-dot" style={{ background: event.calendarColor || event.calendar?.color || 'var(--muted)' }} />{calendar}</div>}
      {event.selfStatus && <span className="buddy-chip neutral"><Mail size={14} />{status[event.selfStatus]}</span>}
      {editableEvent(event) && !event.location && <button className="buddy-chip dashed" onClick={() => { focusLocation(true); edit(true) }}><MapPin size={14} />{t('Add location')}</button>}
    </div>
    <div className="peek-event-actions">
      {join && <a className="workspace-button primary" href={join} target="_blank" rel="noopener noreferrer">{t('Join meeting')}</a>}
      {event && join && <SendBuddy meetingId={event.note?.id ?? event.id} meetUrl={join} title={event.title}
        opened={() => openBuddyNote(event, event.note?.id, route => { close(); go(route) })} />}
      <button type="button" className={join ? 'workspace-button' : 'workspace-button primary'} data-testid={event.note ? 'peek-event-open' : 'peek-event-prepare'} disabled={busy}
        onClick={() => { if (event.note) { close(); go('/note/' + event.note.id) } else void prepare() }}>{event.note ? t('Open') : t('Prepare note')}</button>
      {editableEvent(event) && <button className="ghost-btn workspace-icon" aria-label={t('Edit')} disabled={busy} onClick={() => { focusLocation(false); edit(true); setError('') }}><Pencil size={15} /></button>}
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {physical ? <section className="venue-card">
      <span className="venue-pin"><MapPin size={22} /></span>
      <div><strong>{t('Location')}</strong><p>{venue}</p></div>
      <a className="workspace-button" target="_blank" rel="noopener noreferrer" href={'https://maps.apple.com/?q=' + encodeURIComponent(venue)}>{t('Map')}<LineOpenExternal size={13} /></a>
    </section> : venue && venue !== join && <div className="event-place"><MapPin />{venue}</div>}
    {!!people.length && <section className="event-people">
      <h3>{t('Guests')}<small>{t('{going} going · {invited} invited', { going: people.filter(p => p.status === 'accepted').length, invited: people.length })}</small></h3>
      {people.slice(0, expanded ? people.length : 5).map((p, i) => <button key={i} type="button" disabled={!p.email} data-testid="peek-person" onClick={() => p.email && peek({ kind: 'person', id: p.email })}>
        <span aria-hidden="true" style={{ background: `hsl(${(i * 73 + 218) % 360} 66% 87%)` }}>{initials(p.name || p.email || '')}{p.status === 'accepted' && <Check size={13} strokeWidth={3} />}</span>
        <bdi>{p.name || p.email}<small>{[p.self && t('You'), p.organizer && t('Organizer')].filter(Boolean).join(' · ') || (p.name && p.email)}</small></bdi>
        <small>{status[p.status ?? 'needsAction']}</small>
      </button>)}
      {people.length > 5 && <button className="guest-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>{expanded ? t('Show less') : t('Show {n} more', { n: people.length - 5 })}</button>}
    </section>}
    {past.length > 0 && <section><h3 className="linked-from-head">{t('Earlier with these people')}</h3>
      {past.map(p => <button key={p.meetingId} className="linked-from-row" onClick={() => { close(); go(`/note/${p.meetingId}`) }}>
        <MeetingFile size={15} aria-hidden="true" /><span className="linked-from-title">{p.title || t('Meeting')}</span><time>{noteDateLabel(p.startedAt)}</time>
      </button>)}</section>}
    {related.length > 0 && <section><h3 className="linked-from-head">{t('Still open with them')}</h3>
      <ul className="rail-tasks">{related.map(task => <TaskRow key={task.id} task={task} done={toggles.doneOf(task)} go={go} onToggle={toggles.toggle} />)}</ul></section>}
  </>
}

const Missing = () => <p className="rail-empty" data-testid="peek-missing">{t('This is no longer here. It may be in the Trash.')}</p>

function MeetingPeek({ note, id, setTitle, go }: { note: boolean; id: string; setTitle: (s: string) => void; go: (route: string) => void }) {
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
  const tabs = [['notes', note ? t('Note') : t('Notes')], ['tasks', t('Tasks')], ['linked', note ? t('Events') : t('Linked')]] as const
  return <>
    <div className="peek-meta">
      {note && <><FavoriteToggle kind="meeting" id={id} on={m.favoritedAt != null} onChange={read.retry} /><FolderPills id={id} fallback={false} /></>}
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
        : note ? !m.eventId ? <p className="rail-empty">{t('No events')}</p> : <button className="linked-from-row" onClick={() => go('/note/' + id)}><CalendarDays />{m.eventTitle || m.title}<time>{noteDateLabel(m.eventStartedAt ?? m.startedAt)}</time></button>
        : <LinkedFrom kind="meeting"  id={id} heading={false} empty={t('Nothing links here yet. Type @ in a note to link it.')} />}
    </div>
    {note && tab === 'notes' && <LinkedFrom kind="meeting" id={id} />}
  </>
}

export function TaskPeek({ checkSlot, menuSlot, id, setTitle, setOpenRoute, go }: { checkSlot?: HTMLElement | null; menuSlot?: HTMLElement | null; id: string; setTitle: (s: string) => void; setOpenRoute: (r: string | undefined) => void; go: (route: string) => void }) {
  const subtask = useRef<HTMLInputElement>(null)
  const list = useTaskList()
  const task = list.tasks?.find(x => x.id === id)
  useEffect(() => { setTitle(task?.text ?? ''); setOpenRoute(task?.meetingId ? `/note/${task.meetingId}` : '/timeline') }, [task?.text, task?.meetingId])
  if (list.failed && !list.tasks) return <InlineError testId="peek-read-error" retry={list.reload} />
  if (!list.tasks) return <div aria-hidden="true"><div className="buddy-skeleton" /></div>
  if (!task) return <Missing />
  const check = <TaskCheck checked={list.isDone(task)} priority={task.priority ?? 0} onChange={done => list.toggle(task, done)}
    label={list.isDone(task) ? t('Mark “{task}” as open', { task: task.text }) : t('Mark “{task}” as done', { task: task.text })} />
  const menu = <TaskActionMenu task={task} go={go} />
  return <>
    <div className="peek-meta">
      {checkSlot ? createPortal(check, checkSlot) : check}
      <TaskChips task={task} set />
      <FolderPills id={task.meetingId} />
      <UrgencyBadge task={task} />
      <button className="buddy-chip dashed" aria-label={t('Add subtask')} onClick={() => subtask.current?.focus()}><Plus size={14} /></button>
      {menuSlot ? createPortal(menu, menuSlot) : menu}
    </div>
    {task.body?.trim() && <Editor key={id} testId="peek-task-body" label={t('Description')} markdown={task.body} editable={false} className="peek-prose" />}
    <TaskDetails key={id} task={task} go={go} subtaskRef={subtask} />
  </>
}

function PersonPeek({ starSlot, email, setTitle, go }: { starSlot: HTMLElement | null; email: string; setTitle: (s: string) => void; go: (route: string) => void }) {
  const read = useRead<PersonView>(() => window.yogurt.people.get(email), email)
  useEffect(() => setTitle(read.value?.name ?? email), [read.value?.name])
  if (!read.loaded) return <div aria-hidden="true"><div className="buddy-skeleton" /></div>
  if (read.failed) return <InlineError testId="peek-read-error" retry={read.retry} />
  if (!read.value) return <Missing />
  return <PersonDetails person={read.value} go={go} compact refresh={read.retry} starSlot={starSlot} />
}

/** A person's meetings, open tasks and what mentions them: the person page and its peek */
export function PersonDetails({ person, go, compact = false, children, refresh, starSlot }: {
  person: PersonView; go: (route: string) => void; compact?: boolean; children?: ReactNode; refresh(): void; starSlot?: HTMLElement | null
}) {
  const peek = usePeek()
  const toggles = useTaskToggle()
  const [tab, setTab] = useState('contact')
  const tasks = person.tasks
  const company = [person.role, person.company || person.domain].filter(Boolean).join(' · ')
  const [mentions, setMentions] = useState<Backlink[]>([])
  const notes = [...new Map([...person.meetings, ...mentions].filter(m => m.kind !== 'meeting').map(m => [m.id, m])).values()]
  const events = person.meetings.filter(m => m.kind === 'meeting')
  const items = tab === 'notes' ? notes : events
  const tabs = [['contact', t('Contact')], ['tasks', t('Tasks')], ['events', t('Events')], ['notes', t('Notes')]]
  const star = <FavoriteToggle kind="person" id={person.email} on={person.favoritedAt != null} onChange={refresh} testId="person-favorite" />
  return <div className="person-details" data-compact={compact}>
    <header className="contact-header">
      <span className="person-avatar large" aria-hidden="true">{initials(person.name)}</span>
      <h1 data-testid="person-name">{person.name}</h1>
      {compact ? starSlot && createPortal(star, starSlot) : <div className="peek-actions">{star}
        <Menu.Root modal={false}>
          <Menu.Trigger className="ghost-btn workspace-icon" aria-label={t('More')}><Ellipsis /></Menu.Trigger>
          <Menu.Portal><Menu.Positioner align="end" sideOffset={6} className="ask-menu-positioner">
            <Menu.Popup className="menu-entry ask-actions-menu buddy-menu">
              <Menu.Item onClick={() => void navigator.clipboard.writeText(appUrl({ kind: 'person', id: person.email }))}><Link />{t('Copy link')}</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner></Menu.Portal>
        </Menu.Root>
      </div>}
    </header>
    <div className="contact-links">
      {company && <span className="buddy-chip neutral">{company}</span>}
      <a className="buddy-chip neutral" href={'mailto:' + person.email} onClick={e => {
        e.preventDefault()
        void window.yogurt.otter.openDraft({ to: person.email, subject: '', body: '' })
      }}><Mail size={14} />{person.email}</a>
      {person.phone && <span className="buddy-chip neutral">{person.phone}</span>}
      <button className="buddy-chip neutral" onClick={() => setTab('events')}><CalendarDays size={14} />{t('{count} events', { count: events.length })}</button>
      <button className="buddy-chip neutral" onClick={() => setTab('notes')}><LineNotes size={14} />{notes.length} {notes.length === 1 ? t('Note') : t('Notes')}</button>
    </div>
    <div className="roll-tabs contact-tabs" role="tablist" aria-label={person.name}>
      {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} data-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
    </div>
    <div role="tabpanel" hidden={tab !== 'contact'}>
      {children ?? (person.notes && <p className="contact-notes">{person.notes}</p>)}
      <LinkedFrom kind="person" id={person.email} onRead={setMentions} />
    </div>
    {(tab === 'events' || tab === 'notes') &&
    <section aria-labelledby={`person-meetings-${compact}`}>
      <h3 id={`person-meetings-${compact}`} className="linked-from-head">{tab === 'notes' ? t('Notes') : t('Meetings together')}</h3>
      {!items.length ? <p className="rail-empty">{tab === 'notes' ? t('No notes') : t('No meetings together yet.')}</p>
        : <ul>{items.map(m => <li key={m.id}>
          <button type="button" className="linked-from-row" data-testid="person-meeting" onClick={() => peek({ kind: m.kind === 'meeting' ? 'meeting' : 'note', id: m.id })}>
            {tab === 'notes' ? <LineNotes size={15} /> : <MeetingFile size={15} />}<span className="linked-from-title">{m.title || t('Untitled')}</span>
            <time dateTime={new Date(m.startedAt).toISOString()}>{noteDateLabel(m.startedAt)}</time>
          </button>
        </li>)}</ul>}
    </section>}
    {tab === 'tasks' && <section aria-labelledby={`person-tasks-${compact}`}>
      <h3 id={`person-tasks-${compact}`} className="linked-from-head">{t('Open tasks')}</h3>
      {!tasks.length ? <p className="rail-empty">{t('No open tasks with them.')}</p>
        : <ul className="rail-tasks" data-testid="person-tasks">{tasks.map(task => <TaskRow key={task.id} task={task} done={toggles.doneOf(task)} go={go} onToggle={(task, done) => void toggles.toggle(task, done)} />)}</ul>}
    </section>}
  </div>
}
