import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { FileText, Plus, X } from './Icons'
import { toasts } from './TrashToast'
import { t } from '../../../shared/i18n'
import type { MeetingAttachment } from '../../../shared/types'

/** The note's attachments chip, beside its date, people and folders: files and context notes that summaries and Ask read too. */
export function NoteAttachments({ meetingId }: { meetingId: string }) {
  const [items, setItems] = useState<MeetingAttachment[]>()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.yogurt.attachments.list(meetingId).then(list => { if (mine === seq.current) setItems(list) }, () => { if (mine === seq.current) setItems(current => current ?? []) })
  }, [meetingId])
  useEffect(() => { setItems(undefined); setOpen(false); setName(''); setText(''); load(); return () => { seq.current++ } }, [load])
  const failedToast = () => toasts.add({ title: t("Yogurt couldn't make that change. Try again.") })
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try { await fn() } catch { failedToast() } finally { setBusy(false); load() }
  }
  const addFile = () => run(() => window.yogurt.attachments.addFile(meetingId))
  const addText = (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    void run(async () => {
      if (!await window.yogurt.attachments.addText(meetingId, name.trim() || t('Context note'), text.trim())) throw new Error('not added')
      setName(''); setText('')
    })
  }
  const remove = (item: MeetingAttachment) => run(async () => { if (!await window.yogurt.attachments.remove(item.id)) throw new Error('not removed') })
  if (!items) return null
  const count = items.length
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger data-testid="note-attachments" className="note-chip flex max-w-64 items-center gap-1.5 rounded-md border border-line px-2.5 text-[13px] text-muted"
      aria-label={count ? t('{count} attachments', { count }) : t('Add attachments')} title={t('Attachments')}>
      <FileText size={14} aria-hidden="true" className="shrink-0" /><span className="truncate">{count ? t('{count} attachments', { count }) : t('Attach')}</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="start" sideOffset={8} collisionPadding={12} className="buddy-popover-positioner">
        <Popover.Popup className="menu-entry buddy-popover" data-anchor="start" data-testid="note-attachments-card" aria-label={t('Attachments')}>
          <h3>{t('Attachments')}</h3>
          {count ? <ul className="buddy-attachments" data-testid="note-attachment-list">
            {items.map(item => <li key={item.id} className="buddy-attachment">
              <span className="buddy-attachment-kind" aria-hidden="true">{item.kind === 'text' ? t('Note') : item.kind}</span>
              <div className="min-w-0"><strong title={item.path ?? item.name}>{item.name}</strong>{item.textExcerpt && <p>{item.textExcerpt}</p>}</div>
              <button type="button" className="ghost-btn workspace-icon" disabled={busy} aria-label={t('Remove {name}', { name: item.name })} title={t('Remove')} onClick={() => void remove(item)}><X size={13} aria-hidden="true" /></button>
            </li>)}
          </ul> : <p className="buddy-popover-hint mb-2.5 mt-0">{t('Add a brief, a deck export or a quick note. Summaries and Ask read attachments along with the transcript.')}</p>}
          <form className="buddy-attach-form" onSubmit={addText}>
            <input className="buddy-input" data-testid="note-attachment-name" aria-label={t('Name of the note')} placeholder={t('Context note')} maxLength={200} value={name} onChange={e => setName(e.target.value)} />
            <textarea className="buddy-textarea" data-testid="note-attachment-text" aria-label={t('Quick context note')} placeholder={t('Paste or type context for this meeting…')} rows={3} value={text} onChange={e => setText(e.target.value)} />
            <div className="buddy-attach-actions">
              <button type="button" data-testid="note-attachment-file" className="workspace-button" disabled={busy} onClick={() => void addFile()}><Plus size={14} aria-hidden="true" />{t('Add file')}</button>
              <button type="submit" data-testid="note-attachment-add" className="workspace-button primary" disabled={busy || !text.trim()}>{t('Add note')}</button>
            </div>
          </form>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
