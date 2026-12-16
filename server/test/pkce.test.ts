import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { CODE_TTL_MS, DESKTOP_REDIRECT_URI, IOS_REDIRECT_URI } from '../src/routes/pkce.js';
import { harness, REPO_KINDS, type Harness, type TestUser } from './harness.js';

// Same construction as app/src/main/teamSync/client.ts pkcePair()/authorizeUrl().
const b64url = (b: Buffer) => b.toString('base64url');
function pkcePair() {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()), state: b64url(randomBytes(16)) };
}
function authorizePath(o: { challenge: string; state: string }, override: Record<string, string> = {}) {
  const q = new URLSearchParams({ response_type: 'code', code_challenge: o.challenge, code_challenge_method: 'S256', state: o.state, redirect_uri: DESKTOP_REDIRECT_URI, ...override });
  return `/api/auth/desktop/authorize?${q}`;
}

async function authorize(h: Harness, path: string, as?: TestUser) {
  return h.app.request(path, { headers: as ? { authorization: `Bearer session:${as.id}` } : {} });
}

/** authorize as `as`, and return the code from the meetingbuddy:// redirect */
async function codeFor(h: Harness, as: TestUser, pair = pkcePair()) {
  const res = await authorize(h, authorizePath(pair), as);
  expect(res.status).toBe(302);
  const loc = new URL(res.headers.get('location')!);
  expect(`${loc.protocol}//${loc.host}${loc.pathname}`).toBe(DESKTOP_REDIRECT_URI);
  expect(loc.searchParams.get('state')).toBe(pair.state);
  return { code: loc.searchParams.get('code')!, ...pair };
}

const exchange = (h: Harness, code: string, verifier: string, extra: Record<string, unknown> = {}) =>
  h.call('POST', '/api/auth/desktop/token', { body: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: DESKTOP_REDIRECT_URI, ...extra } });

describe.each(REPO_KINDS)('desktop PKCE sign-in [%s]', (kind) => {
  it('authorize -> code -> token -> authenticated /v1/orgs', async () => {
    const h = await harness(kind);
    const ana = await h.user('Ana');
    const org = await h.team(ana);
    const { code, verifier } = await codeFor(h, ana);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const r = await exchange(h, code, verifier);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ token_type: 'Bearer', user: { id: ana.id, email: ana.email, name: ana.name } });
    expect(typeof r.json.token).toBe('string');
    expect(r.json.access_token).toBe(r.json.token);
    expect(r.json.orgs.map((o: { id: string }) => o.id)).toEqual([org]);

    const orgs = await h.call('GET', '/v1/orgs', { as: r.json.token });
    expect(orgs.status).toBe(200);
    expect(orgs.json.orgs).toEqual([expect.objectContaining({ id: org, role: 'admin' })]);
    await h.close();
  });
});

describe('desktop PKCE sign-in rejects', () => {
  async function setup() {
    const h = await harness('memory');
    const ana = await h.user('Ana');
    return { h, ana };
  }

  it('a wrong code_verifier, and the code is burned by the attempt', async () => {
    const { h, ana } = await setup();
    const { code, verifier } = await codeFor(h, ana);
    const wrong = await exchange(h, code, pkcePair().verifier);
    expect(wrong.status).toBe(400);
    expect(wrong.json.error).toBe('invalid_grant');
    expect((await exchange(h, code, verifier)).status).toBe(400);
    await h.close();
  });

  it('a replayed code', async () => {
    const { h, ana } = await setup();
    const { code, verifier } = await codeFor(h, ana);
    expect((await exchange(h, code, verifier)).status).toBe(200);
    const again = await exchange(h, code, verifier);
    expect(again.status).toBe(400);
    expect(again.json.error).toBe('invalid_grant');
    await h.close();
  });

  it('an expired code', async () => {
    const { h, ana } = await setup();
    const { code, verifier } = await codeFor(h, ana);
    h.advance(CODE_TTL_MS);
    const r = await exchange(h, code, verifier);
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('invalid_grant');
    await h.close();
  });

  it('a code that is still fresh just before expiry works', async () => {
    const { h, ana } = await setup();
    const { code, verifier } = await codeFor(h, ana);
    h.advance(CODE_TTL_MS - 1);
    expect((await exchange(h, code, verifier)).status).toBe(200);
    await h.close();
  });

  it('a redirect_uri other than meetingbuddy://auth-callback, at authorize and at token', async () => {
    const { h, ana } = await setup();
    const pair = pkcePair();
    for (const uri of ['https://evil.example/cb', 'meetingbuddy://evil', 'meetingbuddy://auth-callback/x', 'MEETINGBUDDY://auth-callback', 'evil://auth-callback', 'YOGURT://auth-callback', 'yogurt://evil', 'yogurt://auth-callback/x', 'yogurt://auth-callback?x=1']) {
      const res = await authorize(h, authorizePath(pair, { redirect_uri: uri }), ana);
      expect(res.status).toBe(400);
      expect(res.headers.get('location')).toBeNull();
      expect(((await res.json()) as { error: string }).error).toBe('invalid_request');
    }
    const { code, verifier } = await codeFor(h, ana);
    expect((await exchange(h, code, verifier, { redirect_uri: 'https://evil.example/cb' })).status).toBe(400);
    await h.close();
  });

  it('a code_challenge_method other than S256, or a missing challenge or state', async () => {
    const { h, ana } = await setup();
    const pair = pkcePair();
    for (const override of <Record<string, string>[]>[{ code_challenge_method: 'plain' }, { code_challenge_method: '' }, { code_challenge: '' }, { code_challenge: 'short' }, { state: '' }, { response_type: 'token' }]) {
      const res = await authorize(h, authorizePath(pair, override), ana);
      expect(res.status).toBe(400);
      expect(res.headers.get('location')).toBeNull();
    }
    const noMethod = new URLSearchParams({ response_type: 'code', code_challenge: pair.challenge, state: pair.state, redirect_uri: DESKTOP_REDIRECT_URI });
    expect((await authorize(h, `/api/auth/desktop/authorize?${noMethod}`, ana)).status).toBe(400);
    await h.close();
  });

  it('a token request with another grant_type or a malformed verifier', async () => {
    const { h, ana } = await setup();
    const { code, verifier } = await codeFor(h, ana);
    expect((await exchange(h, code, verifier, { grant_type: 'refresh_token' })).status).toBe(400);
    expect((await exchange(h, code, 'too-short')).status).toBe(400);
    expect((await exchange(h, 'no-such-code', verifier)).status).toBe(400);
    await h.close();
  });

  it('an unknown provider', async () => {
    const { h, ana } = await setup();
    expect((await authorize(h, authorizePath(pkcePair(), { provider: 'github' }), ana)).status).toBe(400);
    await h.close();
  });
});

