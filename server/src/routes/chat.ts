import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, requireOrg, sessionOnly } from '../auth.js';
import { CHAT_LIMITS, type FileMeta, type LiveChatService } from '../chat/service.js';
import type { AppEnv, Deps } from '../deps.js';
import { ApiError } from '../errors.js';
import { readJson } from '../http.js';
import { iso } from '../services/sync.js';

const id = z.string().min(1).max(200);
const deviceId = z.string().min(1).max(100);
const title = z.string().trim().min(1).max(CHAT_LIMITS.maxTitleLength);
const people = z.array(id).max(CHAT_LIMITS.maxParticipants);
const text = z.string().trim().min(1).max(CHAT_LIMITS.maxTextLength);
const Host = z.object({ deviceId, hostEpoch: z.coerce.number().int().positive() });
const Device = z.object({ deviceId, canHost: z.boolean().default(false) });

const CreateRoom = z.object({
  meetingId: id,
  title,
  deviceId,
  inviteeUserIds: people.default([]),
  withCode: z.boolean().default(false),
  occurrence: z.object({ icalUid: z.string().min(1).max(1000), recurrenceStartUtc: iso }).nullable().default(null),
});
const Code = z
  .string()
  .max(20)
  .transform((s) => s.replace(/\s/g, ''));
const SendMessage = z
  .object({
    clientId: z.string().min(1).max(100),
    text: z.string().max(CHAT_LIMITS.maxTextLength).default(''),
    replyToId: id.nullable().default(null),
    mentions: people.default([]),
    attachmentIds: z.array(id).max(CHAT_LIMITS.maxFilesPerMessage).default([]),
  })
  .refine((m) => m.text.trim() !== '' || m.attachmentIds.length > 0, 'text or a file is required');
const Note = z.object({ text, messageId: id.nullable().default(null), keepAttachments: z.boolean().default(false) });
const TaskInput = Note.extend({ assigneeUserId: id.nullable().default(null), dueAt: iso.nullable().default(null) });
const SavedPatch = z.object({ baseVersion: z.number().int().positive(), text: text.optional(), done: z.boolean().optional(), assigneeUserId: id.nullable().optional(), dueAt: iso.nullable().optional() });
const seq = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const MessageQuery = z
  .object({ after: seq.optional(), before: seq.optional(), limit: z.coerce.number().int().min(1).max(200).default(100) })
  .refine((q) => q.after === undefined || q.before === undefined, 'after or before, not both');

const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');
/** One emoji in its canonical form; a bare "❤" gets its emoji variation selector. */
function parseEmoji(raw: string): string {
  const e = [raw, `${raw}\uFE0F`].find((x) => EMOJI.test(x));
  if (!e) throw new ApiError(422, 'invalid_emoji');
  return e;
}

type BodyReader = ReadableStreamDefaultReader<Uint8Array> | undefined;
const MAX_DISCARD_BYTES = 64 * 1024 * 1024;

