-- Meeting Buddy Server schema. Idempotent: safe to run on every start.
--
-- Security model
--   * The pool connects as the schema owner (runs this file, better-auth tables, system lookups).
--   * Every user request runs inside a transaction that does
--       SELECT set_config('app.current_user_id', $1, true), set_config('app.current_org_id', $2, true);
--       SET LOCAL ROLE mb_app;
--     mb_app is a NOLOGIN, non-superuser, non-owner role, so the policies below always apply to it.
--   * Membership tables (org_members, folder_members, meeting_participants) have RLS too, so a
--     user can never grant themselves a role the access helpers would then honour.
--   * Access helpers are SECURITY DEFINER functions owned by the schema owner: they read membership
--     tables without RLS, which avoids policy recursion (meetings <-> meeting_participants).
--   * Unset context reads as NULL, so a missing set_config fails closed.

-- ---------------------------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_app') THEN
    CREATE ROLE mb_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT mb_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO mb_app;

CREATE TABLE IF NOT EXISTS server_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO server_meta (key, value) VALUES ('epoch', gen_random_uuid()::text) ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- better-auth tables (plural, snake_case; mapped in src/auth.ts). IDs are text.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  image TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at TIMESTAMPTZ,
  refresh_token_expires_at TIMESTAMPTZ,
  scope TEXT,
  password TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accounts_user_idx ON accounts (user_id);

