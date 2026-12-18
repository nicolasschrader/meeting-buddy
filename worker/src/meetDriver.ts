import type { BrowserContext, Page } from 'playwright-core';

/**
 * What the Meet tab currently shows.
 * - prejoin: green room with "Join now" / "Ask to join"
 * - needs_login: Google sign-in, CAPTCHA or "unusual traffic" gate. Never automated: a human clears it via noVNC.
 * - awaiting_admit: knocked, waiting for a host
 * - active: in the call ("Leave call" visible)
 * - denied / ended: terminal
 */
export type MeetState = 'prejoin' | 'needs_login' | 'awaiting_admit' | 'active' | 'denied' | 'ended' | 'unknown';

export interface MeetJoinOptions {
  meetUrl: string;
  displayName: string;
}

export interface MeetDriver {
  /** Launch the browser, open the Meet URL and report which gate it shows. */
  open(opts: MeetJoinOptions): Promise<MeetState>;
  /** Mute mic + camera (verified), set the guest name, click Join now / Ask to join. */
  join(): Promise<MeetState>;
  poll(): Promise<MeetState>;
  /** Returns whether Meet shows us presenting afterwards. */
  setScreenShare(enabled: boolean): Promise<boolean>;
  screenshot(): Promise<Buffer>;
  leave(): Promise<void>;
  close(): Promise<void>;
}

export type MeetDriverFactory = (sessionId: string) => MeetDriver;

// ---------------------------------------------------------------------------
// Fake driver: deterministic, scriptable, used by tests and COWORKER_FAKE_DRIVER=1.
// ---------------------------------------------------------------------------

export interface FakeScript {
  /** State `open()` reports. Default 'prejoin'. */
  open?: MeetState;
  /** State after `join()`. Default 'awaiting_admit'. */
  afterJoin?: MeetState;
  failScreenShare?: boolean;
  /** Meet shows no change after the share toggle (returns the old state). */
  ignoreScreenShare?: boolean;
  /** `open()` waits for this before "launching", to simulate a slow browser start. */
  openGate?: Promise<void>;
}

// 1x1 transparent PNG.
export const FAKE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

export class FakeMeetDriver implements MeetDriver {
  /** Tests flip this to simulate the host admitting us, the user logging in, the call ending... */
  state: MeetState = 'unknown';
  presenting = false;
  readonly calls: string[] = [];
  opts: MeetJoinOptions | null = null;
  micOn = true;
  camOn = true;
  /** Mirrors a live browser context: set by open(), cleared by close(). */
  launched = false;

  constructor(private readonly script: FakeScript = {}) {}

  async open(opts: MeetJoinOptions) {
    this.calls.push('open');
    this.opts = opts;
    await this.script.openGate;
    this.launched = true;
    this.state = this.script.open ?? 'prejoin';
    return this.state;
  }
  async join() {
    this.calls.push('join');
    this.micOn = false;
    this.camOn = false;
    this.state = this.script.afterJoin ?? 'awaiting_admit';
    return this.state;
  }
  async poll() {
    return this.state;
  }
  async setScreenShare(enabled: boolean) {
    this.calls.push(`screenShare:${enabled}`);
    if (this.script.failScreenShare) throw new Error('Present button not found');
    if (!this.script.ignoreScreenShare) this.presenting = enabled;
    return this.presenting;
  }
  async screenshot() {
    this.calls.push('screenshot');
    return FAKE_PNG;
  }
  async leave() {
    this.calls.push('leave');
    this.state = 'ended';
  }
  async close() {
    this.calls.push('close');
    this.launched = false;
  }
}

// ---------------------------------------------------------------------------
// Playwright driver: real Chromium on the Xvfb display with the persistent profile.
// ---------------------------------------------------------------------------

export interface PlaywrightDriverOptions {
  profileDir: string;
  executablePath?: string;
  /** Title Chromium auto-picks in the getDisplayMedia picker (`--auto-select-desktop-capture-source`). */
  captureSource: string;
}

