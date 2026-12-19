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

-- Live co-worker bot sessions (a headless browser that joins a Google Meet). meeting_id has no FK:
-- the meeting may exist only on the client. The worker authenticates callbacks with a per-session
-- token; only its SHA-256 is stored.
CREATE TABLE IF NOT EXISTS coworker_sessions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  meeting_id TEXT NOT NULL,
  started_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  meet_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'starting'
    CHECK (status IN ('starting', 'joining', 'needs_login', 'awaiting_admit', 'active', 'stopping', 'stopped', 'error')),
  screen_sharing BOOLEAN NOT NULL DEFAULT false,
  preview_url TEXT,
  callback_token_hash BYTEA NOT NULL CHECK (length(callback_token_hash) = 32),
  activity_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS coworker_sessions_meeting_idx ON coworker_sessions (org_id, meeting_id, created_at);
-- Freefall co-worker: more statuses and the pending safety-gate approval. Re-created so existing databases get the new list.
ALTER TABLE coworker_sessions ADD COLUMN IF NOT EXISTS pending_approval_json TEXT;
ALTER TABLE coworker_sessions DROP CONSTRAINT IF EXISTS coworker_sessions_status_check;
ALTER TABLE coworker_sessions ADD CONSTRAINT coworker_sessions_status_check
  CHECK (status IN ('starting', 'joining', 'needs_login', 'awaiting_admit', 'in_meeting', 'working', 'awaiting_approval', 'paused', 'active', 'stopping', 'left', 'stopped', 'error'));

CREATE TABLE IF NOT EXISTS coworker_artifacts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES coworker_sessions(id) ON DELETE CASCADE,
  meeting_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  content_base64 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS coworker_artifacts_session_idx ON coworker_artifacts (session_id, created_at);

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

-- PAT lookup runs before any user context exists; it returns one row by id and nothing else.
CREATE OR REPLACE FUNCTION mb_pat_lookup(p_id TEXT)
RETURNS TABLE (id TEXT, org_id TEXT, user_id TEXT, name TEXT, secret_hash BYTEA, scopes TEXT[], expires_at TIMESTAMPTZ, last_used_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.org_id, t.user_id, t.name, t.secret_hash, t.scopes, t.expires_at, t.last_used_at, t.revoked_at, t.created_at
  FROM personal_access_tokens t WHERE t.id = p_id
$$;

REVOKE ALL ON FUNCTION mb_pat_lookup(TEXT) FROM PUBLIC;

-- Worker callbacks arrive with no user context: one session row by id, for the token check.
CREATE OR REPLACE FUNCTION mb_coworker_session_lookup(p_id TEXT)
RETURNS TABLE (id TEXT, org_id TEXT, started_by TEXT, callback_token_hash BYTEA)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.org_id, s.started_by, s.callback_token_hash FROM coworker_sessions s WHERE s.id = p_id
$$;

REVOKE ALL ON FUNCTION mb_coworker_session_lookup(TEXT) FROM PUBLIC;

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
GRANT SELECT, INSERT, UPDATE ON coworker_sessions TO mb_app;
GRANT SELECT, INSERT ON coworker_artifacts TO mb_app;
GRANT USAGE ON SEQUENCE sync_log_seq_seq, audit_log_id_seq TO mb_app;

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
ALTER TABLE coworker_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE coworker_artifacts ENABLE ROW LEVEL SECURITY;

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

-- participants: meeting editors add org members (never as admin unless they are the owner).
CREATE POLICY mb_participants_select ON meeting_participants FOR SELECT TO mb_app
  USING (mb_meeting_role(meeting_id) IS NOT NULL);
CREATE POLICY mb_participants_insert ON meeting_participants FOR INSERT TO mb_app
  WITH CHECK (mb_can_write(mb_meeting_role(meeting_id))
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
CREATE POLICY mb_meetings_update ON meetings FOR UPDATE TO mb_app
  USING (org_id = mb_org() AND mb_can_write(mb_meeting_role(id)))
  WITH CHECK (org_id = mb_org() AND (folder_id IS NULL OR mb_folder_role(folder_id) IS NOT NULL));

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

-- co-worker: the whole org sees and controls its bot sessions; you only start one as yourself.
-- Artifacts must belong to a session of the same org.
CREATE POLICY mb_coworker_sessions_select ON coworker_sessions FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_coworker_sessions_insert ON coworker_sessions FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND started_by = mb_uid() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_coworker_sessions_update ON coworker_sessions FOR UPDATE TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL)
  WITH CHECK (org_id = mb_org());
CREATE POLICY mb_coworker_artifacts_select ON coworker_artifacts FOR SELECT TO mb_app
  USING (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL);
CREATE POLICY mb_coworker_artifacts_insert ON coworker_artifacts FOR INSERT TO mb_app
  WITH CHECK (org_id = mb_org() AND mb_org_role(org_id) IS NOT NULL
              AND EXISTS (SELECT 1 FROM coworker_sessions s WHERE s.id = session_id AND s.org_id = mb_org()));
