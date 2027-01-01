import { z } from 'zod';
import { canWrite, changesMoreThanContent, opensFolder } from '../access.js';
import { RECORD_FIELDS } from '../db/pgRepo.js';
import type { Deps } from '../deps.js';
import { DuplicateEventError, DuplicateIdError, PolicyError } from '../errors.js';
import type { MeetingWrite, TaskWrite } from '../db/repo.js';
import type { Attendee, AssignmentStatus, Ctx, Meeting, Receipt, Task } from '../types.js';

// ---------------------------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------------------------

const id = z.string().min(1).max(200);
/** Canonical UTC form, so (ical_uid, recurrence_start_utc) keys match however the client formats them. */
export const iso = z
  .string()
  .datetime({ offset: true })
  .transform((s) => new Date(s).toISOString());
const isoN = iso.nullable().optional();
const version = z.number().int().positive().nullable().optional();

const AttendeeSchema = z.object({ email: z.string().max(320).nullable().optional(), name: z.string().max(300).nullable().optional() });

const MeetingData = z.object({
  folderId: id.nullable().optional(),
  visibility: z.enum(['private', 'shared']).optional(),
  icalUid: z.string().max(1000).nullable().optional(),
  recurrenceStartUtc: isoN,
  title: z.string().max(1000).optional(),
  startedAt: isoN,
  endedAt: isoN,
  attendees: z.array(AttendeeSchema).max(500).optional(),
  calendarEvent: z.unknown().optional(),
  transcript: z.unknown().optional(),
  timeline: z
    .array(z.object({ id, label: z.string().max(500), detail: z.string().max(5000).nullable().optional(), kind: z.string().max(50).nullable().optional(), atText: z.string().max(50).nullable().optional() }))
    .max(1000)
    .optional(),
  noteKind: z.string().min(1).max(50).optional(),
  ideationFramework: z.string().max(100).nullable().optional(),
  deleted: z.boolean().optional(),
});

const TaskData = z.object({
  meetingId: id.nullable().optional(),
  text: z.string().min(1).max(5000).optional(),
  ownerLabel: z.string().max(320).nullable().optional(),
  dueAt: isoN,
  hasDueTime: z.boolean().optional(),
  priority: z.string().max(20).nullable().optional(),
  estimatedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  scheduledStart: isoN,
  scheduledEnd: isoN,
  scheduledTz: z.string().max(100).nullable().optional(),
  googleEventId: z.string().max(1000).nullable().optional(),
  // Shape is owned by the clients; the server stores it as opaque JSON.
  subtasks: z.array(z.unknown()).max(500).nullable().optional(),
  sourceQuote: z.string().max(5000).nullable().optional(),
  sourceSpeaker: z.string().max(300).nullable().optional(),
  // INTEGER column: offset into the recording, so int32 bounds it.
  sourceTsMs: z.number().int().min(0).max(2_147_483_647).nullable().optional(),
  urgency: z.string().max(50).nullable().optional(),
  urgencyReason: z.string().max(2000).nullable().optional(),
  done: z.boolean().optional(),
  deleted: z.boolean().optional(),
});

const TimeEntryData = z.object({
  taskId: id.nullable().optional(),
  meetingId: id.nullable().optional(),
  workspaceId: id.nullable().optional(),
  label: z.string().max(1000),
  startedAt: iso,
  endedAt: isoN,
  source: z.enum(['timer', 'meeting']),
  note: z.string().max(20_000).nullable().optional(),
  deleted: z.boolean().optional(),
});

const FolderData = z.object({
  name: z.string().min(1).max(200).optional(),
  icon: z.string().max(100).nullable().optional(),
  color: z.string().max(50).nullable().optional(),
  isShared: z.boolean().optional(),
  audioSyncEnabled: z.boolean().optional(),
  audioRetentionDays: z.number().int().min(1).max(3650).optional(),
  workspaceConfig: z.record(z.string(), z.unknown()).nullable().optional(),
  deleted: z.boolean().optional(),
});

export const MutationSchema = z.discriminatedUnion('type', [
  z.object({ mutationId: id, type: z.literal('meeting'), id, baseVersion: version, data: MeetingData }),
  z.object({ mutationId: id, type: z.literal('notes'), meetingId: id, kind: z.enum(['mine', 'summary']), baseVersion: version, markdown: z.string().max(2_000_000) }),
  z.object({ mutationId: id, type: z.literal('task'), id, baseVersion: version, data: TaskData }),
  z.object({ mutationId: id, type: z.literal('time_entry'), id, data: TimeEntryData }),
  z.object({ mutationId: id, type: z.literal('folder'), id, data: FolderData }),
]);
export const PushSchema = z.object({ mutations: z.array(MutationSchema).min(1).max(200) });

