import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CoWorkerAgent } from './agent.js';
import { CallbackClient } from './callback.js';
import type { FetchLike, Llm } from './llm.js';
import type { MeetDriver, MeetDriverFactory, MeetState } from './meetDriver.js';
import type { Task, Tool, ToolContext } from './tools/types.js';
import type { Activity, Artifact, ArtifactMeta, CreateSessionInput, SessionStatus, SessionView, TaskKind, TranscriptChunk } from './types.js';

export interface SessionManagerDeps {
  driverFactory: MeetDriverFactory;
  llm: Llm;
  fetch: FetchLike;
  artifactDir: string;
  pythonBin: string;
  maxSessions: number;
  previewUrl: string | null;
  searchUrl?: string;
  pollMs?: number;
  /** How long to wait for a host to admit us / for a human to clear a login gate. */
  admitTimeoutMs?: number;
  loginTimeoutMs?: number;
  makeXlsx?: ToolContext['makeXlsx'];
  openOnDesktop?: ToolContext['openOnDesktop'];
  captureDesktop?: () => Promise<Buffer | null>;
  tools?: Partial<Record<TaskKind, Tool>>;
}

export class SessionError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 429 | 500 | 502,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const MAX_ACTIVITY = 200;
const TERMINAL: SessionStatus[] = ['stopping', 'stopped', 'error'];

export class Session {
  status: SessionStatus = 'joining';
  screenSharing = false;
  error: string | null = null;
  readonly createdAt = new Date().toISOString();
  updatedAt = this.createdAt;
  readonly activity: Activity[] = [];
  readonly artifacts: Artifact[] = [];
  readonly agent: CoWorkerAgent;
  readonly callback: CallbackClient;
  /** Resolves when the join/monitor loop exits. */
  loop: Promise<void> = Promise.resolve();
  /** True once the browser is closed for good; only then may another session use the profile. */
  released = false;
  private outbox: Promise<unknown> = Promise.resolve();

  constructor(
    readonly input: CreateSessionInput & { displayName: string },
    readonly driver: MeetDriver,
    private readonly deps: SessionManagerDeps,
  ) {
    this.callback = new CallbackClient(input, deps.fetch);
    this.agent = new CoWorkerAgent({
      llm: deps.llm,
      fetch: deps.fetch,
      workDir: join(deps.artifactDir, input.sessionId),
      pythonBin: deps.pythonBin,
      searchUrl: deps.searchUrl,
      makeXlsx: deps.makeXlsx,
      openOnDesktop: deps.openOnDesktop,
      tools: deps.tools,
      onActivity: (a) => this.log(a),
      onArtifact: (a) => this.addArtifact(a),
    });
  }

  get id(): string {
    return this.input.sessionId;
  }

  get terminal(): boolean {
    return TERMINAL.includes(this.status);
  }

  get previewUrl(): string | null {
    return this.deps.previewUrl;
  }

  view(): SessionView {
    return {
      sessionId: this.input.sessionId,
      meetingId: this.input.meetingId,
      meetUrl: this.input.meetUrl,
      displayName: this.input.displayName,
      status: this.status,
      screenSharing: this.screenSharing,
      previewUrl: this.previewUrl,
      error: this.error,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      activity: [...this.activity],
      artifacts: this.artifacts.map(({ content: _content, ...meta }): ArtifactMeta => meta),
    };
  }

  setStatus(status: SessionStatus, message: string, error?: string): void {
    if (this.status === status) return;
    this.status = status;
    if (error) this.error = error;
    this.log({ type: status === 'error' ? 'error' : 'status', message });
  }

  log(a: Omit<Activity, 'id' | 'ts'>): void {
    const event: Activity = { id: randomUUID(), ts: new Date().toISOString(), ...a, message: a.message.slice(0, 4_000) };
    this.activity.push(event);
    if (this.activity.length > MAX_ACTIVITY) this.activity.splice(0, this.activity.length - MAX_ACTIVITY);
    this.updatedAt = event.ts;
    const snapshot = { status: this.status, screenSharing: this.screenSharing, previewUrl: this.previewUrl, event };
    // Serialized so the server sees events in order.
    this.outbox = this.outbox.then(() => this.callback.postEvent(snapshot));
  }

