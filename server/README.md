# Meeting Buddy Server

The team server for Meeting Buddy. It runs as Meeting Buddy Cloud (hosted) or on your own machine (self-hosted, "bring your own server"). Both run the same image. Built with Hono, PostgreSQL 16, better-auth and Docker.

Features:

- Team folders with `admin | editor | viewer` roles.
- Private and shared meetings.
- Offline-first sync with optimistic concurrency. Conflicts are kept, never dropped.
- One recorder per calendar occurrence, enforced with recording leases.
- Optional audio storage in S3 or R2.
- An always-on agent API using scoped personal access tokens.
- Live meeting chat for the team (beta, off by default).

## Self-hosting in one command

```sh
cd server
cp .env.example .env
echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d
```

This starts Postgres 16 and the server on `http://localhost:8787`. On boot the server applies `src/db/schema.sql`, which is idempotent. Check it is up with:

```sh
curl http://localhost:8787/v1/server/info
```

In the app, add the server URL. The app reads `/v1/server/info` (the capability handshake) and only shows the features the server reports.

- **Sign-in:** email and password, or a magic link. With no mailer configured, magic links are written to the server log (`docker compose logs server`). Google and Apple sign-in turn on when their `*_CLIENT_ID`/`*_SECRET` are set.
- **Who may sign in:** by default anyone who can reach the server can create an account. Set `ALLOWED_EMAILS` (exact addresses) and/or `ALLOWED_DOMAINS` (exact domains, no subdomains), both comma-separated and case-insensitive, to restrict it. A personal server needs only `ALLOWED_EMAILS=me@gmail.com`; a team can use `ALLOWED_DOMAINS=acme.com` plus individual guests in `ALLOWED_EMAILS`. While a list is set, password sign-up is off: new accounts come only from a magic link, Google or Apple, which prove the address, and existing accounts still sign in with their password. Anyone not on the list gets `403` "This email is not allowed on this server" on sign-in and magic link; Google/Apple sign-in sends them back to the sign-in page with `?error=EMAIL_NOT_ALLOWED`. Existing sessions of accounts that no longer match stop working. Personal access tokens are not affected; revoke them with `DELETE /v1/tokens/:id`.
- **Web sign-in:** open `PUBLIC_URL` (or `/login`) in a browser. Signed out, it shows the sign-in page; signed in, it shows your account, your teams and how to connect the Mac and iPhone apps.
- **Behind a domain:** set `PUBLIC_URL=https://meetings.example.com` and put any TLS reverse proxy in front of port 8787.
- **Google sign-in needs HTTPS:** Google accepts only an HTTPS redirect URI, so set `PUBLIC_URL` to an HTTPS address, such as your own domain or Tailscale HTTPS (`https://<machine>.<tailnet>.ts.net`). A plain LAN address like `http://192.168.1.20:8787` does not work. Use the same address in the apps as in `PUBLIC_URL`.
- **Upgrades:** run `docker compose pull && docker compose up -d --build`. The schema migrates itself.

## Audio storage (S3 / R2), 30-day lifecycle

Audio sync is optional. It needs two things:

1. A bucket configured through `S3_*`.
2. Audio sync switched on for the folder (`audio_sync_enabled`).

Devices upload straight to the bucket using a presigned `PUT` URL. The URL is signed with AWS Signature V4 using `node:crypto`, so the AWS SDK isn't needed. Audio never passes through this server.

Object keys look like this:

```
audio/<retention_days>d/<org_id>/<meeting_id>/<uuid>.m4a
```

The folder's `audio_retention_days` (default 30) is part of the key. That lets one bucket lifecycle rule per prefix delete old audio:

```json
{
  "Rules": [
    { "ID": "meeting-audio-30d", "Status": "Enabled",
      "Filter": { "Prefix": "audio/30d/" },
      "Expiration": { "Days": 30 } }
  ]
}
```

