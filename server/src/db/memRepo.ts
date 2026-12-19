import { randomUUID } from 'node:crypto';
import { canWrite, folderRole as folderRoleOf, meetingRole as meetingRoleOf, maxRole } from '../access.js';
import { DuplicateEventError, DuplicateIdError, PolicyError } from '../errors.js';
import type {
  CoworkerArtifactWithContent,
  CoworkerSession,
  CoworkerSessionRecord,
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
  SyncChange,
  SyncEntity,
  Task,
  TimeEntry,
  TimelineItem,
  User,
} from '../types.js';
import { base64Size, COWORKER_ACTIVITY_CAP, type CoworkerSessionWrite, type FolderWrite, type ListOpts, type MeetingWrite, type Repo, type TaskWrite, type TimeEntryWrite, type TimelineWrite } from './repo.js';

interface LogRow {
  seq: number;
  orgId: string;
  entity: SyncEntity;
  entityId: string;
  deleted: boolean;
}

const clone = <T>(v: T): T => structuredClone(v);
const leaseId = (orgId: string, k: LeaseKey) => `${orgId}\u0000${k.icalUid}\u0000${k.recurrenceStartUtc}`;

/** Reference implementation of Repo. Same visibility and role rules as the Postgres RLS policies. */
export class MemRepo implements Repo {
  readonly kind = 'memory' as const;
  private readonly serverEpoch = randomUUID();
  private users = new Map<string, User>();
  private orgs = new Map<string, Org>();
  private orgMembers: OrgMember[] = [];
  private folders = new Map<string, Folder>();
  private folderMembers: FolderMember[] = [];
  private meetings = new Map<string, Meeting>();
  private participants: MeetingParticipant[] = [];
  private notes = new Map<string, MeetingNote>();
  private tasks = new Map<string, Task>();
  private timeline = new Map<string, TimelineItem>();
  private timeEntries = new Map<string, TimeEntry>();
  private leases = new Map<string, Lease>();
  private pats = new Map<string, PatRecord>();
  private coworkerSessions = new Map<string, CoworkerSessionRecord>();
  private coworkerArtifacts = new Map<string, CoworkerArtifactWithContent>();
  private log: LogRow[] = [];
  private receipts = new Map<string, unknown>();
  readonly auditLog: Array<{ orgId: string; actorUserId: string; action: string; targetType: string; targetId: string; meta: unknown }> = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  private iso() {
    return this.now().toISOString();
  }

  private append(orgId: string, entity: SyncEntity, entityId: string, deleted: boolean) {
    this.log.push({ seq: this.log.length + 1, orgId, entity, entityId, deleted });
  }

  /**
   * Access was granted: re-log what it opens up so pull delivers rows written before the grant.
   * pull() still filters by visibility, so this never leaks anything.
   */
  private relogMeetings(orgId: string, meetingIds: string[]) {
    const ids = new Set(meetingIds);
    for (const id of ids) {
      const m = this.meetings.get(id);
      if (m) this.append(orgId, 'meeting', id, !!m.deletedAt);
    }
    for (const n of this.notes.values()) if (ids.has(n.meetingId)) this.append(orgId, 'note', n.id, false);
    for (const t of this.tasks.values()) if (t.meetingId && ids.has(t.meetingId)) this.append(orgId, 'task', t.id, !!t.deletedAt);
    for (const t of this.timeline.values()) if (ids.has(t.meetingId)) this.append(orgId, 'timeline', t.id, false);
  }
  private relogFolder(orgId: string, folderId: string) {
    const f = this.folders.get(folderId);
    if (!f) return;
    this.append(orgId, 'folder', folderId, !!f.deletedAt);
    this.relogMeetings(orgId, [...this.meetings.values()].filter((m) => m.folderId === folderId && m.visibility === 'shared').map((m) => m.id));
  }

  async epoch() {
    return this.serverEpoch;
  }
  async close() {}

  // ---- identity ----
  async upsertUser(u: { id: string; email: string; name: string }) {
    const user = { id: u.id, email: u.email.toLowerCase(), name: u.name };
    this.users.set(u.id, user);
    return clone(user);
  }
  async getUser(id: string) {
    return clone(this.users.get(id) ?? null);
  }
  async getUserByEmail(email: string) {
    return clone([...this.users.values()].find((u) => u.email === email.toLowerCase()) ?? null);
  }