  /** Resolves once every queued callback request has been attempted. */
  flush(): Promise<unknown> {
    return this.outbox;
  }

  private async addArtifact(artifact: Artifact): Promise<void> {
    this.artifacts.push(artifact);
    const upload = this.outbox.then(() => this.callback.uploadArtifact(artifact));
    this.outbox = upload;
    artifact.uploaded = await upload;
    if (!artifact.uploaded) this.log({ type: 'error', message: `Upload of ${artifact.filename} failed`, artifactId: artifact.id });
  }
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly deps: SessionManagerDeps) {}

  get activeCount(): number {
    return [...this.sessions.values()].filter((s) => !s.released).length;
  }

  get(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new SessionError(404, 'session_not_found', `No session ${id}`);
    return session;
  }

  create(input: CreateSessionInput): Session {
    const existing = this.sessions.get(input.sessionId);
    if (existing && !existing.released) throw new SessionError(409, 'session_exists', `Session ${input.sessionId} is already running`);
    if (this.activeCount >= this.deps.maxSessions) {
      throw new SessionError(429, 'worker_busy', `Worker runs at most ${this.deps.maxSessions} session(s) at a time`);
    }
    const session = new Session(
      { ...input, displayName: input.displayName ?? 'Meeting Buddy Co-Worker' },
      this.deps.driverFactory(input.sessionId),
      this.deps,
    );
    this.sessions.set(input.sessionId, session);
    session.log({ type: 'status', message: 'Joining Google Meet (mic and camera off)' });
    session.loop = this.runJoin(session);
    return session;
  }

  async transcript(id: string, chunks: TranscriptChunk[]): Promise<Task[]> {
    const session = this.live(id);
    return session.agent.ingest(chunks);
  }

  command(id: string, text: string): Task {
    return this.live(id).agent.command(text);
  }

  async screenShare(id: string, enabled: boolean): Promise<boolean> {
    const session = this.live(id);
    if (session.status !== 'active') throw new SessionError(409, 'not_in_call', `Screen share needs an active call (status: ${session.status})`);
    try {
      session.screenSharing = await session.driver.setScreenShare(enabled);
    } catch (err) {
      session.log({ type: 'error', message: `Screen share ${enabled ? 'start' : 'stop'} failed: ${(err as Error).message}` });
      throw new SessionError(502, 'screen_share_failed', (err as Error).message);
    }
    // server/ only reads the HTTP status, so a toggle that did not take must not answer 200.
    if (session.screenSharing !== enabled) {
      const message = `Meet did not ${enabled ? 'start' : 'stop'} presenting`;
      session.log({ type: 'error', message });
      throw new SessionError(502, 'screen_share_failed', message);
    }
    session.log({ type: 'screen_share', message: session.screenSharing ? 'Presenting the co-worker desktop' : 'Stopped presenting' });
    return session.screenSharing;
  }

  async screenshot(id: string, source: 'page' | 'desktop' = 'page'): Promise<Buffer> {
    const session = this.get(id);
    if (source === 'desktop' || session.terminal) {
      const desktop = await this.deps.captureDesktop?.();
      if (desktop) return desktop;
      if (session.terminal) throw new SessionError(409, 'session_ended', 'Session has ended');
    }
    try {
      return await session.driver.screenshot();
    } catch (err) {
      const desktop = await this.deps.captureDesktop?.();
      if (desktop) return desktop;
      throw new SessionError(502, 'screenshot_failed', (err as Error).message);
    }
  }

  async stop(id: string, reason = 'Stopped by request'): Promise<Session> {
    const session = this.get(id);
    if (session.status === 'stopped' || session.status === 'stopping') return session;
    session.setStatus('stopping', reason);
    session.agent.stop();
    await this.teardown(session);
    // The status flip ends the join loop; wait for it so nothing touches the driver afterwards.
    await session.loop.catch(() => {});
    // Not awaiting callback delivery: server/ waits at most 15s for this response.
    session.setStatus('stopped', 'Left the call and closed the browser');
    return session;
  }

  /** Shutdown: leave every call, then give pending callbacks up to 5s to reach server/. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].filter((s) => !s.terminal).map((s) => this.stop(s.id, 'Worker shutting down')));
    const flushed = Promise.all([...this.sessions.values()].map((s) => s.flush()));
    await Promise.race([flushed, new Promise((r) => setTimeout(r, 5_000).unref())]);
  }

  private live(id: string): Session {
    const session = this.get(id);
    if (session.terminal) throw new SessionError(409, 'session_ended', `Session is ${session.status}`);
    return session;
  }

  private async teardown(session: Session): Promise<void> {
    const { driver } = session;
    if (session.screenSharing) {
      session.screenSharing = await driver.setScreenShare(false).catch(() => false);
    }
    await driver.leave().catch((err) => console.warn(`[session ${session.id}] leave failed: ${(err as Error).message}`));
    await driver.close().catch(() => {});
  }

  private sleep(): Promise<void> {
    return new Promise((r) => setTimeout(r, this.deps.pollMs ?? 2_000));
  }

  /** joining → (needs_login ⇄) → awaiting_admit → active, then watch for the call ending. */
  private async runJoin(session: Session): Promise<void> {
    const { driver } = session;
    const admitTimeout = this.deps.admitTimeoutMs ?? 10 * 60_000;
    const loginTimeout = this.deps.loginTimeoutMs ?? 30 * 60_000;
    let waitingSince = Date.now();
    let joinAttempts = 0;
    let state: MeetState;
    try {
      state = await driver.open({ meetUrl: session.input.meetUrl, displayName: session.input.displayName });
      while (!session.terminal) {
        if (state === 'needs_login') {
          if (session.status !== 'needs_login') {
            waitingSince = Date.now();
            session.setStatus('needs_login', `Google needs a human sign-in or check. Open ${session.previewUrl ?? 'the noVNC desktop'} and complete it; the co-worker never solves CAPTCHAs.`);
          } else if (Date.now() - waitingSince > loginTimeout) {
            return this.fail(session, 'Timed out waiting for sign-in');
          }
        } else if (state === 'prejoin') {
          if (++joinAttempts > 5) return this.fail(session, 'Could not join the call after 5 attempts');
          if (session.status !== 'joining') session.setStatus('joining', 'Sign-in cleared, joining the call');
          state = await driver.join();
          continue;
        } else if (state === 'awaiting_admit') {
          if (session.status !== 'awaiting_admit') {
            waitingSince = Date.now();
            session.setStatus('awaiting_admit', 'Asked to join; waiting for a host to admit the co-worker');
          } else if (Date.now() - waitingSince > admitTimeout) {
            return this.fail(session, 'Nobody admitted the co-worker in time');
          }
        } else if (state === 'active') {
          session.setStatus('active', 'In the call, muted with camera off');
        } else if (state === 'denied') {
          return this.fail(session, 'The host denied the join request or removed the co-worker');
        } else if (state === 'ended') {
          if (session.status === 'active') {
            session.agent.stop();
            await this.teardown(session);
            session.setStatus('stopped', 'The call ended');
            return;
          }
          return this.fail(session, 'The meeting page closed before the co-worker joined');
        }
        await this.sleep();
        if (session.terminal) return;
        state = await driver.poll();
      }
    } catch (err) {
      if (!session.terminal) await this.fail(session, (err as Error).message);
    } finally {
      // A stop that lands while open()/join() is still launching closes nothing; close again now.
      await driver.close().catch(() => {});
      session.released = true;
    }
  }

  private async fail(session: Session, message: string): Promise<void> {
    if (session.terminal) return;
    session.agent.stop();
    session.setStatus('error', message, message);
    await this.teardown(session);
  }
}