export type Mutation = z.infer<typeof MutationSchema>;

export type MutationResult =
  | { mutationId: string; status: 'ok'; record: unknown }
  | { mutationId: string; status: 'conflict'; serverRecord: unknown; conflictNoteId: string | null }
  | { mutationId: string; status: 'merged'; canonicalId: string; serverRecord: Meeting; conflictNoteId: string | null }
  | { mutationId: string; status: 'rejected'; reason: string }
  | { mutationId: string; status: 'forbidden'; reason: string };

/** The same five as they are stored, and nothing beside them. What is in the records is checked by `recordOf`. */
const StoredAnswer = z.discriminatedUnion('status', [
  z.strictObject({ mutationId: z.string(), status: z.literal('ok'), record: z.unknown() }),
  z.strictObject({ mutationId: z.string(), status: z.literal('conflict'), serverRecord: z.unknown(), conflictNoteId: z.string().nullable() }),
  z.strictObject({ mutationId: z.string(), status: z.literal('merged'), canonicalId: z.string(), serverRecord: z.unknown(), conflictNoteId: z.string().nullable() }),
  z.strictObject({ mutationId: z.string(), status: z.enum(['rejected', 'forbidden']), reason: z.string() }),
]);

/** Each kind is told by a field only it has; both stores have always written these. */
export const MARKS = { meeting: 'transcript', note: 'markdown', task: 'creatorUserId', time_entry: 'workspaceId', folder: 'isShared' } as const satisfies Record<keyof typeof RECORD_FIELDS, string>;
type Kind = keyof typeof MARKS;
/** What the server can hold against a change. `ok` answers every kind. */
const CAN_CARRY: Record<'conflict' | 'merged', Kind[]> = { conflict: ['meeting', 'note', 'task'], merged: ['meeting'] };
interface StoredRecord {
  kind: Kind;
  data: Record<string, unknown>;
}

/**
 * A record of one kind with no field that kind doesn't have, so the mark of a second kind is refused too. Fewer fields are
 * fine: older answers lack the later ones.
 */
function recordOf(value: unknown): StoredRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const kind = (Object.keys(MARKS) as Kind[]).find((k) => Object.hasOwn(value, MARKS[k]));
  if (!kind || !Object.keys(value).every((field) => RECORD_FIELDS[kind].includes(field))) return null;
  return { kind, data: value as Record<string, unknown> };
}

// ---------------------------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------------------------

export class SyncService {
  constructor(private readonly deps: Deps) {}

  async push(ctx: Ctx, mutations: Mutation[]): Promise<MutationResult[]> {
    const results: MutationResult[] = [];
    for (const m of mutations) {
      const receipt = await this.deps.repo.getReceipt(ctx, m.mutationId);
      if (receipt) {
        results.push(await this.repeat(ctx, m.mutationId, receipt));
        continue;
      }
      const r = await this.apply(ctx, m);
      await this.deps.repo.saveReceipt(ctx, m.mutationId, r);
      results.push(r);
    }
    return results;
  }

  /**
   * The answer to a change that has a receipt, and the only way out for a stored answer (docs/contracts/team-sync.md,
   * "Repeating a change"). Without access there is one answer for every cause.
   */
  private async repeat(ctx: Ctx, mutationId: string, receipt: Receipt): Promise<MutationResult> {
    const answer = receipt.orgId === ctx.orgId ? await this.checkedAnswer(ctx, mutationId, receipt.result) : null;
    return answer ?? { mutationId, status: 'forbidden', reason: 'no_access' };
  }