  // ---- orgs ----
  private orgRole(orgId: string, userId: string): Role | null {
    return this.orgMembers.find((m) => m.orgId === orgId && m.userId === userId)?.role ?? null;
  }
  async createOrg(userId: string, input: { id: string; name: string; slug: string }) {
    if ([...this.orgs.values()].some((o) => o.slug === input.slug)) throw new DuplicateIdError();
    const org: Org = { ...input, createdAt: this.iso() };
    this.orgs.set(org.id, org);
    this.orgMembers.push({ orgId: org.id, userId, role: 'admin', joinedAt: this.iso() });
    return clone(org);
  }
  async listOrgsForUser(userId: string) {
    return this.orgMembers
      .filter((m) => m.userId === userId)
      .map((m) => ({ ...clone(this.orgs.get(m.orgId)!), role: m.role }));
  }
  async getOrgRole(orgId: string, userId: string) {
    return this.orgRole(orgId, userId);
  }
  async listOrgMembers(ctx: Ctx) {
    if (!this.orgRole(ctx.orgId, ctx.userId)) return [];
    return this.orgMembers
      .filter((m) => m.orgId === ctx.orgId)
      .map((m) => ({ ...clone(m), email: this.users.get(m.userId)?.email ?? '', name: this.users.get(m.userId)?.name ?? '' }));
  }
  async setOrgMember(ctx: Ctx, userId: string, role: Role) {
    if (this.orgRole(ctx.orgId, ctx.userId) !== 'admin') throw new PolicyError();
    let m = this.orgMembers.find((x) => x.orgId === ctx.orgId && x.userId === userId);
    if (m) m.role = role;
    else {
      m = { orgId: ctx.orgId, userId, role, joinedAt: this.iso() };
      this.orgMembers.push(m);
    }
    // Org admins administer shared folders: let their devices pull what that newly opens up.
    if (role === 'admin') for (const f of this.folders.values()) if (f.orgId === ctx.orgId && f.isShared) this.relogFolder(ctx.orgId, f.id);
    return clone(m);
  }
  async removeOrgMember(ctx: Ctx, userId: string) {
    if (this.orgRole(ctx.orgId, ctx.userId) !== 'admin') throw new PolicyError();
    const before = this.orgMembers.length;
    this.orgMembers = this.orgMembers.filter((m) => !(m.orgId === ctx.orgId && m.userId === userId));
    const orgFolders = new Set([...this.folders.values()].filter((f) => f.orgId === ctx.orgId).map((f) => f.id));
    this.folderMembers = this.folderMembers.filter((m) => !(m.userId === userId && orgFolders.has(m.folderId)));
    return this.orgMembers.length < before;
  }
  async findOrgMembersByEmail(ctx: Ctx, emails: string[]) {
    const wanted = new Set(emails.map((e) => e.toLowerCase()));
    return this.orgMembers
      .filter((m) => m.orgId === ctx.orgId)
      .map((m) => this.users.get(m.userId))
      .filter((u): u is User => !!u && wanted.has(u.email))
      .map(clone);
  }

