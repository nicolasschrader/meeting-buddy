import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_PNG } from '../src/meetDriver.js';
import { setup, statusOf, type Harness } from './helpers.js';

let h: Harness;
afterEach(async () => h?.close());

async function activeSession(opts: Parameters<typeof setup>[0] = {}) {
  h = await setup({ ...opts, script: { afterJoin: 'active', ...opts.script } });
  await h.createSession();
  await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('active'));
  return h.drivers[0]!;
}

describe('screen share', () => {
  it('refuses to present before the call is active', async () => {
    h = await setup();
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('awaiting_admit'));
    const res = await h.req('POST', '/sessions/s1/screen-share', { enabled: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'not_in_call' });
  });

  it('toggles presenting on and off and reports it in state and callbacks', async () => {
    const driver = await activeSession();
    const on = await h.req('POST', '/sessions/s1/screen-share', { enabled: true });
    expect(await on.json()).toEqual({ screenSharing: true });
    expect((await statusOf(h)).screenSharing).toBe(true);
    expect(driver.presenting).toBe(true);

    const off = await h.req('POST', '/sessions/s1/screen-share', { enabled: false });
    expect(await off.json()).toEqual({ screenSharing: false });
    expect(driver.calls).toEqual(expect.arrayContaining(['screenShare:true', 'screenShare:false']));
    await vi.waitFor(() => expect(h.callback.events().filter((e) => e.body.event.type === 'screen_share').map((e) => e.body.screenSharing)).toEqual([true, false]));
  });

  it('reports 502 when Meet has no present button', async () => {
    await activeSession({ script: { failScreenShare: true } });
    const res = await h.req('POST', '/sessions/s1/screen-share', { enabled: true });
    expect(res.status).toBe(502);
    expect((await statusOf(h)).screenSharing).toBe(false);
  });

  it('reports 502 when Meet does not actually start presenting', async () => {
    await activeSession({ script: { ignoreScreenShare: true } });
    const res = await h.req('POST', '/sessions/s1/screen-share', { enabled: true });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'screen_share_failed' });
    expect((await statusOf(h)).screenSharing).toBe(false);
  });

  it('stop ends the screen share before leaving and closing the browser', async () => {
    const driver = await activeSession();
    await h.req('POST', '/sessions/s1/screen-share', { enabled: true });
    const res = await h.req('POST', '/sessions/s1/stop');
    const view = await res.json();
    expect(view).toMatchObject({ status: 'stopped', screenSharing: false });
    const tail = driver.calls.slice(driver.calls.indexOf('screenShare:true') + 1);
    expect(tail.slice(0, 3)).toEqual(['screenShare:false', 'leave', 'close']);
    expect(driver.launched).toBe(false);
  });

  it('serves a PNG screenshot, falling back to the desktop capture', async () => {
    await activeSession({ deps: { captureDesktop: async () => Buffer.from('DESKTOP') } });
    const page = await h.req('GET', '/sessions/s1/screenshot');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await page.arrayBuffer()).equals(FAKE_PNG)).toBe(true);

    const desk = await h.req('GET', '/sessions/s1/screenshot?source=desktop');
    expect(Buffer.from(await desk.arrayBuffer()).toString()).toBe('DESKTOP');

    h.drivers[0]!.screenshot = async () => {
      throw new Error('page gone');
    };
    const fallback = await h.req('GET', '/sessions/s1/screenshot');
    expect(Buffer.from(await fallback.arrayBuffer()).toString()).toBe('DESKTOP');
  });
});