  /**
   * The stored answer, built again from parts that were each checked, or `null` when the account may not read one of them
   * today. Only the answer says what is in it: the request can name anything else. What the server never writes, or was
   * emptied, is refused whole, not cut down to what is allowed.
   */
  private async checkedAnswer(ctx: Ctx, mutationId: string, stored: unknown): Promise<MutationResult | null> {
    const answer = StoredAnswer.safeParse(stored).data;
    if (!answer || answer.mutationId !== mutationId) return null;
    if ('reason' in answer) return { mutationId, status: answer.status, reason: answer.reason };
    if (answer.status === 'ok') {
      const record = recordOf(answer.record);
      const isDeletion = !!record?.data.deletedAt && record.data.deletedAt === record.data.updatedAt;
      return record && (await this.mayReadRecord(ctx, record, isDeletion)) ? { mutationId, status: 'ok', record: record.data } : null;
    }

    const { serverRecord, conflictNoteId } = answer;
    // Somebody else's conflict copy is never found.
    const copy = conflictNoteId === null ? null : await this.deps.repo.getNoteById(ctx, conflictNoteId);
    if (conflictNoteId !== null && copy?.kind !== 'conflict') return null;
    if (answer.status === 'conflict' && serverRecord === null) {
      // A conflict over a note nobody had written yet names only the conflict copy.
      return copy && (await this.mayReadMeeting(ctx, copy.meetingId)) ? { mutationId, status: 'conflict', serverRecord, conflictNoteId } : null;
    }
    const record = recordOf(serverRecord);
    if (!record || !CAN_CARRY[answer.status].includes(record.kind)) return null;
    const { kind, data } = record;
    // The server keeps no copy of a task, so none belongs beside one.
    if (copy && copy.meetingId !== (kind === 'meeting' ? data.id : kind === 'note' ? data.meetingId : null)) return null;
    if (!(await this.mayReadRecord(ctx, record))) return null;
    if (answer.status === 'conflict') return { mutationId, status: 'conflict', serverRecord: data, conflictNoteId };
    const { canonicalId } = answer;
    return data.id === canonicalId ? { mutationId, status: 'merged', canonicalId, serverRecord: data as unknown as Meeting, conflictNoteId } : null;
  }

  /**
   * `isDeletion`: the answer to deleting the thing itself. Deleting sets both time stamps to the same moment, also when it is
   * sent again, any other later change moves only `updatedAt`. Limit: another change in the same millisecond looks like a
   * deletion.
   */
  private async mayReadRecord(ctx: Ctx, { kind, data }: StoredRecord, isDeletion = false): Promise<boolean> {
    const { repo } = this.deps;
    if (typeof data.id !== 'string') return false;
    if (kind === 'meeting') return this.mayReadMeeting(ctx, data.id, isDeletion);
    if (kind === 'note') {
      const today = await repo.getNoteById(ctx, data.id);
      // Kind and meeting of a note never change. The account of a summary does: it is the last one who wrote it.
      if (!today || data.kind !== today.kind || data.meetingId !== today.meetingId) return false;
      return (today.kind === 'summary' || data.userId === ctx.userId) && this.mayReadMeeting(ctx, today.meetingId);
    }
    if (kind === 'folder') {
      const folder = await repo.getFolder(ctx, data.id);
      return !!folder && (!folder.deletedAt || isDeletion);
    }
    const today = kind === 'task' ? await repo.getTask(ctx, data.id) : await repo.getTimeEntry(ctx, data.id);
    if (!today || (today.deletedAt && !isDeletion)) return false;
    // Both count, or taking it out of a meeting would open the old copy.
    for (const meetingId of [data.meetingId, today.meetingId]) {
      if (meetingId === null || (await this.mayReadMeeting(ctx, meetingId))) continue;
      // The Mac sends its time entries again after a change of team, with meetings this team never had.
      if (kind === 'task' || typeof meetingId !== 'string' || (await repo.teamHasMeeting(ctx.orgId, meetingId))) return false;
    }
    return true;
  }

  private async mayReadMeeting(ctx: Ctx, meetingId: unknown, isDeletion = false): Promise<boolean> {
    const meeting = typeof meetingId === 'string' ? await this.deps.repo.getMeeting(ctx, meetingId) : null;
    return !!meeting && (!meeting.deletedAt || isDeletion);
  }

  private apply(ctx: Ctx, m: Mutation): Promise<MutationResult> {
    switch (m.type) {
      case 'meeting':
        return this.upsertMeeting(ctx, m.mutationId, m.id, m.baseVersion ?? null, m.data);
      case 'notes':
        return this.writeNote(ctx, m.mutationId, m.meetingId, m.kind, m.baseVersion ?? null, m.markdown);
      case 'task':
        return this.upsertTask(ctx, m.mutationId, m.id, m.baseVersion ?? null, m.data);
      case 'time_entry':
        return this.upsertTimeEntry(ctx, m.mutationId, m.id, m.data);
      case 'folder':
        return this.upsertFolder(ctx, m.mutationId, m.id, m.data);
    }
  }

