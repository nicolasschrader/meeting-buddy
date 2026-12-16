import { randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { hasAllowlist } from '../auth.js';
import { authProviders } from '../config.js';
import type { AppEnv, Deps, SessionUser } from '../deps.js';
import type { Org, Role } from '../types.js';

/**
 * Server-rendered pages: the sign-in page (also behind desktop/iOS PKCE authorize) and, at / and /login, an account
 * and team overview once signed in. No external assets: CSS, SVG and script are inline under a per-response nonce.
 */
export function pageRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const page = async (c: Context<AppEnv>) => {
    const user = await deps.resolveSession(c.req.raw.headers);
    if (!user) return sendPage(c, (nonce) => signInPage({ returnTo: '/', providers: authProviders(deps.config), provider: null, nonce, forApp: false, signUp: !hasAllowlist(deps.config) }));
    const orgs = await deps.repo.listOrgsForUser(user.userId);
    return sendPage(c, (nonce) => accountPage({ user, orgs, mode: deps.config.mode, publicUrl: deps.config.publicUrl, version: deps.version, nonce }));
  };
  app.get('/', page);
  app.get('/login', page);
  return app;
}

/** Sends an HTML page with a fresh nonce, a strict CSP and no caching. */
export function sendPage(c: Context, render: (nonce: string) => string) {
  const nonce = randomBytes(16).toString('base64');
  c.header('cache-control', 'no-store');
  c.header(
    'content-security-policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  c.header('referrer-policy', 'no-referrer');
  c.header('x-content-type-options', 'nosniff');
  return c.html(render(nonce));
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

// ---------------------------------------------------------------------------------------------
// Shared look: Meeting Buddy coral, light and dark by prefers-color-scheme.
// ---------------------------------------------------------------------------------------------

const CSS = `
:root{--accent:#E2483D;--accent-hover:#C93B31;--accent-text:#C2362C;--accent-soft:rgba(226,72,61,.1);--bg:#F7F7F8;--card:#FFFFFF;--text:#1B1B1D;--muted:#6B6B73;--border:#E4E4E7;--field:#FFFFFF;--ok:#1F7A4D;--ok-soft:rgba(31,122,77,.1);--err:#C2362C;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--accent-hover:#EA6157;--accent-text:#FF7B72;--accent-soft:rgba(226,72,61,.16);--bg:#1E1E21;--card:#242428;--text:#F3F3F4;--muted:#A1A1A9;--border:#36363C;--field:#1E1E21;--ok:#5BC48F;--ok-soft:rgba(91,196,143,.14);--err:#FF7B72}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text)}
body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:48px 16px}
main{width:100%;max-width:400px}
.brand{display:flex;align-items:center;gap:10px;justify-content:center;margin-bottom:24px;font-weight:600;font-size:17px;letter-spacing:-.01em}
.brand svg{width:32px;height:32px;flex:none}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:32px 28px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.04)}
h1{font-size:22px;line-height:1.25;font-weight:650;letter-spacing:-.02em;margin:0 0 6px}
h2{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:28px 0 10px}
.sub{color:var(--muted);margin:0 0 24px}
.stack{display:grid;gap:10px}
label{display:grid;gap:6px;font-size:13px;font-weight:550}
input{font:inherit;color:var(--text);background:var(--field);border:1px solid var(--border);border-radius:10px;padding:10px 12px;min-height:44px;width:100%}
input:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
input:focus{border-color:var(--accent)}
button{font:inherit;font-weight:600;cursor:pointer;border-radius:10px;min-height:44px;padding:10px 14px;display:inline-flex;align-items:center;justify-content:center;gap:10px;width:100%;transition:background-color .15s ease,border-color .15s ease}
button:disabled{opacity:.6;cursor:progress}
.primary{background:var(--accent);color:#fff;border:1px solid var(--accent)}
.primary:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover)}
.secondary{background:transparent;color:var(--text);border:1px solid var(--border)}
.secondary:hover:not(:disabled){background:var(--accent-soft);border-color:var(--accent)}
.link{background:none;border:0;color:var(--accent-text);min-height:36px;padding:6px}
.link:hover:not(:disabled){text-decoration:underline}
.social svg{width:18px;height:18px;flex:none}
.or{display:flex;align-items:center;gap:12px;color:var(--muted);font-size:13px;margin:20px 0}
.or::before,.or::after{content:"";flex:1;height:1px;background:var(--border)}
.actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px}
#msg{min-height:1.5em;margin:16px 0 0;font-size:14px;border-radius:10px}
#msg:empty{min-height:0;margin:0}
#msg:not(:empty){padding:10px 12px}
#msg[data-kind=error]{color:var(--err);background:var(--accent-soft)}
#msg[data-kind=ok]{color:var(--ok);background:var(--ok-soft)}
#msg[data-kind=info]{color:var(--muted)}
dl{display:grid;grid-template-columns:auto 1fr;gap:8px 16px;margin:0;font-size:14px}
dt{color:var(--muted)}
dd{margin:0;overflow-wrap:anywhere}
ul.teams{list-style:none;margin:0;padding:0;display:grid;gap:8px}
ul.teams li{display:flex;align-items:center;justify-content:space-between;gap:12px;border:1px solid var(--border);border-radius:10px;padding:10px 12px}
.team-name{font-weight:600;overflow-wrap:anywhere}
.team-slug{color:var(--muted);font-size:13px}
.badge{font-size:12px;font-weight:600;color:var(--accent-text);background:var(--accent-soft);border-radius:999px;padding:2px 10px;flex:none}
.empty{color:var(--muted);font-size:14px;margin:0}
ol.connect{margin:0;padding-left:20px;display:grid;gap:6px;font-size:14px}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--accent-soft);border-radius:6px;padding:1px 6px;overflow-wrap:anywhere}
.signout{margin-top:28px}
.foot{color:var(--muted);font-size:12px;text-align:center;margin-top:20px}
@media (max-width:420px){.card{padding:24px 20px}.actions{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){button{transition:none}}
`;

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#E2483D"/><path d="M9 9.5h14a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5h-6.2L12 25v-3.5H9A2.5 2.5 0 0 1 6.5 19v-7A2.5 2.5 0 0 1 9 9.5Z" fill="#fff"/><circle cx="11.5" cy="15.5" r="1.4" fill="#E2483D"/><circle cx="16" cy="15.5" r="1.4" fill="#E2483D"/><circle cx="20.5" cy="15.5" r="1.4" fill="#E2483D"/></svg>`;

const GOOGLE_G = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

const APPLE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.19-1.73-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.63 1.11 8.8.73 1.06 1.6 2.25 2.74 2.21 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.7.71 2.87.69 1.18-.02 1.93-1.08 2.66-2.14.84-1.23 1.18-2.42 1.2-2.48-.03-.01-2.3-.88-2.32-3.5zM14.18 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.64-1.05 1.67-.92 2.66.97.08 1.96-.49 2.56-1.21z"/></svg>`;

function shell(o: { title: string; nonce: string; body: string; script?: string }) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">
<title>${escapeHtml(o.title)}</title>
<style nonce="${o.nonce}">${CSS}</style>
</head><body><main>
<div class="brand">${LOGO}<span>Meeting Buddy</span></div>
${o.body}
</main>${o.script ? `\n<script nonce="${o.nonce}">${o.script}</script>` : ''}
</body></html>`;
}

// ---------------------------------------------------------------------------------------------
// Sign-in: through better-auth (/api/auth/*), then on to returnTo.
// ---------------------------------------------------------------------------------------------

const SIGN_IN_BUTTON = '<button type="submit" class="primary" name="op" value="sign-in">Sign in</button>';

export function signInPage(o: { returnTo: string; providers: string[]; provider: string | null; nonce: string; forApp: boolean; signUp: boolean }) {
  const data = JSON.stringify({ returnTo: o.returnTo, provider: o.provider }).replace(/</g, '\\u003c');
  const social = o.providers.filter((p) => p === 'google' || p === 'apple');
  const button = (p: string) =>
    `<button type="button" class="secondary social" data-social="${p}">${p === 'google' ? GOOGLE_G : APPLE}<span>Continue with ${p === 'google' ? 'Google' : 'Apple'}</span></button>`;
  const magic = o.providers.includes('magic-link');
  const body = `<div class="card">
<h1>Sign in</h1>
<p class="sub">${o.forApp ? 'Sign in here, and the Meeting Buddy app finishes connecting to this server.' : 'Sign in to your Meeting Buddy team server.'}</p>
${social.length ? `<div class="stack">${social.map(button).join('')}</div><div class="or">or with email</div>` : ''}
<form id="email" class="stack" novalidate>
<label for="f-email">Email<input id="f-email" name="email" type="email" autocomplete="email" inputmode="email" required></label>
<label for="f-password">Password<input id="f-password" name="password" type="password" autocomplete="current-password" minlength="8"></label>
${
  o.signUp
    ? `<div class="actions">${SIGN_IN_BUTTON}\n<button type="submit" class="secondary" name="op" value="sign-up">Create account</button></div>`
    : SIGN_IN_BUTTON
}
${magic ? '<button type="submit" class="link" name="op" value="magic-link">Email me a sign-in link instead</button>' : ''}
</form>
<p id="msg" role="status" aria-live="polite"></p>
</div>`;
  const script = `
const d = ${data};
const box = document.getElementById('msg');
const form = document.getElementById('email');
const msg = (t, kind) => { box.textContent = t; box.dataset.kind = kind || 'error'; };
const busy = (on) => document.querySelectorAll('button').forEach((b) => { b.disabled = on; });
const post = async (path, body) => {
  const r = await fetch('/api/auth' + path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, callbackURL: d.returnTo }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || (r.status === 403 ? 'This email is not allowed on this server.' : 'Sign-in did not work. Check your details and try again.'));
  return j;
};
// OAuth failures (e.g. EMAIL_NOT_ALLOWED from the allowlist) come back here as ?error=&error_description=.
const here = new URL(location.href);
const oauthError = here.searchParams.get('error');
here.searchParams.delete('error'); here.searchParams.delete('error_description');
const social = async (provider) => {
  busy(true); msg('Opening ' + (provider === 'google' ? 'Google' : 'Apple') + '...', 'info');
  try { const j = await post('/sign-in/social', { provider, errorCallbackURL: here.pathname + here.search }); if (j.url) location.href = j.url; } catch (e) { busy(false); msg(e.message); }
};
document.querySelectorAll('[data-social]').forEach((b) => b.addEventListener('click', () => social(b.dataset.social)));
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(form), op = e.submitter && e.submitter.value, email = String(f.get('email') || '').trim(), password = String(f.get('password') || '');
  if (!email || !form.elements.email.checkValidity()) { msg('Enter a valid email address.'); form.elements.email.focus(); return; }
  if (op !== 'magic-link' && !password) { msg('Enter your password, or use the sign-in link.'); form.elements.password.focus(); return; }
  if (op === 'sign-up' && password.length < 8) { msg('Choose a password with at least 8 characters.'); form.elements.password.focus(); return; }
  busy(true); msg(op === 'magic-link' ? 'Sending link...' : op === 'sign-up' ? 'Creating account...' : 'Signing in...', 'info');
  try {
    if (op === 'magic-link') { await post('/sign-in/magic-link', { email }); busy(false); msg('Check your email for the sign-in link. Without a mail server, the link is in the server log.', 'ok'); return; }
    if (op === 'sign-up') await post('/sign-up/email', { email, password, name: email.split('@')[0] });
    else await post('/sign-in/email', { email, password });
    msg('Signed in. One moment...', 'ok');
    location.href = d.returnTo;
  } catch (err) { busy(false); msg(err.message); }
});
form.elements.email.addEventListener('input', () => { if (box.dataset.kind === 'error') msg('', 'info'); });
if (oauthError) msg(oauthError === 'EMAIL_NOT_ALLOWED' ? 'This email is not allowed on this server.' : 'Sign-in with that account did not work. Try again or use email.');
else if (d.provider === 'google' || d.provider === 'apple') social(d.provider);
`;
  return shell({ title: 'Sign in to Meeting Buddy', nonce: o.nonce, body, script });
}

// ---------------------------------------------------------------------------------------------
// Account and team status, for a signed-in browser.
// ---------------------------------------------------------------------------------------------

const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', editor: 'Editor', viewer: 'Viewer' };

export function accountPage(o: {
  user: SessionUser;
  orgs: Array<Org & { role: Role }>;
  mode: 'hosted' | 'self-hosted';
  publicUrl: string;
  version: string;
  nonce: string;
}) {
  const url = escapeHtml(o.publicUrl);
  const teams = o.orgs.length
    ? `<ul class="teams">${o.orgs
        .map(
          (t) =>
            `<li><div><div class="team-name">${escapeHtml(t.name)}</div><div class="team-slug">${escapeHtml(t.slug)}</div></div><span class="badge">${ROLE_LABEL[t.role] ?? escapeHtml(t.role)}</span></li>`,
        )
        .join('')}</ul>`
    : '<p class="empty">No teams yet. Create one in the Meeting Buddy app under Settings, Team Server, or ask a team admin to add your email.</p>';
  const body = `<div class="card">
