import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, requireOrg, requireScope, sessionOnly } from '../auth.js';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError, DuplicateIdError } from '../errors.js';
import { readJson } from '../http.js';
import type { SyncService } from '../services/sync.js';
import type { Ctx, Role } from '../types.js';

const role = z.enum(['admin', 'editor', 'viewer']);
const CreateOrg = z.object({
  name: z.string().min(1).max(200),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
});
const MemberInput = z.object({ email: z.string().email().max(320), role: role.default('viewer') });
const RoleInput = z.object({ role });
const AssignmentInput = z.object({ decision: z.enum(['accept', 'decline']) });

export function orgRoutes(deps: Deps, sync: SyncService) {
  const { repo, bus } = deps;
  const app = new Hono<AppEnv>();
  const auth = authenticate(deps);
  const org = requireOrg(deps);

  // ---- orgs ----
  app.post('/v1/orgs', auth, sessionOnly, async (c) => {
    const input = await readJson(c, CreateOrg);
    const userId = c.get('principal').userId;
    try {
      const created = await repo.createOrg(userId, { id: randomUUID(), ...input });
      await repo.audit({ userId, orgId: created.id }, 'org.create', 'org', created.id, { slug: input.slug });
      return c.json({ org: { ...created, role: 'admin' } }, 201);
    } catch (e) {
      if (e instanceof DuplicateIdError) throw new ApiError(409, 'slug_taken');
      throw e;
    }
  });

  app.get('/v1/orgs', auth, sessionOnly, async (c) => c.json({ orgs: await repo.listOrgsForUser(c.get('principal').userId) }));

  app.get('/v1/orgs/members', auth, sessionOnly, org, async (c) => c.json({ members: await repo.listOrgMembers(c.get('ctx')) }));

  app.post('/v1/orgs/members', auth, sessionOnly, org, async (c) => {
    if (c.get('orgRole') !== 'admin') throw new ApiError(403, 'org_admin_required');
    const input = await readJson(c, MemberInput);
    const user = await repo.getUserByEmail(input.email);
    if (!user) throw new ApiError(404, 'user_not_found', 'The person must sign in to this server once before they can be added');
    const member = await repo.setOrgMember(c.get('ctx'), user.id, input.role);
    await repo.audit(c.get('ctx'), 'org.member.set', 'user', user.id, { role: input.role });
    return c.json({ member }, 201);
  });

  app.delete('/v1/orgs/members/:userId', auth, sessionOnly, org, async (c) => {
    if (c.get('orgRole') !== 'admin') throw new ApiError(403, 'org_admin_required');
    const ctx = c.get('ctx');
    const userId = c.req.param('userId');
    const members = await repo.listOrgMembers(ctx);
    if (members.filter((m) => m.role === 'admin' && m.userId !== userId).length === 0) throw new ApiError(409, 'last_admin');
    if (!(await repo.removeOrgMember(ctx, userId))) throw new ApiError(404, 'not_found');
    // The database already took their chat access away (schema.sql, mb_chat_member_removed). This only tells everyone now instead of at the next sweep.
    await deps.chat?.orgMemberRemoved(ctx.orgId, userId).catch((e: { name?: string; code?: string }) => console.error('[chat] member removal not announced', e.name ?? '', e.code ?? ''));
    bus.disconnect({ userId, orgId: ctx.orgId });
    await repo.audit(ctx, 'org.member.remove', 'user', userId);
    return c.json({ ok: true });
  });

  // ---- folders ----
  app.get('/v1/folders', auth, sessionOnly, org, async (c) => c.json({ folders: await repo.listFolders(c.get('ctx')) }));

  app.get('/v1/folders/:id/members', auth, sessionOnly, org, async (c) => {
    const ctx = c.get('ctx');
    if (!(await repo.folderRole(ctx, c.req.param('id')))) throw new ApiError(404, 'not_found');
    return c.json({ members: await repo.listFolderMembers(ctx, c.req.param('id')) });
  });

  /** Invite/add by email. The person must already belong to the org, unless the caller is an org admin. */
  app.post('/v1/folders/:id/members', auth, sessionOnly, org, async (c) => {
    const ctx = c.get('ctx');
    const folderId = c.req.param('id');
    await requireFolderAdmin(ctx, folderId);
    const input = await readJson(c, MemberInput);
    const user = await repo.getUserByEmail(input.email);
    if (!user) throw new ApiError(404, 'user_not_found', 'The person must sign in to this server once before they can be added');
    if (!(await repo.getOrgRole(ctx.orgId, user.id))) {
      if (c.get('orgRole') !== 'admin') throw new ApiError(403, 'not_an_org_member');
      await repo.setOrgMember(ctx, user.id, 'viewer');
    }
    const member = await repo.setFolderMember(ctx, folderId, user.id, input.role);
    await repo.audit(ctx, 'folder.member.set', 'folder', folderId, { userId: user.id, role: input.role });
    return c.json({ member }, 201);
  });

  app.patch('/v1/folders/:id/members/:userId', auth, sessionOnly, org, async (c) => {
    const ctx = c.get('ctx');
    const folderId = c.req.param('id');
    const userId = c.req.param('userId');
    await requireFolderAdmin(ctx, folderId);
    const input = await readJson(c, RoleInput);
    const members = await repo.listFolderMembers(ctx, folderId);
    if (!members.some((m) => m.userId === userId)) throw new ApiError(404, 'not_found');
    if (input.role !== 'admin') await keepOneAdmin(members, userId);
    const member = await repo.setFolderMember(ctx, folderId, userId, input.role);
    await repo.audit(ctx, 'folder.member.set', 'folder', folderId, { userId, role: input.role });
    return c.json({ member });
  });

  app.delete('/v1/folders/:id/members/:userId', auth, sessionOnly, org, async (c) => {
    const ctx = c.get('ctx');
    const folderId = c.req.param('id');
    const userId = c.req.param('userId');
    await requireFolderAdmin(ctx, folderId);
    await keepOneAdmin(await repo.listFolderMembers(ctx, folderId), userId);
    if (!(await repo.removeFolderMember(ctx, folderId, userId))) throw new ApiError(404, 'not_found');
    await repo.audit(ctx, 'folder.member.remove', 'folder', folderId, { userId });
    return c.json({ ok: true });
  });

  // ---- proposed task assignments ----
  app.post('/v1/tasks/:id/assignment', auth, org, requireScope('tasks:write'), async (c) => {
    const { decision } = await readJson(c, AssignmentInput);
    const r = await sync.decideAssignment(c.get('ctx'), c.req.param('id'), decision);
    if (r === 'not_found') throw new ApiError(404, 'not_found');
    if (r === 'not_assignee') throw new ApiError(403, 'not_assignee');
    return c.json({ task: r });
  });

  async function requireFolderAdmin(ctx: Ctx, folderId: string) {
    const r: Role | null = await repo.folderRole(ctx, folderId);
    if (!r) throw new ApiError(404, 'not_found');
    if (r !== 'admin') throw new ApiError(403, 'folder_admin_required');
  }

  async function keepOneAdmin(members: Array<{ userId: string; role: Role }>, leaving: string) {
    if (!members.some((m) => m.role === 'admin' && m.userId !== leaving)) throw new ApiError(409, 'last_admin');
  }

  return app;
}
