import { useEffect, useState, type FormEvent } from 'react'
import type { SummaryTemplate } from '../../../shared/templates'
import type { Folder, WorkspaceConfig } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { Checkbox } from './Checkbox'
import { ChevronDown } from './Icons'
import { Modal, ModalClose } from './Modal'
import { SettingsToggle } from './SettingsToggle'
import { toasts } from './TrashToast'

type Calendar = { id: string; name: string; source: string; color?: string }
const AGENT_EXAMPLE = '# When a new transcript lands here\n- Update the deal in the CRM with decisions and next steps\n- Draft the follow-up email to the main contact'
const validUrl = (url: string) => !url || /^https?:\/\/\S+$/i.test(url)

/** A folder as a Smart Workspace: which calendars feed it, how its summaries are shaped, and what its agent is told. */
/** agentFields: AGENT.md and the workspace webhook, shown only where Settings opens it (agent things live in Settings) */
export function WorkspaceSettingsDialog({ folder, onDone, agentFields = false }: { folder: Folder; onDone: () => void; agentFields?: boolean }) {
  const [config, setConfig] = useState<WorkspaceConfig>(() => folder.workspace ?? { calendarIds: [], autoAssign: true })
  const [calendars, setCalendars] = useState<Calendar[]>()
  const [templates, setTemplates] = useState<SummaryTemplate[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    let active = true
    void window.yogurt.folders.getWorkspace(folder.id).then(saved => { if (active && saved) setConfig(saved) }, () => {})
    void window.yogurt.templates.list().then(list => { if (active) setTemplates(list) }, () => {})
    if (window.yogurt.capabilities.calendar) void window.yogurt.calendar.list().then(r => { if (active) setCalendars(r.calendars) }, () => { if (active) setCalendars([]) })
    else setCalendars([])
    return () => { active = false }
  }, [folder.id])
  const patch = (change: Partial<WorkspaceConfig>) => { setConfig(c => ({ ...c, ...change })); setFailed(false) }
  // ids saved earlier whose calendar is not connected right now stay listed, so saving never drops them silently
  const listed: Calendar[] = [...(calendars ?? []), ...config.calendarIds.filter(id => !calendars?.some(c => c.id === id)).map(id => ({ id, name: id, source: t('Not connected') }))]
  const webhook = config.webhookUrl?.trim() ?? ''
  const invalid = !validUrl(webhook)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || invalid) return
    setBusy(true); setFailed(false)
    try {
      const agentMd = config.agentMd?.trim()
      const saved = await window.yogurt.folders.setWorkspace(folder.id, { calendarIds: config.calendarIds, autoAssign: config.autoAssign,
        ...(config.defaultTemplateId ? { defaultTemplateId: config.defaultTemplateId } : {}), ...(agentMd ? { agentMd } : {}), ...(webhook ? { webhookUrl: webhook } : {}) })
      if (!saved) throw new Error('not saved')
      toasts.add({ title: t('Workspace settings saved'), data: { testId: 'workspace-saved' } })
      setClosing(true)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <Modal testId="workspace-settings" title={t('Workspace settings')} description={t('“{folder}” can collect meetings by itself and tell your agent what to do with them.', { folder: folder.name })}
    busy={busy} closing={closing} onCancel={onDone}>
    <form onSubmit={e => void save(e)}>
      <div className="buddy-dialog-body">
        <div className="buddy-field">
          <div className="buddy-switch-row">
            <div>
              <p className="buddy-label" id="workspace-auto-label">{t('Auto-assign meetings from calendars')}</p>
              <p className="settings-description">{t('Meetings from the calendars you pick land in this workspace as soon as they are recorded.')}</p>
            </div>
            <SettingsToggle type="button" data-testid="workspace-auto" role="switch" aria-checked={config.autoAssign} aria-labelledby="workspace-auto-label"
              onClick={() => patch({ autoAssign: !config.autoAssign })} className="settings-toggle"><span className="settings-toggle-knob" /></SettingsToggle>
          </div>
          {!calendars ? null : listed.length ? <div role="group" aria-label={t('Calendars')} aria-disabled={!config.autoAssign} className="buddy-calendars" data-testid="workspace-calendars">
            {listed.map(calendar => <label key={calendar.id} style={calendar.color ? { ['--calendar-color' as string]: calendar.color } : undefined}>
              <Checkbox checked={config.calendarIds.includes(calendar.id)} disabled={!config.autoAssign}
                onChange={e => patch({ calendarIds: e.target.checked ? [...config.calendarIds, calendar.id] : config.calendarIds.filter(id => id !== calendar.id) })} />
              <span aria-hidden="true" /><span>{calendar.name}</span><small>{calendar.source}</small>
            </label>)}
          </div> : <>
            <input data-testid="workspace-calendar-ids" className="buddy-input" aria-label={t('Calendar names or IDs')} disabled={!config.autoAssign} placeholder={t('Calendar IDs, separated by commas')}
              value={config.calendarIds.join(', ')} onChange={e => patch({ calendarIds: e.target.value.split(',').map(id => id.trim()).filter(Boolean) })} />
            <p>{t('No calendars are connected yet. Connect one in Settings → Connections to pick it here.')}</p>
          </>}
        </div>

        <div className="buddy-field">
          <label htmlFor="workspace-template">{t('Default summary template')}</label>
          <span className="settings-select-wrap">
            <select id="workspace-template" data-testid="workspace-template" className="settings-select w-full" value={config.defaultTemplateId ?? ''} onChange={e => patch({ defaultTemplateId: e.target.value || undefined })}>
              <option value="">{t('Same as the rest of the app')}</option>
              {templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </span>
          <p>{templates.find(template => template.id === config.defaultTemplateId)?.description ?? t('Meetings in this workspace use it unless a meeting picks its own.')}</p>
        </div>

        {agentFields && <>
        <div className="buddy-field">
          <label htmlFor="workspace-agent">AGENT.md</label>
          <textarea id="workspace-agent" data-testid="workspace-agent" className="buddy-textarea mono" rows={7} spellCheck={false} maxLength={20_000} placeholder={AGENT_EXAMPLE}
            value={config.agentMd ?? ''} onChange={e => patch({ agentMd: e.target.value })} />
          <p>{t('Instructions for your agent: what it should do when a new transcript lands in this workspace. They travel with every summary and task sent on.')}</p>
        </div>

        <div className="buddy-field">
          <label htmlFor="workspace-webhook">{t('Workspace webhook URL')}</label>
          <input id="workspace-webhook" data-testid="workspace-webhook" className="buddy-input mono" dir="ltr" type="url" inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://"
            value={config.webhookUrl ?? ''} aria-invalid={invalid || undefined} aria-describedby={invalid ? 'workspace-webhook-error' : undefined} onChange={e => patch({ webhookUrl: e.target.value })} />
          {invalid ? <p id="workspace-webhook-error" role="alert" className="buddy-error">{t('The address must start with http:// or https://')}</p>
            : <p>{t('Optional. Leave it empty to use the webhook from Settings → Connections.')}</p>}
        </div>
        </>}
      </div>
      <div className="buddy-dialog-actions">
        {failed && <p role="alert" className="buddy-error">{t("Couldn't save your changes")}</p>}
        <ModalClose type="button" data-dialog-cancel data-testid="workspace-cancel" className="workspace-button" disabled={busy}>{t('Cancel')}</ModalClose>
        <button type="submit" data-testid="workspace-save" className="workspace-button primary" disabled={busy || invalid}>{busy ? t('Saving…') : t('Save')}</button>
      </div>
    </form>
  </Modal>
}
