import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { authenticate, hashSecret, requireOrg, sessionOnly } from '../auth.js';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError } from '../errors.js';
import type { EventType } from '../events.js';
import { readJson } from '../http.js';
import { COWORKER_STATUSES, COWORKER_TERMINAL, type CoworkerActivity, type CoworkerSession, type Ctx } from '../types.js';

/** ~10 MiB decoded. */
const MAX_ARTIFACT_BASE64 = 14 * 1024 * 1024;

const MeetUrl = z
  .string()
  .max(2000)
  .transform((s, ctx) => {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'meetUrl must be a https://meet.google.com/... link' });
      return z.NEVER;
    }
    // Exact host: a prefix check would let meet.google.com.evil.example through.
    if (u.protocol !== 'https:' || u.hostname !== 'meet.google.com' || u.port || u.username || u.password || u.pathname.length < 2) {
      ctx.addIssue({ code: 'custom', message: 'meetUrl must be a https://meet.google.com/... link' });
      return z.NEVER;
    }
    u.hash = '';
    return u.toString();
  });

const Start = z.object({ meetingId: z.string().min(1).max(200), meetUrl: MeetUrl, title: z.string().max(300).optional() });
const Command = z.object({ text: z.string().trim().min(1).max(4000) });
const Transcript = z.object({ chunks: z.array(z.looseObject({ text: z.string().max(20_000) })).min(1).max(500) });
const ScreenShare = z.object({ enabled: z.boolean() });
const Decide = z.object({ approvalId: z.string().min(1).max(200), decision: z.enum(['approve', 'deny']), reason: z.string().trim().max(1000).optional() });
/** A Freefall safety-gate request, as the worker reports it. */
const ApprovalIn = z.object({
  id: z.string().min(1).max(200),
  action: z.string().min(1).max(2000),
  reason: z.string().max(4000).default(''),
  risk: z.enum(['low', 'medium', 'high']),
  requestedAt: z.string().datetime({ offset: true }).optional(),
});