  // ---- folders ----
  private folderRoleFor(userId: string, f: Folder): Role | null {
    const memberRole = this.folderMembers.find((m) => m.folderId === f.id && m.userId === userId)?.role ?? null;
    return folderRoleOf({ memberRole, isShared: f.isShared, orgRole: this.orgRole(f.orgId, userId) });
  }
  async listFolders(ctx: Ctx) {
    const out: Array<Folder & { myRole: Role }> = [];
    for (const f of this.folders.values()) {
      if (f.orgId !== ctx.orgId) continue;
      const myRole = this.folderRoleFor(ctx.userId, f);
      if (myRole) out.push({ ...clone(f), myRole });
    }
    return out;
  }
  async getFolder(ctx: Ctx, id: string) {
    const f = this.folders.get(id);
    return f && f.orgId === ctx.orgId && this.folderRoleFor(ctx.userId, f) ? clone(f) : null;
  }
  async folderRole(ctx: Ctx, folderId: string) {
    const f = this.folders.get(folderId);
    return f && f.orgId === ctx.orgId ? this.folderRoleFor(ctx.userId, f) : null;
  }
  async upsertFolder(ctx: Ctx, id: string, input: FolderWrite) {
    const existing = this.folders.get(id);
    const now = this.iso();
    if (existing) {
      if (existing.orgId !== ctx.orgId || !canWrite(this.folderRoleFor(ctx.userId, existing))) return null;
      const { deleted, ...rest } = input;
      Object.assign(existing, stripUndefined(rest), { updatedAt: now });
      if (deleted !== undefined) existing.deletedAt = deleted ? now : null;
      this.append(ctx.orgId, 'folder', id, !!existing.deletedAt);
      return clone(existing);
    }
    if (!canWrite(this.orgRole(ctx.orgId, ctx.userId))) return null;
    const f: Folder = {
      id,
      orgId: ctx.orgId,
      name: input.name ?? 'Untitled',
      icon: input.icon ?? null,
      color: input.color ?? null,
      isShared: input.isShared ?? false,
      audioSyncEnabled: input.audioSyncEnabled ?? false,
      audioRetentionDays: input.audioRetentionDays ?? 30,
      workspaceConfig: input.workspaceConfig ?? null,
      createdAt: now,
      updatedAt: now,
      deletedAt: input.deleted ? now : null,
    };
    this.folders.set(id, f);
    this.folderMembers.push({ folderId: id, userId: ctx.userId, role: 'admin', addedAt: now });
    this.append(ctx.orgId, 'folder', id, !!f.deletedAt);
    return clone(f);
  }
  async listFolderMembers(ctx: Ctx, folderId: string) {
    if (!(await this.folderRole(ctx, folderId))) return [];
    return this.folderMembers.filter((m) => m.folderId === folderId).map(clone);
  }
  async setFolderMember(ctx: Ctx, folderId: string, userId: string, role: Role) {
    const f = this.folders.get(folderId);
    if (!f || f.orgId !== ctx.orgId || this.folderRoleFor(ctx.userId, f) !== 'admin' || !this.orgRole(f.orgId, userId)) throw new PolicyError();
    let m = this.folderMembers.find((x) => x.folderId === folderId && x.userId === userId);
    if (m) m.role = role;
    else {
      m = { folderId, userId, role, addedAt: this.iso() };
      this.folderMembers.push(m);
    }
    this.relogFolder(ctx.orgId, folderId);
    return clone(m);
  }
  async removeFolderMember(ctx: Ctx, folderId: string, userId: string) {
    const f = this.folders.get(folderId);
    if (!f || f.orgId !== ctx.orgId || this.folderRoleFor(ctx.userId, f) !== 'admin') throw new PolicyError();
    const before = this.folderMembers.length;
    this.folderMembers = this.folderMembers.filter((m) => !(m.folderId === folderId && m.userId === userId));
    return this.folderMembers.length < before;
  }

