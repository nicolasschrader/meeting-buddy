import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Google OAuth 2.0 for an installed app: Authorization Code with S256 PKCE, the answer caught on a loopback port that
 * lives only for this sign-in (http://127.0.0.1:<port>, as Google documents it for desktop clients). Calendar scopes
 * only, never mail. The request function is given (index.ts), so tests run without a network.
 */

export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const SCOPE_READ = 'https://www.googleapis.com/auth/calendar.readonly'
export const SCOPE_WRITE = 'https://www.googleapis.com/auth/calendar.events'
/** how long the browser's consent may take */
export const CONNECT_TIMEOUT_MS = 5 * 60_000

export type GoogleClient = { clientId: string; clientSecret?: string }
/** expires: UTC ms; scope: what Google granted (the person may untick write) */
export type GoogleTokens = { access: string; refresh?: string; expires: number; scope: string }
export class GoogleAuthError extends Error { constructor(message: string, readonly reconnect = false) { super(message) } }

/** 64 unreserved characters (RFC 7636 asks for 43 to 128) and its S256 challenge */
export function pkcePair() {
  const verifier = randomBytes(48).toString('base64url')
  return { verifier, challenge: challengeOf(verifier) }
}
export const challengeOf = (verifier: string) => createHash('sha256').update(verifier, 'ascii').digest('base64url')

export const scopesFor = (write: boolean) => (write ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ])
export const canWrite = (scope: string) => scope.split(/\s+/).includes(SCOPE_WRITE)

export function authorizeUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string; write: boolean }) {
  const url = new URL(AUTH_URL)
  url.search = new URLSearchParams({ client_id: o.clientId, redirect_uri: o.redirectUri, response_type: 'code', scope: scopesFor(o.write).join(' '),
    state: o.state, code_challenge: o.challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' }).toString()
  return url.href
}

/** the code from Google's redirect to this attempt's address; undefined for anything else on the port */
export function callbackOf(redirectUri: string, state: string, requestUrl: string, host: string): { code: string | null; error: string | null } | undefined {
  const want = new URL(redirectUri), url = new URL(requestUrl, redirectUri)
  if (host !== want.host || url.pathname !== want.pathname || url.searchParams.get('state') !== state) return undefined
  return { code: url.searchParams.get('code'), error: url.searchParams.get('error') }
}

/** a loopback server for one sign-in: its address, the redirect when it comes (null when given up), and close */
export async function loopback(state: string, signal: AbortSignal) {
  let uri = ''
  let finish!: (r: { code: string | null; error: string | null } | null) => void
  const reply = new Promise<{ code: string | null; error: string | null } | null>((resolve) => { finish = resolve })
  const server = createServer((req, res) => {
    let got: ReturnType<typeof callbackOf>
    try { if (req.method === 'GET' && uri) got = callbackOf(uri, state, req.url || '/', req.headers.host || '') } catch { /* not a URL */ }
    res.writeHead(got ? 200 : 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' })
    res.end(got ? (got.code ? 'Google Calendar is connected. You can close this tab and return to Meeting Buddy.' : 'Google Calendar was not connected. Return to Meeting Buddy.') : '')
    if (got) finish(got)
  })
  const close = () => { server.close(); server.closeAllConnections(); finish(null) }
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  server.on('error', close)
  uri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  signal.addEventListener('abort', close, { once: true })
  if (signal.aborted) close()
  return { uri, reply, close: () => { signal.removeEventListener('abort', close); close() } }
}

async function tokenRequest(request: typeof fetch, client: GoogleClient, form: Record<string, string>, signal: AbortSignal, old?: GoogleTokens, now = Date.now): Promise<GoogleTokens> {
  const r = await request(TOKEN_URL, { method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...form, client_id: client.clientId, ...(client.clientSecret ? { client_secret: client.clientSecret } : {}) }) })
  const body = await r.json().catch(() => ({})) as Record<string, unknown>
  if (!r.ok) {
    const error = typeof body.error === 'string' ? body.error : ''
    // a refresh token revoked, expired or from another client: only a new sign-in helps
    if (error === 'invalid_grant' || error === 'unauthorized_client' || error === 'invalid_client') throw new GoogleAuthError('Connect Google Calendar again.', true)
    throw new GoogleAuthError(`Google refused the sign-in (${error || r.status}).`)
  }
  if (typeof body.access_token !== 'string' || !body.access_token) throw new GoogleAuthError("Google's answer had no access token.")
  // a refresh answer usually brings no refresh token and may leave out scope: the old ones stand
  return { access: body.access_token, refresh: typeof body.refresh_token === 'string' ? body.refresh_token : old?.refresh,
    expires: now() + (typeof body.expires_in === 'number' ? body.expires_in : 3600) * 1000, scope: typeof body.scope === 'string' ? body.scope : old?.scope ?? '' }
}

/**
 * The whole sign-in: a loopback port, the consent page in the browser, the code for tokens. Gives up after
 * CONNECT_TIMEOUT_MS or when signal aborts.
 */
export async function connectGoogle(o: { client: GoogleClient; write: boolean; open(url: string): Promise<unknown>; request: typeof fetch; signal?: AbortSignal
  listen?: typeof loopback }): Promise<GoogleTokens> {
  const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(CONNECT_TIMEOUT_MS)]) : AbortSignal.timeout(CONNECT_TIMEOUT_MS)
  const { verifier, challenge } = pkcePair()
  const state = randomBytes(24).toString('base64url')
  const cb = await (o.listen ?? loopback)(state, signal)
  try {
    await o.open(authorizeUrl({ clientId: o.client.clientId, redirectUri: cb.uri, state, challenge, write: o.write }))
    const reply = await cb.reply
    if (!reply) throw new GoogleAuthError('The sign-in was not finished in time.')
    if (reply.error || !reply.code) throw new GoogleAuthError(reply.error === 'access_denied' ? 'Access to Google Calendar was not allowed.' : `Google said: ${reply.error ?? 'no code'}.`)
    return await tokenRequest(o.request, o.client, { grant_type: 'authorization_code', code: reply.code, code_verifier: verifier, redirect_uri: cb.uri }, signal)
  } finally { cb.close() }
}

export async function refreshGoogle(request: typeof fetch, client: GoogleClient, tokens: GoogleTokens, now = Date.now): Promise<GoogleTokens> {
  if (!tokens.refresh) throw new GoogleAuthError('Connect Google Calendar again.', true)
  return tokenRequest(request, client, { grant_type: 'refresh_token', refresh_token: tokens.refresh }, AbortSignal.timeout(30_000), tokens, now)
}

/** best effort on disconnect: Google forgets the grant too */
export async function revokeGoogle(request: typeof fetch, token: string) {
  await request(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
}
