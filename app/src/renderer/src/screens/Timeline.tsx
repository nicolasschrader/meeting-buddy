import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion as m } from 'motion/react'
import { Clock, MeetingFile } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { dayLabel } from '../dates'
import { motion as tokens, useReducedMotion } from '../motion'
import { t } from '../../../shared/i18n'
import type { TimelineEntry, TimelineKind } from '../../../shared/types'

/** what each dot on the rail means */
const KINDS: Record<TimelineKind, { label: () => string; hue: string }> = {
  decision: { label: () => t('Decision'), hue: 'blue' },
  'follow-up': { label: () => t('Follow-up'), hue: 'amber' },
  milestone: { label: () => t('Milestone'), hue: 'green' },
  event: { label: () => t('Event'), hue: 'violet' },
}
/** The Tasks page's Timeline tab: what was decided and when, newest meeting first. */
export function TimelineRail({ go }: { go: (route: string) => void }) {
  const reduced = useReducedMotion()
  const [entries, setEntries] = useState<TimelineEntry[]>()
  const [failed, setFailed] = useState(false)
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.yogurt.tasks.timeline(100).then(timeline => {
      if (mine !== seq.current) return
      setEntries(timeline); setFailed(false)
    }, () => { if (mine === seq.current) setFailed(true) })
  }, [])
  useEffect(() => {
    load()
    const offs = [window.yogurt.tasks.onChange(load), window.yogurt.meetings.onChange(load)]
    return () => { seq.current++; offs.forEach(off => off()) }
  }, [load])
  const days = useMemo(() => {
    const groups: Array<{ day: string; at: number; entries: Array<TimelineEntry & { index: number }> }> = []
    ;[...(entries ?? [])].sort((a, b) => b.meetingStartedAt - a.meetingStartedAt || a.createdAt - b.createdAt).forEach((entry, index) => {
      const day = new Date(entry.meetingStartedAt).toDateString()
      const last = groups[groups.length - 1]
      if (last?.day === day) last.entries.push({ ...entry, index }); else groups.push({ day, at: entry.meetingStartedAt, entries: [{ ...entry, index }] })
    })
    return groups
  }, [entries])

  return <section aria-labelledby="timeline-rail" data-testid="timeline-rail-section" className="buddy-columns">
    {failed && <InlineError testId="timeline-read-error" retry={load} />}
    <div>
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
    </div>
  </section>
}