- **AWS:** `aws s3api put-bucket-lifecycle-configuration --bucket <bucket> --lifecycle-configuration file://lifecycle.json`
- **Cloudflare R2:** Bucket → Settings → Object lifecycle rules → prefix `audio/30d/`, delete after 30 days. Set `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `S3_REGION=auto` and `S3_FORCE_PATH_STYLE=true`.

If a folder uses a different retention, add one rule per value you use, for example `audio/7d/` → 7 days.

The bucket needs CORS only if a browser uploads to it. The Mac and iOS apps don't need it.

## Agents: polling with `mb_pat_…` tokens

Signed-in users mint tokens with `POST /v1/tokens` (session only):

```json
{ "name": "nightly-digest", "scopes": ["meetings:read", "tasks:read"], "expiresInDays": 90 }
```

The response contains the token once, in the form `mb_pat_<id>_<secret>`. The server stores only a SHA-256 of the secret and checks it in constant time.

Scopes are `meetings:read`, `meetings:write`, `tasks:read`, `tasks:write` and `time:read`. A token is bound to one org. It sees exactly what its owner sees, and never more than its scopes allow.

Polling loop:

```sh
T=mb_pat_…
since=2026-12-01T00:00:00Z
curl -s -H "Authorization: Bearer $T" "http://localhost:8787/v1/meetings?since=$since&limit=200"
# → { meetings: [...], next: { since, after } | null }
# For the next page, send ?since=<next.since>&after=<next.after>. Paging follows (updatedAt, id),
# so rows that share a timestamp are never skipped. Once `next` is null you have caught up; poll
# again later with the last cursor. /v1/tasks, /v1/timeline and /v1/time-entries work the same way.
```

For push delivery instead of polling, keep `GET /v1/events` open with the same header. It is a Server-Sent Events stream: `task.updated`, `task.proposed`, `meeting.ready` and `lease.updated`, plus a `: heartbeat` comment every 25 s. A token only receives event types its scopes can read.

Revoking a token (`DELETE /v1/tokens/:id`) takes effect on the next request and closes that token's open streams right away.

## Live meeting chat (beta, off by default)

One group chat per running recording, for signed-in members of the same team: text, files, replies, reactions, mentions, pins, internal notes and tasks. A chat exists only while its recording runs. To switch it on:

```sh
echo "MB_LIVE_CHAT=true" >> .env
echo "MB_CHAT_KEYS=k1:$(openssl rand -base64 32)" >> .env
docker compose up -d
```

If the key is missing or malformed, the feature stays off: `features.liveChat` is `false` and every chat route answers `501`. The server says so once in its log.

**Who gets in.** People the host invited, or anyone in the team with the 6-digit code (also shown as a QR). Everyone sees only what was sent while they were in; that covers reactions and pins added later to an older message too. After 60 seconds without contact on any device, access ends. Someone the host removed is out on all devices, loses what they saw before, and needs the code again. Taking someone out of the team does the same for all its chats, also while chat is switched off, and adding them again brings nothing back. Wrong codes are limited to 5 per person and 50 per team in 15 minutes. The code alone does not prove that someone is in the room. Personal access tokens never reach the chat.

**When it is deleted.**

| What happens | Messages, reactions, files | Pins, notes, tasks and their files |
|---|---|---|
| Pause | kept | kept |
| Stop | deleted at once | kept |
| No sign of the recording from the host's device for 60 seconds | kept; another participant may confirm to take over | kept |
| Nobody takes over, or the host was alone | read-only, deleted after another 5 minutes | kept |
| Server restarts | kept; the downtime does not count towards the 60 seconds | kept |
| Chat switched off or its key lost | deleted about 8 minutes after the last contact | kept, unreadable without the key |

Pins, notes and tasks have no expiry. They stay until someone deletes them. Only people who were in the chat for all of it can open one: when its message was sent, when the item was made, and at every later change of its text, assignee or due date. Being away for any of these hides the whole item, for good. After the meeting nobody is in the chat any more, so a change then counts from the editor's own last moment in it: if you stayed longer than someone else, your edit hides the item from them, even a task assigned to them. Ticking a task off hides it from nobody. They are not part of sync, the agent API or the audit log.

**Deleting a message does not delete what was made from it.** Its pins go, and its files unless a note or task kept them. Notes and tasks stay, with their own text, who wrote the message and when, and any files they kept. Whoever made the note or task can delete it; during the meeting the host can too, if they can see it.

**Only one device records.** Only heartbeats in which the host's device names its current turn as host keep the recording alive; being in the chat is not enough. Whoever loses the host role never gets it back automatically: they have to confirm, with microphone access. The apps are specified to pause the recording themselves after 60 seconds without an answer from this server, so a server outage of over a minute also pauses recordings that have a chat. Audio recorded so far is kept, and recordings without a chat are not affected. A recording stopped without a connection cannot end its chat: unless the app gets through later, the chat stays open for others to take over and is deleted at most about 8 minutes after the last contact (60 seconds, 2 minutes of offers, 5 minutes read-only).

**What is encrypted.** Text, titles, file names, file contents, the code and the calendar reference are stored with AES-256-GCM under one key per chat, which is itself encrypted with `MB_CHAT_KEYS`. User ids, times, sizes, reactions and who was in which chat are not encrypted. This is **not end-to-end encryption**: whoever runs the server and holds `MB_CHAT_KEYS` can read chats.

**Backups keep what the chat deletes.** Deleting removes the rows. It cannot reach copies made earlier: database dumps, point-in-time recovery logs, volume snapshots, replicas, and disk pages Postgres has not yet overwritten. Those copies are encrypted, but the key in `.env` opens them. So:

- Keep `MB_CHAT_KEYS` somewhere other than the database backups.
- Leave the chat out of dumps: `pg_dump --exclude-table-data='chat_*' …`. Pins, notes and tasks are then not in the backup either.
- For snapshots and recovery logs, which always contain everything, keep the retention as short as you want deleted chats to be recoverable.
- After restoring a backup that contains a running chat, the server deletes that chat again within about 8 minutes of starting, unless its people reconnect.

**Changing the key.** Put the new key first and keep the old one behind it: `MB_CHAT_KEYS=k2:<new>,k1:<old>`. New chats use the first key. Existing chats and saved items still need the old one, so removing it makes those saved items unreadable for good.

Files go to Postgres, not S3: at most 10 MiB each and 200 MiB per chat. A reverse proxy in front has to allow bodies of 10 MiB.

## API

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/server/info` | public | Capability handshake |
| `GET /healthz` | public | Liveness |
| `GET /`, `GET /login` | public | Sign-in page, or account and team status when signed in |
| `GET /api/auth/desktop/authorize`, `POST /api/auth/desktop/token` | public | App sign-in (OAuth 2.0 code + S256 PKCE); `redirect_uri` must be exactly `meetingbuddy://auth-callback` (Mac) or `yogurt://auth-callback` (iOS), the same at both steps |
| `/api/auth/*` | public | better-auth: sign-up/in, magic link, OAuth (PKCE), sessions (cookie or `Bearer`) |
| `POST /v1/sync/push` | session | Batch of idempotent mutations: `meeting`, `notes`, `task`, `time_entry`, `folder` |
| `GET /v1/sync/pull?cursor=&limit=` | session | `{ epoch, cursor, serverTime, changes, more }` with tombstones |
| `GET /v1/events` | session or PAT | SSE stream scoped to what the caller may read. `?chat=1` adds `chat.*` events (session only) |
| `POST /v1/orgs`, `GET /v1/orgs` | session | Create and list orgs |
| `GET/POST /v1/orgs/members`, `DELETE /v1/orgs/members/:userId` | session (org admin to change) | Org membership |
| `GET /v1/folders` | session | Folders the caller can see, with `myRole` |
| `GET/POST /v1/folders/:id/members`, `PATCH/DELETE /v1/folders/:id/members/:userId` | session (folder admin) | Invite, add, change role, remove |
| `POST /v1/tasks/:id/assignment` | session or PAT `tasks:write` | Assignee accepts or declines a proposed task |
| `POST /v1/leases/acquire` `heartbeat` `release`, `GET /v1/leases/active` | session | 30 s recording leases |
| `/v1/chat/*` | session | Live meeting chat (beta): rooms, joining, host role, messages, files, saved items |
| `POST /v1/audio/presign-upload`, `GET /v1/audio/:meetingId/presign-download` | session or PAT | Presigned S3/R2 URLs |
| `POST/GET /v1/tokens`, `DELETE /v1/tokens/:id` | session | Personal access tokens |
| `GET /v1/meetings?since=`, `GET /v1/meetings/:id`, `PUT /v1/meetings/:id/summary` | session or PAT `meetings:*` | Agent API |
| `GET /v1/tasks?since=&meetingId=`, `PATCH /v1/tasks/:id` | session or PAT `tasks:*` | Agent API |
| `GET /v1/timeline?meetingId=&since=` | session or PAT `meetings:read` | Agent API |
| `GET /v1/time-entries?since=` | session or PAT `time:read` | Agent API |

