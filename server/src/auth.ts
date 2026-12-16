import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { Pool } from 'pg';
import { betterAuth } from 'better-auth';
import { bearer, magicLink } from 'better-auth/plugins';
import type { Config } from './config.js';
import type { Repo } from './db/repo.js';
import type { AppEnv, Deps, SessionResolver } from './deps.js';
import { ApiError } from './errors.js';
import type { Ctx, PatRecord, PersonalAccessToken, Scope } from './types.js';

// ---------------------------------------------------------------------------------------------
// Personal access tokens: mb_pat_<id>_<secret>. id is 16 hex chars (lookup key), secret is
// 64 hex chars (only its SHA-256 is stored). Hex keeps "_" an unambiguous separator.
// ---------------------------------------------------------------------------------------------

const PAT_RE = /^mb_pat_([0-9a-f]{16})_([0-9a-f]{64})$/;

export function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest();
}

export function parsePat(token: string): { id: string; secret: string } | null {
  const m = PAT_RE.exec(token);
  return m ? { id: m[1]!, secret: m[2]! } : null;
}

export async function mintPat(
  repo: Repo,
  ctx: Ctx,
  input: { name: string; scopes: Scope[]; expiresAt: string | null },
): Promise<{ token: string; pat: PersonalAccessToken }> {
  const id = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const pat = await repo.createPat(ctx, { id, name: input.name, secretHash: hashSecret(secret), scopes: input.scopes, expiresAt: input.expiresAt });
  return { token: `mb_pat_${id}_${secret}`, pat };
}

/** Constant-time check of a presented token. Returns the record only if valid, unrevoked and unexpired. */
export async function verifyPat(repo: Repo, token: string, now: Date): Promise<PatRecord | null> {
  const parsed = parsePat(token);
  if (!parsed) return null;
  const rec = await repo.lookupPat(parsed.id);
  // Hash even on a miss so the response time does not reveal which ids exist.
  const presented = hashSecret(parsed.secret);
  const stored = rec?.secretHash.length === 32 ? rec.secretHash : Buffer.alloc(32);
  const match = timingSafeEqual(presented, stored);
  if (!rec || !match) return null;
  if (rec.revokedAt) return null;
  if (rec.expiresAt && new Date(rec.expiresAt) <= now) return null;
  return rec;
}

// ---------------------------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------------------------

/** Accepts `Bearer mb_pat_…` or a better-auth session (cookie, or bearer session token). */
export function authenticate(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const bearerToken = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    if (bearerToken.startsWith('mb_pat_')) {
      const pat = await verifyPat(deps.repo, bearerToken, deps.now());
      if (!pat) throw new ApiError(401, 'invalid_token');
      await deps.repo.touchPat(pat.id);
      c.set('principal', { userId: pat.userId, tokenId: pat.id, scopes: pat.scopes, patOrgId: pat.orgId });
    } else {
      const session = await deps.resolveSession(c.req.raw.headers);
      if (!session) throw new ApiError(401, 'unauthenticated');
      c.set('principal', { userId: session.userId, tokenId: null, scopes: null, patOrgId: null });
    }
    await next();
  };
}

/**
 * Resolves the org for this request (PAT: its bound org; session: X-MB-Org header or ?org=,
 * or the user's only org) and checks membership.
 */
export function requireOrg(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const p = c.get('principal');
    let orgId = p.patOrgId ?? c.req.header('x-mb-org') ?? c.req.query('org') ?? null;
    if (p.patOrgId && (c.req.header('x-mb-org') ?? c.req.query('org') ?? p.patOrgId) !== p.patOrgId) {
      throw new ApiError(403, 'token_org_mismatch');
    }
    if (!orgId) {
      const orgs = await deps.repo.listOrgsForUser(p.userId);
      if (orgs.length !== 1) throw new ApiError(400, 'org_required', 'Send X-MB-Org');
      orgId = orgs[0]!.id;
    }
    const role = await deps.repo.getOrgRole(orgId, p.userId);
    if (!role) throw new ApiError(403, 'not_an_org_member');
    c.set('ctx', { userId: p.userId, orgId });
    c.set('orgRole', role);
    await next();
  };
}

export function requireScope(scope: Scope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { scopes } = c.get('principal');
    if (scopes && !scopes.includes(scope)) throw new ApiError(403, 'insufficient_scope', `Token lacks ${scope}`);
    await next();
  };
}

/** Account, team and device-sync operations are not available to tokens. */
export const sessionOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('principal').tokenId) throw new ApiError(403, 'session_required');
  await next();
};

// ---------------------------------------------------------------------------------------------
// better-auth: email+password, magic link, Google/Apple OAuth (when configured), bearer sessions
// for native apps. Tables are the plural snake_case ones in schema.sql.
// ---------------------------------------------------------------------------------------------

export function createBetterAuth(cfg: Config, pool: Pool) {
  if (!cfg.authSecret) throw new Error('BETTER_AUTH_SECRET is required');
  const auth = betterAuth({
    database: pool,
    baseURL: cfg.publicUrl,
    basePath: '/api/auth',
    secret: cfg.authSecret,
    trustedOrigins: cfg.trustedOrigins,
    emailAndPassword: { enabled: true },
    socialProviders: {
      ...(cfg.google ? { google: { clientId: cfg.google.clientId, clientSecret: cfg.google.clientSecret } } : {}),
      ...(cfg.apple
        ? { apple: { clientId: cfg.apple.clientId, clientSecret: cfg.apple.clientSecret, appBundleIdentifier: cfg.apple.appBundleIdentifier } }
        : {}),
    },
    plugins: [
      bearer(),
      magicLink({
        // Self-hosters without SMTP read the link from the server log; hosted mode plugs a mailer here.
        sendMagicLink: async ({ email, url }) => {
          console.info(`[magic-link] ${email}: ${url}`);
        },
      }),
    ],
    user: {
      modelName: 'users',
      fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    session: {
      modelName: 'sessions',
      fields: {
        expiresAt: 'expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        userId: 'user_id',
      },
    },
    account: {
      modelName: 'accounts',
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    verification: {
      modelName: 'verifications',
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
  });

  const resolveSession: SessionResolver = async (headers) => {
    const s = await auth.api.getSession({ headers });
    return s ? { userId: s.user.id, email: s.user.email, name: s.user.name } : null;
  };
  const mintSession = async (userId: string) => (await (await auth.$context).internalAdapter.createSession(userId)).token;
  return { handler: (req: Request) => auth.handler(req), resolveSession, mintSession };
}
