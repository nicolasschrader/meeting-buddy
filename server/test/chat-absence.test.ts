import { describe, expect, it } from 'vitest';
import { call, chatTeam, count, create, dev, download, drain, h, host, join, lea, max, next, nico, ok, org, refused, send, stream, uploaded } from './chatFixture.js';
import type { TestUser } from './harness.js';

/** Whatever happens to old messages and saved items while somebody is away stays hidden from them, for good. */
describe('live chat: what happened during an absence', () => {
  chatTeam();

  const emoji = (e: string) => encodeURIComponent(e);
  const leave = (u: TestUser, roomId: string) => ok(u, 'POST', `/rooms/${roomId}/leave`, { deviceId: dev(u) });
  const stop = (roomId: string) => ok(nico, 'POST', `/rooms/${roomId}/stop`, host(nico));
  const note = async (u: TestUser, roomId: string, text: string, extra: object = {}) => (await ok(u, 'POST', `/rooms/${roomId}/notes`, { text, ...extra })).item;
  const task = async (u: TestUser, roomId: string, text: string, extra: object = {}) => (await ok(u, 'POST', `/rooms/${roomId}/tasks`, { text, ...extra })).item;
  const patch = async (u: TestUser, item: { id: string; version: number }, body: object) => (await ok(u, 'PATCH', `/saved/${item.id}`, { baseVersion: item.version, ...body })).item;
  const saved = async (u: TestUser) => (await ok(u, 'GET', '/saved')).items.map((i: any) => i.text).sort();
  /** Max has seen one message with a file; `gone()` makes him leave. */
  const seenByMax = async () => {
    const room = await create();
    await join(max, room.id);
    const file = await uploaded(nico, room.id);
    const m = await send(nico, room.id, 'gesehen', { attachmentIds: [file.id] });
    return { room, m, file, gone: () => leave(max, room.id) };
  };

  for (const back of [false, true]) {
    describe(back ? 'after coming back' : 'after leaving for good', () => {
      it('a note, a task and a pin made from a message they had seen stay hidden, with their files', async () => {
        const { room, m, file, gone } = await seenByMax();
        await gone();
        await note(nico, room.id, 'GEHEIM Notiz', { messageId: m.id, keepAttachments: true });
        await task(nico, room.id, 'GEHEIM Aufgabe', { messageId: m.id });
        const pin = (await ok(nico, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id })).item;
        if (back) {
          await join(max, room.id);
          expect(await saved(max)).toEqual([]);
          const [seen] = (await ok(max, 'GET', `/rooms/${room.id}/messages`)).messages;
          expect([seen.text, seen.pinnedItemId]).toEqual(['gesehen', null]);
          expect((await ok(nico, 'GET', `/rooms/${room.id}/messages`)).messages[0].pinnedItemId).toBe(pin.id);
          expect((await download(max, file.id)).status).toBe(200); // the message's own file, which he had seen
        }
        const s = await stream(max);
        await stop(room.id);
        expect((await next(s, 'chat.room.ended')).savedItems).toBe(0);
        expect(await saved(max)).toEqual([]);
        expect((await download(max, file.id)).status).toBe(404);
        expect(await refused(max, 'DELETE', `/saved/${pin.id}`)).toBe('404 not_found');
        expect(await saved(nico)).toHaveLength(3);
        expect((await download(nico, file.id)).status).toBe(200);
      });

      it('an edit of the text, the assignee or the due date hides the item, whatever is edited later', async () => {
        const { room, gone } = await seenByMax();
        const [n, a, d, t] = [await note(nico, room.id, 'alt'), await task(nico, room.id, 'A'), await task(nico, room.id, 'B'), await task(nico, room.id, 'erledigt')];
        await gone();
        const text = await patch(nico, n, { text: 'GEHEIM neu' });
        const assignee = await patch(nico, a, { assigneeUserId: nico.id });
        const due = await patch(nico, d, { dueAt: '2026-12-24T10:00:00Z' });
        await patch(nico, t, { text: 'erledigt', done: true }); // the same text again: only the tick is new, and a tick is no content
        if (back) {
          await join(max, room.id);
          await patch(nico, text, { text: 'GEHEIM neu.' });
          await patch(nico, assignee, { assigneeUserId: null });
          await patch(nico, due, { dueAt: null });
          expect(await saved(max)).toEqual(['erledigt']);
          expect(await refused(max, 'PATCH', `/saved/${a.id}`, { baseVersion: 3, done: true })).toBe('404 not_found');
        }
        await stop(room.id);
        expect(await saved(max)).toEqual(['erledigt']);
        expect(await saved(nico)).toHaveLength(4);
      });
    });
  }

  it('shows someone who is back only the reactions they were there for, in lists and events', async () => {
    const { room, m, gone } = await seenByMax();
    const url = `/rooms/${room.id}/messages/${m.id}/reactions`;
    await ok(max, 'PUT', `${url}/${emoji('👍')}`);
    await gone();
    await ok(nico, 'PUT', `${url}/${emoji('👍')}`);
    await ok(nico, 'PUT', `${url}/${emoji('🎉')}`);
    await join(max, room.id);
    const s = await stream(max);
    const own = [{ emoji: '👍', userIds: [max.id] }];
    expect((await ok(max, 'GET', `/rooms/${room.id}/messages`)).messages[0].reactions).toEqual(own);
    h.advance(1);
    await ok(nico, 'PUT', `${url}/${emoji('🚀')}`);
    expect((await next(s, 'chat.message.updated')).message.reactions).toEqual([...own, { emoji: '🚀', userIds: [nico.id] }]);
    const all = (await ok(nico, 'GET', `/rooms/${room.id}/messages`)).messages[0].reactions;
    expect(Object.fromEntries(all.map((r: any) => [r.emoji, r.userIds.length]))).toEqual({ '👍': 2, '🎉': 1, '🚀': 1 });
  });

  it('lets someone pin a message whose pin they cannot see, without telling them about the other one', async () => {
    const { room, m, gone } = await seenByMax();
    await gone();
    const hidden = (await ok(nico, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id })).item;
    await join(max, room.id);
    const r = await call(max, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id });
    expect(r.status).toBe(201);
    expect(r.json.item.id).not.toBe(hidden.id);
    expect(r.json.item.createdBy.userId).toBe(max.id);
    expect((await call(max, 'POST', `/rooms/${room.id}/pins`, { messageId: m.id })).json.item.id).toBe(r.json.item.id);
    expect((await ok(max, 'GET', `/rooms/${room.id}/messages`)).messages[0].pinnedItemId).toBe(r.json.item.id);
    const s = await stream(max);
    await ok(nico, 'DELETE', `/rooms/${room.id}/messages/${m.id}`);
    expect((await drain(s)).filter((e) => e.event === 'chat.saved.deleted').map((e) => e.data.itemId)).toEqual([r.json.item.id]);
    expect(await count('chat_saved_items')).toBe(0);
  });

  it('sends nothing about such an item to someone who is back', async () => {
    const { room, m, gone } = await seenByMax();
    await gone();
    const n = await note(nico, room.id, 'GEHEIM', { messageId: m.id });
    await join(max, room.id);
    const s = await stream(max);
    await patch(nico, n, { text: 'GEHEIM 2' });
    await ok(nico, 'DELETE', `/saved/${n.id}`);
    expect(await drain(s)).toEqual([]);
  });

  it('assigns only to people who can see the task as it is now', async () => {
    const { room, m, gone } = await seenByMax();
    const t = await task(nico, room.id, 'alt', { assigneeUserId: max.id });
    await gone();
    expect(await refused(nico, 'POST', `/rooms/${room.id}/tasks`, { text: 'neu', messageId: m.id, assigneeUserId: max.id })).toBe('422 assignee_not_eligible');
    const open = await task(nico, room.id, 'offen');
    expect(await refused(nico, 'PATCH', `/saved/${open.id}`, { baseVersion: 1, assigneeUserId: max.id })).toBe('422 assignee_not_eligible');
    // Repeating the assignee is no new assignment, also when he is away.
    expect((await patch(nico, t, { assigneeUserId: max.id, done: true })).task).toMatchObject({ done: true, assignee: { userId: max.id } });
  });

  it('after the meeting an edit counts from the editor’s last moment in the chat', async () => {
    const room = await create();
    await join(max, room.id);
    await join(lea, room.id);
    const [byNico, byMax, ticked] = [await task(nico, room.id, 'von Nico'), await task(max, room.id, 'von Max'), await task(nico, room.id, 'abhaken')];
    await leave(max, room.id);
    await send(nico, room.id, 'ohne Max');
    await stop(room.id);
    const [sm, sl] = [await stream(max), await stream(lea)];
    // Nico was there to the end, so his words may be about what Max missed.
    await patch(nico, byNico, { text: 'GEHEIM' });
    expect(await next(sm, 'chat.saved.deleted')).toMatchObject({ itemId: byNico.id });
    expect((await next(sl, 'chat.saved.updated')).item.text).toBe('GEHEIM');
    // Max only knows what he saw: his edit hides nothing, from himself or others. Nor does a tick.
    await patch(max, byMax, { text: 'von Max, neu' });
    await patch(nico, ticked, { done: true });
    expect(JSON.stringify(await drain(sm))).not.toContain('GEHEIM');
    expect(await saved(max)).toEqual(['abhaken', 'von Max, neu']);
    expect(await saved(lea)).toEqual(['GEHEIM', 'abhaken', 'von Max, neu']);
    expect(await saved(nico)).toHaveLength(3);
    await ok(nico, 'DELETE', `/saved/${byNico.id}`);
    expect(await saved(lea)).toHaveLength(2);
  });

  it('a last stay counts for the editor even if nothing was saved in it, but not if nothing was said', async () => {
    const room = await create();
    await join(max, room.id);
    await join(lea, room.id);
    const [a, b] = [await task(max, room.id, 'a'), await task(max, room.id, 'b')];
    await leave(max, room.id);
    await leave(lea, room.id);
    await send(nico, room.id, 'nur Nico');
    await join(lea, room.id);
    await send(nico, room.id, 'nur Nico und Lea');
    await join(max, room.id); // back, but nothing more is said
    await stop(room.id);
    await patch(lea, a, { text: 'GEHEIM' });
    await patch(max, b, { text: 'b neu' });
    expect(await saved(max)).toEqual(['b neu']);
    expect(await saved(lea)).toEqual(['GEHEIM', 'b neu']);
  });

  it('deleting a message leaves the notes made from it, with their text and kept files', async () => {
    const { room, m, file } = await seenByMax();
    await note(max, room.id, 'Zitat: gesehen', { messageId: m.id, keepAttachments: true });
    await ok(nico, 'DELETE', `/rooms/${room.id}/messages/${m.id}`);
    await stop(room.id);
    expect(await saved(nico)).toEqual(['Zitat: gesehen']);
    expect((await download(nico, file.id)).status).toBe(200);
  });

  it('row-level security alone hides all of it', async () => {
    const { room, m, gone } = await seenByMax();
    const n = await note(nico, room.id, 'n');
    await gone();
    await patch(nico, n, { text: 'n2' });
    await note(nico, room.id, 'neu', { messageId: m.id, keepAttachments: true });
    await ok(nico, 'PUT', `/rooms/${room.id}/messages/${m.id}/reactions/${emoji('👍')}`);
    await join(max, room.id);
    const rows = (u: TestUser, table: string) =>
      h.db.transaction(async (c) => {
        await c.query(`SELECT set_config('app.current_user_id', $1, true), set_config('app.current_org_id', $2, true)`, [u.id, org]);
        await c.query('SET LOCAL ROLE mb_app');
        return (await c.query(`SELECT * FROM ${table}`)).rows.length;
      });
    for (const [table, forNico] of [['chat_saved_items', 2], ['chat_saved_attachments', 1], ['chat_reactions', 1]] as const) expect([table, await rows(nico, table), await rows(max, table)]).toEqual([table, forNico, 0]);
    expect(await rows(max, 'chat_messages')).toBe(1);
  });
});