  // ---- meetings ----

  async upsertMeeting(ctx: Ctx, mutationId: string, meetingId: string, baseVersion: number | null, data: z.infer<typeof MeetingData>): Promise<MutationResult> {
    const { repo } = this.deps;
    const { timeline, ...fields } = data;
    const patch: MeetingWrite = { ...fields, attendees: fields.attendees as Attendee[] | undefined };

    const existing = await repo.getMeeting(ctx, meetingId);
    const before = existing ?? { folderId: null, visibility: 'private' as const };
    // The Mac names the folder with every change. The one the meeting is in already is no move.
    const after = { folderId: fields.folderId === undefined ? before.folderId : fields.folderId, visibility: fields.visibility ?? before.visibility };
    if (existing) {
      if (!canWrite(await repo.meetingRole(ctx, meetingId))) return { mutationId, status: 'forbidden', reason: 'meeting_read_only' };
      if (existing.ownerUserId !== ctx.userId) {
        if (after.visibility !== before.visibility) return { mutationId, status: 'forbidden', reason: 'only_owner_changes_visibility' };
        if (after.folderId !== before.folderId) return { mutationId, status: 'forbidden', reason: 'only_owner_moves_meeting' };
      }
    }
    if (after.folderId && opensFolder(before, after) && !canWrite(await repo.folderRole(ctx, after.folderId))) {
      if (!existing || (await repo.lastSharedFolder(ctx, meetingId)) !== after.folderId) return { mutationId, status: 'forbidden', reason: 'folder_not_writable' };
    }

    const manages = !existing || (await repo.managesMeeting(ctx, meetingId));
    // Against an older version nobody can tell what he changed: that is a conflict, and changes nothing either.
    if (existing && !manages && baseVersion === existing.version) {
      if (changesMoreThanContent(existing, patch)) return { mutationId, status: 'forbidden', reason: 'content_only' };
      // the same people, perhaps written differently: what is stored stays
      patch.attendees = undefined;
    }

    let saved: Meeting;
    if (existing) {
      let updated: Meeting | null = null;
      try {
        if (baseVersion === existing.version) updated = await repo.updateMeeting(ctx, meetingId, baseVersion, patch);
      } catch (e) {
        if (e instanceof PolicyError) return { mutationId, status: 'forbidden', reason: 'not_allowed' };
        throw e;
      }
      if (!updated) {
        const server = await repo.getMeeting(ctx, meetingId);
        // The version is still the same, or the meeting is gone for this account: the right to write ended in between.
        if (!server || server.version === baseVersion) return { mutationId, status: 'forbidden', reason: 'meeting_read_only' };
        const note = await repo.insertConflictNote(ctx, meetingId, meetingConflictMarkdown(server, baseVersion, data));
        return { mutationId, status: 'conflict', serverRecord: server, conflictNoteId: note.id };
      }
      saved = updated;
    } else {
      try {
        saved = await repo.insertMeeting(ctx, meetingId, patch);
      } catch (e) {
        if (e instanceof DuplicateIdError) return { mutationId, status: 'forbidden', reason: 'id_taken' };
        if (e instanceof PolicyError) return { mutationId, status: 'forbidden', reason: 'not_allowed' };
        if (!(e instanceof DuplicateEventError)) throw e;
        // Canonical dedupe: one meeting per (org, ical_uid, recurrence_start_utc).
        const canonical = await repo.findMeetingByEvent(ctx, fields.icalUid!, fields.recurrenceStartUtc!);
        if (!canonical) return { mutationId, status: 'rejected', reason: 'event_recorded_by_someone_else' };
        let conflictNoteId: string | null = null;
        if (fields.transcript != null || (fields.title && fields.title !== canonical.title)) {
          conflictNoteId = (await repo.insertConflictNote(ctx, canonical.id, meetingConflictMarkdown(canonical, null, data))).id;
        }
        return { mutationId, status: 'merged', canonicalId: canonical.id, serverRecord: canonical, conflictNoteId };
      }
    }

    if (timeline?.length) await repo.upsertTimeline(ctx, saved.id, timeline);
    // Applying the list of people is inviting, also when somebody else wrote it.
    if (manages) await this.autoShare(ctx, saved);
    if (saved.endedAt && !saved.deletedAt && !existing?.endedAt) {
      await this.emitMeeting(ctx.orgId, saved, 'meeting.ready');
    }
    return { mutationId, status: 'ok', record: saved };
  }

