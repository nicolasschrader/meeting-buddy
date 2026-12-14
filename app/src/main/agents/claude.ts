import { execFile } from 'node:child_process'
import os from 'node:os'
import type { Options as ClaudeOptions, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentModelOption, AgentProbeResult, AgentProviderConfig } from '../../shared/types'
import type { Llm } from '../notes/enhance'
import { ensureShellPath, expandHome } from './shellPath'

const loadClaudeSdk = () => import('@anthropic-ai/claude-agent-sdk')

const VERSION_TIMEOUT_MS = 10_000
const PROBE_TIMEOUT_MS = 25_000
const CLAUDE_CONTEXT_SIZE = 180_000

export function claudeBinary(config: AgentProviderConfig): string {
  return expandHome(config.binaryPath?.trim() ?? '') || 'claude'
}

/**
 * Clean environment for spawning Claude Code from Electron:
 * - Strips nested Claude session / Electron vars so the user's own CLI login is used.
 * - Ensures USER/LOGNAME/HOME are present so macOS Keychain OAuth lookup succeeds.
 */
export function claudeEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base }
  for (const key of Object.keys(env)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_EFFORT$|CLAUDE_PID$|ELECTRON_RUN_AS_NODE$)/.test(key)) {
      delete env[key]
    }
  }
  const username = os.userInfo().username
  env.USER ??= username
  env.LOGNAME ??= username
  env.HOME ??= os.homedir()
  return env
}

function claudeVersion(config: AgentProviderConfig): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      claudeBinary(config),
      ['--version'],
      { timeout: VERSION_TIMEOUT_MS, env: claudeEnv() as NodeJS.ProcessEnv },
      (error, stdout, stderr) => {
        if (error) return reject(error)
        resolve(`${stdout}${stderr}`.match(/\d+\.\d+\.\d+/)?.[0] ?? '')
      },
    )
  })
}

function authLabel(account: { subscriptionType?: string; tokenSource?: string; apiProvider?: string }): string | undefined {
  const token = account.tokenSource?.toLowerCase().replace(/[\s_-]+/g, '')
  if (token === 'apikey' || token === 'anthropicapikey' || token === 'anthropicauthtoken') return 'Claude API Key'
  if (account.apiProvider === 'bedrock') return 'Amazon Bedrock'
  if (account.apiProvider === 'vertex') return 'Google Vertex'
  const plan = account.subscriptionType?.trim()
  if (!plan) return undefined
  return /^claude/i.test(plan) ? plan : `Claude ${plan}`
}

