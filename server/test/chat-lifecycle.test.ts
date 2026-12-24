import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { beat, chatTeam, ENV, KEY, PNG, ROOM_TABLES, call, count, create, dev, download, drain, h, host, join, lea, max, next, nico, ok, org, pass, refused, send, stream, texts, tom, upload, uploaded } from './chatFixture.js';
import { harness, type TestUser } from './harness.js';

describe('live chat', () => {
  chatTeam();

  describe('presence and removal', () => {
    it('gives 60 s to reconnect, counted over all devices', async () => {
      const room = await create();
      await join(max, room.id);
      await join(max, room.id, false, 'phone-Max');
      const s = await stream(max);
      const nicoOn: [TestUser, object] = [nico, { hostEpoch: 1 }];
      await pass(40_000, room.id, [nicoOn]);
      expect((await next(s, 'chat.room.updated', (d) => d.room.member.participants.some((p: any) => p.connection === 'reconnecting'))).room.access).toBe('member');
      expect((await call(max, 'POST', `/rooms/${room.id}/heartbeat`, { deviceId: 'phone-Max' })).status).toBe(200);
      await pass(50_000, room.id, [nicoOn]); // the Mac is gone, the phone still counts
      expect(await texts(max, room.id)).toEqual([]);
      expect(await refused(max, 'POST', `/rooms/${room.id}/heartbeat`, { deviceId: dev(max) })).toBe('409 device_not_joined');
      await pass(10_000, room.id, [nicoOn]);
      expect(await next(s, 'chat.access.lost')).toMatchObject({ reason: 'timeout', rejoin: 'join' });
      expect(await refused(max, 'GET', `/rooms/${room.id}/messages`)).toBe('403 join_required');
    });

    it('ends access exactly on time without waiting for a sweep', async () => {
      const room = await create({ withCode: true });
      await ok(tom, 'POST', '/join', { code: room.member.code.code, deviceId: dev(tom) });
      h.advance(59_999);
      expect(await texts(tom, room.id)).toEqual([]);
      h.advance(1);
      expect(await refused(tom, 'GET', `/rooms/${room.id}/messages`)).toBe('404 not_found'); // code user: needs the code again
    });

    it('removal cuts every device at once, voids the past, and only the code leads back, on each device', async () => {
      const room = await create({ withCode: true });
      const { code } = room.member.code;
      await join(max, room.id);
      await join(max, room.id, true, 'phone-Max');
      const file = await uploaded(nico, room.id);
      const m = await send(nico, room.id, 'geheim', { attachmentIds: [file.id] });
      await ok(max, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id });
      const devices = [await stream(max), await stream(max)];
      expect(await refused(max, 'DELETE', `/rooms/${room.id}/participants/${nico.id}?deviceId=${dev(max)}&hostEpoch=1`)).toBe('403 host_required');
      expect(await refused(nico, 'DELETE', `/rooms/${room.id}/participants/${nico.id}?deviceId=${dev(nico)}&hostEpoch=1`)).toBe('422 cannot_remove_self');
      await ok(nico, 'DELETE', `/rooms/${room.id}/participants/${max.id}?deviceId=${dev(nico)}&hostEpoch=1`);
      for (const s of devices) expect(await next(s, 'chat.access.lost')).toMatchObject({ reason: 'removed', rejoin: 'code' });
      await send(nico, room.id, 'nach dem Entfernen');
      for (const s of devices) expect(await drain(s)).toEqual([]);

      const shut = async () => {
        for (const d of [dev(max), 'phone-Max']) {
          expect(await refused(max, 'POST', `/rooms/${room.id}/heartbeat`, { deviceId: d })).toBe('404 not_found');
          expect(await refused(max, 'POST', `/rooms/${room.id}/join`, { deviceId: d })).toBe('404 not_found');
          expect(await refused(max, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: d, micConfirmed: true })).toBe('404 not_found');
        }
        expect((await ok(max, 'GET', '/rooms')).rooms).toEqual([]);
        expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
        expect((await download(max, file.id)).status).toBe(404);
      };
      await shut();
      await ok(nico, 'POST', `/rooms/${room.id}/invitees`, { ...host(nico), userIds: [max.id] });
      await shut();

      await ok(max, 'POST', '/join', { code, deviceId: dev(max) });
      expect(await texts(max, room.id)).toEqual([]);
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
      expect((await download(max, file.id)).status).toBe(404);
      expect(await refused(max, 'POST', `/rooms/${room.id}/join`, { deviceId: 'phone-Max' })).toBe('403 code_required');
      expect(await refused(max, 'POST', `/rooms/${room.id}/heartbeat`, { deviceId: 'phone-Max' })).toBe('409 device_not_joined');
      expect((await join(max, room.id)).access).toBe('member'); // the device that used the code may repeat its join
      expect((await call(max, 'POST', '/join', { code, deviceId: 'phone-Max' })).status).toBe(200);
      await send(nico, room.id, 'willkommen zurück');
      expect(await texts(max, room.id)).toEqual(['willkommen zurück']);
      await ok(max, 'POST', `/rooms/${room.id}/leave`, { deviceId: dev(max), allDevices: true });
      expect(await refused(max, 'POST', `/rooms/${room.id}/join`, { deviceId: dev(max) })).toBe('404 not_found');
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
      expect((await ok(nico, 'GET', '/saved')).items).toHaveLength(1);
      expect((await download(max, file.id)).status).toBe(404);
      expect((await download(nico, file.id)).status).toBe(200);
    });

    it('leaving the team closes the chat and everything saved, also if the person is added again', async () => {
      const room = await create();
      await join(max, room.id);
      await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'intern' });
      const s = await stream(max);
      await h.call('DELETE', `/v1/orgs/members/${max.id}`, { as: nico, org });
      expect(await next(s, 'chat.access.lost')).toMatchObject({ reason: 'org_removed', rejoin: 'code' });
      expect(await s.endsWithin(1000)).toBe(true);
      expect(await refused(max, 'GET', '/rooms')).toBe('403 not_an_org_member');
      await h.call('POST', '/v1/orgs/members', { as: nico, org, body: { email: max.email, role: 'editor' } });
      expect((await ok(max, 'GET', '/rooms')).rooms).toEqual([]);
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
    });

    it('ends a chat stream once its session is gone', async () => {
      const short = await harness('postgres', { env: ENV, db: h.db, startAt: h.now(), heartbeatMs: 30 });
      const s = await short.sse(max, org, '?chat=1');
      await s.next((f) => f.event === 'ready');
      short.deps.resolveSession = async () => null;
      expect(await s.endsWithin(1000)).toBe(true);
    });
  });

  describe('recording and host', () => {
    it('pause keeps the chat, stop deletes everything that was not saved', async () => {
      const room = await create({ withCode: true });
      await join(max, room.id);
      const s = await stream(max);
      const invited = await stream(lea);
      expect((await ok(nico, 'POST', `/rooms/${room.id}/recording`, { ...host(nico), recording: 'paused' })).room.recording).toBe('paused');
      await pass(5 * 60_000, room.id, [[nico, { hostEpoch: 1 }], [max]]);
      const m = await send(max, room.id, 'in der Pause', { attachmentIds: [(await uploaded(max, room.id)).id] });
      await ok(nico, 'PUT', `/rooms/${room.id}/messages/${m.id}/reactions/${encodeURIComponent('👍')}`);
      expect(await refused(max, 'POST', `/rooms/${room.id}/stop`, host(max))).toBe('403 host_required');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/stop`, { deviceId: 'other', hostEpoch: 1 })).toBe('409 not_host');
      expect(await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico))).toEqual({ ok: true, savedItems: 0 });
      expect(await next(s, 'chat.room.ended')).toMatchObject({ roomId: room.id, reason: 'stopped', savedItems: 0 });
      expect((await next(invited, 'chat.room.ended')).roomId).toBe(room.id);
      for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
      expect(await refused(nico, 'POST', `/rooms/${room.id}/stop`, host(nico))).toBe('404 not_found');
    });

    it('offers the role in turn; one confirmed claim wins; the old host comes back as a participant', async () => {
      await h.call('POST', '/v1/leases/acquire', { as: nico, org, body: { icalUid: 'e', recurrenceStartUtc: '2026-12-16T10:00:00Z' } });
      const room = await create({ inviteeUserIds: [max.id, lea.id, tom.id], occurrence: { icalUid: 'e', recurrenceStartUtc: '2026-12-16T10:00:00Z' } });
      h.advance(1000);
      await join(max, room.id, false); // cannot record
      h.advance(1000);
      await join(lea, room.id);
      h.advance(1000);
      await join(tom, room.id);
      await send(nico, room.id, 'bleibt');
      const [sl, st] = [await stream(lea), await stream(tom)];
      const present: Array<[TestUser, object?]> = [[max, { canHost: false }], [lea], [tom]];
      await pass(60_000, room.id, present);
      expect((await next(sl, 'chat.host.offered')).kind).toBe('host_lost');
      const view = (await ok(max, 'GET', `/rooms/${room.id}`)).room;
      expect(view).toMatchObject({ state: 'handover', member: { handover: { kind: 'host_lost', offeredTo: { userId: lea.id }, openToAll: false } } });
      await send(max, room.id, 'weiter schreiben geht');
      expect(await refused(tom, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(tom), micConfirmed: true })).toBe('409 claim_not_available');
      expect(await refused(lea, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(lea) })).toBe('422 mic_confirmation_required');
      // A late heartbeat never restores the old host.
      expect(await refused(nico, 'POST', `/rooms/${room.id}/heartbeat`, { deviceId: dev(nico), hostEpoch: 1 })).toBe('409 not_host');
      expect((await ok(max, 'GET', `/rooms/${room.id}`)).room.state).toBe('handover');
      await ok(lea, 'POST', `/rooms/${room.id}/host/decline`, { deviceId: dev(lea) });
      await next(st, 'chat.host.offered');

      const claims = await Promise.all([1, 2, 3].map(() => call(tom, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(tom), micConfirmed: true })));
      expect(claims.map((c) => c.status).sort()).toEqual([200, 409, 409]);
      const won = claims.find((c) => c.status === 200)!.json;
      expect(won.room).toMatchObject({ state: 'active', host: { userId: tom.id }, member: { isHost: true, hostEpoch: 2, hostDeviceId: dev(tom) } });
      expect(won.recordingGap.fromAt < won.recordingGap.toAt).toBe(true);
      expect((await h.call('GET', '/v1/leases/active', { as: max, org })).json.leases).toMatchObject([{ holderUserId: tom.id, holderName: 'Tom' }]);

      // Nico is back: participant without code, no host powers, no way to seize the role.
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true })).toBe('409 claim_not_available');
      const back = await join(nico, room.id);
      expect(back).toMatchObject({ host: { userId: tom.id }, member: { isHost: false, code: null } });
      for (const [p, b] of [['stop', {}], ['recording', { recording: 'paused' }], ['code', {}], ['host/transfer', { userId: nico.id }]] as const)
        expect(await refused(nico, 'POST', `/rooms/${room.id}/${p}`, { ...host(nico), ...b }), p).toBe('409 not_host');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true })).toBe('409 claim_not_available');
      expect(await texts(nico, room.id)).toEqual(['bleibt']); // not what was written while he was away

      await ok(nico, 'POST', `/rooms/${room.id}/host/request`, {});
      expect((await next(st, 'chat.host.requested')).from.userId).toBe(nico.id);
      await ok(tom, 'POST', `/rooms/${room.id}/host/transfer`, { ...host(tom, 2), userId: nico.id });
      expect((await ok(tom, 'GET', `/rooms/${room.id}`)).room).toMatchObject({ state: 'active', host: { userId: tom.id }, member: { handover: { kind: 'transfer' } } });
      const returned = await ok(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true });
      expect(returned).toMatchObject({ recordingGap: null, room: { host: { userId: nico.id }, member: { hostEpoch: 3 } } });
      expect(await refused(tom, 'POST', `/rooms/${room.id}/stop`, host(tom, 2))).toBe('409 not_host');
    });

    it('a transfer needs someone who can record, changes nothing when refused, and lapses after 30 s', async () => {
      const room = await create();
      await join(max, room.id, false);
      const before = (await ok(nico, 'GET', `/rooms/${room.id}`)).room;
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/transfer`, { ...host(nico), userId: max.id })).toBe('422 cannot_host');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/transfer`, { ...host(nico), userId: lea.id })).toBe('422 not_a_participant');
      expect((await ok(nico, 'GET', `/rooms/${room.id}`)).room).toEqual(before);
      await join(max, room.id, true);
      await ok(nico, 'POST', `/rooms/${room.id}/host/transfer`, { ...host(nico), userId: max.id });
      await pass(30_000, room.id, [[nico, { hostEpoch: 1 }], [max]]);
      expect(await refused(max, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(max), micConfirmed: true })).toBe('409 claim_not_available');
      expect((await ok(nico, 'GET', `/rooms/${room.id}`)).room).toMatchObject({ state: 'active', member: { isHost: true, handover: null } });
    });

    it('freezes read-only when nobody takes over, then purges after five minutes', async () => {
      const room = await create();
      await join(max, room.id, false);
      const m = await send(max, room.id, 'noch da?');
      const s = await stream(max);
      const only: Array<[TestUser, object?]> = [[max, { canHost: false }]];
      await pass(60_000, room.id, only);
      expect((await ok(max, 'GET', `/rooms/${room.id}`)).room).toMatchObject({ state: 'frozen', member: { handover: { openToAll: true, offeredTo: null } } });
      expect(await texts(max, room.id)).toEqual(['noch da?']);
      for (const [p, b] of [['messages', { clientId: 'c', text: 'x' }], ['pins', { messageId: m.id }], ['notes', { text: 'x' }]] as const) expect(await refused(max, 'POST', `/rooms/${room.id}/${p}`, b), p).toBe('409 room_frozen');
      expect(await refused(max, 'PUT', `/rooms/${room.id}/messages/${m.id}/reactions/${encodeURIComponent('👍')}`)).toBe('409 room_frozen');
      expect((await upload(max, room.id, PNG)).status).toBe(409);
      await pass(290_000, room.id, only);
      expect(await count('chat_rooms')).toBe(1);
      await pass(10_000, room.id, only);
      expect(await next(s, 'chat.room.ended')).toMatchObject({ reason: 'host_timeout' });
      for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
    });

    it('a host alone gets the same 60 s and 5 min, and never becomes host again without a confirmed claim', async () => {
      const room = await create();
      const other = (await ok(tom, 'POST', '/rooms', { meetingId: 'other', title: 'Anderes', deviceId: dev(tom), inviteeUserIds: [lea.id] })).room;
      const s = await stream(max); // invited, never joined
      const seen = async (u: TestUser) => (await ok(u, 'GET', `/rooms/${room.id}`)).room;
      h.advance(59_999);
      await beat(tom, other.id, { hostEpoch: 1 });
      expect(await seen(max)).toMatchObject({ state: 'active', host: { userId: nico.id } });
      h.advance(1);
      expect(await seen(max)).toMatchObject({ state: 'frozen', participantCount: 0, access: 'joinable', member: null });

      // The old host is back: nothing it sends on its own restores the role.
      expect(await refused(nico, 'POST', `/rooms/${room.id}/heartbeat`, { ...host(nico), canHost: true })).toBe('409 not_host');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/recording`, { ...host(nico), recording: 'recording' })).toBe('409 not_host');
      expect((await join(nico, room.id)).member).toMatchObject({ isHost: false, hostEpoch: 1, handover: { kind: 'host_lost', openToAll: true, offeredTo: null } });
      await pass(20_000, room.id, [[nico]]);
      expect((await seen(nico)).state).toBe('frozen');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: false })).toBe('422 mic_confirmation_required');
      const back = await ok(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true });
      expect(back.room).toMatchObject({ state: 'active', member: { isHost: true, hostEpoch: 2 } });
      expect(new Date(back.recordingGap.toAt).getTime() - new Date(back.recordingGap.fromAt).getTime()).toBe(80_000);

      // Gone for good, still nobody there: the room does not outlive 60 s + 5 min.
      await drain(s);
      for (let t = 0; t < 360_000; t += 30_000) {
        expect(await count('chat_rooms', `id = '${room.id}'`)).toBe(1);
        await beat(tom, other.id, { hostEpoch: 1 });
        await pass(30_000, room.id, []);
      }
      expect(await count('chat_rooms', `id = '${room.id}'`)).toBe(0);
      expect(await next(s, 'chat.room.ended')).toMatchObject({ roomId: room.id, reason: 'host_timeout', savedItems: 0 });
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true })).toBe('404 not_found');
      expect((await ok(tom, 'GET', `/rooms/${other.id}`)).room).toMatchObject({ state: 'active', recording: 'recording', member: { isHost: true, hostEpoch: 1 } });
    });

    it('lets the old host resume a frozen room without rejoining first, or stop it for good', async () => {
      const room = await create();
      await join(max, room.id, false);
      await pass(80_000, room.id, [[max, { canHost: false }]]);
      expect(await refused(max, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(max) })).toBe('422 mic_confirmation_required');
      const r = await ok(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true });
      expect(r.room).toMatchObject({ state: 'active', member: { isHost: true, hostEpoch: 2 } });
      await send(max, room.id, 'geht wieder');
      await pass(80_000, room.id, [[max, { canHost: false }]]);
      expect(await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico, 2))).toMatchObject({ ok: true });
      expect(await count('chat_rooms')).toBe(0);
    });

    it('a removed former host cannot claim', async () => {
      const room = await create({ withCode: true });
      await join(max, room.id);
      await ok(nico, 'POST', `/rooms/${room.id}/host/transfer`, { ...host(nico), userId: max.id });
      await ok(max, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(max), micConfirmed: true });
      await ok(max, 'DELETE', `/rooms/${room.id}/participants/${nico.id}?deviceId=${dev(max)}&hostEpoch=2`);
      await pass(70_000, room.id, []);
      expect((await h.db.transaction(async (c) => (await c.query('SELECT state FROM chat_rooms')).rows))[0]!.state).toBe('frozen');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(nico), micConfirmed: true })).toBe('404 not_found');
      expect(await refused(nico, 'POST', `/rooms/${room.id}/stop`, host(nico))).toBe('404 not_found');
      expect((await ok(max, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(max), micConfirmed: true })).room.member.hostEpoch).toBe(3);
    });

    it('offers end after two minutes even when people keep coming', async () => {
      const room = await create({ inviteeUserIds: [max.id, lea.id, tom.id] });
      const people: Array<[TestUser, object?]> = [[max], [lea], [tom]];
      for (const [u] of people) await join(u, room.id);
      await pass(60_000, room.id, people);
      const offered = new Set<string>();
      for (let i = 0; i < 9; i++) {
        offered.add((await ok(max, 'GET', `/rooms/${room.id}`)).room.member.handover.offeredTo?.userId ?? 'nobody');
        await pass(10_000, room.id, people);
      }
      expect(offered).toEqual(new Set([max.id, lea.id, tom.id]));
      expect((await ok(max, 'GET', `/rooms/${room.id}`)).room.state).toBe('frozen');
    });

    it('the host stops or transfers, never just leaves; renaming reaches everyone', async () => {
      const room = await create();
      const s = await stream(lea);
      expect(await refused(nico, 'POST', `/rooms/${room.id}/leave`, { deviceId: dev(nico) })).toBe('409 host_cannot_leave');
      await ok(nico, 'PATCH', `/rooms/${room.id}`, { ...host(nico), title: 'Neuer Name' });
      expect((await next(s, 'chat.room.updated')).room).toMatchObject({ title: 'Neuer Name', member: null });
    });
  });

  describe('restart, keys and purge', () => {
    const restart = (ms: number, env: Record<string, string> = ENV) => harness('postgres', { env, db: h.db, startAt: new Date(h.now().getTime() + ms) });

    it('survives a restart; downtime does not count against anyone', async () => {
      const room = await create({ withCode: true });
      await join(max, room.id);
      await send(nico, room.id, 'überlebt');
      const h2 = await restart(30 * 60_000);
      await h2.chat.sweep();
      const get = (u: TestUser, p: string) => h2.call('GET', `/v1/chat${p}`, { as: u, org });
      expect((await get(max, `/rooms/${room.id}/messages`)).json.messages.map((m: any) => m.text)).toEqual(['überlebt']);
      expect((await get(nico, `/rooms/${room.id}`)).json.room.member).toMatchObject({ isHost: true, code: { code: room.member.code.code } });
      expect((await h2.call('POST', `/v1/chat/rooms/${room.id}/heartbeat`, { as: nico, org, body: { deviceId: dev(nico), hostEpoch: 1 } })).status).toBe(200);
      h2.advance(60_000);
      await h2.chat.sweep();
      expect((await get(max, `/rooms/${room.id}/messages`)).json.error).toBe('join_required');
    });

    it('purges on start what expired while the server was down', async () => {
      const room = await create();
      await join(max, room.id, false);
      await pass(60_000, room.id, [[max, { canHost: false }]]);
      expect(await count('chat_rooms', `state = 'frozen'`)).toBe(1);
      const h2 = await restart(6 * 60_000);
      await h2.chat.sweep();
      for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
    });

    it('reads old rooms after a key rotation and refuses without the key', async () => {
      const room = await create({ withCode: true });
      await send(nico, room.id, 'alt verschlüsselt');
      const k2 = `k2:${randomBytes(32).toString('base64')}`;
      const rotated = await restart(0, { ...ENV, MB_CHAT_KEYS: `${k2},${KEY}` });
      expect((await rotated.call('GET', `/v1/chat/rooms/${room.id}/messages`, { as: nico, org })).json.messages[0].text).toBe('alt verschlüsselt');
      expect((await rotated.call('POST', '/v1/chat/join', { as: tom, org, body: { code: room.member.code.code, deviceId: 'd' } })).status).toBe(200);
      const lost = await restart(0, { ...ENV, MB_CHAT_KEYS: k2 });
      const r = await lost.call('GET', `/v1/chat/rooms/${room.id}/messages`, { as: nico, org });
      expect([r.status, r.json.error]).toEqual([503, 'chat_key_unavailable']);
    });

    it('still deletes abandoned rooms when chat is switched off or the key is gone', async () => {
      for (const env of [{}, { ...ENV, MB_CHAT_KEYS: `k9:${randomBytes(32).toString('base64')}` }] as Array<Record<string, string>>) {
        const room = await create();
        await send(nico, room.id, 'x');
        const off = await restart(7 * 60_000, env);
        await off.chat.sweep();
        expect(await count('chat_rooms')).toBe(1);
        const later = await restart(8 * 60_000, env);
        await later.chat.sweep();
        later.advance(60_000); // with a wrong key the room first runs out of its reconnect grace
        await later.chat.sweep();
        for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
      }
    });

    it('logs neither content nor codes when something breaks', async () => {
      const room = await create({ withCode: true });
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      h.deps.chat!.sendMessage = async () => {
        throw Object.assign(new Error('GEHEIM-4711 in a database error'), { code: 'XX000' });
      };
      const r = await call(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'c', text: 'GEHEIM-4711' });
      expect([r.status, r.json]).toEqual([500, { error: 'internal_error' }]);
      expect(log.mock.calls).toEqual([['[chat] internal_error', 'Error', 'XX000']]);
      log.mockRestore();
    });
  });
});
