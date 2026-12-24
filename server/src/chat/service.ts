import { randomInt, randomUUID } from 'node:crypto';
import type { SqlClient, SqlDb } from '../db/pgRepo.js';
import { ApiError } from '../errors.js';
import type { ChatEventType, EventBus, ServerEvent } from '../events.js';
import type { Ctx } from '../types.js';
import { ChatKeyError, Keyring, open, roomTag, seal, type ChatKey } from './crypto.js';

/** Wire contract: README, "Live meeting chat". */
export const CHAT_TIMING = { heartbeatMs: 15_000, disconnectGraceMs: 60_000, handoverOfferMs: 30_000, handoverMaxMs: 120_000, frozenMs: 300_000 };
export const CHAT_LIMITS = { maxTextLength: 4000, maxFileBytes: 10 * 1024 * 1024, maxFilesPerMessage: 10, maxRoomFileBytes: 200 * 1024 * 1024, maxParticipants: 100, maxTitleLength: 200 };

const RECONNECTING_MS = 30_000;
const ORPHAN_FILE_MS = 10 * 60_000;
const ATTEMPT_WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS_USER = 5;
const MAX_ATTEMPTS_ORG = 50;
const MESSAGE_WINDOW_MS = 10_000;
const MAX_MESSAGES_IN_WINDOW = 20;
const MAX_REACTIONS_PER_PERSON = 20;
const EXCERPT_LENGTH = 140;

type Row = Record<string, unknown>;
type State = 'active' | 'handover' | 'frozen' | 'ended';
type LostReason = 'removed' | 'timeout' | 'left' | 'org_removed';

export interface Occurrence {
  icalUid: string;
  recurrenceStartUtc: string;
}
export interface HostProof {
  deviceId: string;
  hostEpoch: number;
}
export interface FileMeta {
  name: string;
  mimeType: string;
  kind: 'image' | 'file';
}
interface Person {
  userId: string;
  name: string;
}
/** The user may see seq in (from, to]; to null = still in the room. */
interface Window {
  from: number;
  to: number | null;
  joinedAt: Date;
  revoked: boolean;
}
interface RoomUser {
  invited: boolean;
  wasHost: boolean;
  removed: boolean;
  lastReadSeq: number;
}
interface Device {
  userId: string;
  deviceId: string;
  canHost: boolean;
  online: boolean;
  seenAt: Date;
}
interface Room {
  id: string;
  orgId: string;
  meetingId: string;
  keyId: string;
  wrappedKey: Uint8Array;
  metaEnc: Uint8Array;
  codeEnc: Uint8Array | null;
  state: State;
  recording: 'recording' | 'paused';
  hostUserId: string | null;
  hostDeviceId: string | null;
  hostEpoch: number;
  hostSeenAt: Date;
  hostLostAt: Date | null;
  offerUserId: string | null;
  offerExpiresAt: Date | null;
  declined: string[];
  deadlineAt: Date | null;
  lastSeq: number;
  rev: number;
  startedAt: Date;
  endedAt: Date | null;
}
interface MessageRow {
  id: string;
  seq: number;
  authorId: string;
  clientId: string;
  text: string;
  replyToId: string | null;
  mentions: string[];
  sentAt: string;
}
interface SavedBody {
  text: string;
  source: { messageId: string; author: Person; sentAt: string } | null;
}

const date = (v: unknown): Date | null => (v == null ? null : v instanceof Date ? v : new Date(String(v)));
const iso = (v: unknown): string | null => date(v)?.toISOString() ?? null;
const num = (v: unknown) => Number(v);
const str = (v: unknown): string | null => (v == null ? null : String(v));
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);
const pgCode = (e: unknown) => (e as { code?: string })?.code;
const unique = <T>(xs: T[]) => [...new Set(xs)];

/** Mirrors mb_chat_covers() in schema.sql; events use this one, reads go through RLS. */
const covers = (windows: Window[] | undefined, ...seqs: number[]) => seqs.every((seq) => windows?.some((w) => !w.revoked && seq > w.from && (w.to === null || seq <= w.to)));
const seqsOf = (r: Row) => (r.seqs as unknown[]).map(num);

const notFound = () => new ApiError(404, 'not_found');
const notInTeam = () => new ApiError(403, 'not_an_org_member');

export interface LiveChatDeps {
  db: SqlDb;
  bus: EventBus;
  keys: ChatKey[] | null;
  publicUrl: string;
  now: () => Date;
  leaseTtlMs: number;
}

/**
 * Live meeting chat. One room per recording; the room row is the lock, so every change to a room is one
 * serialized transaction. Time-based transitions (presence, host loss, freeze, purge) run in step(): before
 * every request on a room and from sweep(), always with the injected clock and only from stored timestamps.
 */
export class LiveChatService {
  readonly enabled: boolean;
  private readonly keyring: Keyring | null;
  private readonly bootedAt: Date;
  private readonly queues = new Map<string, Promise<unknown>>();
  /** Open rooms as this process last left them. A room found at another rev was changed by another process, whose events never reached the streams here. */
  private readonly known = new Map<string, { orgId: string; rev: number; people: string[] }>();
  /** Who has to read everything again because of that: org → users. Told by the next sweep, so at most once per sweep. */
  private readonly outdated = new Map<string, Set<string>>();

  constructor(private readonly d: LiveChatDeps) {
    this.keyring = d.keys?.length ? new Keyring(d.keys) : null;
    this.enabled = this.keyring !== null;
    this.bootedAt = d.now();
  }

  // -------------------------------------------------------------------------------------------
  // Room transactions
  // -------------------------------------------------------------------------------------------

