import { describe, expect, it } from 'vitest';
import { open, parseChatKeys, seal } from '../src/chat/crypto.js';
import { chatTeam, ENV, KEY, ROOM_TABLES, call, count, create, dev, download, drain, h, host, join, lea, max, next, nico, ok, org, pass, refused, send, stream, texts, tom, uploaded } from './chatFixture.js';
import { harness, type TestUser } from './harness.js';

describe('live chat', () => {
  chatTeam();

  describe('switch and keys', () => {
    it('is off by default, and fails closed with a missing or malformed key', async () => {
      const envs: Array<Record<string, string>> = [{}, { MB_CHAT_KEYS: KEY }, { MB_LIVE_CHAT: 'true' }, { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: 'k1:tooshort' }, { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `${KEY},broken` }];
      for (const env of envs) {
        const off = await harness('postgres', { env });
        const ana = await off.user('Ana');
        const o = await off.team(ana);
        const info = await off.call('GET', '/v1/server/info');
        expect(info.json).toMatchObject({ features: { liveChat: false }, liveChat: null });
        for (const [m, p] of [['GET', '/v1/chat/rooms'], ['POST', '/v1/chat/rooms'], ['POST', '/v1/chat/join'], ['GET', '/v1/chat/saved']] as const) {
          const r = await off.call(m, p, { as: ana, org: o, body: m === 'POST' ? {} : undefined });
          expect([r.status, r.json.error]).toEqual([501, 'live_chat_disabled']);
        }
        await off.close();
      }
    });

    it('announces timing and limits when on', async () => {
      const info = (await h.call('GET', '/v1/server/info')).json;
      expect(info.features.liveChat).toBe(true);
      expect(info.liveChat).toMatchObject({ apiVersion: 1, timing: { heartbeatMs: 15_000, disconnectGraceMs: 60_000, frozenMs: 300_000 }, limits: { maxFileBytes: 10_485_760 } });
    });

    it('binds ciphertext to its place and rejects tampering', () => {
      const [k] = parseChatKeys(KEY)!;
      const sealed = seal(k!.key, 'room|a', 'hello');
      expect(open(k!.key, 'room|a', sealed).toString()).toBe('hello');
      expect(() => open(k!.key, 'room|b', sealed)).toThrow();
      sealed[sealed.length - 1]! ^= 1;
      expect(() => open(k!.key, 'room|a', sealed)).toThrow();
      expect(seal(k!.key, 'x', 'hello').equals(seal(k!.key, 'x', 'hello'))).toBe(false);
    });
  });

  describe('who gets in', () => {
    it('creates no room without an invitee or a code, and only invites team members', async () => {
      const body = { meetingId: 'm', title: 'T', deviceId: dev(nico) };
      expect(await refused(nico, 'POST', '/rooms', body)).toBe('422 room_not_needed');
      expect(await refused(nico, 'POST', '/rooms', { ...body, inviteeUserIds: [nico.id] })).toBe('422 room_not_needed');
      const stranger = await h.user('Stranger');
      expect(await refused(nico, 'POST', '/rooms', { ...body, inviteeUserIds: [stranger.id] })).toBe('422 invitee_not_member');
      expect(await count('chat_rooms')).toBe(0);
    });

    it('repeats a create safely and refuses a second room for the same meeting', async () => {
      const room = await create({ meetingId: 'm1' });
      const again = await call(nico, 'POST', '/rooms', { meetingId: 'm1', title: 'x', deviceId: dev(nico), inviteeUserIds: [max.id] });
      expect([again.status, again.json.room.id]).toEqual([200, room.id]);
      const byMax = await call(max, 'POST', '/rooms', { meetingId: 'm1', title: 'x', deviceId: dev(max), inviteeUserIds: [nico.id] });
      expect(byMax).toMatchObject({ status: 409, json: { error: 'room_exists', roomId: room.id } });
      const byTom = await call(tom, 'POST', '/rooms', { meetingId: 'm1', title: 'x', deviceId: dev(tom), inviteeUserIds: [nico.id] });
      expect(byTom.json).toEqual({ error: 'room_exists', message: 'room_exists' });
    });

    it('occurrence needs the caller’s own recording lease; a refusal leaves nothing behind and the retry without it works', async () => {
      const occurrence = { icalUid: 'evt@cal', recurrenceStartUtc: '2026-12-16T11:00:00+01:00' };
      const body = { meetingId: 'm1', title: 'T', deviceId: dev(nico), inviteeUserIds: [max.id], withCode: true, occurrence };
      const s = await stream(max);
      expect(await refused(nico, 'POST', '/rooms', body)).toBe('422 occurrence_not_shared');
      for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
      expect(await count('recording_leases')).toBe(0);
      expect(await drain(s)).toEqual([]);
      const retry = await call(nico, 'POST', '/rooms', { ...body, occurrence: null });
      expect([retry.status, retry.json.room.occurrence]).toEqual([201, null]);
      await ok(nico, 'POST', `/rooms/${retry.json.room.id}/stop`, host(nico));

      await h.call('POST', '/v1/leases/acquire', { as: max, org, body: occurrence });
      expect(await refused(nico, 'POST', '/rooms', body)).toBe('409 recording_lease_held');
      expect(await count('chat_rooms')).toBe(0);
      await h.call('POST', '/v1/leases/release', { as: max, org, body: occurrence });
      await h.call('POST', '/v1/leases/acquire', { as: nico, org, body: occurrence });
      expect((await ok(nico, 'POST', '/rooms', body)).room.occurrence).toEqual({ icalUid: 'evt@cal', recurrenceStartUtc: '2026-12-16T10:00:00.000Z' });
      // The plain identifier stays in the lease table alone.
      expect(JSON.stringify(await h.db.transaction(async (c) => (await c.query('SELECT * FROM chat_rooms')).rows)).includes('evt@cal')).toBe(false);
    });

    it('shows a room to invitees only, with the minimum before they join', async () => {
      const room = await create({ withCode: true });
      const seen = (await ok(max, 'GET', '/rooms')).rooms;
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ id: room.id, title: 'Kundenstrategie', host: { userId: nico.id, name: 'Nico' }, participantCount: 1, access: 'joinable', member: null });
      expect((await ok(tom, 'GET', '/rooms')).rooms).toEqual([]);
      expect(await refused(tom, 'GET', `/rooms/${room.id}`)).toBe('404 not_found');
      expect(await refused(tom, 'POST', `/rooms/${room.id}/join`, { deviceId: 'x' })).toBe('404 not_found');
      expect(await refused(max, 'GET', `/rooms/${room.id}/messages`)).toBe('403 join_required');
      const joined = await join(max, room.id);
      expect(joined.member).toMatchObject({ isHost: false, code: null, invitees: null, hostDeviceId: null });
      expect(joined.member.participants.map((p: any) => p.name)).toEqual(['Nico', 'Max']);
    });

    it('keeps tokens, signed-out callers and other teams out of every route and event', async () => {
      const room = await create({ withCode: true });
      const pat = (await h.call('POST', '/v1/tokens', { as: nico, org, body: { name: 'bot', scopes: ['meetings:read', 'meetings:write', 'tasks:read', 'tasks:write', 'time:read'] } })).json.token;
      const eve = await h.user('Eve');
      const other = await h.team(eve);
      const routes: Array<[string, string, unknown?]> = [
        ['GET', '/rooms'], ['GET', `/rooms/${room.id}`], ['GET', `/rooms/${room.id}/messages`], ['GET', '/saved'], ['POST', '/join', { code: room.member.code.code, deviceId: 'd' }],
        ['POST', `/rooms/${room.id}/messages`, { clientId: 'c', text: 'hi' }], ['POST', `/rooms/${room.id}/stop`, host(nico)], ['GET', '/attachments/x/content'],
      ];
      for (const [m, p, b] of routes) {
        expect(await refused(pat, m, p, b), p).toBe('403 session_required');
        expect(await refused('nonsense', m, p, b), p).toBe('401 unauthenticated');
        expect(await refused(eve, m, p, b), p).toBe('403 not_an_org_member');
      }
      expect((await call(eve, 'GET', '/rooms', undefined, other)).json.rooms).toEqual([]);
      expect(await refused(eve, 'GET', `/rooms/${room.id}`, undefined, other)).toBe('404 not_found');
      expect(await refused(eve, 'POST', `/rooms/${room.id}/stop`, host(nico), other)).toBe('404 not_found');
      expect(await refused(eve, 'POST', '/join', { code: room.member.code.code, deviceId: 'd' }, other)).toBe('404 invalid_code');

      const bot = await stream(pat, '?chat=1');
      const plain = await stream(nico, '');
      const optedIn = await stream(nico);
      await send(nico, room.id, 'Preisuntergrenze 40k');
      await next(optedIn, 'chat.message.created');
      expect(await drain(bot)).toEqual([]);
      expect(await drain(plain)).toEqual([]);
    });

    it('never puts chat content into sync, the agent API or the audit log', async () => {
      const room = await create();
      const m = await send(nico, room.id, 'GEHEIM-4711');
      await ok(nico, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id });
      await ok(nico, 'POST', `/rooms/${room.id}/tasks`, { text: 'GEHEIM-4711 task', messageId: m.id });
      await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'GEHEIM-4711 note' });
      for (const p of ['/v1/sync/pull', '/v1/tasks', '/v1/meetings', '/v1/timeline']) {
        const r = await h.call('GET', p, { as: nico, org });
        expect(r.status, p).toBe(200);
        expect(JSON.stringify(r.json), p).not.toContain('GEHEIM');
      }
      for (const t of ['sync_log', 'meetings', 'meeting_notes', 'meeting_tasks']) expect(await count(t), t).toBe(0);
      expect(await count('audit_log', `action LIKE '%chat%'`)).toBe(0);
    });
  });

  describe('code', () => {
    it('lets a team member in who was not invited, stays the same, and is shown to the host only', async () => {
      const room = await create({ inviteeUserIds: [], withCode: true });
      const { code, qrPayload } = room.member.code;
      expect(code).toMatch(/^\d{6}$/);
      expect(qrPayload).toBe(`meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=${org}&code=${code}`);
      expect((await ok(nico, 'POST', `/rooms/${room.id}/code`, host(nico))).room.member.code.code).toBe(code);
      const joined = (await ok(tom, 'POST', '/join', { code: `${code.slice(0, 3)} ${code.slice(3)}`, deviceId: 'phone' })).room;
      expect(joined).toMatchObject({ id: room.id, access: 'member', member: { code: null } });
      expect(await refused(tom, 'POST', `/rooms/${room.id}/code`, { deviceId: 'phone', hostEpoch: 1 })).toBe('403 host_required');
      // Neither the code nor anything readable is stored.
      const rows = await h.db.transaction(async (c) => (await c.query('SELECT * FROM chat_rooms')).rows);
      expect(Buffer.from(rows[0]!.code_enc as Uint8Array).toString('latin1')).not.toContain(code);
      expect(Buffer.from(rows[0]!.meta_enc as Uint8Array).toString('latin1')).not.toContain('Kunden');
    });

    it('limits guesses per person, also in parallel and after a restart', async () => {
      const room = await create({ withCode: true });
      const { code } = room.member.code;
      const wrong = Array.from({ length: 12 }, (_, i) => String((Number(code) + i + 1) % 1_000_000).padStart(6, '0'));
      const answers = await Promise.all(wrong.map((c) => refused(tom, 'POST', '/join', { code: c, deviceId: 'd' })));
      expect(answers.filter((a) => a === '404 invalid_code')).toHaveLength(5);
      expect(answers.filter((a) => a === '429 too_many_attempts')).toHaveLength(7);
      const blocked = await call(tom, 'POST', '/join', { code, deviceId: 'd' });
      expect(blocked).toMatchObject({ status: 429, json: { retryAfterMs: 15 * 60_000 } });
      expect((await call(lea, 'POST', '/join', { code, deviceId: 'd' })).status).toBe(200);
      const again = await harness('postgres', { env: ENV, db: h.db, startAt: h.now() });
      expect((await again.call('POST', '/v1/chat/join', { as: tom, org, body: { code, deviceId: 'd' } })).status).toBe(429);
      await pass(15 * 60_000 + 1, room.id, [[nico, { hostEpoch: 1 }]]);
      expect((await call(tom, 'POST', '/join', { code, deviceId: 'd' })).status).toBe(200);
    });

    it('stops working when the recording ends', async () => {
      const room = await create({ withCode: true });
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect(await refused(tom, 'POST', '/join', { code: room.member.code.code, deviceId: 'd' })).toBe('404 invalid_code');
    });
  });

  describe('visibility', () => {
    it('starts at the join, for messages, replies, reactions, files, pins, unread and events', async () => {
      const room = await create();
      const file = await uploaded(nico, room.id);
      const early = await send(nico, room.id, 'vor dem Beitritt', { attachmentIds: [file.id] });
      await ok(nico, 'POST', `/rooms/${room.id}/pins`, { messageId: early.id });
      expect((await join(max, room.id)).member.unread).toEqual({ count: 0, mentions: 0 });
      const s = await stream(max);
      expect(await texts(max, room.id)).toEqual([]);
      expect((await ok(max, 'GET', `/rooms/${room.id}/messages?after=0`)).messages).toEqual([]);
      expect((await download(max, file.id)).status).toBe(404);
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
      for (const [m, p, b] of [
        ['PUT', `/messages/${early.id}/reactions/${encodeURIComponent('👍')}`],
        ['POST', '/pins', { messageId: early.id }],
        ['POST', '/notes', { text: 'x', messageId: early.id }],
        ['DELETE', `/messages/${early.id}`],
      ] as const)
        expect(await refused(max, m, `/rooms/${room.id}${p}`, b), p).toBe('404 not_found');
      expect(await refused(max, 'POST', `/rooms/${room.id}/messages`, { clientId: 'c', text: 'x', replyToId: early.id })).toBe('422 reply_not_found');

      // Changes to the old message and a reply to it reach Max without its content or author.
      await ok(nico, 'PUT', `/rooms/${room.id}/messages/${early.id}/reactions/${encodeURIComponent('🎉')}`);
      await send(nico, room.id, 'danach', { replyToId: early.id });
      const events = await drain(s);
      expect(events.map((e) => e.event)).toEqual(['chat.message.created']);
      expect(events[0]!.data.message).toMatchObject({ text: 'danach', replyTo: { available: false }, clientId: null });
      expect(JSON.stringify(events)).not.toContain('vor dem Beitritt');
      expect(JSON.stringify(events)).not.toContain(early.id);
      const list = (await ok(max, 'GET', `/rooms/${room.id}/messages`)).messages;
      expect(list.map((m: any) => m.replyTo)).toEqual([{ available: false }]);
      expect((await ok(nico, 'GET', `/rooms/${room.id}/messages`)).messages[1].replyTo).toMatchObject({ available: true, excerpt: 'vor dem Beitritt' });
    });

    it('gives a returning participant their own earlier windows, never the gap', async () => {
      const room = await create();
      await join(max, room.id);
      await send(nico, room.id, 'eins');
      expect(await ok(max, 'POST', `/rooms/${room.id}/leave`, { deviceId: dev(max) })).toEqual({ ok: true, left: true });
      expect(await refused(max, 'GET', `/rooms/${room.id}/messages`)).toBe('403 join_required');
      const s = await stream(max);
      await send(nico, room.id, 'lücke');
      expect(await drain(s)).toEqual([]);
      await join(max, room.id);
      await send(nico, room.id, 'zwei');
      expect(await texts(max, room.id)).toEqual(['eins', 'zwei']);
      expect((await ok(max, 'GET', `/rooms/${room.id}`)).room.member.unread.count).toBe(2);
    });

    it('row-level security alone enforces the same windows', async () => {
      const room = await create();
      await send(nico, room.id, 'alt');
      await join(max, room.id);
      const msg = await send(nico, room.id, 'neu');
      await ok(nico, 'PUT', `/rooms/${room.id}/messages/${msg.id}/reactions/${encodeURIComponent('👍')}`);
      await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'n' });
      const rows = (u: TestUser | null, sql: string, inOrg = org) =>
        h.db.transaction(async (c) => {
          if (u) await c.query(`SELECT set_config('app.current_user_id', $1, true), set_config('app.current_org_id', $2, true)`, [u.id, inOrg]);
          await c.query('SET LOCAL ROLE mb_app');
          return (await c.query(sql)).rows.length;
        });
      const n = async (u: TestUser | null) => [await rows(u, 'SELECT id FROM chat_messages'), await rows(u, 'SELECT message_id FROM chat_reactions'), await rows(u, 'SELECT id FROM chat_saved_items')];
      expect(await n(nico)).toEqual([2, 1, 1]);
      expect(await n(max)).toEqual([1, 1, 1]);
      expect(await n(lea)).toEqual([0, 0, 0]);
      expect(await n(null)).toEqual([0, 0, 0]);
      expect(await rows(nico, 'SELECT id FROM chat_messages', 'other-org')).toBe(0);
      for (const t of ['chat_rooms', 'chat_memberships', 'chat_room_users', 'chat_devices', 'chat_join_attempts']) await expect(rows(nico, `SELECT 1 AS x FROM ${t}`), t).rejects.toMatchObject({ code: '42501' });
      await expect(rows(nico, `DELETE FROM chat_messages`)).rejects.toMatchObject({ code: '42501' });
    });
  });
});
