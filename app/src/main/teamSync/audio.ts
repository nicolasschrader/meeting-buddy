import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { TeamResult, TeamServerInfo } from '../../shared/types'
import { TeamHttpError, type TeamClient } from './client'

/** the kinds server/src/routes/audio.ts accepts, as a content type */
const AUDIO_TYPES: Record<string, string> = { m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', opus: 'audio/opus', webm: 'audio/webm' }

/**
 * A meeting's recording to the team server's bucket (S3/R2) through a presigned PUT. Only when the server has
 * storage (features.audioStorage), the meeting is shared and its team folder opted into audio sync: anything else
 * is refused here, before any request.
 */
export async function uploadAudio(o: { client: TeamClient; info: TeamServerInfo | null; wireMeetingId: string; shared: boolean; audioSyncEnabled: boolean
  file: string | null; read?: (file: string) => Promise<Uint8Array> }): Promise<TeamResult<{ objectKey: string; meetingVersion: number }>> {
  if (!o.info?.features.audioStorage) return { ok: false, error: 'audio_storage_disabled' }
  if (!o.shared) return { ok: false, error: 'meeting_private' }
  if (!o.audioSyncEnabled) return { ok: false, error: 'audio_sync_disabled_for_folder' }
  if (!o.file) return { ok: false, error: 'no_audio' }
  const ext = extname(o.file).slice(1).toLowerCase(), contentType = AUDIO_TYPES[ext]
  if (!contentType) return { ok: false, error: 'unsupported_audio' }
  try {
    const bytes = await (o.read ?? readFile)(o.file)
    const p = await o.client.presignUpload({ meetingId: o.wireMeetingId, contentType, ext })
    await o.client.putObject(p.url, p.headers, bytes)
    return { ok: true, value: { objectKey: p.objectKey, meetingVersion: p.meetingVersion } }
  } catch (e) { return { ok: false, error: e instanceof TeamHttpError ? e.code : 'failed' } }
}

/** the recording back from the bucket, through a presigned GET */
export async function downloadAudio(client: TeamClient, wireMeetingId: string): Promise<TeamResult<Uint8Array>> {
  try {
    const p = await client.presignDownload(wireMeetingId)
    return { ok: true, value: await client.getObject(p.url) }
  } catch (e) { return { ok: false, error: e instanceof TeamHttpError ? e.code : 'failed' } }
}