  // ---- meetings ----
  private meetingRoleFor(userId: string, m: Meeting): Role | null {
    const f = m.folderId ? this.folders.get(m.folderId) : undefined;
    return meetingRoleOf({
      userId,
      orgRole: this.orgRole(m.orgId, userId),
      ownerUserId: m.ownerUserId,
      visibility: m.visibility,
      participantRole: this.participants.find((p) => p.meetingId === m.id && p.userId === userId)?.role ?? null,
      folderRole: f && !f.deletedAt ? this.folderRoleFor(userId, f) : null,
    });
  }
  private visibleMeeting(ctx: Ctx, id: string | null | undefined): Meeting | null {
    const m = id ? this.meetings.get(id) : undefined;
    return m && m.orgId === ctx.orgId && this.meetingRoleFor(ctx.userId, m) ? m : null;
  }
  async getMeeting(ctx: Ctx, id: string) {
    return clone(this.visibleMeeting(ctx, id));
  }
  async meetingRole(ctx: Ctx, id: string) {
    const m = this.meetings.get(id);
    return m && m.orgId === ctx.orgId ? this.meetingRoleFor(ctx.userId, m) : null;
  }
  async findMeetingByEvent(ctx: Ctx, icalUid: string, rec: string) {
    for (const m of this.meetings.values()) {
      if (m.orgId === ctx.orgId && m.icalUid === icalUid && m.recurrenceStartUtc === rec && !m.deletedAt) {
        return this.meetingRoleFor(ctx.userId, m) ? clone(m) : null;
      }
    }
    return null;
  }
  async insertMeeting(ctx: Ctx, id: string, input: MeetingWrite) {
    if (this.meetings.has(id)) throw new DuplicateIdError();
    if (!this.orgRole(ctx.orgId, ctx.userId)) throw new PolicyError();
    if (input.folderId) {
      const f = this.folders.get(input.folderId);
      if (!f || !canWrite(this.folderRoleFor(ctx.userId, f))) throw new PolicyError();
    }
    if (input.icalUid && input.recurrenceStartUtc && !input.deleted) {
      for (const m of this.meetings.values()) {
        if (m.orgId === ctx.orgId && m.icalUid === input.icalUid && m.recurrenceStartUtc === input.recurrenceStartUtc && !m.deletedAt) {
          throw new DuplicateEventError();
        }
      }
    }
    const now = this.iso();
    const m: Meeting = {
      id,
      orgId: ctx.orgId,
      ownerUserId: ctx.userId,
      recordedByUserId: input.recordedByUserId ?? ctx.userId,
      folderId: input.folderId ?? null,
      visibility: input.visibility ?? 'private',
      icalUid: input.icalUid ?? null,
      recurrenceStartUtc: input.recurrenceStartUtc ?? null,
      title: input.title ?? '',
      startedAt: input.startedAt ?? null,
      endedAt: input.endedAt ?? null,
      attendees: input.attendees ?? [],
      calendarEvent: input.calendarEvent ?? null,
      transcript: input.transcript ?? null,
      audioObjectKey: input.audioObjectKey ?? null,
      noteKind: input.noteKind ?? 'meeting',
      ideationFramework: input.ideationFramework ?? null,
      version: 1,
      updatedAt: now,
      deletedAt: input.deleted ? now : null,
    };
    this.meetings.set(id, m);
    this.append(ctx.orgId, 'meeting', id, !!m.deletedAt);
    return clone(m);
  }
  async updateMeeting(ctx: Ctx, id: string, expectedVersion: number | null, patch: MeetingWrite) {
    const m = this.visibleMeeting(ctx, id);
    if (!m || !canWrite(this.meetingRoleFor(ctx.userId, m))) return null;
    if (expectedVersion !== null && m.version !== expectedVersion) return null;
    const now = this.iso();
    const { deleted, ...rest } = patch;
    Object.assign(m, stripUndefined(rest));
    if (deleted !== undefined) m.deletedAt = deleted ? now : null;
    m.version += 1;
    m.updatedAt = now;
    this.append(ctx.orgId, 'meeting', id, !!m.deletedAt);
    if (patch.visibility !== undefined || patch.folderId !== undefined) this.relogMeetings(ctx.orgId, [id]);
    return clone(m);
  }
  async listMeetings(ctx: Ctx, opts: ListOpts = {}) {
    return [...this.meetings.values()]
      .filter((m) => m.orgId === ctx.orgId && this.meetingRoleFor(ctx.userId, m) && after(m.updatedAt, m.id, opts))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id))
      .slice(0, opts.limit ?? 500)
      .map(clone);
  }
  async addParticipants(ctx: Ctx, meetingId: string, userIds: string[], role: Role) {
    const m = this.visibleMeeting(ctx, meetingId);
    if (!m || !canWrite(this.meetingRoleFor(ctx.userId, m))) return [];
    const added: string[] = [];
    for (const userId of userIds) {
      if (this.participants.some((p) => p.meetingId === meetingId && p.userId === userId)) continue;
      if (!this.orgRole(ctx.orgId, userId)) continue;
      this.participants.push({ meetingId, userId, role, autoShared: true, addedAt: this.iso() });
      added.push(userId);
    }
    if (added.length) this.relogMeetings(ctx.orgId, [meetingId]);
    return added;
  }
  async listParticipants(ctx: Ctx, meetingId: string) {
    if (!this.visibleMeeting(ctx, meetingId)) return [];
    return this.participants.filter((p) => p.meetingId === meetingId).map(clone);
  }
  async meetingAudience(orgId: string, meetingId: string) {
    const m = this.meetings.get(meetingId);
    if (!m || m.orgId !== orgId) return [];
    return this.orgMembers.filter((om) => om.orgId === orgId && this.meetingRoleFor(om.userId, m)).map((om) => om.userId);
  }

  // ---- notes ----
  private noteVisible(ctx: Ctx, n: MeetingNote): boolean {
    const m = this.visibleMeeting(ctx, n.meetingId);
    if (!m) return false;
    return n.kind === 'summary' || n.userId === ctx.userId;
  }
  private findNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary') {
    for (const n of this.notes.values()) {
      if (n.meetingId === meetingId && n.kind === kind && (kind === 'summary' || n.userId === ctx.userId)) return n;
    }
    return undefined;
  }
  async getNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary') {
    const n = this.findNote(ctx, meetingId, kind);
    return n && this.noteVisible(ctx, n) ? clone(n) : null;
  }
  async writeNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary', expectedVersion: number | null, markdown: string) {
    const m = this.visibleMeeting(ctx, meetingId);
    if (!m) return null;
    if (kind === 'summary' && !canWrite(this.meetingRoleFor(ctx.userId, m))) return null;
    const existing = this.findNote(ctx, meetingId, kind);
    const now = this.iso();
    if (!existing) {
      if (expectedVersion !== null) return null;
      const n: MeetingNote = { id: randomUUID(), meetingId, userId: ctx.userId, kind, markdown, version: 1, updatedAt: now };
      this.notes.set(n.id, n);
      this.append(ctx.orgId, 'note', n.id, false);
      return clone(n);
    }
    if (expectedVersion === null || existing.version !== expectedVersion) return null;
    Object.assign(existing, { markdown, userId: ctx.userId, version: existing.version + 1, updatedAt: now });
    this.append(ctx.orgId, 'note', existing.id, false);
    return clone(existing);
  }
  async insertConflictNote(ctx: Ctx, meetingId: string, markdown: string) {
    if (!this.visibleMeeting(ctx, meetingId)) throw new Error('meeting not visible');
    const n: MeetingNote = { id: randomUUID(), meetingId, userId: ctx.userId, kind: 'conflict', markdown, version: 1, updatedAt: this.iso() };
    this.notes.set(n.id, n);
    this.append(ctx.orgId, 'note', n.id, false);
    return clone(n);
  }
  async listNotes(ctx: Ctx, meetingId: string) {
    return [...this.notes.values()].filter((n) => n.meetingId === meetingId && this.noteVisible(ctx, n)).map(clone);
  }

  // ---- tasks ----
  private taskRole(ctx: Ctx, t: Task): Role | null {
    if (t.orgId !== ctx.orgId || !this.orgRole(ctx.orgId, ctx.userId)) return null;
    const m = t.meetingId ? this.meetings.get(t.meetingId) : undefined;
    return maxRole(
      t.creatorUserId === ctx.userId ? 'admin' : null,
      t.assigneeUserId === ctx.userId ? 'editor' : null,
      m ? this.meetingRoleFor(ctx.userId, m) : null,
    );
  }
  async getTask(ctx: Ctx, id: string) {
    const t = this.tasks.get(id);
    return t && this.taskRole(ctx, t) ? clone(t) : null;
  }
  async insertTask(ctx: Ctx, id: string, input: TaskWrite & { text: string }) {
    if (this.tasks.has(id)) throw new DuplicateIdError();
    if (!this.orgRole(ctx.orgId, ctx.userId)) throw new PolicyError();
    if (input.meetingId) {
      const m = this.visibleMeeting(ctx, input.meetingId);
      if (!m || !canWrite(this.meetingRoleFor(ctx.userId, m))) throw new PolicyError();
    }
    const now = this.iso();
    const t: Task = {
      id,
      orgId: ctx.orgId,
      meetingId: input.meetingId ?? null,
      creatorUserId: ctx.userId,
      assigneeUserId: input.assigneeUserId ?? null,
      assignmentStatus: input.assignmentStatus ?? 'accepted',
      text: input.text,
      ownerLabel: input.ownerLabel ?? null,
      dueAt: input.dueAt ?? null,
      hasDueTime: input.hasDueTime ?? false,
      priority: input.priority ?? null,
      estimatedMinutes: input.estimatedMinutes ?? null,
      scheduledStart: input.scheduledStart ?? null,
      scheduledEnd: input.scheduledEnd ?? null,
      scheduledTz: input.scheduledTz ?? null,
      googleEventId: input.googleEventId ?? null,
      subtasks: input.subtasks ?? null,
      sourceQuote: input.sourceQuote ?? null,
      sourceSpeaker: input.sourceSpeaker ?? null,
      sourceTsMs: input.sourceTsMs ?? null,
      urgency: input.urgency ?? null,
      urgencyReason: input.urgencyReason ?? null,
      done: input.done ?? false,
      version: 1,
      updatedAt: now,
      deletedAt: input.deleted ? now : null,
    };
    this.tasks.set(id, t);
    this.append(ctx.orgId, 'task', id, !!t.deletedAt);
    return clone(t);
  }
  async updateTask(ctx: Ctx, id: string, expectedVersion: number | null, patch: TaskWrite) {
    const t = this.tasks.get(id);
    if (!t || !canWrite(this.taskRole(ctx, t))) return null;
    if (expectedVersion !== null && t.version !== expectedVersion) return null;
    const now = this.iso();
    const { deleted, ...rest } = patch;
    Object.assign(t, stripUndefined(rest));
    if (deleted !== undefined) t.deletedAt = deleted ? now : null;
    t.version += 1;
    t.updatedAt = now;
    this.append(ctx.orgId, 'task', id, !!t.deletedAt);
    return clone(t);
  }
  async listTasks(ctx: Ctx, opts: ListOpts & { meetingId?: string } = {}) {
    return [...this.tasks.values()]
      .filter((t) => this.taskRole(ctx, t) && after(t.updatedAt, t.id, opts) && (!opts.meetingId || t.meetingId === opts.meetingId))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id))
      .slice(0, opts.limit ?? 500)
      .map(clone);
  }

  // ---- timeline ----
  async upsertTimeline(ctx: Ctx, meetingId: string, items: TimelineWrite[]) {
    const m = this.visibleMeeting(ctx, meetingId);
    if (!m || !canWrite(this.meetingRoleFor(ctx.userId, m))) return [];
    const out: TimelineItem[] = [];
    for (const it of items) {
      const existing = this.timeline.get(it.id);
      if (existing && existing.meetingId !== meetingId) continue;
      const row: TimelineItem = {
        id: it.id,
        meetingId,
        label: it.label,
        detail: it.detail ?? null,
        kind: it.kind ?? null,
        atText: it.atText ?? null,
        createdAt: existing?.createdAt ?? this.iso(),
      };
      this.timeline.set(it.id, row);
      this.append(ctx.orgId, 'timeline', it.id, false);
      out.push(clone(row));
    }
    return out;
  }
  async listTimeline(ctx: Ctx, opts: ListOpts & { meetingId?: string } = {}) {
    return [...this.timeline.values()]
      .filter((t) => this.visibleMeeting(ctx, t.meetingId) && (!opts.meetingId || t.meetingId === opts.meetingId) && after(t.createdAt, t.id, opts))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .slice(0, opts.limit ?? 500)
      .map(clone);
  }

  // ---- time entries ----
  async upsertTimeEntry(ctx: Ctx, id: string, input: TimeEntryWrite) {
    const existing = this.timeEntries.get(id);
    if (existing && (existing.userId !== ctx.userId || existing.orgId !== ctx.orgId)) return null;
    if (!this.orgRole(ctx.orgId, ctx.userId)) return null;
    const now = this.iso();
    const e: TimeEntry = {
      id,
      orgId: ctx.orgId,
      userId: ctx.userId,
      taskId: input.taskId ?? null,
      meetingId: input.meetingId ?? null,
      workspaceId: input.workspaceId ?? null,
      label: input.label,
      startedAt: input.startedAt,
      endedAt: input.endedAt ?? null,
      source: input.source,
      note: input.note ?? null,
      updatedAt: now,
      deletedAt: input.deleted ? now : null,
    };
    this.timeEntries.set(id, e);
    this.append(ctx.orgId, 'time_entry', id, !!e.deletedAt);
    return clone(e);
  }
  async listTimeEntries(ctx: Ctx, opts: ListOpts = {}) {
    return [...this.timeEntries.values()]
      .filter((e) => e.orgId === ctx.orgId && e.userId === ctx.userId && after(e.updatedAt, e.id, opts))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id))
      .slice(0, opts.limit ?? 500)
      .map(clone);
  }

  // ---- leases ----
  private holderOf(l: Lease): LeaseResult {
    return { ok: false, activeHolder: { userId: l.holderUserId, name: l.holderName, meetingId: l.meetingId, expiresAt: l.expiresAt } };
  }
  async acquireLease(ctx: Ctx, key: LeaseKey, input: { meetingId: string | null; holderName: string; ttlMs: number }): Promise<LeaseResult> {
    const id = leaseId(ctx.orgId, key);
    const now = this.now();
    const current = this.leases.get(id);
    if (current && current.holderUserId !== ctx.userId && new Date(current.expiresAt) > now) return this.holderOf(current);
    const lease: Lease = {
      orgId: ctx.orgId,
      ...key,
      meetingId: input.meetingId,
      holderUserId: ctx.userId,
      holderName: input.holderName,
      expiresAt: new Date(now.getTime() + input.ttlMs).toISOString(),
      updatedAt: now.toISOString(),
    };
    this.leases.set(id, lease);
    return { ok: true, lease: clone(lease) };
  }
  async heartbeatLease(ctx: Ctx, key: LeaseKey, ttlMs: number): Promise<LeaseResult | null> {
    const current = this.leases.get(leaseId(ctx.orgId, key));
    if (!current) return null;
    const now = this.now();
    if (current.holderUserId !== ctx.userId) return new Date(current.expiresAt) > now ? this.holderOf(current) : null;
    current.expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    current.updatedAt = now.toISOString();
    return { ok: true, lease: clone(current) };
  }
  async releaseLease(ctx: Ctx, key: LeaseKey) {
    const id = leaseId(ctx.orgId, key);
    const current = this.leases.get(id);
    if (!current || current.holderUserId !== ctx.userId) return null;
    this.leases.delete(id);
    return clone(current);
  }
  async listActiveLeases(ctx: Ctx) {
    const now = this.now();
    return [...this.leases.values()].filter((l) => l.orgId === ctx.orgId && new Date(l.expiresAt) > now).map(clone);
  }

  // ---- PATs ----
  async createPat(ctx: Ctx, input: { id: string; name: string; secretHash: Buffer; scopes: PersonalAccessToken['scopes']; expiresAt: string | null }) {
    const rec: PatRecord = {
      id: input.id,
      orgId: ctx.orgId,
      userId: ctx.userId,
      name: input.name,
      scopes: [...input.scopes],
      expiresAt: input.expiresAt,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: this.iso(),
      secretHash: Buffer.from(input.secretHash),
    };
    this.pats.set(rec.id, rec);
    return publicPat(rec);
  }
  async lookupPat(id: string) {
    const p = this.pats.get(id);
    return p ? { ...publicPat(p), secretHash: Buffer.from(p.secretHash) } : null;
  }
  async touchPat(id: string) {
    const p = this.pats.get(id);
    if (p) p.lastUsedAt = this.iso();
  }
  async revokePat(ctx: Ctx, id: string) {
    const p = this.pats.get(id);
    if (!p || p.userId !== ctx.userId || p.orgId !== ctx.orgId || p.revokedAt) return false;
    p.revokedAt = this.iso();
    return true;
  }
  async listPats(ctx: Ctx) {
    return [...this.pats.values()].filter((p) => p.userId === ctx.userId && p.orgId === ctx.orgId).map(publicPat);
  }

  // ---- co-worker ----
  /** Same rule as the RLS policies: org members of the session's org, in that org's context. */
  private coworkerVisible(ctx: Ctx, orgId: string): boolean {
    return orgId === ctx.orgId && !!this.orgRole(ctx.orgId, ctx.userId);
  }
  async createCoworkerSession(ctx: Ctx, input: { id: string; meetingId: string; meetUrl: string; previewUrl: string | null; callbackTokenHash: Buffer }) {
    if (!this.orgRole(ctx.orgId, ctx.userId)) throw new PolicyError();
    if (this.coworkerSessions.has(input.id)) throw new DuplicateIdError();
    const now = this.iso();
    const rec: CoworkerSessionRecord = {
      id: input.id,
      orgId: ctx.orgId,
      meetingId: input.meetingId,
      startedBy: ctx.userId,
      meetUrl: input.meetUrl,
      status: 'starting',
      screenSharing: false,
      previewUrl: input.previewUrl,
      activity: [],
      pendingApproval: null,
      error: null,
      createdAt: now,
      updatedAt: now,
      endedAt: null,
      callbackTokenHash: Buffer.from(input.callbackTokenHash),
    };
    this.coworkerSessions.set(rec.id, rec);
    return publicCoworkerSession(rec);
  }
  async getCoworkerSession(ctx: Ctx, id: string) {
    const s = this.coworkerSessions.get(id);
    return s && this.coworkerVisible(ctx, s.orgId) ? publicCoworkerSession(s) : null;
  }
  async listCoworkerSessions(ctx: Ctx, meetingId?: string) {
    return [...this.coworkerSessions.values()]
      .filter((s) => this.coworkerVisible(ctx, s.orgId) && (meetingId === undefined || s.meetingId === meetingId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .slice(0, 200)
      .map(publicCoworkerSession);
  }
  async updateCoworkerSession(ctx: Ctx, id: string, patch: CoworkerSessionWrite) {
    const s = this.coworkerSessions.get(id);
    if (!s || !this.coworkerVisible(ctx, s.orgId)) return null;
    if (patch.status !== undefined) s.status = patch.status;
    if (patch.screenSharing !== undefined) s.screenSharing = patch.screenSharing;
    if (patch.error !== undefined) s.error = patch.error;
    if (patch.endedAt !== undefined) s.endedAt = patch.endedAt;
    if (patch.pendingApproval !== undefined) s.pendingApproval = clone(patch.pendingApproval);
    if (patch.activity?.length) s.activity = [...s.activity, ...clone(patch.activity)].slice(-COWORKER_ACTIVITY_CAP);
    s.updatedAt = this.iso();
    return publicCoworkerSession(s);
  }
  async lookupCoworkerSession(id: string) {
    const s = this.coworkerSessions.get(id);
    return s ? { id: s.id, orgId: s.orgId, startedBy: s.startedBy, callbackTokenHash: Buffer.from(s.callbackTokenHash) } : null;
  }
  async insertCoworkerArtifact(
    ctx: Ctx,
    input: { id: string; sessionId: string; meetingId: string; kind: string; title: string; fileName: string; mimeType: string; contentBase64: string },
  ) {
    const s = this.coworkerSessions.get(input.sessionId);
    if (!s || !this.coworkerVisible(ctx, s.orgId)) throw new PolicyError();
    if (this.coworkerArtifacts.has(input.id)) throw new DuplicateIdError();
    const pad = input.contentBase64.length - input.contentBase64.replace(/=+$/, '').length;
    const a: CoworkerArtifactWithContent = {
      ...input,
      orgId: ctx.orgId,
      sizeBytes: base64Size(input.contentBase64.length, pad),
      createdAt: this.iso(),
    };
    this.coworkerArtifacts.set(a.id, a);
    const { contentBase64: _content, ...meta } = a;
    return clone(meta);
  }
  async listCoworkerArtifacts(ctx: Ctx, sessionId: string) {
    return [...this.coworkerArtifacts.values()]
      .filter((a) => a.sessionId === sessionId && this.coworkerVisible(ctx, a.orgId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map(({ contentBase64: _content, ...meta }) => clone(meta));
  }
  async getCoworkerArtifact(ctx: Ctx, sessionId: string, artifactId: string) {
    const a = this.coworkerArtifacts.get(artifactId);
    return a && a.sessionId === sessionId && this.coworkerVisible(ctx, a.orgId) ? clone(a) : null;
  }

  // ---- sync ----
  private entityFor(ctx: Ctx, entity: SyncEntity, id: string): unknown | null {
    switch (entity) {
      case 'meeting':
        return this.visibleMeeting(ctx, id);
      case 'note': {
        const n = this.notes.get(id);
        return n && this.noteVisible(ctx, n) ? n : null;
      }
      case 'task': {
        const t = this.tasks.get(id);
        return t && this.taskRole(ctx, t) ? t : null;
      }
      case 'time_entry': {
        const e = this.timeEntries.get(id);
        return e && e.userId === ctx.userId && e.orgId === ctx.orgId ? e : null;
      }
      case 'folder': {
        const f = this.folders.get(id);
        return f && f.orgId === ctx.orgId && this.folderRoleFor(ctx.userId, f) ? f : null;
      }
      case 'timeline': {
        const t = this.timeline.get(id);
        return t && this.visibleMeeting(ctx, t.meetingId) ? t : null;
      }
    }
  }
  async pull(ctx: Ctx, cursor: number, limit: number): Promise<PullResult> {
    const rows = this.log.filter((r) => r.orgId === ctx.orgId && r.seq > cursor).slice(0, limit + 1);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    const latest = new Map<string, LogRow>();
    for (const r of page) {
      latest.delete(`${r.entity}:${r.entityId}`);
      latest.set(`${r.entity}:${r.entityId}`, r);
    }
    const changes: SyncChange[] = [];
    for (const r of latest.values()) {
      const data = this.entityFor(ctx, r.entity, r.entityId);
      if (!data) continue;
      const deleted = 'deletedAt' in (data as object) ? !!(data as { deletedAt: string | null }).deletedAt : false;
      changes.push({ seq: r.seq, entity: r.entity, id: r.entityId, deleted, data: clone(data) });
    }
    return { changes, cursor: page.at(-1)?.seq ?? cursor, more };
  }
  async getReceipt(ctx: Ctx, mutationId: string) {
    return clone(this.receipts.get(`${ctx.userId}:${mutationId}`) ?? null);
  }
  async saveReceipt(ctx: Ctx, mutationId: string, result: unknown) {
    this.receipts.set(`${ctx.userId}:${mutationId}`, clone(result));
  }
  async audit(ctx: Ctx, action: string, targetType: string, targetId: string, meta: Record<string, unknown> = {}) {
    this.auditLog.push({ orgId: ctx.orgId, actorUserId: ctx.userId, action, targetType, targetId, meta });
  }
}

/** Keyset filter, same as PgRepo: (ts, id) > (since, afterId); without afterId, strictly after since. */
function after(ts: string, id: string, opts: ListOpts): boolean {
  if (!opts.since) return true;
  return ts > opts.since || (ts === opts.since && opts.afterId !== undefined && id > opts.afterId);
}

function publicPat(p: PatRecord): PersonalAccessToken {
  const { secretHash: _omit, ...rest } = p;
  return clone(rest);
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function publicCoworkerSession(s: CoworkerSessionRecord): CoworkerSession {
  const { callbackTokenHash: _hash, ...rest } = s;
  return structuredClone(rest);
}