describe('desktop PKCE sign-in without a browser session', () => {
  it('shows a sign-in page that returns to authorize, and issues no code', async () => {
    const h = await harness('memory');
    const pair = pkcePair();
    const res = await authorize(h, authorizePath(pair));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const html = await res.text();
    expect(html).not.toContain('meetingbuddy://auth-callback?');
    const m = /"returnTo":"([^"]+)"/.exec(html);
    const back = new URL(m![1]!, 'http://x');
    expect(back.pathname).toBe('/api/auth/desktop/authorize');
    expect(Object.fromEntries(back.searchParams)).toEqual({
      response_type: 'code', code_challenge: pair.challenge, code_challenge_method: 'S256', state: pair.state, redirect_uri: DESKTOP_REDIRECT_URI,
    });
    await h.close();
  });
});

describe('route precedence', () => {
  it('the desktop routes answer before the better-auth /api/auth/* wildcard', async () => {
    const h = await harness('memory');
    const ana = await h.user('Ana');
    const app = createApp({ ...h.deps, authHandler: async () => new Response('better-auth', { status: 404 }) });
    const pair = pkcePair();
    const res = await app.request(authorizePath(pair), { headers: { authorization: `Bearer session:${ana.id}` } });
    expect(res.status).toBe(302);
    const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
    const tok = await app.request('/api/auth/desktop/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', code, code_verifier: pair.verifier, redirect_uri: DESKTOP_REDIRECT_URI }),
    });
    expect(tok.status).toBe(200);
    expect(await (await app.request('/api/auth/get-session')).text()).toBe('better-auth');
    await h.close();
  });
});

describe('iOS PKCE sign-in through yogurt://auth-callback', () => {
  const iosPath = (pair: { challenge: string; state: string }) => authorizePath(pair, { redirect_uri: IOS_REDIRECT_URI });

  it('authorize redirects to yogurt://auth-callback, and the token exchange needs the same redirect_uri', async () => {
    const h = await harness('memory');
    const ana = await h.user('Ana');
    const pair = pkcePair();
    const res = await authorize(h, iosPath(pair), ana);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('location')!);
    expect(`${loc.protocol}//${loc.host}${loc.pathname}`).toBe(IOS_REDIRECT_URI);
    expect(loc.searchParams.get('state')).toBe(pair.state);
    const r = await exchange(h, loc.searchParams.get('code')!, pair.verifier, { redirect_uri: IOS_REDIRECT_URI });
    expect(r.status).toBe(200);
    expect(r.json.user.id).toBe(ana.id);
    await h.close();
  });

  it('rejects a code issued for one app when redeemed with the other app\'s redirect_uri, and burns it', async () => {
    const h = await harness('memory');
    const ana = await h.user('Ana');

    const ios = pkcePair();
    const iosCode = new URL((await authorize(h, iosPath(ios), ana)).headers.get('location')!).searchParams.get('code')!;
    const crossToMac = await exchange(h, iosCode, ios.verifier, { redirect_uri: DESKTOP_REDIRECT_URI });
    expect(crossToMac.status).toBe(400);
    expect(crossToMac.json).toMatchObject({ error: 'invalid_grant', message: 'redirect_uri mismatch' });
    expect((await exchange(h, iosCode, ios.verifier, { redirect_uri: IOS_REDIRECT_URI })).status).toBe(400);

    const mac = await codeFor(h, ana);
    const crossToIos = await exchange(h, mac.code, mac.verifier, { redirect_uri: IOS_REDIRECT_URI });
    expect(crossToIos.status).toBe(400);
    expect(crossToIos.json.error).toBe('invalid_grant');
    await h.close();
  });

  it('without a session, the sign-in page returns to authorize with redirect_uri=yogurt://auth-callback', async () => {
    const h = await harness('memory');
    const pair = pkcePair();
    const res = await authorize(h, iosPath(pair));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('yogurt://auth-callback?');
    const back = new URL(/"returnTo":"([^"]+)"/.exec(html)![1]!, 'http://x');
    expect(back.pathname).toBe('/api/auth/desktop/authorize');
    expect(back.searchParams.get('redirect_uri')).toBe(IOS_REDIRECT_URI);
    expect(back.searchParams.get('state')).toBe(pair.state);
    await h.close();
  });
});
