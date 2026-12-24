import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach } from 'vitest';
import { harness, type Harness, type TestUser } from './harness.js';

/** Shared by the chat-*.test.ts files. Real Postgres (PGlite), real routes, injected clock. */
export const KEY = `k1:${randomBytes(32).toString('base64')}`;
export const ENV = { MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: KEY, PUBLIC_URL: 'https://mb.example.com' };
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pixels-of-a-secret')]);

type Sse = Awaited<ReturnType<Harness['sse']>>;

export let h: Harness;
export let nico: TestUser;
export let max: TestUser;
export let lea: TestUser;
export let tom: TestUser;
export let org: string;
export const streams: Sse[] = [];

/** One team per test: Nico (host), Max, Lea (viewer), Tom. Call at the top of a describe. */
export function chatTeam() {
  beforeEach(async () => {
    h = await harness('postgres', { env: ENV });
    [nico, max, lea, tom] = [await h.user('Nico'), await h.user('Max'), await h.user('Lea'), await h.user('Tom')];
    org = await h.team(nico, [[max, 'editor'], [lea, 'viewer'], [tom, 'editor']]);
  });
  afterEach(async () => {
    await Promise.all(streams.splice(0).map((s) => s.close()));
    await h.close();
  });
}

export const call = (as: TestUser | string, method: string, path: string, body?: unknown, inOrg = org) => h.call(method, `/v1/chat${path}`, { as, org: inOrg, body });
export const ok = async (as: TestUser, method: string, path: string, body?: unknown) => {
  const r = await call(as, method, path, body);
  if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
export const refused = async (as: TestUser | string, method: string, path: string, body?: unknown, inOrg = org) => {
  const r = await call(as, method, path, body, inOrg);
  return `${r.status} ${r.json.error}`;
};
export const dev = (u: TestUser, n = 'mac') => `${n}-${u.name}`;
export const host = (u: TestUser, hostEpoch = 1) => ({ deviceId: dev(u), hostEpoch });
export const create = async (body: object = {}) =>
  (await ok(nico, 'POST', '/rooms', { meetingId: randomUUID(), title: 'Kundenstrategie', deviceId: dev(nico), inviteeUserIds: [max.id, lea.id], ...body })).room;
export const join = async (u: TestUser, roomId: string, canHost = true, device = dev(u)) => (await ok(u, 'POST', `/rooms/${roomId}/join`, { deviceId: device, canHost })).room;
export const beat = (u: TestUser, roomId: string, extra: object = {}) => call(u, 'POST', `/rooms/${roomId}/heartbeat`, { deviceId: dev(u), canHost: true, ...extra });
export const send = async (u: TestUser, roomId: string, text: string, extra: object = {}) => (await ok(u, 'POST', `/rooms/${roomId}/messages`, { clientId: randomUUID(), text, ...extra })).message;
export const texts = async (u: TestUser, roomId: string) => (await ok(u, 'GET', `/rooms/${roomId}/messages`)).messages.map((m: any) => m.text);
export const upload = (u: TestUser, roomId: string, data: Buffer, name = 'plan.png', type = 'image/png', headers: Record<string, string> = {}) =>
  h.app.request(`/v1/chat/rooms/${roomId}/attachments`, {
    method: 'POST',
    headers: { authorization: `Bearer session:${u.id}`, 'x-mb-org': org, 'content-type': type, 'x-mb-file-name': encodeURIComponent(name), ...headers },
    body: new Uint8Array(data),
  });
export const uploaded = async (u: TestUser, roomId: string, data = PNG, name?: string) => ((await (await upload(u, roomId, data, name)).json()) as any).attachment;
export const download = (u: TestUser, id: string) => h.app.request(`/v1/chat/attachments/${id}/content`, { headers: { authorization: `Bearer session:${u.id}`, 'x-mb-org': org } });
export const stream = async (u: TestUser | string, query = '?chat=1') => {
  const s = await h.sse(u, org, query);
  streams.push(s);
  await s.next((f) => f.event === 'ready');
  return s;
};
export const next = async (s: Sse, event: string, pred: (d: any) => boolean = () => true) => JSON.parse((await s.next((f) => f.event === event && pred(JSON.parse(f.data!)))).data!);
/** Everything a stream has received so far. */
export const drain = async (s: Sse) => {
  await s.next(() => false, 60).catch(() => undefined);
  return s.frames.splice(0).filter((f) => f.event).map((f) => ({ event: f.event!, data: JSON.parse(f.data!) }));
};
export const count = async (table: string, where = 'true') => h.db.transaction(async (c) => Number((await c.query(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)).rows[0]!.n));
/** Time passes; everyone listed keeps sending heartbeats, and the server's own sweep runs. */
export const pass = async (ms: number, roomId: string, alive: Array<[TestUser, object?]>) => {
  for (let left = ms; left > 0; left -= 10_000) {
    h.advance(Math.min(left, 10_000));
    for (const [u, extra] of alive) await beat(u, roomId, extra);
    await h.chat.sweep();
  }
};
export const ROOM_TABLES = ['chat_rooms', 'chat_room_users', 'chat_memberships', 'chat_devices', 'chat_messages', 'chat_reactions', 'chat_attachments', 'chat_saved_items', 'chat_saved_attachments'];
