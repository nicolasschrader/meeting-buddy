import type { Meeting, Role } from './types.js';

/**
 * The one authorization model. memRepo evaluates it in TypeScript, schema.sql evaluates the
 * same rules in mb_folder_role()/mb_meeting_role() so Postgres RLS enforces it a second time.
 */
const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };

export function maxRole(...roles: Array<Role | null | undefined>): Role | null {
  let best: Role | null = null;
  for (const r of roles) if (r && (!best || RANK[r] > RANK[best])) best = r;
  return best;
}

export function canWrite(role: Role | null | undefined): boolean {
  return role === 'editor' || role === 'admin';
}

export function atLeast(role: Role | null | undefined, min: Role): boolean {
  return !!role && RANK[role] >= RANK[min];
}

/** Folder role: explicit membership; org admins administer shared folders. Private folders stay member-only. */
export function folderRole(input: { memberRole: Role | null; isShared: boolean; orgRole: Role | null }): Role | null {
  if (!input.orgRole) return null;
  return maxRole(input.memberRole, input.isShared && input.orgRole === 'admin' ? 'admin' : null);
}

/**
 * Meeting role: the owner is admin. A private meeting is the owner's alone. A shared meeting is
 * also open to its participants and to members of its folder, at their role.
 */
export function meetingRole(input: {
  userId: string;
  orgRole: Role | null;
  ownerUserId: string;
  visibility: 'private' | 'shared';
  participantRole: Role | null;
  folderRole: Role | null;
}): Role | null {
  if (!input.orgRole) return null;
  if (input.ownerUserId === input.userId) return 'admin';
  if (input.visibility !== 'shared') return null;
  return maxRole(input.participantRole, input.folderRole);
}

type Place = Pick<Meeting, 'folderId' | 'visibility'>;

/**
 * Whether a change files the meeting in a folder or starts to show it there. That needs the right to write in the folder, or
 * the server's own record that the meeting was shared there last (D-17). Taking it out of a folder is for its owner alone.
 */
export function opensFolder(before: Place, after: Place): boolean {
  return after.folderId !== null && (after.folderId !== before.folderId || (after.visibility === 'shared' && before.visibility !== 'shared'));
}

/** That record after a change: it is written when the meeting stops being shared in a folder, and only from what was stored. */
export function sharedLast(before: Place, after: Place, recorded: string | null): string | null {
  const endsThere = before.folderId !== null && before.visibility === 'shared' && (after.folderId !== before.folderId || after.visibility !== 'shared');
  return endsThere ? before.folderId : recorded;
}
