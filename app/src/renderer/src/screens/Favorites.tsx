import { useCallback, useEffect, useState } from 'react'
import { NoteCover } from '../components/NoteCover'
import { t } from '../../../shared/i18n'
import { initials } from '../../../shared/people'
import { routeOf } from '../../../shared/links'
import type { Favorite, FavoriteKind } from '../../../shared/types'
import { LineContacts, LineEvents, LineFavorites, LineNotes, LineTasks, Star } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { LoadingContent } from '../components/LoadingContent'
import { TaskTiming } from '../components/Tasks'
import type { AgendaEvent, MeetingCard, MeetingTask, PersonCard } from '../../../shared/types'
import { dayLabel, timeOf } from '../dates'
import { LibraryEmpty } from './Home'

const ICONS = { meeting: LineEvents, note: LineNotes, task: LineTasks, person: LineContacts }
/** a favorite's kind as favorites:set takes it: a note is a meeting row */
export const favoriteKind = (f: Pick<Favorite, 'kind'>): FavoriteKind => f.kind === 'note' ? 'meeting' : f.kind
/** where a favorite opens: its note or person page; a task opens the Tasks page */
export const favoriteRoute = (f: Favorite) => f.kind === 'task' ? '/timeline' : routeOf({ kind: f.kind === 'person' ? 'person' : 'meeting', id: f.id })

/** what is starred, the last starred first, read again when it changes */
export function useFavorites() {
  const [list, setList] = useState<Favorite[]>()
  const [failed, setFailed] = useState(false)
  const read = useCallback(() => { void window.yogurt.favorites.list().then(l => { setFailed(false); setList(l) }, () => setFailed(true)) }, [])
  useEffect(() => {
    read()
    const offs = [window.yogurt.favorites.onChange(read), window.yogurt.meetings.onChange(read), window.yogurt.tasks.onChange(read)]
    return () => offs.forEach(off => off())
  }, [read])
  return { list, failed, read }
}

