import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { describe, expect, it } from 'vitest';
import { CHAT_LIMITS } from '../src/chat/service.js';
import { chatTeam, PNG, ROOM_TABLES, call, count, create, dev, download, drain, h, host, join, lea, max, next, nico, ok, org, pass, refused, send, stream, tom, upload, uploaded } from './chatFixture.js';
import { type TestUser } from './harness.js';

describe('live chat', () => {
  chatTeam();

  describe('messages', () => {
    it('reaches several devices, repeats safely, and carries replies, mentions, reactions and unread', async () => {
      const room = await create();
      await join(max, room.id);
      await join(max, room.id, false, 'phone-Max');
      const [mac, phone, me] = [await stream(max), await stream(max), await stream(nico)];
      const body = { clientId: 'c-1', text: 'Hi @Max https://intern.example', mentions: [max.id] };
      const first = await call(nico, 'POST', `/rooms/${room.id}/messages`, body);
      const second = await call(nico, 'POST', `/rooms/${room.id}/messages`, body);
      expect([first.status, second.status, second.json.message.id]).toEqual([201, 200, first.json.message.id]);
      for (const s of [mac, phone]) expect((await next(s, 'chat.message.created')).message).toMatchObject({ text: body.text, mentions: [max.id], clientId: null });
      expect((await next(me, 'chat.message.created')).message.clientId).toBe('c-1');
      expect(await drain(mac)).toEqual([]);
      const id = first.json.message.id;
      expect((await ok(max, 'GET', `/rooms/${room.id}`)).room.member.unread).toEqual({ count: 1, mentions: 1 });

      const reply = await send(max, room.id, 'ok', { replyToId: id });
      expect(reply.replyTo).toMatchObject({ available: true, messageId: id, author: { name: 'Nico' } });
      expect(await ok(max, 'POST', `/rooms/${room.id}/read`, { seq: reply.seq })).toEqual({ lastReadSeq: reply.seq, unread: { count: 0, mentions: 0 } });
      expect((await next(phone, 'chat.read')).lastReadSeq).toBe(reply.seq);
      expect((await ok(max, 'POST', `/rooms/${room.id}/read`, { seq: 0 })).lastReadSeq).toBe(reply.seq);
      expect((await drain(me)).some((e) => e.event === 'chat.read')).toBe(false);

      const heart = `/rooms/${room.id}/messages/${id}/reactions/${encodeURIComponent('❤')}`;
      await ok(max, 'PUT', heart);
      expect((await ok(nico, 'PUT', heart)).message.reactions).toEqual([{ emoji: '❤️', userIds: [max.id, nico.id] }]);
      expect((await ok(max, 'DELETE', heart)).message.reactions).toEqual([{ emoji: '❤️', userIds: [nico.id] }]);
      expect(await refused(max, 'PUT', `/rooms/${room.id}/messages/${id}/reactions/abc`)).toBe('422 invalid_emoji');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'x', text: 'y', mentions: [lea.id] })).toBe('422 mention_not_participant');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'x', text: ' ' })).toBe('400 invalid_request');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'x', text: 'y'.repeat(CHAT_LIMITS.maxTextLength + 1) })).toBe('400 invalid_request');
    });

    it('pages both ways and slows down a flood', async () => {
      const room = await create();
      for (let i = 1; i <= 20; i++) await send(nico, room.id, `m${i}`);
      const flood = await call(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'f', text: 'zu viel' });
      expect(flood).toMatchObject({ status: 429, json: { error: 'too_many_messages', retryAfterMs: 10_000 } });
      const newest = await ok(nico, 'GET', `/rooms/${room.id}/messages?limit=5`);
      expect([newest.messages.map((m: any) => m.text), newest.hasMore]).toEqual([['m16', 'm17', 'm18', 'm19', 'm20'], true]);
      const older = await ok(nico, 'GET', `/rooms/${room.id}/messages?limit=15&before=${newest.messages[0].seq}`);
      expect([older.messages[0].text, older.messages.length, older.hasMore]).toEqual(['m1', 15, false]);
      const after = await ok(nico, 'GET', `/rooms/${room.id}/messages?after=${newest.messages[3].seq}`);
      expect(after.messages.map((m: any) => m.text)).toEqual(['m20']);
      expect(await refused(nico, 'GET', `/rooms/${room.id}/messages?after=1&before=2`)).toBe('400 invalid_query');
    });

    it('keeps order and count when many people write at once', async () => {
      const room = await create();
      await join(max, room.id);
      await join(lea, room.id);
      const s = await stream(lea);
      await Promise.all([nico, max, lea].flatMap((u) => Array.from({ length: 10 }, (_, i) => send(u, room.id, `${u.name}${i}`))));
      const list = (await ok(lea, 'GET', `/rooms/${room.id}/messages`)).messages;
      expect(list).toHaveLength(30);
      expect(new Set(list.map((m: any) => m.seq)).size).toBe(30);
      const events = (await drain(s)).filter((e) => e.event === 'chat.message.created');
      expect(events.map((e) => e.data.message.id)).toEqual(list.map((m: any) => m.id));
      expect(events.map((e) => e.data.rev)).toEqual([...events.map((e) => e.data.rev)].sort((a, b) => a - b));
    });

    it('is deleted by its author or the host, with pin and files', async () => {
      const room = await create();
      await join(max, room.id);
      const file = await uploaded(nico, room.id);
      const m = await send(nico, room.id, 'weg', { attachmentIds: [file.id] });
      const pin = (await ok(max, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id })).item;
      expect(await refused(max, 'DELETE', `/rooms/${room.id}/messages/${m.id}`)).toBe('403 not_allowed');
      const s = await stream(max);
      await ok(nico, 'DELETE', `/rooms/${room.id}/messages/${m.id}`);
      expect((await next(s, 'chat.message.deleted')).messageId).toBe(m.id);
      expect((await next(s, 'chat.saved.deleted')).itemId).toBe(pin.id);
      expect((await download(max, file.id)).status).toBe(404);
      for (const t of ['chat_messages', 'chat_attachments', 'chat_saved_items']) expect(await count(t), t).toBe(0);
      const byMax = await send(max, room.id, 'auch weg');
      await ok(nico, 'DELETE', `/rooms/${room.id}/messages/${byMax.id}`);
    });
  });

  describe('files', () => {
    it('stores ciphertext, serves the bytes back, and trusts bytes over the declared type', async () => {
      const room = await create();
      await join(max, room.id);
      const res = await upload(nico, room.id, PNG, 'Angebot "Ü".png');
      expect(res.status).toBe(201);
      const { attachment } = (await res.json()) as any;
      expect(attachment).toMatchObject({ name: 'Angebot "Ü".png', mimeType: 'image/png', kind: 'image', sizeBytes: PNG.length });
      expect((await download(max, attachment.id)).status).toBe(404); // not sent yet
      await send(nico, room.id, '', { attachmentIds: [attachment.id] });
      const got = await download(max, attachment.id);
      expect(Buffer.from(await got.arrayBuffer()).equals(PNG)).toBe(true);
      expect(Object.fromEntries(got.headers)).toMatchObject({ 'content-type': 'image/png', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename*=UTF-8''Angebot%20%22%C3%9C%22.png` });
      const stored = await h.db.transaction(async (c) => (await c.query('SELECT data_enc, meta_enc FROM chat_attachments')).rows[0]!);
      expect(Buffer.from(stored.data_enc as Uint8Array).includes('pixels-of-a-secret')).toBe(false);
      expect(Buffer.from(stored.meta_enc as Uint8Array).includes('Angebot')).toBe(false);

      const fake = (await (await upload(nico, room.id, Buffer.from('<script>'), 'x.png', 'image/png')).json()) as any;
      expect(fake.attachment).toMatchObject({ kind: 'file', mimeType: 'application/octet-stream' });
      const html = (await (await upload(nico, room.id, Buffer.from('<h1>'), 'x.html', 'text/html')).json()) as any;
      await send(nico, room.id, '', { attachmentIds: [html.attachment.id] });
      expect((await download(max, html.attachment.id)).headers.get('content-type')).toBe('application/octet-stream');
      expect(await refused(max, 'POST', `/rooms/${room.id}/messages`, { clientId: 'c', text: '', attachmentIds: [fake.attachment.id] })).toBe('422 attachment_not_found');
    });

    it('enforces the limits on what really arrives', async () => {
      const room = await create();
      const status = async (r: Response) => `${r.status} ${((await r.json()) as any).error ?? 'ok'}`;
      expect(await status(await upload(nico, room.id, Buffer.alloc(CHAT_LIMITS.maxFileBytes)))).toBe('201 ok');
      expect(await status(await upload(nico, room.id, Buffer.alloc(CHAT_LIMITS.maxFileBytes + 1), 'x', 'a/b', { 'content-length': '5' }))).toBe('413 file_too_large');
      expect(await status(await upload(nico, room.id, Buffer.from('x'), 'x', 'a/b', { 'content-length': String(CHAT_LIMITS.maxFileBytes + 1) }))).toBe('413 file_too_large');
      expect(await status(await upload(nico, room.id, Buffer.alloc(0)))).toBe('422 empty_file');
      for (const name of ['../x', 'a/b', '', 'a\u0000b', 'exe\u202Egnp.x', '..']) expect(await status(await upload(nico, room.id, PNG, name)), JSON.stringify(name)).toBe('422 invalid_file_name');
      expect(await status(await upload(tom, room.id, PNG))).toBe('404 not_found');
      await h.db.transaction((c) => c.query(`UPDATE chat_attachments SET size_bytes = $1`, [CHAT_LIMITS.maxRoomFileBytes]));
      expect(await status(await upload(nico, room.id, PNG))).toBe('413 room_storage_full');
      const ids = Array.from({ length: 11 }, () => 'x');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'c', text: 'x', attachmentIds: ids })).toBe('400 invalid_request');
    });

    it('tells the client over a real socket why an upload was refused, instead of cutting the line', async () => {
      const room = await create();
      const server = serve({ fetch: h.app.fetch, port: 0, hostname: '127.0.0.1' });
      await new Promise((r) => server.once('listening', r));
      const send = (size: number, chunked: boolean, name = 'x') => {
        const part = new Uint8Array(1024 * 1024);
        const stream = new ReadableStream({
          start(c) {
            for (let left = size; left > 0; left -= part.length) c.enqueue(part.subarray(0, Math.min(left, part.length)));
            c.close();
          },
        });
        return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/chat/rooms/${room.id}/attachments`, {
          method: 'POST',
          headers: { authorization: `Bearer session:${nico.id}`, 'x-mb-org': org, 'x-mb-file-name': name, connection: 'close' },
          body: chunked ? stream : new Uint8Array(size),
          duplex: 'half',
        } as RequestInit).then(async (r) => `${r.status} ${((await r.json()) as any).error}`);
      };
      try {
        for (const chunked of [false, true, false, true]) expect(await send(20 * 1024 * 1024, chunked)).toBe('413 file_too_large');
        for (const chunked of [false, true]) expect(await send(CHAT_LIMITS.maxFileBytes, chunked, '..')).toBe('422 invalid_file_name');
      } finally {
        await new Promise((r) => server.close(r));
      }
    });

    it('drops an upload nobody sent after ten minutes', async () => {
      const room = await create();
      await uploaded(nico, room.id);
      const sent = await uploaded(nico, room.id);
      await send(nico, room.id, 'x', { attachmentIds: [sent.id] });
      await pass(10 * 60_000 + 10_000, room.id, [[nico, { hostEpoch: 1 }]]);
      expect(await count('chat_attachments')).toBe(1);
    });
  });

  describe('saved items', () => {
    it('outlive the meeting for the original participants only, files included', async () => {
      const room = await create({ inviteeUserIds: [max.id, lea.id], withCode: true });
      await join(max, room.id);
      const [kept, dropped] = [await uploaded(max, room.id, PNG, 'behalten.png'), await uploaded(max, room.id, PNG, 'weg.png')];
      const m = await send(max, room.id, 'Untergrenze 40k', { attachmentIds: [kept.id] });
      await send(max, room.id, 'flüchtig', { attachmentIds: [dropped.id] });
      const pin = await call(nico, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id });
      expect([pin.status, (await call(max, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id })).status]).toEqual([201, 200]);
      expect((await ok(max, 'GET', `/rooms/${room.id}/messages`)).messages[0].pinnedItemId).toBe(pin.json.item.id);
      h.advance(1);
      const task = (await ok(nico, 'POST', `/rooms/${room.id}/tasks`, { text: 'Angebot schicken', messageId: m.id, assigneeUserId: max.id, dueAt: '2026-12-17T09:00:00+01:00' })).item;
      expect(task.task).toEqual({ done: false, assignee: { userId: max.id, name: 'Max' }, dueAt: '2026-12-17T08:00:00.000Z' });
      expect(await refused(nico, 'POST', `/rooms/${room.id}/tasks`, { text: 'x', messageId: m.id, assigneeUserId: lea.id })).toBe('422 assignee_not_eligible');
      h.advance(1);
      await join(lea, room.id);
      const note = (await ok(max, 'POST', `/rooms/${room.id}/notes`, { text: 'Alle drei' })).item;
      const s = await stream(max);
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect((await next(s, 'chat.room.ended')).savedItems).toBe(3);

      const saved = async (u: TestUser) => (await ok(u, 'GET', `/saved?meetingId=${room.meetingId}`)).items.map((i: any) => i.kind);
      expect(await saved(nico)).toEqual(['pin', 'task', 'note']);
      expect(await saved(max)).toEqual(['pin', 'task', 'note']);
      expect(await saved(lea)).toEqual(['note']);
      expect(await saved(tom)).toEqual([]);
      const all = await ok(max, 'GET', '/saved');
      expect(all.items[0]).toMatchObject({ text: 'Untergrenze 40k', source: { author: { name: 'Max' } }, attachments: [{ id: kept.id, name: 'behalten.png' }] });
      expect(all.rooms).toMatchObject([{ id: room.id, title: 'Kundenstrategie', endedAt: h.now().toISOString() }]);
      expect((await download(nico, kept.id)).status).toBe(200);
      for (const [u, id] of [[lea, kept.id], [tom, kept.id], [nico, dropped.id]] as const) expect((await download(u, id)).status).toBe(404);
      for (const t of ['chat_messages', 'chat_reactions', 'chat_devices', 'chat_room_users']) expect(await count(t), t).toBe(0);
      expect(await count('chat_attachments')).toBe(1);
      expect(await count('chat_rooms', 'code_enc IS NOT NULL OR code_mac IS NOT NULL OR host_user_id IS NOT NULL')).toBe(0);

      // Editing and deleting after the meeting.
      const patched = await ok(max, 'PATCH', `/saved/${task.id}`, { baseVersion: 1, done: true });
      expect(patched.item).toMatchObject({ version: 2, task: { done: true, dueAt: '2026-12-17T08:00:00.000Z' }, text: 'Angebot schicken' });
      expect(await call(nico, 'PATCH', `/saved/${task.id}`, { baseVersion: 1, text: 'alt' })).toMatchObject({ status: 409, json: { error: 'version_conflict', item: { version: 2 } } });
      expect(await refused(nico, 'PATCH', `/saved/${note.id}`, { baseVersion: 1, text: 'x' })).toBe('403 not_allowed');
      expect(await refused(nico, 'PATCH', `/saved/${pin.json.item.id}`, { baseVersion: 1, text: 'x' })).toBe('422 pin_is_immutable');
      expect(await refused(lea, 'DELETE', `/saved/${task.id}`)).toBe('404 not_found');
      expect(await refused(lea, 'DELETE', `/saved/${note.id}`)).toBe('403 not_allowed');
      await ok(max, 'DELETE', `/saved/${pin.json.item.id}`);
      expect(await count('chat_attachments')).toBe(0);
      await ok(nico, 'DELETE', `/saved/${task.id}`);
      await ok(max, 'DELETE', `/saved/${note.id}`);
      for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
    });

    it('a note keeps files only when asked to, and unpinning keeps the message’s own', async () => {
      const room = await create();
      const file = await uploaded(nico, room.id);
      const m = await send(nico, room.id, 'x', { attachmentIds: [file.id] });
      const pin = (await ok(nico, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id })).item;
      await ok(nico, 'DELETE', `/saved/${pin.id}`);
      expect((await download(nico, file.id)).status).toBe(200);
      expect((await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'ohne', messageId: m.id })).item.attachments).toEqual([]);
      expect((await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'mit', messageId: m.id, keepAttachments: true })).item.attachments).toHaveLength(1);
      await ok(nico, 'DELETE', `/rooms/${room.id}/messages/${m.id}`);
      expect((await download(nico, file.id)).status).toBe(200);
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect((await download(nico, file.id)).status).toBe(200);
    });

    it('while the room is open, someone who left cannot read them', async () => {
      const room = await create();
      await join(max, room.id);
      const note = (await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'n' })).item;
      await ok(max, 'POST', `/rooms/${room.id}/leave`, { deviceId: dev(max) });
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
      expect(await refused(max, 'PATCH', `/saved/${note.id}`, { baseVersion: 1, text: 'x' })).toBe('404 not_found');
    });
  });
});