  /** One at a time per room, publishing included: events leave in the order the changes were committed. */
  private async serial<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
    const before = this.queues.get(roomId) ?? Promise.resolve();
    const run = before.then(fn, fn);
    const settled = run.catch(() => undefined);
    this.queues.set(roomId, settled);
    try {
      return await run;
    } finally {
      if (this.queues.get(roomId) === settled) this.queues.delete(roomId);
    }
  }

  private async commit<T>(roomId: string, orgId: string | null, fn: (tx: RoomTx) => Promise<T>, { callerId, insert }: { callerId?: string; insert?: (c: SqlClient) => Promise<void> } = {}): Promise<T | null> {
    const now = this.d.now();
    const out = await this.d.db.transaction(async (c) => {
      await insert?.(c);
      const tx = await RoomTx.load(c, this.keyring, this.d, now, roomId, orgId, { callerId });
      if (!tx) return null;
      // Asked again under the room's lock: they may have left the team since the request was let in.
      if (callerId !== undefined && !tx.orgMembers.has(callerId)) throw notInTeam();
      const found = { rev: tx.room.rev, people: tx.audience() };
      const result = await fn(tx);
      return { result, found, ...(await tx.finish()), open: tx.room.state !== 'ended', people: tx.audience(), orgId: tx.room.orgId };
    });
    if (!out) return null;
    const known = this.known.get(roomId);
    if (!insert && (out.open || known) && known?.rev !== out.found.rev) this.markOutdated(out.orgId, [...(known?.people ?? []), ...out.found.people]);
    if (out.open) this.known.set(roomId, { orgId: out.orgId, rev: out.rev, people: out.people });
    else this.known.delete(roomId);
    for (const e of out.events) {
      if (e.type === 'chat.access.lost' || e.type === 'chat.room.ended') for (const u of e.audience) this.d.bus.discardChat(u, roomId);
      this.d.bus.publish(e);
    }
    return out.result;
  }

  private markOutdated(orgId: string, userIds: string[]) {
    let users = this.outdated.get(orgId);
    if (!users) this.outdated.set(orgId, (users = new Set()));
    for (const u of userIds) users.add(u);
  }

  private step(roomId: string, orgId: string | null) {
    return this.commit(roomId, orgId, (tx) => this.advance(tx));
  }

  /** Applies what time did to the room, then runs `fn` on it. The two commit separately: a refused request must not undo a timeout. */
  private withRoom<T>(ctx: Ctx, roomId: string, fn: (tx: RoomTx) => Promise<T>, opts: { ended?: boolean } = {}): Promise<T> {
    return this.serial(roomId, async () => {
      await this.step(roomId, ctx.orgId);
      const out = await this.commit(roomId, ctx.orgId, async (tx) => {
        if (tx.room.state === 'ended' && !opts.ended) throw notFound();
        return { value: await fn(tx) };
      }, { callerId: ctx.userId });
      if (!out) throw notFound();
      return out.value;
    });
  }

  private async sql<T>(fn: (c: SqlClient) => Promise<T>): Promise<T> {
    return this.d.db.transaction(fn);
  }

  // -------------------------------------------------------------------------------------------
  // Clock-driven transitions
  // -------------------------------------------------------------------------------------------

  /** Time the server was down is not the client's silence. */
  private silence(now: Date, seenAt: Date) {
    return now.getTime() - Math.max(seenAt.getTime(), this.bootedAt.getTime());
  }

  private async advance(tx: RoomTx) {
    const { room, now } = tx;
    if (room.state === 'ended') return;
    // Taken out of the team: the database closed their windows already, and what is left of them is their devices.
    for (const userId of unique([...tx.activeUsers(), ...tx.devices.map((x) => x.userId)])) if (!tx.active(userId) || !tx.orgMembers.has(userId)) await tx.endMembership(userId, 'org_removed');

    for (const dev of [...tx.devices]) {
      const silent = this.silence(now, dev.seenAt);
      if (silent >= CHAT_TIMING.disconnectGraceMs) await tx.dropDevice(dev);
      else if (silent > RECONNECTING_MS && dev.online) await tx.setOnline(dev, false);
    }
    for (const userId of tx.activeUsers()) if (!tx.devicesOf(userId).length) await tx.endMembership(userId, 'timeout');

    // The device may still be here as a participant that does not know, or no longer believes, that it is the host.
    const hostSilent = this.silence(now, room.hostSeenAt) >= CHAT_TIMING.disconnectGraceMs;
    if (room.state === 'active' && (hostSilent || !tx.devices.some((x) => x.userId === room.hostUserId && x.deviceId === room.hostDeviceId))) {
      await tx.update({ state: 'handover', host_lost_at: hostSilent ? room.hostSeenAt : now, deadline_at: plus(now, CHAT_TIMING.handoverMaxMs), offer_user_id: null, offer_expires_at: null, declined_user_ids: [] });
    }
    await this.settleOffer(tx);
    if (room.state === 'frozen' && room.deadlineAt && now >= room.deadlineAt) return this.end(tx, 'host_timeout');

    await tx.c.query(
      `DELETE FROM chat_attachments a WHERE a.room_id = $1 AND a.message_id IS NULL AND a.created_at < $2::timestamptz
         AND NOT EXISTS (SELECT 1 FROM chat_saved_attachments s WHERE s.attachment_id = a.id)`,
      [room.id, plus(now, -ORPHAN_FILE_MS).toISOString()],
    );
  }

  /** Expires or replaces the open host offer; freezes the room when there is nobody left to ask. */
  private async settleOffer(tx: RoomTx) {
    const { room, now } = tx;
    const stale = room.offerUserId !== null && (now >= room.offerExpiresAt! || !tx.active(room.offerUserId));
    if (room.state === 'active' && stale) await tx.update({ offer_user_id: null, offer_expires_at: null });
    if (room.state !== 'handover') return;
    if (stale) await tx.update({ declined_user_ids: [...room.declined, room.offerUserId!], offer_user_id: null, offer_expires_at: null });
    if (room.offerUserId && now < room.deadlineAt!) return;
    const next =
      now < room.deadlineAt!
        ? tx
            .activeUsers()
            .filter((u) => !room.declined.includes(u) && tx.devicesOf(u).some((x) => x.canHost))
            .sort((a, b) => tx.current(a)!.joinedAt.getTime() - tx.current(b)!.joinedAt.getTime())[0]
        : undefined;
    if (!next) {
      await tx.update({ state: 'frozen', offer_user_id: null, offer_expires_at: null, deadline_at: plus(now, CHAT_TIMING.frozenMs) });
      return;
    }
    const expires = new Date(Math.min(plus(now, CHAT_TIMING.handoverOfferMs).getTime(), room.deadlineAt!.getTime()));
    await tx.update({ offer_user_id: next, offer_expires_at: expires });
    tx.emit('chat.host.offered', [next], { kind: 'host_lost', offerExpiresAt: expires.toISOString() });
  }

  /** The recording is over: everything that was not saved is deleted in this transaction. */
  private async end(tx: RoomTx, reason: 'stopped' | 'host_timeout'): Promise<number> {
    const { c, room, now } = tx;
    const saved = (await c.query(`SELECT seqs FROM chat_saved_items WHERE room_id = $1`, [room.id])).rows.map(seqsOf);
    for (const u of tx.audience()) tx.emit('chat.room.ended', [u], { reason, savedItems: saved.filter((s) => covers(tx.windows.get(u), ...s)).length });
    await endRoomRows(c, room.id, now);
    room.state = 'ended';
    tx.closed = true;
    return saved.length;
  }

  /**
   * Runs due transitions in every open room. Without the room's key only the purge is possible, and it still happens.
   * Then tells the streams of this process about changes that another one made.
   */
  async sweep(): Promise<void> {
    const now = this.d.now();
    const before = [...this.known.keys()];
    const rooms = await this.sql(async (c) => {
      await c.query(`DELETE FROM chat_join_attempts WHERE at < $1::timestamptz`, [plus(now, -ATTEMPT_WINDOW_MS).toISOString()]);
      return (await c.query(`SELECT id FROM chat_rooms WHERE ended_at IS NULL`)).rows.map((r) => String(r.id));
    }).catch((e) => {
      if (!this.enabled && pgCode(e) === '42P01') return []; // migrations are off and chat was never set up
      throw e;
    });
    for (const id of rooms) {
      try {
        if (!this.keyring) throw new ChatKeyError();
        await this.serial(id, () => this.step(id, null));
      } catch (e) {
        if (e instanceof ChatKeyError) await this.purgeAbandoned(id, now);
        else console.error('[chat] room sweep failed', (e as Error).name, pgCode(e) ?? '');
      }
    }
    const open = new Set(rooms);
    for (const id of before) {
      const ended = open.has(id) ? undefined : this.known.get(id);
      if (!ended) continue;
      this.markOutdated(ended.orgId, ended.people);
      this.known.delete(id);
    }
    for (const [orgId, users] of this.outdated) this.d.bus.publish({ type: 'ready', orgId, audience: [...users], data: { serverTime: this.d.now().toISOString(), orgId } });
    this.outdated.clear();
  }

  private async purgeAbandoned(roomId: string, now: Date) {
    const limit = CHAT_TIMING.disconnectGraceMs + CHAT_TIMING.handoverMaxMs + CHAT_TIMING.frozenMs;
    await this.sql(async (c) => {
      const r = (await c.query(`SELECT started_at, (SELECT max(last_seen_at) FROM chat_devices d WHERE d.room_id = r.id) AS seen FROM chat_rooms r WHERE id = $1 AND ended_at IS NULL FOR UPDATE`, [roomId])).rows[0];
      const seen = r && (date(r.seen) ?? date(r.started_at))!;
      if (seen && now.getTime() - seen.getTime() >= limit) await endRoomRows(c, roomId, now);
    });
  }

  /** Called after the person was taken out of the team and lost their windows with it (trigger mb_chat_member_removed): announces it. */
  async orgMemberRemoved(orgId: string, userId: string): Promise<void> {
    if (!this.enabled) return;
    const open = await this.sql(async (c) =>
      (await c.query(`SELECT DISTINCT r.id FROM chat_rooms r JOIN chat_devices d ON d.room_id = r.id WHERE r.org_id = $1 AND d.user_id = $2 AND r.ended_at IS NULL`, [orgId, userId])).rows.map((r) => String(r.id)),
    );
    for (const id of open) await this.serial(id, () => this.step(id, orgId));
  }

  // -------------------------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------------------------

  async createRoom(ctx: Ctx, input: { meetingId: string; title: string; deviceId: string; inviteeUserIds: string[]; withCode: boolean; occurrence: Occurrence | null }) {
    const invitees = unique(input.inviteeUserIds).filter((u) => u !== ctx.userId);
    if (!invitees.length && !input.withCode) throw new ApiError(422, 'room_not_needed', 'Invite someone from the team or ask for a code');
    const occurrenceMacs = input.occurrence ? this.keyring!.lookups('occurrence', JSON.stringify([ctx.orgId, input.occurrence.icalUid, input.occurrence.recurrenceStartUtc])) : [];

    // A repeat after a lost answer gets the room only while this device is still its host. Anything else would make it record next to a successor.
    const repeated = async () => {
      const existing = await this.sql(async (c) =>
        str(
          (
            await c.query(`SELECT id FROM chat_rooms WHERE org_id = $1 AND ended_at IS NULL AND (meeting_id = $2 OR occurrence_mac = ANY($3::bytea[])) ORDER BY (meeting_id = $2) DESC LIMIT 1`, [ctx.orgId, input.meetingId, occurrenceMacs])
          ).rows[0]?.id,
        ),
      );
      if (!existing) return null;
      const found = await this.withRoom(ctx, existing, async (tx) => {
        const mine = tx.room.meetingId === input.meetingId && tx.isHostDevice(ctx.userId, { deviceId: input.deviceId, hostEpoch: tx.room.hostEpoch });
        return { room: mine ? await tx.view(ctx.userId) : null, roomId: tx.active(ctx.userId) || tx.joinable(ctx.userId) ? existing : null };
      }).catch((e) => {
        if (e instanceof ApiError && e.code === 'not_found') return null; // it just ended
        throw e;
      });
      if (found?.room) return { room: found.room, created: false };
      if (found) throw new ApiError(409, 'room_exists', undefined, found.roomId ? { roomId: found.roomId } : {});
      return null;
    };
    const earlier = await repeated();
    if (earlier) return earlier;

    const id = randomUUID();
    const now = this.d.now();
    const { key, keyId, wrapped } = this.keyring!.newRoomKey(id);
    const meta = seal(key, `${id}|meta`, JSON.stringify({ title: input.title, occurrence: input.occurrence }));
    const insert = async (c: SqlClient) => {
      // Locked: a removal from the team cannot see this room before it is committed, so it has to wait for it.
      const team = (await c.query(`SELECT user_id FROM org_members WHERE org_id = $1 AND user_id = ANY($2::text[]) ORDER BY user_id FOR KEY SHARE`, [ctx.orgId, [ctx.userId, ...invitees]])).rows.map((r) => r.user_id);
      if (!team.includes(ctx.userId)) throw notInTeam();
      if (team.length !== invitees.length + 1) throw new ApiError(422, 'invitee_not_member');
      if (input.occurrence) await this.requireOwnLease(c, ctx, input.occurrence, now);
      await c
        .query(
          `INSERT INTO chat_rooms (id, org_id, meeting_id, occurrence_mac, key_id, wrapped_key, meta_enc, host_user_id, host_device_id, started_at, host_seen_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
          [id, ctx.orgId, input.meetingId, occurrenceMacs[0] ?? null, keyId, wrapped, meta, ctx.userId, input.deviceId, now.toISOString()],
        )
        .catch((e) => {
          throw pgCode(e) === '23505' ? new ApiError(409, 'room_exists') : e;
        });
    };
    const start = async (tx: RoomTx) => {
      for (const u of invitees) await tx.setUser(u, { invited: true });
      await tx.setUser(ctx.userId, { wasHost: true });
      await tx.startMembership(ctx.userId);
      await tx.touchDevice(ctx.userId, input.deviceId, true);
      if (input.withCode) await this.ensureCode(tx);
      return tx.view(ctx.userId);
    };
    try {
      const room = await this.serial(id, () => this.commit(id, ctx.orgId, start, { callerId: ctx.userId, insert }));
      return { room: room!, created: true };
    } catch (e) {
      // Another request made it in the meantime, possibly this device's own first attempt.
      const other = e instanceof ApiError && e.code === 'room_exists' ? await repeated() : null;
      if (other) return other;
      throw e;
    }
  }

  private async requireOrgMembers(c: SqlClient, orgId: string, userIds: string[]) {
    const n = num((await c.query(`SELECT count(*) AS n FROM org_members WHERE org_id = $1 AND user_id = ANY($2::text[])`, [orgId, userIds])).rows[0]!.n);
    if (n !== userIds.length) throw new ApiError(422, 'invitee_not_member');
  }

  /** The occurrence may be stored only when the team server already knows it through the caller's own recording lease. */
  private async requireOwnLease(c: SqlClient, ctx: Ctx, o: Occurrence, now: Date) {
    const r = (
      await c.query(`SELECT holder_user_id FROM recording_leases WHERE org_id = $1 AND ical_uid = $2 AND recurrence_start_utc = $3::timestamptz AND expires_at > $4::timestamptz`, [ctx.orgId, o.icalUid, o.recurrenceStartUtc, now.toISOString()])
    ).rows[0];
    if (!r) throw new ApiError(422, 'occurrence_not_shared');
    if (r.holder_user_id !== ctx.userId) throw new ApiError(409, 'recording_lease_held');
  }

  async listRooms(ctx: Ctx) {
    const ids = await this.openRoomIds(ctx, false);
    const rooms = [];
    for (const id of ids) {
      const room = await this.withRoom(ctx, id, async (tx) => (tx.active(ctx.userId) || tx.joinable(ctx.userId) ? tx.view(ctx.userId) : null)).catch((e) => {
        if (e instanceof ApiError && e.code === 'not_found') return null;
        throw e;
      });
      if (room) rooms.push(room);
    }
    return { rooms, serverTime: this.d.now().toISOString() };
  }

  private openRoomIds(ctx: Ctx, joinedOnly: boolean): Promise<string[]> {
    return this.sql(async (c) =>
      (
        await c.query(
          `SELECT r.id FROM chat_rooms r WHERE r.org_id = $1 AND r.ended_at IS NULL AND (
             EXISTS (SELECT 1 FROM chat_memberships m WHERE m.room_id = r.id AND m.user_id = $2 AND m.to_seq IS NULL)
             OR (NOT $3::boolean AND EXISTS (SELECT 1 FROM chat_room_users u WHERE u.room_id = r.id AND u.user_id = $2 AND (u.invited OR u.was_host) AND NOT u.removed)))
           ORDER BY r.started_at, r.id`,
          [ctx.orgId, ctx.userId, joinedOnly],
        )
      ).rows.map((r) => String(r.id)),
    );
  }

  getRoom(ctx: Ctx, roomId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      if (!tx.active(ctx.userId) && !tx.joinable(ctx.userId)) throw notFound();
      return tx.view(ctx.userId);
    });
  }

  rename(ctx: Ctx, roomId: string, host: HostProof, title: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireHost(ctx.userId, host);
      await tx.update({ meta_enc: seal(tx.key, `${roomId}|meta`, JSON.stringify({ ...tx.meta(), title })) });
      return tx.view(ctx.userId);
    });
  }

  invite(ctx: Ctx, roomId: string, host: HostProof, userIds: string[]) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireHost(ctx.userId, host);
      const ids = unique(userIds).filter((u) => u !== ctx.userId);
      await this.requireOrgMembers(tx.c, ctx.orgId, ids);
      for (const u of ids) if (!tx.users.get(u)?.removed) await tx.setUser(u, { invited: true });
      return tx.view(ctx.userId);
    });
  }

  createCode(ctx: Ctx, roomId: string, host: HostProof) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireHost(ctx.userId, host);
      await this.ensureCode(tx);
      return tx.view(ctx.userId);
    });
  }

  private async ensureCode(tx: RoomTx) {
    if (tx.room.codeEnc) return;
    for (let i = 0; i < 20; i++) {
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      const macs = this.keyring!.lookups('code', `${tx.room.orgId}|${code}`);
      if ((await tx.c.query(`SELECT 1 AS x FROM chat_rooms WHERE org_id = $1 AND ended_at IS NULL AND code_mac = ANY($2::bytea[])`, [tx.room.orgId, macs])).rows.length) continue;
      await tx.update({ code_mac: macs[0]!, code_enc: seal(tx.key, `${tx.room.id}|code`, code) });
      return;
    }
    throw new Error('no free chat code');
  }

  // -------------------------------------------------------------------------------------------
  // Joining and presence
  // -------------------------------------------------------------------------------------------

  join(ctx: Ctx, roomId: string, deviceId: string, canHost: boolean) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const { userId } = ctx;
      if (tx.active(userId)) {
        // After a removal the code is the only way in, for each device.
        if (tx.users.get(userId)?.removed && !tx.devicesOf(userId).some((x) => x.deviceId === deviceId)) throw new ApiError(403, 'code_required');
      } else if (tx.joinable(userId)) await tx.startMembership(userId);
      else throw notFound();
      await tx.touchDevice(userId, deviceId, canHost);
      return tx.view(userId);
    });
  }

  async joinByCode(ctx: Ctx, code: string, deviceId: string, canHost: boolean) {
    const now = this.d.now();
    const since = plus(now, -ATTEMPT_WINDOW_MS).toISOString();
    const macs = this.keyring!.lookups('code', `${ctx.orgId}|${code}`);
    const miss = (c: SqlClient) => c.query(`INSERT INTO chat_join_attempts (org_id, user_id, at) VALUES ($1, $2, $3)`, [ctx.orgId, ctx.userId, now.toISOString()]);
    // The lock makes "count, then try" one step, so parallel guesses cannot slip past the limit.
    const found = await this.sql(async (c): Promise<{ roomId: string } | { retryAfterMs: number } | null> => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 77002))`, [ctx.orgId]);
      const at = (await c.query(`SELECT user_id, at FROM chat_join_attempts WHERE org_id = $1 AND at > $2::timestamptz ORDER BY at DESC`, [ctx.orgId, since])).rows;
      const mine = at.filter((r) => r.user_id === ctx.userId);
      const blocking = mine[MAX_ATTEMPTS_USER - 1] ?? at[MAX_ATTEMPTS_ORG - 1];
      if (blocking) return { retryAfterMs: date(blocking.at)!.getTime() + ATTEMPT_WINDOW_MS - now.getTime() };
      const r = (await c.query(`SELECT id FROM chat_rooms WHERE org_id = $1 AND ended_at IS NULL AND code_mac = ANY($2::bytea[])`, [ctx.orgId, macs])).rows[0];
      if (r) return { roomId: String(r.id) };
      await miss(c);
      return null;
    });
    if (found && 'retryAfterMs' in found) throw new ApiError(429, 'too_many_attempts', undefined, { retryAfterMs: Math.max(1, found.retryAfterMs) });
    if (!found) throw new ApiError(404, 'invalid_code');
    try {
      return await this.withRoom(ctx, found.roomId, async (tx) => {
        if (!tx.active(ctx.userId)) await tx.startMembership(ctx.userId);
        await tx.touchDevice(ctx.userId, deviceId, canHost);
        return tx.view(ctx.userId);
      });
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'not_found')) throw e;
      await this.sql(miss); // the room ended while its code was being typed
      throw new ApiError(404, 'invalid_code');
    }
  }

  async heartbeat(ctx: Ctx, roomId: string, input: { deviceId: string; canHost: boolean; hostEpoch?: number }) {
    // Refusals are returned, not thrown: a former host's heartbeat still counts as their presence.
    const r = await this.withRoom(ctx, roomId, async (tx) => {
      const { userId } = ctx;
      const device = tx.active(userId) ? tx.devicesOf(userId).find((x) => x.deviceId === input.deviceId) : undefined;
      if (!tx.active(userId) && !tx.joinable(userId)) return notFound();
      if (device) await tx.touchDevice(userId, input.deviceId, input.canHost);
      if (input.hostEpoch !== undefined) {
        if (!tx.isHostDevice(userId, { deviceId: input.deviceId, hostEpoch: input.hostEpoch })) return tx.notHost();
        // Only this keeps the recording going. A device that lost the answer to its claim sends no epoch, and the normal handover follows.
        await tx.hostSeen();
      }
      if (!tx.active(userId)) return new ApiError(403, 'join_required');
      if (!device) return new ApiError(409, 'device_not_joined');
      return { ok: true, rev: tx.nextRev(), state: tx.room.state, hostEpoch: tx.room.hostEpoch, serverTime: tx.now.toISOString() };
    });
    if (r instanceof ApiError) throw r;
    return r;
  }

  leave(ctx: Ctx, roomId: string, deviceId: string, allDevices: boolean) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const { userId } = ctx;
      tx.requireActive(userId);
      const leaving = tx.devicesOf(userId).filter((x) => allDevices || x.deviceId === deviceId);
      if (tx.room.state === 'active' && tx.room.hostUserId === userId && leaving.some((x) => x.deviceId === tx.room.hostDeviceId)) throw new ApiError(409, 'host_cannot_leave');
      for (const dev of leaving) await tx.dropDevice(dev);
      const left = !tx.devicesOf(userId).length;
      if (left) await tx.endMembership(userId, 'left');
      await this.settleOffer(tx);
      return { ok: true, left };
    });
  }

  removeParticipant(ctx: Ctx, roomId: string, host: HostProof, userId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireHost(ctx.userId, host);
      if (userId === ctx.userId) throw new ApiError(422, 'cannot_remove_self');
      if (!tx.active(userId) && !tx.joinable(userId)) throw new ApiError(422, 'not_a_participant');
      await tx.endMembership(userId, 'removed');
      await this.settleOffer(tx);
      return tx.view(ctx.userId);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Recording and host role
  // -------------------------------------------------------------------------------------------

  setRecording(ctx: Ctx, roomId: string, host: HostProof, recording: 'recording' | 'paused') {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireHost(ctx.userId, host);
      if (tx.room.recording !== recording) await tx.update({ recording });
      return tx.view(ctx.userId);
    });
  }

  stop(ctx: Ctx, roomId: string, host: HostProof) {
    return this.withRoom(ctx, roomId, async (tx) => {
      // Also after a lost connection, as long as nobody took over: the epoch still names this device.
      if (!tx.isHostDevice(ctx.userId, host, true)) tx.requireHost(ctx.userId, host);
      return { ok: true, savedItems: await this.end(tx, 'stopped') };
    });
  }

  claimHost(ctx: Ctx, roomId: string, deviceId: string, micConfirmed: boolean) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const { room, now } = tx;
      const { userId } = ctx;
      const active = tx.active(userId);
      if (!active && !tx.joinable(userId)) throw notFound();
      if (!micConfirmed) throw new ApiError(422, 'mic_confirmation_required');
      const formerHost = !!tx.users.get(userId)?.wasHost && !tx.users.get(userId)?.removed;
      const offered = active && room.offerUserId === userId;
      const allowed = offered || (room.state === 'handover' && formerHost) || (room.state === 'frozen' && (active || formerHost));
      if (!allowed) throw new ApiError(409, 'claim_not_available', undefined, { host: tx.hostPerson() });

      const previous = room.hostUserId;
      const recordingGap = room.hostLostAt ? { fromAt: room.hostLostAt.toISOString(), toAt: now.toISOString() } : null;
      if (!active) await tx.startMembership(userId);
      await tx.touchDevice(userId, deviceId, true);
      await tx.setUser(userId, { wasHost: true });
      await tx.update({
        state: 'active',
        recording: 'recording',
        host_user_id: userId,
        host_device_id: deviceId,
        host_epoch: room.hostEpoch + 1,
        host_seen_at: now,
        host_lost_at: null,
        offer_user_id: null,
        offer_expires_at: null,
        declined_user_ids: [],
        deadline_at: null,
      });
      await this.moveLease(tx, previous, userId);
      return { room: await tx.view(userId), recordingGap };
    });
  }

  /** Hands the old host's recording lease on. Never creates one, and never takes a running lease from a third person. */
  private async moveLease(tx: RoomTx, from: string | null, to: string) {
    const o = tx.meta().occurrence;
    if (!o || from === to) return;
    const r = (
      await tx.c.query(
        `UPDATE recording_leases SET holder_user_id = $4, holder_name = $5, expires_at = $6::timestamptz, updated_at = $7::timestamptz
         WHERE org_id = $1 AND ical_uid = $2 AND recurrence_start_utc = $3::timestamptz AND holder_user_id = $8 RETURNING *`,
        [tx.room.orgId, o.icalUid, o.recurrenceStartUtc, to, tx.name(to), plus(tx.now, this.d.leaseTtlMs).toISOString(), tx.now.toISOString(), from],
      )
    ).rows[0];
    if (!r) return;
    const lease = {
      orgId: tx.room.orgId,
      icalUid: String(r.ical_uid),
      recurrenceStartUtc: iso(r.recurrence_start_utc),
      meetingId: str(r.meeting_id),
      holderUserId: String(r.holder_user_id),
      holderName: String(r.holder_name),
      expiresAt: iso(r.expires_at),
      updatedAt: iso(r.updated_at),
    };
    const team = (await tx.c.query(`SELECT user_id FROM org_members WHERE org_id = $1`, [tx.room.orgId])).rows.map((x) => String(x.user_id));
    tx.events.push({ type: 'lease.updated', orgId: tx.room.orgId, audience: team, data: { state: 'held', lease } });
  }

  declineHost(ctx: Ctx, roomId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      if (tx.room.offerUserId !== ctx.userId) throw new ApiError(409, 'claim_not_available', undefined, { host: tx.hostPerson() });
      await tx.update({ declined_user_ids: [...tx.room.declined, ctx.userId], offer_user_id: null, offer_expires_at: null });
      await this.settleOffer(tx);
      return { ok: true };
    });
  }

  transferHost(ctx: Ctx, roomId: string, host: HostProof, userId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireHost(ctx.userId, host);
      if (userId === ctx.userId || !tx.active(userId)) throw new ApiError(422, 'not_a_participant');
      if (!tx.devicesOf(userId).some((x) => x.canHost)) throw new ApiError(422, 'cannot_host');
      const expires = plus(tx.now, CHAT_TIMING.handoverOfferMs);
      await tx.update({ offer_user_id: userId, offer_expires_at: expires });
      tx.emit('chat.host.offered', [userId], { kind: 'transfer', offerExpiresAt: expires.toISOString() });
      return tx.view(ctx.userId);
    });
  }

  requestHost(ctx: Ctx, roomId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      if (tx.room.state !== 'active' || tx.room.hostUserId === ctx.userId) throw new ApiError(409, 'claim_not_available', undefined, { host: tx.hostPerson() });
      tx.emit('chat.host.requested', [tx.room.hostUserId!], { from: tx.person(ctx.userId) });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------------------------

  listMessages(ctx: Ctx, roomId: string, q: { after?: number; before?: number; limit: number }) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      const rev = tx.nextRev();
      return asUser(tx.c, ctx, async () => {
        const forward = q.after !== undefined;
        const rows = (
          await tx.c.query(
            `SELECT * FROM chat_messages WHERE room_id = $1 AND seq > $2 AND seq < $3 ORDER BY seq ${forward ? 'ASC' : 'DESC'} LIMIT $4`,
            [roomId, q.after ?? 0, q.before ?? Number.MAX_SAFE_INTEGER, q.limit + 1],
          )
        ).rows;
        const hasMore = rows.length > q.limit;
        const page = rows.slice(0, q.limit);
        if (!forward) page.reverse();
        const views = await tx.hydrate(page);
        return { messages: views.map((v) => v.for(ctx.userId)), hasMore, rev };
      });
    });
  }

  sendMessage(ctx: Ctx, roomId: string, input: { clientId: string; text: string; replyToId: string | null; mentions: string[]; attachmentIds: string[] }) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const { c, room, now } = tx;
      const { userId } = ctx;
      tx.requireActive(userId);
      const repeat = (await c.query(`SELECT * FROM chat_messages WHERE room_id = $1 AND author_user_id = $2 AND client_id = $3`, [roomId, userId, input.clientId])).rows;
      if (repeat.length) return { message: (await tx.hydrate(repeat))[0]!.for(userId), created: false };
      tx.requireWritable();
      const recent = num((await c.query(`SELECT count(*) AS n FROM chat_messages WHERE room_id = $1 AND author_user_id = $2 AND sent_at > $3::timestamptz`, [roomId, userId, plus(now, -MESSAGE_WINDOW_MS).toISOString()])).rows[0]!.n);
      if (recent >= MAX_MESSAGES_IN_WINDOW) throw new ApiError(429, 'too_many_messages', undefined, { retryAfterMs: MESSAGE_WINDOW_MS });
      const mentions = unique(input.mentions);
      if (mentions.some((u) => !tx.active(u))) throw new ApiError(422, 'mention_not_participant');
      if (input.replyToId) {
        const parent = (await c.query(`SELECT seq FROM chat_messages WHERE id = $1 AND room_id = $2`, [input.replyToId, roomId])).rows[0];
        if (!parent || !covers(tx.windows.get(userId), num(parent.seq))) throw new ApiError(422, 'reply_not_found');
      }
      const id = randomUUID();
      const seq = await tx.takeSeq();
      const inserted = await c.query(
        `INSERT INTO chat_messages (id, room_id, seq, author_user_id, client_id, text_enc, reply_to_id, mentions, sent_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [id, roomId, seq, userId, input.clientId, seal(tx.key, `${roomId}|message|${id}`, input.text), input.replyToId, mentions, now.toISOString()],
      );
      const files = unique(input.attachmentIds);
      for (const [i, fileId] of files.entries()) {
        const r = await c.query(`UPDATE chat_attachments SET message_id = $1, seq = $2, position = $3 WHERE id = $4 AND room_id = $5 AND uploader_user_id = $6 AND seq IS NULL RETURNING id`, [id, seq, i, fileId, roomId, userId]);
        if (!r.rows.length) throw new ApiError(422, 'attachment_not_found');
      }
      const view = (await tx.hydrate(inserted.rows))[0]!;
      for (const u of tx.viewersOf(seq)) tx.emit('chat.message.created', [u], { message: view.for(u) });
      return { message: view.for(userId), created: true };
    });
  }

  deleteMessage(ctx: Ctx, roomId: string, messageId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const row = await tx.visibleMessage(ctx.userId, messageId);
      tx.requireWritable();
      if (row.author_user_id !== ctx.userId && !(tx.room.state === 'active' && tx.room.hostUserId === ctx.userId)) throw new ApiError(403, 'not_allowed');
      const seq = num(row.seq);
      const pins = (await tx.c.query(`DELETE FROM chat_saved_items WHERE message_id = $1 AND kind = 'pin' RETURNING id, seqs`, [messageId])).rows;
      await tx.c.query(`DELETE FROM chat_attachments a WHERE a.message_id = $1 AND NOT EXISTS (SELECT 1 FROM chat_saved_attachments s WHERE s.attachment_id = a.id)`, [messageId]);
      await tx.c.query(`DELETE FROM chat_messages WHERE id = $1`, [messageId]);
      const viewers = tx.viewersOf(seq);
      tx.emit('chat.message.deleted', viewers, { messageId });
      for (const p of pins) tx.emit('chat.saved.deleted', tx.viewersOf(...seqsOf(p)), { itemId: String(p.id) });
      return { ok: true };
    });
  }

  react(ctx: Ctx, roomId: string, messageId: string, emoji: string, on: boolean) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const row = await tx.visibleMessage(ctx.userId, messageId);
      tx.requireWritable();
      const tag = roomTag(tx.key, `${messageId}|${ctx.userId}|${emoji}`);
      let changed: boolean;
      if (on) {
        const n = num((await tx.c.query(`SELECT count(*) AS n FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji_tag <> $3`, [messageId, ctx.userId, tag])).rows[0]!.n);
        if (n >= MAX_REACTIONS_PER_PERSON) throw new ApiError(422, 'too_many_reactions');
        changed = !(await tx.c.query(`SELECT 1 AS x FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji_tag = $3`, [messageId, ctx.userId, tag])).rows.length;
        if (changed)
          await tx.c.query(`INSERT INTO chat_reactions (message_id, user_id, emoji_tag, emoji_enc, seq, created_at) VALUES ($1, $2, $3, $4, $5, $6)`, [
            messageId,
            ctx.userId,
            tag,
            seal(tx.key, `${roomId}|reaction|${messageId}|${ctx.userId}`, emoji),
            await tx.takeSeq(),
            tx.now.toISOString(),
          ]);
      } else {
        changed = (await tx.c.query(`DELETE FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji_tag = $3 RETURNING message_id`, [messageId, ctx.userId, tag])).rows.length > 0;
      }
      return { message: await tx.messageChanged(row, ctx.userId, changed) };
    });
  }

  markRead(ctx: Ctx, roomId: string, seq: number) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      const before = tx.users.get(ctx.userId)?.lastReadSeq ?? 0;
      const lastReadSeq = Math.max(before, Math.min(seq, tx.room.lastSeq));
      if (lastReadSeq !== before) await tx.setUser(ctx.userId, { lastReadSeq });
      const unread = (await tx.unread()).get(ctx.userId) ?? { count: 0, mentions: 0 };
      if (lastReadSeq !== before) tx.emit('chat.read', [ctx.userId], { lastReadSeq, unread });
      return { lastReadSeq, unread };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Files
  // -------------------------------------------------------------------------------------------

  /** Refuses before a large body is read. */
  assertCanUpload(ctx: Ctx, roomId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      tx.requireWritable();
    });
  }

  addAttachment(ctx: Ctx, roomId: string, meta: FileMeta, data: Buffer) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      tx.requireWritable();
      const used = num((await tx.c.query(`SELECT coalesce(sum(size_bytes), 0) AS n FROM chat_attachments WHERE room_id = $1`, [roomId])).rows[0]!.n);
      if (used + data.length > CHAT_LIMITS.maxRoomFileBytes) throw new ApiError(413, 'room_storage_full');
      const id = randomUUID();
      await tx.c.query(`INSERT INTO chat_attachments (id, room_id, uploader_user_id, meta_enc, data_enc, size_bytes, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
        id,
        roomId,
        ctx.userId,
        seal(tx.key, `${roomId}|file-meta|${id}`, JSON.stringify(meta)),
        seal(tx.key, `${roomId}|file|${id}`, data),
        data.length,
        tx.now.toISOString(),
      ]);
      return { attachment: { id, ...meta, sizeBytes: data.length } };
    });
  }

  async readAttachment(ctx: Ctx, attachmentId: string): Promise<{ meta: FileMeta; data: Buffer }> {
    const roomId = await this.sql(async (c) => str((await c.query(`SELECT room_id FROM chat_attachments WHERE id = $1`, [attachmentId])).rows[0]?.room_id));
    if (!roomId) throw notFound();
    return this.withRoom(
      ctx,
      roomId,
      async (tx) => {
        const r = (await asUser(tx.c, ctx, () => tx.c.query(`SELECT meta_enc, data_enc FROM chat_attachments WHERE id = $1`, [attachmentId]))).rows[0];
        if (!r) throw notFound();
        return { meta: tx.fileMeta(attachmentId, r.meta_enc as Uint8Array), data: open(tx.key, `${roomId}|file|${attachmentId}`, r.data_enc as Uint8Array) };
      },
      { ended: true },
    );
  }

  // -------------------------------------------------------------------------------------------
  // Saved items: pins, internal notes, tasks
  // -------------------------------------------------------------------------------------------

  pin(ctx: Ctx, roomId: string, messageId: string) {
    return this.withRoom(ctx, roomId, async (tx) => {
      const row = await tx.visibleMessage(ctx.userId, messageId);
      // A pin made while this person was away stays unknown to them: they get one of their own.
      const old = (await tx.c.query(`SELECT * FROM chat_saved_items WHERE message_id = $1 AND kind = 'pin' ORDER BY created_at, id`, [messageId])).rows.filter((r) => tx.eligible(ctx.userId, ...seqsOf(r))).slice(0, 1);
      if (old.length) return { item: (await tx.savedViews(old))[0]!, created: false };
      tx.requireWritable();
      const text = tx.messageRow(row).text;
      const item = await this.insertSaved(tx, ctx.userId, { kind: 'pin', text, message: row, keepAttachments: true, assigneeUserId: null, dueAt: null });
      await tx.messageChanged(row, ctx.userId, true);
      return { item, created: true };
    });
  }

  addSaved(ctx: Ctx, roomId: string, input: { kind: 'note' | 'task'; text: string; messageId: string | null; keepAttachments: boolean; assigneeUserId?: string | null; dueAt?: string | null }) {
    return this.withRoom(ctx, roomId, async (tx) => {
      tx.requireActive(ctx.userId);
      tx.requireWritable();
      const message = input.messageId ? await tx.visibleMessage(ctx.userId, input.messageId) : null;
      return { item: await this.insertSaved(tx, ctx.userId, { ...input, message, assigneeUserId: input.assigneeUserId ?? null, dueAt: input.dueAt ?? null }) };
    });
  }

  private async insertSaved(tx: RoomTx, userId: string, input: { kind: 'pin' | 'note' | 'task'; text: string; message: Row | null; keepAttachments: boolean; assigneeUserId: string | null; dueAt: string | null }) {
    const id = randomUUID();
    const msg = input.message ? tx.messageRow(input.message) : null;
    // Only people who were there for the message and are here now may see it.
    const seqs = [...(msg ? [msg.seq] : []), await tx.takeSeq()];
    if (input.assigneeUserId && !tx.eligible(input.assigneeUserId, ...seqs)) throw new ApiError(422, 'assignee_not_eligible');
    if (msg) await tx.loadNames([msg.authorId]);
    const body: SavedBody = { text: input.text, source: msg ? { messageId: msg.id, author: tx.person(msg.authorId), sentAt: msg.sentAt } : null };
    const { rows } = await tx.c.query(
      `INSERT INTO chat_saved_items (id, org_id, room_id, kind, seqs, message_id, creator_user_id, body_enc, assignee_user_id, due_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11) RETURNING *`,
      [id, tx.room.orgId, tx.room.id, input.kind, seqs, msg?.id ?? null, userId, tx.sealSaved(id, body), input.assigneeUserId, input.dueAt, tx.now.toISOString()],
    );
    if (msg && input.keepAttachments) await tx.c.query(`INSERT INTO chat_saved_attachments (item_id, attachment_id) SELECT $1, id FROM chat_attachments WHERE message_id = $2`, [id, msg.id]);
    const item = (await tx.savedViews(rows))[0]!;
    tx.emit('chat.saved.updated', tx.viewersOf(...seqs), { item });
    return item;
  }

  async listSaved(ctx: Ctx, q: { roomId?: string; meetingId?: string }) {
    // Settle presence first, so RLS decides on who is really still in the room.
    for (const id of await this.openRoomIds(ctx, true)) await this.serial(id, () => this.step(id, ctx.orgId));
    return this.sql(async (c) => {
      const visible = await asUser(c, ctx, async () => ({
        items: (await c.query(`SELECT * FROM chat_saved_items WHERE org_id = $1 AND ($2::text IS NULL OR room_id = $2) ORDER BY created_at, id`, [ctx.orgId, q.roomId ?? null])).rows,
      }));
      const items: SavedView[] = [];
      const rooms = [];
      for (const roomId of unique(visible.items.map((r) => String(r.room_id)))) {
        const tx = await RoomTx.load(c, this.keyring, this.d, this.d.now(), roomId, ctx.orgId, { lock: false });
        if (!tx) continue; // the last item was just deleted
        if (q.meetingId !== undefined && tx.room.meetingId !== q.meetingId) continue;
        items.push(...(await tx.savedViews(visible.items.filter((r) => r.room_id === roomId))));
        const { title, occurrence } = tx.meta();
        rooms.push({ id: roomId, meetingId: tx.room.meetingId, occurrence, title, startedAt: tx.room.startedAt.toISOString(), endedAt: tx.room.endedAt?.toISOString() ?? null });
      }
      return { items, rooms };
    });
  }

  private withSaved<T>(ctx: Ctx, itemId: string, fn: (tx: RoomTx, row: Row) => Promise<T>): Promise<T> {
    return this.sql(async (c) => str((await c.query(`SELECT room_id FROM chat_saved_items WHERE id = $1`, [itemId])).rows[0]?.room_id)).then((roomId) => {
      if (!roomId) throw notFound();
      return this.withRoom(
        ctx,
        roomId,
        async (tx) => {
          const row = (await asUser(tx.c, ctx, () => tx.c.query(`SELECT * FROM chat_saved_items WHERE id = $1`, [itemId]))).rows[0];
          if (!row) throw notFound();
          if (tx.room.state !== 'ended') tx.requireWritable();
          return fn(tx, row);
        },
        { ended: true },
      );
    });
  }

  patchSaved(ctx: Ctx, itemId: string, input: { baseVersion: number; text?: string; done?: boolean; assigneeUserId?: string | null; dueAt?: string | null }) {
    return this.withSaved(ctx, itemId, async (tx, row) => {
      if (row.kind === 'pin') throw new ApiError(422, 'pin_is_immutable');
      if (row.kind === 'note' && row.creator_user_id !== ctx.userId) throw new ApiError(403, 'not_allowed');
      if (row.kind === 'note' && (input.done !== undefined || input.assigneeUserId !== undefined || input.dueAt !== undefined)) throw new ApiError(422, 'not_a_task');
      if (num(row.version) !== input.baseVersion) throw new ApiError(409, 'version_conflict', undefined, { item: (await tx.savedViews([row]))[0]! });
      const old = tx.savedBody(row);
      const newAssignee = input.assigneeUserId !== undefined && input.assigneeUserId !== str(row.assignee_user_id);
      const newContent = newAssignee || (input.text !== undefined && input.text !== old.text) || (input.dueAt !== undefined && iso(input.dueAt) !== iso(row.due_at));
      const before = seqsOf(row);
      // New content is for people who are here now. After the meeting nobody is: then it counts from the editor's last
      // moment in the chat, as that is what the words may be about. Ticking a task off is no content.
      const seqs = newContent ? unique([...before, tx.room.state === 'ended' ? tx.lastSeqSeenBy(ctx.userId) : await tx.takeSeq()]) : before;
      if (newAssignee && input.assigneeUserId && !tx.eligible(input.assigneeUserId, ...seqs)) throw new ApiError(422, 'assignee_not_eligible');
      const body = input.text === undefined ? (row.body_enc as Uint8Array) : tx.sealSaved(itemId, { ...old, text: input.text });
      const { rows } = await tx.c.query(
        `UPDATE chat_saved_items SET body_enc = $2, done = $3, assignee_user_id = $4, due_at = $5, version = version + 1, updated_at = $6, seqs = $7 WHERE id = $1 RETURNING *`,
        [itemId, body, input.done ?? Boolean(row.done), input.assigneeUserId === undefined ? row.assignee_user_id : input.assigneeUserId, input.dueAt === undefined ? iso(row.due_at) : input.dueAt, tx.now.toISOString(), seqs],
      );
      const item = (await tx.savedViews(rows))[0]!;
      const viewers = tx.viewersOf(...seqs);
      tx.emit('chat.saved.updated', viewers, { item });
      tx.emit('chat.saved.deleted', tx.viewersOf(...before).filter((u) => !viewers.includes(u)), { itemId });
      return { item };
    });
  }

  deleteSaved(ctx: Ctx, itemId: string) {
    return this.withSaved(ctx, itemId, async (tx, row) => {
      const { c, room } = tx;
      const author = tx.savedBody(row).source?.author.userId;
      const allowed = row.creator_user_id === ctx.userId || (row.kind === 'pin' && author === ctx.userId) || (room.state === 'active' && room.hostUserId === ctx.userId);
      if (!allowed) throw new ApiError(403, 'not_allowed');
      const files = (await c.query(`DELETE FROM chat_saved_attachments WHERE item_id = $1 RETURNING attachment_id`, [itemId])).rows.map((r) => String(r.attachment_id));
      await c.query(`DELETE FROM chat_saved_items WHERE id = $1`, [itemId]);
      // A file stays while its message or another saved item still has it.
      await c.query(`DELETE FROM chat_attachments a WHERE a.id = ANY($1::text[]) AND a.message_id IS NULL AND NOT EXISTS (SELECT 1 FROM chat_saved_attachments s WHERE s.attachment_id = a.id)`, [files]);
      tx.emit('chat.saved.deleted', tx.viewersOf(...seqsOf(row)), { itemId });
      if (room.state === 'ended') {
        await deleteEmptyRoom(c, room.id);
      } else if (row.kind === 'pin') {
        const message = (await c.query(`SELECT * FROM chat_messages WHERE id = $1`, [row.message_id])).rows[0];
        if (message) await tx.messageChanged(message, ctx.userId, true);
      }
      return { ok: true };
    });
  }
}

