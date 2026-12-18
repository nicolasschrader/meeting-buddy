import { useCallback, useEffect, useState } from 'react'
import type { McpStatus } from '../../../../shared/types'
import { t } from '../../../../shared/i18n'
import { setAgentStatus } from '../../buddyData'
import { Check, Copy } from '../../components/Icons'
import { LoadingContent } from '../../components/LoadingContent'
import { SettingsToggle } from '../../components/SettingsToggle'
import { Swap, SwapText } from '../../components/Swap'
import { osWords } from '../../keys'
import { useSettingSave } from './useSettingSave'

/** Settings › General: AI apps on this computer reading (and, when allowed, changing) meetings through MCP */
export function AiApps() {
  const [status, setStatus] = useState<McpStatus>()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    void window.yogurt.mcp.status().then(setStatus)
    return window.yogurt.mcp.onClients((clients) => setStatus((s) => s && { ...s, clients }))
  }, [])
  const change = useSettingSave('ai-apps-retry', useCallback(() => { void window.yogurt.mcp.status().then(setStatus) }, []))
  const toggle = () => status && change.save(async () => {
    const next = await window.yogurt.mcp.set(!status.enabled)
    setStatus(s => s && { ...s, enabled: next.enabled, command: next.command })
    setAgentStatus({ mcp: { ...status, enabled: next.enabled, command: next.command } })
  })
  const toggleChanges = () => status && change.save(async () => {
    const next = await window.yogurt.mcp.setChanges(!status.changes)
    setStatus(s => s && { ...s, changes: next.changes })
  }, 'ai-apps-changes-retry')
  const copy = () => { if (status) void navigator.clipboard.writeText(status.command).then(() => setCopied(true)) }
  const on = !!status?.enabled
  return (
    <>
      <h2 className="settings-section-heading">{t('AI apps')}</h2>
      <LoadingContent pending={!status} testId="ai-apps-loading"><div data-testid="ai-apps" className="settings-group">
        <div className="settings-row">
          <div className="settings-row-copy">
            <p className="settings-label">{t('Let AI apps read your meetings')}</p>
            <p className="settings-description">{osWords({ mac: t('Apps on this Mac can read your meetings, notes, transcripts and recordings. If an app uses an online AI, what it reads goes to that AI.'), other: t('Apps on this computer can read your meetings, notes, transcripts and recordings. If an app uses an online AI, what it reads goes to that AI.') })}</p>
          </div>
          <SettingsToggle data-testid="ai-apps-toggle" role="switch" aria-checked={on} aria-label={t('Let AI apps read your meetings')} onClick={toggle} className="settings-toggle">
            <span className="settings-toggle-knob" />
          </SettingsToggle>
        </div>

        {on && status &&
          <div className="settings-row">
            <div className="settings-row-copy">
              <p className="settings-label">{t('Let AI apps make changes')}</p>
              <p className="settings-description">{t('They can file and rename meetings, edit notes, start and stop recording, and bring in meetings from other notes apps. Nothing is deleted for good: removed meetings go to the Trash.')}</p>
            </div>
            <SettingsToggle data-testid="ai-apps-changes-toggle" role="switch" aria-checked={status.changes} aria-label={t('Let AI apps make changes')} onClick={toggleChanges} className="settings-toggle">
              <span className="settings-toggle-knob" />
            </SettingsToggle>
          </div>
        }
        {on && status &&
          <div className="settings-row">
            <div className="settings-row-copy">
              <p className="settings-description">{t('Copy this command and add it as a local MCP server in your AI app.')}</p>
              <div className="mt-3 flex min-w-0 items-center gap-2 rounded-md border border-line bg-bg p-1.5">
                <input data-testid="ai-apps-command" data-settings-item aria-label={t('MCP command')} dir="ltr" readOnly value={status.command} className="min-w-0 flex-1 bg-transparent px-2 font-mono text-[12px] text-muted" />
                <button data-testid="ai-apps-copy" onClick={copy} className="workspace-button shrink-0">
                  <Swap show={copied ? 'done' : 'copy'} options={{ copy: <Copy size={14} className="text-muted" />, done: <Check size={14} className="text-muted" /> }} /><SwapText text={copied ? t('Copied') : t('Copy')} widest={t('Copied')} />
                </button>
              </div>
              {status.clients.length > 0 && <p data-testid="ai-apps-clients" data-settings-item aria-live="polite" className="mt-3 text-[12px] leading-[18px] text-muted">
                {t('Connected apps · {apps}', { apps: [...new Set(status.clients)].join(', ') })}
              </p>}
            </div>
          </div>
        }
      </div></LoadingContent>
    </>
  )
}

/** Settings › AI: whether the changes Buddy proposes in its panel wait for the person to apply them (on unless turned off) */
export function AssistantChanges() {
  const [on, setOn] = useState<boolean>()
  const refresh = useCallback(() => { void window.yogurt.proposals.confirm().then(setOn) }, [])
  useEffect(refresh, [refresh])
  const change = useSettingSave('assistant-confirm-retry', refresh)
  const toggle = () => { if (on !== undefined) void change.save(async () => setOn(await window.yogurt.proposals.setConfirm(!on))) }
  return (
    <>
      <h2 className="settings-section-heading">{t('Ask Buddy')}</h2>
      <LoadingContent pending={on === undefined} testId="assistant-loading"><div className="settings-group">
        <div className="settings-row">
          <div className="settings-row-copy">
            <p className="settings-label">{t('Ask before applying changes')}</p>
            <p className="settings-description">{t('Changes Buddy proposes to your tasks and notes wait for you to apply them. Turned off, they apply at once while AI apps may make changes. Moving a task to the Trash always waits for you.')}</p>
          </div>
          <SettingsToggle data-testid="assistant-confirm-toggle" role="switch" aria-checked={!!on} aria-label={t('Ask before applying changes')} onClick={toggle} className="settings-toggle">
            <span className="settings-toggle-knob" />
          </SettingsToggle>
        </div>
      </div></LoadingContent>
    </>
  )
}