With a session, the org comes from the `X-MB-Org` header or `?org=`. If the user belongs to only one org, the header is optional.

### Sync rules

- **Idempotent push.** Every mutation carries a `mutationId`. A replay applies nothing. Through the team the change was made in it returns the stored result, through any other team only `{ status: 'forbidden', reason: 'no_access' }`. Inside that team the same refusal comes back once the account can no longer read what is in the result, or it is deleted: a meeting with its notes and summary, a task, a time entry or a folder. A task or time entry also needs its meeting, both the one in the stored result and the one it belongs to today; only a time entry may name a meeting this team never had. Of something deleted only the answer to the deletion itself still comes, also when it is deleted again, and only with access. Another change in the same millisecond as a deletion counts as one. A stored result that is emptied or not recognised is refused too.
- **Optimistic concurrency.** Meetings, summaries and tasks carry a `version`. A push with a stale `baseVersion` returns `{ status: 'conflict', serverRecord, conflictNoteId }`. For meetings and notes, the client's text is saved as a `conflict` note visible to that user, so no text is lost. A change of a meeting that is refused for missing rights is `forbidden`, never `conflict`, and leaves no note.
- **One meeting per calendar occurrence.** There is one meeting per `(org, ical_uid, recurrence_start_utc)`. If a second device pushes the same occurrence:
  - it gets `merged` with the `canonicalId` when it can see that meeting, and its copy is kept as a conflict note;
  - it gets `rejected` when the meeting is someone else's private meeting.