  /** Shared calendar meetings are shared with every org member on the invite. */
  private async autoShare(ctx: Ctx, meeting: Meeting) {
    if (meeting.visibility !== 'shared' || !meeting.icalUid || !meeting.recurrenceStartUtc || meeting.deletedAt) return;
    const emails = meeting.attendees.map((a) => a.email?.trim().toLowerCase()).filter((e): e is string => !!e);
    if (!emails.length) return;
    const users = await this.deps.repo.findOrgMembersByEmail(ctx, emails);
    const ids = users.map((u) => u.id).filter((uid) => uid !== meeting.ownerUserId);
    if (ids.length) await this.deps.repo.addParticipants(ctx, meeting.id, ids, 'editor');
  }

  // ---- notes ----

  async writeNote(ctx: Ctx, mutationId: string, meetingId: string, kind: 'mine' | 'summary', baseVersion: number | null, markdown: string): Promise<MutationResult> {
    const { repo } = this.deps;
    const role = await repo.meetingRole(ctx, meetingId);
    if (!role) return { mutationId, status: 'forbidden', reason: 'meeting_not_found' };
    if (kind === 'summary' && !canWrite(role)) return { mutationId, status: 'forbidden', reason: 'meeting_read_only' };
    const saved = await repo.writeNote(ctx, meetingId, kind, baseVersion, markdown);
    if (saved) return { mutationId, status: 'ok', record: saved };
    const server = await repo.getNote(ctx, meetingId, kind);
    if (server && server.markdown === markdown) return { mutationId, status: 'ok', record: server };
    // Stale base: keep the client's text as a conflict note so nothing is silently lost.
    const note = await repo.insertConflictNote(ctx, meetingId, markdown);
    return { mutationId, status: 'conflict', serverRecord: server, conflictNoteId: note.id };
  }

  // ---- tasks ----

  async upsertTask(ctx: Ctx, mutationId: string, taskId: string, baseVersion: number | null, data: z.infer<typeof TaskData>): Promise<MutationResult> {
    const { repo } = this.deps;
    const existing = await repo.getTask(ctx, taskId);
    const patch: TaskWrite = { ...data };
    const meetingId = data.meetingId !== undefined ? data.meetingId : existing?.meetingId ?? null;
    if (meetingId && data.meetingId !== undefined && data.meetingId !== existing?.meetingId && !canWrite(await repo.meetingRole(ctx, meetingId))) {
      return { mutationId, status: 'forbidden', reason: 'meeting_read_only' };
    }
    if (data.ownerLabel !== undefined && data.ownerLabel !== existing?.ownerLabel) {
      Object.assign(patch, await this.resolveAssignee(ctx, meetingId, data.ownerLabel));
    }

    let saved: Task;
    if (existing) {
      if (baseVersion !== existing.version) return { mutationId, status: 'conflict', serverRecord: existing, conflictNoteId: null };
      const updated = await repo.updateTask(ctx, taskId, baseVersion, patch);
      if (!updated) {
        const server = await repo.getTask(ctx, taskId);
        return server && server.version !== baseVersion
          ? { mutationId, status: 'conflict', serverRecord: server, conflictNoteId: null }
          : { mutationId, status: 'forbidden', reason: 'task_read_only' };
      }
      saved = updated;
    } else {
      if (!data.text) return { mutationId, status: 'rejected', reason: 'text_required' };
      try {
        saved = await repo.insertTask(ctx, taskId, { ...patch, text: data.text });
      } catch (e) {
        if (e instanceof DuplicateIdError) return { mutationId, status: 'forbidden', reason: 'id_taken' };
        if (e instanceof PolicyError) return { mutationId, status: 'forbidden', reason: 'not_allowed' };
        throw e;
      }
    }
    await this.emitTask(ctx.orgId, saved, existing);
    return { mutationId, status: 'ok', record: saved };
  }

