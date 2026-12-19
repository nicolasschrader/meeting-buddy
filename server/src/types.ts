export type Role = 'admin' | 'editor' | 'viewer';
export const ROLES: readonly Role[] = ['admin', 'editor', 'viewer'];

export const SCOPES = ['meetings:read', 'meetings:write', 'tasks:read', 'tasks:write', 'time:read'] as const;
export type Scope = (typeof SCOPES)[number];

/** Who is asking, and in which org. Every org-scoped repo call carries one. */
export interface Ctx {
  userId: string;
  orgId: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Org {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface OrgMember {
  orgId: string;
  userId: string;
  role: Role;
  joinedAt: string;
}

export interface Folder {
  id: string;
  orgId: string;
  name: string;
  icon: string | null;
  color: string | null;
  isShared: boolean;
  audioSyncEnabled: boolean;
  audioRetentionDays: number;
  workspaceConfig: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface FolderMember {
  folderId: string;
  userId: string;
  role: Role;
  addedAt: string;
}

export interface Attendee {
  email?: string | null;
  name?: string | null;
}

export type Visibility = 'private' | 'shared';

export interface Meeting {
  id: string;
  orgId: string;
  ownerUserId: string;
  recordedByUserId: string | null;
  folderId: string | null;
  visibility: Visibility;
  icalUid: string | null;
  recurrenceStartUtc: string | null;
  title: string;
  startedAt: string | null;
  endedAt: string | null;
  attendees: Attendee[];
  calendarEvent: unknown;
  transcript: unknown;
  audioObjectKey: string | null;
  /** 'meeting' (default) or another kind such as 'ideation'. */
  noteKind: string;
  ideationFramework: string | null;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
}

export interface MeetingParticipant {
  meetingId: string;
  userId: string;
  role: Role;
  autoShared: boolean;
  addedAt: string;
}

export type NoteKind = 'mine' | 'summary' | 'conflict';

export interface MeetingNote {
  id: string;
  meetingId: string;
  userId: string;
  kind: NoteKind;
  markdown: string;
  version: number;
  updatedAt: string;
}

export type AssignmentStatus = 'accepted' | 'proposed' | 'declined';

export interface Task {
  id: string;
  orgId: string;
  meetingId: string | null;
  creatorUserId: string;
  assigneeUserId: string | null;
  assignmentStatus: AssignmentStatus;
  text: string;
  ownerLabel: string | null;
  dueAt: string | null;
  hasDueTime: boolean;
  priority: string | null;
  estimatedMinutes: number | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  scheduledTz: string | null;
  googleEventId: string | null;
  subtasks: unknown[] | null;
  sourceQuote: string | null;
  sourceSpeaker: string | null;
  sourceTsMs: number | null;
  urgency: string | null;
  urgencyReason: string | null;
  done: boolean;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TimelineItem {
  id: string;
  meetingId: string;
  label: string;
  detail: string | null;
  kind: string | null;
  atText: string | null;
  createdAt: string;
}

export interface TimeEntry {
  id: string;
  orgId: string;
  userId: string;
  taskId: string | null;
  meetingId: string | null;
  workspaceId: string | null;
  label: string;
  startedAt: string;
  endedAt: string | null;
  source: 'timer' | 'meeting';
  note: string | null;
  updatedAt: string;
  deletedAt: string | null;
}

export interface LeaseKey {
  icalUid: string;
  recurrenceStartUtc: string;
}

export interface Lease extends LeaseKey {
  orgId: string;
  meetingId: string | null;
  holderUserId: string;
  holderName: string;
  expiresAt: string;
  updatedAt: string;
}

export type LeaseResult =
  | { ok: true; lease: Lease }
  | { ok: false; activeHolder: { userId: string; name: string; meetingId: string | null; expiresAt: string } };

export interface PersonalAccessToken {
  id: string;
  orgId: string;
  userId: string;
  name: string;
  scopes: Scope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** Only the auth path sees the hash. */
export interface PatRecord extends PersonalAccessToken {
  secretHash: Buffer;
}

export type SyncEntity = 'meeting' | 'note' | 'task' | 'time_entry' | 'folder' | 'timeline';

export interface SyncChange {
  seq: number;
  entity: SyncEntity;
  id: string;
  deleted: boolean;
  data: unknown;
}

export interface PullResult {
  changes: SyncChange[];
  cursor: number;
  more: boolean;
}

/**
 * 'starting' and 'stopped' are the server's own; the rest is the worker's vocabulary (Freefall co-worker:
 * joining … left; 'active' / 'stopping' kept from the first worker).
 */
export const COWORKER_STATUSES = [
  'starting', 'joining', 'needs_login', 'awaiting_admit', 'in_meeting', 'working', 'awaiting_approval', 'paused', 'active', 'stopping', 'left', 'stopped', 'error',
] as const;
export type CoworkerStatus = (typeof COWORKER_STATUSES)[number];
/** Statuses after which the session is over (endedAt set). */
export const COWORKER_TERMINAL: readonly CoworkerStatus[] = ['left', 'stopped', 'error'];

/** A Freefall safety-gate action waiting for a person's yes or no. */
export interface CoworkerApproval {
  id: string;
  action: string;
  reason: string;
  risk: 'low' | 'medium' | 'high';
  requestedAt: string;
}

export interface CoworkerActivity {
  at: string;
  kind: string;
  text: string;
}

export interface CoworkerSession {
  id: string;
  orgId: string;
  meetingId: string;
  startedBy: string;
  meetUrl: string;
  status: CoworkerStatus;
  screenSharing: boolean;
  previewUrl: string | null;
  activity: CoworkerActivity[];
  /** Set while status is awaiting_approval. */
  pendingApproval: CoworkerApproval | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

/** Only the worker-callback path sees the hash. */
export interface CoworkerSessionRecord extends CoworkerSession {
  callbackTokenHash: Buffer;
}

export interface CoworkerArtifact {
  id: string;
  orgId: string;
  sessionId: string;
  meetingId: string;
  kind: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CoworkerArtifactWithContent extends CoworkerArtifact {
  contentBase64: string;
}