/** Probe local Claude Code installation, login status, and available models via @anthropic-ai/claude-agent-sdk. */
export async function probeClaude(config: AgentProviderConfig): Promise<AgentProbeResult> {
  await ensureShellPath()
  let version: string
  try {
    version = await claudeVersion(config)
  } catch (err) {
    return {
      provider: 'claude',
      installed: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }

  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS)
  try {
    const { query } = await loadClaudeSdk()
    const q = query({
      prompt: (async function* (): AsyncGenerator<SDKUserMessage> {
        await new Promise((resolve) => abort.signal.addEventListener('abort', resolve, { once: true }))
        yield* []
      })(),
      options: {
        persistSession: false,
        pathToClaudeCodeExecutable: claudeBinary(config),
        abortController: abort,
        settingSources: ['user'],
        allowedTools: [],
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        env: claudeEnv(),
      },
    })
    try {
      const [rawModels, account] = await Promise.all([
        q.supportedModels().catch(() => []),
        q.accountInfo().catch(() => null),
      ])
      const models: AgentModelOption[] = [
        { id: '', label: 'Default (Claude Code)', isDefault: true },
        ...rawModels.map((m) => ({ id: m.value, label: m.displayName || m.value })),
      ]
      return {
        provider: 'claude',
        installed: true,
        version: version || undefined,
        auth: account ? authLabel(account) : undefined,
        email: account?.email || undefined,
        models,
      }
    } finally {
      abort.abort()
      try { q.close() } catch { /* already closed */ }
    }
  } catch (err) {
    return {
      provider: 'claude',
      installed: true,
      version: version || undefined,
      models: [{ id: '', label: 'Default (Claude Code)', isDefault: true }],
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Rough token estimate (~4 chars/token) so Yogurt's context splitter works without a local tokenizer. */
const estimateTokens = (text: string): number => Math.ceil(text.length / 4)

function buildPrompt(prompt: string, before?: string[]): string {
  if (!before?.length) return prompt
  const lines: string[] = []
  for (let i = 0; i < before.length; i++) {
    lines.push(i % 2 === 0 ? `User:\n${before[i]}` : `Assistant:\n${before[i]}`)
  }
  lines.push(`User:\n${prompt}`)
  return lines.join('\n\n---\n\n')
}

function extractDelta(msg: SDKMessage): string {
  if (msg.type === 'stream_event') {
    const ev = (msg as { event?: { type?: string; delta?: { type?: string; text?: string } } }).event
    if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
      return ev.delta.text
    }
  }
  return ''
}

function extractAssistantText(msg: SDKMessage): string {
  if (msg.type !== 'assistant') return ''
  const content = (msg as { message?: { content?: unknown } }).message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((b): b is { type: string; text: string } => !!b && typeof b === 'object' && (b as { type?: string }).type === 'text' && typeof (b as { text?: unknown }).text === 'string')
    .map((b) => b.text)
    .join('')
}

/**
 * Yogurt `Llm` implementation backed by `@anthropic-ai/claude-agent-sdk` using the user's
 * local Claude Code CLI login (no Anthropic API key required).
 */
export function createClaudeLlm(config: AgentProviderConfig, outerSignal?: AbortSignal): Llm {
  return {
    contextSize: CLAUDE_CONTEXT_SIZE,
    count: async (texts) => texts.map(estimateTokens),
    async chat(prompt, onToken, opts) {
      outerSignal?.throwIfAborted()
      await ensureShellPath()
      const { query } = await loadClaudeSdk()
      const abort = new AbortController()
      const onOuterAbort = () => abort.abort(outerSignal?.reason)
      outerSignal?.addEventListener('abort', onOuterAbort, { once: true })

      const fullPrompt = buildPrompt(prompt, opts?.before)
      const options: ClaudeOptions = {
        cwd: os.tmpdir(),
        pathToClaudeCodeExecutable: claudeBinary(config),
        env: claudeEnv(),
        persistSession: false,
        includePartialMessages: true,
        allowedTools: [],
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        abortController: abort,
        systemPrompt: 'You are a precise meeting notes assistant. Follow the formatting and grounding instructions in the user prompt exactly. Output only the requested text.',
        ...(config.model ? { model: config.model } : {}),
      }

      const q = query({ prompt: fullPrompt, options })
      let streamed = ''
      let fallback = ''
      try {
        for await (const msg of q) {
          if (abort.signal.aborted) break
          const delta = extractDelta(msg)
          if (delta) {
            streamed += delta
            onToken(delta)
            continue
          }
          if (msg.type === 'assistant') {
            const text = extractAssistantText(msg)
            if (text) fallback = text
          } else if (msg.type === 'result') {
            const res = msg as { is_error?: boolean; result?: string; errors?: string[] }
            if (res.is_error) {
              throw new Error(res.errors?.join('; ') || res.result || 'Claude Code returned an error.')
            }
            if (!streamed && typeof res.result === 'string' && res.result) {
              fallback = res.result
            }
          }
        }
        abort.signal.throwIfAborted()
        if (!streamed && fallback) {
          streamed = fallback
          onToken(fallback)
        }
        return streamed
      } finally {
        outerSignal?.removeEventListener('abort', onOuterAbort)
        try { q.close() } catch { /* already closed */ }
      }
    },
  }
}
