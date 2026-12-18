import { afterEach, describe, expect, it, vi } from 'vitest';
import { CALLBACK_TOKEN, MEET_URL, setup, statusOf, type Harness } from './helpers.js';

let h: Harness;
afterEach(async () => h?.close());

const statuses = (h: Harness) => h.callback.events().map((e) => e.body.status);

describe('session lifecycle', () => {
  it('joining → awaiting_admit → active → stopped, muted and camera off', async () => {
    h = await setup();
    const res = await h.createSession({ displayName: 'Buddy Bot' });
    expect(res.status).toBe(202);
    const created = await res.json();
    expect(created).toMatchObject({ sessionId: 's1', meetingId: 'm1', status: 'joining', screenSharing: false });

    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('awaiting_admit'));
    const driver = h.drivers[0]!;
    expect(driver.opts).toEqual({ meetUrl: MEET_URL, displayName: 'Buddy Bot' });
    expect(driver.calls.slice(0, 2)).toEqual(['open', 'join']);
    expect(driver.micOn).toBe(false);
    expect(driver.camOn).toBe(false);
    expect((await (await h.req('GET', '/healthz', undefined, null)).json()).activeSessions).toBe(1);

    driver.state = 'active'; // host admits us
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('active'));

    const stop = await h.req('POST', '/sessions/s1/stop');
    expect(stop.status).toBe(200);
    expect((await stop.json()).status).toBe('stopped');
    expect(driver.calls).toContain('leave');
    expect(driver.calls.at(-1)).toBe('close');
    expect((await (await h.req('GET', '/healthz', undefined, null)).json()).activeSessions).toBe(0);

    await vi.waitFor(() => expect(statuses(h)).toEqual(['joining', 'awaiting_admit', 'active', 'stopping', 'stopped']));
    for (const e of h.callback.events()) {
      expect(e.auth).toBe(`Bearer ${CALLBACK_TOKEN}`);
      expect(e.body).toMatchObject({ sessionId: 's1', meetingId: 'm1', previewUrl: expect.any(String), event: { id: expect.any(String), type: expect.any(String) } });
    }
  });

  it('never exposes callbackToken or patToken', async () => {
    h = await setup();
    await h.createSession();
    const raw = JSON.stringify(await statusOf(h));
    expect(raw).not.toContain(CALLBACK_TOKEN);
    expect(raw).not.toContain('pat-secret-xyz');
  });

  it('goes to needs_login with the noVNC URL on a login/CAPTCHA gate, then resumes once a human clears it', async () => {
    h = await setup({ script: { open: 'needs_login', afterJoin: 'active' } });
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('needs_login'));
    const view = await statusOf(h);
    expect(view.previewUrl).toBe('http://localhost:6080/vnc.html?autoconnect=1');
    expect(view.activity.at(-1).message).toContain('http://localhost:6080/vnc.html');
    const driver = h.drivers[0]!;
    expect(driver.calls).not.toContain('join'); // never clicks through a gate

    driver.state = 'prejoin'; // human signed in via noVNC
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('active'));
    expect(driver.calls).toContain('join');
    await vi.waitFor(() => expect(statuses(h)).toEqual(['joining', 'needs_login', 'joining', 'active']));
  });

  it('times out of needs_login into error', async () => {
    h = await setup({ script: { open: 'needs_login' }, deps: { loginTimeoutMs: 30 } });
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('error'));
    expect((await statusOf(h)).error).toMatch(/sign-in/);
    expect(h.drivers[0]!.calls).toContain('close');
  });

  it('errors when the host denies the request, and when nobody admits in time', async () => {
    h = await setup({ script: { afterJoin: 'denied' } });
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('error'));
    expect((await statusOf(h)).error).toMatch(/denied/);
    await h.close();

    h = await setup({ deps: { admitTimeoutMs: 30 } });
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('error'));
    expect((await statusOf(h)).error).toMatch(/admitted/);
  });

  it('moves to stopped when the call ends on its own', async () => {
    h = await setup({ script: { afterJoin: 'active' } });
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('active'));
    h.drivers[0]!.state = 'ended';
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('stopped'));
    expect(h.drivers[0]!.calls).toContain('close');
  });

  it('turns driver exceptions into error status', async () => {
    h = await setup();
    const res = await h.createSession();
    expect(res.status).toBe(202);
    h.drivers[0]!.poll = async () => {
      throw new Error('browser crashed');
    };
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('error'));
    expect((await statusOf(h)).error).toBe('browser crashed');
  });

  it('409 on duplicate sessionId, 429 when the single browser profile is busy, reusable after stop', async () => {
    h = await setup();
    expect((await h.createSession()).status).toBe(202);
    const dup = await h.createSession();
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: 'session_exists' });
    const busy = await h.createSession({ sessionId: 's2' });
    expect(busy.status).toBe(429);
    expect(await busy.json()).toMatchObject({ error: 'worker_busy' });

    await h.req('POST', '/sessions/s1/stop');
    expect((await h.createSession({ sessionId: 's2' })).status).toBe(202);
  });

  it('closes a browser that finishes launching after stop (no leaked profile lock)', async () => {
    let finishLaunch!: () => void;
    h = await setup({ script: { openGate: new Promise<void>((r) => (finishLaunch = r)) } });
    await h.createSession();
    const stopping = h.req('POST', '/sessions/s1/stop');
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('stopping'));
    expect((await h.createSession({ sessionId: 's2' })).status).toBe(429); // profile still held
    finishLaunch();
    expect((await (await stopping).json()).status).toBe('stopped');
    const driver = h.drivers[0]!;
    expect(driver.calls.indexOf('close', driver.calls.indexOf('open'))).toBeGreaterThan(-1);
    expect(driver.launched).toBe(false);
    expect(driver.calls).not.toContain('join');
    expect((await h.createSession({ sessionId: 's2' })).status).toBe(202);
  });

  it('keeps the session slot until teardown has closed the browser', async () => {
    h = await setup({ script: { afterJoin: 'active' } });
    await h.createSession();
    await vi.waitFor(async () => expect((await statusOf(h)).status).toBe('active'));
    let finishLeave!: () => void;
    h.drivers[0]!.leave = () => new Promise<void>((r) => (finishLeave = r));
    const stopping = h.req('POST', '/sessions/s1/stop');
    await vi.waitFor(() => expect(finishLeave).toBeTypeOf('function'));
    expect((await statusOf(h)).status).toBe('stopping');
    expect((await h.createSession({ sessionId: 's2' })).status).toBe(429);
    expect((await h.createSession()).status).toBe(409);
    finishLeave();
    await stopping;
    expect((await h.createSession({ sessionId: 's2' })).status).toBe(202);
  });

  it('stop is idempotent and rejects work on a stopped session', async () => {
    h = await setup();
    await h.createSession();
    expect((await h.req('POST', '/sessions/s1/stop')).status).toBe(200);
    const again = await h.req('POST', '/sessions/s1/stop');
    expect((await again.json()).status).toBe('stopped');
    expect(h.drivers[0]!.calls.filter((c) => c === 'leave')).toHaveLength(1);
    expect(h.drivers[0]!.launched).toBe(false);
    expect((await h.req('POST', '/sessions/s1/transcript', { chunks: [{ speaker: 'A', text: 'hi' }] })).status).toBe(409);
    expect((await h.req('POST', '/sessions/s1/command', { text: 'research x' })).status).toBe(409);
    expect((await h.req('POST', '/sessions/missing/stop')).status).toBe(404);
  });
});
