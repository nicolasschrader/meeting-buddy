import { urgencies, urgencyLabel } from './TaskDetails'
import { TimeBlock } from './TimeBlock'
import { useRef, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Bell, Check, Clock, Copy, Ellipsis, MeetingFile, Pencil, Share, Star, Trash2 } from './Icons'
import { Modal, ModalClose } from './Modal'
import { toasts } from './TrashToast'
import { t } from '../../../shared/i18n'
import type { EmailDraft, MeetingTask } from '../../../shared/types'

const emailText = (draft: EmailDraft) => `${draft.to ? `${t('To')}: ${draft.to}\n` : ''}${t('Subject')}: ${draft.subject}\n\n${draft.body}`
const say = (title: string, testId?: string) => toasts.add({ title, ...(testId ? { data: { testId } } : {}) })

/** Hand a task to the agent behind its workspace's webhook (else the global one), and say what came of it. */
export async function sendTaskToAgent(task: MeetingTask, go: (route: string) => void): Promise<boolean> {
  const r = await window.yogurt.tasks.sendToAgent(task.id)
  if (r.ok) { say(t('Sent to your agent'), 'task-agent-sent'); return true }
  // no address anywhere: say where to set one
  if (!r.url) {
    const id = toasts.add({ title: [t('Settings'), t('General'), t('Agent webhooks')].join(' → '), timeout: 8000, data: { testId: 'task-agent-setup' },
      actionProps: { children: t('Settings'), onClick: () => { go('/settings'); toasts.close(id) } } })
    return false
  }
  say(r.error ? t("The agent didn't take it: {error}", { error: r.error }) : t("The agent didn't take it (status {status}).", { status: r.status ?? '?' }), 'task-agent-failed')
  return false
}