// ---------------------------------------------------------------------------------------------
// SQL helpers
// ---------------------------------------------------------------------------------------------

/** Runs `fn` as mb_app with the caller set, so row-level security decides what it returns. */
async function asUser<T>(c: SqlClient, ctx: Ctx, fn: () => Promise<T>): Promise<T> {
  await c.query(`SELECT set_config('app.current_user_id', $1, true), set_config('app.current_org_id', $2, true)`, [ctx.userId, ctx.orgId]);
  await c.query('SET LOCAL ROLE mb_app');
  const out = await fn();
  await c.query('RESET ROLE');
  return out;
}

const deleteEmptyRoom = (c: SqlClient, roomId: string) => c.query(`DELETE FROM chat_rooms r WHERE r.id = $1 AND r.ended_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chat_saved_items i WHERE i.room_id = r.id)`, [roomId]);

/** Needs no key, so it also works when the key is gone. */
async function endRoomRows(c: SqlClient, roomId: string, now: Date) {
  await c.query(
    `UPDATE chat_rooms SET state = 'ended', ended_at = $2, code_mac = NULL, code_enc = NULL, occurrence_mac = NULL, host_user_id = NULL, host_device_id = NULL, host_lost_at = NULL,
       offer_user_id = NULL, offer_expires_at = NULL, declined_user_ids = '{}', deadline_at = NULL WHERE id = $1`,
    [roomId, now.toISOString()],
  );
  await deleteEmptyRoom(c, roomId);
  await c.query(`DELETE FROM chat_attachments a WHERE a.room_id = $1 AND NOT EXISTS (SELECT 1 FROM chat_saved_attachments s WHERE s.attachment_id = a.id)`, [roomId]);
  await c.query(`DELETE FROM chat_messages WHERE room_id = $1`, [roomId]);
  await c.query(`DELETE FROM chat_devices WHERE room_id = $1`, [roomId]);
  await c.query(`DELETE FROM chat_room_users WHERE room_id = $1`, [roomId]);
  await c.query(`UPDATE chat_memberships SET to_seq = (SELECT last_seq FROM chat_rooms WHERE id = $1) WHERE room_id = $1 AND to_seq IS NULL`, [roomId]);
  // Keep the windows of people who can still open a saved item: all of theirs, as later edits count from the last one.
  await c.query(
    `DELETE FROM chat_memberships m WHERE m.room_id = $1 AND (m.revoked OR NOT EXISTS (SELECT 1 FROM chat_saved_items i WHERE i.room_id = m.room_id AND mb_chat_was_there(m.room_id, m.user_id, i.seqs)))`,
    [roomId],
  );
}

