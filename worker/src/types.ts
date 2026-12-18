import { z } from 'zod';

export const SESSION_STATUSES = ['joining', 'needs_login', 'awaiting_admit', 'active', 'stopping', 'stopped', 'error'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export type TaskKind = 'spec' | 'research' | 'excel';

export type ActivityType =
  | 'status'
  | 'task_detected'
  | 'task_started'
  | 'task_completed'
  | 'task_failed'
  | 'command'
  | 'screen_share'
  | 'info'
  | 'error';

export interface Activity {
  id: string;
  ts: string;
  type: ActivityType;
  message: string;
  taskId?: string;
  kind?: TaskKind;
  artifactId?: string;
}

export interface ArtifactMeta {
  id: string;
  taskId: string;
  kind: TaskKind;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploaded: boolean;
}

export interface Artifact extends ArtifactMeta {
  content: Buffer;
}

export interface SessionView {
  sessionId: string;
  meetingId: string;
  meetUrl: string;
  displayName: string;
  status: SessionStatus;
  screenSharing: boolean;
  previewUrl: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  activity: Activity[];
  artifacts: ArtifactMeta[];
}

export interface TranscriptChunk {
  speaker: string;
  text: string;
  tsMs?: number;
}

// Meeting code (abc-defg-hij), nickname or /lookup/<id>; never the Meet home page or another path.
const MEET_PATH = /^\/(lookup\/)?[A-Za-z0-9_-]{3,128}\/?$/;
const NOT_MEETINGS = /^\/(landing|new|_meet|about|calling)\b/;

/** Only https://meet.google.com/<meeting> is accepted: the browser never navigates elsewhere. */
export function isValidMeetUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.hostname === 'meet.google.com' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    MEET_PATH.test(url.pathname) &&
    !NOT_MEETINGS.test(url.pathname)
  );
}

export const createSessionSchema = z.object({
  sessionId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/),
  meetingId: z.string().min(1).max(200),
  meetUrl: z.string().refine(isValidMeetUrl, 'meetUrl must be https://meet.google.com/<abc-defg-hij>'),
  displayName: z.string().min(1).max(80).optional(),
  callbackUrl: z.string().url().refine((u) => /^https?:\/\//.test(u), 'callbackUrl must be http(s)'),
  callbackToken: z.string().min(1),
  patToken: z.string().min(1).optional(),
});
export type CreateSessionInput = z.infer<typeof createSessionSchema>;

export const transcriptSchema = z.object({
  chunks: z
    .array(
      z.object({
        // server/ forwards chunks loosely: only `text` is guaranteed.
        speaker: z
          .string()
          .max(200)
          .nullish()
          .transform((v) => v || 'Unknown'),
        text: z.string().max(20_000),
        tsMs: z.number().optional().catch(undefined),
      }),
    )
    .min(1)
    .max(500),
});

export const commandSchema = z.object({ text: z.string().trim().min(1).max(4_000) });
export const screenShareSchema = z.object({ enabled: z.boolean() });
