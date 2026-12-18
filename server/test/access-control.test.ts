import { memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it, vi } from 'vitest';
import { createBetterAuth, EMAIL_NOT_ALLOWED } from '../src/auth.js';
import { isEmailAllowed, loadConfig } from '../src/config.js';

const list = (env: Record<string, string>) => loadConfig({ MB_MODE: 'self-hosted', ...env });

describe('isEmailAllowed', () => {
  it('lets everyone in when both lists are empty or blank', () => {
    expect(isEmailAllowed('anyone@anywhere.io', list({}))).toBe(true);
    expect(isEmailAllowed('anyone@anywhere.io', list({ ALLOWED_EMAILS: ' ', ALLOWED_DOMAINS: ' , ' }))).toBe(true);
  });

  it('parses the lists trimmed and lowercased', () => {
    const cfg = list({ ALLOWED_EMAILS: ' Ana@Example.com , ,bo@x.io', ALLOWED_DOMAINS: ' @Team.DE ,acme.com ' });
    expect(cfg.allowedEmails).toEqual(['ana@example.com', 'bo@x.io']);
    expect(cfg.allowedDomains).toEqual(['team.de', 'acme.com']);
  });

  it('ALLOWED_EMAILS: exact address only, case-insensitive', () => {
    const cfg = list({ ALLOWED_EMAILS: 'ana@example.com' });
    expect(isEmailAllowed('ana@example.com', cfg)).toBe(true);
    expect(isEmailAllowed(' ANA@Example.com ', cfg)).toBe(true);
    expect(isEmailAllowed('bo@example.com', cfg)).toBe(false);
    expect(isEmailAllowed('ana@example.com.evil.io', cfg)).toBe(false);
    expect(isEmailAllowed('', cfg)).toBe(false);
  });

  it('ALLOWED_DOMAINS: exact domain after the last @, never a suffix or subdomain', () => {
    const cfg = list({ ALLOWED_DOMAINS: 'example.com' });
    expect(isEmailAllowed('ana@example.com', cfg)).toBe(true);
    expect(isEmailAllowed('Bo@EXAMPLE.COM', cfg)).toBe(true);
    expect(isEmailAllowed('ana@evil-example.com', cfg)).toBe(false);
    expect(isEmailAllowed('ana@sub.example.com', cfg)).toBe(false);
    expect(isEmailAllowed('ana@example.com.evil.io', cfg)).toBe(false);
    expect(isEmailAllowed('"x@example.com"@evil.io', cfg)).toBe(false);
    expect(isEmailAllowed('example.com', cfg)).toBe(false);
    expect(isEmailAllowed('@example.com', cfg)).toBe(false);
  });

  it('both lists: either one admits', () => {
    const cfg = list({ ALLOWED_EMAILS: 'freelancer@gmail.com', ALLOWED_DOMAINS: 'team.de' });
    expect(isEmailAllowed('freelancer@gmail.com', cfg)).toBe(true);
    expect(isEmailAllowed('ana@team.de', cfg)).toBe(true);
    expect(isEmailAllowed('other@gmail.com', cfg)).toBe(false);
  });
});

