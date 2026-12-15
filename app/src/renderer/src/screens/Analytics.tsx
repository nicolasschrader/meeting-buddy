import { useCallback, useEffect, useState } from 'react'
import { language, t } from '../../../shared/i18n'
import type { Analytics as Numbers } from '../../../shared/types'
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
  useEffect(load, [load])
  const most = Math.max(1, ...(a?.weeks.map(w => w.meetings) ?? []))
  const talk = a ? a.talk.meMs + a.talk.themMs : 0
  const stat = (testId: string, label: string, value: string) => <div className="settings-row" data-testid={testId}>
    <p className="settings-label settings-row-copy">{label}</p><span className="analytics-value" data-testid={`${testId}-value`}>{value}</span>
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
      <h2 className="settings-section-heading">{t('Meetings')}</h2>
      <div className="settings-group">
        {stat('analytics-meetings', t('Meetings'), String(a.meetings))}
        {stat('analytics-hours', t('Time in meetings'), hours(a.ms))}
        {stat('analytics-without-notes', t('Meetings without notes'), String(a.withoutNotes))}
        {stat('analytics-talk', t('You spoke'), share(a.talk.meMs, talk))}
      </div>
      <h2 className="settings-section-heading">{t('Meetings per week')}</h2>
      <ol className="analytics-weeks settings-group" aria-label={t('Meetings per week')}>
        {a.weeks.map(w => <li key={w.start} data-testid="analytics-week" data-meetings={w.meetings} title={hours(w.ms)}>
          <span className="analytics-bar" style={{ height: `${Math.round(w.meetings / most * 100)}%` }} />
          <span className="analytics-week-count">{w.meetings}</span>
          <span className="analytics-week-label">{weekLabel(w.start)}</span>
        </li>)}
      </ol>
      {a.folders.length > 0 && <h2 className="settings-section-heading">{t('Folders')}</h2>}
      {table('analytics-folder', a.folders)}
      {a.people.length > 0 && <h2 className="settings-section-heading">{t('People')}</h2>}
      {table('analytics-person', a.people)}
      <h2 className="settings-section-heading">{t('Tasks')}</h2>
      <div className="settings-group">
        {stat('analytics-tasks-created', t('Tasks created'), String(a.tasks.created))}
        {stat('analytics-tasks-done', t('Tasks done'), String(a.tasks.done))}
        {stat('analytics-on-time', t('Done by their due date'), a.tasks.dueDone ? `${a.tasks.onTime} / ${a.tasks.dueDone}` : '–')}
      </div>
    </>}</LoadingContent>
  </div>
}
