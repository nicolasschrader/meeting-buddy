import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { DuplicateEventError, DuplicateIdError, PolicyError } from '../errors.js';
import type {
  CoworkerActivity,
  CoworkerApproval,
  CoworkerArtifact,
  CoworkerSession,
  CoworkerStatus,
  Ctx,
  Folder,
  FolderMember,
  Lease,
  LeaseKey,
  LeaseResult,
  Meeting,
  MeetingNote,
  MeetingParticipant,
  Org,
  OrgMember,
  PatRecord,
  PersonalAccessToken,
  PullResult,
  Role,
  Scope,
  SyncChange,
  SyncEntity,
  Task,
  TimeEntry,
  TimelineItem,
  User,
} from '../types.js';
import { base64Size, COWORKER_ACTIVITY_CAP, type CoworkerSessionWrite, type FolderWrite, type ListOpts, type MeetingWrite, type Repo, type TaskWrite, type TimeEntryWrite, type TimelineWrite } from './repo.js';

// ---------------------------------------------------------------------------------------------
// Minimal SQL boundary: node-postgres in production, PGlite (real Postgres in WASM) in tests.
// ---------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
export interface SqlClient {
  query(text: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}
export interface SqlDb {
  transaction<T>(fn: (c: SqlClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function nodePgDb(pool: pg.Pool): SqlDb {
  return {
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(client as unknown as SqlClient);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

const pgCode = (e: unknown) => (e as { code?: string })?.code;
const pgConstraint = (e: unknown) => `${(e as { constraint?: string })?.constraint ?? ''} ${(e as Error)?.message ?? ''}`;

// ---------------------------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------------------------

const ts = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const tsr = (v: unknown): string => ts(v)!;
const num = (v: unknown): number => Number(v);
const str = (v: unknown): string | null => (v == null ? null : String(v));

const mapUser = (r: Row): User => ({ id: String(r.id), email: String(r.email), name: String(r.name) });
const mapOrg = (r: Row): Org => ({ id: String(r.id), name: String(r.name), slug: String(r.slug), createdAt: tsr(r.created_at) });
const mapOrgMember = (r: Row): OrgMember => ({ orgId: String(r.org_id), userId: String(r.user_id), role: r.role as Role, joinedAt: tsr(r.joined_at) });
const mapFolder = (r: Row): Folder => ({
  id: String(r.id),
  orgId: String(r.org_id),
  name: String(r.name),
  icon: str(r.icon),
  color: str(r.color),
  isShared: Boolean(r.is_shared),
  audioSyncEnabled: Boolean(r.audio_sync_enabled),
  audioRetentionDays: num(r.audio_retention_days),
  workspaceConfig: (r.workspace_config as Record<string, unknown> | null) ?? null,
  createdAt: tsr(r.created_at),
  updatedAt: tsr(r.updated_at),
  deletedAt: ts(r.deleted_at),
});
const mapFolderMember = (r: Row): FolderMember => ({ folderId: String(r.folder_id), userId: String(r.user_id), role: r.role as Role, addedAt: tsr(r.added_at) });
const mapMeeting = (r: Row): Meeting => ({
  id: String(r.id),
  orgId: String(r.org_id),
  ownerUserId: String(r.owner_user_id),
  recordedByUserId: str(r.recorded_by_user_id),
  folderId: str(r.folder_id),
  visibility: r.visibility as Meeting['visibility'],
  icalUid: str(r.ical_uid),
  recurrenceStartUtc: ts(r.recurrence_start_utc),
  title: String(r.title),
  startedAt: ts(r.started_at),
  endedAt: ts(r.ended_at),
  attendees: (r.attendees as Meeting['attendees']) ?? [],
  calendarEvent: r.calendar_event ?? null,
  transcript: r.transcript ?? null,
  audioObjectKey: str(r.audio_object_key),
  noteKind: str(r.note_kind) ?? 'meeting',
  ideationFramework: str(r.ideation_framework),
  version: num(r.version),
  updatedAt: tsr(r.updated_at),
  deletedAt: ts(r.deleted_at),
});
const mapParticipant = (r: Row): MeetingParticipant => ({
  meetingId: String(r.meeting_id),
  userId: String(r.user_id),
  role: r.role as Role,
  autoShared: Boolean(r.auto_shared),
  addedAt: tsr(r.added_at),
});
const mapNote = (r: Row): MeetingNote => ({
  id: String(r.id),
  meetingId: String(r.meeting_id),
  userId: String(r.user_id),
  kind: r.kind as MeetingNote['kind'],
  markdown: String(r.markdown),
  version: num(r.version),
  updatedAt: tsr(r.updated_at),
});
const mapTask = (r: Row): Task => ({
  id: String(r.id),
  orgId: String(r.org_id),
  meetingId: str(r.meeting_id),
  creatorUserId: String(r.creator_user_id),
  assigneeUserId: str(r.assignee_user_id),
  assignmentStatus: r.assignment_status as Task['assignmentStatus'],
  text: String(r.text),
  ownerLabel: str(r.owner_label),
  dueAt: ts(r.due_at),
  hasDueTime: Boolean(r.has_due_time),
  priority: str(r.priority),
  estimatedMinutes: r.estimated_minutes == null ? null : num(r.estimated_minutes),
  scheduledStart: ts(r.scheduled_start),
  scheduledEnd: ts(r.scheduled_end),
  scheduledTz: str(r.scheduled_tz),
  googleEventId: str(r.google_event_id),
  subtasks: (r.subtasks as unknown[] | null) ?? null,
  sourceQuote: str(r.source_quote),
  sourceSpeaker: str(r.source_speaker),
  sourceTsMs: r.source_ts_ms == null ? null : num(r.source_ts_ms),
  urgency: str(r.urgency),
  urgencyReason: str(r.urgency_reason),
  done: Boolean(r.done),
  version: num(r.version),
  updatedAt: tsr(r.updated_at),
  deletedAt: ts(r.deleted_at),
});
const mapTimeline = (r: Row): TimelineItem => ({
  id: String(r.id),
  meetingId: String(r.meeting_id),
  label: String(r.label),
  detail: str(r.detail),
  kind: str(r.kind),
  atText: str(r.at_text),
  createdAt: tsr(r.created_at),
});
const mapTimeEntry = (r: Row): TimeEntry => ({
  id: String(r.id),
  orgId: String(r.org_id),
  userId: String(r.user_id),
  taskId: str(r.task_id),
  meetingId: str(r.meeting_id),
  workspaceId: str(r.workspace_id),
  label: String(r.label),
  startedAt: tsr(r.started_at),
  endedAt: ts(r.ended_at),
  source: r.source as TimeEntry['source'],
  note: str(r.note),
  updatedAt: tsr(r.updated_at),
  deletedAt: ts(r.deleted_at),
});
const mapLease = (r: Row): Lease => ({
  orgId: String(r.org_id),
  icalUid: String(r.ical_uid),
  recurrenceStartUtc: tsr(r.recurrence_start_utc),
  meetingId: str(r.meeting_id),
  holderUserId: String(r.holder_user_id),
  holderName: String(r.holder_name),
  expiresAt: tsr(r.expires_at),
  updatedAt: tsr(r.updated_at),
});
const mapPat = (r: Row): PersonalAccessToken => ({
  id: String(r.id),
  orgId: String(r.org_id),
  userId: String(r.user_id),
  name: String(r.name),
  scopes: parseTextArray(r.scopes) as Scope[],
  expiresAt: ts(r.expires_at),
  lastUsedAt: ts(r.last_used_at),
  revokedAt: ts(r.revoked_at),
  createdAt: tsr(r.created_at),
});

const mapCoworkerSession = (r: Row): CoworkerSession => ({
  id: String(r.id),
  orgId: String(r.org_id),
  meetingId: String(r.meeting_id),
  startedBy: String(r.started_by),
  meetUrl: String(r.meet_url),
  status: r.status as CoworkerStatus,
  screenSharing: Boolean(r.screen_sharing),
  previewUrl: str(r.preview_url),
  activity: (r.activity_json ?? []) as CoworkerActivity[],
  pendingApproval: r.pending_approval_json ? (JSON.parse(String(r.pending_approval_json)) as CoworkerApproval) : null,
  error: str(r.error),
  createdAt: tsr(r.created_at),
  updatedAt: tsr(r.updated_at),
  endedAt: ts(r.ended_at),
});
/** Expects the metadata columns plus b64_len / b64_pad (content is only loaded for downloads). */
const mapCoworkerArtifact = (r: Row): CoworkerArtifact => ({
  id: String(r.id),
  orgId: String(r.org_id),
  sessionId: String(r.session_id),
  meetingId: String(r.meeting_id),
  kind: String(r.kind),
  title: String(r.title),
  fileName: String(r.file_name),
  mimeType: String(r.mime_type),
  sizeBytes: base64Size(num(r.b64_len), num(r.b64_pad)),
  createdAt: tsr(r.created_at),
});
const ARTIFACT_META = `id, org_id, session_id, meeting_id, kind, title, file_name, mime_type, created_at,
  length(content_base64) AS b64_len, length(content_base64) - length(rtrim(content_base64, '=')) AS b64_pad`;

function parseTextArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  const s = String(v ?? '');
  return s.replace(/^\{|\}$/g, '').split(',').filter(Boolean).map((x) => x.replace(/^"|"$/g, ''));
}

// Column maps for partial updates. `json` columns are sent as text and cast.
type ColSpec = { col: string; json?: boolean; ts?: boolean };
const MEETING_COLS: Record<keyof Omit<MeetingWrite, 'deleted'>, ColSpec> = {
  folderId: { col: 'folder_id' },
  visibility: { col: 'visibility' },
  icalUid: { col: 'ical_uid' },
  recurrenceStartUtc: { col: 'recurrence_start_utc', ts: true },
  title: { col: 'title' },
  startedAt: { col: 'started_at', ts: true },
  endedAt: { col: 'ended_at', ts: true },
  attendees: { col: 'attendees', json: true },
  calendarEvent: { col: 'calendar_event', json: true },
  transcript: { col: 'transcript', json: true },
  audioObjectKey: { col: 'audio_object_key' },
  recordedByUserId: { col: 'recorded_by_user_id' },
  noteKind: { col: 'note_kind' },
  ideationFramework: { col: 'ideation_framework' },
};
const TASK_COLS: Record<keyof Omit<TaskWrite, 'deleted'>, ColSpec> = {
  meetingId: { col: 'meeting_id' },
  assigneeUserId: { col: 'assignee_user_id' },
  assignmentStatus: { col: 'assignment_status' },
  text: { col: 'text' },
  ownerLabel: { col: 'owner_label' },
  dueAt: { col: 'due_at', ts: true },
  hasDueTime: { col: 'has_due_time' },
  priority: { col: 'priority' },
  estimatedMinutes: { col: 'estimated_minutes' },
  scheduledStart: { col: 'scheduled_start', ts: true },
  scheduledEnd: { col: 'scheduled_end', ts: true },
  scheduledTz: { col: 'scheduled_tz' },
  googleEventId: { col: 'google_event_id' },
  subtasks: { col: 'subtasks', json: true },
  sourceQuote: { col: 'source_quote' },
  sourceSpeaker: { col: 'source_speaker' },
  sourceTsMs: { col: 'source_ts_ms' },
  urgency: { col: 'urgency' },
  urgencyReason: { col: 'urgency_reason' },
  done: { col: 'done' },
};
const FOLDER_COLS: Record<keyof Omit<FolderWrite, 'deleted'>, ColSpec> = {
  name: { col: 'name' },
  icon: { col: 'icon' },
  color: { col: 'color' },
  isShared: { col: 'is_shared' },
  audioSyncEnabled: { col: 'audio_sync_enabled' },
  audioRetentionDays: { col: 'audio_retention_days' },
  workspaceConfig: { col: 'workspace_config', json: true },
};

function setClause(patch: object, cols: Record<string, ColSpec>, params: unknown[]): string[] {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const spec = cols[key];
    if (!spec || value === undefined) continue;
    params.push(spec.json ? (value === null ? null : JSON.stringify(value)) : value);
    parts.push(`${spec.col} = $${params.length}${spec.json ? '::jsonb' : spec.ts ? '::timestamptz' : ''}`);
  }
  return parts;
}

/** Keyset condition (col, id) > ($since, $after); a NULL $after means strictly after since. */
const keyset = (col: string, sinceParam: number, afterParam: number, idCol = 'id') =>
  `($${sinceParam}::timestamptz IS NULL OR ${col} > $${sinceParam}::timestamptz OR (${col} = $${sinceParam}::timestamptz AND $${afterParam}::text IS NOT NULL AND ${idCol} > $${afterParam}::text))`;

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

// ---------------------------------------------------------------------------------------------
// Repo
// ---------------------------------------------------------------------------------------------

/**
 * Postgres implementation. User-scoped methods run as role mb_app with the caller in
 * app.current_user_id / app.current_org_id, so RLS decides visibility and write rights; the
 * WHERE clauses here only express the request itself.
 */
export class PgRepo implements Repo {
  readonly kind = 'postgres' as const;

  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private iso() {
    return this.now().toISOString();
  }

  /** System transaction as the schema owner (auth lookups, event audiences, org bootstrap). */
  private sys<T>(fn: (c: SqlClient) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** User transaction: RLS applies. 42501 (policy refusal) surfaces as PolicyError. */
  private async as<T>(ctx: Ctx, fn: (c: SqlClient) => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(async (c) => {
        await c.query(`SELECT set_config('app.current_user_id', $1, true), set_config('app.current_org_id', $2, true)`, [ctx.userId, ctx.orgId]);
        await c.query('SET LOCAL ROLE mb_app');
        return fn(c);
      });
    } catch (e) {
      if (pgCode(e) === '42501') throw new PolicyError();
      throw e;
    }
  }

  private async log(c: SqlClient, orgId: string, entity: SyncEntity, entityId: string, deleted: boolean, extra: { folderId?: string | null; ownerUserId?: string | null } = {}) {
    await c.query(
      `INSERT INTO sync_log (org_id, entity, entity_id, folder_id, owner_user_id, deleted, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [orgId, entity, entityId, extra.folderId ?? null, extra.ownerUserId ?? null, deleted, this.iso()],
    );
  }

  /** Access was granted: re-log what it opens up (as the granter, so RLS bounds it) for pull. */
  private async relogMeetings(c: SqlClient, orgId: string, meetingIds: string[]) {
    if (!meetingIds.length) return;
    const p = [orgId, meetingIds, this.iso()];
    await c.query(`INSERT INTO sync_log (org_id, entity, entity_id, folder_id, owner_user_id, deleted, updated_at)
      SELECT $1, 'meeting', id, folder_id, owner_user_id, deleted_at IS NOT NULL, $3 FROM meetings WHERE id = ANY($2::text[]) ORDER BY id`, p);
    await c.query(`INSERT INTO sync_log (org_id, entity, entity_id, deleted, updated_at)
      SELECT $1, 'note', id, false, $3 FROM meeting_notes WHERE meeting_id = ANY($2::text[]) ORDER BY updated_at, id`, p);
    await c.query(`INSERT INTO sync_log (org_id, entity, entity_id, deleted, updated_at)
      SELECT $1, 'task', id, deleted_at IS NOT NULL, $3 FROM meeting_tasks WHERE meeting_id = ANY($2::text[]) ORDER BY updated_at, id`, p);
    await c.query(`INSERT INTO sync_log (org_id, entity, entity_id, deleted, updated_at)
      SELECT $1, 'timeline', id, false, $3 FROM meeting_timeline WHERE meeting_id = ANY($2::text[]) ORDER BY created_at, id`, p);
  }
  private async relogFolder(c: SqlClient, orgId: string, folderId: string) {
    await c.query(`INSERT INTO sync_log (org_id, entity, entity_id, folder_id, deleted, updated_at)
      SELECT $1, 'folder', id, id, deleted_at IS NOT NULL, $3 FROM folders WHERE id = $2`, [orgId, folderId, this.iso()]);
    const ids = (await c.query(`SELECT id FROM meetings WHERE folder_id = $1 AND visibility = 'shared'`, [folderId])).rows.map((r) => String(r.id));
    await this.relogMeetings(c, orgId, ids);
  }

  async epoch() {
    return this.sys(async (c) => String((await c.query(`SELECT value FROM server_meta WHERE key = 'epoch'`)).rows[0]!.value));
  }
  async close() {
    await this.db.close();
  }

  // ---- identity ----
  async upsertUser(u: { id: string; email: string; name: string }) {
    return this.sys(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO users (id, name, email, email_verified) VALUES ($1, $2, lower($3), true)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, updated_at = now() RETURNING *`,
        [u.id, u.name, u.email],
      );
      return mapUser(rows[0]!);
    });
  }
  async getUser(id: string) {
    return this.sys(async (c) => {
      const r = (await c.query(`SELECT * FROM users WHERE id = $1`, [id])).rows[0];
      return r ? mapUser(r) : null;
    });
  }
  async getUserByEmail(email: string) {
    return this.sys(async (c) => {
      const r = (await c.query(`SELECT * FROM users WHERE lower(email) = lower($1)`, [email])).rows[0];
      return r ? mapUser(r) : null;
    });
  }

  // ---- orgs ----
  async createOrg(userId: string, input: { id: string; name: string; slug: string }) {
    try {
      return await this.sys(async (c) => {
        const { rows } = await c.query(`INSERT INTO orgs (id, name, slug, created_at) VALUES ($1, $2, $3, $4) RETURNING *`, [input.id, input.name, input.slug, this.iso()]);
        await c.query(`INSERT INTO org_members (org_id, user_id, role, joined_at) VALUES ($1, $2, 'admin', $3)`, [input.id, userId, this.iso()]);
        return mapOrg(rows[0]!);
      });
    } catch (e) {
      if (pgCode(e) === '23505') throw new DuplicateIdError();
      throw e;
    }
  }
  async listOrgsForUser(userId: string) {
    return this.sys(async (c) => {
      const { rows } = await c.query(`SELECT o.*, m.role FROM orgs o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = $1 ORDER BY o.created_at`, [userId]);
      return rows.map((r) => ({ ...mapOrg(r), role: r.role as Role }));
    });
  }
  async getOrgRole(orgId: string, userId: string) {
    return this.sys(async (c) => {
      const r = (await c.query(`SELECT role FROM org_members WHERE org_id = $1 AND user_id = $2`, [orgId, userId])).rows[0];
      return r ? (r.role as Role) : null;
    });
  }
  async listOrgMembers(ctx: Ctx) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `SELECT m.*, u.email, u.name FROM org_members m JOIN users u ON u.id = m.user_id
         WHERE m.org_id = $1 AND mb_org_role($1) IS NOT NULL ORDER BY m.joined_at`,
        [ctx.orgId],
      );
      return rows.map((r) => ({ ...mapOrgMember(r), email: String(r.email), name: String(r.name) }));
    });
  }
  async setOrgMember(ctx: Ctx, userId: string, role: Role) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO org_members (org_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role RETURNING *`,
        [ctx.orgId, userId, role, this.iso()],
      );
      if (role === 'admin') {
        for (const f of (await c.query(`SELECT id FROM folders WHERE org_id = $1 AND is_shared`, [ctx.orgId])).rows) await this.relogFolder(c, ctx.orgId, String(f.id));
      }
      return mapOrgMember(rows[0]!);
    });
  }
  async removeOrgMember(ctx: Ctx, userId: string) {
    return this.as(ctx, async (c) => {
      await c.query(`DELETE FROM folder_members WHERE user_id = $2 AND folder_id IN (SELECT id FROM folders WHERE org_id = $1)`, [ctx.orgId, userId]);
      return (await c.query(`DELETE FROM org_members WHERE org_id = $1 AND user_id = $2 RETURNING user_id`, [ctx.orgId, userId])).rows.length > 0;
    });
  }
  async findOrgMembersByEmail(ctx: Ctx, emails: string[]) {
    if (!emails.length) return [];
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `SELECT u.* FROM users u JOIN org_members m ON m.user_id = u.id WHERE m.org_id = $1 AND lower(u.email) = ANY($2::text[])`,
        [ctx.orgId, emails.map((e) => e.toLowerCase())],
      );
      return rows.map(mapUser);
    });
  }

  // ---- folders ----
  async listFolders(ctx: Ctx) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(`SELECT f.*, mb_folder_role(f.id) AS my_role FROM folders f WHERE f.org_id = $1 ORDER BY f.created_at`, [ctx.orgId]);
      return rows.map((r) => ({ ...mapFolder(r), myRole: r.my_role as Role }));
    });
  }
  async getFolder(ctx: Ctx, id: string) {
    return this.as(ctx, async (c) => {
      const r = (await c.query(`SELECT * FROM folders WHERE id = $1`, [id])).rows[0];
      return r ? mapFolder(r) : null;
    });
  }
  async folderRole(ctx: Ctx, folderId: string) {
    return this.as(ctx, async (c) => ((await c.query(`SELECT mb_folder_role($1) AS r`, [folderId])).rows[0]?.r as Role | null) ?? null);
  }
  async upsertFolder(ctx: Ctx, id: string, input: FolderWrite) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const visible = (await c.query(`SELECT id FROM folders WHERE id = $1`, [id])).rows.length > 0;
        if (visible) {
          const params: unknown[] = [id];
          const sets = setClause(input, FOLDER_COLS, params);
          if (input.deleted !== undefined) {
            params.push(input.deleted ? now : null);
            sets.push(`deleted_at = $${params.length}::timestamptz`);
          }
          params.push(now);
          sets.push(`updated_at = $${params.length}::timestamptz`);
          const r = (await c.query(`UPDATE folders SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params)).rows[0];
          if (!r) return null;
          const f = mapFolder(r);
          await this.log(c, ctx.orgId, 'folder', id, !!f.deletedAt, { folderId: id });
          return f;
        }
        // No RETURNING: the creator is not a member until the next statement, so SELECT policy would refuse it.
        await c.query(
          `INSERT INTO folders (id, org_id, name, icon, color, is_shared, audio_sync_enabled, audio_retention_days, workspace_config, created_at, updated_at, deleted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $10, $11)`,
          [id, ctx.orgId, input.name ?? 'Untitled', input.icon ?? null, input.color ?? null, input.isShared ?? false, input.audioSyncEnabled ?? false, input.audioRetentionDays ?? 30, json(input.workspaceConfig), now, input.deleted ? now : null],
        );
        await c.query(`INSERT INTO folder_members (folder_id, user_id, role, added_at) VALUES ($1, $2, 'admin', $3)`, [id, ctx.userId, now]);
        const f = mapFolder((await c.query(`SELECT * FROM folders WHERE id = $1`, [id])).rows[0]!);
        await this.log(c, ctx.orgId, 'folder', id, !!f.deletedAt, { folderId: id });
        return f;
      });
    } catch (e) {
      if (e instanceof PolicyError || pgCode(e) === '23505') return null;
      throw e;
    }
  }
  async listFolderMembers(ctx: Ctx, folderId: string) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(`SELECT * FROM folder_members WHERE folder_id = $1 AND mb_folder_role($1) IS NOT NULL ORDER BY added_at`, [folderId]);
      return rows.map(mapFolderMember);
    });
  }
  async setFolderMember(ctx: Ctx, folderId: string, userId: string, role: Role) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO folder_members (folder_id, user_id, role, added_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (folder_id, user_id) DO UPDATE SET role = EXCLUDED.role RETURNING *`,
        [folderId, userId, role, this.iso()],
      );
      await this.relogFolder(c, ctx.orgId, folderId);
      return mapFolderMember(rows[0]!);
    });
  }
  async removeFolderMember(ctx: Ctx, folderId: string, userId: string) {
    return this.as(ctx, async (c) => (await c.query(`DELETE FROM folder_members WHERE folder_id = $1 AND user_id = $2 RETURNING user_id`, [folderId, userId])).rows.length > 0);
  }

  // ---- meetings ----
  async getMeeting(ctx: Ctx, id: string) {
    return this.as(ctx, async (c) => {
      const r = (await c.query(`SELECT * FROM meetings WHERE id = $1`, [id])).rows[0];
      return r ? mapMeeting(r) : null;
    });
  }
  async meetingRole(ctx: Ctx, id: string) {
    return this.as(ctx, async (c) => ((await c.query(`SELECT mb_meeting_role($1) AS r`, [id])).rows[0]?.r as Role | null) ?? null);
  }
  async findMeetingByEvent(ctx: Ctx, icalUid: string, rec: string) {
    return this.as(ctx, async (c) => {
      const r = (
        await c.query(`SELECT * FROM meetings WHERE org_id = $1 AND ical_uid = $2 AND recurrence_start_utc = $3::timestamptz AND deleted_at IS NULL`, [ctx.orgId, icalUid, rec])
      ).rows[0];
      return r ? mapMeeting(r) : null;
    });
  }
  async insertMeeting(ctx: Ctx, id: string, input: MeetingWrite) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const { rows } = await c.query(
          `INSERT INTO meetings (id, org_id, owner_user_id, recorded_by_user_id, folder_id, visibility, ical_uid, recurrence_start_utc, title, started_at, ended_at,
                                 attendees, calendar_event, transcript, audio_object_key, note_kind, ideation_framework, version, updated_at, deleted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, $10::timestamptz, $11::timestamptz, $12::jsonb, $13::jsonb, $14::jsonb, $15, $16, $17, 1, $18, $19)
           RETURNING *`,
          [
            id,
            ctx.orgId,
            ctx.userId,
            input.recordedByUserId ?? ctx.userId,
            input.folderId ?? null,
            input.visibility ?? 'private',
            input.icalUid ?? null,
            input.recurrenceStartUtc ?? null,
            input.title ?? '',
            input.startedAt ?? null,
            input.endedAt ?? null,
            JSON.stringify(input.attendees ?? []),
            json(input.calendarEvent),
            json(input.transcript),
            input.audioObjectKey ?? null,
            input.noteKind ?? 'meeting',
            input.ideationFramework ?? null,
            now,
            input.deleted ? now : null,
          ],
        );
        const m = mapMeeting(rows[0]!);
        await this.log(c, ctx.orgId, 'meeting', id, !!m.deletedAt, { folderId: m.folderId, ownerUserId: m.ownerUserId });
        return m;
      });
    } catch (e) {
      if (pgCode(e) === '23505') throw pgConstraint(e).includes('meetings_canonical_event_idx') ? new DuplicateEventError() : new DuplicateIdError();
      throw e;
    }
  }
  async updateMeeting(ctx: Ctx, id: string, expectedVersion: number | null, patch: MeetingWrite) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const params: unknown[] = [id];
        const sets = setClause(patch, MEETING_COLS, params);
        if (patch.deleted !== undefined) {
          params.push(patch.deleted ? now : null);
          sets.push(`deleted_at = $${params.length}::timestamptz`);
        }
        params.push(now);
        sets.push(`updated_at = $${params.length}::timestamptz`, 'version = version + 1');
        let where = 'id = $1';
        if (expectedVersion !== null) {
          params.push(expectedVersion);
          where += ` AND version = $${params.length}`;
        }
        const r = (await c.query(`UPDATE meetings SET ${sets.join(', ')} WHERE ${where} RETURNING *`, params)).rows[0];
        if (!r) return null;
        const m = mapMeeting(r);
        await this.log(c, ctx.orgId, 'meeting', id, !!m.deletedAt, { folderId: m.folderId, ownerUserId: m.ownerUserId });
        if (patch.visibility !== undefined || patch.folderId !== undefined) await this.relogMeetings(c, ctx.orgId, [id]);
        return m;
      });
    } catch (e) {
      if (e instanceof PolicyError) return null;
      throw e;
    }
  }
  async listMeetings(ctx: Ctx, opts: ListOpts = {}) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM meetings WHERE org_id = $1 AND ${keyset('updated_at', 2, 4)} ORDER BY updated_at, id LIMIT $3`,
        [ctx.orgId, opts.since ?? null, opts.limit ?? 500, opts.afterId ?? null],
      );
      return rows.map(mapMeeting);
    });
  }
  async addParticipants(ctx: Ctx, meetingId: string, userIds: string[], role: Role) {
    if (!userIds.length) return [];
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO meeting_participants (meeting_id, user_id, role, auto_shared, added_at)
         SELECT $1, m.user_id, $3, true, $4 FROM org_members m
         WHERE m.org_id = $5 AND m.user_id = ANY($2::text[]) AND mb_can_write(mb_meeting_role($1))
         ON CONFLICT (meeting_id, user_id) DO NOTHING RETURNING user_id`,
        [meetingId, userIds, role, this.iso(), ctx.orgId],
      );
      if (rows.length) await this.relogMeetings(c, ctx.orgId, [meetingId]);
      return rows.map((r) => String(r.user_id));
    });
  }
  async listParticipants(ctx: Ctx, meetingId: string) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(`SELECT * FROM meeting_participants WHERE meeting_id = $1 AND mb_meeting_role($1) IS NOT NULL ORDER BY added_at`, [meetingId]);
      return rows.map(mapParticipant);
    });
  }
  async meetingAudience(orgId: string, meetingId: string) {
    return this.sys(async (c) => {
      const { rows } = await c.query(
        `SELECT om.user_id FROM meetings m JOIN org_members om ON om.org_id = m.org_id
         WHERE m.id = $2 AND m.org_id = $1 AND (
           om.user_id = m.owner_user_id OR (m.visibility = 'shared' AND (
             EXISTS (SELECT 1 FROM meeting_participants p WHERE p.meeting_id = m.id AND p.user_id = om.user_id)
             OR EXISTS (SELECT 1 FROM folders f WHERE f.id = m.folder_id AND f.deleted_at IS NULL AND (
               EXISTS (SELECT 1 FROM folder_members fm WHERE fm.folder_id = f.id AND fm.user_id = om.user_id)
               OR (f.is_shared AND om.role = 'admin'))))))`,
        [orgId, meetingId],
      );
      return rows.map((r) => String(r.user_id));
    });
  }

  // ---- notes ----
  async getNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary') {
    return this.as(ctx, async (c) => {
      const r = (await c.query(`SELECT * FROM meeting_notes WHERE meeting_id = $1 AND kind = $2 AND (kind = 'summary' OR user_id = $3)`, [meetingId, kind, ctx.userId])).rows[0];
      return r ? mapNote(r) : null;
    });
  }
  async writeNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary', expectedVersion: number | null, markdown: string) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const r =
          expectedVersion === null
            ? (
                await c.query(
                  `INSERT INTO meeting_notes (id, meeting_id, user_id, kind, markdown, version, updated_at) VALUES ($1, $2, $3, $4, $5, 1, $6)
                   ON CONFLICT DO NOTHING RETURNING *`,
                  [randomUUID(), meetingId, ctx.userId, kind, markdown, now],
                )
              ).rows[0]
            : (
                await c.query(
                  `UPDATE meeting_notes SET markdown = $4, user_id = $3, version = version + 1, updated_at = $6
                   WHERE meeting_id = $1 AND kind = $2 AND (kind = 'summary' OR user_id = $3) AND version = $5 RETURNING *`,
                  [meetingId, kind, ctx.userId, markdown, expectedVersion, now],
                )
              ).rows[0];
        if (!r) return null;
        const n = mapNote(r);
        await this.log(c, ctx.orgId, 'note', n.id, false, { ownerUserId: n.kind === 'summary' ? null : n.userId });
        return n;
      });
    } catch (e) {
      if (e instanceof PolicyError) return null;
      throw e;
    }
  }
  async insertConflictNote(ctx: Ctx, meetingId: string, markdown: string) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO meeting_notes (id, meeting_id, user_id, kind, markdown, version, updated_at) VALUES ($1, $2, $3, 'conflict', $4, 1, $5) RETURNING *`,
        [randomUUID(), meetingId, ctx.userId, markdown, this.iso()],
      );
      const n = mapNote(rows[0]!);
      await this.log(c, ctx.orgId, 'note', n.id, false, { ownerUserId: n.userId });
      return n;
    });
  }
  async listNotes(ctx: Ctx, meetingId: string) {
    return this.as(ctx, async (c) => (await c.query(`SELECT * FROM meeting_notes WHERE meeting_id = $1 ORDER BY updated_at, id`, [meetingId])).rows.map(mapNote));
  }

  // ---- tasks ----
  async getTask(ctx: Ctx, id: string) {
    return this.as(ctx, async (c) => {
      const r = (await c.query(`SELECT * FROM meeting_tasks WHERE id = $1`, [id])).rows[0];
      return r ? mapTask(r) : null;
    });
  }
  async insertTask(ctx: Ctx, id: string, input: TaskWrite & { text: string }) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const { rows } = await c.query(
          `INSERT INTO meeting_tasks (id, org_id, meeting_id, creator_user_id, assignee_user_id, assignment_status, text, owner_label, due_at, has_due_time, priority,
                                      estimated_minutes, scheduled_start, scheduled_end, scheduled_tz, google_event_id,
                                      subtasks, source_quote, source_speaker, source_ts_ms, urgency, urgency_reason, done, version, updated_at, deleted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10, $11, $12, $13::timestamptz, $14::timestamptz, $15, $16,
                   $17::jsonb, $18, $19, $20, $21, $22, $23, 1, $24, $25) RETURNING *`,
          [
            id,
            ctx.orgId,
            input.meetingId ?? null,
            ctx.userId,
            input.assigneeUserId ?? null,
            input.assignmentStatus ?? 'accepted',
            input.text,
            input.ownerLabel ?? null,
            input.dueAt ?? null,
            input.hasDueTime ?? false,
            input.priority ?? null,
            input.estimatedMinutes ?? null,
            input.scheduledStart ?? null,
            input.scheduledEnd ?? null,
            input.scheduledTz ?? null,
            input.googleEventId ?? null,
            json(input.subtasks),
            input.sourceQuote ?? null,
            input.sourceSpeaker ?? null,
            input.sourceTsMs ?? null,
            input.urgency ?? null,
            input.urgencyReason ?? null,
            input.done ?? false,
            now,
            input.deleted ? now : null,
          ],
        );
        const t = mapTask(rows[0]!);
        await this.log(c, ctx.orgId, 'task', id, !!t.deletedAt);
        return t;
      });
    } catch (e) {
      if (pgCode(e) === '23505') throw new DuplicateIdError();
      throw e;
    }
  }
  async updateTask(ctx: Ctx, id: string, expectedVersion: number | null, patch: TaskWrite) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const params: unknown[] = [id];
        const sets = setClause(patch, TASK_COLS, params);
        if (patch.deleted !== undefined) {
          params.push(patch.deleted ? now : null);
          sets.push(`deleted_at = $${params.length}::timestamptz`);
        }
        params.push(now);
        sets.push(`updated_at = $${params.length}::timestamptz`, 'version = version + 1');
        let where = 'id = $1';
        if (expectedVersion !== null) {
          params.push(expectedVersion);
          where += ` AND version = $${params.length}`;
        }
        const r = (await c.query(`UPDATE meeting_tasks SET ${sets.join(', ')} WHERE ${where} RETURNING *`, params)).rows[0];
        if (!r) return null;
        const t = mapTask(r);
        await this.log(c, ctx.orgId, 'task', id, !!t.deletedAt);
        return t;
      });
    } catch (e) {
      if (e instanceof PolicyError) return null;
      throw e;
    }
  }
  async listTasks(ctx: Ctx, opts: ListOpts & { meetingId?: string } = {}) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM meeting_tasks WHERE org_id = $1 AND ${keyset('updated_at', 2, 5)} AND ($3::text IS NULL OR meeting_id = $3)
         ORDER BY updated_at, id LIMIT $4`,
        [ctx.orgId, opts.since ?? null, opts.meetingId ?? null, opts.limit ?? 500, opts.afterId ?? null],
      );
      return rows.map(mapTask);
    });
  }

  // ---- timeline ----
  async upsertTimeline(ctx: Ctx, meetingId: string, items: TimelineWrite[]) {
    try {
      return await this.as(ctx, async (c) => {
        const out: TimelineItem[] = [];
        for (const it of items) {
          const r = (
            await c.query(
              `INSERT INTO meeting_timeline (id, meeting_id, label, detail, kind, at_text, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, detail = EXCLUDED.detail, kind = EXCLUDED.kind, at_text = EXCLUDED.at_text
               WHERE meeting_timeline.meeting_id = EXCLUDED.meeting_id RETURNING *`,
              [it.id, meetingId, it.label, it.detail ?? null, it.kind ?? null, it.atText ?? null, this.iso()],
            )
          ).rows[0];
          if (!r) continue;
          await this.log(c, ctx.orgId, 'timeline', it.id, false);
          out.push(mapTimeline(r));
        }
        return out;
      });
    } catch (e) {
      if (e instanceof PolicyError) return [];
      throw e;
    }
  }
  async listTimeline(ctx: Ctx, opts: ListOpts & { meetingId?: string } = {}) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `SELECT t.* FROM meeting_timeline t JOIN meetings m ON m.id = t.meeting_id
         WHERE m.org_id = $1 AND ($2::text IS NULL OR t.meeting_id = $2) AND ${keyset('t.created_at', 3, 5, 't.id')}
         ORDER BY t.created_at, t.id LIMIT $4`,
        [ctx.orgId, opts.meetingId ?? null, opts.since ?? null, opts.limit ?? 500, opts.afterId ?? null],
      );
      return rows.map(mapTimeline);
    });
  }

  // ---- time entries ----
  async upsertTimeEntry(ctx: Ctx, id: string, input: TimeEntryWrite) {
    const now = this.iso();
    try {
      return await this.as(ctx, async (c) => {
        const r = (
          await c.query(
            `INSERT INTO time_entries (id, org_id, user_id, task_id, meeting_id, workspace_id, label, started_at, ended_at, source, note, updated_at, deleted_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz, $10, $11, $12, $13)
             ON CONFLICT (id) DO UPDATE SET task_id = EXCLUDED.task_id, meeting_id = EXCLUDED.meeting_id, workspace_id = EXCLUDED.workspace_id, label = EXCLUDED.label,
               started_at = EXCLUDED.started_at, ended_at = EXCLUDED.ended_at, source = EXCLUDED.source, note = EXCLUDED.note, updated_at = EXCLUDED.updated_at, deleted_at = EXCLUDED.deleted_at
             WHERE time_entries.user_id = EXCLUDED.user_id AND time_entries.org_id = EXCLUDED.org_id
             RETURNING *`,
            [id, ctx.orgId, ctx.userId, input.taskId ?? null, input.meetingId ?? null, input.workspaceId ?? null, input.label, input.startedAt, input.endedAt ?? null, input.source, input.note ?? null, now, input.deleted ? now : null],
          )
        ).rows[0];
        if (!r) return null;
        const e = mapTimeEntry(r);
        await this.log(c, ctx.orgId, 'time_entry', id, !!e.deletedAt, { ownerUserId: ctx.userId });
        return e;
      });
    } catch (e) {
      if (e instanceof PolicyError) return null;
      throw e;
    }
  }
  async listTimeEntries(ctx: Ctx, opts: ListOpts = {}) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM time_entries WHERE org_id = $1 AND ${keyset('updated_at', 2, 4)} ORDER BY updated_at, id LIMIT $3`,
        [ctx.orgId, opts.since ?? null, opts.limit ?? 500, opts.afterId ?? null],
      );
      return rows.map(mapTimeEntry);
    });
  }

  // ---- leases ----
  private async currentHolder(c: SqlClient, ctx: Ctx, key: LeaseKey): Promise<Lease | null> {
    const r = (
      await c.query(`SELECT * FROM recording_leases WHERE org_id = $1 AND ical_uid = $2 AND recurrence_start_utc = $3::timestamptz`, [ctx.orgId, key.icalUid, key.recurrenceStartUtc])
    ).rows[0];
    return r ? mapLease(r) : null;
  }
  async acquireLease(ctx: Ctx, key: LeaseKey, input: { meetingId: string | null; holderName: string; ttlMs: number }): Promise<LeaseResult> {
    const now = this.now();
    return this.as(ctx, async (c) => {
      const r = (
        await c.query(
          `INSERT INTO recording_leases (org_id, ical_uid, recurrence_start_utc, meeting_id, holder_user_id, holder_name, expires_at, updated_at)
           VALUES ($1, $2, $3::timestamptz, $4, $5, $6, $7::timestamptz, $8::timestamptz)
           ON CONFLICT (org_id, ical_uid, recurrence_start_utc) DO UPDATE SET meeting_id = EXCLUDED.meeting_id, holder_user_id = EXCLUDED.holder_user_id,
             holder_name = EXCLUDED.holder_name, expires_at = EXCLUDED.expires_at, updated_at = EXCLUDED.updated_at
           WHERE recording_leases.holder_user_id = EXCLUDED.holder_user_id OR recording_leases.expires_at <= EXCLUDED.updated_at
           RETURNING *`,
          [ctx.orgId, key.icalUid, key.recurrenceStartUtc, input.meetingId, ctx.userId, input.holderName, new Date(now.getTime() + input.ttlMs).toISOString(), now.toISOString()],
        )
      ).rows[0];
      if (r) return { ok: true as const, lease: mapLease(r) };
      const held = (await this.currentHolder(c, ctx, key))!;
      return { ok: false as const, activeHolder: { userId: held.holderUserId, name: held.holderName, meetingId: held.meetingId, expiresAt: held.expiresAt } };
    });
  }
  async heartbeatLease(ctx: Ctx, key: LeaseKey, ttlMs: number): Promise<LeaseResult | null> {
    const now = this.now();
    return this.as(ctx, async (c) => {
      const r = (
        await c.query(
          `UPDATE recording_leases SET expires_at = $5::timestamptz, updated_at = $6::timestamptz
           WHERE org_id = $1 AND ical_uid = $2 AND recurrence_start_utc = $3::timestamptz AND holder_user_id = $4 RETURNING *`,
          [ctx.orgId, key.icalUid, key.recurrenceStartUtc, ctx.userId, new Date(now.getTime() + ttlMs).toISOString(), now.toISOString()],
        )
      ).rows[0];
      if (r) return { ok: true as const, lease: mapLease(r) };
      const held = await this.currentHolder(c, ctx, key);
      if (!held || new Date(held.expiresAt) <= now) return null;
      return { ok: false as const, activeHolder: { userId: held.holderUserId, name: held.holderName, meetingId: held.meetingId, expiresAt: held.expiresAt } };
    });
  }
  async releaseLease(ctx: Ctx, key: LeaseKey) {
    return this.as(ctx, async (c) => {
      const r = (
        await c.query(`DELETE FROM recording_leases WHERE org_id = $1 AND ical_uid = $2 AND recurrence_start_utc = $3::timestamptz AND holder_user_id = $4 RETURNING *`, [
          ctx.orgId,
          key.icalUid,
          key.recurrenceStartUtc,
          ctx.userId,
        ])
      ).rows[0];
      return r ? mapLease(r) : null;
    });
  }
  async listActiveLeases(ctx: Ctx) {
    return this.as(ctx, async (c) =>
      (await c.query(`SELECT * FROM recording_leases WHERE org_id = $1 AND expires_at > $2::timestamptz ORDER BY updated_at`, [ctx.orgId, this.iso()])).rows.map(mapLease),
    );
  }

  // ---- PATs ----
  async createPat(ctx: Ctx, input: { id: string; name: string; secretHash: Buffer; scopes: Scope[]; expiresAt: string | null }) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO personal_access_tokens (id, org_id, user_id, name, secret_hash, scopes, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7::timestamptz, $8) RETURNING *`,
        [input.id, ctx.orgId, ctx.userId, input.name, input.secretHash, input.scopes, input.expiresAt, this.iso()],
      );
      return mapPat(rows[0]!);
    });
  }
  async lookupPat(id: string) {
    return this.sys(async (c) => {
      const r = (await c.query(`SELECT * FROM mb_pat_lookup($1)`, [id])).rows[0];
      return r ? ({ ...mapPat(r), secretHash: Buffer.from(r.secret_hash as Uint8Array) } satisfies PatRecord) : null;
    });
  }
  async touchPat(id: string) {
    await this.sys((c) => c.query(`UPDATE personal_access_tokens SET last_used_at = $2 WHERE id = $1`, [id, this.iso()]));
  }
  async revokePat(ctx: Ctx, id: string) {
    return this.as(ctx, async (c) => (await c.query(`UPDATE personal_access_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [id, this.iso()])).rows.length > 0);
  }
  async listPats(ctx: Ctx) {
    return this.as(ctx, async (c) => (await c.query(`SELECT * FROM personal_access_tokens ORDER BY created_at`)).rows.map(mapPat));
  }

  // ---- co-worker ----
  async createCoworkerSession(ctx: Ctx, input: { id: string; meetingId: string; meetUrl: string; previewUrl: string | null; callbackTokenHash: Buffer }) {
    return this.as(ctx, async (c) => {
      const now = this.iso();
      const { rows } = await c.query(
        `INSERT INTO coworker_sessions (id, org_id, meeting_id, started_by, meet_url, preview_url, callback_token_hash, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING *`,
        [input.id, ctx.orgId, input.meetingId, ctx.userId, input.meetUrl, input.previewUrl, input.callbackTokenHash, now],
      );
      return mapCoworkerSession(rows[0]!);
    });
  }
  async getCoworkerSession(ctx: Ctx, id: string) {
    return this.as(ctx, async (c) => {
      const r = (await c.query(`SELECT * FROM coworker_sessions WHERE id = $1`, [id])).rows[0];
      return r ? mapCoworkerSession(r) : null;
    });
  }
  async listCoworkerSessions(ctx: Ctx, meetingId?: string) {
    return this.as(ctx, async (c) =>
      (await c.query(`SELECT * FROM coworker_sessions WHERE ($1::text IS NULL OR meeting_id = $1) ORDER BY created_at DESC, id LIMIT 200`, [meetingId ?? null])).rows.map(
        mapCoworkerSession,
      ),
    );
  }
  async updateCoworkerSession(ctx: Ctx, id: string, patch: CoworkerSessionWrite) {
    return this.as(ctx, async (c) => {
      const cur = (await c.query(`SELECT activity_json FROM coworker_sessions WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) return null;
      const activity = patch.activity?.length ? [...((cur.activity_json ?? []) as CoworkerActivity[]), ...patch.activity].slice(-COWORKER_ACTIVITY_CAP) : null;
      const { rows } = await c.query(
        `UPDATE coworker_sessions SET
           status = COALESCE($2, status),
           screen_sharing = COALESCE($3, screen_sharing),
           error = CASE WHEN $4::boolean THEN $5 ELSE error END,
           ended_at = CASE WHEN $6::boolean THEN $7::timestamptz ELSE ended_at END,
           activity_json = COALESCE($8::jsonb, activity_json),
           updated_at = $9,
           pending_approval_json = CASE WHEN $10::boolean THEN $11 ELSE pending_approval_json END
         WHERE id = $1 RETURNING *`,
        [
          id,
          patch.status ?? null,
          patch.screenSharing ?? null,
          patch.error !== undefined,
          patch.error ?? null,
          patch.endedAt !== undefined,
          patch.endedAt ?? null,
          activity ? JSON.stringify(activity) : null,
          this.iso(),
          patch.pendingApproval !== undefined,
          patch.pendingApproval ? JSON.stringify(patch.pendingApproval) : null,
        ],
      );
      return rows[0] ? mapCoworkerSession(rows[0]) : null;
    });
  }
  async lookupCoworkerSession(id: string) {
    return this.sys(async (c) => {
      const r = (await c.query(`SELECT * FROM mb_coworker_session_lookup($1)`, [id])).rows[0];
      return r ? { id: String(r.id), orgId: String(r.org_id), startedBy: String(r.started_by), callbackTokenHash: Buffer.from(r.callback_token_hash as Uint8Array) } : null;
    });
  }
  async insertCoworkerArtifact(
    ctx: Ctx,
    input: { id: string; sessionId: string; meetingId: string; kind: string; title: string; fileName: string; mimeType: string; contentBase64: string },
  ) {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO coworker_artifacts (id, org_id, session_id, meeting_id, kind, title, file_name, mime_type, content_base64, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${ARTIFACT_META}`,
        [input.id, ctx.orgId, input.sessionId, input.meetingId, input.kind, input.title, input.fileName, input.mimeType, input.contentBase64, this.iso()],
      );
      return mapCoworkerArtifact(rows[0]!);
    });
  }
  async listCoworkerArtifacts(ctx: Ctx, sessionId: string) {
    return this.as(ctx, async (c) =>
      (await c.query(`SELECT ${ARTIFACT_META} FROM coworker_artifacts WHERE session_id = $1 ORDER BY created_at, id`, [sessionId])).rows.map(mapCoworkerArtifact),
    );
  }
  async getCoworkerArtifact(ctx: Ctx, sessionId: string, artifactId: string) {
    return this.as(ctx, async (c) => {
      const r = (await c.query(`SELECT ${ARTIFACT_META}, content_base64 FROM coworker_artifacts WHERE id = $1 AND session_id = $2`, [artifactId, sessionId])).rows[0];
      return r ? { ...mapCoworkerArtifact(r), contentBase64: String(r.content_base64) } : null;
    });
  }

  // ---- sync ----
  async pull(ctx: Ctx, cursor: number, limit: number): Promise<PullResult> {
    return this.as(ctx, async (c) => {
      const { rows } = await c.query(`SELECT seq, entity, entity_id FROM sync_log WHERE org_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`, [ctx.orgId, cursor, limit + 1]);
      const more = rows.length > limit;
      const page = rows.slice(0, limit);
      const latest = new Map<string, { seq: number; entity: SyncEntity; id: string }>();
      for (const r of page) {
        const k = `${r.entity}:${r.entity_id}`;
        latest.delete(k);
        latest.set(k, { seq: num(r.seq), entity: r.entity as SyncEntity, id: String(r.entity_id) });
      }
      const byEntity = new Map<SyncEntity, string[]>();
      for (const v of latest.values()) byEntity.set(v.entity, [...(byEntity.get(v.entity) ?? []), v.id]);
      const loaded = new Map<string, { data: unknown; deleted: boolean }>();
      for (const [entity, ids] of byEntity) {
        const { table, map } = ENTITY_TABLES[entity];
        for (const r of (await c.query(`SELECT * FROM ${table} WHERE id = ANY($1::text[])`, [ids])).rows) {
          const data = map(r);
          loaded.set(`${entity}:${String(r.id)}`, { data, deleted: r.deleted_at != null });
        }
      }
      const changes: SyncChange[] = [];
      for (const [k, v] of latest) {
        const hit = loaded.get(k);
        if (hit) changes.push({ seq: v.seq, entity: v.entity, id: v.id, deleted: hit.deleted, data: hit.data });
      }
      return { changes, cursor: page.length ? num(page.at(-1)!.seq) : cursor, more };
    });
  }
  async getReceipt(ctx: Ctx, mutationId: string) {
    return this.as(ctx, async (c) => (await c.query(`SELECT result FROM push_receipts WHERE user_id = $1 AND mutation_id = $2`, [ctx.userId, mutationId])).rows[0]?.result ?? null);
  }
  async saveReceipt(ctx: Ctx, mutationId: string, result: unknown) {
    await this.as(ctx, (c) =>
      c.query(`INSERT INTO push_receipts (user_id, mutation_id, org_id, result, created_at) VALUES ($1, $2, $3, $4::jsonb, $5) ON CONFLICT DO NOTHING`, [
        ctx.userId,
        mutationId,
        ctx.orgId,
        JSON.stringify(result),
        this.iso(),
      ]),
    );
  }
  async audit(ctx: Ctx, action: string, targetType: string, targetId: string, meta: Record<string, unknown> = {}) {
    await this.as(ctx, (c) =>
      c.query(`INSERT INTO audit_log (org_id, actor_user_id, action, target_type, target_id, meta, created_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`, [
        ctx.orgId,
        ctx.userId,
        action,
        targetType,
        targetId,
        JSON.stringify(meta),
        this.iso(),
      ]),
    );
  }
}

const ENTITY_TABLES: Record<SyncEntity, { table: string; map: (r: Row) => unknown }> = {
  meeting: { table: 'meetings', map: mapMeeting },
  note: { table: 'meeting_notes', map: mapNote },
  task: { table: 'meeting_tasks', map: mapTask },
  time_entry: { table: 'time_entries', map: mapTimeEntry },
  folder: { table: 'folders', map: mapFolder },
  timeline: { table: 'meeting_timeline', map: mapTimeline },
};
