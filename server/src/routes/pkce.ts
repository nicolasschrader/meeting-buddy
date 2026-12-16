import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { hasAllowlist } from '../auth.js';
import { authProviders } from '../config.js';
import type { AppEnv, Deps, SessionUser } from '../deps.js';
import { ApiError } from '../errors.js';
import { readJson } from '../http.js';
import { sendPage, signInPage } from './pages.js';

/** The only places a code may go: the apps' registered URL schemes, matched exactly. Mac: app/src/main/teamSync/client.ts AUTH_CALLBACK. */
export const DESKTOP_REDIRECT_URI = 'meetingbuddy://auth-callback';
export const IOS_REDIRECT_URI = 'yogurt://auth-callback';
const REDIRECT_URI = z.enum([DESKTOP_REDIRECT_URI, IOS_REDIRECT_URI]);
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
  redirect_uri: REDIRECT_URI,
  provider: z.string().max(50).optional(),
});

const TokenBody = z.object({
  grant_type: z.literal('authorization_code'),
  code: z.string().min(1).max(200),
  code_verifier: z.string().regex(VERIFIER_RE),
  redirect_uri: REDIRECT_URI,
});

interface PendingCode {
  user: SessionUser;
  codeChallenge: string;
  redirectUri: string;
  state: string;
  expiresAt: number;
}

/**
 * App sign-in (OAuth 2.0 authorization code + S256 PKCE). The browser opens authorize; with a session it is
 * sent to the app's redirect_uri (meetingbuddy:// on Mac, yogurt:// on iOS) with ?code=…&state=…, without one it gets a sign-in page that returns here. The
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
      const back = new URLSearchParams({ response_type: 'code', code_challenge: q.code_challenge, code_challenge_method: 'S256', state: q.state, redirect_uri: q.redirect_uri });
      return sendPage(c, (nonce) => signInPage({ returnTo: `${AUTHORIZE_PATH}?${back}`, providers, provider: q.provider ?? null, nonce, forApp: true, signUp: !hasAllowlist(deps.config) }));
    }

    const now = deps.now().getTime();
    for (const [k, v] of codes) if (v.expiresAt <= now) codes.delete(k);
    const code = randomBytes(32).toString('base64url');
    codes.set(code, { user, codeChallenge: q.code_challenge, redirectUri: q.redirect_uri, state: q.state, expiresAt: now + CODE_TTL_MS });
    return c.redirect(`${q.redirect_uri}?${new URLSearchParams({ code, state: q.state })}`, 302);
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
