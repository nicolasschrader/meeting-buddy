import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, mintPat, requireOrg, sessionOnly } from '../auth.js';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError } from '../errors.js';
import { readJson } from '../http.js';
import { SCOPES } from '../types.js';

const CreateToken = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(z.enum(SCOPES)).min(1),
  expiresInDays: z.number().int().min(1).max(365).nullable().default(90),
});

/** Personal access tokens are minted and revoked from a signed-in session, never by a token. */
export function tokenRoutes(deps: Deps) {
  const { repo, bus } = deps;
  const app = new Hono<AppEnv>();
  app.use('/v1/tokens', authenticate(deps), sessionOnly, requireOrg(deps));
  app.use('/v1/tokens/*', authenticate(deps), sessionOnly, requireOrg(deps));

  app.post('/v1/tokens', async (c) => {
    const ctx = c.get('ctx');
    const input = await readJson(c, CreateToken);
    const expiresAt = input.expiresInDays ? new Date(deps.now().getTime() + input.expiresInDays * 86_400_000).toISOString() : null;
    const { token, pat } = await mintPat(repo, ctx, { name: input.name, scopes: [...new Set(input.scopes)], expiresAt });
    await repo.audit(ctx, 'pat.create', 'pat', pat.id, { scopes: pat.scopes });
    // The secret is shown exactly once.
    return c.json({ token, pat }, 201);
  });

  app.get('/v1/tokens', async (c) => c.json({ tokens: await repo.listPats(c.get('ctx')) }));

  app.delete('/v1/tokens/:id', async (c) => {
    const ctx = c.get('ctx');
    const id = c.req.param('id');
    if (!(await repo.revokePat(ctx, id))) throw new ApiError(404, 'not_found');
    // Revocation is immediate: every request re-verifies, and open streams on this token close now.
    const closedStreams = bus.disconnect({ tokenId: id });
    await repo.audit(ctx, 'pat.revoke', 'pat', id, { closedStreams });
    return c.json({ ok: true, closedStreams });
  });

  return app;
}
