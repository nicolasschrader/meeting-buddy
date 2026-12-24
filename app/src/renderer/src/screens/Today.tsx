import { LiveEvent, LiveIndex } from '../liveChat/context'
import { meetingPlace } from '../onlineMeeting'
import { LineToday as HeadingIcon } from '../components/Icons'
import { computeDayTimeStats } from '../../../shared/dayTimeStats'
import { isAllDay } from '../../../shared/calendarLayout'
import type { WeatherNow } from '../../../shared/types'
import { Cloud, Sun, Clock, FreeTime, Navigation, LineTasks } from '../components/Icons'
import { parsePerson } from '../components/People'
import { usePeek } from '../peek'
import { searchPersonKey, uniqueSearchPeople } from '../../../shared/searchPeople'
import { CalendarPicker } from '../components/calendar/CalendarPicker'
import { RecordingLeaseBanner } from '../components/RecordingLeaseBanner'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { AnimatePresence, motion as m } from 'motion/react'
import { Popover } from '@base-ui/react/popover'
import { CalendarDays, Copy, Link, MapPin, Video, Check, ChevronDown, ChevronLeft, ChevronRight, ListChecks, Plus } from '../components/Icons'
import { FolderGlyph } from '../components/FolderAppearance'
import { InlineError } from '../components/InlineError'
import { RolloverCard } from '../components/RolloverCard'
import { DayNote } from '../components/DayNote'
import { QuickAddTask, TaskRow, thumbSpring, useTaskToggle } from '../components/Tasks'
import { toasts } from '../components/TrashToast'
import { itemsOf, type DayItem } from '../buddyData'
import { timeOf, noteDateLabel, useDay } from '../dates'
import { tx } from '../i18n'
import { motion as tokens, useReducedMotion } from '../motion'
import { language, t } from '../../../shared/i18n'
import { initials } from '../../../shared/people'
import type { Folder, MeetingTask, TodayBrief } from '../../../shared/types'

const DAY = 86_400_000
const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** the local day as the app reads it back: 2026-12-12 (an ISO string would be the day before, east of Greenwich) */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** the week's first day where the interface's language is spoken; Monday when the browser can't say */
function weekStart(d: Date): Date {
  let first = 1
  try {
    const locale = new Intl.Locale(language()) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } }
    first = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1
  } catch { /* Monday */ }
  return addDays(d, -((d.getDay() - (first % 7) + 7) % 7))
}

type Item = DayItem
/** the strip shows two weeks at a time */
const STRIP_DAYS = 14