  /** owner_label → assignee: an email, an attendee name on the meeting, or an org member's name. */
  async resolveAssignee(ctx: Ctx, meetingId: string | null, label: string | null): Promise<{ assigneeUserId: string | null; assignmentStatus: AssignmentStatus }> {
    const { repo } = this.deps;
    const none = { assigneeUserId: null, assignmentStatus: 'accepted' as const };
    const wanted = label?.trim().toLowerCase();
    if (!wanted) return none;
    let email: string | undefined;
    if (wanted.includes('@')) email = wanted;
    else {
      const meeting = meetingId ? await repo.getMeeting(ctx, meetingId) : null;
      email = meeting?.attendees.find((a) => a.name?.trim().toLowerCase() === wanted && a.email)?.email?.toLowerCase() ?? undefined;
      if (!email) {
        const members = await repo.listOrgMembers(ctx);
        const byName = members.filter((m) => m.name.trim().toLowerCase() === wanted);
        if (byName.length === 1) email = byName[0]!.email;
      }
    }
    if (!email) return none;
    const [user] = await repo.findOrgMembersByEmail(ctx, [email]);
    if (!user) return none;
    return { assigneeUserId: user.id, assignmentStatus: user.id === ctx.userId ? 'accepted' : 'proposed' };
  }

  async decideAssignment(ctx: Ctx, taskId: string, decision: 'accept' | 'decline'): Promise<Task | 'not_found' | 'not_assignee'> {
    const { repo } = this.deps;
    const task = await repo.getTask(ctx, taskId);
    if (!task || task.deletedAt) return 'not_found';
    if (task.assigneeUserId !== ctx.userId) return 'not_assignee';
    const status: AssignmentStatus = decision === 'accept' ? 'accepted' : 'declined';
    if (task.assignmentStatus === status) return task;
    const saved = await repo.updateTask(ctx, taskId, null, { assignmentStatus: status });
    if (!saved) return 'not_found';
    await this.emitTask(ctx.orgId, saved, task);
    return saved;
  }

  // ---- time entries & folders ----

  async upsertTimeEntry(ctx: Ctx, mutationId: string, entryId: string, data: z.infer<typeof TimeEntryData>): Promise<MutationResult> {
    const saved = await this.deps.repo.upsertTimeEntry(ctx, entryId, data);
    return saved ? { mutationId, status: 'ok', record: saved } : { mutationId, status: 'forbidden', reason: 'not_your_entry' };
  }

  async upsertFolder(ctx: Ctx, mutationId: string, folderId: string, data: z.infer<typeof FolderData>): Promise<MutationResult> {
    const { repo } = this.deps;
    const role = await repo.folderRole(ctx, folderId);
    const adminOnly = data.isShared !== undefined || data.audioSyncEnabled !== undefined || data.audioRetentionDays !== undefined || data.deleted !== undefined;
    if (role && adminOnly && role !== 'admin') return { mutationId, status: 'forbidden', reason: 'folder_admin_required' };
    const saved = await repo.upsertFolder(ctx, folderId, data);
    return saved ? { mutationId, status: 'ok', record: saved } : { mutationId, status: 'forbidden', reason: 'folder_read_only' };
  }

  // ---- events ----

  async taskAudience(orgId: string, task: Task): Promise<string[]> {
    const ids = new Set<string>([task.creatorUserId]);
    if (task.assigneeUserId) ids.add(task.assigneeUserId);
    if (task.meetingId) for (const u of await this.deps.repo.meetingAudience(orgId, task.meetingId)) ids.add(u);
    return [...ids];
  }

  async emitTask(orgId: string, task: Task, before: Task | null) {
    const { bus } = this.deps;
    bus.publish({ type: 'task.updated', orgId, audience: await this.taskAudience(orgId, task), data: task });
    const newlyProposed =
      task.assignmentStatus === 'proposed' && task.assigneeUserId && (before?.assigneeUserId !== task.assigneeUserId || before?.assignmentStatus !== 'proposed');
    if (newlyProposed) bus.publish({ type: 'task.proposed', orgId, audience: [task.assigneeUserId!], data: task });
  }

  async emitMeeting(orgId: string, meeting: Meeting, type: 'meeting.ready') {
    const audience = await this.deps.repo.meetingAudience(orgId, meeting.id);
    this.deps.bus.publish({ type, orgId, audience, data: { id: meeting.id, title: meeting.title, endedAt: meeting.endedAt, folderId: meeting.folderId } });
  }
}

function meetingConflictMarkdown(server: Meeting, baseVersion: number | null, client: z.infer<typeof MeetingData>): string {
  return [
    `> Sync conflict: this device edited "${client.title ?? server.title}" from version ${baseVersion ?? 'none'}, the server was at version ${server.version}.`,
    '> The device copy is kept below; nothing was overwritten.',
    '',
    '```json',
    JSON.stringify(client, null, 2),
    '```',
  ].join('\n');
}
