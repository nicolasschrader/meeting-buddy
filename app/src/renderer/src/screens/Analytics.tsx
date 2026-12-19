import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { language, t } from '../../../shared/i18n'
import type { Analytics as Numbers, TimeSummary } from '../../../shared/types'
import { InlineError } from '../components/InlineError'
import { LoadingContent } from '../components/LoadingContent'
import { CalendarDays, Clock, Download, LineAnalytics, Video } from '../components/Icons'

const hours = (ms: number) => new Intl.NumberFormat(language(), { style: 'unit', unit: 'hour', maximumFractionDigits: 1 }).format(ms / 3_600_000)
/** nothing to share out (no one's voice recorded): no number, not 0% */
export const share = (part: number, whole: number) => whole ? new Intl.NumberFormat(language(), { style: 'percent' }).format(part / whole) : '–'
const weekLabel = (at: number) => new Date(at).toLocaleDateString(language(), { month: 'short', day: 'numeric' })

/** Settings › Analytics: the last weeks of meetings and tasks, counted from the tables as they are (main/analytics.ts) */
export function Analytics({ heading }: { heading: ReactNode }) {
  const [days, setDays] = useState(14)
  const weeks = Math.ceil(days / 7)
  const [a, setA] = useState<Numbers>()
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const load = useCallback(() => refresh(value => value + 1), [])
  useEffect(() => {
    let current = true
    setFailed(false)
    void window.yogurt.analytics.get(weeks).then(value => {
      if (current) setA(value)
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [weeks, revision])
  useEffect(() => window.yogurt.time.onChange(load), [load])
  const most = Math.max(1, ...(a?.weeks.map(w => w.meetings) ?? []))
  const talk = a ? a.talk.meMs + a.talk.themMs : 0
  const stat = (testId: string, label: string, value: string) => <div className="analytics-stat" data-testid={testId}>
    <p data-settings-item>{label}</p><span className="analytics-value" data-testid={`${testId}-value`}>{value}</span>
  </div>
  const table = (testId: string, rows: Array<{ name: string; meetings: number; ms: number }>) => rows.length > 0 && <ul className="settings-group analytics-list">
    {rows.map((r, i) => <li key={r.name + i} className="settings-row" data-testid={testId}>
      <span className="settings-row-copy truncate">{r.name}</span>
      <span className="analytics-value">{t('{count} meetings', { count: r.meetings })} · {hours(r.ms)}</span>
    </li>)}
  </ul>
  return <div data-testid="analytics-page">
    <Tracking heading={heading} days={days} select={setDays} revision={revision} />
    {failed && <InlineError testId="analytics-error" retry={load} />}
    <LoadingContent pending={!a && !failed} testId="analytics-loading">{a && <>
      <p className="analytics-period">{t('The last {count} weeks.', { count: a.weeks.length })} · {weekLabel(a.from)} – {weekLabel(a.to)}</p>
      <h2 className="settings-section-heading">{t('Meetings')}</h2>
      <div className="analytics-stats">
        {stat('analytics-meetings', t('Meetings'), String(a.meetings))}
        {stat('analytics-hours', t('Time in meetings'), hours(a.ms))}
        {stat('analytics-without-notes', t('Meetings without notes'), String(a.withoutNotes))}
        {stat('analytics-talk', t('You spoke'), share(a.talk.meMs, talk))}
      </div>
      <h2 className="settings-section-heading">{t('Tasks')}</h2>
      <div className="analytics-stats">
        {stat('analytics-tasks-created', t('Tasks created'), String(a.tasks.created))}
        {stat('analytics-tasks-done', t('Tasks done'), String(a.tasks.done))}
        {stat('analytics-on-time', t('Done by their due date'), a.tasks.dueDone ? `${a.tasks.onTime} / ${a.tasks.dueDone}` : '–')}
      </div>
      <h2 className="settings-section-heading">{t('Meetings per week')}</h2>
      <ol className="analytics-weeks settings-group" aria-label={t('Meetings per week')}>
        {a.weeks.map(w => <li key={w.start} data-testid="analytics-week" data-meetings={w.meetings} title={hours(w.ms)}>
          <span className="analytics-week-count">{w.meetings}</span>
          <span className="analytics-bar" style={{ height: `${Math.round(w.meetings / most * 100)}%` }} />
          <span className="analytics-week-label">{weekLabel(w.start)}</span>
        </li>)}
      </ol>
      {a.folders.length > 0 && <h2 className="settings-section-heading">{t('Folders')}</h2>}
      {table('analytics-folder', a.folders)}
      {a.people.length > 0 && <h2 className="settings-section-heading">{t('People')}</h2>}
      {table('analytics-person', a.people)}
    </>}</LoadingContent>
  </div>
}

const duration = (minutes: number) => {
  const m = Math.round(Math.abs(minutes))
  return (minutes < 0 ? '−' : '') + (m >= 60 ? Math.floor(m / 60) + 'h ' : '') + (m % 60 || m < 60 ? m % 60 + 'm' : '')
}

function Tracking({ heading, days, select, revision }: {
  heading: ReactNode; days: number; select: (days: number) => void; revision: number
}) {
  const [attempt, retry] = useState(0)
  const range = useMemo(() => period(days), [days, revision, attempt])
  const [summary, setSummary] = useState<TimeSummary | null>()
  const [error, setError] = useState(false)
  const [exporting, setExporting] = useState(false)
  useEffect(() => {
    let current = true
    setSummary(undefined)
    setError(false)
    void window.yogurt.time.summary(range).then(value => {
      if (current) setSummary(value)
    }, () => { if (current) setError(true) })
    return () => { current = false }
  }, [range])
  const download = async () => {
    setExporting(true)
    try {
      const csv = await window.yogurt.time.exportCsv(range)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      a.download = 'meeting-buddy-time-entries.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch { setError(true) }
    finally { setExporting(false) }
  }
  return <section className="tracking">
    <header className="analytics-header">
      {heading}
      <div className="analytics-ranges">{[7, 14, 30, 56].map(n =>
        <button key={n} aria-pressed={days === n} onClick={() => select(n)}>{new Intl.NumberFormat(language(), { style: 'unit', unit: n === 56 ? 'week' : 'day', unitDisplay: 'narrow' }).format(n === 56 ? 8 : n)}</button>)}</div>
      <button className="workspace-button" disabled={exporting || !summary} onClick={download}><Download size={14} />{t('Export CSV')}</button>
    </header>
    {(error || summary === null) && <InlineError testId="tracking-error" retry={() => retry(n => n + 1)} />}
    <LoadingContent pending={!error && summary === undefined} testId="tracking-loading">
      {summary && <Breakdown summary={summary} from={range.from} days={days} />}
    </LoadingContent>
  </section>
}

function period(days: number) {
  const to = Date.now()
  const start = new Date(to)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - days + 1)
  return { from: +start, to }
}

function Breakdown({ summary, from, days }: { summary: TimeSummary; from: number; days: number }) {
  const { plannedMinutes: planned, trackedMinutes: actual, byWorkspace } = summary
  const metrics = [
    { Icon: CalendarDays, title: t('Planned'), value: planned, hint: t('Calendar events & scheduled task blocks') },
    { Icon: Clock, title: t('Tracked'), value: summary.timerMinutes, hint: t('Task timers you ran') },
    { Icon: Video, title: t('Meetings'), value: summary.meetingMinutes, hint: t('Recorded meetings') },
    { Icon: LineAnalytics, title: t('Total actual'), value: actual, hint: t('Timers + recorded meetings') },
  ]
  const daily = new Map(summary.byDay.map(row => [row.day, row]))
  const dates = Array.from({ length: days }, (_, i) => {
    const date = new Date(from)
    date.setDate(date.getDate() + i)
    const key = [date.getFullYear(), String(date.getMonth()+1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
    const row = daily.get(key)
    return { date, plan: row?.plannedMinutes ?? 0, logged: row?.trackedMinutes ?? 0 }
  })
  const peak = Math.max(1, ...dates.flatMap(d => [d.plan, d.logged]))
  const max = Math.max(1, ...byWorkspace.flatMap(w => [w.plannedMinutes, w.trackedMinutes]))
  const values = (p: number, a: number) => `${t('Planned')} ${duration(p)} · ${t('Actual')} ${duration(a)}`
  return <>
    <div className="analytics-stats time-metrics">
      {metrics.map(({ Icon, title, value, hint }) => <div key={title} className="analytics-stat">
        <p data-settings-item><Icon size={15} />{title}</p><strong className="analytics-value">{duration(value)}</strong><span>{hint}</span>
      </div>)}
    </div>
    <section className="time-panel">
      <h3>{t('Plan vs. actual')}<span>{values(planned, actual)}</span>{planned > 0 && <b>{share(actual, planned)}</b>}</h3>
      {planned > 0 && <div className="time-meter"><i style={{ width: Math.min(100, actual / planned * 100) + '%' }} /></div>}
      {!actual && planned > 0 && <p>{t('No time tracked in this period yet — start a task timer or record a meeting to compare actual vs. planned.')}</p>}
    </section>
    <section className="time-panel">
      <h3>{t('By day')}<span className="time-legend"><i />{t('Planned')}<i />{t('Actual')}</span></h3>
      <ol className="time-chart">
        {dates.map(({ date, plan, logged }, i) => {
          const label = weekLabel(+date)
          const tooltip = label + ' · ' + values(plan, logged)
          return <li key={+date} title={tooltip} aria-label={tooltip} tabIndex={0}>
            <div><i style={{ height: plan / peak * 100 + '%' }} /><i style={{ height: logged / peak * 100 + '%' }} /></div>
            {i % Math.ceil(days / 7) === 0 && <span data-tick={i / Math.ceil(days / 7)}>{label}</span>}
          </li>
        })}
      </ol>
    </section>
    {byWorkspace.length > 0 && <section className="time-panel">
      <h3>{t('By workspace')}</h3>
      {byWorkspace.map(({ workspaceId, name, plannedMinutes, trackedMinutes }) => <div className="time-space" key={workspaceId ?? 'unassigned'}>
        <div><strong>{name || t('Unassigned')}</strong><span>{values(plannedMinutes, trackedMinutes)}</span></div>
        <i style={{ width: plannedMinutes / max * 100 + '%' }} /><i style={{ width: trackedMinutes / max * 100 + '%' }} />
      </div>)}
    </section>}
  </>
}
