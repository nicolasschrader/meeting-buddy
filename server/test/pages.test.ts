import { afterEach, describe, expect, it } from 'vitest';
import { harness, type Harness, type TestUser } from './harness.js';

const get = (h: Harness, path: string, as?: TestUser) => h.app.request(path, { headers: as ? { authorization: `Bearer session:${as.id}` } : {} });

function expectSecureHtml(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/html');
  expect(res.headers.get('cache-control')).toBe('no-store');
  const csp = res.headers.get('content-security-policy')!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('unsafe-inline');
  return /script-src 'nonce-([^']+)'/.exec(csp)![1]!;
}

describe.each(['/', '/login'])('GET %s', (path) => {
  let h: Harness;
  afterEach(() => h?.close());

  it('signed out: the sign-in page returning to /, nonce on every script and style, no external assets', async () => {
    h = await harness('memory');
    const res = await get(h, path);
    const nonce = expectSecureHtml(res);
    const html = await res.text();
    expect(html).toContain('<title>Sign in to Meeting Buddy</title>');
    expect(html).toContain('"returnTo":"/"');
    expect(html).toContain('value="sign-in"');
    expect(html).toContain('value="sign-up"');
    expect(html).toContain('value="magic-link"');
    expect(html).toContain('#E2483D');
    expect(html).toContain('prefers-color-scheme:dark');
    expect(html).not.toContain('data-social=');
    expect(html).not.toMatch(/(src|href)="https?:/);
    for (const tag of html.match(/<(script|style)\b[^>]*>/g)!) expect(tag).toContain(`nonce="${nonce}"`);
  });

  it('signed out with an allowlist: no Create account button, sign-in and magic link stay', async () => {
    h = await harness('memory', { env: { ALLOWED_DOMAINS: 'team.de' } });
    const html = await (await get(h, path)).text();
    expect(html).toContain('value="sign-in"');
    expect(html).toContain('value="magic-link"');
    expect(html).not.toContain('value="sign-up"');
    expect(html).not.toContain('Create account');
  });

  it('signed out: Google and Apple buttons only when configured', async () => {
    h = await harness('memory', { env: { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' } });
    let html = await (await get(h, path)).text();
    expect(html).toContain('data-social="google"');
    expect(html).toContain('Continue with Google');
    expect(html).toContain('errorCallbackURL');
    expect(html).not.toContain('data-social="apple"');
    await h.close();

    h = await harness('memory', { env: { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's', APPLE_CLIENT_ID: 'a', APPLE_CLIENT_SECRET: 's' } });
    html = await (await get(h, path)).text();
    expect(html).toContain('data-social="google"');
    expect(html).toContain('data-social="apple"');
  });

  it('signed in: account and team status with sign-out', async () => {
    h = await harness('memory', { env: { PUBLIC_URL: 'https://meetings.example.com' } });
    const ana = await h.user('Ana');
    await h.team(ana);
    const res = await get(h, path, ana);
    expectSecureHtml(res);
    const html = await res.text();
    expect(html).toContain('<title>Meeting Buddy account</title>');
    expect(html).toContain(ana.email);
    expect(html).toContain('https://meetings.example.com');
    expect(html).toContain('Self-hosted');
    expect(html).toContain('<div class="team-name">Team</div>');
    expect(html).toContain('<span class="badge">Admin</span>');
    expect(html).toContain('/api/auth/sign-out');
    expect(html).not.toContain('value="sign-in"');
  });

  it('signed in without teams: an empty state', async () => {
    h = await harness('memory');
    const bo = await h.user('Bo');
    const html = await (await get(h, path, bo)).text();
    expect(html).toContain('No teams yet.');
  });

  it('escapes user-controlled names', async () => {
    h = await harness('memory');
    const ana = await h.user('Ana');
    const r = await h.call('POST', '/v1/orgs', { as: ana, body: { name: '<script>alert(1)</script>', slug: 'xss-team' } });
    expect(r.status).toBe(201);
    const html = await (await get(h, path, ana)).text();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