- **Auto-sharing.** A shared calendar meeting adds every org member whose email is on the invite as an `editor` participant, when its owner or someone who may write in its folder changes it.
- **Task owners.** A task's `owner_label` (an email, an attendee name, or a unique member name) becomes a `proposed` assignment for that person. The server sets the assignment fields; clients cannot.
- **Personal notes.** Each user's `mine` notes on a shared meeting stay private to that user.
- **Access granted later.** Being added to a folder, auto-shared into a meeting, or seeing a meeting flip from private to shared re-logs what that access opens up. The next pull from your current cursor then delivers rows that were written before access was granted.
- **Access removed.** No tombstone is sent when access is removed. Clients drop that data on a full resync (cursor 0, or a new `epoch`).

### Roles

- **Folder roles** (`admin | editor | viewer`) decide meeting access: viewers read, editors write, admins also manage members, sharing and audio settings.
- **Without a role in the folder**, the owner of a meeting can still change it, take it back and delete it. Someone invited as an editor can still edit its content, but not delete or restore it, change the people or the calendar event, or invite anyone. Only the owner takes a meeting out of its folder or moves it; an editor or admin of the folder can't. Filing it into another folder, or sharing it in its folder for the first time, needs the editor role there. Sharing it again after a take-back doesn't, as long as the meeting has not left the folder: the server keeps that on record (`docs/contracts/team-sync.md`). A change may name the folder the meeting is already in.
- **Org roles** decide team administration:
  - org admins manage the org's members and administer its shared folders;
  - org editors can also create folders;
  - org viewers can do neither.
- **Personal data** is open to every org member, whatever their org role: their own private meetings, `mine` notes, time entries, recording leases and tokens.

## Security model

There are two layers, enforcing the same rules (`src/access.ts`):