/** Today: the day at a glance, its meetings with a brief for each and the tasks due, then the day's own note. */
export function Today({ go }: { go: (route: string) => void }) {
  const reduced = useReducedMotion()
  const todayKey = ymd(new Date(useDay()))
  const [date, setDate] = useState(() => dayOf(new Date()))
  const key = ymd(date)
  const isToday = key === todayKey
  // two weeks from the start of a week; the strip moves on only when the day picked leaves it
  const anchor = useRef(weekStart(date))
  if (date < anchor.current || date >= addDays(anchor.current, STRIP_DAYS)) anchor.current = weekStart(date)
  const stripKey0 = ymd(anchor.current)
  const days = useMemo(() => Array.from({ length: STRIP_DAYS }, (_, i) => addDays(anchor.current, i)), [stripKey0])
  /** the days of the strip that have a meeting: on the calendar, or recorded */
  const [busyDays, setBusyDays] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    let active = true
    const read = () => void Promise.all([
      window.yogurt.meetings.cards({ limit: 100 }).catch(() => []),
      ...(window.yogurt.capabilities.calendar ? days.map(day => window.yogurt.calendar.day(day.getTime() + DAY / 2).then(r => r.status === 'granted' && r.events.length ? ymd(day) : '', () => '')) : []),
    ]).then(([cards, ...onCalendar]) => {
      if (active) setBusyDays(new Set([...cards.map(card => ymd(new Date(card.startedAt))), ...onCalendar].filter(Boolean)))
    })
    read()
    const offs = [window.yogurt.meetings.onChange(read), ...(window.yogurt.capabilities.calendar ? [window.yogurt.calendar.onChange(read)] : [])]
    return () => { active = false; offs.forEach(off => off()) }
  }, [days])
  const [loaded, setLoaded] = useState<{ key: string; brief: TodayBrief; weekday: string }>()
  // the day before stays on screen for the moment a new day takes to arrive, then a skeleton takes over
  const [slowKey, setSlowKey] = useState<string>()
  useEffect(() => { const timer = setTimeout(() => setSlowKey(key), 200); return () => clearTimeout(timer) }, [key])
  const slow = slowKey === key
  const brief = loaded?.key === key || !slow ? loaded?.brief : undefined
  const [failed, setFailed] = useState(false)
  /** done on the day shown, for the green chip */
  const [doneCount, setDoneCount] = useState(0)
  /** tasks ticked here stay on the list, struck through, so a slip can be undone */
  const [kept, setKept] = useState<MeetingTask[]>([])
  const toggles = useTaskToggle()
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    const from = date.getTime(), to = from + DAY
    void Promise.all([window.yogurt.tasks.todayBrief(key), window.yogurt.tasks.list({ done: true })]).then(([next, done]) => {
      if (mine !== seq.current) return
      setLoaded({ key, brief: next, weekday: date.toLocaleDateString(language(), { weekday: 'long' }) }); setFailed(false); toggles.settle()
      setDoneCount(done.filter(task => task.completedAt != null && task.completedAt >= from && task.completedAt < to).length)
      setKept(list => list.filter(task => done.some(d => d.id === task.id)))
    }, () => { if (mine === seq.current) setFailed(true) })
  }, [key])
  useEffect(() => {
    load()
    const offs = [window.yogurt.tasks.onChange(load), window.yogurt.meetings.onChange(load), ...(window.yogurt.capabilities.calendar ? [window.yogurt.calendar.onChange(load)] : [])]
    window.addEventListener('focus', load)
    return () => { seq.current++; offs.forEach(off => off()); window.removeEventListener('focus', load) }
  }, [load])

  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const [weather, setWeather] = useState<WeatherNow | null>(null)
  useEffect(() => {
    let active = true
    let request = 0
    const refresh = async () => {
      const current = ++request
      const result = await window.yogurt.weather.current().catch(() => null)
      if (active && current === request) setWeather(result)
    }
    window.addEventListener('weather-city-change', refresh)
    refresh()
    const timer = setInterval(refresh, 30 * 60_000)
    return () => { active = false; clearInterval(timer); window.removeEventListener('weather-city-change', refresh) }
  }, [todayKey])
  const [recordingId, setRecordingId] = useState<string | null>(null)
  useEffect(() => {
    let active = true, updated = false
    const read = (view: { kind: string; meetingId: string } | null) => setRecordingId(view?.kind === 'recording' ? view.meetingId : null)
    const off = window.yogurt.widget.onState(view => { updated = true; read(view) })
    void window.yogurt.widget.state().then(view => { if (active && !updated) read(view) }, () => {})
    return () => { active = false; off() }
  }, [])

  const items = useMemo(() => brief ? itemsOf(brief) : [], [brief])
  // the workspace of each meeting that has a note
  const noteIds = items.flatMap(item => item.noteId ?? []).join(' ')
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  useEffect(() => {
    let active = true
    const ids = noteIds ? noteIds.split(' ') : []
    const read = () => void Promise.all(ids.map(async id => [id, await window.yogurt.folders.of(id).catch(() => [])] as const)).then(all => { if (active) setFolders(Object.fromEntries(all)) })
    read()
    const off = window.yogurt.folders.onChange(read)
    return () => { active = false; off() }
  }, [noteIds])

  const [open, setOpen] = useState<string>()
  useEffect(() => setOpen(undefined), [key])
  // the day's list holds what is due that day; everything else open is in the Inbox
  const tasks = useMemo(() => {
    const live = brief?.dueTasks ?? []
    return [...live, ...kept.filter(task => !live.some(l => l.id === task.id) && task.dueAt != null && task.dueAt >= date.getTime() && task.dueAt < date.getTime() + DAY)]
  }, [brief, kept, date])
  const toggle = (task: MeetingTask, done: boolean) => {
    setKept(list => done ? [...list.filter(x => x.id !== task.id), { ...task, done: true }] : list.filter(x => x.id !== task.id))
    void toggles.toggle(task, done)
  }
  const isDone = (task: MeetingTask) => toggles.doneOf(brief?.openTasks.some(l => l.id === task.id) || brief?.dueTasks.some(l => l.id === task.id) ? task : { ...task, done: true })
  const openCount = tasks.filter(task => !isDone(task)).length
  const followUps = tasks.filter(task => !isDone(task) && task.kind === 'follow-up').length

  const strip = useRef<HTMLDivElement>(null)
  const follow = useRef(false)
  useEffect(() => {
    const on = strip.current?.querySelector<HTMLElement>('[aria-checked=true]')
    // in a narrow window the strip scrolls sideways: keep the day picked in view, without moving the page
    if (on && strip.current && strip.current.scrollWidth > strip.current.clientWidth) strip.current.scrollLeft = on.offsetLeft - (strip.current.clientWidth - on.offsetWidth) / 2
    if (follow.current) { follow.current = false; on?.focus({ preventScroll: true }) }
  }, [key])
  const stripKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const forward = getComputedStyle(e.currentTarget).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    const next = e.key === forward ? addDays(date, 1) : e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? addDays(date, -1) : e.key === 'Home' ? days[0] : e.key === 'End' ? days[STRIP_DAYS - 1] : undefined
    if (!next) return
    e.preventDefault(); follow.current = true; setDate(next)
  }
  const jump = () => setDate(dayOf(new Date()))

  const record = async (eventId: string | null) => {
    toasts.close('today-message')
    const r = await window.yogurt.meetings.start(eventId).catch(() => ({ error: 'failed' as const }))
    if (!('error' in r)) return
    if (r.error === 'gone') load()
    toasts.add({ id: 'today-message', data: { testId: 'today-message' }, title: r.error === 'gone' ? t('That meeting is no longer on your calendar.') : t("Yogurt couldn't start the notes. Try again in a moment.") })
  }
  const prepare = async (item: Item) => {
    if (!item.eventId) return
    const r = await window.yogurt.meetings.prepare(item.eventId, item.start).catch(() => ({ error: 'failed' as const }))
    if ('error' in r) toasts.add({ id: 'today-message', data: { testId: 'today-message' }, title: t("Yogurt couldn't start the notes. Try again in a moment.") })
    else go(`/note/${r.id}`)
  }

  const weekday = date.toLocaleDateString(language(), { weekday: 'long' })
  const fullDate = date.toLocaleDateString(language(), { month: 'long', day: 'numeric', year: 'numeric' })
  return <div className="buddy-screen" data-testid="today-page" data-dock="true">
    <div className="buddy-scroll" tabIndex={-1}>
      <header className="buddy-head">
        <div className="min-w-0">
          <h1 data-testid="today-heading"><HeadingIcon className="section-icon" size={30} aria-hidden="true" />{isToday ? t('Today') : weekday}</h1>
          <p className="buddy-head-sub">{fullDate}</p>
        </div>
        <div className="buddy-head-actions">
          {window.yogurt.capabilities.calendar && <CalendarPicker />}
          <button type="button" className="ghost-btn workspace-icon" aria-label={t('Previous day')} title={t('Previous day')} onClick={() => setDate(addDays(date, -1))}><ChevronLeft size={15} className="rtl:-scale-x-100" /></button>
          <button type="button" data-testid="today-jump" className="workspace-button" disabled={isToday} onClick={jump}>{t('Today')}</button>
          <button type="button" className="ghost-btn workspace-icon" aria-label={t('Next day')} title={t('Next day')} onClick={() => setDate(addDays(date, 1))}><ChevronRight size={15} className="rtl:-scale-x-100" /></button>
        </div>
      </header>
      {isToday && <LiveIndex />}
      <RecordingLeaseBanner day={date.getTime()} />

      <div ref={strip} role="radiogroup" aria-label={t('Day of the week')} className="buddy-days" data-testid="today-days" onKeyDown={stripKey}>
        {days.map(day => {
          const id = ymd(day), on = id === key, busy = busyDays.has(id)
          return <button key={id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-today={id === todayKey} data-busy={busy} data-weekend={day.getDay() === 0 || day.getDay() === 6} className="buddy-day"
            aria-label={day.toLocaleDateString(language(), { weekday: 'long', month: 'long', day: 'numeric' })} aria-description={busy ? t('Has meetings') : undefined} onClick={() => setDate(day)}>
            {on && <m.span layoutId="today-active-day" className="buddy-day-thumb" transition={thumbSpring(reduced)} />}
            <small aria-hidden="true">{day.toLocaleDateString(language(), { weekday: 'short' })}</small>
            <b aria-hidden="true">{day.getDate()}</b>
            <i aria-hidden="true" />
          </button>
        })}
      </div>

      <p className="buddy-summary" data-testid="today-summary" data-loading={!brief} aria-live="polite">
        {!brief ? (failed ? t("Yogurt couldn't read this day.") : slow ? t('Reading your day…') : '\u00a0') : <>
          {isToday ? <DaySummary brief={brief} now={now} start={date.getTime()} tasks={openCount} weather={weather} /> : tx('On {day} you have {meetings} and {tasks}.', {
            day: loaded?.weekday ?? weekday,
            meetings: <span className="buddy-chip buddy-tint" data-hue="blue" data-testid="today-count-meetings">{t('{count} meetings', { count: items.length })}</span>,
            tasks: <span className="buddy-chip buddy-tint" data-hue="amber" data-testid="today-count-tasks">{t('{count} open tasks', { count: openCount })}</span>,
          })}
          {followUps > 0 && <> <span className="buddy-chip buddy-tint" data-hue="violet" data-testid="today-count-follow-ups">{t('{count} follow-ups', { count: followUps })}</span></>}
          {doneCount > 0 && <> <span className="buddy-chip buddy-tint" data-hue="green"><Check size={12} strokeWidth={3} />{t('{count} done', { count: doneCount })}</span></>}
        </>}
      </p>
      {failed && <InlineError testId="today-read-error" className="mt-3" retry={load} />}
      {isToday && brief && brief.overdueByDay.length > 0 && <RolloverCard key={key} dayKey={key} days={brief.overdueByDay} go={go} isDone={isDone} toggle={toggle} />}

      <section className="buddy-section" aria-labelledby="today-meetings">
        <div className="buddy-section-head"><h2 id="today-meetings">{t('Meetings')}</h2>{brief && <span className="buddy-count">{items.length}</span>}</div>
        {!brief ? (slow && !failed && <div aria-hidden="true"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>)
          : !items.length ? <div className="buddy-empty" data-testid="today-no-meetings">
              <strong>{isToday ? t('Nothing on the calendar today') : t('Nothing on the calendar this day')}</strong>
              {isToday ? t('Start a recording any time and it shows up here.') : t('Meetings you record or have on your calendar show up here.')}
            </div>
          : <ul className="buddy-list" data-testid="today-meetings-list">
              {items.map(item => {
                const live = isToday && item.start <= now && (item.end ?? item.start + 3_600_000) > now, past = !live && (item.end ?? item.start) < now
                const shown = open === item.key, people = item.attendees.slice(0, 4), folder = item.noteId ? folders[item.noteId]?.[0] : undefined
                const action = item.noteId ? { label: t('Open'), run: () => go(`/note/${item.noteId}`) }
                  : isToday && !past ? { label: t('Record'), primary: true, run: () => void record(item.eventId ?? null) }
                    : { label: t('Open'), run: () => void prepare(item) }
                // green: on now. blue: still to come. green tick: over, with notes. amber: over, nothing written down.
                const state = item.recording || live ? 'live' : !past ? 'upcoming' : item.noteId ? 'noted' : 'missed'
                const stateLabel = { live: item.recording ? t('Recording') : t('Now'), upcoming: t('Coming up'), noted: t('Notes saved'), missed: t('No notes') }[state]
                return <li key={item.key} className="buddy-meeting" data-testid="today-meeting" data-open={shown} data-past={past} data-state={state}>
                  <div className="buddy-meeting-row">
                    {/* the whole row opens the brief; the workspace badge and the action sit above it as buttons of their own */}
                    <button type="button" className="buddy-meeting-toggle" data-testid="today-meeting-toggle" aria-expanded={shown} aria-controls={`brief-${item.key}`} aria-labelledby={`title-${item.key} time-${item.key}`} onClick={() => setOpen(shown ? undefined : item.key)} />
                    <span className="buddy-state" data-state={state} role="img" aria-label={stateLabel} title={stateLabel}>{state === 'noted' && <Check size={9} strokeWidth={3.5} />}</span>
                    <span className="buddy-meeting-time" id={`time-${item.key}`}><b>{timeOf(item.start)}</b>{item.end != null && item.end > item.start && <span>{t('{count} min', { count: Math.max(1, Math.round((item.end - item.start) / 60_000)) })}</span>}</span>
                    <span className="buddy-meeting-copy">
                      <span className="buddy-meeting-title" id={`title-${item.key}`}>{item.title || t('Meeting')}</span>
                      <span className="buddy-people">
                        <LiveEvent id={item.eventId} />
                        {(item.recording || live) && <span className="buddy-chip buddy-tint" data-hue="green"><i className="buddy-live-dot" />{stateLabel}</span>}
                        {folder && <button type="button" className="buddy-chip buddy-tint" data-hue="blue" data-testid="today-workspace-badge" title={t('Open {title}', { title: folder.name })} onClick={() => go(`/folder/${folder.id}`)}><FolderGlyph appearance={folder} size={12} /><span>{folder.name}</span></button>}
                        {people.length > 0 && <span className="buddy-initials" data-testid="today-attendees">
                          {people.map((p, i) => <span key={i} title={p.name || p.email || undefined}>{initials(p.name || p.email || '?')}</span>)}
                          {item.attendees.length > people.length && <span className="more"><bdi dir="ltr">+{item.attendees.length - people.length}</bdi></span>}
                        </span>}
                      </span>
                    </span>
                    <ChevronDown size={15} className="buddy-meeting-chevron" />
                    <button type="button" data-testid="today-meeting-action" className={`workspace-button ${'primary' in action ? 'primary' : ''}`} onClick={action.run}>{action.label}</button>
                  </div>
                  <AnimatePresence initial={false}>
                    {shown && brief && <m.div key="brief" id={`brief-${item.key}`} className="buddy-brief-clip" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: reduced ? 0 : tokens.surface / 1000, ease: tokens.out }}>
                      <Brief item={item} brief={brief} go={go} isDone={isDone} toggle={toggle} />
                    </m.div>}
                  </AnimatePresence>
                </li>
              })}
            </ul>}
      </section>

      <section className="buddy-section" aria-labelledby="today-tasks">
        <div className="buddy-section-head">
          <h2 id="today-tasks">{isToday ? t('Due today') : t('Due this day')}</h2>{brief && <span className="buddy-count">{openCount}</span>}
          <button type="button" className="ghost-btn" onClick={() => go('/timeline')}>{t('All tasks')}<ChevronRight size={13} className="rtl:-scale-x-100" /></button>
        </div>
        {!brief ? (slow && !failed && <div aria-hidden="true"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>)
          : !tasks.length ? <div className="buddy-empty" data-testid="today-no-tasks"><strong>{t('Nothing due')}</strong>{t('Tasks you give this day show up here, and so does every - [ ] line in the note below.')}</div>
          : <ul className="buddy-list" data-testid="today-tasks-list">{tasks.map(task => <TaskRow key={task.id} task={task} done={isDone(task)} go={go} onToggle={toggle} />)}</ul>}
      </section>

      <DayNote dayKey={key} />
    </div>

    <Dock reduced={reduced} recordingId={recordingId} go={go} record={() => void record(null)} />
  </div>
}

