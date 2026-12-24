import type { LiveChatService } from './chat/service.js';
import type { Config } from './config.js';
import type { Repo } from './db/repo.js';
import type { EventBus } from './events.js';
import type { Ctx, Role, Scope } from './types.js';

export interface SessionUser {
  userId: string;
  email: string;
  name: string;
}

/** Reads a better-auth session (cookie or bearer). Injected so tests need no auth database. */
export type SessionResolver = (headers: Headers) => Promise<SessionUser | null>;

export interface Deps {
  repo: Repo;
  bus: EventBus;
  config: Config;
  version: string;
  resolveSession: SessionResolver;
  /** Creates a session for a user and returns its bearer token (desktop PKCE sign-in). Injected like resolveSession. */
  mintSession: (userId: string) => Promise<string>;
  /** better-auth's request handler, mounted at /api/auth/*. Absent in tests. */
  authHandler?: (req: Request) => Promise<Response>;
  /** Live meeting chat (Postgres only). Absent or not enabled: its routes answer 501. */
  chat?: LiveChatService;
  now: () => Date;
  leaseTtlMs: number;
  heartbeatMs: number;
}

export interface Principal {
  userId: string;
  /** Set when the request authenticated with a personal access token. */
  tokenId: string | null;
  /** null = interactive session with full rights; otherwise the PAT's scopes. */
  scopes: Scope[] | null;
  /** A PAT is bound to one org. */
  patOrgId: string | null;
}

export type AppEnv = {
  Variables: {
    principal: Principal;
    ctx: Ctx;
    orgRole: Role;
  };
};
