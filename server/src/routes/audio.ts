import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { canWrite } from '../access.js';
import { authenticate, requireOrg, requireScope } from '../auth.js';
import { audioObjectKey, presignS3 } from '../audio/s3.js';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError } from '../errors.js';
import { readJson } from '../http.js';

const UPLOAD_TTL_S = 15 * 60;
const DOWNLOAD_TTL_S = 10 * 60;
const UploadInput = z.object({
  meetingId: z.string().min(1).max(200),
  contentType: z.string().regex(/^audio\/[a-z0-9.+-]+$/).default('audio/mp4'),
  ext: z.enum(['m4a', 'mp4', 'aac', 'wav', 'opus', 'webm']).default('m4a'),
});

/** Optional: only when S3/R2 is configured, and only for folders that opted into audio sync. */
export function audioRoutes(deps: Deps) {
  const { repo } = deps;
  const app = new Hono<AppEnv>();

  app.post('/v1/audio/presign-upload', authenticate(deps), requireOrg(deps), requireScope('meetings:write'), async (c) => {
    const s3 = deps.config.s3;
    if (!s3) throw new ApiError(501, 'audio_storage_disabled');
    const ctx = c.get('ctx');
    const input = await readJson(c, UploadInput);
    const meeting = await repo.getMeeting(ctx, input.meetingId);
    if (!meeting) throw new ApiError(404, 'not_found');
    if (!canWrite(await repo.meetingRole(ctx, meeting.id))) throw new ApiError(403, 'meeting_read_only');
    const folder = meeting.folderId ? await repo.getFolder(ctx, meeting.folderId) : null;
    if (!folder?.audioSyncEnabled) throw new ApiError(403, 'audio_sync_disabled_for_folder');

    const key = audioObjectKey({ retentionDays: folder.audioRetentionDays, orgId: ctx.orgId, meetingId: meeting.id, fileId: randomUUID(), ext: input.ext });
    const now = deps.now();
    const url = presignS3(s3, { method: 'PUT', key, expiresIn: UPLOAD_TTL_S, now });
    const updated = await repo.updateMeeting(ctx, meeting.id, null, { audioObjectKey: key });
    await repo.audit(ctx, 'audio.presign_upload', 'meeting', meeting.id, { key });
    return c.json({
      method: 'PUT',
      url,
      headers: { 'content-type': input.contentType },
      objectKey: key,
      expiresAt: new Date(now.getTime() + UPLOAD_TTL_S * 1000).toISOString(),
      meetingVersion: updated?.version ?? meeting.version,
    });
  });

  app.get('/v1/audio/:meetingId/presign-download', authenticate(deps), requireOrg(deps), requireScope('meetings:read'), async (c) => {
    const s3 = deps.config.s3;
    if (!s3) throw new ApiError(501, 'audio_storage_disabled');
    const meeting = await repo.getMeeting(c.get('ctx'), c.req.param('meetingId'));
    if (!meeting) throw new ApiError(404, 'not_found');
    if (!meeting.audioObjectKey) throw new ApiError(404, 'no_audio');
    const now = deps.now();
    return c.json({
      method: 'GET',
      url: presignS3(s3, { method: 'GET', key: meeting.audioObjectKey, expiresIn: DOWNLOAD_TTL_S, now }),
      expiresAt: new Date(now.getTime() + DOWNLOAD_TTL_S * 1000).toISOString(),
    });
  });

  return app;
}