/** Before the meeting: who was met before and what came of it, what is still open with them, and a checklist to go in prepared. */
function Brief({ item, brief, go, isDone, toggle }: {
  item: Item; brief: TodayBrief
  go: (route: string) => void; isDone: (task: MeetingTask) => boolean; toggle: (task: MeetingTask, done: boolean) => void
}) {
  const past = item.eventId ? brief.pastByAttendee[item.eventId] ?? [] : []
  const related = brief.openTasks.filter(task => task.meetingId && (task.meetingId === item.noteId || past.some(p => p.meetingId === task.meetingId)))
  const event = brief.events.find(e => e.id === item.eventId)
  const { venue, online, join, label } = meetingPlace(event?.location, event?.joinUrl)
  const note = brief.meetings.find(m => m.id === item.noteId)
  const people = uniqueSearchPeople([...item.attendees, ...note?.attendees ?? []]).filter(p => p.name.trim() || p.email)
  const peek = usePeek()
  const [draft, setDraft] = useState<string>()
  const [saving, setSaving] = useState(false)
  const person = parsePerson(draft ?? '')
  const duplicate = person && people.some(p => searchPersonKey(p) === searchPersonKey(person))
  const failed = () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") })
  const add = async () => {
    if (!person || duplicate || saving) return
    setSaving(true)
    try {
      let id = item.noteId
      if (!id && event) {
        const result = await window.yogurt.meetings.prepare(event.id, event.start)
        if ('error' in result) { failed(); return }
        id = result.id
      }
      if (!id || !await window.yogurt.meetings.changeAttendee(id, 'add', person)) { failed(); return }
      setDraft(undefined)
      if (!item.noteId) go('/note/' + id)
    } catch { failed() }
    finally { setSaving(false) }
  }
  return <div className="buddy-brief" data-testid="today-brief">
    <div className="buddy-brief-head">
      <h3>{t('Meeting brief')}</h3>
      {join && <a className="workspace-button primary" href={join} target="_blank" rel="noopener noreferrer"><Video size={15} />{t('Join meeting')}</a>}
    </div>
    {(event?.calendarName || event?.location || join) && <div className="brief-details">
      {event?.calendarName && <div><CalendarDays size={16} /><span>{t('Calendar')}</span>
        <i className="cal-dot" style={{ background: event.calendarColor || 'var(--muted)' }} />{event.calendarName}</div>}
      {venue && !online && <div><MapPin size={16} />{venue}</div>}
      {online && !join && <div><Video size={16} />{t('Online meeting')}{label && ' · ' + label}</div>}
      {join && <div>{online ? <Video size={16} /> : <Link size={16} />}<a dir="ltr" href={join} target="_blank" rel="noopener noreferrer">{(online && (label || t('Online meeting'))) || join.replace(/^https?:\/\//i, '').split(/[?#]/)[0]}</a>
        <button type="button" className="ghost-btn" aria-label={t('Copy link')} title={t('Copy link')}
          onClick={() => void navigator.clipboard.writeText(join).then(() => toasts.add({ title: t('Link copied') }), failed)}><Copy size={14} /></button></div>}
    </div>}
    <section className="brief-people">
      <h3>{t('Participants')} · {people.length}</h3>
      {people.map(p => <button key={searchPersonKey(p)} type="button" disabled={!p.email} data-testid="peek-person"
        onClick={() => p.email && peek({ kind: 'person', id: p.email })}>
        <span aria-hidden="true">{initials(p.name || p.email || '')}</span>
        <bdi>{p.name || p.email}</bdi>
        {p.name && p.email && p.name !== p.email && <small dir="ltr">{p.email}</small>}
      </button>)}
      {draft === undefined ? <button type="button" className="brief-add" onClick={() => setDraft('')}><Plus size={15} />{t('Add participant')}</button>
        : <form onSubmit={e => { e.preventDefault(); void add() }}>
          <input autoFocus aria-label={t('Add participant')} placeholder={t('Name or email')} value={draft} maxLength={200} disabled={saving}
            onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setDraft(undefined) }} />
          <button className="workspace-button" disabled={!person || !!duplicate || saving}>{t('Add')}</button>
          <button className="ghost-btn" type="button" disabled={saving} onClick={() => setDraft(undefined)}>{t('Cancel')}</button>
        </form>}
    </section>
    {past.length > 0 && <div className="buddy-brief-block">
      <h3>{t('Earlier with these people')}</h3>
      <div className="buddy-past">
        {past.map(p => <button key={p.meetingId} type="button" data-testid="today-past-meeting" onClick={() => go(`/note/${p.meetingId}`)}>
          <strong>{p.title || t('Meeting')}</strong><time>{noteDateLabel(p.startedAt)}</time>
          {(p.preview || p.sharedWith.length > 0) && <p>{p.sharedWith.length > 0 && <>{t('With {people}', { people: p.sharedWith.join(', ') })}{p.preview && ' · '}</>}{p.preview}</p>}
        </button>)}
      </div>
    </div>}

    {related.length > 0 && <div className="buddy-brief-block">
      <h3>{item.eventId ? t('Still open with them') : t('Open tasks from this meeting')}</h3>
      <ul className="buddy-list">{related.map(task => <TaskRow key={task.id} task={task} done={isDone(task)} go={go} onToggle={toggle} />)}</ul>
    </div>}
  </div>
}

