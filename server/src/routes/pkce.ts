import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { authProviders } from '../config.js';
import type { AppEnv, Deps, SessionUser } from '../deps.js';
import { ApiError } from '../errors.js';
import { readJson } from '../http.js';

/** The only place a desktop code may go: the app's registered URL scheme (app/src/main/teamSync/client.ts AUTH_CALLBACK). */
export const DESKTOP_REDIRECT_URI = 'meetingbuddy://auth-callback';
export const CODE_TTL_MS = 5 * 60_000;
const AUTHORIZE_PATH = '/api/auth/desktop/authorize';

// RFC 7636: an S256 challenge is the base64url (no padding) SHA-256 of the verifier, always 43 characters.
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const STATE_RE = /^[A-Za-z0-9._~-]{1,512}$/;

const AuthorizeQuery = z.object({
  response_type: z.literal('code'),
  code_challenge: z.string().regex(CHALLENGE_RE),
  code_challenge_method: z.literal('S256'),
  state: z.string().regex(STATE_RE),
  redirect_uri: z.literal(DESKTOP_REDIRECT_URI),
  provider: z.string().max(50).optional(),
});

const TokenBody = z.object({
  grant_type: z.literal('authorization_code'),
  code: z.string().min(1).max(200),
  code_verifier: z.string().regex(VERIFIER_RE),
  redirect_uri: z.literal(DESKTOP_REDIRECT_URI),
});

interface PendingCode {
  user: SessionUser;
  codeChallenge: string;
  redirectUri: string;
  state: string;
  expiresAt: number;
}

/**
 * Desktop sign-in (OAuth 2.0 authorization code + S256 PKCE). The browser opens authorize; with a session it is
 * sent to meetingbuddy://auth-callback?code=…&state=…, without one it gets a sign-in page that returns here. The
 * app then posts the code and its verifier to token for a session token. Codes live in this process only, like
 * the EventBus: they last five minutes and are worth nothing once the process restarts.
 */
export function pkceRoutes(deps: Deps) {
  const codes = new Map<string, PendingCode>();
  const app = new Hono<AppEnv>();

  app.get(AUTHORIZE_PATH, async (c) => {
    const r = AuthorizeQuery.safeParse(c.req.query());
    if (!r.success) throw new ApiError(400, 'invalid_request', z.prettifyError(r.error));
    const q = r.data;
    const providers = authProviders(deps.config);
    if (q.provider !== undefined && !providers.includes(q.provider)) throw new ApiError(400, 'unknown_provider');

    const user = await deps.resolveSession(c.req.raw.headers);
    c.header('cache-control', 'no-store');
    if (!user) {
      // Rebuilt from the validated params only, so the page can never be pointed elsewhere.
      const back = new URLSearchParams({ response_type: 'code', code_challenge: q.code_challenge, code_challenge_method: 'S256', state: q.state, redirect_uri: DESKTOP_REDIRECT_URI });
      const nonce = randomBytes(16).toString('base64');
      c.header('content-security-policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
      return c.html(signInPage({ returnTo: `${AUTHORIZE_PATH}?${back}`, providers, provider: q.provider ?? null, nonce }));
    }

    const now = deps.now().getTime();
    for (const [k, v] of codes) if (v.expiresAt <= now) codes.delete(k);
    const code = randomBytes(32).toString('base64url');
    codes.set(code, { user, codeChallenge: q.code_challenge, redirectUri: q.redirect_uri, state: q.state, expiresAt: now + CODE_TTL_MS });
    return c.redirect(`${DESKTOP_REDIRECT_URI}?${new URLSearchParams({ code, state: q.state })}`, 302);
  });

  app.post('/api/auth/desktop/token', async (c) => {
    const body = await readJson(c, TokenBody);
    // Consumed before any check or await: a code is good for exactly one attempt, right or wrong.
    const pending = codes.get(body.code);
    codes.delete(body.code);
    if (!pending || pending.expiresAt <= deps.now().getTime()) throw new ApiError(400, 'invalid_grant', 'Unknown, used or expired code');
    if (pending.redirectUri !== body.redirect_uri) throw new ApiError(400, 'invalid_grant', 'redirect_uri mismatch');
    const presented = createHash('sha256').update(body.code_verifier, 'ascii').digest();
    const expected = Buffer.from(pending.codeChallenge, 'base64url');
    if (expected.length !== presented.length || !timingSafeEqual(presented, expected)) throw new ApiError(400, 'invalid_grant', 'code_verifier does not match');

    const token = await deps.mintSession(pending.user.userId);
    const orgs = await deps.repo.listOrgsForUser(pending.user.userId);
    c.header('cache-control', 'no-store');
    c.header('pragma', 'no-cache');
    return c.json({
      token,
      access_token: token,
      token_type: 'Bearer',
      user: { id: pending.user.userId, email: pending.user.email, name: pending.user.name },
      orgs,
    });
  });

  return app;
}

/** A plain page that signs in through better-auth (/api/auth/*) and comes back to authorize. */
function signInPage(o: { returnTo: string; providers: string[]; provider: string | null; nonce: string }) {
  const data = JSON.stringify({ returnTo: o.returnTo, provider: o.provider }).replace(/</g, '\\u003c');
  const social = o.providers.filter((p) => p === 'google' || p === 'apple');
  const button = (p: string) => `<button type="button" data-social="${p}">Continue with ${p === 'google' ? 'Google' : 'Apple'}</button>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in to Meeting Buddy</title>
<style>body{font:15px/1.4 system-ui,sans-serif;max-width:360px;margin:64px auto;padding:0 16px;color:#222}
form,div.social{display:grid;gap:8px;margin:16px 0}input,button{font:inherit;padding:8px}p#msg{min-height:1.4em;color:#b00}</style>
</head><body>
<h1>Sign in to Meeting Buddy</h1>
<p>Sign in, and the desktop app finishes connecting.</p>
${social.length ? `<div class="social">${social.map(button).join('')}</div>` : ''}
<form id="email"><label>Email <input name="email" type="email" autocomplete="email" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password"></label>
<button type="submit" name="op" value="sign-in">Sign in</button>
<button type="submit" name="op" value="sign-up">Create account</button>
<button type="submit" name="op" value="magic-link">Email me a sign-in link</button></form>
<p id="msg" role="status"></p>
<script nonce="${o.nonce}">
const d = ${data};
const msg = (t) => { document.getElementById('msg').textContent = t; };
const post = async (path, body) => {
  const r = await fetch('/api/auth' + path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, callbackURL: d.returnTo }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || 'Sign-in failed');
  return j;
};
const social = async (provider) => { try { const j = await post('/sign-in/social', { provider }); if (j.url) location.href = j.url; } catch (e) { msg(e.message); } };
document.querySelectorAll('[data-social]').forEach((b) => b.addEventListener('click', () => social(b.dataset.social)));
document.getElementById('email').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), op = e.submitter && e.submitter.value, email = f.get('email'), password = f.get('password');
  try {
    if (op === 'magic-link') { await post('/sign-in/magic-link', { email }); msg('Check your email for the sign-in link.'); return; }
    if (op === 'sign-up') await post('/sign-up/email', { email, password, name: String(email).split('@')[0] });
    else await post('/sign-in/email', { email, password });
    location.href = d.returnTo;
  } catch (err) { msg(err.message); }
});
if (d.provider === 'google' || d.provider === 'apple') social(d.provider);
</script>
</body></html>`;
}
