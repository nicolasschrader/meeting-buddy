import { useContext, useState, type ReactNode } from 'react'
import { FolderGlyph } from '../components/FolderAppearance'
import { Agents, Bell, CalendarDays, ChevronRight, FileText, Globe, Mail, Plug, Share, Webhook } from '../components/Icons'
import { sendTaskToAgent } from '../components/TaskActionMenu'
import { TasksCard } from '../components/TasksCard'
import { toasts } from '../components/TrashToast'
import { WorkspaceSettingsDialog } from '../components/WorkspaceSettingsDialog'
import { agentRows, refreshAgentStatus, smartOf, useAgentStatus, useTaskList, type AgentTone } from '../buddyData'
import { WorkspaceFolders } from '../folders'
import { t } from '../../../shared/i18n'
import type { Folder, MeetingTask } from '../../../shared/types'

const DISPATCH_LIMIT = 8
const TONE_LABEL: Record<AgentTone, () => string> = { ready: () => t('Ready'), configured: () => t('Set up'), warn: () => t('Needs a look'), off: () => t('Off') }
const failed = () => { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }

/** Settings → Agents & Connections, first: whether each door into the meetings is open right now. Their switches and fields are the sections below it. */
export function AgentStatusOverview() {
  const status = useAgentStatus()
  const rows = Object.fromEntries(agentRows(status).map(row => [row.id, row]))
  return <>
    <h2 id="agents-status" className="settings-section-heading">{t('Live status')}</h2>
    <div className="settings-group" data-testid="agents-grid">
      <AgentCard id="mcp" icon={<Plug size={16} />} name={t('MCP server')} tone={rows.mcp.tone} detail={rows.mcp.detail}
        about={t('Claude, ChatGPT and other AI apps on this computer read your meetings through it.')} />
      <AgentCard id="api" icon={<Globe size={16} />} name={t('Local REST + SSE API')} tone={rows.api.tone} detail={rows.api.detail}
        about={t('Scripts and agents on this computer read meetings over HTTP and follow new ones as events.')} />
      <AgentCard id="webhook" icon={<Webhook size={16} />} name={t('Outbound webhooks')} tone={rows.webhook.tone} detail={rows.webhook.detail}
        about={t('Every finished summary and every task you hand over is posted to this address.')} />
      <AgentCard id="otter" icon={<Mail size={16} />} name={t('Otter Mail')} tone={rows.otter.tone} detail={rows.otter.detail}
        about={status.otter?.installed ? t('Follow-up emails open as drafts in Otter.') : t('Follow-up emails open in your mail app. Install Otter to draft them there.')} />
      {rows.reminders && <AgentCard id="reminders" icon={<Bell size={16} />} name={t('Apple Reminders')} tone={rows.reminders.tone} detail={rows.reminders.detail}
        about={t('Any task becomes a reminder from its menu, on every device signed in to your Apple account.')} />}
    </div>
  </>
}

