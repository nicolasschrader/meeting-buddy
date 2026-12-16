import { useCallback, useEffect, useState } from 'react'
import { language, t } from '../../../shared/i18n'
import type { Analytics as Numbers, TimeSummary } from '../../../shared/types'
import { InlineError } from '../components/InlineError'
import { LoadingContent } from '../components/LoadingContent'

const WEEKS = 8
const hours = (ms: number) => new Intl.NumberFormat(language(), { style: 'unit', unit: 'hour', maximumFractionDigits: 1 }).format(ms / 3_600_000)
/** nothing to share out (no one's voice recorded): no number, not 0% */
export const share = (part: number, whole: number) => whole ? new Intl.NumberFormat(language(), { style: 'percent' }).format(part / whole) : '–'
const weekLabel = (at: number) => new Date(at).toLocaleDateString(language(), { month: 'short', day: 'numeric' })

/** Settings › Analytics: the last weeks of meetings and tasks, counted from the tables as they are (main/analytics.ts) */
export function Analytics() {
  const [a, setA] = useState<Numbers>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => { setFailed(false); void window.yogurt.analytics.get(WEEKS).then(setA, () => setFailed(true)) }, [])
  useEffect(() => {
    load()
    return window.yogurt.time.onChange(load)
  }, [load])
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
    {failed && <InlineError testId="analytics-error" retry={load} />}
    <LoadingContent pending={!a && !failed} testId="analytics-loading">{a && <>
      <p className="settings-description">{t('The last {count} weeks.', { count: WEEKS })}</p>
      <Tracking from={a.from} to={a.to} />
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

function Tracking({ from, to }: { from: number; to: number }) {
  const [summary, setSummary] = useState<TimeSummary | null>()
  const [error, setError] = useState(false)
  const [exporting, setExporting] = useState(false)
  const load = useCallback(() => {
    setError(false)
    void window.yogurt.time.summary({ from, to }).then(setSummary, () => setError(true))
  }, [from, to])
  useEffect(load, [load])
  const download = async () => {
    setExporting(true)
    try {
      const csv = await window.yogurt.time.exportCsv({ from, to })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      a.download = 'meeting-buddy-time-entries.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch { setError(true) }
    finally { setExporting(false) }
  }
  const breakdown = (label: string, rows: Array<{ name: string | null; plannedMinutes: number; trackedMinutes: number }>) =>
    rows.length > 0 && <details className="time-breakdown">
      <summary>{label}</summary>
      <ul className="settings-group">{rows.map((row, i) => <li className="settings-row" key={i}>
        <span className="settings-row-copy truncate">{row.name || t('No workspace')}</span>
        <span>{t('Planned')} {duration(row.plannedMinutes)} · {t('Actual')} {duration(row.trackedMinutes)}</span>
      </li>)}</ul>
    </details>
  const delta = summary ? summary.trackedMinutes - summary.plannedMinutes : 0
  return <section className="tracking">
    <div className="time-options"><h2 className="settings-section-heading">{t('Time tracking · Plan vs. actual')}</h2>
      <button className="workspace-button" disabled={exporting || !summary} onClick={download}>{t('Export CSV')}</button></div>
    {(error || summary === null) && <InlineError testId="tracking-error" retry={load} />}
    {summary && <>
      <div className="analytics-stats">
        {[[t('Planned'), duration(summary.plannedMinutes)], [t('Tracked (timer)'), duration(summary.timerMinutes)],
          [t('Meetings'), duration(summary.meetingMinutes)], [t('Total actual'), duration(summary.trackedMinutes)]].map(([label, value]) =>
          <div className="analytics-stat" key={label}><p>{label}</p><span className="analytics-value">{value}</span></div>)}
      </div>
      <p className="settings-description">{t('Actual')} − {t('Planned')} · {delta > 0 ? '+' : ''}{duration(delta)}
        {summary.plannedMinutes > 0 && <> · {share(summary.trackedMinutes, summary.plannedMinutes)}</>}</p>
      {breakdown(t('By workspace'), summary.byWorkspace)}
      {breakdown(t('By day'), summary.byDay.map(row => ({ ...row, name: new Date(row.day + 'T12:00').toLocaleDateString(language(), { dateStyle: 'medium' }) })))}
    </>}
  </section>
}
