# Cloud sync and agent polling with Supabase

**Status: design only.** Nothing here is built. Today, agents poll the **local API**
(`app/src/main/api/server.ts`, Settings → Connections → Local API), which works only while the laptop is awake. This
guide extends that same contract to the cloud, so agents can poll when the laptop is offline and several people can share
meetings.

## Goals and non-goals

- **Goals:** sign-in per person; the same `GET /v1/meetings?since=` contract as the local API; per-user isolation that
  Postgres enforces (RLS), not app code; tokens that can be revoked; a sync that survives being offline.
- **Non-goals (v1):** real-time collaborative editing, syncing audio files (transcript and notes only), and teams sharing
  folders. The schema below leaves room for a later `workspace_id`.

## Architecture

```
Meeting Buddy (Electron)                       Supabase
┌──────────────────────────┐   HTTPS (JWT)   ┌───────────────────────────────┐
│ SQLite (yogurt.db)       │ ─────────────▶  │ Edge Function  /v1/sync/push  │
│ sync_queue (outbox)      │                 │ Postgres + RLS                │
│ local API 127.0.0.1      │ ◀─────────────  │ Edge Function  /v1/meetings   │──▶ agents (Bearer mb_pat_…)
└──────────────────────────┘    pull        └───────────────────────────────┘
```

## 1. Auth

- **People:** Supabase Auth (email magic link plus Sign in with Apple). The desktop app opens the system browser and
  receives the session through a deep link (`meetingbuddy://auth-callback`), using PKCE. Store the refresh token with
  `safeStorage`, the same way the local API token is stored.
- **Agents:** Personal Access Tokens, `mb_pat_<id>_<secret>`. Only `sha256(secret)` is stored. The token is shown once, can
  be scoped (`meetings:read`, `meetings:write`), expires, and can be revoked. `<id>` makes lookup O(1) without scanning
  hashes.

## 2. Postgres schema (sketch)

```sql
create table meetings (
  id uuid primary key,                       -- the desktop's meeting id, so sync is idempotent
  user_id uuid not null references auth.users on delete cascade,
  title text not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  attendees jsonb not null default '[]',
  calendar_event jsonb,
  my_notes text not null default '',
  summary text,
  transcript jsonb,                          -- [{startMs,endMs,speaker,isMe,text}] or an encrypted blob, see §4
  deleted_at timestamptz,                    -- tombstone: pollers see deletions
  updated_at timestamptz not null default now(),
  version bigint not null default 1          -- optimistic concurrency
);
create index meetings_user_updated on meetings (user_id, updated_at, id);

create table folders (id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  name text not null, updated_at timestamptz not null default now(), deleted_at timestamptz);
create table folder_meetings (folder_id uuid references folders on delete cascade,
  meeting_id uuid references meetings on delete cascade, primary key (folder_id, meeting_id));

create table personal_access_tokens (
  id text primary key,                       -- the <id> part of mb_pat_<id>_<secret>
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  secret_hash bytea not null,                -- sha256(secret)
  scopes text[] not null default '{meetings:read}',
  expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- updated_at moves on every change, so `since` also catches a summary written after the meeting ended
create function touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); new.version = old.version + 1; return new; end $$;
create trigger meetings_touch before update on meetings for each row execute function touch();
```

**RLS (row-level security, Postgres checking each row against the signed-in user):**

```sql
alter table meetings enable row level security;
create policy own_meetings on meetings for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- the same for folders and folder_meetings (through meetings.user_id)
alter table personal_access_tokens enable row level security;
create policy own_tokens on personal_access_tokens for select using (user_id = auth.uid());
-- inserts and revocations only through an Edge Function, so the secret never reaches the table in plain text
```

## 3. Agent polling: Edge Function `GET /v1/meetings`

The same contract as the local API, so an agent switches by changing the base URL and token:

