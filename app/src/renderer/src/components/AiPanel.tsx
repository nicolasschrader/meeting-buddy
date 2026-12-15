import { useEffect, useState } from 'react'
import { AskConversation } from './AskConversation'
import { InlineError } from './InlineError'
import { ChevronDown } from './Icons'
import { Logo } from './Logo'
import { askHomeConversation } from '../../../shared/askPresentation'
import { dayLabel, timeOf } from '../dates'
import { t } from '../../../shared/i18n'
import type { AgentProviderConfig, AgentProviderId, NotesProvider, ProposedChange } from '../../../shared/types'
import { osWords } from '../keys'

/** The model that answers, by name only: it is chosen in Settings */
export function modelName(p: { notesProvider: NotesProvider; agentProviders: Partial<Record<AgentProviderId, AgentProviderConfig>> }): string {
  if (p.notesProvider === 'claude' || p.notesProvider === 'codex') {
    const brand = p.notesProvider === 'claude' ? 'Claude' : 'Codex', model = p.agentProviders[p.notesProvider]?.model?.trim()
    return model ? `${brand} · ${model}` : brand
  }
  return p.notesProvider === 'off' ? t('Off') : osWords({ mac: t('On this Mac'), other: t('On this computer') })
}

/** what a proposal does, in a few words */
function action(p: ProposedChange): string {
  if (p.tool === 'create_task') return t('Add task')
  if (p.tool === 'append_to_note') return t('Add to note')
  if (p.tool === 'complete_task') return p.args.done === false ? t('Mark not done') : t('Mark done')
  return p.args.trash === true ? t('Move to Trash') : t('Change task')
}
/** its due day or time and priority, as set by the proposal */
function details(p: ProposedChange): string[] {
  const out: string[] = []
  const due = p.args.due
  if (due === '') out.push(t('No date'))
  if (typeof due === 'string' && due) {
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T12:00:00`).getTime() : Date.parse(due)
    if (Number.isFinite(ms)) out.push(due.length > 10 ? `${dayLabel(ms)} · ${timeOf(ms)}` : dayLabel(ms))
  }
  const priority = ({ none: t('No priority'), high: t('High'), medium: t('Medium'), low: t('Low') } as Record<string, string>)[String(p.args.priority)]
  if (priority) out.push(priority)
  if (p.args.waiting === true) out.push(t('Waiting'))
  if (p.args.waiting === false) out.push(t('No longer waiting'))
  if (p.args.description === '') out.push(t('No description'))
  return out
}
/** text the proposal writes, shown before Apply: a task's new words, a description, what goes into a note */
const clip = (v: unknown, max = 240) => { const s = typeof v === 'string' ? v.trim() : ''; return s.length > max ? `${s.slice(0, max)}…` : s }

/** text the proposal writes, all of it on asking: Apply writes exactly this */
function Written({ text, lead = '', testId }: { text: string; lead?: string; testId?: string }) {
  const [all, setAll] = useState(false)
  const short = clip(text)
  return <>
    <p className="ai-proposal-text" data-testid={testId}>{lead}{all ? text.trim() : short}</p>
    {!all && short !== text.trim() && <button type="button" className="ai-proposal-more" data-testid="proposed-more" onClick={() => setAll(true)}>{t('Show all')}</button>}
  </>
}

/** The changes Buddy proposes: each applied, exactly as shown, or rejected by the person */
export function ProposedChanges() {
  const [list, setList] = useState<ProposedChange[]>([])
  useEffect(() => {
    let active = true
    const off = window.yogurt.proposals.onChange(l => { active = false; setList(l) })
    void window.yogurt.proposals.list().then(l => { if (active) setList(l) })
    return off
  }, [])
  if (!list.length) return null
  return <section className="ai-proposals" data-testid="proposed-changes" aria-labelledby="ai-proposals-title">
    <h3 id="ai-proposals-title">{t('Proposed changes')}</h3>
    <ul>{list.map(p => {
      const day = p.tool === 'append_to_note' && typeof p.args.date === 'string' ? Date.parse(`${p.args.date}T12:00:00`) : NaN
      const open = p.status === 'pending' || p.status === 'failed'
      return <li key={p.id} className="ai-proposal" data-testid="proposed-change" data-status={p.status}>
        <p className="ai-proposal-action">{action(p)}</p>
        {p.subject && <p className="ai-proposal-subject">{Number.isFinite(day) ? dayLabel(day) : p.subject}</p>}
        {p.target && <p className="ai-proposal-details" data-testid="proposed-target">{p.target}</p>}
        {p.tool === 'update_task' && clip(p.args.text) && <Written testId="proposed-text" lead="→ " text={String(p.args.text)} />}
        {p.tool === 'append_to_note' && clip(p.args.markdown) && <Written testId="proposed-text" text={String(p.args.markdown)} />}
        {p.tool === 'update_task' && clip(p.args.description) && <Written lead={`${t('Description')}: `} text={String(p.args.description)} />}
        {details(p).length > 0 && <p className="ai-proposal-details">{details(p).join(' · ')}</p>}
        {p.status === 'failed' && <InlineError testId="proposed-error"><span>{t("Couldn't apply this change.")}</span></InlineError>}
        {open ? <div className="ai-proposal-actions">
          <button type="button" className="workspace-button" data-testid="proposed-reject" onClick={() => void window.yogurt.proposals.reject(p.id)}>{t('Reject')}</button>
          <button type="button" className="workspace-button primary" data-testid="proposed-apply" onClick={() => void window.yogurt.proposals.apply(p.id)}>{t('Apply')}</button>
        </div> : <p className="ai-proposal-status" role="status">{p.status === 'applying' ? t('Applying…') : p.status === 'applied' ? t('Applied') : t('Rejected')}</p>}
      </li>
    })}</ul>
  </section>
}

/** Ask Buddy in the right-hand card: the same conversation as the Ask page, with the changes it proposes above it */
export function AiPanel({ go }: { go: (route: string) => void }) {
  const [id, setId] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [model, setModel] = useState<string>()
  useEffect(() => {
    let active = true
    setFailed(false)
    void askHomeConversation(window.yogurt.conversations).then(cid => { if (active) setId(cid) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [attempt])
  useEffect(() => { void window.yogurt.settings.get().then(s => setModel(modelName(s))).catch(() => {}) }, [])
  return <div className="rail-ai" data-testid="ai-panel">
    <ProposedChanges />
    {failed ? <InlineError testId="ai-panel-error"><span>{t("Couldn't load this conversation.")}</span>
      <button className="workspace-button" onClick={() => setAttempt(n => n + 1)}>{t('Try again')}</button>
    </InlineError>
      : id && <AskConversation key={id} id={id} panel onSelect={setId}
        panelIntro={<div className="rail-ai-intro"><Logo size={60} />{t('Ask Buddy')}</div>}
        modelChip={<button type="button" className="rail-ai-model-name" data-testid="ai-panel-model" title={t('Change the model in Settings')} onClick={() => go('/settings/ai')}>
          <span className="truncate">{model ?? '…'}</span><ChevronDown size={12} aria-hidden="true" />
        </button>} onDeleted={() => { setId(undefined); setAttempt(n => n + 1) }}
        onExpand={() => go(`/chat/${id}`)} onSource={s => go(`/note/${s.meetingId}`)} />}
  </div>
}