// ---------------------------------------------------------------------------------------------
// One room inside one transaction
// ---------------------------------------------------------------------------------------------

type AttachmentView = FileMeta & { id: string; sizeBytes: number };
type SavedView = ReturnType<RoomTx['savedView']>;

class RoomTx {
  readonly users = new Map<string, RoomUser>();
  readonly windows = new Map<string, Window[]>();
  devices: Device[] = [];
  readonly orgMembers = new Set<string>();
  readonly events: ServerEvent[] = [];
  /** The room was ended in this transaction: no room update follows. */
  closed = false;
  private readonly names = new Map<string, string>();
  private roomChanged = false;
  private roomKey: Buffer | null = null;

  private constructor(
    readonly c: SqlClient,
    private readonly keyring: Keyring | null,
    private readonly d: LiveChatDeps,
    readonly now: Date,
    readonly room: Room,
  ) {}

  static async load(c: SqlClient, keyring: Keyring | null, d: LiveChatDeps, now: Date, roomId: string, orgId: string | null, { lock = true, callerId }: { lock?: boolean; callerId?: string } = {}): Promise<RoomTx | null> {
    const r = (await c.query(`SELECT * FROM chat_rooms WHERE id = $1 AND ($2::text IS NULL OR org_id = $2) ${lock ? 'FOR UPDATE' : ''}`, [roomId, orgId])).rows[0];
    if (!r) return null;
    const tx = new RoomTx(c, keyring, d, now, {
      id: String(r.id),
      orgId: String(r.org_id),
      meetingId: String(r.meeting_id),
      keyId: String(r.key_id),
      wrappedKey: r.wrapped_key as Uint8Array,
      metaEnc: r.meta_enc as Uint8Array,
      codeEnc: (r.code_enc as Uint8Array | null) ?? null,
      state: r.state as State,
      recording: r.recording as Room['recording'],
      hostUserId: str(r.host_user_id),
      hostDeviceId: str(r.host_device_id),
      hostEpoch: num(r.host_epoch),
      hostSeenAt: date(r.host_seen_at)!,
      hostLostAt: date(r.host_lost_at),
      offerUserId: str(r.offer_user_id),
      offerExpiresAt: date(r.offer_expires_at),
      declined: r.declined_user_ids as string[],
      deadlineAt: date(r.deadline_at),
      lastSeq: num(r.last_seq),
      rev: num(r.rev),
      startedAt: date(r.started_at)!,
      endedAt: date(r.ended_at),
    });
    for (const u of (await c.query(`SELECT * FROM chat_room_users WHERE room_id = $1`, [roomId])).rows)
      tx.users.set(String(u.user_id), { invited: Boolean(u.invited), wasHost: Boolean(u.was_host), removed: Boolean(u.removed), lastReadSeq: num(u.last_read_seq) });
    for (const m of (await c.query(`SELECT * FROM chat_memberships WHERE room_id = $1 ORDER BY id`, [roomId])).rows)
      tx.window(String(m.user_id)).push({ from: num(m.from_seq), to: m.to_seq == null ? null : num(m.to_seq), joinedAt: date(m.joined_at)!, revoked: Boolean(m.revoked) });
    tx.devices = (await c.query(`SELECT * FROM chat_devices WHERE room_id = $1 ORDER BY device_id`, [roomId])).rows.map((x) => ({
      userId: String(x.user_id),
      deviceId: String(x.device_id),
      canHost: Boolean(x.can_host),
      online: Boolean(x.online),
      seenAt: date(x.last_seen_at)!,
    }));
    await tx.loadNames([...tx.users.keys(), ...tx.windows.keys()]);
    const members = await c.query(`SELECT user_id FROM org_members WHERE org_id = $1 AND user_id = ANY($2::text[])`, [tx.room.orgId, unique([...tx.users.keys(), ...tx.windows.keys(), ...(callerId === undefined ? [] : [callerId])])]);
    for (const m of members.rows) tx.orgMembers.add(String(m.user_id));
    return tx;
  }

