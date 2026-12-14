import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion as m } from 'motion/react'
import { Clock, MeetingFile } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { QuickAddTask, Segmented, TaskRow, useTaskToggle } from '../components/Tasks'
import { dayLabel } from '../dates'
import { motion as tokens, useReducedMotion } from '../motion'
import { t } from '../../../shared/i18n'
import type { MeetingTask, TimelineEntry, TimelineKind } from '../../../shared/types'

type View = 'all' | 'tasks' | 'timeline'
type Filter = 'open' | 'done' | 'email' | 'reminder'
const VIEW_KEY = 'buddy.timeline.view'
const readView = (): View => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'tasks' || v === 'timeline' ? v : 'all' } catch { return 'all' } }

/** what each dot on the rail means */
const KINDS: Record<TimelineKind, { label: () => string; hue: string }> = {
  decision: { label: () => t('Decision'), hue: 'blue' },
  'follow-up': { label: () => t('Follow-up'), hue: 'amber' },
  milestone: { label: () => t('Milestone'), hue: 'green' },
  event: { label: () => t('Event'), hue: 'violet' },
}
const wantsEmail = (task: MeetingTask) => !!task.email || task.kind === 'follow-up'
const FILTERS: Record<Filter, { label: () => string; has: (task: MeetingTask) => boolean; empty: () => string }> = {
  open: { label: () => t('To do'), has: task => !task.done, empty: () => t('Nothing open. Next steps from your summaries land here.') },
  done: { label: () => t('Done'), has: task => task.done, empty: () => t('Nothing done yet.') },
  email: { label: () => t('Email'), has: wantsEmail, empty: () => t('No follow-ups to email.') },
  reminder: { label: () => t('Reminder'), has: task => !!task.reminderId, empty: () => t('No tasks with a reminder yet. Create one from a task’s menu.') },
}

