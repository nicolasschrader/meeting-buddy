import { useCallback, useEffect, useState } from 'react'
import { ChevronDown } from './Icons'
import type { AgentProbeResult, AgentProviderConfig, AgentProviderId, NotesProvider } from '../../../shared/types'

const PROVIDER_DESCRIPTIONS: Record<NotesProvider, string> = {
  local: 'Runs an open-weight model on this computer. Nothing leaves it.',
  claude: 'Uses your local Claude Code CLI via the Claude Agent SDK. No API key or local LLM download needed.',
  codex: 'Uses your local Codex CLI app-server login. No OpenAI API key or local LLM download needed.',
  off: 'Disables summaries and Ask. No local LLM is downloaded; existing models can be removed in Storage.',
}

export function NotesProviderSettings({
  provider,
  agentProviders,
  disabled,
  onProviderChange,
  onAgentConfigChange,
}: {
  provider: NotesProvider
  agentProviders: Record<AgentProviderId, AgentProviderConfig>
  disabled?: boolean
  onProviderChange(next: NotesProvider): Promise<void> | void
  onAgentConfigChange(id: AgentProviderId, next: AgentProviderConfig): void
}) {
  const agentId: AgentProviderId | null = provider === 'claude' || provider === 'codex' ? provider : null
  const config = agentId ? agentProviders[agentId] : undefined
  const [probe, setProbe] = useState<AgentProbeResult | null>(null)
  const [probing, setProbing] = useState(false)
  const [binaryDraft, setBinaryDraft] = useState(config?.binaryPath ?? '')

  useEffect(() => {
    setBinaryDraft(config?.binaryPath ?? '')
  }, [agentId, config?.binaryPath])

  const runProbe = useCallback(async (id: AgentProviderId) => {
    setProbing(true)
    try {
      const res = await window.yogurt.settings.probeAgent(id)
      setProbe(res)
    } catch (err) {
      setProbe({ provider: id, installed: false, models: [], error: err instanceof Error ? err.message : String(err) })
    } finally {
      setProbing(false)
    }
  }, [])

  useEffect(() => {
    if (!agentId) { setProbe(null); return }
    void runProbe(agentId)
  }, [agentId, runProbe])

  const activeProbe = probe && probe.provider === agentId ? probe : null
  const models = activeProbe?.models?.length
    ? activeProbe.models
    : [{ id: '', label: agentId === 'claude' ? 'Default (Claude Code)' : 'Default (Codex)', isDefault: true }]
  const selectedModel = config?.model ?? ''
  const hasSelectedInList = models.some(m => m.id === selectedModel)
  const modelOptions = hasSelectedInList ? models : [...models, { id: selectedModel, label: selectedModel }]

  const saveModel = async (model: string) => {
    if (!agentId) return
    const saved = await window.yogurt.settings.setAgentConfig(agentId, { model })
    onAgentConfigChange(agentId, saved)
  }

  const saveBinaryPath = async () => {
    if (!agentId) return
    const trimmed = binaryDraft.trim()
    if (trimmed === (config?.binaryPath ?? '')) return
    const saved = await window.yogurt.settings.setAgentConfig(agentId, { binaryPath: trimmed })
    onAgentConfigChange(agentId, saved)
    void runProbe(agentId)
  }

  const statusText = () => {
    if (!agentId) return null
    if (probing) return agentId === 'claude' ? 'Checking Claude Code…' : 'Checking Codex…'
    if (!activeProbe) return null
    if (!activeProbe.installed) {
      return agentId === 'claude'
        ? `Claude Code not found (${activeProbe.error || 'install Claude Code CLI'}).`
        : `Codex CLI not found (${activeProbe.error || 'install Codex CLI'}).`
    }
    const parts = [
      agentId === 'claude' ? 'Claude Code' : 'Codex',
      activeProbe.version ? `v${activeProbe.version}` : null,
      activeProbe.auth ?? null,
      activeProbe.email ? `(${activeProbe.email})` : null,
    ].filter(Boolean)
    return activeProbe.error ? `${parts.join(' · ')} — ${activeProbe.error}` : parts.join(' · ')
  }

  return <>
    <div className="settings-row" data-testid="settings-notes-provider">
      <div className="settings-row-copy">
        <label htmlFor="settings-notes-provider-select" className="settings-label">AI engine</label>
        <p id="notes-provider-description" className="settings-description">{PROVIDER_DESCRIPTIONS[provider]}</p>
      </div>
      <span className="settings-select-wrap">
        <select
          id="settings-notes-provider-select"
          data-testid="settings-notes-provider-select"
          aria-describedby="notes-provider-description"
          className="settings-select"
          value={provider}
          disabled={disabled}
          onChange={e => void onProviderChange(e.target.value as NotesProvider)}
        >
          <option value="local">On this Mac</option>
          <option value="claude">Claude Code (SDK)</option>
          <option value="codex">Codex (App Server)</option>
          <option value="off">Off (no summaries)</option>
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </span>
    </div>

    {agentId && <>
      <div className="settings-row" data-testid="settings-agent-status">
        <div className="settings-row-copy">
          <p className="settings-label">{agentId === 'claude' ? 'Claude Code connection' : 'Codex connection'}</p>
          <p className="settings-description">{statusText()}</p>
        </div>
        <button
          type="button"
          data-testid="settings-agent-probe"
          className="workspace-button settings-action"
          disabled={probing}
          onClick={() => void runProbe(agentId)}
        >
          {probing ? 'Checking…' : 'Check'}
        </button>
      </div>

      <div className="settings-row" data-testid="settings-agent-model">
        <div className="settings-row-copy">
          <label htmlFor="settings-agent-model-select" className="settings-label">Model</label>
          <p className="settings-description">Choose which model writes your summaries and answers Ask.</p>
        </div>
        <span className="settings-select-wrap">
          <select
            id="settings-agent-model-select"
            data-testid="settings-agent-model-select"
            className="settings-select"
            value={selectedModel}
            disabled={disabled}
            onChange={e => void saveModel(e.target.value)}
          >
            {modelOptions.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </div>

      <div className="settings-row" data-testid="settings-agent-binary">
        <div className="settings-row-copy">
          <label htmlFor="settings-agent-binary-input" className="settings-label">CLI path (optional)</label>
          <p className="settings-description">Leave blank to use `{agentId}` from your PATH.</p>
        </div>
        <input
          id="settings-agent-binary-input"
          data-testid="settings-agent-binary-input"
          className="settings-name-field"
          value={binaryDraft}
          placeholder={agentId}
          spellCheck={false}
          autoComplete="off"
          onChange={e => setBinaryDraft(e.target.value)}
          onBlur={() => void saveBinaryPath()}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        />
      </div>
    </>}
  </>
}
