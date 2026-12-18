import type { FetchLike } from './llm.js';
import type { Activity, Artifact, SessionStatus } from './types.js';

export interface CallbackTarget {
  sessionId: string;
  meetingId: string;
  callbackUrl: string;
  callbackToken: string;
}

export interface EventPayload {
  sessionId: string;
  meetingId: string;
  status: SessionStatus;
  screenSharing: boolean;
  previewUrl: string | null;
  event: Activity;
}

export interface ArtifactPayload {
  sessionId: string;
  meetingId: string;
  artifactId: string;
  taskId: string;
  kind: Artifact['kind'];
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  contentBase64: string;
}

/** Posts to `<callbackUrl>/events` and `<callbackUrl>/artifacts` with `Bearer <callbackToken>`. Never throws. */
export class CallbackClient {
  private readonly base: string;

  constructor(
    private readonly target: CallbackTarget,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly retries = 2,
  ) {
    this.base = target.callbackUrl.replace(/\/+$/, '');
  }

  postEvent(payload: Omit<EventPayload, 'sessionId' | 'meetingId'>): Promise<boolean> {
    return this.post('/events', { sessionId: this.target.sessionId, meetingId: this.target.meetingId, ...payload });
  }

  uploadArtifact(artifact: Artifact): Promise<boolean> {
    const payload: ArtifactPayload = {
      sessionId: this.target.sessionId,
      meetingId: this.target.meetingId,
      artifactId: artifact.id,
      taskId: artifact.taskId,
      kind: artifact.kind,
      title: artifact.title,
      filename: artifact.filename,
      mimeType: artifact.mimeType,
      sizeBytes: artifact.sizeBytes,
      createdAt: artifact.createdAt,
      contentBase64: artifact.content.toString('base64'),
    };
    return this.post('/artifacts', payload);
  }

  private async post(path: string, body: unknown): Promise<boolean> {
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        const res = await this.fetchImpl(`${this.base}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.target.callbackToken}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) return true;
        // 4xx other than 429 will not get better on retry.
        if (res.status < 500 && res.status !== 429) {
          console.warn(`[callback] ${path} rejected with ${res.status}`);
          return false;
        }
      } catch (err) {
        if (attempt === this.retries) console.warn(`[callback] ${path} failed: ${(err as Error).message}`);
      }
      if (attempt < this.retries) await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
    }
    return false;
  }
}