const GATE_TEXT = [
  /unusual traffic/i,
  /verify it'?s you/i,
  /couldn'?t sign you in/i,
  /this browser or app may not be secure/i,
  /sign in to join/i,
  /to join this call, sign in/i,
  /i'?m not a robot/i,
];
const DENIED_TEXT = [/you can'?t join this (video )?call/i, /denied your request/i, /you'?ve been removed/i, /no one responded to your request/i];
const ENDED_TEXT = [/you left the meeting/i, /the call has ended/i, /you'?ve left the call/i, /return to home screen/i];
const WAITING_TEXT = [/asking to be (let|admitted) in/i, /you'?ll join the call when someone lets you in/i, /waiting for the host/i, /please wait until a meeting host/i];

export class PlaywrightMeetDriver implements MeetDriver {
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private opts: MeetJoinOptions | null = null;

  constructor(private readonly options: PlaywrightDriverOptions) {}

  async open(opts: MeetJoinOptions): Promise<MeetState> {
    this.opts = opts;
    // Loaded lazily so tests and typecheck never touch a browser binary.
    const { chromium } = await import('playwright-core');
    this.context = await chromium.launchPersistentContext(this.options.profileDir, {
      headless: false,
      executablePath: this.options.executablePath,
      locale: 'en-US',
      viewport: null,
      permissions: ['microphone', 'camera'],
      args: [
        '--lang=en-US',
        '--window-position=0,0',
        '--window-size=1280,800',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-dev-shm-usage',
        `--auto-select-desktop-capture-source=${this.options.captureSource}`,
      ],
    });
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    await this.page.goto(opts.meetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await this.page.waitForTimeout(2_500);
    return this.poll();
  }

  async join(): Promise<MeetState> {
    const page = this.requirePage();
    // Prefer Meet's own "join without devices" path when it offers one.
    await this.clickIfVisible(/continue without microphone and camera/i);
    await this.ensureOff('microphone');
    await this.ensureOff('camera');

    const nameInput = page.getByRole('textbox', { name: /your name/i });
    if (this.opts && (await nameInput.isVisible().catch(() => false))) await nameInput.fill(this.opts.displayName);

    const joined =
      (await this.clickIfVisible(/^join now$/i)) || (await this.clickIfVisible(/^ask to join$/i)) || (await this.clickIfVisible(/^join here too$/i));
    if (!joined) return this.poll();
    await page.waitForTimeout(2_000);
    return this.poll();
  }

  async poll(): Promise<MeetState> {
    const page = this.page;
    if (!page || page.isClosed()) return 'ended';
    const url = page.url();
    if (/^https:\/\/accounts\.google\.com\//.test(url)) return 'needs_login';
    // After a human signs in, Google may land on the Meet home page instead of the meeting.
    if (this.opts && /^https:\/\/meet\.google\.com\/(\?|$|landing)/.test(url)) {
      await page.goto(this.opts.meetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
      await page.waitForTimeout(2_000);
    }
    if (await page.locator('iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]').count().catch(() => 0)) return 'needs_login';
    const text = (await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '')) ?? '';
    if (GATE_TEXT.some((re) => re.test(text))) return 'needs_login';
    if (DENIED_TEXT.some((re) => re.test(text))) return 'denied';
    if (ENDED_TEXT.some((re) => re.test(text))) return 'ended';
    if (await this.buttonVisible(/leave call/i)) return 'active';
    if (WAITING_TEXT.some((re) => re.test(text))) return 'awaiting_admit';
    if ((await this.buttonVisible(/^join now$/i)) || (await this.buttonVisible(/^ask to join$/i))) return 'prejoin';
    // A signed-out page that only offers "Sign in" is a login gate, too.
    if (await this.buttonVisible(/^sign in$/i)) return 'needs_login';
    return 'unknown';
  }

  async setScreenShare(enabled: boolean): Promise<boolean> {
    const page = this.requirePage();
    if (enabled === (await this.isPresenting())) return enabled;
    if (enabled) {
      const clicked = (await this.clickIfVisible(/^share screen$/i)) || (await this.clickIfVisible(/^present now$/i));
      if (!clicked) throw new Error('Meet share-screen button not found');
      // Older Meet shows a menu first; Chromium's picker is auto-accepted by the launch flag.
      await page.waitForTimeout(800);
      await this.clickMenuItemIfVisible(/your entire screen|entire screen/i);
    } else {
      const clicked = (await this.clickIfVisible(/stop presenting|stop sharing/i)) || (await this.clickIfVisible(/^share screen$/i));
      if (!clicked) throw new Error('Meet stop-presenting button not found');
    }
    await page.waitForTimeout(2_000);
    return this.isPresenting();
  }

  async screenshot(): Promise<Buffer> {
    return this.requirePage().screenshot({ type: 'png' });
  }

  async leave(): Promise<void> {
    if (!this.page || this.page.isClosed()) return;
    if (await this.clickIfVisible(/leave call/i)) await this.page.waitForTimeout(1_000).catch(() => {});
  }

  async close(): Promise<void> {
    const ctx = this.context;
    this.context = null;
    this.page = null;
    await ctx?.close().catch(() => {});
  }

  private requirePage(): Page {
    if (!this.page || this.page.isClosed()) throw new Error('Meet page is not open');
    return this.page;
  }

  private async isPresenting(): Promise<boolean> {
    const page = this.requirePage();
    if (await this.buttonVisible(/stop presenting|stop sharing/i)) return true;
    const text = await page.locator('body').innerText({ timeout: 3_000 }).catch(() => '');
    return /you are presenting|you'?re presenting/i.test(text);
  }

  private async ensureOff(device: 'microphone' | 'camera'): Promise<void> {
    const offLabel = new RegExp(`turn off ${device}`, 'i');
    const onLabel = new RegExp(`turn on ${device}`, 'i');
    if (await this.buttonVisible(offLabel)) await this.clickIfVisible(offLabel);
    // Never join with a live mic: the PulseAudio default source is the meeting's own audio.
    if (await this.buttonVisible(offLabel)) throw new Error(`Could not turn off ${device} before joining`);
    if (!(await this.buttonVisible(onLabel))) console.warn(`[meet] ${device} toggle not found; assuming no device`);
  }

  private async buttonVisible(name: RegExp): Promise<boolean> {
    const page = this.page;
    if (!page) return false;
    return page
      .getByRole('button', { name })
      .first()
      .isVisible()
      .catch(() => false);
  }

  private async clickIfVisible(name: RegExp): Promise<boolean> {
    const page = this.page;
    if (!page) return false;
    const button = page.getByRole('button', { name }).first();
    if (!(await button.isVisible().catch(() => false))) return false;
    await button.click({ timeout: 5_000 });
    return true;
  }

  private async clickMenuItemIfVisible(name: RegExp): Promise<boolean> {
    const page = this.requirePage();
    const item = page.getByRole('menuitem', { name }).first();
    if (!(await item.isVisible().catch(() => false))) return false;
    await item.click({ timeout: 5_000 });
    return true;
  }
}