<h1>You're signed in</h1>
<p class="sub">${escapeHtml(o.user.email)}</p>
<dl>
<dt>Name</dt><dd>${escapeHtml(o.user.name || o.user.email)}</dd>
<dt>Server</dt><dd><code>${url}</code></dd>
<dt>Mode</dt><dd>${o.mode === 'hosted' ? 'Hosted' : 'Self-hosted'}</dd>
<dt>Version</dt><dd>${escapeHtml(o.version)}</dd>
</dl>
<h2>Your teams</h2>
${teams}
<h2>Connect your devices</h2>
<ol class="connect">
<li><strong>Mac:</strong> open Meeting Buddy, go to Settings, Team Server, enter <code>${url}</code> and choose Sign in.</li>
<li><strong>iPhone:</strong> open the app, go to Settings, Team Server, enter <code>${url}</code> and sign in with this account.</li>
</ol>
<div class="signout"><button type="button" class="secondary" id="signout">Sign out</button></div>
<p id="msg" role="status" aria-live="polite"></p>
</div>
<p class="foot">Meeting Buddy Server ${escapeHtml(o.version)}</p>`;
  const script = `
const box = document.getElementById('msg');
const out = document.getElementById('signout');
out.addEventListener('click', async () => {
  out.disabled = true;
  try {
    const r = await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new Error();
    location.href = '/login';
  } catch { out.disabled = false; box.dataset.kind = 'error'; box.textContent = 'Sign-out did not work. Reload the page and try again.'; }
});
`;
  return shell({ title: 'Meeting Buddy account', nonce: o.nonce, body, script });
}
