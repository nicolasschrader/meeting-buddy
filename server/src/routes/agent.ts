import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, requireOrg, requireScope } from '../auth.js';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError } from '../errors.js';
import { listQuery, nextPage, readJson } from '../http.js';
import { iso, type SyncService } from '../services/sync.js';

const SummaryInput = z.object({ markdown: z.string().max(2_000_000), baseVersion: z.number().int().positive().nullable() });
const TaskPatch = z.object({
  baseVersion: z.number().int().positive(),
  text: z.string().min(1).max(5000).optional(),
  done: z.boolean().optional(),
  dueAt: iso.nullable().optional(),
  hasDueTime: z.boolean().optional(),
  priority: z.string().max(20).nullable().optional(),
  ownerLabel: z.string().max(320).nullable().optional(),
});

/**
 * Read (and narrowly write) API for 24/7 agents. Authenticates with `Bearer mb_pat_…` (or a
 * session); every route checks the token's scope, and the repo applies the same visibility rules
 * as for the user who minted the token.
 */
export function agentRoutes(deps: Deps, sync: SyncService) {
  const { repo } = deps;
  const app = new Hono<AppEnv>();
  const auth = authenticate(deps);
  const org = requireOrg(deps);

  app.get('/v1/meetings', auth, org, requireScope('meetings:read'), async (c) => {
    const q = listQuery(c);
    const meetings = await repo.listMeetings(c.get('ctx'), q);
    return c.json({ meetings, next: nextPage(meetings, q.limit, (m) => m.updatedAt) });
  });

  app.get('/v1/meetings/:id', auth, org, requireScope('meetings:read'), async (c) => {
    const ctx = c.get('ctx');
    const meeting = await repo.getMeeting(ctx, c.req.param('id'));
    if (!meeting) throw new ApiError(404, 'not_found');
    const scopes = c.get('principal').scopes;
    const [notes, participants, timeline, tasks] = await Promise.all([
      repo.listNotes(ctx, meeting.id),
      repo.listParticipants(ctx, meeting.id),
      repo.listTimeline(ctx, { meetingId: meeting.id }),
      !scopes || scopes.includes('tasks:read') ? repo.listTasks(ctx, { meetingId: meeting.id }) : Promise.resolve(undefined),
    ]);
    return c.json({ meeting, notes, participants, timeline, ...(tasks ? { tasks } : {}) });
  });

  app.put('/v1/meetings/:id/summary', auth, org, requireScope('meetings:write'), async (c) => {
    const input = await readJson(c, SummaryInput);
    const r = await sync.writeNote(c.get('ctx'), 'agent', c.req.param('id'), 'summary', input.baseVersion, input.markdown);
    if (r.status === 'forbidden') throw new ApiError(r.reason === 'meeting_not_found' ? 404 : 403, r.reason);
    return c.json(r, r.status === 'conflict' ? 409 : 200);
  });

  app.get('/v1/tasks', auth, org, requireScope('tasks:read'), async (c) => {
    const q = listQuery(c);
    const tasks = await repo.listTasks(c.get('ctx'), { ...q, meetingId: c.req.query('meetingId') || undefined });
    return c.json({ tasks, next: nextPage(tasks, q.limit, (t) => t.updatedAt) });
  });

  app.patch('/v1/tasks/:id', auth, org, requireScope('tasks:write'), async (c) => {
    const ctx = c.get('ctx');
    const { baseVersion, ...data } = await readJson(c, TaskPatch);
    if (!(await repo.getTask(ctx, c.req.param('id')))) throw new ApiError(404, 'not_found');
    const r = await sync.upsertTask(ctx, 'agent', c.req.param('id'), baseVersion, data);
    if (r.status === 'forbidden') throw new ApiError(403, r.reason);
    return c.json(r, r.status === 'conflict' ? 409 : 200);
  });

  app.get('/v1/timeline', auth, org, requireScope('meetings:read'), async (c) => {
    const q = listQuery(c);
    const timeline = await repo.listTimeline(c.get('ctx'), { ...q, meetingId: c.req.query('meetingId') || undefined });
    return c.json({ timeline, next: nextPage(timeline, q.limit, (t) => t.createdAt) });
  });

  app.get('/v1/time-entries', auth, org, requireScope('time:read'), async (c) => {
    const q = listQuery(c);
    const timeEntries = await repo.listTimeEntries(c.get('ctx'), q);
    return c.json({ timeEntries, next: nextPage(timeEntries, q.limit, (e) => e.updatedAt) });
  });

  return app;
}
