import type {
  Ctx,
  Folder,
  FolderMember,
  LeaseKey,
  LeaseResult,
  Lease,
  Meeting,
  MeetingNote,
  MeetingParticipant,
  Org,
  OrgMember,
  PatRecord,
  PersonalAccessToken,
  PullResult,
  Receipt,
  Role,
  Scope,
  Task,
  TimeEntry,
  TimelineItem,
  User,
  Visibility,
  Attendee,
  AssignmentStatus,
} from '../types.js';

export interface MeetingWrite {
  folderId?: string | null;
  visibility?: Visibility;
  icalUid?: string | null;
  recurrenceStartUtc?: string | null;
  title?: string;
  startedAt?: string | null;
  endedAt?: string | null;
  attendees?: Attendee[];
  calendarEvent?: unknown;
  transcript?: unknown;
  audioObjectKey?: string | null;
  recordedByUserId?: string | null;
  noteKind?: string;
  ideationFramework?: string | null;
  deleted?: boolean;
}

export interface TaskWrite {
  meetingId?: string | null;
  assigneeUserId?: string | null;
  assignmentStatus?: AssignmentStatus;
  text?: string;
  ownerLabel?: string | null;
  dueAt?: string | null;
  hasDueTime?: boolean;
  priority?: string | null;
  estimatedMinutes?: number | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  scheduledTz?: string | null;
  googleEventId?: string | null;
  subtasks?: unknown[] | null;
  sourceQuote?: string | null;
  sourceSpeaker?: string | null;
  sourceTsMs?: number | null;
  urgency?: string | null;
  urgencyReason?: string | null;
  done?: boolean;
  deleted?: boolean;
}

export interface FolderWrite {
  name?: string;
  icon?: string | null;
  color?: string | null;
  isShared?: boolean;
  audioSyncEnabled?: boolean;
  audioRetentionDays?: number;
  workspaceConfig?: Record<string, unknown> | null;
  deleted?: boolean;
}

export interface TimeEntryWrite {
  taskId?: string | null;
  meetingId?: string | null;
  workspaceId?: string | null;
  label: string;
  startedAt: string;
  endedAt?: string | null;
  source: 'timer' | 'meeting';
  note?: string | null;
  deleted?: boolean;
}

export interface TimelineWrite {
  id: string;
  label: string;
  detail?: string | null;
  kind?: string | null;
  atText?: string | null;
}

export interface ListOpts {
  /** Keyset paging on (timestamp, id): rows after (since, afterId), or after `since` when afterId is absent. */
  since?: string;
  afterId?: string;
  limit?: number;
}

/**
 * Storage boundary. Every method taking a Ctx returns only rows that user may see in that org and
 * refuses writes the user's role does not allow (memRepo in code, pgRepo through Postgres RLS).
 * Methods without a Ctx are system operations used by auth and event fan-out.
 * Every mutation appends to the sync log in the same unit of work.
 * Conditional writes (`expectedVersion`) return null when the stored version moved on.
 */
export interface Repo {
  readonly kind: 'memory' | 'postgres';
  epoch(): Promise<string>;
  close(): Promise<void>;

  // identity (system) — in production better-auth creates users; this is for seeding and tests
  upsertUser(u: { id: string; email: string; name: string }): Promise<User>;
  getUser(id: string): Promise<User | null>;
  getUserByEmail(email: string): Promise<User | null>;

  // orgs
  createOrg(userId: string, input: { id: string; name: string; slug: string }): Promise<Org>;
  listOrgsForUser(userId: string): Promise<Array<Org & { role: Role }>>;
  getOrgRole(orgId: string, userId: string): Promise<Role | null>;
  listOrgMembers(ctx: Ctx): Promise<Array<OrgMember & { email: string; name: string }>>;
  setOrgMember(ctx: Ctx, userId: string, role: Role): Promise<OrgMember>;
  removeOrgMember(ctx: Ctx, userId: string): Promise<boolean>;
  /** Org members whose email matches one of `emails` (case-insensitive). */
  findOrgMembersByEmail(ctx: Ctx, emails: string[]): Promise<User[]>;

  // folders
  listFolders(ctx: Ctx): Promise<Array<Folder & { myRole: Role }>>;
  getFolder(ctx: Ctx, id: string): Promise<Folder | null>;
  folderRole(ctx: Ctx, folderId: string): Promise<Role | null>;
  /** Creates (caller becomes folder admin) or updates. Returns null when the caller may not write. */
  upsertFolder(ctx: Ctx, id: string, input: FolderWrite): Promise<Folder | null>;
  listFolderMembers(ctx: Ctx, folderId: string): Promise<FolderMember[]>;
  setFolderMember(ctx: Ctx, folderId: string, userId: string, role: Role): Promise<FolderMember>;
  removeFolderMember(ctx: Ctx, folderId: string, userId: string): Promise<boolean>;