CREATE TABLE IF NOT EXISTS verifications (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verifications_identifier_idx ON verifications (identifier);

-- ---------------------------------------------------------------------------------------------
-- Teams
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org_members (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS org_members_user_idx ON org_members (user_id);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT,
  is_shared BOOLEAN NOT NULL DEFAULT false,
  audio_sync_enabled BOOLEAN NOT NULL DEFAULT false,
  audio_retention_days INTEGER NOT NULL DEFAULT 30 CHECK (audio_retention_days BETWEEN 1 AND 3650),
  workspace_config JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS folders_org_idx ON folders (org_id);

CREATE TABLE IF NOT EXISTS folder_members (
  folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (folder_id, user_id)
);
CREATE INDEX IF NOT EXISTS folder_members_user_idx ON folder_members (user_id);

-- ---------------------------------------------------------------------------------------------
-- Meetings
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  recorded_by_user_id TEXT REFERENCES users(id),
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared')),
  ical_uid TEXT,
  recurrence_start_utc TIMESTAMPTZ,
  title TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  attendees JSONB NOT NULL DEFAULT '[]'::jsonb,
  calendar_event JSONB,
  transcript JSONB,
  audio_object_key TEXT,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
-- Canonical meeting per calendar occurrence: everyone who pushes the same event lands on one row.
CREATE UNIQUE INDEX IF NOT EXISTS meetings_canonical_event_idx
  ON meetings (org_id, ical_uid, recurrence_start_utc)
  WHERE ical_uid IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS meetings_org_updated_idx ON meetings (org_id, updated_at);
CREATE INDEX IF NOT EXISTS meetings_folder_idx ON meetings (folder_id);
-- Additive columns: ADD COLUMN IF NOT EXISTS upgrades an already-initialized database in place.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS note_kind TEXT DEFAULT 'meeting';
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS ideation_framework TEXT;
-- The folder it was last shared in before its present place. Written by mb_meeting_change() only, never sent to a device.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS shared_folder_id TEXT;

CREATE TABLE IF NOT EXISTS meeting_participants (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('admin', 'editor', 'viewer')),
  auto_shared BOOLEAN NOT NULL DEFAULT true,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX IF NOT EXISTS meeting_participants_user_idx ON meeting_participants (user_id);

-- 'mine': one per user per meeting, private to that user. 'summary': one per meeting, shared,
-- optimistic concurrency via version. 'conflict': a client's losing copy, kept, never merged away.
CREATE TABLE IF NOT EXISTS meeting_notes (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('mine', 'summary', 'conflict')),
  markdown TEXT NOT NULL DEFAULT '',
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS meeting_notes_mine_idx ON meeting_notes (meeting_id, user_id) WHERE kind = 'mine';
CREATE UNIQUE INDEX IF NOT EXISTS meeting_notes_summary_idx ON meeting_notes (meeting_id) WHERE kind = 'summary';

CREATE TABLE IF NOT EXISTS meeting_tasks (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES meetings(id) ON DELETE CASCADE,
  creator_user_id TEXT NOT NULL REFERENCES users(id),
  assignee_user_id TEXT REFERENCES users(id),
  assignment_status TEXT NOT NULL DEFAULT 'accepted' CHECK (assignment_status IN ('accepted', 'proposed', 'declined')),
  text TEXT NOT NULL,
  owner_label TEXT,
  due_at TIMESTAMPTZ,
  has_due_time BOOLEAN NOT NULL DEFAULT false,
  priority TEXT,
  estimated_minutes INTEGER,
  scheduled_start TIMESTAMPTZ,
  scheduled_end TIMESTAMPTZ,
  scheduled_tz TEXT,
  google_event_id TEXT,
  done BOOLEAN NOT NULL DEFAULT false,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS meeting_tasks_org_updated_idx ON meeting_tasks (org_id, updated_at);
CREATE INDEX IF NOT EXISTS meeting_tasks_meeting_idx ON meeting_tasks (meeting_id);
CREATE INDEX IF NOT EXISTS meeting_tasks_assignee_idx ON meeting_tasks (assignee_user_id);
ALTER TABLE meeting_tasks ADD COLUMN IF NOT EXISTS subtasks JSONB;
ALTER TABLE meeting_tasks ADD COLUMN IF NOT EXISTS source_quote TEXT;
ALTER TABLE meeting_tasks ADD COLUMN IF NOT EXISTS source_speaker TEXT;
ALTER TABLE meeting_tasks ADD COLUMN IF NOT EXISTS source_ts_ms INTEGER;
ALTER TABLE meeting_tasks ADD COLUMN IF NOT EXISTS urgency TEXT;
ALTER TABLE meeting_tasks ADD COLUMN IF NOT EXISTS urgency_reason TEXT;

CREATE TABLE IF NOT EXISTS meeting_timeline (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  detail TEXT,
  kind TEXT,
  at_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meeting_timeline_meeting_idx ON meeting_timeline (meeting_id);

CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT,
  meeting_id TEXT,
  workspace_id TEXT,
  label TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  source TEXT NOT NULL CHECK (source IN ('timer', 'meeting')),
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS time_entries_user_idx ON time_entries (org_id, user_id, updated_at);

CREATE TABLE IF NOT EXISTS recording_leases (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  ical_uid TEXT NOT NULL,
  recurrence_start_utc TIMESTAMPTZ NOT NULL,
  meeting_id TEXT,
  holder_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  holder_name TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, ical_uid, recurrence_start_utc)
);

CREATE TABLE IF NOT EXISTS personal_access_tokens (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  secret_hash BYTEA NOT NULL CHECK (length(secret_hash) = 32),
  scopes TEXT[] NOT NULL CHECK (scopes <@ ARRAY['meetings:read', 'meetings:write', 'tasks:read', 'tasks:write', 'time:read']::text[]),
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS personal_access_tokens_user_idx ON personal_access_tokens (user_id);

CREATE TABLE IF NOT EXISTS sync_log (
  seq BIGSERIAL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  entity TEXT NOT NULL CHECK (entity IN ('meeting', 'note', 'task', 'time_entry', 'folder', 'timeline')),
  entity_id TEXT NOT NULL,
  folder_id TEXT,
  owner_user_id TEXT,
  deleted BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_log_org_seq_idx ON sync_log (org_id, seq);

-- Idempotent push: the stored answer for each (user, client mutation id).
CREATE TABLE IF NOT EXISTS push_receipts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mutation_id TEXT NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, mutation_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_org_idx ON audit_log (org_id, created_at);

-- ---------------------------------------------------------------------------------------------
-- Live meeting chat (beta). Temporary and separate on purpose: nothing here is in sync_log, in
-- meetings/notes/tasks or in the agent API. *_enc columns are AES-256-GCM (src/chat/crypto.ts).
-- seq is one counter per room; a membership is the window (from_seq, to_seq] its user may see.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chat_rooms (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  meeting_id TEXT NOT NULL,
  occurrence_mac BYTEA,
  key_id TEXT NOT NULL,
  wrapped_key BYTEA NOT NULL,
  meta_enc BYTEA NOT NULL,
  code_mac BYTEA,
  code_enc BYTEA,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'handover', 'frozen', 'ended')),
  recording TEXT NOT NULL DEFAULT 'recording' CHECK (recording IN ('recording', 'paused')),
  host_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  host_device_id TEXT,
  host_epoch INTEGER NOT NULL DEFAULT 1,
  -- Last sign of the recording itself. chat_devices.last_seen_at is only the person's presence.
  host_seen_at TIMESTAMPTZ NOT NULL,
  host_lost_at TIMESTAMPTZ,
  offer_user_id TEXT,
  offer_expires_at TIMESTAMPTZ,
  declined_user_ids TEXT[] NOT NULL DEFAULT '{}',
  deadline_at TIMESTAMPTZ,
  last_seq BIGINT NOT NULL DEFAULT 0,
  rev BIGINT NOT NULL DEFAULT 1,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_open_meeting_idx ON chat_rooms (org_id, meeting_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_open_occurrence_idx ON chat_rooms (org_id, occurrence_mac) WHERE ended_at IS NULL AND occurrence_mac IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_open_code_idx ON chat_rooms (org_id, code_mac) WHERE ended_at IS NULL AND code_mac IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_room_users (
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited BOOLEAN NOT NULL DEFAULT false,
  was_host BOOLEAN NOT NULL DEFAULT false,
  removed BOOLEAN NOT NULL DEFAULT false,
  last_read_seq BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_room_users_user_idx ON chat_room_users (user_id);

CREATE TABLE IF NOT EXISTS chat_memberships (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_seq BIGINT NOT NULL,
  to_seq BIGINT,
  joined_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_memberships_active_idx ON chat_memberships (room_id, user_id) WHERE to_seq IS NULL;
CREATE INDEX IF NOT EXISTS chat_memberships_user_idx ON chat_memberships (user_id, room_id);

CREATE TABLE IF NOT EXISTS chat_devices (
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  can_host BOOLEAN NOT NULL DEFAULT false,
  online BOOLEAN NOT NULL DEFAULT true,
  last_seen_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (room_id, user_id, device_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  text_enc BYTEA NOT NULL,
  reply_to_id TEXT,
  mentions TEXT[] NOT NULL DEFAULT '{}',
  sent_at TIMESTAMPTZ NOT NULL,
  UNIQUE (room_id, seq),
  UNIQUE (room_id, author_user_id, client_id)
);

CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji_tag TEXT NOT NULL,
  emoji_enc BYTEA NOT NULL,
  seq BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji_tag)
);

-- Files live in the database, so deleting a room deletes them in the same transaction.
CREATE TABLE IF NOT EXISTS chat_attachments (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  uploader_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL,
  seq BIGINT,
  position INTEGER NOT NULL DEFAULT 0,
  meta_enc BYTEA NOT NULL,
  data_enc BYTEA NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_attachments_room_idx ON chat_attachments (room_id);
CREATE INDEX IF NOT EXISTS chat_attachments_message_idx ON chat_attachments (message_id);

-- Pins, internal notes and tasks: the only chat content that outlives the recording.
-- seqs: when its content came about: the source message, the item itself, every later change of text, assignee or
-- due date. Only people who were there for all of them may see it.
CREATE TABLE IF NOT EXISTS chat_saved_items (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pin', 'note', 'task')),
  seqs BIGINT[] NOT NULL CHECK (cardinality(seqs) > 0),
  message_id TEXT,
  creator_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body_enc BYTEA NOT NULL,
  done BOOLEAN NOT NULL DEFAULT false,
  assignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  due_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_saved_items_room_idx ON chat_saved_items (room_id);
CREATE INDEX IF NOT EXISTS chat_saved_items_message_idx ON chat_saved_items (message_id);

CREATE TABLE IF NOT EXISTS chat_saved_attachments (
  item_id TEXT NOT NULL REFERENCES chat_saved_items(id) ON DELETE CASCADE,
  attachment_id TEXT NOT NULL REFERENCES chat_attachments(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, attachment_id)
);
CREATE INDEX IF NOT EXISTS chat_saved_attachments_attachment_idx ON chat_saved_attachments (attachment_id);

-- Wrong codes only, for rate limiting. Never the code that was typed.
CREATE TABLE IF NOT EXISTS chat_join_attempts (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_join_attempts_idx ON chat_join_attempts (org_id, at);

-- ---------------------------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER, owner-owned, fixed search_path). Mirror src/access.ts.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mb_uid() RETURNS TEXT LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_user_id', true), '') $$;

CREATE OR REPLACE FUNCTION mb_org() RETURNS TEXT LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.current_org_id', true), '') $$;

CREATE OR REPLACE FUNCTION mb_role_rank(r TEXT) RETURNS INT LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE r WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END $$;

CREATE OR REPLACE FUNCTION mb_org_role(p_org TEXT) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM org_members WHERE org_id = p_org AND user_id = mb_uid() AND p_org = mb_org()
$$;

CREATE OR REPLACE FUNCTION mb_folder_role(p_folder TEXT) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN mb_org_role(f.org_id) IS NULL THEN NULL
    WHEN f.is_shared AND mb_org_role(f.org_id) = 'admin' THEN 'admin'
    ELSE (SELECT fm.role FROM folder_members fm WHERE fm.folder_id = f.id AND fm.user_id = mb_uid())
  END
  FROM folders f WHERE f.id = p_folder
$$;

CREATE OR REPLACE FUNCTION mb_meeting_role(p_meeting TEXT) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN mb_org_role(m.org_id) IS NULL THEN NULL
    WHEN m.owner_user_id = mb_uid() THEN 'admin'
    WHEN m.visibility <> 'shared' THEN NULL
    ELSE (
      SELECT r FROM (
        SELECT mp.role AS r FROM meeting_participants mp WHERE mp.meeting_id = m.id AND mp.user_id = mb_uid()
        UNION ALL
        SELECT mb_folder_role(m.folder_id) FROM folders f WHERE f.id = m.folder_id AND f.deleted_at IS NULL
      ) roles WHERE r IS NOT NULL ORDER BY mb_role_rank(r) DESC LIMIT 1
    )
  END
  FROM meetings m WHERE m.id = p_meeting
$$;

CREATE OR REPLACE FUNCTION mb_can_write(r TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS
$$ SELECT r IN ('admin', 'editor') $$;

CREATE OR REPLACE FUNCTION mb_folder_org(p_folder TEXT) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT org_id FROM folders WHERE id = p_folder
$$;

-- For the check of an UPDATE, which runs before the row is written: the folder the meeting is in, or was last shared in.
-- VOLATILE, so that it sees a move somebody else committed while the statement waited: STABLE would let the caller undo it.
CREATE OR REPLACE FUNCTION mb_meeting_in_folder(p_meeting TEXT, p_folder TEXT) RETURNS BOOLEAN
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM meetings WHERE id = p_meeting AND p_folder IN (folder_id, shared_folder_id))
$$;

-- Who decides whether a meeting is there and who is invited: its owner, and who may write in its folder.
CREATE OR REPLACE FUNCTION mb_manages_meeting(p_owner TEXT, p_folder TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT p_owner = mb_uid() OR EXISTS (SELECT 1 FROM folders f WHERE f.id = p_folder AND f.deleted_at IS NULL AND mb_can_write(mb_folder_role(f.id)))
$$;

-- What a policy can't check, because it doesn't see the row as it was (D-17; the same rules as in src/access.ts): only the
-- owner moves a meeting, who may not write in a folder shows it there only when it was shared there last, and an invited
-- editor changes content only. OLD is the newest committed row, also after waiting for another writer.
CREATE OR REPLACE FUNCTION mb_meeting_change() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  moved BOOLEAN;
  -- and what the database counts itself. A new column stays closed to invited editors until it is listed.
  content CONSTANT TEXT[] := ARRAY['title', 'started_at', 'ended_at', 'transcript', 'note_kind', 'ideation_framework', 'audio_object_key', 'version', 'updated_at', 'shared_folder_id'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.shared_folder_id := NULL;
    RETURN NEW;
  END IF;
  moved := NEW.folder_id IS DISTINCT FROM OLD.folder_id;
  NEW.shared_folder_id := OLD.shared_folder_id;
  IF OLD.folder_id IS NOT NULL AND OLD.visibility = 'shared' AND (moved OR NEW.visibility <> 'shared') THEN
    NEW.shared_folder_id := OLD.folder_id;
  END IF;
  -- migrations and maintenance run as the owner of the schema
  IF current_user <> 'mb_app' THEN RETURN NEW; END IF;

  IF moved AND OLD.owner_user_id IS DISTINCT FROM mb_uid() THEN
    RAISE EXCEPTION 'only the owner moves a meeting' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.folder_id IS NOT NULL AND (moved OR (NEW.visibility = 'shared' AND OLD.visibility <> 'shared'))
     AND NEW.folder_id IS DISTINCT FROM OLD.shared_folder_id AND mb_can_write(mb_folder_role(NEW.folder_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'no right to show a meeting in this folder' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF mb_manages_meeting(OLD.owner_user_id, OLD.folder_id) IS NOT TRUE THEN
    IF to_jsonb(NEW) - content IS DISTINCT FROM to_jsonb(OLD) - content THEN
      RAISE EXCEPTION 'an invited editor changes content only' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER mb_meeting_change BEFORE INSERT OR UPDATE ON meetings FOR EACH ROW EXECUTE FUNCTION mb_meeting_change();

CREATE OR REPLACE FUNCTION mb_user_in_org(p_user TEXT, p_org TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM org_members WHERE org_id = p_org AND user_id = p_user)
$$;

-- The creator's first admin row: only for a folder inserted by this very transaction, so an
-- orphaned older folder can never be claimed.
CREATE OR REPLACE FUNCTION mb_folder_created_here(p_folder TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM folders WHERE id = p_folder AND org_id = mb_org() AND xmin = pg_current_xact_id()::xid)
    AND NOT EXISTS (SELECT 1 FROM folder_members WHERE folder_id = p_folder)
$$;

-- Live chat: a member of an open room right now / was a member at every one of `p_seqs`.
CREATE OR REPLACE FUNCTION mb_chat_member(p_room TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM chat_rooms r JOIN chat_memberships m ON m.room_id = r.id
    WHERE r.id = p_room AND r.ended_at IS NULL AND mb_org_role(r.org_id) IS NOT NULL
      AND m.user_id = mb_uid() AND m.to_seq IS NULL AND NOT m.revoked)
$$;
CREATE OR REPLACE FUNCTION mb_chat_was_there(p_room TEXT, p_user TEXT, p_seqs BIGINT[]) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM unnest(p_seqs) AS s(seq) WHERE NOT EXISTS (SELECT 1 FROM chat_memberships m
    WHERE m.room_id = p_room AND m.user_id = p_user AND NOT m.revoked AND s.seq > m.from_seq AND (m.to_seq IS NULL OR s.seq <= m.to_seq)))
$$;
CREATE OR REPLACE FUNCTION mb_chat_covers(p_room TEXT, p_seqs BIGINT[]) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM chat_rooms r WHERE r.id = p_room AND mb_org_role(r.org_id) IS NOT NULL) AND mb_chat_was_there(p_room, mb_uid(), p_seqs)
$$;
CREATE OR REPLACE FUNCTION mb_chat_ended(p_room TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM chat_rooms WHERE id = p_room AND ended_at IS NOT NULL)
$$;

-- Whoever leaves the team loses every chat window in the same transaction, whatever the server is doing and also with
-- chat switched off. Being added again brings nothing back. Device rows stay: they tell the chat service whom to notify.
CREATE OR REPLACE FUNCTION mb_chat_member_removed() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- The chat service's own lock: a join in flight is either finished and undone below, or refused after this commits.
  PERFORM 1 FROM chat_rooms r WHERE r.org_id = OLD.org_id
    AND (r.ended_at IS NULL OR EXISTS (SELECT 1 FROM chat_memberships m WHERE m.room_id = r.id AND m.user_id = OLD.user_id))
    ORDER BY r.id FOR UPDATE;
  UPDATE chat_memberships m SET revoked = true, to_seq = coalesce(m.to_seq, r.last_seq)
    FROM chat_rooms r WHERE r.id = m.room_id AND r.org_id = OLD.org_id AND m.user_id = OLD.user_id;
  UPDATE chat_room_users u SET removed = true, invited = false, was_host = false
    FROM chat_rooms r WHERE r.id = u.room_id AND r.org_id = OLD.org_id AND u.user_id = OLD.user_id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER mb_chat_member_removed AFTER DELETE ON org_members FOR EACH ROW EXECUTE FUNCTION mb_chat_member_removed();

-- PAT lookup runs before any user context exists; it returns one row by id and nothing else.
CREATE OR REPLACE FUNCTION mb_pat_lookup(p_id TEXT)
RETURNS TABLE (id TEXT, org_id TEXT, user_id TEXT, name TEXT, secret_hash BYTEA, scopes TEXT[], expires_at TIMESTAMPTZ, last_used_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.org_id, t.user_id, t.name, t.secret_hash, t.scopes, t.expires_at, t.last_used_at, t.revoked_at, t.created_at
  FROM personal_access_tokens t WHERE t.id = p_id
$$;

REVOKE ALL ON FUNCTION mb_pat_lookup(TEXT) FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- Privileges for mb_app (only what request paths need)
-- ---------------------------------------------------------------------------------------------
GRANT SELECT ON server_meta, users, orgs TO mb_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_members, folder_members, meeting_participants TO mb_app;
GRANT SELECT, INSERT, UPDATE ON folders, meetings, meeting_notes, meeting_tasks, meeting_timeline, time_entries TO mb_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON recording_leases TO mb_app;
GRANT SELECT, INSERT, UPDATE ON personal_access_tokens TO mb_app;
GRANT SELECT, INSERT ON sync_log, audit_log TO mb_app;
GRANT SELECT, INSERT ON push_receipts TO mb_app;
GRANT USAGE ON SEQUENCE sync_log_seq_seq, audit_log_id_seq TO mb_app;
-- Live chat content is read-only for mb_app; rooms, codes, presence and memberships are not granted at all.
GRANT SELECT ON chat_messages, chat_reactions, chat_attachments, chat_saved_items, chat_saved_attachments TO mb_app;

-- ---------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------
ALTER TABLE org_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE folder_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_timeline ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE recording_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_room_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_saved_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_saved_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_join_attempts ENABLE ROW LEVEL SECURITY;

-- Recreate policies on every run so edits here take effect.
DO $$
DECLARE p RECORD;
BEGIN
  FOR p IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE 'mb\_%' LOOP
    EXECUTE format('DROP POLICY %I ON %I', p.policyname, p.tablename);
  END LOOP;
END $$;

-- membership: members read their org's roster; only org admins change it.
CREATE POLICY mb_org_members_select ON org_members FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_org_members_write ON org_members FOR ALL TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) = 'admin')
  WITH CHECK (org_id = mb_org() AND mb_org_role(org_id) = 'admin');

-- folder membership: folder admins manage it (org admins too, for cleanup when someone leaves the org).
-- New members must already belong to the org.
CREATE POLICY mb_folder_members_select ON folder_members FOR SELECT TO mb_app
  USING (mb_folder_role(folder_id) IS NOT NULL);
CREATE POLICY mb_folder_members_insert ON folder_members FOR INSERT TO mb_app
  WITH CHECK (mb_user_in_org(user_id, mb_folder_org(folder_id)) AND (
    mb_folder_role(folder_id) = 'admin'
    OR (user_id = mb_uid() AND role = 'admin' AND mb_folder_created_here(folder_id))));
CREATE POLICY mb_folder_members_update ON folder_members FOR UPDATE TO mb_app
  USING (mb_folder_role(folder_id) = 'admin')
  WITH CHECK (mb_folder_role(folder_id) = 'admin');
CREATE POLICY mb_folder_members_delete ON folder_members FOR DELETE TO mb_app
  USING (mb_folder_role(folder_id) = 'admin' OR mb_org_role(mb_folder_org(folder_id)) = 'admin');

-- participants: who manages the meeting adds org members (never as admin unless they are the owner).
CREATE POLICY mb_participants_select ON meeting_participants FOR SELECT TO mb_app
  USING (mb_meeting_role(meeting_id) IS NOT NULL);
CREATE POLICY mb_participants_insert ON meeting_participants FOR INSERT TO mb_app
  WITH CHECK (mb_can_write(mb_meeting_role(meeting_id))
              AND EXISTS (SELECT 1 FROM meetings m WHERE m.id = meeting_id AND mb_manages_meeting(m.owner_user_id, m.folder_id))
              AND mb_user_in_org(user_id, mb_org())
              AND (role <> 'admin' OR mb_meeting_role(meeting_id) = 'admin'));
CREATE POLICY mb_participants_update ON meeting_participants FOR UPDATE TO mb_app
  USING (mb_meeting_role(meeting_id) = 'admin')
  WITH CHECK (mb_meeting_role(meeting_id) = 'admin');
CREATE POLICY mb_participants_delete ON meeting_participants FOR DELETE TO mb_app
  USING (mb_meeting_role(meeting_id) = 'admin');

-- folders: visible to members; org editors/admins create; folder editors/admins update.
CREATE POLICY mb_folders_select ON folders FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_folder_role(id) IS NOT NULL);
CREATE POLICY mb_folders_insert ON folders FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND mb_can_write(mb_org_role(org_id)));
CREATE POLICY mb_folders_update ON folders FOR UPDATE TO mb_app
  USING (org_id = mb_org() AND mb_can_write(mb_folder_role(id)))
  WITH CHECK (org_id = mb_org());

-- meetings: owner, or (shared) participants and folder members. Viewers read only.
CREATE POLICY mb_meetings_select ON meetings FOR SELECT TO mb_app
  USING (org_id = mb_org() AND (owner_user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL OR mb_meeting_role(id) IS NOT NULL));
CREATE POLICY mb_meetings_insert ON meetings FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND owner_user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL
              AND (folder_id IS NULL OR mb_can_write(mb_folder_role(folder_id))));
-- Moving a meeting into a folder needs a role there. Leaving it where it is, or putting it back, does not: the owner may be
-- out of the folder. Who may move and show it: mb_meeting_change().
CREATE POLICY mb_meetings_update ON meetings FOR UPDATE TO mb_app
  USING (org_id = mb_org() AND mb_can_write(mb_meeting_role(id)))
  WITH CHECK (org_id = mb_org() AND (folder_id IS NULL OR mb_folder_role(folder_id) IS NOT NULL OR mb_meeting_in_folder(id, folder_id)));

-- notes: 'mine' and 'conflict' belong to their author; 'summary' follows the meeting role.
CREATE POLICY mb_notes_select ON meeting_notes FOR SELECT TO mb_app
  USING (mb_meeting_role(meeting_id) IS NOT NULL AND (user_id = mb_uid() OR kind = 'summary'));
CREATE POLICY mb_notes_insert ON meeting_notes FOR INSERT TO mb_app
  WITH CHECK (user_id = mb_uid() AND mb_meeting_role(meeting_id) IS NOT NULL
              AND (kind <> 'summary' OR mb_can_write(mb_meeting_role(meeting_id))));
CREATE POLICY mb_notes_update ON meeting_notes FOR UPDATE TO mb_app
  USING ((kind = 'summary' AND mb_can_write(mb_meeting_role(meeting_id)))
         OR (kind <> 'summary' AND user_id = mb_uid() AND mb_meeting_role(meeting_id) IS NOT NULL))
  WITH CHECK (user_id = mb_uid());

-- tasks: creator, assignee, or anyone who can read the meeting; writes need editor+ (or creator/assignee).
CREATE POLICY mb_tasks_select ON meeting_tasks FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL
         AND (creator_user_id = mb_uid() OR assignee_user_id = mb_uid()
              OR (meeting_id IS NOT NULL AND mb_meeting_role(meeting_id) IS NOT NULL)));
CREATE POLICY mb_tasks_insert ON meeting_tasks FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND creator_user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL
              AND (meeting_id IS NULL OR mb_can_write(mb_meeting_role(meeting_id))));
CREATE POLICY mb_tasks_update ON meeting_tasks FOR UPDATE TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL
         AND (creator_user_id = mb_uid() OR assignee_user_id = mb_uid()
              OR (meeting_id IS NOT NULL AND mb_can_write(mb_meeting_role(meeting_id)))))
  WITH CHECK (org_id = mb_org());

CREATE POLICY mb_timeline_select ON meeting_timeline FOR SELECT TO mb_app
  USING (mb_meeting_role(meeting_id) IS NOT NULL);
CREATE POLICY mb_timeline_insert ON meeting_timeline FOR INSERT TO mb_app
  WITH CHECK (mb_can_write(mb_meeting_role(meeting_id)));
CREATE POLICY mb_timeline_update ON meeting_timeline FOR UPDATE TO mb_app
  USING (mb_can_write(mb_meeting_role(meeting_id)))
  WITH CHECK (mb_can_write(mb_meeting_role(meeting_id)));

-- time entries are personal.
CREATE POLICY mb_time_all ON time_entries FOR ALL TO mb_app
  USING (org_id = mb_org() AND user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL)
  WITH CHECK (org_id = mb_org() AND user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL);

-- leases: the whole org sees who is recording; you can only ever write yourself in as holder.
-- Takeover of an expired lease is decided in the upsert's WHERE clause (clock-injected).
CREATE POLICY mb_leases_select ON recording_leases FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_leases_insert ON recording_leases FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND holder_user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_leases_update ON recording_leases FOR UPDATE TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL)
  WITH CHECK (org_id = mb_org() AND holder_user_id = mb_uid());
CREATE POLICY mb_leases_delete ON recording_leases FOR DELETE TO mb_app
  USING (org_id = mb_org() AND holder_user_id = mb_uid());

CREATE POLICY mb_pats_all ON personal_access_tokens FOR ALL TO mb_app
  USING (org_id = mb_org() AND user_id = mb_uid())
  WITH CHECK (org_id = mb_org() AND user_id = mb_uid() AND mb_org_role(org_id) IS NOT NULL);

CREATE POLICY mb_sync_log_select ON sync_log FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_sync_log_insert ON sync_log FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL);

CREATE POLICY mb_receipts_all ON push_receipts FOR ALL TO mb_app
  USING (user_id = mb_uid())
  WITH CHECK (user_id = mb_uid() AND org_id = mb_org());

CREATE POLICY mb_audit_insert ON audit_log FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND actor_user_id = mb_uid());
CREATE POLICY mb_audit_select ON audit_log FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) = 'admin');