const ActivityIn = z.object({
  text: z.string().min(1).max(4000),
  kind: z.string().min(1).max(40).optional(),
  at: z.string().datetime({ offset: true }).optional(),
});
/** The worker's own activity record, sent as `event`. */
const WorkerActivity = z.object({
  ts: z.string().datetime({ offset: true }).optional(),
  type: z.string().min(1).max(40).optional(),
  // The worker may send an empty message (an empty `say`); it is dropped, not refused.
  message: z.string().max(4000),
});
const WorkerEvent = z.object({
  status: z.enum(COWORKER_STATUSES).optional(),
  screenSharing: z.boolean().optional(),
  activity: z.union([ActivityIn, z.array(ActivityIn).max(100)]).optional(),
  event: WorkerActivity.optional(),
  error: z.string().max(4000).nullable().optional(),
  pendingApproval: ApprovalIn.nullable().optional(),
});
const ArtifactIn = z.object({
  kind: z.string().min(1).max(40),
  title: z.string().min(1).max(300),
  // The worker sends `filename`; `fileName` is accepted too.
  fileName: z.string().min(1).max(255).optional(),
  filename: z.string().min(1).max(255).optional(),
  mimeType: z.string().max(200).regex(/^[\w.+-]+\/[\w.+-]+(\s*;\s*[\w.+-]+=[\w.+"-]+)*$/),
  contentBase64: z
    .string()
    .max(MAX_ARTIFACT_BASE64)
    .refine((s) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s), 'contentBase64 must be padded base64'),
});

/**
 * Live co-worker bot. Users start/steer a bot session for a meeting; the worker (a separate
 * container driving a browser in Google Meet) reports back through per-session callback routes
 * authenticated by a random token handed to it at start (only its SHA-256 is stored).
 * Worker API (all POST, `Authorization: Bearer <COWORKER_WORKER_SECRET>`):
 *   /sessions {sessionId, meetingId, meetUrl, title, callbackUrl, callbackToken}
 *   /sessions/:id/command {text} · /sessions/:id/transcript {chunks} · /sessions/:id/screen-share {enabled} · /sessions/:id/stop {}
 *   /sessions/:id/approvals/:approvalId {decision, reason?} · /sessions/:id/pause {} · /sessions/:id/resume {}
 * The worker calls back to `${callbackUrl}/events` and `${callbackUrl}/artifacts`, callbackUrl being
 * /v1/coworker/internal/sessions/:id (the older /v1/coworker/sessions/:id/{events,artifacts} still answer).
 */
export function coworkerRoutes(deps: Deps) {
  const { repo, bus, config } = deps;
  const app = new Hono<AppEnv>();

  async function worker(path: string, body: unknown): Promise<void> {
    if (!config.coworkerUrl) throw new ApiError(501, 'coworker_not_configured');
    let res: Response;
    try {
      res = await (deps.fetch ?? fetch)(`${config.coworkerUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(config.coworkerSecret ? { authorization: `Bearer ${config.coworkerSecret}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new ApiError(502, 'coworker_unreachable', (e as Error).message);
    }
    if (!res.ok) throw new ApiError(502, 'coworker_worker_error', `Worker answered ${res.status}`);
  }

  async function publish(ctx: Ctx, type: EventType, data: unknown) {
    const members = await repo.listOrgMembers(ctx);
    bus.publish({ type, orgId: ctx.orgId, audience: members.map((m) => m.userId), data });
  }
  const updated = (ctx: Ctx, session: CoworkerSession) => publish(ctx, 'coworker.updated', { session });

  async function liveSession(ctx: Ctx, id: string): Promise<CoworkerSession> {
    const s = await repo.getCoworkerSession(ctx, id);
    if (!s) throw new ApiError(404, 'not_found');
    if (s.endedAt) throw new ApiError(409, 'session_ended');
    return s;
  }

  // ---- user routes (interactive sessions only) ----
  const user = [authenticate(deps), sessionOnly, requireOrg(deps)] as const;

  app.post('/v1/coworker/sessions', ...user, async (c) => {
    if (!config.coworkerUrl) throw new ApiError(501, 'coworker_not_configured');
    const ctx = c.get('ctx');
    const input = await readJson(c, Start);
    const running = (await repo.listCoworkerSessions(ctx, input.meetingId)).find((s) => !s.endedAt);
    if (running) return c.json({ error: 'session_active', session: running }, 409);

    const id = `cw_${randomUUID()}`;
    const callbackToken = randomBytes(32).toString('hex');
    let session = await repo.createCoworkerSession(ctx, {
      id,
      meetingId: input.meetingId,
      meetUrl: input.meetUrl,
      previewUrl: config.coworkerPublicVncUrl,
      callbackTokenHash: hashSecret(callbackToken),
    });
    await updated(ctx, session);
    try {
      await worker('/sessions', {
        sessionId: id,
        meetingId: input.meetingId,
        meetUrl: input.meetUrl,
        title: input.title ?? null,
        callbackUrl: `${config.coworkerCallbackUrl}/v1/coworker/internal/sessions/${id}`,
        callbackToken,
      });
    } catch (e) {
      const failed = await repo.updateCoworkerSession(ctx, id, { status: 'error', error: (e as Error).message, endedAt: deps.now().toISOString() });
      if (failed) await updated(ctx, failed);
      throw e;
    }
    session = (await repo.getCoworkerSession(ctx, id)) ?? session;
    return c.json({ session }, 201);
  });

  app.get('/v1/coworker/sessions', ...user, async (c) => {
    const meetingId = c.req.query('meetingId') || undefined;
    return c.json({ sessions: await repo.listCoworkerSessions(c.get('ctx'), meetingId) });
  });

  app.get('/v1/coworker/sessions/:id', ...user, async (c) => {
    const ctx = c.get('ctx');
    const session = await repo.getCoworkerSession(ctx, c.req.param('id'));
    if (!session) throw new ApiError(404, 'not_found');
    return c.json({ session, artifacts: await repo.listCoworkerArtifacts(ctx, session.id) });
  });

  app.post('/v1/coworker/sessions/:id/command', ...user, async (c) => {
    const s = await liveSession(c.get('ctx'), c.req.param('id'));
    const { text } = await readJson(c, Command);
    await worker(`/sessions/${encodeURIComponent(s.id)}/command`, { text });
    return c.json({ ok: true });
  });

  app.post('/v1/coworker/sessions/:id/transcript', ...user, async (c) => {
    const s = await liveSession(c.get('ctx'), c.req.param('id'));
    const { chunks } = await readJson(c, Transcript);
    await worker(`/sessions/${encodeURIComponent(s.id)}/transcript`, { chunks });
    return c.json({ ok: true, accepted: chunks.length });
  });

  app.post('/v1/coworker/sessions/:id/screen-share', ...user, async (c) => {
    const ctx = c.get('ctx');
    const s = await liveSession(ctx, c.req.param('id'));
    const { enabled } = await readJson(c, ScreenShare);
    await worker(`/sessions/${encodeURIComponent(s.id)}/screen-share`, { enabled });
    const session = (await repo.updateCoworkerSession(ctx, s.id, { screenSharing: enabled }))!;
    await updated(ctx, session);
    return c.json({ session });
  });

  app.post('/v1/coworker/sessions/:id/approve', ...user, async (c) => {
    const ctx = c.get('ctx');
    const s = await liveSession(ctx, c.req.param('id'));
    const { approvalId, decision, reason } = await readJson(c, Decide);
    const pending = s.pendingApproval;
    if (!pending || pending.id !== approvalId) throw new ApiError(409, 'approval_not_pending');
    await worker(`/sessions/${encodeURIComponent(s.id)}/approvals/${encodeURIComponent(approvalId)}`, { decision, ...(reason ? { reason } : {}) });
    const session = (await repo.updateCoworkerSession(ctx, s.id, {
      status: decision === 'approve' ? 'working' : 'in_meeting',
      pendingApproval: null,
      activity: [{ at: deps.now().toISOString(), kind: 'approval', text: `${decision === 'approve' ? 'Approved' : 'Denied'}: ${pending.action}${reason ? ` (${reason})` : ''}` }],
    }))!;
    await updated(ctx, session);
    return c.json({ session });
  });

  for (const [action, status] of [['pause', 'paused'], ['resume', 'in_meeting']] as const) {
    app.post(`/v1/coworker/sessions/:id/${action}`, ...user, async (c) => {
      const ctx = c.get('ctx');
      const s = await liveSession(ctx, c.req.param('id'));
      await worker(`/sessions/${encodeURIComponent(s.id)}/${action}`, {});
      const session = (await repo.updateCoworkerSession(ctx, s.id, { status, pendingApproval: null }))!;
      await updated(ctx, session);
      return c.json({ session });
    });
  }

  app.post('/v1/coworker/sessions/:id/stop', ...user, async (c) => {
    const ctx = c.get('ctx');
    const s = await repo.getCoworkerSession(ctx, c.req.param('id'));
    if (!s) throw new ApiError(404, 'not_found');
    if (s.endedAt) return c.json({ session: s });
    // The user wants it gone: mark it stopped even if the worker cannot be reached, and say why.
    let workerError: string | undefined;
    try {
      await worker(`/sessions/${encodeURIComponent(s.id)}/stop`, {});
    } catch (e) {
      workerError = (e as Error).message;
    }
    const session = (await repo.updateCoworkerSession(ctx, s.id, {
      status: 'stopped',
      screenSharing: false,
      pendingApproval: null,
      endedAt: deps.now().toISOString(),
      ...(workerError ? { error: `Stop not confirmed by worker: ${workerError}` } : {}),
    }))!;
    await updated(ctx, session);
    return c.json({ session });
  });

  app.get('/v1/coworker/sessions/:id/artifacts/:artifactId/download', ...user, async (c) => {
    const a = await repo.getCoworkerArtifact(c.get('ctx'), c.req.param('id'), c.req.param('artifactId'));
    if (!a) throw new ApiError(404, 'not_found');
    const bytes = Buffer.from(a.contentBase64, 'base64');
    // Always an attachment with nosniff: an uploaded text/html must never render on this origin.
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': a.mimeType,
      'content-length': String(bytes.length),
      'content-disposition': contentDisposition(a.fileName),
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    });
  });

  // ---- worker callbacks (per-session bearer token) ----

  /** Verifies the callback token and returns a ctx acting as the session's starter, so RLS still applies. */
  async function callbackCtx(c: Context<AppEnv>): Promise<Ctx & { sessionId: string }> {
    const header = c.req.header('authorization') ?? '';
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    const rec = await repo.lookupCoworkerSession(c.req.param('id') ?? '');
    // Hash even on a miss so timing does not reveal which session ids exist.
    const presented = hashSecret(token);
    const stored = rec?.callbackTokenHash.length === 32 ? rec.callbackTokenHash : Buffer.alloc(32);
    const match = timingSafeEqual(presented, stored);
    if (!rec || !token || !match) throw new ApiError(401, 'invalid_callback_token');
    return { userId: rec.startedBy, orgId: rec.orgId, sessionId: rec.id };
  }

  async function onEvents(c: Context<AppEnv>) {
    const { sessionId, ...ctx } = await callbackCtx(c);
    const input = await readJson(c, WorkerEvent);
    const current = await repo.getCoworkerSession(ctx, sessionId);
    if (!current) throw new ApiError(404, 'not_found');
    const now = deps.now().toISOString();
    const activity: CoworkerActivity[] = (input.activity === undefined ? [] : Array.isArray(input.activity) ? input.activity : [input.activity]).map((a) => ({
      at: a.at ? new Date(a.at).toISOString() : now,
      kind: a.kind ?? 'info',
      text: a.text,
    }));
    if (input.event?.message) activity.push({ at: input.event.ts ? new Date(input.event.ts).toISOString() : now, kind: input.event.type ?? 'info', text: input.event.message });
    // A safety-gate request without a status still means the bot is waiting for a yes or no.
    const status = input.status ?? (input.pendingApproval ? 'awaiting_approval' : undefined);
    // An ended session stays ended: late worker events only add activity / error.
    const terminal = status !== undefined && COWORKER_TERMINAL.includes(status);
    // The approval lives only while the status is awaiting_approval; null from the worker clears it.
    const pendingApproval =
      (status ?? current.status) !== 'awaiting_approval'
        ? current.pendingApproval ? null : undefined
        : input.pendingApproval === undefined
          ? undefined
          : input.pendingApproval && { ...input.pendingApproval, requestedAt: new Date(input.pendingApproval.requestedAt ?? now).toISOString() };
    // The worker reports a failure as status 'error' with the reason in its event message.
    const error = input.error !== undefined ? input.error : status === 'error' && !current.endedAt ? (input.event?.message || null) : undefined;
    const session = await repo.updateCoworkerSession(ctx, sessionId, {
      ...(current.endedAt ? {} : { status, screenSharing: terminal ? false : input.screenSharing, pendingApproval, ...(terminal ? { endedAt: now } : {}) }),
      ...(error !== undefined ? { error } : {}),
      activity,
    });
    if (!session) throw new ApiError(404, 'not_found');
    await updated(ctx, session);
    return c.json({ session });
  }

  async function onArtifact(c: Context<AppEnv>) {
    const { sessionId, ...ctx } = await callbackCtx(c);
    const { fileName, filename, ...input } = await readJson(c, ArtifactIn);
    const name = fileName ?? filename;
    if (!name) throw new ApiError(400, 'invalid_request', 'fileName is required');
    const session = await repo.getCoworkerSession(ctx, sessionId);
    if (!session) throw new ApiError(404, 'not_found');
    const artifact = await repo.insertCoworkerArtifact(ctx, { id: `cwa_${randomUUID()}`, sessionId, meetingId: session.meetingId, fileName: name, ...input });
    await publish(ctx, 'coworker.artifact', { sessionId, meetingId: session.meetingId, artifact });
    return c.json({ artifact }, 201);
  }

  for (const base of ['/v1/coworker/internal/sessions', '/v1/coworker/sessions']) {
    app.post(`${base}/:id/events`, onEvents);
    app.post(`${base}/:id/artifacts`, onArtifact);
  }

  return app;
}

/** RFC 6266: an ASCII-safe fallback plus the exact UTF-8 name. Quotes, backslashes and control chars never reach the header. */
function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_').trim() || 'download';
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