  // meetings
  getMeeting(ctx: Ctx, id: string): Promise<Meeting | null>;
  meetingRole(ctx: Ctx, id: string): Promise<Role | null>;
  findMeetingByEvent(ctx: Ctx, icalUid: string, recurrenceStartUtc: string): Promise<Meeting | null>;
  /** Throws DuplicateEventError / DuplicateIdError. Caller becomes owner. */
  insertMeeting(ctx: Ctx, id: string, input: MeetingWrite): Promise<Meeting>;
  /** `null`: nothing was changed, the version is another one or the caller may not write. Throws PolicyError for what only the owner may do, and for showing it in a folder without the right to. */
  updateMeeting(ctx: Ctx, id: string, expectedVersion: number | null, patch: MeetingWrite): Promise<Meeting | null>;
  /** The folder the meeting was taken back in, while it is still in there. Recorded by the store itself and never sent to a device. */
  lastSharedFolder(ctx: Ctx, id: string): Promise<string | null>;
  listMeetings(ctx: Ctx, opts?: ListOpts): Promise<Meeting[]>;
  /** Whether the caller decides about the meeting itself and who is invited: the owner, or who may write in its folder. */
  managesMeeting(ctx: Ctx, id: string): Promise<boolean>;
  /** Returns the user ids that were newly added: none when the caller doesn't manage the meeting. */
  addParticipants(ctx: Ctx, meetingId: string, userIds: string[], role: Role): Promise<string[]>;
  listParticipants(ctx: Ctx, meetingId: string): Promise<MeetingParticipant[]>;
  /** System: whether this team ever had the meeting, deleted or not and whoever may read it. */
  teamHasMeeting(orgId: string, meetingId: string): Promise<boolean>;
  /** System: every user who can currently read the meeting. */
  meetingAudience(orgId: string, meetingId: string): Promise<string[]>;

  // notes
  getNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary'): Promise<MeetingNote | null>;
  /** Any kind, also a conflict copy. */
  getNoteById(ctx: Ctx, id: string): Promise<MeetingNote | null>;
  /** expectedVersion null = the client believes no note exists yet. */
  writeNote(ctx: Ctx, meetingId: string, kind: 'mine' | 'summary', expectedVersion: number | null, markdown: string): Promise<MeetingNote | null>;
  insertConflictNote(ctx: Ctx, meetingId: string, markdown: string): Promise<MeetingNote>;
  listNotes(ctx: Ctx, meetingId: string): Promise<MeetingNote[]>;

  // tasks
  getTask(ctx: Ctx, id: string): Promise<Task | null>;
  insertTask(ctx: Ctx, id: string, input: TaskWrite & { text: string }): Promise<Task>;
  updateTask(ctx: Ctx, id: string, expectedVersion: number | null, patch: TaskWrite): Promise<Task | null>;
  listTasks(ctx: Ctx, opts?: ListOpts & { meetingId?: string }): Promise<Task[]>;

  // timeline
  upsertTimeline(ctx: Ctx, meetingId: string, items: TimelineWrite[]): Promise<TimelineItem[]>;
  listTimeline(ctx: Ctx, opts?: ListOpts & { meetingId?: string }): Promise<TimelineItem[]>;

  // time entries (personal)
  getTimeEntry(ctx: Ctx, id: string): Promise<TimeEntry | null>;
  upsertTimeEntry(ctx: Ctx, id: string, input: TimeEntryWrite): Promise<TimeEntry | null>;
  listTimeEntries(ctx: Ctx, opts?: ListOpts): Promise<TimeEntry[]>;

  // recording leases
  acquireLease(ctx: Ctx, key: LeaseKey, input: { meetingId: string | null; holderName: string; ttlMs: number }): Promise<LeaseResult>;
  heartbeatLease(ctx: Ctx, key: LeaseKey, ttlMs: number): Promise<LeaseResult | null>;
  releaseLease(ctx: Ctx, key: LeaseKey): Promise<Lease | null>;
  listActiveLeases(ctx: Ctx): Promise<Lease[]>;

  // personal access tokens
  createPat(ctx: Ctx, input: { id: string; name: string; secretHash: Buffer; scopes: Scope[]; expiresAt: string | null }): Promise<PersonalAccessToken>;
  /** System: auth runs before any user is known. */
  lookupPat(id: string): Promise<PatRecord | null>;
  touchPat(id: string): Promise<void>;
  revokePat(ctx: Ctx, id: string): Promise<boolean>;
  listPats(ctx: Ctx): Promise<PersonalAccessToken[]>;

  // sync
  pull(ctx: Ctx, cursor: number, limit: number): Promise<PullResult>;
  /** Also finds a receipt of another team: the change was applied there. `null` would mean "not applied yet". */
  getReceipt(ctx: Ctx, mutationId: string): Promise<Receipt | null>;
  /** The first receipt of a change stays, with its team. */
  saveReceipt(ctx: Ctx, mutationId: string, result: unknown): Promise<void>;
  audit(ctx: Ctx, action: string, targetType: string, targetId: string, meta?: Record<string, unknown>): Promise<void>;
}