  // ---- keys ----
  get key(): Buffer {
    if (!this.keyring) throw new ChatKeyError();
    return (this.roomKey ??= this.keyring.roomKey(this.room.id, this.room.keyId, this.room.wrappedKey));
  }
  meta(): { title: string; occurrence: Occurrence | null } {
    return JSON.parse(open(this.key, `${this.room.id}|meta`, this.room.metaEnc).toString('utf8'));
  }
  fileMeta(id: string, enc: Uint8Array): FileMeta {
    return JSON.parse(open(this.key, `${this.room.id}|file-meta|${id}`, enc).toString('utf8'));
  }
  sealSaved(id: string, body: SavedBody) {
    return seal(this.key, `${this.room.id}|saved|${id}`, JSON.stringify(body));
  }
  savedBody(row: Row): SavedBody {
    return JSON.parse(open(this.key, `${this.room.id}|saved|${String(row.id)}`, row.body_enc as Uint8Array).toString('utf8'));
  }

  // ---- people ----
  async loadNames(ids: string[]) {
    const missing = unique(ids).filter((id) => !this.names.has(id));
    if (!missing.length) return;
    for (const u of (await this.c.query(`SELECT id, name FROM users WHERE id = ANY($1::text[])`, [missing])).rows) this.names.set(String(u.id), String(u.name));
  }
  name = (userId: string) => this.names.get(userId) ?? '';
  person = (userId: string): Person => ({ userId, name: this.name(userId) });
  hostPerson = () => (this.room.hostUserId ? this.person(this.room.hostUserId) : null);

