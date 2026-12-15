import { useState } from 'react'
import { t } from '../../../../shared/i18n'
import { TRASH_DAYS } from '../../../../shared/trash'
import type { MarkdownImportFile } from '../../../../shared/types'
import { RemindersSyncCard } from '../../components/RemindersSyncCard'
import { Checkbox } from '../../components/Checkbox'
import { Download, Upload } from '../../components/Icons'

type Said = { kind: 'done' | 'error'; text: string }
const Status = ({ said, testId }: { said?: Said; testId: string }) => said
  ? <p data-testid={testId} data-kind={said.kind} role={said.kind === 'error' ? 'alert' : 'status'} className="settings-description">{said.text}</p> : null

/** Settings › Tasks: every task out as a CSV file; deleted ones wait in the Trash */
export function TasksPage() {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Said>()
  const exportCsv = async () => {
    setBusy(true); setSaid(undefined)
    const r = await window.yogurt.tasks.exportCsv().catch(() => ({ ok: false as const, error: 'failed' as const }))
    setBusy(false)
    if (r.ok) setSaid({ kind: 'done', text: t('Saved {count} tasks.', { count: r.tasks }) })
    else if (r.error !== 'cancelled') setSaid({ kind: 'error', text: t("Couldn't save the file. Try again, or pick another place.") })
  }
  return <>
    <RemindersSyncCard />
    <div className="settings-group">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Export tasks as CSV')}</p>
          <p className="settings-description">{t('Every task, open and done, in one file a spreadsheet opens.')}</p>
          <Status said={said} testId="tasks-csv-said" />
        </div>
        <button data-testid="tasks-export-csv" disabled={busy} onClick={() => void exportCsv()} className="workspace-button settings-action"><Download size={14} aria-hidden="true" />{t('Export')}</button>
      </div>
    </div>
    <p className="settings-privacy">{t('Deleted tasks stay in the Trash for {count} days, then they’re deleted for good.', { count: TRASH_DAYS })}</p>
  </>
}

/** Settings › Import & export: Markdown files in as notes, after a look at what each one brings */
export function DataPage() {
  const [files, setFiles] = useState<MarkdownImportFile[]>()
  const [keep, setKeep] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Said>()
  const [dropped, setDropped] = useState(0)
  const pick = async () => {
    setBusy(true); setSaid(undefined)
    const r = await window.yogurt.markdownImport.pick().catch(() => ({ ok: false as const, error: 'failed' as const }))
    setBusy(false)
    // one imported before is left out unless ticked again
    if (r.ok) { setFiles(r.files); setDropped(r.dropped); setKeep(new Set(r.files.filter(f => !f.error && !f.duplicate).map(f => f.id))) }
    else if (r.error !== 'cancelled') setSaid({ kind: 'error', text: t("Couldn't read those files.") })
  }
  const run = async () => {
    setBusy(true)
    const r = await window.yogurt.markdownImport.run([...keep]).catch(() => undefined)
    setBusy(false)
    if (!r) { setSaid({ kind: 'error', text: t("Couldn't read those files.") }); return }
    setFiles(undefined)
    setSaid({ kind: 'done', text: t('Added {count} notes.', { count: r.notes }) + (r.tasks ? ' ' + t('Their “- [ ]” lines made {count} tasks.', { count: r.tasks }) : '') })
  }
  const toggle = (id: string) => setKeep(k => { const next = new Set(k); if (!next.delete(id)) next.add(id); return next })
  return <>
    <h2 className="settings-section-heading">{t('Markdown')}</h2>
    <div className="settings-group" data-testid="markdown-import">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Import Markdown')}</p>
          <p className="settings-description">{t('Each file becomes a note. Its “- [ ]” lines become tasks.')}</p>
          <Status said={said} testId="markdown-import-said" />
        </div>
        {!files && <button data-testid="markdown-import-pick" disabled={busy} onClick={() => void pick()} className="workspace-button settings-action"><Upload size={14} aria-hidden="true" />{t('Choose files…')}</button>}
      </div>
      {files && <>
        <ul className="settings-import-preview" data-testid="markdown-import-preview" aria-label={t('Import Markdown')}>
          {files.map((f, i) => <li key={f.id || f.name + i} className="settings-row" data-testid="markdown-import-file">
            <Checkbox checked={keep.has(f.id)} disabled={!!f.error} onChange={() => toggle(f.id)} aria-label={f.title || f.name} />
            <div className="settings-row-copy">
              <p className="settings-import-title">{f.error ? f.name : f.title}</p>
              <p className="settings-description">{f.error ? (f.error === 'too-big' ? t('Too big to import') : t('Not readable as text'))
                : [f.duplicate ? t('Imported before') : '', f.name, f.tasks ? t('{count} tasks', { count: f.tasks }) : '', f.preview].filter(Boolean).join(' · ')}</p>
            </div>
          </li>)}
        </ul>
        {dropped > 0 && <p className="settings-row settings-description" data-testid="markdown-import-dropped">{t('Only the first {max} files are listed. Left out: {left}.', { max: files.length, left: dropped })}</p>}
        <div className="settings-row settings-import-actions">
          <button data-testid="markdown-import-cancel" disabled={busy} onClick={() => setFiles(undefined)} className="workspace-button">{t('Cancel')}</button>
          <button data-testid="markdown-import-run" disabled={busy || !keep.size} onClick={() => void run()} className="workspace-button primary">{t('Import {count} notes', { count: keep.size })}</button>
        </div>
      </>}
    </div>
  </>
}
