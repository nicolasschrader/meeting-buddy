import { t } from '../../../shared/i18n'
import type { UpdateStatus } from '../../../shared/types'

export function updateLabel(status?: UpdateStatus) {
  const phase = status?.phase ?? (status?.state === 'downloading' ? 'downloading' : undefined)
  if (!phase) return
  if (phase === 'verifying') return t('Verifying…')
  if (phase === 'installing') return t('Installing…')
  if (phase === 'restarting') return t('Restarting…')
  const percent = status?.progress ?? status?.downloadPercent
  return percent == null ? t('Downloading…') : t('Downloading {percent}%…', { percent: Math.round(percent) })
}

export function UpdateProgress({ status }: { status: UpdateStatus }) {
  const label = updateLabel(status)
  const percent = status.progress ?? status.downloadPercent
  const showPercent = status.phase && status.phase !== 'downloading' && percent != null
  return <div role="status" className="update-progress" data-testid="updates-state" data-state={status.state}>
    <span>{label}{showPercent && ` ${Math.round(percent)}%`}</span>
    <progress max={100} value={percent} aria-label={label} />
  </div>
}