  private window(userId: string): Window[] {
    let w = this.windows.get(userId);
    if (!w) this.windows.set(userId, (w = []));
    return w;
  }
  current = (userId: string) => this.windows.get(userId)?.find((w) => w.to === null && !w.revoked);
  active = (userId: string) => this.room.state !== 'ended' && !!this.current(userId);
  activeUsers = () => [...this.windows.keys()].filter((u) => this.active(u));
  devicesOf = (userId: string) => this.devices.filter((x) => x.userId === userId);
  /** May join without a code. */
  joinable = (userId: string) => {
    const u = this.users.get(userId);
    return this.room.state !== 'ended' && !!u && (u.invited || u.wasHost) && !u.removed && this.orgMembers.has(userId);
  };
  audience = () => unique([...this.activeUsers(), ...[...this.users.keys()].filter((u) => this.joinable(u))]);
  /** Was there at each of `seqs`. */
  eligible = (userId: string, ...seqs: number[]) => this.orgMembers.has(userId) && covers(this.windows.get(userId), ...seqs);
  /** The end of this person's last stay in which anything was said. For ended rooms. */
  lastSeqSeenBy = (userId: string) => Math.max(...(this.windows.get(userId) ?? []).filter((w) => !w.revoked && w.to! > w.from).map((w) => w.to!));
  /** Who gets an event about something written at `seqs`: people in the room who may see it; after the end, everyone eligible. */
  viewersOf = (...seqs: number[]) => [...this.windows.keys()].filter((u) => this.eligible(u, ...seqs) && (this.room.state === 'ended' || this.active(u)));

