import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CALLBACK_TOKEN, MEET_URL, setup, statusOf, type Harness } from './helpers.js';

// Mirrors server/src/routes/coworker.ts: what it sends to the worker and what its callback routes accept.
const SERVER_STATUSES = ['starting', 'joining', 'needs_login', 'awaiting_admit', 'active', 'stopping', 'stopped', 'error'];

let h: Harness;
afterEach(async () => h?.close());

describe('contract with server/ (routes/coworker.ts)', () => {
  it('accepts the exact payloads server/ sends and calls back in the shapes it parses', async () => {
    h = await setup({ script: { afterJoin: 'active' } });
    const sessionId = `cw_${randomUUID()}`;
    const start = await h.req('POST', '/sessions', {
      sessionId,
      meetingId: 'm'.repeat(200),
      meetUrl: MEET_URL,
      title: null,
      callbackUrl: `${h.callback.url}v1/coworker/sessions/${sessionId}`,
      callbackToken: CALLBACK_TOKEN,
    });
    expect(start.status).toBe(202);
    await vi.waitFor(async () => expect((await statusOf(h, sessionId)).status).toBe('active'));

    // Server forwards loose chunks: only `text` is guaranteed, up to 20k chars.
    const tr = await h.req('POST', `/sessions/${sessionId}/transcript`, {
      chunks: [{ text: 'x'.repeat(20_000) }, { text: 'Can you write a spec for the export button?', speaker: null }],
    });
    expect(tr.status).toBe(202);
    expect((await h.req('POST', `/sessions/${sessionId}/command`, { text: 'research vector databases' })).status).toBe(202);
    expect((await h.req('POST', `/sessions/${sessionId}/screen-share`, { enabled: true })).status).toBe(200);
    await vi.waitFor(() => expect(h.callback.artifacts()).toHaveLength(2));
    expect((await h.req('POST', `/sessions/${sessionId}/stop`, {})).status).toBe(200);
    await h.manager.get(sessionId).flush(); // stop answers before callbacks are delivered

    for (const { auth, body } of h.callback.events()) {
      expect(auth).toBe(`Bearer ${CALLBACK_TOKEN}`);
      expect(SERVER_STATUSES).toContain(body.status);
      expect(typeof body.screenSharing).toBe('boolean');
      expect(body.event.message.length).toBeGreaterThan(0);
      expect(body.event.message.length).toBeLessThanOrEqual(4_000);
      expect(body.event.type.length).toBeLessThanOrEqual(40);
      expect(new Date(body.event.ts).toISOString()).toBe(body.event.ts);
    }
    for (const { body } of h.callback.artifacts()) {
      expect(body.kind.length).toBeLessThanOrEqual(40);
      expect(body.title.length).toBeGreaterThan(0);
      expect(body.title.length).toBeLessThanOrEqual(300);
      expect(body.filename.length).toBeLessThanOrEqual(255);
      expect(body.mimeType).toMatch(/^[\w.+-]+\/[\w.+-]+$/);
      expect(body.contentBase64.length % 4).toBe(0);
      expect(body.contentBase64).toMatch(/^[A-Za-z0-9+/]*={0,2}$/);
    }
    expect(h.callback.events().map((e) => e.body.status).at(-1)).toBe('stopped');
  });
});
