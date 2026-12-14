import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import os from 'node:os'
import type { AgentModelOption, AgentProbeResult, AgentProviderConfig } from '../../shared/types'
import type { Llm } from '../notes/enhance'
import { ensureShellPath, expandHome } from './shellPath'

const PROBE_TIMEOUT_MS = 15_000
const REQUEST_TIMEOUT_MS = 30_000
const CODEX_CONTEXT_SIZE = 180_000

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }
type Notification = { method: string; params: Record<string, unknown> }
type ServerRequest = Notification & { id: number | string }

export function codexBinary(config: AgentProviderConfig): string {
  return expandHome(config.binaryPath?.trim() ?? '') || 'codex'
}

/**
 * Lightweight `codex app-server` JSON-RPC client over stdio (newline-delimited JSON),
 * following the same protocol as Otter's Codex extension. Uses the user's local Codex CLI
 * login without requiring an OpenAI API key.
 */
export class CodexAppServer {
  private child: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, Pending>()
  private buffer = ''
  private exited = false
  version: string | null = null
  onNotification: (msg: Notification) => void = () => {}
  onServerRequest: (msg: ServerRequest) => void = () => {}
  onExit: (code: number | null) => void = () => {}

  private constructor(child: ChildProcessWithoutNullStreams) {
    this.child = child
    child.stdout.setEncoding('utf-8')
    child.stdout.on('data', (chunk: string) => this.read(chunk))
    child.stderr.setEncoding('utf-8')
    child.stderr.on('data', () => { /* quiet */ })
    child.on('exit', (code) => {
      this.exited = true
      for (const p of this.pending.values()) p.reject(new Error('Codex app-server exited.'))
      this.pending.clear()
      this.onExit(code)
    })
  }

  static async start(config: AgentProviderConfig, cwd = os.tmpdir()): Promise<CodexAppServer> {
    await ensureShellPath()
    const binary = codexBinary(config)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(binary, ['app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', (error) => reject(new Error(`Could not start Codex CLI (${binary}): ${error.message}`)))
    })
    const server = new CodexAppServer(child)
    const init = await server.request<{ userAgent?: string }>('initialize', {
      clientInfo: { name: 'meeting-buddy', title: 'Meeting Buddy', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    }, PROBE_TIMEOUT_MS)
    server.version = init.userAgent?.match(/\/([^\s]+)/)?.[1] ?? null
    server.notify('initialized')
    return server
  }

  request<T>(method: string, params: unknown = {}, timeoutMs = 0): Promise<T> {
    if (this.exited) return Promise.reject(new Error('Codex app-server exited.'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => { this.pending.delete(id); reject(new Error(`Timed out waiting for Codex (${method}).`)) }, timeoutMs)
        : null
      this.pending.set(id, {
        resolve: (value) => { if (timer) clearTimeout(timer); resolve(value as T) },
        reject: (error) => { if (timer) clearTimeout(timer); reject(error) },
      })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params?: unknown): void {
    this.write(params === undefined ? { method } : { method, params })
  }

  respond(id: number | string, result: unknown): void {
    this.write({ id, result })
  }

  kill(): void {
    if (!this.exited) this.child.kill()
  }

  private write(message: unknown): void {
    if (!this.exited) this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private read(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline === -1) break
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.dispatch(line)
    }
  }

  private dispatch(line: string): void {
    let msg: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } }
    try { msg = JSON.parse(line) } catch { return }
    if (msg.method && msg.id !== undefined) {
      this.onServerRequest({ id: msg.id, method: msg.method, params: msg.params ?? {} })
      return
    }
    if (msg.method) {
      this.onNotification({ method: msg.method, params: msg.params ?? {} })
      return
    }
    if (typeof msg.id === 'number') {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message || 'Codex request failed.'))
      else p.resolve(msg.result)
    }
  }
}

function planLabel(plan: string | null | undefined): string {
  if (!plan || plan === 'unknown') return 'ChatGPT'
  return `ChatGPT ${plan.charAt(0).toUpperCase()}${plan.slice(1).replace(/_/g, ' ')}`
}