/** Timeline & tasks: everything to do on one side, what was decided and when on the other. */
export function Timeline({ go }: { go: (route: string) => void }) {
  const reduced = useReducedMotion()
  const [view, setViewNow] = useState(readView)
  const setView = (next: View) => { setViewNow(next); try { localStorage.setItem(VIEW_KEY, next) } catch { /* this visit only */ } }
  const [filter, setFilterNow] = useState<Filter>('open')
  const [tasks, setTasks] = useState<MeetingTask[]>()
  const [entries, setEntries] = useState<TimelineEntry[]>()
  const [failed, setFailed] = useState(false)
  /** ticked under Open: they stay, struck through, until the filter changes */
  const [kept, setKept] = useState<string[]>([])
  const setFilter = (next: Filter) => { setFilterNow(next); setKept([]) }
  const toggles = useTaskToggle()
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void Promise.all([window.yogurt.tasks.list(), window.yogurt.tasks.timeline(100)]).then(([list, timeline]) => {
      if (mine !== seq.current) return
      setTasks(list); setEntries(timeline); setFailed(false); toggles.settle()
    }, () => { if (mine === seq.current) setFailed(true) })
  }, [])
  useEffect(() => {
    load()
    const offs = [window.yogurt.tasks.onChange(load), window.yogurt.meetings.onChange(load)]
    return () => { seq.current++; offs.forEach(off => off()) }
  }, [load])
  const toggle = (task: MeetingTask, done: boolean) => {
    if (filter === 'open') setKept(ids => done ? [...ids, task.id] : ids.filter(id => id !== task.id))
    void toggles.toggle(task, done)
  }

  const shown = useMemo(() => (tasks ?? []).filter(task => FILTERS[filter].has(task) || kept.includes(task.id))
    .sort((a, b) => Number(a.done && !kept.includes(a.id)) - Number(b.done && !kept.includes(b.id)) || b.createdAt - a.createdAt), [tasks, filter, kept])
  const days = useMemo(() => {
    const groups: Array<{ day: string; at: number; entries: Array<TimelineEntry & { index: number }> }> = []
    ;[...(entries ?? [])].sort((a, b) => b.meetingStartedAt - a.meetingStartedAt || a.createdAt - b.createdAt).forEach((entry, index) => {
      const day = new Date(entry.meetingStartedAt).toDateString()
      const last = groups[groups.length - 1]
      if (last?.day === day) last.entries.push({ ...entry, index }); else groups.push({ day, at: entry.meetingStartedAt, entries: [{ ...entry, index }] })
    })
    return groups
  }, [entries])

  return <div className="buddy-screen" data-testid="timeline-page">
    <div className="buddy-scroll" data-wide={view === 'all'} tabIndex={-1}>
      <header className="buddy-head">
        <div className="min-w-0">
          <h1 data-testid="timeline-heading">{t('Timeline')}</h1>
          <p className="buddy-head-sub">{t('Tasks, decisions and milestones from your meetings.')}</p>
        </div>
        <div className="buddy-head-actions">
          <Segmented label={t('View')} layoutId="timeline-view" value={view} onChange={setView}
            options={[{ value: 'all', label: t('All') }, { value: 'tasks', label: t('Tasks') }, { value: 'timeline', label: t('Timeline') }]} />
        </div>
      </header>
      {failed && <InlineError testId="timeline-read-error" className="mt-4" retry={load} />}

      <div className="buddy-columns" data-view={view}>
        {view !== 'timeline' && <section aria-labelledby="timeline-tasks" data-testid="timeline-tasks">
          <div className="buddy-section-head"><h2 id="timeline-tasks">{t('Tasks')}</h2>{tasks && <span className="buddy-count">{tasks.filter(task => !task.done).length}</span>}</div>
          <QuickAddTask />
          <div className="buddy-filters">
            <Segmented label={t('Show tasks')} layoutId="timeline-filter" value={filter} onChange={setFilter}
              options={(Object.keys(FILTERS) as Filter[]).map(id => ({ value: id, label: FILTERS[id].label(), ...(tasks ? { count: tasks.filter(FILTERS[id].has).length } : {}) }))} />
          </div>
          {!tasks ? !failed && <div aria-hidden="true"><div className="buddy-skeleton" /><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>
            : !shown.length ? <div className="buddy-empty" data-testid="timeline-no-tasks">{FILTERS[filter].empty()}</div>
            : <ul className="buddy-list" data-testid="timeline-task-list">{shown.map(task => <TaskRow key={task.id} task={task} done={toggles.doneOf(task)} go={go} onToggle={toggle} />)}</ul>}
        </section>}

        {view !== 'tasks' && <section aria-labelledby="timeline-rail" data-testid="timeline-rail-section">
          <div className="buddy-section-head"><h2 id="timeline-rail">{t('Timeline')}</h2>{entries && <span className="buddy-count">{entries.length}</span>}</div>
          <p className="buddy-legend" aria-hidden="true">{(Object.keys(KINDS) as TimelineKind[]).map(kind => <span key={kind} data-hue={KINDS[kind].hue}><i />{KINDS[kind].label()}</span>)}</p>
          {!entries ? !failed && <div aria-hidden="true" className="mt-3"><div className="buddy-skeleton" /><div className="buddy-skeleton" /></div>
            : !days.length ? <div className="buddy-empty mt-3" data-testid="timeline-empty"><strong>{t('Nothing on the timeline yet')}</strong>{t('Dates, decisions and milestones from your summaries show up here, newest meeting first.')}</div>
            : days.map(group => <div key={group.day}>
                <h3 className="buddy-rail-day">{dayLabel(group.at, { weekday: true })}</h3>
                <ol className="buddy-rail">
                  {group.entries.map(entry => {
                    const kind = KINDS[entry.kind] ?? KINDS.event
                    return <m.li key={entry.id} data-testid="timeline-entry" data-kind={entry.kind} data-hue={kind.hue}
                      initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: reduced ? 0 : tokens.surface / 1000, ease: tokens.out, delay: reduced ? 0 : Math.min(entry.index, 12) * 0.03 }}>
                      <span className="buddy-rail-dot" aria-hidden="true" />
                      <span className="buddy-rail-label">{entry.label}</span>
                      {entry.detail && <p className="buddy-rail-detail">{entry.detail}</p>}
                      <div className="buddy-rail-meta">
                        <span className="buddy-chip buddy-tint" data-hue={kind.hue}>{kind.label()}</span>
                        {entry.atText && <span className="buddy-chip quiet"><Clock size={12} /><span>{entry.atText}</span></span>}
                        <button type="button" className="buddy-chip quiet" title={t('Open meeting')} onClick={() => go(`/note/${entry.meetingId}`)}><MeetingFile size={12} /><span>{entry.meetingTitle || t('Meeting')}</span></button>
                        {entry.folders.map(folder => <span key={folder.id} className="buddy-chip quiet"><span>{folder.name}</span></span>)}
                      </div>
                    </m.li>
                  })}
                </ol>
              </div>)}
        </section>}
      </div>
    </div>
  </div>
}
