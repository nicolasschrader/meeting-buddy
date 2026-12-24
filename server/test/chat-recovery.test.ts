import { describe, expect, it, vi } from 'vitest';
import type { SqlDb } from '../src/db/pgRepo.js';
import { beat, call, chatTeam, count, create, dev, drain, ENV, h, host, join, lea, max, next, nico, ok, org, pass, refused, ROOM_TABLES, send, stream, streams, texts, tom } from './chatFixture.js';
import { harness, type Harness, type TestUser } from './harness.js';

describe('live chat: recovery', () => {
  chatTeam();

  const toMax = async (roomId: string) => {
    await ok(nico, 'POST', `/rooms/${roomId}/host/transfer`, { ...host(nico), userId: max.id });
    await ok(max, 'POST', `/rooms/${roomId}/host/claim`, { deviceId: dev(max), micConfirmed: true });
  };

  describe('only the current host epoch keeps the recording alive', () => {
    const state = async (u: TestUser, roomId: string) => (await ok(u, 'GET', `/rooms/${roomId}`)).room;

    it('a claim whose answer was lost ends in a normal handover, although the device keeps sending heartbeats', async () => {
      const room = await create();
      await join(max, room.id);
      await join(lea, room.id);
      await toMax(room.id); // Max's Mac never sees the answer and goes on as a participant
      const s = await stream(lea);
      const claimedAt = h.now().toISOString();
      const all: Array<[TestUser, object?]> = [[max], [lea]];
      await pass(50_000, room.id, all);
      expect(await state(lea, room.id)).toMatchObject({ state: 'active', host: { userId: max.id } });
      await pass(10_000, room.id, all);
      expect(await state(lea, room.id)).toMatchObject({ state: 'handover', participantCount: 2, member: { handover: { kind: 'host_lost', hostLostAt: claimedAt } } });
      expect((await state(max, room.id)).member).toMatchObject({ isHost: false, hostDeviceId: null }); // still in the chat
      for (let i = 0; i < 2 && (await state(lea, room.id)).member.handover.offeredTo.userId !== lea.id; i++) await pass(30_000, room.id, all);
      await next(s, 'chat.host.offered');
      expect((await ok(lea, 'POST', `/rooms/${room.id}/host/claim`, { deviceId: dev(lea), micConfirmed: true })).room).toMatchObject({ state: 'active', member: { isHost: true, hostEpoch: 3 } });
      expect(await refused(max, 'POST', `/rooms/${room.id}/heartbeat`, host(max, 2))).toBe('409 not_host');
    });

    it('with nobody else there the room freezes and is purged instead of running for ever', async () => {
      const room = await create();
      await join(max, room.id);
      await toMax(room.id);
      await ok(nico, 'POST', `/rooms/${room.id}/leave`, { deviceId: dev(nico) });
      await pass(60_000 + 30_000, room.id, [[max]]);
      expect((await state(max, room.id)).state).toBe('frozen');
      await pass(5 * 60_000, room.id, [[max]]);
      for (const t of ROOM_TABLES) expect(await count(t), t).toBe(0);
    });

    it('neither an old epoch, a second join, a repeated create nor other host calls stand in for the heartbeat', async () => {
      const room = await create({ meetingId: 'm1' });
      await join(max, room.id);
      for (let i = 0; i < 5; i++) {
        h.advance(10_000);
        await beat(max, room.id);
        expect((await beat(nico, room.id, { hostEpoch: 7 })).json.error).toBe('not_host');
        await join(nico, room.id);
        expect((await call(nico, 'POST', '/rooms', { meetingId: 'm1', title: 'x', deviceId: dev(nico), inviteeUserIds: [max.id] })).status).toBe(200);
        await ok(nico, 'POST', `/rooms/${room.id}/recording`, { ...host(nico), recording: i % 2 ? 'paused' : 'recording' });
      }
      h.advance(9_999);
      expect((await state(max, room.id)).state).toBe('active');
      h.advance(1);
      expect((await state(max, room.id)).state).toBe('handover');
    });

    it('a paused host that sends its epoch keeps the room, and time the server was down does not count', async () => {
      const room = await create();
      await ok(nico, 'POST', `/rooms/${room.id}/recording`, { ...host(nico), recording: 'paused' });
      await pass(10 * 60_000, room.id, [[nico, { hostEpoch: 1 }]]);
      expect(await state(nico, room.id)).toMatchObject({ state: 'active', recording: 'paused', member: { isHost: true } });
      const h2 = await harness('postgres', { env: ENV, db: h.db, startAt: new Date(h.now().getTime() + 30 * 60_000) });
      h2.advance(59_999);
      await h2.chat.sweep();
      expect(await count('chat_rooms', `state = 'active'`)).toBe(1);
      h2.advance(1);
      await h2.chat.sweep();
      expect(await count('chat_rooms', `state = 'active'`)).toBe(0);
    });
  });

  describe('a create whose answer was lost', () => {
    const body = () => ({ meetingId: 'm1', title: 'T', deviceId: dev(nico), inviteeUserIds: [max.id, lea.id] });
    const again = (as = h) => as.call('POST', '/v1/chat/rooms', { as: nico, org, body: body() });

    it('is found again by repeating it: same room, still host, nothing doubled', async () => {
      const first = (await again()).json.room; // never arrives
      h.advance(50_000);
      const r = await again();
      expect(r).toMatchObject({ status: 200, json: { room: { id: first.id, state: 'active', member: { isHost: true, hostEpoch: 1, hostDeviceId: dev(nico) } } } });
      expect((await beat(nico, first.id, { hostEpoch: r.json.room.member.hostEpoch })).status).toBe(200);
      h.advance(50_000);
      expect((await ok(nico, 'GET', `/rooms/${first.id}`)).room.state).toBe('active');
      expect(await count('chat_rooms')).toBe(1);
      // Another device of the same person is not the host.
      expect(await call(nico, 'POST', '/rooms', { ...body(), deviceId: 'phone-Nico' })).toMatchObject({ status: 409, json: { error: 'room_exists', roomId: first.id } });
    });

    it('gives one room and one clear answer when the repeats overlap, on two processes', async () => {
      const b = await harness('postgres', { env: ENV, db: h.db, startAt: h.now() });
      const all = await Promise.all([again(), again(b), again(), again(b), again(b)]);
      expect(all.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(new Set(all.map((r) => r.json.room.id)).size).toBe(1);
      for (const r of all) expect(r.json.room.member).toMatchObject({ isHost: true, hostEpoch: 1 });
      expect([await count('chat_rooms'), await count('chat_memberships')]).toEqual([1, 1]);
    });

    it('never says "you are the host" once the role is lost, before and after somebody took over', async () => {
      const { id } = (await again()).json.room;
      await join(max, id);
      await ok(nico, 'POST', `/rooms/${id}/join`, { deviceId: 'phone-Nico' }); // Nico is still in, on another device
      for (let i = 0; i < 6; i++) {
        h.advance(10_000);
        await beat(max, id);
        await call(nico, 'POST', `/rooms/${id}/heartbeat`, { deviceId: 'phone-Nico' });
        await beat(nico, id); // the Mac, as far as it knows a participant
      }
      const lost = { status: 409, json: { error: 'room_exists', roomId: id } };
      expect(await again()).toMatchObject(lost);
      expect((await ok(nico, 'GET', `/rooms/${id}`)).room).toMatchObject({ state: 'handover', host: { userId: nico.id }, member: { isHost: false } });
      for (let i = 0; i < 2 && (await ok(max, 'GET', `/rooms/${id}`)).room.member.handover.offeredTo.userId !== max.id; i++) await ok(nico, 'POST', `/rooms/${id}/host/decline`, { deviceId: 'phone-Nico' });
      await ok(max, 'POST', `/rooms/${id}/host/claim`, { deviceId: dev(max), micConfirmed: true });
      expect(await again()).toMatchObject(lost);
      expect((await ok(nico, 'GET', `/rooms/${id}`)).room).toMatchObject({ state: 'active', host: { userId: max.id }, member: { isHost: false } });
      expect(await count('chat_rooms')).toBe(1);
    });

    it('starts afresh after the old room is gone', async () => {
      const { id } = (await again()).json.room;
      await pass(6 * 60_000, id, []);
      const r = await again();
      expect(r.status).toBe(201);
      expect(r.json.room.id).not.toBe(id);
    });
  });

  it('whoever took over finds the saved items by the room, and only their own', async () => {
    const room = await create({ meetingId: 'meeting-of-nico' });
    const note = (u: TestUser, text: string) => ok(u, 'POST', `/rooms/${room.id}/notes`, { text });
    await note(nico, 'vor Max');
    await join(max, room.id);
    h.advance(1);
    await note(nico, 'mit Max');
    await toMax(room.id);
    h.advance(1);
    await note(max, 'nach der Übernahme');
    await ok(max, 'POST', `/rooms/${room.id}/stop`, host(max, 2));
    const items = async (u: TestUser, q: string) => (await ok(u, 'GET', `/saved${q}`)).items.map((i: any) => i.text);
    expect(await items(max, `?roomId=${room.id}`)).toEqual(['mit Max', 'nach der Übernahme']);
    expect(await items(max, '')).toEqual(['mit Max', 'nach der Übernahme']);
    expect(await items(max, '?meetingId=meeting-of-max')).toEqual([]); // the server knows only the first host's meeting id
    expect(await items(nico, '?meetingId=meeting-of-nico')).toEqual(['vor Max', 'mit Max', 'nach der Übernahme']);
    // Knowing the ids opens nothing.
    for (const q of [`?roomId=${room.id}`, '?meetingId=meeting-of-nico', '']) expect(await ok(lea, 'GET', `/saved${q}`)).toEqual({ items: [], rooms: [] });
  });

  describe('several server processes on one database', () => {
    /** The streams are on `h`; this answers from another process. */
    const otherProcess = async () => {
      const b = await harness('postgres', { env: ENV, db: h.db, startAt: h.now() });
      return async (u: TestUser, method: string, path: string, body?: unknown) => {
        const r = await b.call(method, `/v1/chat${path}`, { as: u, org, body });
        if (r.status >= 300) throw new Error(`${path} → ${r.status} ${JSON.stringify(r.json)}`);
        return r.json;
      };
    };
    const ready = (events: Array<{ event: string }>) => events.filter((e) => e.event === 'ready').length;

    it('a missed event is made up for, also when a later one arrived', async () => {
      const viaB = await otherProcess();
      const room = await create();
      await join(max, room.id);
      await h.chat.sweep();
      const s = await stream(max);
      const outsider = await stream(tom);
      await viaB(nico, 'POST', `/rooms/${room.id}/messages`, { clientId: 'b', text: 'über B' }); // never reaches this stream
      await send(nico, room.id, 'über A'); // the later rev does
      expect((await drain(s)).map((e) => [e.event, e.data.message?.text])).toEqual([['chat.message.created', 'über A']]);
      await h.chat.sweep();
      expect(ready(await drain(s))).toBe(1);
      expect(await drain(outsider)).toEqual([]);
      expect(await texts(max, room.id)).toEqual(['über B', 'über A']);
      await h.chat.sweep();
      expect(await drain(s)).toEqual([]); // once is enough
    });

    it('covers rooms that start or end, and people who are removed, on the other process', async () => {
      const viaB = await otherProcess();
      const s = await stream(max);
      const { room } = await viaB(nico, 'POST', '/rooms', { meetingId: 'm', title: 'T', deviceId: dev(nico), inviteeUserIds: [max.id, lea.id] });
      await h.chat.sweep();
      expect(ready(await drain(s))).toBe(1);
      expect((await ok(max, 'GET', '/rooms')).rooms).toHaveLength(1);
      await join(max, room.id);
      await drain(s);
      await viaB(nico, 'DELETE', `/rooms/${room.id}/participants/${max.id}?deviceId=${dev(nico)}&hostEpoch=1`);
      await h.chat.sweep();
      expect(ready(await drain(s))).toBe(1);
      expect((await ok(max, 'GET', '/rooms')).rooms).toEqual([]);
      const sl = await stream(lea);
      await viaB(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      await h.chat.sweep();
      expect(ready(await drain(sl))).toBe(1);
      expect(await drain(s)).toEqual([]);
    });

    it('one process alone never asks anyone to read again, and streams without chat hear nothing', async () => {
      const [s, plain] = [await stream(max), await stream(max, '')];
      const room = await create();
      await join(max, room.id);
      for (let i = 0; i < 3; i++) {
        await send(nico, room.id, `m${i}`);
        await pass(20_000, room.id, [[nico, { hostEpoch: 1 }], [max]]);
      }
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      await h.chat.sweep();
      expect(ready(await drain(s))).toBe(0);
      const viaB = await otherProcess();
      await viaB(nico, 'POST', '/rooms', { meetingId: 'm', title: 'T', deviceId: dev(nico), inviteeUserIds: [max.id] });
      await h.chat.sweep();
      expect(ready(await drain(s))).toBe(1);
      expect(await drain(plain)).toEqual([]);
    });
  });

  describe('taking someone out of the team', () => {
    const remove = (from: Harness, u: TestUser) => from.call('DELETE', `/v1/orgs/members/${u.id}`, { as: nico, org });
    const readd = (from: Harness, u: TestUser) => from.call('POST', '/v1/orgs/members', { as: nico, org, body: { email: u.email, role: 'editor' } });
    const seesNothing = async (u: TestUser, roomId: string) => {
      expect((await ok(u, 'GET', '/rooms')).rooms).toEqual([]);
      expect((await ok(u, 'GET', '/saved')).items).toEqual([]);
      expect(await refused(u, 'GET', `/rooms/${roomId}/messages`)).toBe('404 not_found');
      for (const [p, b] of [['join', { deviceId: dev(u) }], ['heartbeat', { deviceId: dev(u) }], ['host/claim', { deviceId: dev(u), micConfirmed: true }]] as const) expect(await refused(u, 'POST', `/rooms/${roomId}/${p}`, b), p).toBe('404 not_found');
    };
    const meetingWithNote = async () => {
      const room = await create();
      await join(max, room.id);
      await join(lea, room.id);
      await ok(nico, 'POST', `/rooms/${room.id}/notes`, { text: 'intern' });
      return room;
    };

    it('closes the stream, writes the audit entry and voids everything even when the chat service fails', async () => {
      const room = await meetingWithNote();
      const s = await stream(max);
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      h.deps.chat!.orgMemberRemoved = async () => {
        throw Object.assign(new Error('GEHEIM-4711'), { code: '57P01' });
      };
      const r = await remove(h, max);
      const logged = JSON.stringify(log.mock.calls);
      log.mockRestore();
      expect(r.status).toBe(200);
      expect(logged).toContain('57P01');
      expect(logged).not.toContain('GEHEIM');
      expect(await s.endsWithin(1000)).toBe(true);
      expect(await count('audit_log', `action = 'org.member.remove'`)).toBe(1);
      // Added again before any sweep: nothing of the old access is left.
      await readd(h, max);
      await seesNothing(max, room.id);
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
    });

    it('works the same while chat is switched off', async () => {
      const room = await meetingWithNote();
      const off = await harness('postgres', { db: h.db, startAt: h.now() });
      expect((await remove(off, max)).status).toBe(200);
      expect((await readd(off, max)).status).toBe(201);
      await seesNothing(max, room.id);
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
    });

    it('voids what was saved in earlier meetings as well, and touches neither other people nor other teams', async () => {
      const room = await meetingWithNote();
      await ok(nico, 'POST', `/rooms/${room.id}/stop`, host(nico));
      const other = await h.team(max, [[nico, 'editor']]);
      const mine = (await h.call('POST', '/v1/chat/rooms', { as: max, org: other, body: { meetingId: 'x', title: 'T', deviceId: dev(max), inviteeUserIds: [nico.id] } })).json.room;
      await remove(h, max);
      await readd(h, max);
      expect((await ok(max, 'GET', '/saved')).items).toEqual([]);
      expect((await ok(lea, 'GET', '/saved')).items).toHaveLength(1);
      expect((await h.call('GET', `/v1/chat/rooms/${mine.id}`, { as: max, org: other })).json.room).toMatchObject({ access: 'member', state: 'active' });
    });

    it('a removed host is replaced, and everybody is told', async () => {
      const room = await create();
      await join(max, room.id);
      await toMax(room.id);
      const s = await stream(nico);
      await remove(h, max);
      expect((await next(s, 'chat.host.offered')).kind).toBe('host_lost');
      expect((await ok(nico, 'GET', `/rooms/${room.id}`)).room).toMatchObject({ state: 'handover', participantCount: 1 });
    });

    it('a request that was let in just before the removal gets nowhere', async () => {
      const room = await create({ withCode: true });
      await remove(h, tom);
      const ctx = { userId: tom.id, orgId: org }; // as if requireOrg had already passed
      const refusal = { code: 'not_an_org_member' };
      await expect(h.chat.joinByCode(ctx, room.member.code.code, 'd', true)).rejects.toMatchObject(refusal);
      await expect(h.chat.join(ctx, room.id, 'd', true)).rejects.toMatchObject(refusal);
      await expect(h.chat.createRoom(ctx, { meetingId: 'z', title: 'T', deviceId: 'd', inviteeUserIds: [nico.id], withCode: false, occurrence: null })).rejects.toMatchObject(refusal);
      expect(await count('chat_memberships', `user_id = '${tom.id}'`)).toBe(0);
      expect(await count('chat_rooms')).toBe(1);
    });

    it('a stream on another process ends with the membership', async () => {
      const b = await harness('postgres', { env: ENV, db: h.db, startAt: h.now(), heartbeatMs: 30 });
      const s = await b.sse(max, org, '?chat=1');
      streams.push(s);
      await s.next((f) => f.event === 'ready');
      await remove(h, max);
      expect(await s.endsWithin(1000)).toBe(true);
    });

    it('works with chat off and no chat tables (migrations off), and the sweep stays quiet', async () => {
      // What Postgres answers on a database from before the chat.
      const without: SqlDb = {
        ...h.db,
        transaction: (fn) =>
          h.db.transaction((c) =>
            fn({
              query: (sql, params) => {
                if (/\bchat_\w+/.test(sql)) throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
                return c.query(sql, params);
              },
            }),
          ),
      };
      const off = await harness('postgres', { db: without, startAt: h.now() });
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const s = await off.sse(max, org);
      streams.push(s);
      await s.next((f) => f.event === 'ready');
      const [first, second] = [await remove(off, max), await remove(off, max)];
      await off.chat.sweep().catch((e) => console.error(e));
      const logged = log.mock.calls.length;
      log.mockRestore();
      expect([first.status, second.status, logged]).toEqual([200, 404, 0]);
      expect(await s.endsWithin(1000)).toBe(true);
    });
  });
});