/** What can be done with a task: waiting on someone, a reminder, a follow-up email, its meeting, or deleting it. */
export function TaskActionMenu({ task, go }: { task: MeetingTask; go: (route: string) => void }) {
  const [planning, setPlanning] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<EmailDraft>()
  const [deleting, setDeleting] = useState(false)
  /** one action at a time; anything that throws ends as a plain message */
  const run = (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    void fn().catch(() => say(t("Yogurt couldn't make that change. Try again."))).finally(() => setBusy(false))
  }
  const draft = async () => {
    const d = await window.yogurt.tasks.draftEmail(task.id)
    if (!d) say(t("Yogurt couldn't write the email. Try again."))
    return d
  }
  const copy = async (d: EmailDraft) => { await navigator.clipboard.writeText(emailText(d)); say(t('Email copied'), 'task-email-copied') }

  const remind = () => run(async () => {
    const r = await window.yogurt.tasks.createReminder(task.id)
    if (r.ok) say(t('Added to “{list}” in Reminders', { list: r.listName }), 'task-reminder-created')
    else say(r.error ? t("Reminders didn't take it: {error}", { error: r.error }) : t("Yogurt couldn't create the reminder. Try again."), 'task-reminder-failed')
  })
  const openDraft = () => run(async () => {
    const d = await draft()
    if (!d) return
    const r = await window.yogurt.otter.openDraft({ ...(d.to ? { to: d.to } : {}), subject: d.subject, body: d.body }).catch(() => undefined)
    if (r?.ok) say(r.via === 'otter' ? t('Draft opened in Otter') : t('Draft opened in your mail app'), 'task-email-opened')
    // no mail app took it: the draft is shown here instead, ready to copy
    else setPreview(d)
  })
  const wait = () => run(async () => { if (!await window.yogurt.tasks.update(task.id, { waiting: task.waitingSince == null })) throw new Error('not saved') })
  const copyEmail = () => run(async () => { const d = await draft(); if (d) await copy(d) })
  const favorite = () => run(async () => { if (!await window.yogurt.favorites.set('task', task.id, task.favoritedAt == null)) throw new Error('not saved') })
  // to the Trash, where it can be restored for a while; it asks first
  const remove = () => run(async () => {
    if (!await window.yogurt.tasks.delete(task.id)) throw new Error('not deleted')
    say(t('Moved to the Trash'), 'task-deleted')
  })

  return <>
    <Menu.Root modal={false}>
      <Menu.Trigger ref={button} data-testid="task-menu" className="ghost-btn workspace-icon buddy-task-more" aria-label={t('Actions for “{task}”', { task: task.text })} title={t('More')}>
        <Ellipsis size={16} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={12} className="ask-menu-positioner">
          <Menu.Popup className="menu-entry ask-actions-menu buddy-menu" aria-label={t('Task actions')} finalFocus={preview || deleting || planning ? false : button}>
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger><Clock size={14} />{t('Urgency')} ›</Menu.SubmenuTrigger>
              <Menu.Portal><Menu.Positioner className="buddy-popover-positioner"><Menu.Popup className="menu-entry ask-actions-menu buddy-menu">
                {[...urgencies, null].map(u => <Menu.Item key={u ?? 'none'} onClick={() => run(async () => {
                  if (!await window.yogurt.tasks.setUrgency(task.id, u)) throw new Error()
                })}>{(task.urgency ?? null) === u && <Check size={14} />}{u ? urgencyLabel(u) : t('No urgency')}</Menu.Item>)}
              </Menu.Popup></Menu.Positioner></Menu.Portal>
            </Menu.SubmenuRoot>
            <Menu.Item onClick={() => setPlanning(true)}><Clock size={14} />{t('Plan time')}</Menu.Item>
            {!task.done && <Menu.Item data-testid="task-waiting" onClick={wait}><Clock size={14} aria-hidden="true" />{task.waitingSince == null ? t('Mark waiting') : t('No longer waiting')}</Menu.Item>}
            {window.yogurt.platform === 'darwin' && <Menu.Item data-testid="task-reminder" onClick={remind}>
              {task.reminderId ? <Check size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}{task.reminderId ? t('Create another reminder') : t('Create Apple Reminder')}
            </Menu.Item>}
            {!task.done && <Menu.Item data-testid="task-send-agent" onClick={() => run(async () => { await sendTaskToAgent(task, go) })}><Share size={14} aria-hidden="true" />{t('Send to agent')}</Menu.Item>}
            <Menu.Item data-testid="task-draft-email" onClick={openDraft}><Pencil size={14} aria-hidden="true" />{t('Draft follow-up email')}</Menu.Item>
            <Menu.Item data-testid="task-copy-email" onClick={copyEmail}><Copy size={14} aria-hidden="true" />{t('Copy email')}</Menu.Item>
            <Menu.Item data-testid="task-favorite" onClick={favorite}><Star size={14} fill={task.favoritedAt == null ? 'none' : 'currentColor'} aria-hidden="true" />{task.favoritedAt == null ? t('Add to Favorites') : t('Remove from Favorites')}</Menu.Item>
            {task.meetingId && <Menu.Item data-testid="task-open-meeting" onClick={() => go(`/note/${task.meetingId}`)}><MeetingFile size={14} aria-hidden="true" />{t('Open meeting')}</Menu.Item>}
            <Menu.Separator />
            <Menu.Item data-testid="task-delete" className="text-danger" onClick={() => setDeleting(true)}><Trash2 size={14} aria-hidden="true" />{t('Delete')}</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
    {planning && <TimeBlock task={task} close={() => { setPlanning(false); button.current?.focus() }} />}
    {deleting && <Modal testId="task-delete-confirm" role="alertdialog" title={t('Delete this task?')} description={t('“{task}” moves to the Trash.', { task: task.text })}
      busy={busy} onCancel={() => { setDeleting(false); button.current?.focus({ preventScroll: true }) }}>
      <div className="modal-actions">
        <button type="button" data-testid="task-delete-yes" className="modal-button danger" disabled={busy} onClick={remove}>{t('Delete')}</button>
        <ModalClose type="button" data-dialog-cancel data-testid="task-delete-cancel" className="workspace-button" disabled={busy}>{t('Cancel')}</ModalClose>
      </div>
    </Modal>}
    {preview && <Modal testId="task-email-preview" title={t('Follow-up email')} description={t('No mail app opened the draft. Copy it, or try again.')}
      onCancel={() => { setPreview(undefined); button.current?.focus({ preventScroll: true }) }}>
      <div className="buddy-email">
        <dl>
          {preview.to && <><dt>{t('To')}</dt><dd>{preview.to}</dd></>}
          <dt>{t('Subject')}</dt><dd>{preview.subject}</dd>
        </dl>
        <pre>{preview.body}</pre>
      </div>
      <div className="buddy-dialog-actions">
        <ModalClose data-dialog-cancel className="workspace-button">{t('Close')}</ModalClose>
        <button type="button" data-dialog-focus data-testid="task-email-copy" className="workspace-button primary" onClick={() => run(() => copy(preview))}>{t('Copy email')}</button>
      </div>
    </Modal>}
  </>
}
