import type { AgentProbeResult, AgentProviderConfig, AgentProviderId, NotesProvider } from '../../shared/types'
import type { Llm } from '../notes/enhance'
import type { NotesModel } from '../notes/model'
import { createClaudeLlm, probeClaude } from './claude'
import { createCodexLlm, probeCodex } from './codex'

export { claudeBinary, claudeEnv, createClaudeLlm, probeClaude } from './claude'
export { CodexAppServer, codexBinary, createCodexLlm, probeCodex } from './codex'
export { ensureShellPath, expandHome } from './shellPath'

export function probeAgent(provider: AgentProviderId, config: AgentProviderConfig): Promise<AgentProbeResult> {
  return provider === 'claude' ? probeClaude(config) : probeCodex(config)
}

/**
 * Wraps the local `NotesModel` (llama.cpp) and routes `llm()` calls to the active
 * `NotesProvider` ('local' | 'claude' | 'codex' | 'off').
 */
export function createRoutedNotesModel(o: {
  local: NotesModel
  provider: () => NotesProvider
  config: (id: AgentProviderId) => AgentProviderConfig
}): NotesModel {
  return {
    async llm(signal?: AbortSignal): Promise<Llm> {
      const p = o.provider()
      if (p === 'off') throw new Error('Summaries and Ask are turned off.')
      if (p === 'claude') return createClaudeLlm(o.config('claude'), signal)
      if (p === 'codex') return createCodexLlm(o.config('codex'), signal)
      return o.local.llm(signal)
    },
    unload: () => o.local.unload(),
    loaded: () => (o.provider() === 'local' ? o.local.loaded() : undefined),
    needsLoad: () => (o.provider() === 'local' ? o.local.needsLoad() : false),
  }
}