-- live chat: messages and reactions from your own time in the room, while you are in it. Saved items stay readable after the end.
CREATE POLICY mb_chat_messages_select ON chat_messages FOR SELECT TO mb_app
  USING (mb_chat_member(room_id) AND mb_chat_covers(room_id, ARRAY[seq]));
CREATE POLICY mb_chat_reactions_select ON chat_reactions FOR SELECT TO mb_app
  USING (EXISTS (SELECT 1 FROM chat_messages m WHERE m.id = chat_reactions.message_id AND mb_chat_covers(m.room_id, ARRAY[chat_reactions.seq])));
CREATE POLICY mb_chat_saved_select ON chat_saved_items FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_chat_covers(room_id, seqs) AND (mb_chat_member(room_id) OR mb_chat_ended(room_id)));
CREATE POLICY mb_chat_saved_files_select ON chat_saved_attachments FOR SELECT TO mb_app
  USING (EXISTS (SELECT 1 FROM chat_saved_items i WHERE i.id = chat_saved_attachments.item_id));
CREATE POLICY mb_chat_attachments_select ON chat_attachments FOR SELECT TO mb_app
  USING ((message_id IS NOT NULL AND mb_chat_member(room_id) AND mb_chat_covers(room_id, ARRAY[seq]))
         OR (message_id IS NULL AND seq IS NULL AND uploader_user_id = mb_uid() AND mb_chat_member(room_id))
         OR EXISTS (SELECT 1 FROM chat_saved_attachments sa WHERE sa.attachment_id = chat_attachments.id));
