import { createHmac } from 'node:crypto'
import type { WebhookDelivery, WebhookSettings } from '../shared/types'
import { loadSettings, updateSettings } from './settings'

/**
 * Outgoing webhooks: a JSON POST per event (summary.ready, task.dispatched) to the global URL from Settings and a
 * workspace's own URL. Fire and forget with a 5 s timeout; the last delivery is kept so Settings can show it.
 * With a secret, X-Meeting-Buddy-Signature is "sha256=" + the HMAC-SHA256 of the exact body sent.
 */

export const WEBHOOK_TIMEOUT_MS = 5000

export const isWebhookUrl = (url: unknown): url is string => {
  if (typeof url !== 'string' || url.length > 2000) return false
  try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' } catch { return false }
}

export const signBody = (body: string, secret: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

export async function dispatchWebhook(url: string, event: string, payload: Record<string, unknown>,
  o: { secret?: string; timeoutMs?: number; fetch?: typeof fetch; now?: () => number } = {}): Promise<WebhookDelivery> {
  const at = (o.now ?? Date.now)()
  if (!isWebhookUrl(url)) return { ok: false, at, url, event, error: 'The webhook URL must start with http:// or https://' }
  const body = JSON.stringify({ event, sentAt: new Date(at).toISOString(), ...payload })
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': 'MeetingBuddy-Webhook/1', 'X-Meeting-Buddy-Event': event }
  if (o.secret) headers['X-Meeting-Buddy-Signature'] = signBody(body, o.secret)
  try {
    const res = await (o.fetch ?? fetch)(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(o.timeoutMs ?? WEBHOOK_TIMEOUT_MS), redirect: 'manual' })
    // the body is never read: an endpoint answering slowly or hugely holds nothing up
    void res.body?.cancel().catch(() => {})
    return res.ok ? { ok: true, at, url, event, status: res.status } : { ok: false, at, url, event, status: res.status, error: `HTTP ${res.status}` }
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    return { ok: false, at, url, event, error: timedOut ? 'Timed out after 5 s' : e instanceof Error ? e.message.slice(0, 200) : 'Failed' }
  }
}

/** The global webhook in settings.json (the secret sealed with the system keychain, never returned to the window) */
export function createWebhooks(d: { file: string; seal(plain: string): string; open(sealed: string): string; fetch?: typeof fetch; timeoutMs?: number }) {
  let last: WebhookDelivery | null = null
  const secret = () => {
    const sealed = loadSettings(d.file).webhookSecret
    if (!sealed) return undefined
    try { return d.open(sealed) || undefined } catch { return undefined }
  }
  const settings = (): WebhookSettings => ({ url: loadSettings(d.file).webhookUrl ?? '', hasSecret: !!loadSettings(d.file).webhookSecret, lastDelivery: last })
  const send = async (url: string, event: string, payload: Record<string, unknown>) => {
    const r = await dispatchWebhook(url, event, payload, { secret: secret(), fetch: d.fetch, timeoutMs: d.timeoutMs })
    // Settings shows the global webhook's status: a workspace's own URL failing or arriving says nothing about it
    if (url === loadSettings(d.file).webhookUrl) last = r
    if (!r.ok) console.warn('webhook delivery failed', event, r.status ?? '', r.error ?? '')
    return r
  }
  return {
    settings,
    globalUrl: () => loadSettings(d.file).webhookUrl || undefined,
    /** url '' turns it off; secret undefined keeps it, '' removes it. null: the URL is not http(s) */
    set(c: { url: string; secret?: string }): WebhookSettings | null {
      const url = c.url.trim()
      if (url && !isWebhookUrl(url)) return null
      updateSettings(d.file, { webhookUrl: url || undefined, ...(c.secret === undefined ? {} : { webhookSecret: c.secret ? d.seal(c.secret) : undefined }) })
      return settings()
    },
    async test(): Promise<WebhookDelivery> {
      const url = loadSettings(d.file).webhookUrl
      if (!url) return { ok: false, at: Date.now(), error: 'No webhook URL is set.' }
      return send(url, 'webhook.test', { message: 'Meeting Buddy can reach this webhook.' })
    },
    send,
    /** To the global URL and any extra (a workspace's), each once; never throws */
    async dispatch(event: string, payload: Record<string, unknown>, extra: Array<string | undefined> = []): Promise<WebhookDelivery[]> {
      const urls = [...new Set([loadSettings(d.file).webhookUrl, ...extra].filter((u): u is string => !!u))]
      return Promise.all(urls.map((u) => send(u, event, payload)))
    },
  }
}
export type Webhooks = ReturnType<typeof createWebhooks>