/** The floating pill at the foot of Today: add a task, jump to the timeline, start recording. */
function Dock({ reduced, recordingId, go, record }: { reduced: boolean; recordingId: string | null; go: (route: string) => void; record: () => void }) {
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState(0)
  useEffect(() => { if (!adding) setAdded(0) }, [adding])
  return <div className="buddy-dock">
    <m.div className="buddy-dock-pill" role="toolbar" aria-label={t('Quick actions')} data-testid="today-dock"
      initial={reduced ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : tokens.surface / 1000, ease: tokens.softCurve }}>
      <Popover.Root open={adding} onOpenChange={setAdding}>
        <Popover.Trigger data-testid="dock-add-task"><Plus size={15} /><span>{t('Quick task')}</span></Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="top" align="center" sideOffset={12} collisionPadding={12} className="buddy-popover-positioner">
            <Popover.Popup className="menu-entry buddy-popover" aria-label={t('New task')} data-testid="dock-add-popover">
              <QuickAddTask autoFocus onAdded={() => setAdded(n => n + 1)}>
                <p className="buddy-popover-hint" role="status">{added ? t('{count} added. Keep typing for the next one.', { count: added }) : t('Press Return to add it to your open tasks.')}</p>
              </QuickAddTask>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <button type="button" data-testid="dock-timeline" onClick={() => go('/timeline')}><ListChecks size={15} /><span>{t('Timeline')}</span></button>
      <span className="buddy-dock-sep" aria-hidden="true" />
      <button type="button" data-testid="dock-record" className="record" data-live={!!recordingId} onClick={recordingId ? () => go(`/note/${recordingId}`) : record}>
        <i aria-hidden="true" />{recordingId ? t('Open recording') : t('Record now')}
      </button>
    </m.div>
  </div>
}

