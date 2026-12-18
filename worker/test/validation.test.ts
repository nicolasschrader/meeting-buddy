import { afterEach, describe, expect, it } from 'vitest';
import { isValidMeetUrl } from '../src/types.js';
import { setup, type Harness } from './helpers.js';

let h: Harness;
afterEach(async () => h?.close());

describe('Meet URL validation', () => {
  it.each([
    'https://meet.google.com/abc-defg-hij',
    'https://meet.google.com/abc-defg-hij/',
    'https://meet.google.com/abc-defg-hij?authuser=0',
    'https://meet.google.com/lookup/team-standup',
    'https://meet.google.com/team-standup',
  ])('accepts %s', (url) => expect(isValidMeetUrl(url)).toBe(true));

  it.each([
    'http://meet.google.com/abc-defg-hij',
    'https://meet.google.com.evil.com/abc-defg-hij',
    'https://evil.com/meet.google.com/abc-defg-hij',
    'https://user:pw@meet.google.com/abc-defg-hij',
    'https://meet.google.com:8443/abc-defg-hij',
    'https://meet.google.com/',
    'https://meet.google.com/abc-defg-hij/../../x',
    'https://meet.google.com/landing',
    'https://meet.google.com/new',
    'https://meet.google.com/abc/def/ghi',
    'https://zoom.us/j/123',
    'javascript:alert(1)',
    'not a url',
  ])('rejects %s', (url) => expect(isValidMeetUrl(url)).toBe(false));

  it('POST /sessions returns 400 for a non-Meet URL and launches no browser', async () => {
    h = await setup();
    const res = await h.createSession({ meetUrl: 'https://zoom.us/j/123' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_request', message: expect.stringContaining('meetUrl') });
    expect(h.drivers).toHaveLength(0);
  });

  it('POST /sessions returns 400 for missing callback fields and bad JSON', async () => {
    h = await setup();
    expect((await h.createSession({ callbackToken: '' })).status).toBe(400);
    expect((await h.createSession({ callbackUrl: 'ftp://x/y' })).status).toBe(400);
    const bad = await h.app.request('/sessions', {
      method: 'POST',
      headers: { authorization: 'Bearer test-worker-secret-123456', 'content-type': 'application/json' },
      body: '{nope',
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_json' });
  });

  it('validates transcript, command and screen-share bodies', async () => {
    h = await setup();
    await h.createSession();
    expect((await h.req('POST', '/sessions/s1/transcript', { chunks: [] })).status).toBe(400);
    expect((await h.req('POST', '/sessions/s1/command', { text: '   ' })).status).toBe(400);
    expect((await h.req('POST', '/sessions/s1/screen-share', { enabled: 'yes' })).status).toBe(400);
  });
});