describe('better-auth enforces the allowlist', () => {
  const BASE = 'http://localhost:8787';
  function setup(env: Record<string, string>) {
    const cfg = loadConfig({ MB_MODE: 'self-hosted', BETTER_AUTH_SECRET: 'test-secret-'.padEnd(40, 'x'), ...env });
    const db: Record<string, unknown[]> = { users: [], sessions: [], accounts: [], verifications: [] };
    const auth = createBetterAuth(cfg, memoryAdapter(db));
    const post = (path: string, body: unknown) =>
      auth.handler(new Request(`${BASE}/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify(body) }));
    return { auth, db, post };
  }

  it('refuses password sign-up for an address outside the lists, and creates no user', async () => {
    const { db, post } = setup({ ALLOWED_DOMAINS: 'team.de' });
    const res = await post('/sign-up/email', { email: 'mallory@evil.io', password: 'correct-horse-1', name: 'M' });
    expect(res.status).toBe(400);
    expect(db.users).toHaveLength(0);
  });

  // B1: an unverified password sign-up must not claim a listed address (or a whole listed domain).
  it.each<Record<string, string>>([{ ALLOWED_DOMAINS: 'team.de' }, { ALLOWED_EMAILS: 'ana@team.de' }])('refuses password sign-up even for a listed address: %o', async (env) => {
    const { db, post } = setup(env);
    const res = await post('/sign-up/email', { email: 'ana@team.de', password: 'correct-horse-1', name: 'Ana' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('EMAIL_PASSWORD_SIGN_UP_DISABLED');
    expect(db.users).toHaveLength(0);
    expect(db.sessions).toHaveLength(0);
  });

  it('still allows password sign-up when no list is set', async () => {
    const { auth, post } = setup({});
    const res = await post('/sign-up/email', { email: 'ana@team.de', password: 'correct-horse-1', name: 'Ana' });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    expect((await auth.resolveSession(new Headers({ authorization: `Bearer ${token}` })))?.email).toBe('ana@team.de');
  });

  it('a magic link for a listed address creates a verified account with a valid session', async () => {
    const { auth, db, post } = setup({ ALLOWED_DOMAINS: 'team.de' });
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      expect((await post('/sign-in/magic-link', { email: 'ana@team.de', callbackURL: '/' })).status).toBe(200);
      const url = /\[magic-link\] ana@team\.de: (\S+)/.exec(String(log.mock.calls.at(-1)?.[0]))![1]!;
      const res = await auth.handler(new Request(url));
      const token = res.headers.get('set-auth-token');
      expect(token).toBeTruthy();
      expect((await auth.resolveSession(new Headers({ authorization: `Bearer ${token}` })))?.email).toBe('ana@team.de');
      expect(db.users).toEqual([expect.objectContaining({ email: 'ana@team.de', email_verified: true })]);
    } finally {
      log.mockRestore();
    }
  });

  it('Google sign-in still starts with a list set (only the redirect, not the full callback)', async () => {
    const { post } = setup({ ALLOWED_DOMAINS: 'team.de', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' });
    const res = await post('/sign-in/social', { provider: 'google', callbackURL: '/' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url: string }).url).toMatch(/^https:\/\/accounts\.google\.com\//);
  });

  it('an existing account at a listed address still signs in with its password', async () => {
    const open = setup({});
    expect((await open.post('/sign-up/email', { email: 'ana@team.de', password: 'correct-horse-1', name: 'Ana' })).status).toBe(200);

    const cfg = loadConfig({ MB_MODE: 'self-hosted', BETTER_AUTH_SECRET: 'test-secret-'.padEnd(40, 'x'), ALLOWED_DOMAINS: 'team.de' });
    const locked = createBetterAuth(cfg, memoryAdapter(open.db));
    const signIn = await locked.handler(
      new Request(`${BASE}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: 'ana@team.de', password: 'correct-horse-1' }) }),
    );
    expect(signIn.status).toBe(200);
    const { token } = (await signIn.json()) as { token: string };
    expect((await locked.resolveSession(new Headers({ authorization: `Bearer ${token}` })))?.email).toBe('ana@team.de');
  });

  it('refuses a magic link for an address outside the lists', async () => {
    const { post } = setup({ ALLOWED_EMAILS: 'ana@team.de' });
    expect((await post('/sign-in/magic-link', { email: 'mallory@evil.io' })).status).toBe(403);
  });

  it('refuses sign-in, and drops existing sessions, for an account made before the list was set', async () => {
    const open = setup({});
    const up = await open.post('/sign-up/email', { email: 'old@evil.io', password: 'correct-horse-1', name: 'Old' });
    expect(up.status).toBe(200);
    const { token } = (await up.json()) as { token: string };

    const cfg = loadConfig({ MB_MODE: 'self-hosted', BETTER_AUTH_SECRET: 'test-secret-'.padEnd(40, 'x'), ALLOWED_DOMAINS: 'team.de' });
    const locked = createBetterAuth(cfg, memoryAdapter(open.db));
    const signIn = await locked.handler(
      new Request(`${BASE}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: 'old@evil.io', password: 'correct-horse-1' }) }),
    );
    expect(signIn.status).toBe(403);
    expect(await locked.resolveSession(new Headers({ authorization: `Bearer ${token}` }))).toBeNull();
  });
});
