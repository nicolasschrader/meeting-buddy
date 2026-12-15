import { InlineError } from '../components/InlineError'
import { changeMeetingRows, readMeetingRows, useMeetingRowMotion } from '../meetingRowMotion'
import { LoadingContent } from '../components/LoadingContent'
import { LibraryEmpty, MeetingListLoading } from './Home'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw, Trash2 } from '../components/Icons'
import type { MeetingCard, MeetingTask } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { osWords } from '../keys'
import { TRASH_DAYS } from '../../../shared/trash'
import { useScrollMemory } from '../useScrollMemory'
import { dayLabel } from '../dates'
import { DeleteNote } from '../components/DeleteNote'
import { Modal, ModalClose } from '../components/Modal'
import { PastCard } from './Home'
import { useMyName } from '../components/People'

/**
 * The Trash (Settings › Trash; /trash opens it): deleted meetings, then deleted tasks, the last deleted first. Each can
 * be restored (back in its folders, back in its list) or deleted for good; Empty Trash deletes them all. Main deletes one
 * by itself once it has been here TRASH_DAYS days.
 */
export function Trash({ open }: { open: (id: string) => void }) {
  const me = useMyName()
  const [failed, setFailed] = useState(false)
  const [cards, setCards] = useState<MeetingCard[]>()
  const scroll = useScrollMemory<HTMLDivElement>('trash', !!cards)
  const animateRows = useMeetingRowMotion(scroll, 'trash')
  const [deleting, setDeleting] = useState<MeetingCard>()
  const [emptying, setEmptying] = useState(false)
  const [tasks, setTasks] = useState<MeetingTask[]>([])
  const readTasks = useCallback(() => { void window.yogurt.tasks.trashed().then(setTasks, () => setTasks([])) }, [])
  useEffect(() => { readTasks(); return window.yogurt.tasks.onChange(readTasks) }, [readTasks])
  const sequence = useRef(0)
  const reload = useCallback(() => {
    const mine = ++sequence.current
    void readMeetingRows(() => window.yogurt.meetings.trashed()).then(cards => {
      if (mine !== sequence.current) return
      setFailed(false); animateRows(cards); setCards(cards)
    }).catch(() => { if (mine === sequence.current) setFailed(true) })
  }, [animateRows])
  useEffect(() => {
    reload()
    const off = window.yogurt.meetings.onChange(reload)
    return () => { off(); sequence.current++ }
  }, [reload])
  return <div data-testid="trash-page" className="settings-trash">
    <div className="native-library trash-library" ref={scroll}>
      {(!!cards?.length || tasks.length > 0) && <button data-testid="trash-empty" data-settings-item className="workspace-button no-drag trash-empty" onClick={() => setEmptying(true)}>{t('Empty Trash')}</button>}
      <p className="trash-note">{t('Meetings, notes and tasks in the Trash are deleted for good after {count} days.', { count: TRASH_DAYS })}</p>
      {failed && !!cards?.length && <InlineError testId="meetings-read-error" retry={reload} />}
      <LoadingContent pending={!cards && !failed} testId="meetings-loading" skeleton={<MeetingListLoading grouped={false} />} className="library-load">{!cards?.length ? tasks.length > 0 && !failed ? null : <LibraryEmpty testId="trash-none" icon={<Trash2 size={28} aria-hidden="true" />} title={t('The Trash is empty')} description={t('Deleted meetings stay here for a while, so you can bring them back.')} retry={failed ? reload : undefined} /> : <ul aria-label={t('Deleted meetings')}>
        {cards?.map((c) => <li key={c.id} data-row-id={c.id} data-testid="trash-row" className="native-meeting-row trash-row row-swap" tabIndex={0} title={dayLabel(c.startedAt)}>
          <PastCard c={c} onOpen={open} me={me} fixed />
          <div className="trash-actions row-swap-actions"><button data-testid="trash-restore" title={t('Restore')} className="ghost-btn workspace-icon" onClick={() => void changeMeetingRows('restore', [c.id], () => window.yogurt.meetings.restore(c.id))} aria-label={t('Restore')}>
            <RotateCcw size={14} aria-hidden="true" />
          </button>
          <button data-testid="trash-delete" className="ghost-btn workspace-icon meeting-delete" onClick={() => setDeleting(c)} aria-label={t('Delete now')} title={t('Delete now')}>
            <Trash2 size={14} aria-hidden="true" />
          </button></div>
        </li>)}
      </ul>}</LoadingContent>
      {tasks.length > 0 && <>
        <h2 className="settings-section-heading">{t('Tasks')}</h2>
        <ul aria-label={t('Deleted tasks')} className="settings-group" data-testid="trash-tasks">
          {tasks.map(task => <li key={task.id} data-testid="trash-task" className="settings-row trash-task row-swap" title={task.trashedAt ? dayLabel(task.trashedAt) : undefined}>
            <div className="settings-row-copy">
              <p className="trash-task-text">{task.text}</p>
              {task.meetingTitle && <p className="settings-description">{task.meetingTitle}</p>}
            </div>
            <div className="trash-actions row-swap-actions">
              <button data-testid="trash-task-restore" className="ghost-btn workspace-icon" title={t('Restore')} aria-label={t('Restore')} onClick={() => void window.yogurt.tasks.restore(task.id).then(readTasks)}>
                <RotateCcw size={14} aria-hidden="true" />
              </button>
              <button data-testid="trash-task-delete" className="ghost-btn workspace-icon meeting-delete" title={t('Delete now')} aria-label={t('Delete now')} onClick={() => void window.yogurt.tasks.erase([task.id]).then(readTasks)}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          </li>)}
        </ul>
      </>}
    </div>
    {deleting && <DeleteNote id={deleting.id} title={deleting.title} onDone={() => setDeleting(undefined)} />}
    {emptying && cards && <EmptyTrash ids={cards.map(c => c.id)} tasks={tasks.length} onDone={() => { setEmptying(false); readTasks() }} />}
  </div>
}

/** Empty Trash asks first, Cancel focused; a meeting that couldn't go stays in the Trash and says so */
function EmptyTrash({ ids, tasks, onDone }: { ids: string[]; tasks: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const yes = async () => {
    setBusy(true); setFailed(false)
    if (tasks) await window.yogurt.tasks.erase().catch(() => 0)
    const r = !ids.length ? { deleted: 0, failed: 0 } : await changeMeetingRows('delete', ids, () => window.yogurt.meetings.emptyTrash(), result => result.deleted ? ids : []).catch(() => ({ deleted: 0, failed: 1 }))
    setBusy(false)
    if (r.failed) setFailed(true)
    else onDone()
  }
  return <Modal testId="trash-empty-confirm" role="alertdialog" title={t('Empty the Trash?')}
    description={[ids.length ? osWords({ mac: t('{count} meetings, with their notes, transcripts and recordings, are removed from this Mac for good.', { count: ids.length }), other: t('{count} meetings, with their notes, transcripts and recordings, are removed from this computer for good.', { count: ids.length }) }) : '',
      tasks ? t('{count} tasks are deleted for good.', { count: tasks }) : ''].filter(Boolean).join(' ')} onCancel={onDone} busy={busy}>
    {failed && <p className="modal-error" role="alert">{t("Yogurt couldn't delete everything in the Trash.")}</p>}
    <div className="modal-actions">
      <button data-testid="trash-empty-yes" onClick={() => void yes()} disabled={busy} className="modal-button danger">{t('Empty Trash')}</button>
      <ModalClose data-testid="trash-empty-cancel" data-dialog-cancel disabled={busy} className="workspace-button">{t('Cancel')}</ModalClose>
    </div>
  </Modal>
}
