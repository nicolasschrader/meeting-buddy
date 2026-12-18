import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8787),
  MB_MODE: z.enum(['hosted', 'self-hosted']).default('self-hosted'),
  PUBLIC_URL: z.string().url().default('http://localhost:8787'),
  DATABASE_URL: optional,
  MB_MIGRATE_ON_START: z.enum(['true', 'false']).default('true'),
  BETTER_AUTH_SECRET: optional,
  TRUSTED_ORIGINS: optional,
  ALLOWED_EMAILS: optional,
  ALLOWED_DOMAINS: optional,
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  APPLE_CLIENT_ID: optional,
  APPLE_CLIENT_SECRET: optional,
  APPLE_APP_BUNDLE_IDENTIFIER: optional,
  S3_ENDPOINT: optional,
  S3_REGION: optional,
  S3_BUCKET: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  MB_RELEASES_DIR: z.string().min(1).default('/data/releases'),
  COWORKER_WORKER_URL: optional,
  COWORKER_WORKER_SECRET: optional,
  COWORKER_PUBLIC_VNC_URL: optional,
  COWORKER_CALLBACK_URL: optional,
});

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface Config {
  port: number;
  mode: 'hosted' | 'self-hosted';
  publicUrl: string;
  databaseUrl: string | undefined;
  migrateOnStart: boolean;
  authSecret: string | undefined;
  trustedOrigins: string[];
  /** Sign-in allowlist. Both empty = anyone may create an account. */
  allowedEmails: string[];
  allowedDomains: string[];
  google: { clientId: string; clientSecret: string } | null;
  apple: { clientId: string; clientSecret: string; appBundleIdentifier?: string } | null;
  s3: S3Config | null;
  /** Directory holding latest.json and the app builds it points to. */
  releasesDir: string;
  /** Co-worker bot worker (optional). Unset = feature off. */
  coworkerUrl?: string;
  coworkerSecret?: string;
  /** Browser-reachable noVNC page showing the bot's screen. */
  coworkerPublicVncUrl: string;
  /** Base URL the worker uses to call back into this server (in Docker: http://server:8787). */
  coworkerCallbackUrl: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const e = EnvSchema.parse(env);
  const s3Complete = e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY;
  const region = e.S3_REGION ?? 'us-east-1';
  return {
    port: e.PORT,
    mode: e.MB_MODE,
    publicUrl: e.PUBLIC_URL,
    databaseUrl: e.DATABASE_URL,
    migrateOnStart: e.MB_MIGRATE_ON_START === 'true',
    authSecret: e.BETTER_AUTH_SECRET,
    trustedOrigins: e.TRUSTED_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
    allowedEmails: lowerList(e.ALLOWED_EMAILS),
    allowedDomains: lowerList(e.ALLOWED_DOMAINS).map((d) => d.replace(/^@/, '')),
    google: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET } : null,
    apple:
      e.APPLE_CLIENT_ID && e.APPLE_CLIENT_SECRET
        ? { clientId: e.APPLE_CLIENT_ID, clientSecret: e.APPLE_CLIENT_SECRET, appBundleIdentifier: e.APPLE_APP_BUNDLE_IDENTIFIER }
        : null,
    s3: s3Complete
      ? {
          endpoint: e.S3_ENDPOINT ?? `https://s3.${region}.amazonaws.com`,
          region,
          bucket: e.S3_BUCKET!,
          accessKeyId: e.S3_ACCESS_KEY_ID!,
          secretAccessKey: e.S3_SECRET_ACCESS_KEY!,
          forcePathStyle: e.S3_FORCE_PATH_STYLE === 'true',
        }
      : null,
    releasesDir: e.MB_RELEASES_DIR,
    coworkerUrl: e.COWORKER_WORKER_URL?.replace(/\/+$/, ''),
    coworkerSecret: e.COWORKER_WORKER_SECRET,
    coworkerPublicVncUrl: e.COWORKER_PUBLIC_VNC_URL ?? 'http://localhost:6080/vnc.html',
    coworkerCallbackUrl: (e.COWORKER_CALLBACK_URL ?? e.PUBLIC_URL).replace(/\/+$/, ''),
  };
}

function lowerList(v: string | undefined): string[] {
  return v?.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) ?? [];
}

/** True when no allowlist is set, or the email is listed exactly, or its domain (after the last @) is listed exactly. */
export function isEmailAllowed(email: string, cfg: Pick<Config, 'allowedEmails' | 'allowedDomains'>): boolean {
  if (cfg.allowedEmails.length === 0 && cfg.allowedDomains.length === 0) return true;
  const e = email.trim().toLowerCase();
  if (cfg.allowedEmails.includes(e)) return true;
  const at = e.lastIndexOf('@');
  return at > 0 && cfg.allowedDomains.includes(e.slice(at + 1));
}

export function authProviders(cfg: Config): string[] {
  return ['email', 'magic-link', ...(cfg.google ? ['google'] : []), ...(cfg.apple ? ['apple'] : [])];
}
