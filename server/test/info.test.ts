import { afterEach, describe, expect, it } from 'vitest';
import { harness, S3_ENV, type Harness } from './harness.js';

describe('GET /v1/server/info', () => {
  let h: Harness;
  afterEach(() => h?.close());

  it('is public and describes capabilities', async () => {
    h = await harness('memory');
    const r = await h.call('GET', '/v1/server/info');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      app: 'Meeting Buddy Server',
      version: '0.1.0-test',
      mode: 'self-hosted',
      features: { teamFolders: true, googleCalendar: true, recordingLeases: true, audioStorage: false, agentApi: true, liveChat: false },
      liveChat: null,
      auth: { pkce: true, providers: ['email', 'magic-link'] },
    });
  });

  it('reports audio storage and OAuth providers only when configured', async () => {
    h = await harness('memory', { env: { ...S3_ENV, MB_MODE: 'hosted', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' } });
    const r = await h.call('GET', '/v1/server/info');
    expect(r.json.mode).toBe('hosted');
    expect(r.json.features.audioStorage).toBe(true);
    expect(r.json.auth.providers).toEqual(['email', 'magic-link', 'google']);
  });

  it('rejects unauthenticated calls to protected routes', async () => {
    h = await harness('memory');
    expect((await h.call('GET', '/v1/meetings')).status).toBe(401);
    expect((await h.call('GET', '/v1/meetings', { as: 'mb_pat_garbage' })).status).toBe(401);
  });
});