/** Live meeting chat: signed-in team members only, never tokens. Nothing here is logged or audited. */
export function chatRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const chat = (): LiveChatService => deps.chat!;

  app.use('/v1/chat/*', authenticate(deps), sessionOnly, requireOrg(deps), async (c, next) => {
    if (!deps.chat?.enabled) throw new ApiError(501, 'live_chat_disabled');
    c.header('cache-control', 'no-store');
    await next();
  });

  // ---- rooms ----
  app.post('/v1/chat/rooms', async (c) => {
    const { room, created } = await chat().createRoom(c.get('ctx'), await readJson(c, CreateRoom));
    return c.json({ room }, created ? 201 : 200);
  });
  app.get('/v1/chat/rooms', async (c) => c.json(await chat().listRooms(c.get('ctx'))));
  app.get('/v1/chat/rooms/:id', async (c) => c.json({ room: await chat().getRoom(c.get('ctx'), c.req.param('id')) }));
  app.patch('/v1/chat/rooms/:id', async (c) => {
    const input = await readJson(c, Host.extend({ title }));
    return c.json({ room: await chat().rename(c.get('ctx'), c.req.param('id'), input, input.title) });
  });
  app.post('/v1/chat/rooms/:id/invitees', async (c) => {
    const input = await readJson(c, Host.extend({ userIds: people.min(1) }));
    return c.json({ room: await chat().invite(c.get('ctx'), c.req.param('id'), input, input.userIds) });
  });
  app.post('/v1/chat/rooms/:id/code', async (c) => c.json({ room: await chat().createCode(c.get('ctx'), c.req.param('id'), await readJson(c, Host)) }));

  // ---- joining and presence ----
  app.post('/v1/chat/join', async (c) => {
    const input = await readJson(c, Device.extend({ code: Code }));
    return c.json({ room: await chat().joinByCode(c.get('ctx'), input.code, input.deviceId, input.canHost) });
  });
  app.post('/v1/chat/rooms/:id/join', async (c) => {
    const input = await readJson(c, Device);
    return c.json({ room: await chat().join(c.get('ctx'), c.req.param('id'), input.deviceId, input.canHost) });
  });
  app.post('/v1/chat/rooms/:id/heartbeat', async (c) =>
    c.json(await chat().heartbeat(c.get('ctx'), c.req.param('id'), await readJson(c, Device.extend({ hostEpoch: z.number().int().positive().optional() })))),
  );
  app.post('/v1/chat/rooms/:id/leave', async (c) => {
    const input = await readJson(c, z.object({ deviceId, allDevices: z.boolean().default(false) }));
    return c.json(await chat().leave(c.get('ctx'), c.req.param('id'), input.deviceId, input.allDevices));
  });
  app.delete('/v1/chat/rooms/:id/participants/:userId', async (c) => {
    const host = Host.safeParse({ deviceId: c.req.query('deviceId'), hostEpoch: c.req.query('hostEpoch') });
    if (!host.success) throw new ApiError(400, 'invalid_query');
    return c.json({ room: await chat().removeParticipant(c.get('ctx'), c.req.param('id'), host.data, c.req.param('userId')) });
  });

  // ---- recording and host role ----
  app.post('/v1/chat/rooms/:id/recording', async (c) => {
    const input = await readJson(c, Host.extend({ recording: z.enum(['recording', 'paused']) }));
    return c.json({ room: await chat().setRecording(c.get('ctx'), c.req.param('id'), input, input.recording) });
  });
  app.post('/v1/chat/rooms/:id/stop', async (c) => c.json(await chat().stop(c.get('ctx'), c.req.param('id'), await readJson(c, Host))));
  app.post('/v1/chat/rooms/:id/host/claim', async (c) => {
    const input = await readJson(c, z.object({ deviceId, micConfirmed: z.boolean().default(false) }));
    return c.json(await chat().claimHost(c.get('ctx'), c.req.param('id'), input.deviceId, input.micConfirmed));
  });
  app.post('/v1/chat/rooms/:id/host/decline', async (c) => c.json(await chat().declineHost(c.get('ctx'), c.req.param('id'))));
  app.post('/v1/chat/rooms/:id/host/transfer', async (c) => {
    const input = await readJson(c, Host.extend({ userId: id }));
    return c.json({ room: await chat().transferHost(c.get('ctx'), c.req.param('id'), input, input.userId) });
  });
  app.post('/v1/chat/rooms/:id/host/request', async (c) => c.json(await chat().requestHost(c.get('ctx'), c.req.param('id'))));

  // ---- messages ----
  app.get('/v1/chat/rooms/:id/messages', async (c) => {
    const q = MessageQuery.safeParse({ after: c.req.query('after'), before: c.req.query('before'), limit: c.req.query('limit') });
    if (!q.success) throw new ApiError(400, 'invalid_query');
    return c.json(await chat().listMessages(c.get('ctx'), c.req.param('id'), q.data));
  });
  app.post('/v1/chat/rooms/:id/messages', async (c) => {
    const { message, created } = await chat().sendMessage(c.get('ctx'), c.req.param('id'), await readJson(c, SendMessage));
    return c.json({ message }, created ? 201 : 200);
  });
  app.delete('/v1/chat/rooms/:id/messages/:messageId', async (c) => c.json(await chat().deleteMessage(c.get('ctx'), c.req.param('id'), c.req.param('messageId'))));
  app.on(['PUT', 'DELETE'], '/v1/chat/rooms/:id/messages/:messageId/reactions/:emoji', async (c) =>
    c.json(await chat().react(c.get('ctx'), c.req.param('id')!, c.req.param('messageId')!, parseEmoji(c.req.param('emoji')!), c.req.method === 'PUT')),
  );
  app.post('/v1/chat/rooms/:id/read', async (c) => {
    const input = await readJson(c, z.object({ seq: z.number().int().min(0) }));
    return c.json(await chat().markRead(c.get('ctx'), c.req.param('id'), input.seq));
  });

  // ---- files ----
  app.post('/v1/chat/rooms/:id/attachments', async (c) => {
    const ctx = c.get('ctx');
    const body = c.req.raw.body?.getReader();
    try {
      const name = fileName(c.req.header('x-mb-file-name'));
      if (Number(c.req.header('content-length') ?? 0) > CHAT_LIMITS.maxFileBytes) throw new ApiError(413, 'file_too_large');
      await chat().assertCanUpload(ctx, c.req.param('id'));
      const data = await readCapped(body, CHAT_LIMITS.maxFileBytes);
      if (!data.length) throw new ApiError(422, 'empty_file');
      return c.json(await chat().addAttachment(ctx, c.req.param('id'), describeFile(name, c.req.header('content-type'), data), data), 201);
    } catch (e) {
      await discardBody(body);
      throw e;
    }
  });
  app.get('/v1/chat/attachments/:id/content', async (c) => {
    const { meta, data } = await chat().readAttachment(c.get('ctx'), c.req.param('id'));
    c.header('content-type', meta.kind === 'image' ? meta.mimeType : 'application/octet-stream');
    c.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(meta.name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`);
    c.header('x-content-type-options', 'nosniff');
    c.header('content-security-policy', "default-src 'none'; sandbox");
    return c.body(new Uint8Array(data));
  });

  // ---- saved items ----
  app.post('/v1/chat/rooms/:id/pins', async (c) => {
    const { item, created } = await chat().pin(c.get('ctx'), c.req.param('id'), (await readJson(c, z.object({ messageId: id }))).messageId);
    return c.json({ item }, created ? 201 : 200);
  });
  app.post('/v1/chat/rooms/:id/notes', async (c) => c.json(await chat().addSaved(c.get('ctx'), c.req.param('id'), { kind: 'note', ...(await readJson(c, Note)) }), 201));
  app.post('/v1/chat/rooms/:id/tasks', async (c) => c.json(await chat().addSaved(c.get('ctx'), c.req.param('id'), { kind: 'task', ...(await readJson(c, TaskInput)) }), 201));
  app.get('/v1/chat/saved', async (c) => c.json(await chat().listSaved(c.get('ctx'), { roomId: c.req.query('roomId') || undefined, meetingId: c.req.query('meetingId') || undefined })));
  app.patch('/v1/chat/saved/:id', async (c) => c.json(await chat().patchSaved(c.get('ctx'), c.req.param('id'), await readJson(c, SavedPatch))));
  app.delete('/v1/chat/saved/:id', async (c) => c.json(await chat().deleteSaved(c.get('ctx'), c.req.param('id'))));

  return app;
}

/** The limit counts bytes that arrive, whatever Content-Length said. */
async function readCapped(body: BodyReader, max: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (body) {
    const { value, done } = await body.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) throw new ApiError(413, 'file_too_large');
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Answering before the body is in resets the connection, and the client never sees why it was refused. */
async function discardBody(body: BodyReader): Promise<void> {
  try {
    for (let size = 0; body && size <= MAX_DISCARD_BYTES; ) {
      const { value, done } = await body.read();
      if (done) return;
      size += value.byteLength;
    }
    await body?.cancel();
  } catch {
    // the client is gone
  }
}

function fileName(header: string | undefined): string {
  let name = '';
  try {
    name = decodeURIComponent(header ?? '');
  } catch {
    // not percent-encoded: refused below
  }
  // A bare name: no path, no control or direction-override characters that could disguise the extension.
  if (!name.trim() || name.length > 255 || name === '.' || name === '..' || /[/\\\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name)) throw new ApiError(422, 'invalid_file_name');
  return name;
}

/** Only real image bytes are served as an image; the client's Content-Type alone is never trusted. */
function describeFile(name: string, contentType: string | undefined, data: Buffer): FileMeta {
  const image = sniffImage(data);
  if (image) return { name, mimeType: image, kind: 'image' };
  const mime = contentType?.split(';')[0]!.trim().toLowerCase() ?? '';
  return { name, mimeType: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) && mime.length <= 100 && !mime.startsWith('image/') ? mime : 'application/octet-stream', kind: 'file' };
}

function sniffImage(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(b.toString('latin1', 8, 12))) return 'image/heic';
  return null;
}