function FavoriteDue({ task }: { task?: MeetingTask }) {
  const date = task?.dueDate
  const dueAt = task?.dueAt ?? (date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00') : NaN)
  if (!Number.isFinite(dueAt)) return <span className="favorite-when">{date || t('No date')}</span>
  return <>
    {task && !task.done && <TaskTiming task={{ ...task, dueAt }} now={Date.now()} badgeOnly />}
    <span className="favorite-when">{dayLabel(dueAt)}{task?.hasDueTime && ' · ' + timeOf(dueAt)}</span>
  </>
}

function FavoriteEvent({ item }: { item: Favorite }) {
  const [event, setEvent] = useState<AgendaEvent>()
  const [start, setStart] = useState<number>()
  useEffect(() => {
    let live = true
    const load = async () => {
      const meeting = await window.yogurt.meetings.get(item.id)
      if (!meeting?.eventId || !live) return
      const at = meeting.eventStartedAt ?? item.at
      setStart(at)
      const day = await window.yogurt.calendar.day(at)
      if (live) setEvent(day.events.find(e => e.id === meeting.eventId))
    }
    void load().catch(() => {})
    return () => { live = false }
  }, [item.id, item.at])
  const at = event?.start ?? start ?? item.at
  return <>
    <span className="favorite-when"><i className="cal-dot" style={{ background: event?.calendarColor || event?.calendar?.color || '#668ed8' }} />{dayLabel(at)} · {timeOf(at)}</span>
    {event?.location && <span className="favorite-snippet">{event.location}</span>}
  </>
}

function useCardDetails(list?: Favorite[]) {
  const [people, setPeople] = useState(new Map<string | null, PersonCard>())
  const [tasks, setTasks] = useState(new Map<string, MeetingTask>())
  const [notes, setNotes] = useState(new Map<string, MeetingCard>())
  useEffect(() => {
    let live = true
    const kinds = new Set(list?.map(f => f.kind))
    const api = window.yogurt
    if (kinds.has('person')) void api.people.list().then(rows => { if (live) setPeople(new Map(rows.map(p => [p.email, p]))) }, () => {})
    if (kinds.has('task')) void api.tasks.list().then(rows => { if (live) setTasks(new Map(rows.map(p => [p.id, p]))) }, () => {})
    if (kinds.has('note')) void api.notes.list({ limit: 1000 }).then(rows => { if (live) setNotes(new Map(rows.map(p => [p.id, p]))) }, () => {})
    return () => { live = false }
  }, [list])
  return { people, tasks, notes }
}

/** The Favorites page: starred meetings, notes, tasks and people; each opens, or comes off the list with its star */
export function Favorites({ go }: { go(route: string): void }) {
  const { list, failed, read } = useFavorites()
  const [filter, setFilter] = useState<Favorite['kind'] | 'all'>('all')
  const [sort, setSort] = useState('starred')
  const { people, tasks, notes } = useCardDetails(list)
  const filters = [['all', t('All')], ['person', t('People')], ['task', t('Tasks')], ['meeting', t('Events')], ['note', t('Notes')]] as const
  const visible = list?.filter(f => filter === 'all' || filter === f.kind) ?? []
  if (sort === 'name') visible.sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'latest') visible.sort((a, b) => b.at - a.at)
  return <div className="buddy-screen" data-testid="favorites-page">
    <div className="buddy-scroll" data-wide="true" tabIndex={-1}>
      <header className="buddy-head"><h1 className="favorites-title"><Star className="section-icon" size={30} aria-hidden="true" />{t('Favorites')}</h1></header>
      {failed && !!list?.length && <InlineError testId="favorites-read-error" retry={read} />}
      <LoadingContent pending={!list && !failed} testId="favorites-loading">{!list?.length
        ? <LibraryEmpty testId="favorites-none" icon={<LineFavorites size={28} aria-hidden="true" />} title={t('Nothing starred yet')}
          description={t('Star a meeting, note, task or person to keep it here.')} retry={failed ? read : undefined} />
        : <><div className="favorite-filters">
          {filters.map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
          <select aria-label={t('Sort')} value={sort} onChange={e => setSort(e.target.value)}>
            <option value="starred">{t('Sort')}</option><option value="latest">{t('Latest')}</option><option value="name">{t('Name')}</option>
          </select>
        </div>
        {!visible.length && <p className="rail-empty">{t('Nothing found')}</p>}
        <ul className="notes-grid favorites-list" aria-label={t('Favorites')}>
          {visible.map(f => {
            const task = tasks.get(f.id), note = notes.get(f.id), person = people.get(f.id)
            const Icon = ICONS[f.kind]
            return <li key={f.kind + f.id} className="favorite-row" data-testid="favorite-row" data-kind={f.kind}>
              <button type="button" className="favorite-open" data-testid="favorite-open" onClick={() => go(favoriteRoute(f))}>
                {f.kind === 'note' && <NoteCover id={f.id} />}
                {f.kind === 'person' ? <span className="person-avatar large" aria-hidden="true">{initials(f.title)}</span> : <Icon size={18} aria-hidden="true" />}
                <span className="favorite-title">{f.titleSource === 'generic' && !f.title.trim() ? t('Untitled') : f.title}</span>
                {f.kind === 'person' && <span className="favorite-when">{person?.company || person?.domain || f.id}</span>}
                {f.kind === 'meeting' && <FavoriteEvent item={f} />}
                {f.kind === 'task' && <FavoriteDue task={task} />}
                {f.kind === 'note' && <>
                  <span className="favorite-snippet">{note?.preview || dayLabel(f.at)}</span>
                  {note?.folders?.slice(0, 1).map(folder => <span className="buddy-chip neutral" key={folder.id}>{folder.name}</span>)}
                </>}
              </button>
              <button type="button" className="ghost-btn workspace-icon" data-testid="favorite-remove" aria-label={t('Remove from Favorites')} title={t('Remove from Favorites')}
                onClick={() => void window.yogurt.favorites.set(favoriteKind(f), f.id, false).then(read)}>
                <Star size={14} fill="currentColor" aria-hidden="true" />
              </button>
            </li>
          })}
        </ul></>}</LoadingContent>
    </div>
  </div>
}

/** A star in a menu or a page's header: on when starred */
export function FavoriteToggle({ kind, id, on, onChange, testId = 'favorite-toggle', className = 'ghost-btn workspace-icon' }: {
  kind: FavoriteKind; id: string; on: boolean; onChange?(on: boolean): void; testId?: string; className?: string
}) {
  const label = on ? t('Remove from Favorites') : t('Add to Favorites')
  return <button type="button" data-testid={testId} aria-pressed={on} aria-label={label} title={label} className={className}
    onClick={() => void window.yogurt.favorites.set(kind, id, !on).then(ok => { if (ok) onChange?.(!on) })}>
    <Star size={15} fill={on ? 'currentColor' : 'none'} aria-hidden="true" />
  </button>
}

/** The sidebar's Favorites: the page, and the first few starred things */
export function FavoritesNav({ route, go, shortcut }: { shortcut: string; route: string; go(route: string): void }) {
  const { list } = useFavorites()
  return <nav className="workspace-favorites" aria-label={t('Favorites')} data-testid="sidebar-favorites">
    <button className="workspace-nav" data-sidebar="menu-button" data-testid="sidebar-favorites-open" title={`${t('Favorites')} (${shortcut})`} aria-current={route === '/favorites' ? 'page' : undefined} onClick={() => go('/favorites')}>
      <LineFavorites size={18} aria-hidden="true" /><span>{t('Favorites')}</span>
    </button>
    {list?.slice(0, 5).map(f => {
      const Icon = ICONS[f.kind]
      const to = favoriteRoute(f)
      return <button key={f.kind + f.id} className="workspace-nav workspace-favorite" data-testid="sidebar-favorite" title={f.title} aria-current={route === to && f.kind !== 'task' ? 'page' : undefined} onClick={() => go(to)}>
        <Icon size={16} aria-hidden="true" /><span className="truncate">{f.title || t('Untitled')}</span>
      </button>
    })}
  </nav>
}