function DaySummary({ brief, now, start, tasks, weather }: { brief: TodayBrief; now: number; start: number; tasks: number; weather: WeatherNow | null }) {
  const hour = new Date(now).getHours()
  const greeting = hour < 12 ? t('Good morning') : hour < 18 ? t('Good afternoon') : t('Good evening')
  const events = brief.events.filter(event => event.selfStatus !== 'declined')
  const stats = computeDayTimeStats(events.filter(event => !isAllDay(event)), start, now)
  const duration = (minutes: number) => t('{hours} h {minutes} min', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
  const WeatherIcon = weather?.condition === 'clear' ? Sun : Cloud
  return <>{tx('{greeting}, you have {events} and {tasks} with {booked} and {free}', {
    greeting: <strong>{greeting}</strong>,
    events: <span className="buddy-chip coral" data-testid="today-count-meetings"><CalendarDays size={14} />{t('{count} events', { count: events.length })}</span>,
    tasks: <span className="buddy-chip neutral" data-testid="today-count-tasks"><LineTasks size={14} />{t('{count} tasks', { count: tasks })}</span>,
    booked: <span className="buddy-chip coral"><Clock size={14} />{t('{duration} booked', { duration: duration(stats.bookedMinutes) })}</span>,
    free: <span className="buddy-chip neutral"><FreeTime size={14} />{t('{duration} free until {end}', { duration: duration(stats.freeMinutesUntilEnd), end: stats.workdayEndHour + ':00' })}</span>,
  })}{weather && tx(" — it's {weather} in {city}", {
    weather: <span className="buddy-chip neutral"><WeatherIcon size={14} />{weather.tempC}° · {weather.label}</span>,
    city: <span className="buddy-chip neutral"><Navigation size={14} />{weather.city}</span>,
  })}</>
}