1. **The app layer** checks roles before every write.
2. **Postgres row-level security.** Each request runs in a transaction that sets `app.current_user_id` and `app.current_org_id` and does `SET LOCAL ROLE mb_app`. `mb_app` is a NOLOGIN role with no superuser rights and no RLS bypass, so the policies on these tables always apply to it: `folders`, `meetings`, `meeting_notes`, `meeting_tasks`, `meeting_timeline`, `time_entries`, `recording_leases`, `personal_access_tokens`, `sync_log`, `push_receipts`, `audit_log` and the chat tables.

Live chat adds a rule on top: message, reaction, file and saved-item rows are readable only for the time someone was in the chat. `mb_app` can only read them; the chat service writes them after its own checks.

The membership tables (`org_members`, `folder_members`, `meeting_participants`) have policies as well, so nobody can grant themselves a role:

- only org admins change the org roster;
- only folder admins change folder membership;
- the owner of a meeting and whoever may write in its folder can share it with other org members, but never as admin; invited editors can't.

A new folder's first admin row is allowed only within the same transaction that created the folder.

Membership checks live in `SECURITY DEFINER` functions (`mb_folder_role`, `mb_meeting_role`), which avoids policies recursing into each other. If the context is missing, it reads as NULL, so the database returns nothing (fails closed). What depends on the row as it was before a change, such as who moves a meeting or what an invited editor changes, is checked by the trigger `mb_meeting_change`.

The pool user owns the schema. On a managed database (RDS, Neon, Supabase), that user needs `CREATEROLE` once so the migration can create `mb_app`.

Event fan-out is in-process. To run more than one replica, put a shared bus (Postgres `LISTEN/NOTIFY` or Redis) behind `EventBus`. Live chat works with several processes on one database without that: when a process finds that another one changed a room, it sends a second `ready` on the open `?chat=1` streams of that room's people, and the apps read everything again. That takes up to about 5 seconds, so one process is still the better choice for live chat. Changes to saved items after a meeting are not covered; they show the next time the app loads them.

## Development

```sh
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install
pnpm typecheck
pnpm test         # no Postgres daemon needed
DATABASE_URL=postgres://… BETTER_AUTH_SECRET=… pnpm dev
```

`server/` is its own pnpm root (its own `pnpm-workspace.yaml` and lockfile) and is independent of the desktop app's workspace.

### Throwaway test environment

```sh
pnpm testenv up       # builds and starts server, Postgres 16 and a mail catcher; returns when they answer
pnpm testenv status   # exit 0 when its own containers run and answer
pnpm testenv down     # removes the containers and the network
MB_TESTENV_LIVE=1 pnpm vitest run test/testenv.test.ts   # checks all of it for real, needs Docker
```

It is the Compose project `mb-test` (`testenv/`), separate from any installation on the same machine: other project names are refused, `.env` is not read, and the ports are open on this machine only (server `127.0.0.1:18787`, caught mails `127.0.0.1:18025`). Every `up` starts with new keys and an empty database in memory. The image `mb-test-server:local` stays after `down`. The server has no mailer yet, so nothing it does reaches the mail catcher (`mail:3025`); magic links are still in its container log.

It leaves everything else on the machine alone:

- Only a local Docker (unix socket) is accepted. A container named as part of `mb-test` that is not provably from this folder stops the command.
- "Ready" needs its three containers running and healthy, and both ports held by the process that holds the Docker socket, checked with `lsof` before the first request. If another program holds a port, or this cannot be told, it is not ready and nobody is asked. This is proven on macOS with Colima; where a normal user cannot see Docker's processes, as on most Linux machines, it ends with "not ready".
- A failed `up` stops the containers it started, no others.

The storage layer is an interface (`src/db/repo.ts`) with two implementations:

- `MemRepo`, a reference implementation;
- `PgRepo`, the Postgres implementation.

The HTTP suites (auth, RBAC, OCC, dedupe, leases, SSE, audio, agent API) run against both. Live chat has no `MemRepo` version; its tests run on Postgres only. `PgRepo` runs on PGlite, which is real Postgres compiled to WASM, using the production `schema.sql` with RLS active. `test/schema.test.ts` also checks the policies directly with SQL run as `mb_app`.