```
GET https://<project>.functions.supabase.co/v1/meetings?since=<iso|ms>&limit=1..100&folder=<id|name>
Authorization: Bearer mb_pat_<id>_<secret>
→ { "serverTime": "...", "meetings": [...], "nextCursor": "..." }
```

1. Parse `mb_pat_<id>_<secret>`. Load the row by `id` with the service role, then compare `sha256(secret)` in constant
   time. Reject it if it is revoked or expired, or lacks the `meetings:read` scope. Update `last_used_at` at most once a
   minute.
2. Query **as that user** with `user_id = token.user_id`, plus `updated_at >= since` (not `ended_at`), ordered by
   `(updated_at, id)`. `nextCursor` = the last row's `(updated_at, id)`, so ties at page boundaries aren't lost.
3. `serverTime` is read **before** the query (`now()` from Postgres, not the function's clock). Agents send it back as
   the next `since`.
4. Rows with `deleted_at` come back as `{ id, deleted: true }`, so agents can drop them.
5. Mirror the other routes: `/v1/meetings/:id`, `/v1/meetings/:id/transcript?format=text|lines`, `/v1/search?q=`
   (Postgres `tsvector` on title, notes and summary), and `/v1/folders`. `POST …/summary` and `…/notes` need the
   `meetings:write` scope.
6. Rate-limit per token (for example 60 requests a minute, with a Postgres counter or Upstash), and return `429` with a
   `Retry-After` header.

## 4. Desktop sync: an encrypted outbox

- **Outbox (`sync_queue` in SQLite):** `(id, meeting_id, op: upsert|delete, payload, attempts, next_try_at)`. Each local
  write (the same functions behind `notes.replace` and the MCP/local API changes) adds a row in the same transaction.
  A worker drains it with exponential backoff while online, through `POST /v1/sync/push` with the user's JWT.
- **Pull:** `GET /v1/sync/pull?since=<cursor>` on start, on window focus and every 5 minutes. Apply it with
  last-writer-wins on `version`. When both sides changed, keep the server copy and save the local one as a conflict
  note; never silently lose text.
- **Encryption:** TLS in transit, plus Supabase's encryption at rest. For **end-to-end** privacy (Meeting Buddy's local-first
  promise), encrypt `my_notes`, `summary` and `transcript` with libsodium `crypto_secretbox` before the push, using a
  per-user data key wrapped by a key derived from a passphrase (Argon2id) or by the macOS keychain. The trade-off: E2E
  rules out server-side search and server-side polling of content. Agents would then get metadata only, plus ciphertext
  they decrypt with a key they hold. Decide before building: **E2E** (private, agents need the key) or **server-readable**
  (agents work offline as specified).
- **Opt-in per person**, off by default, like the local API. Turning sync off deletes the cloud copy (an Edge Function
  that cascades), after a confirmation that names what is deleted.

## 5. Rollout

1. Supabase project, schema, RLS, and pgTAP tests proving user A can't read user B's rows.
2. Edge Functions `pat-create`, `pat-revoke` and `/v1/meetings*`, with contract tests that reuse
   `app/test/localApi.test.ts` cases against both base URLs.
3. Desktop sign-in, outbox and push (one-way). Then pull (two-way).
4. Settings → Connections → Cloud: sign-in, sync status, PAT list (create, revoke, last used).

## Known gaps in today's local API

- **Paging:** with `since`, results are oldest change first and capped by `limit`. Send each answer's `nextSince` back
  as the next `since` (not `serverTime`), and dedupe by `id`, because the boundary meeting can repeat.
- **Old-dated imports:** a meeting imported today with a start and end in the past never matches a later `since`.

The local API's `since` compares `startedAt`/`endedAt`. A summary written or edited **after** the meeting ended doesn't
move either value, so a poller that already saw the meeting won't see the new summary. The cloud design fixes this with
`updated_at`. Locally, the equivalent fix is a `notes.updated_at` column, included in the `since` filter.