  // ---- checks ----
  requireActive(userId: string) {
    if (this.active(userId)) return;
    throw this.joinable(userId) ? new ApiError(403, 'join_required') : notFound();
  }
  requireWritable() {
    if (this.room.state === 'frozen') throw new ApiError(409, 'room_frozen');
  }
  isHostDevice(userId: string, host: HostProof, evenIfLost = false) {
    const { room } = this;
    return room.hostUserId === userId && room.hostDeviceId === host.deviceId && room.hostEpoch === host.hostEpoch && (evenIfLost || room.state === 'active');
  }
  notHost = () => new ApiError(409, 'not_host', undefined, { host: this.hostPerson(), hostEpoch: this.room.hostEpoch });
  requireHost(userId: string, host: HostProof) {
    if (this.isHostDevice(userId, host)) return;
    if (this.users.get(userId)?.wasHost) throw this.notHost();
    this.requireActive(userId);
    throw new ApiError(403, 'host_required');
  }
  async visibleMessage(userId: string, messageId: string): Promise<Row> {
    this.requireActive(userId);
    const row = (await this.c.query(`SELECT * FROM chat_messages WHERE id = $1 AND room_id = $2`, [messageId, this.room.id])).rows[0];
    if (!row || !covers(this.windows.get(userId), num(row.seq))) throw notFound();
    return row;
  }