/** Probe local Codex CLI installation, account status, and available models via `codex app-server`. */
export async function probeCodex(config: AgentProviderConfig): Promise<AgentProbeResult> {
  let server: CodexAppServer
  try {
    server = await CodexAppServer.start(config)
  } catch (err) {
    return {
      provider: 'codex',
      installed: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }

  try {
    const [accountRes, modelRes] = await Promise.all([
      server.request<{ account?: { type?: string; email?: string; planType?: string } | null }>('account/read', { refreshToken: false }, PROBE_TIMEOUT_MS).catch(() => null),
      server.request<{ data?: Array<{ id: string; displayName?: string; hidden?: boolean; isDefault?: boolean }> }>('model/list', { limit: 50 }, PROBE_TIMEOUT_MS).catch(() => null),
    ])
    const acc = accountRes?.account
    const auth = acc?.type === 'apiKey' ? 'OpenAI API Key' : acc?.type === 'chatgpt' ? planLabel(acc.planType) : undefined
    const models: AgentModelOption[] = [
      { id: '', label: 'Default (Codex)', isDefault: true },
      ...(modelRes?.data ?? []).filter((m) => !m.hidden).map((m) => ({
        id: m.id,
        label: m.displayName || m.id,
      })),
    ]
    return {
      provider: 'codex',
      installed: true,
      version: server.version ?? undefined,
      auth,
      email: acc?.email || undefined,
      models,
      ...(acc === null ? { error: 'Not logged in. Run `codex login` in your terminal.' } : {}),
    }
  } catch (err) {
    return {
      provider: 'codex',
      installed: true,
      version: server.version ?? undefined,
      models: [{ id: '', label: 'Default (Codex)', isDefault: true }],
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    server.kill()
  }
}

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

/**
 * Yogurt `Llm` implementation backed by `codex app-server` using the user's local Codex CLI login.
 */
export function createCodexLlm(config: AgentProviderConfig, outerSignal?: AbortSignal): Llm {
  return {
    contextSize: CODEX_CONTEXT_SIZE,
    count: async (texts) => texts.map(estimateTokens),
    async chat(prompt, onToken, opts) {
      outerSignal?.throwIfAborted()
      const server = await CodexAppServer.start(config)
      const onAbort = () => server.kill()
      outerSignal?.addEventListener('abort', onAbort, { once: true })

      try {
        // Auto-decline any unexpected approval or user-input request so a summary turn never hangs.
        server.onServerRequest = (req) => {
          if (req.method === 'item/tool/requestUserInput') server.respond(req.id, { answers: {} })
          else if (req.method === 'mcpServer/elicitation/request') server.respond(req.id, { action: 'decline' })
          else server.respond(req.id, { decision: 'decline' })
        }

        const thread = await server.request<{ thread: { id: string } }>('thread/start', {
          cwd: os.tmpdir(),
          approvalPolicy: 'never',
          sandbox: 'read-only',
          ...(config.model ? { model: config.model } : {}),
          baseInstructions: 'You are a precise meeting notes assistant. Follow the formatting and grounding instructions in the user prompt exactly. Do not run shell commands or tools. Output only the requested text.',
        }, REQUEST_TIMEOUT_MS)

        let streamed = ''
        let finalText = ''

        const done = new Promise<void>((resolve, reject) => {
          server.onExit = () => reject(new Error('Codex exited before completing the response.'))
          server.onNotification = (note) => {
            const p = note.params
            if (note.method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
              streamed += p.delta
              onToken(p.delta)
            } else if (note.method === 'item/completed') {
              const item = p.item as { type?: string; text?: string } | undefined
              if (item?.type === 'agentMessage' && typeof item.text === 'string' && item.text) {
                finalText = item.text
              }
            } else if (note.method === 'turn/completed') {
              const turn = p.turn as { status?: string; error?: { message?: string } } | undefined
              if (turn?.status === 'failed') {
                reject(new Error(turn.error?.message || 'Codex failed to generate a response.'))
              } else {
                resolve()
              }
            } else if (note.method === 'error') {
              const err = p.error as { message?: string } | undefined
              if (p.willRetry !== true) reject(new Error(err?.message || 'Codex returned an error.'))
            }
          }
        })

        await server.request('turn/start', {
          threadId: thread.thread.id,
          input: [{ type: 'text', text: buildPrompt(prompt, opts?.before), text_elements: [] }],
          approvalPolicy: 'never',
          sandboxPolicy: { type: 'readOnly', networkAccess: false },
          ...(config.model ? { model: config.model } : {}),
        }, REQUEST_TIMEOUT_MS)

        await done
        outerSignal?.throwIfAborted()
        if (!streamed && finalText) {
          streamed = finalText
          onToken(finalText)
        }
        return streamed
      } finally {
        outerSignal?.removeEventListener('abort', onAbort)
        server.kill()
      }
    },
  }
}