/** Settings → Agents & Connections, last: the workspaces that act by themselves, and a place to try a hand-off. */
export function AgentsSettings({ go }: { go: (route: string) => void }) {
  const folders = useContext(WorkspaceFolders)
  const automated = (folders ?? []).filter(folder => smartOf(folder).automated)
  // the only place to give a workspace its AGENT.md or webhook: every folder is listed, the ones that act by themselves first
  const listed = [...automated, ...(folders ?? []).filter(folder => !smartOf(folder).automated)]
  const [editing, setEditing] = useState<Folder>()
  const tasks = useTaskList({ open: true })
  const [sending, setSending] = useState<string>()
  const dispatch = (task: MeetingTask) => {
    if (sending) return
    setSending(task.id)
    void sendTaskToAgent(task, go).catch(failed).finally(() => { setSending(undefined); refreshAgentStatus() })
  }
  return <div data-testid="agents-page">
    <h2 id="agents-automations" className="settings-section-heading">{t('Active workspace automations')}{folders && <span className="buddy-count ms-2">{automated.length}</span>}</h2>
    {!folders ? <div aria-hidden="true"><div className="buddy-skeleton" /></div>
      : !listed.length ? <div className="buddy-empty" data-testid="agents-no-automations">
          <strong>{t('No workspace acts by itself yet')}</strong>
          {t('Link a calendar to a workspace, give it an AGENT.md or a webhook, and it files meetings and briefs your agent without being asked.')}
        </div>
      : <ul className="buddy-list" data-testid="agents-automations-list">
          {listed.map(folder => {
            const smart = smartOf(folder), rules = folder.workspace?.agentMd?.trim()
            return <li key={folder.id} className="agent-flow" data-testid="agents-automation">
              <div className="agent-flow-head">
                <span className="agent-flow-glyph" data-folder-color={folder.color}><FolderGlyph appearance={folder} size={16} /></span>
                <strong>{folder.name}</strong>
                <span className="agent-flow-chips">
                  {smart.calendars > 0 && <span className="buddy-chip buddy-tint" data-hue="blue"><CalendarDays size={12} />{t('{count} calendars linked', { count: smart.calendars })}</span>}
                  {smart.agent && <span className="buddy-chip buddy-tint" data-hue="violet"><Agents size={12} />AGENT.md</span>}
                  {smart.webhook && <span className="buddy-chip buddy-tint" data-hue="green"><Webhook size={12} />{t('Webhook')}</span>}
                  {smart.template && <span className="buddy-chip quiet"><FileText size={12} />{t('Summary template')}</span>}
                </span>
                <span className="agent-flow-actions">
                  <button type="button" className="workspace-button" data-testid="agents-automation-edit" aria-haspopup="dialog" onClick={() => setEditing(folder)}>{t('Edit rules')}</button>
                  <button type="button" className="workspace-button" data-testid="agents-automation-open" onClick={() => go(`/folder/${folder.id}`)}>{t('Open workspace')}</button>
                </span>
              </div>
              {rules && <pre className="agent-flow-rules" data-testid="agents-automation-rules">{rules.split('\n').slice(0, 4).join('\n')}</pre>}
            </li>
          })}
        </ul>}

    <h2 id="agents-dispatch" className="settings-section-heading">{t('Quick dispatch')}</h2>
    <TasksCard title={t('Send an open task to your agent')} testId="agents-dispatch" list={tasks} tasks={tasks.tasks?.slice(0, DISPATCH_LIMIT)} go={go} foldKey="buddy.agentsDispatchOpen"
      empty={t('Nothing open to hand over. Tasks from your summaries show up here.')}
      rowAction={task => <button type="button" className="workspace-button agent-send" data-testid="agents-send" disabled={!!sending} aria-label={t('Send “{task}” to your agent', { task: task.text })} onClick={() => dispatch(task)}>
        <Share size={13} aria-hidden="true" />{sending === task.id ? t('Sending…') : t('Send to agent')}
      </button>}
      footer={(tasks.tasks?.length ?? 0) > DISPATCH_LIMIT ? <button type="button" className="ghost-btn rail-link" data-testid="agents-all-tasks" onClick={() => go('/timeline')}>{t('All tasks')}<ChevronRight size={12} className="rtl:-scale-x-100" aria-hidden="true" /></button> : undefined} />
    <p className="buddy-brief-note mt-2">{t('The task goes to its workspace’s webhook with that workspace’s AGENT.md, or to the webhook above.')}</p>
    {editing && <WorkspaceSettingsDialog folder={editing} agentFields onDone={() => setEditing(undefined)} />}
  </div>
}

/** One integration: what it is and whether it works right now. */
function AgentCard({ id, icon, name, tone, detail, about }: { id: string; icon: ReactNode; name: string; tone: AgentTone; detail: string; about: string }) {
  return <div className="settings-row agent-status-row" data-testid={`agents-card-${id}`} data-tone={tone}>
    <span className="agent-card-icon" aria-hidden="true">{icon}</span>
    <div className="settings-row-copy">
      <p className="settings-label">{name}</p>
      <p className="settings-description">{about}</p>
    </div>
    <p className="agent-card-status" data-testid={`agents-status-${id}`}><i className="agent-dot" data-tone={tone} aria-hidden="true" /><span>{TONE_LABEL[tone]()}</span>{detail && detail !== TONE_LABEL[tone]() && <span className="agent-card-detail">{detail}</span>}</p>
  </div>
}