  // ---- changes ----
  async update(patch: Record<string, unknown>) {
    const cols = Object.keys(patch);
    await this.c.query(`UPDATE chat_rooms SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [this.room.id, ...cols.map((k) => (patch[k] instanceof Date ? (patch[k] as Date).toISOString() : patch[k]))]);
    const map: Record<string, keyof Room> = {
      state: 'state', recording: 'recording', meta_enc: 'metaEnc', code_enc: 'codeEnc', host_user_id: 'hostUserId', host_device_id: 'hostDeviceId', host_epoch: 'hostEpoch', host_seen_at: 'hostSeenAt',
      host_lost_at: 'hostLostAt', offer_user_id: 'offerUserId', offer_expires_at: 'offerExpiresAt', declined_user_ids: 'declined', deadline_at: 'deadlineAt',
    };
    for (const k of cols) if (map[k]) (this.room as unknown as Record<string, unknown>)[map[k]] = patch[k];
    this.roomChanged = true;
  }

  /** Not a change anyone has to hear about: no new rev. */
  async hostSeen() {
    this.room.hostSeenAt = this.now;
    await this.c.query(`UPDATE chat_rooms SET host_seen_at = $2 WHERE id = $1`, [this.room.id, this.now.toISOString()]);
  }

  async takeSeq(): Promise<number> {
    this.room.lastSeq += 1;
    await this.c.query(`UPDATE chat_rooms SET last_seq = $2 WHERE id = $1`, [this.room.id, this.room.lastSeq]);
    return this.room.lastSeq;
  }

  async setUser(userId: string, patch: Partial<RoomUser>) {
    const next = { ...(this.users.get(userId) ?? { invited: false, wasHost: false, removed: false, lastReadSeq: 0 }), ...patch };
    this.users.set(userId, next);
    await this.c.query(
      `INSERT INTO chat_room_users (room_id, user_id, invited, was_host, removed, last_read_seq) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (room_id, user_id) DO UPDATE SET invited = EXCLUDED.invited, was_host = EXCLUDED.was_host, removed = EXCLUDED.removed, last_read_seq = EXCLUDED.last_read_seq`,
      [this.room.id, userId, next.invited, next.wasHost, next.removed, next.lastReadSeq],
    );
    await this.loadNames([userId]);
    if ('invited' in patch || 'removed' in patch) {
      if (!this.orgMembers.has(userId) && (await this.c.query(`SELECT 1 AS x FROM org_members WHERE org_id = $1 AND user_id = $2`, [this.room.orgId, userId])).rows.length) this.orgMembers.add(userId);
      this.roomChanged = true;
    }
  }

  async startMembership(userId: string) {
    if (this.activeUsers().length >= CHAT_LIMITS.maxParticipants) throw new ApiError(409, 'room_full');
    if (!this.users.has(userId)) await this.setUser(userId, {});
    this.window(userId).push({ from: this.room.lastSeq, to: null, joinedAt: this.now, revoked: false });
    await this.c.query(`INSERT INTO chat_memberships (room_id, user_id, from_seq, joined_at) VALUES ($1, $2, $3, $4)`, [this.room.id, userId, this.room.lastSeq, this.now.toISOString()]);
    this.roomChanged = true;
  }

  /** Ends access on all devices. Removal (by the host or from the team) also voids everything seen before. */
  async endMembership(userId: string, reason: LostReason) {
    const revoke = reason === 'removed' || reason === 'org_removed';
    if (revoke) await this.setUser(userId, { invited: false, wasHost: false, removed: true });
    await this.c.query(`UPDATE chat_memberships SET to_seq = coalesce(to_seq, $3), revoked = revoked OR $4 WHERE room_id = $1 AND user_id = $2`, [this.room.id, userId, this.room.lastSeq, revoke]);
    for (const w of this.window(userId)) {
      w.to ??= this.room.lastSeq;
      w.revoked ||= revoke;
    }
    await this.c.query(`DELETE FROM chat_devices WHERE room_id = $1 AND user_id = $2`, [this.room.id, userId]);
    this.devices = this.devices.filter((x) => x.userId !== userId);
    this.emit('chat.access.lost', [userId], { reason, rejoin: this.joinable(userId) ? 'join' : 'code' });
    this.roomChanged = true;
  }

  async touchDevice(userId: string, deviceId: string, canHost: boolean) {
    const old = this.devices.find((x) => x.userId === userId && x.deviceId === deviceId);
    if (!old || !old.online) this.roomChanged = true;
    const next = { userId, deviceId, canHost, online: true, seenAt: this.now };
    if (old) Object.assign(old, next);
    else this.devices.push(next);
    await this.c.query(
      `INSERT INTO chat_devices (room_id, user_id, device_id, can_host, online, last_seen_at) VALUES ($1, $2, $3, $4, true, $5)
       ON CONFLICT (room_id, user_id, device_id) DO UPDATE SET can_host = EXCLUDED.can_host, online = true, last_seen_at = EXCLUDED.last_seen_at`,
      [this.room.id, userId, deviceId, canHost, this.now.toISOString()],
    );
  }
  async dropDevice(dev: Device) {
    this.devices = this.devices.filter((x) => x !== dev);
    this.roomChanged = true;
    await this.c.query(`DELETE FROM chat_devices WHERE room_id = $1 AND user_id = $2 AND device_id = $3`, [this.room.id, dev.userId, dev.deviceId]);
  }
  async setOnline(dev: Device, online: boolean) {
    dev.online = online;
    this.roomChanged = true;
    await this.c.query(`UPDATE chat_devices SET online = $4 WHERE room_id = $1 AND user_id = $2 AND device_id = $3`, [this.room.id, dev.userId, dev.deviceId, online]);
  }

  // ---- events ----
  emit(type: ChatEventType, audience: string[], data: Record<string, unknown>) {
    if (audience.length) this.events.push({ type, orgId: this.room.orgId, audience, data: { roomId: this.room.id, rev: 0, ...data } });
  }
  /** The revision this transaction will leave behind. */
  nextRev = () => this.room.rev + (this.roomChanged || this.events.length ? 1 : 0);

  /** Writes the new revision, adds each person's room view, and returns the events to publish after the commit. */
  async finish(): Promise<{ rev: number; events: ServerEvent[] }> {
    const rev = this.nextRev();
    if (this.roomChanged && !this.closed && this.room.state !== 'ended') {
      const unread = await this.unread();
      for (const u of this.audience()) this.emit('chat.room.updated', [u], { room: await this.view(u, unread) });
    }
    if (rev !== this.room.rev) await this.c.query(`UPDATE chat_rooms SET rev = $2 WHERE id = $1`, [this.room.id, rev]);
    return { rev, events: this.events.map((e) => (e.type === 'lease.updated' ? e : { ...e, data: { ...(e.data as object), rev } })) };
  }

  // ---- views ----
  async unread(): Promise<Map<string, { count: number; mentions: number }>> {
    const { rows } = await this.c.query(
      `SELECT u.user_id, count(*) AS n, count(*) FILTER (WHERE u.user_id = ANY(msg.mentions)) AS mentions
       FROM chat_room_users u JOIN chat_messages msg ON msg.room_id = u.room_id AND msg.seq > u.last_read_seq AND msg.author_user_id <> u.user_id
       WHERE u.room_id = $1 AND EXISTS (SELECT 1 FROM chat_memberships m WHERE m.room_id = u.room_id AND m.user_id = u.user_id AND NOT m.revoked
         AND msg.seq > m.from_seq AND (m.to_seq IS NULL OR msg.seq <= m.to_seq))
       GROUP BY u.user_id`,
      [this.room.id],
    );
    return new Map(rows.map((r) => [String(r.user_id), { count: num(r.n), mentions: num(r.mentions) }]));
  }

  async view(userId: string, unread?: Map<string, { count: number; mentions: number }>) {
    const { room } = this;
    const { title, occurrence } = this.meta();
    const member = this.active(userId);
    const isHost = room.state === 'active' && room.hostUserId === userId;
    const people = this.activeUsers().sort((a, b) => this.current(a)!.joinedAt.getTime() - this.current(b)!.joinedAt.getTime());
    const code = isHost && room.codeEnc ? open(this.key, `${room.id}|code`, room.codeEnc).toString('utf8') : null;
    const offeredTo = room.offerUserId ? this.person(room.offerUserId) : null;
    return {
      id: room.id,
      rev: this.nextRev(),
      meetingId: room.meetingId,
      occurrence,
      title,
      state: room.state,
      recording: room.recording,
      startedAt: room.startedAt.toISOString(),
      host: this.hostPerson(),
      participantCount: people.length,
      access: member ? ('member' as const) : ('joinable' as const),
      member: !member
        ? null
        : {
            joinedAt: this.current(userId)!.joinedAt.toISOString(),
            isHost,
            hostEpoch: room.hostEpoch,
            hostDeviceId: isHost ? room.hostDeviceId : null,
            participants: people.map((u) => ({
              ...this.person(u),
              isHost: room.state === 'active' && u === room.hostUserId,
              connection: this.devicesOf(u).some((x) => x.online) ? 'online' : 'reconnecting',
              joinedAt: this.current(u)!.joinedAt.toISOString(),
            })),
            invitees: isHost ? [...this.users].filter(([, u]) => u.invited && !u.removed).map(([u]) => ({ ...this.person(u), joined: this.active(u) })) : null,
            code: code === null ? null : { code, qrPayload: `meetingbuddy://live-chat/join?v=1&server=${encodeURIComponent(this.d.publicUrl)}&org=${encodeURIComponent(room.orgId)}&code=${code}` },
            handover:
              room.state === 'active' && !offeredTo
                ? null
                : {
                    kind: room.state === 'active' ? 'transfer' : 'host_lost',
                    hostLostAt: room.hostLostAt?.toISOString() ?? null,
                    offeredTo,
                    offerExpiresAt: room.offerExpiresAt?.toISOString() ?? null,
                    openToAll: room.state === 'frozen',
                    deadlineAt: room.state === 'active' ? null : (room.deadlineAt?.toISOString() ?? null),
                  },
            lastReadSeq: this.users.get(userId)?.lastReadSeq ?? 0,
            unread: (unread ?? (await this.unread())).get(userId) ?? { count: 0, mentions: 0 },
          },
    };
  }

  messageRow(r: Row): MessageRow {
    const id = String(r.id);
    return {
      id,
      seq: num(r.seq),
      authorId: String(r.author_user_id),
      clientId: String(r.client_id),
      text: open(this.key, `${this.room.id}|message|${id}`, r.text_enc as Uint8Array).toString('utf8'),
      replyToId: str(r.reply_to_id),
      mentions: r.mentions as string[],
      sentAt: iso(r.sent_at)!,
    };
  }

  /** Loads what hangs on the messages (under RLS when the caller switched roles). `for(user)` is one person's view. */
  async hydrate(rows: Row[]) {
    const { c, room } = this;
    const messages = rows.map((r) => this.messageRow(r));
    const ids = messages.map((m) => m.id);
    const parentRows = (await c.query(`SELECT * FROM chat_messages WHERE room_id = $1 AND id = ANY($2::text[])`, [room.id, messages.flatMap((m) => m.replyToId ?? [])])).rows;
    const parents = new Map(parentRows.map((r) => [String(r.id), this.messageRow(r)]));
    const reactionRows = (await c.query(`SELECT * FROM chat_reactions WHERE message_id = ANY($1::text[]) ORDER BY created_at, user_id`, [ids])).rows;
    const files = await this.files(`a.message_id AS owner_id`, `chat_attachments a WHERE a.message_id = ANY($1::text[])`, ids);
    const pins = (await c.query(`SELECT id, message_id, seqs FROM chat_saved_items WHERE kind = 'pin' AND message_id = ANY($1::text[]) ORDER BY created_at, id`, [ids])).rows;
    await this.loadNames([...messages, ...parents.values()].map((m) => m.authorId));
    return messages.map((m) => {
      const reactions = reactionRows
        .filter((r) => r.message_id === m.id)
        .map((r) => ({ user: String(r.user_id), seq: num(r.seq), emoji: open(this.key, `${room.id}|reaction|${m.id}|${String(r.user_id)}`, r.emoji_enc as Uint8Array).toString('utf8') }));
      const pinned = pins.filter((p) => p.message_id === m.id);
      // Events are not under RLS: what came to the message while the viewer was away is left out here.
      const reactionsFor = (viewer: string) => {
        const out = new Map<string, string[]>();
        for (const r of reactions) if (covers(this.windows.get(viewer), r.seq)) out.set(r.emoji, [...(out.get(r.emoji) ?? []), r.user]);
        return [...out].map(([emoji, userIds]) => ({ emoji, userIds }));
      };
      const parent = m.replyToId ? parents.get(m.replyToId) : undefined;
      return {
        for: (viewer: string) => ({
          id: m.id,
          roomId: room.id,
          seq: m.seq,
          clientId: viewer === m.authorId ? m.clientId : null,
          author: this.person(m.authorId),
          text: m.text,
          sentAt: m.sentAt,
          replyTo: !m.replyToId
            ? null
            : parent && covers(this.windows.get(viewer), parent.seq)
              ? { available: true as const, messageId: parent.id, author: this.person(parent.authorId), excerpt: [...parent.text].slice(0, EXCERPT_LENGTH).join('') }
              : { available: false as const },
          mentions: m.mentions,
          attachments: files.get(m.id) ?? [],
          reactions: reactionsFor(viewer),
          pinnedItemId: str(pinned.find((p) => covers(this.windows.get(viewer), ...seqsOf(p)))?.id),
        }),
      };
    });
  }

  private async files(ownerColumn: string, from: string, ids: string[]): Promise<Map<string, AttachmentView[]>> {
    const out = new Map<string, AttachmentView[]>();
    for (const r of (await this.c.query(`SELECT ${ownerColumn}, a.id, a.meta_enc, a.size_bytes FROM ${from} ORDER BY a.position, a.id`, [ids])).rows) {
      const id = String(r.id);
      const owner = String(r.owner_id);
      out.set(owner, [...(out.get(owner) ?? []), { id, ...this.fileMeta(id, r.meta_enc as Uint8Array), sizeBytes: num(r.size_bytes) }]);
    }
    return out;
  }

  /** The caller's view of a message; tells everyone who may see it when it changed. */
  async messageChanged(row: Row, caller: string, changed: boolean) {
    const view = (await this.hydrate([row]))[0]!;
    if (changed) for (const u of this.viewersOf(num(row.seq))) this.emit('chat.message.updated', [u], { message: view.for(u) });
    return view.for(caller);
  }

  async savedViews(rows: Row[]) {
    const files = await this.files(`s.item_id AS owner_id`, `chat_saved_attachments s JOIN chat_attachments a ON a.id = s.attachment_id WHERE s.item_id = ANY($1::text[])`, rows.map((r) => String(r.id)));
    await this.loadNames(rows.flatMap((r) => [String(r.creator_user_id), ...(r.assignee_user_id ? [String(r.assignee_user_id)] : [])]));
    return rows.map((r) => this.savedView(r, files.get(String(r.id)) ?? []));
  }
  savedView(r: Row, attachments: AttachmentView[]) {
    const body = this.savedBody(r);
    return {
      id: String(r.id),
      roomId: this.room.id,
      kind: r.kind as 'pin' | 'note' | 'task',
      version: num(r.version),
      text: body.text,
      createdBy: this.person(String(r.creator_user_id)),
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)!,
      source: body.source,
      attachments,
      task: r.kind === 'task' ? { done: Boolean(r.done), assignee: r.assignee_user_id ? this.person(String(r.assignee_user_id)) : null, dueAt: iso(r.due_at) } : null,
    };
  }
}
