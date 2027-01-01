import type { DatabaseSync } from 'node:sqlite'

/**
 * Team sync's tables, columns and triggers (Store's constructor calls this; idempotent on every open).
 *
 * The outbox is filled by triggers, so every way a meeting, note, task, folder or time entry is written (the window, a summary,
 * MCP, the Local API, the phone) is caught. Every trigger is off unless a team server is connected and bound to an
 * org (sync_state), and while pulled records are applied (applying = 1), so solo use never writes a row here.
 * Private meetings never enqueue anything: the triggers check visibility, and engine.ts checks again before it sends.
 *
 * A queue row with payload_json NULL is "open": its payload is built from the live row when it is sent. Once built
 * (or written as a tombstone) it is frozen with its mutation_id, so a retry replays exactly what was sent before.
 */
const ON = '(SELECT org_id IS NOT NULL AND session_sealed IS NOT NULL AND applying = 0 FROM sync_state WHERE id = 1)'
const NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)"
const open = (type: string, id: string) => `NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = '${type}' AND q.entity_id = ${id} AND q.payload_json IS NULL)`
/** an open row for the entity, unless one is already waiting */
const enqueue = (type: string, id: string, when = '1') =>
  `INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT '${type}', ${id}, ${NOW} WHERE ${when} AND ${open(type, id)};`
/** a deletion of something the server already has: frozen at once, the row it was built from is gone */
const tombstone = (type: string, id: string, payload: string, baseVersion: string) =>
  `DELETE FROM sync_queue WHERE entity_type = '${type}' AND entity_id = ${id} AND payload_json IS NULL;
   INSERT INTO sync_queue (mutation_id, entity_type, entity_id, payload_json, base_version, created_at) VALUES (lower(hex(randomblob(16))), '${type}', ${id}, ${payload}, ${baseVersion}, ${NOW});`
const sharedMeeting = (id: string) => `EXISTS (SELECT 1 FROM meetings m WHERE m.id = ${id} AND m.visibility = 'shared')`
/** the one folder of a meeting the server hears of: the first shared one it was put in */
export const sharedFolder = (meetingId: string, except = "''") =>
  `(SELECT f.id FROM folder_meetings fm JOIN folders f ON f.id = fm.folder_id WHERE fm.meeting_id = ${meetingId} AND f.is_shared = 1 AND f.id != ${except} ORDER BY fm.added_at LIMIT 1)`
/** meetings.synced_fields as the row stands now: what this Mac and the server last agreed on (engine.ts, build) */
export const SYNCED_NOW = `json_object('title', title, 'visibility', visibility, 'folderId', ${sharedFolder('meetings.id')},
  'attendees', json(CASE WHEN json_valid(attendees) THEN attendees ELSE '[]' END), 'icalUid', ical_uid, 'recurrenceStartUtc', recurrence_start_utc, 'deleted', json(iif(trashed_at IS NULL, 'false', 'true')))`
/** a folder that goes, or stops being shared, takes no meeting out of itself on the server: the meeting's place here is agreed again */
const folderGone = `UPDATE meetings SET synced_fields = json_set(synced_fields, '$.folderId', ${sharedFolder('meetings.id', 'OLD.id')})
  WHERE json_extract(synced_fields, '$.folderId') = OLD.id AND EXISTS (SELECT 1 FROM folder_meetings fm WHERE fm.folder_id = OLD.id AND fm.meeting_id = meetings.id);`
/** why a queue row is set aside that no server refused: it waited at the update, and nobody can tell what the person wants (agreeOnUpdate) */
export const UNCLEAR = 'update:unclear'
/**
 * a meeting row that goes is this person's to delete on the server too: not merged into another one, theirs, and not one
 * that lies in the trash here while the server has it, with nobody knowing which of the two is newer
 */
const OWN = `(OLD.canonical_server_id IS NULL AND (OLD.server_owner_id IS NULL OR OLD.server_owner_id IS (SELECT user_id FROM sync_state WHERE id = 1))
  AND NOT EXISTS (SELECT 1 FROM sync_queue u WHERE u.entity_type = 'meeting' AND u.entity_id = OLD.id AND u.quarantined_reason = '${UNCLEAR}' AND json_extract(u.payload_json, '$.data.deleted')))`
const changed = (cols: string[]) => `(${cols.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')})`

// Columns added late (trashed_at, icon, color) are never compared as OLD.x: tests make an older database by dropping
// them, which SQLite refuses while a trigger reads them. Their triggers fire on UPDATE OF alone
const MEETING_COLS = ['title', 'started_at', 'ended_at', 'attendees', 'visibility', 'ical_uid', 'recurrence_start_utc']
const TASK_COLS = ['meeting_id', 'text', 'owner', 'email', 'due_at', 'has_due_time', 'priority', 'done', 'deleted', 'trashed_at', 'estimated_minutes', 'scheduled_start', 'scheduled_end', 'scheduled_tz', 'google_event_id']
// structured tasks and voice ideation: written only when they change (store.ts), so their triggers fire on UPDATE OF alone
const TASK_STRUCTURE_COLS = ['subtasks_json', 'source_quote', 'source_speaker', 'source_ts_ms', 'urgency', 'urgency_reason']
const MEETING_KIND_COLS = ['note_kind', 'ideation_framework']
const FOLDER_COLS = ['name', 'is_shared', 'audio_sync_enabled', 'audio_retention_days']
// never updated_at: a running timer's heartbeat writes it every 30 s (timeTracking.ts)
const TIME_COLS = ['task_id', 'meeting_id', 'workspace_id', 'label', 'started_at', 'ended_at', 'source', 'note']

const TRIGGERS = `
  CREATE TRIGGER sync_meetings_ai AFTER INSERT ON meetings WHEN NEW.visibility = 'shared' AND ${ON} BEGIN ${enqueue('meeting', 'NEW.id')} END;
  CREATE TRIGGER sync_meetings_au AFTER UPDATE OF ${MEETING_COLS.join(', ')} ON meetings
    WHEN (NEW.visibility = 'shared' OR (OLD.visibility = 'shared' AND NEW.version IS NOT NULL)) AND ${changed(MEETING_COLS)} AND ${ON} BEGIN
    ${enqueue('meeting', 'NEW.id')}
    ${enqueue('note', "NEW.id || ':mine'", `OLD.visibility != 'shared' AND NEW.visibility = 'shared' AND EXISTS (SELECT 1 FROM notes n WHERE n.meeting_id = NEW.id AND n.mine != '')`)}
    ${enqueue('note', "NEW.id || ':summary'", `OLD.visibility != 'shared' AND NEW.visibility = 'shared' AND EXISTS (SELECT 1 FROM notes n WHERE n.meeting_id = NEW.id AND n.enhanced IS NOT NULL)`)}
    INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'task', t.id, ${NOW} FROM meeting_tasks t
      WHERE OLD.visibility != 'shared' AND NEW.visibility = 'shared' AND t.meeting_id = NEW.id AND t.trashed_at IS NULL AND ${open('task', 't.id')};
  END;
  CREATE TRIGGER sync_meetings_trash_au AFTER UPDATE OF trashed_at ON meetings WHEN NEW.visibility = 'shared' AND ${ON} BEGIN ${enqueue('meeting', 'NEW.id')} END;
  CREATE TRIGGER sync_meetings_kind_au AFTER UPDATE OF ${MEETING_KIND_COLS.join(', ')} ON meetings WHEN NEW.visibility = 'shared' AND ${ON} BEGIN ${enqueue('meeting', 'NEW.id')} END;
  CREATE TRIGGER sync_meetings_people_au AFTER UPDATE OF keep_attendees ON meetings WHEN NEW.version IS NOT NULL BEGIN UPDATE meetings SET attendees_edited = NEW.attendees WHERE id = NEW.id; END;
  -- someone else's meeting goes only here: its tasks, deleted with it, are unknown to the server first, so sync_tasks_ad says nothing
  CREATE TRIGGER sync_meetings_bd BEFORE DELETE ON meetings WHEN NOT ${OWN} BEGIN UPDATE meeting_tasks SET version = NULL WHERE meeting_id = OLD.id; END;
  CREATE TRIGGER sync_meetings_ad AFTER DELETE ON meetings WHEN OLD.version IS NOT NULL AND ${OWN} AND ${ON} BEGIN
    ${tombstone('meeting', 'OLD.id', "json_object('type', 'meeting', 'id', COALESCE(OLD.canonical_server_id, OLD.id), 'baseVersion', OLD.version, 'data', json_object('deleted', json('true')))", 'OLD.version')}
  END;
  -- what was unclear about a meeting that is gone here is settled, and no list of its people stays behind; only an unclear deletion is still open
  CREATE TRIGGER sync_meetings_unclear_ad AFTER DELETE ON meetings BEGIN
    DELETE FROM sync_queue WHERE entity_type = 'meeting' AND entity_id = OLD.id AND quarantined_reason = '${UNCLEAR}' AND json_extract(payload_json, '$.data.deleted') IS NOT 1;
  END;
  CREATE TRIGGER sync_notes_ai AFTER INSERT ON notes WHEN ${ON} AND ${sharedMeeting('NEW.meeting_id')} BEGIN
    ${enqueue('note', "NEW.meeting_id || ':mine'", "NEW.mine != ''")}
    ${enqueue('note', "NEW.meeting_id || ':summary'", 'NEW.enhanced IS NOT NULL')}
  END;
  CREATE TRIGGER sync_notes_au AFTER UPDATE OF mine, enhanced ON notes WHEN ${ON} AND ${sharedMeeting('NEW.meeting_id')} BEGIN
    ${enqueue('note', "NEW.meeting_id || ':mine'", 'OLD.mine IS NOT NEW.mine')}
    ${enqueue('note', "NEW.meeting_id || ':summary'", 'OLD.enhanced IS NOT NEW.enhanced')}
  END;
  CREATE TRIGGER sync_tasks_ai AFTER INSERT ON meeting_tasks WHEN ${ON} AND ${sharedMeeting('NEW.meeting_id')} BEGIN ${enqueue('task', 'NEW.id')} END;
  CREATE TRIGGER sync_tasks_au AFTER UPDATE OF ${TASK_COLS.join(', ')} ON meeting_tasks
    WHEN ${ON} AND (${sharedMeeting('NEW.meeting_id')} OR NEW.version IS NOT NULL) AND ${changed(TASK_COLS)} BEGIN ${enqueue('task', 'NEW.id')} END;
  CREATE TRIGGER sync_tasks_structure_au AFTER UPDATE OF ${TASK_STRUCTURE_COLS.join(', ')} ON meeting_tasks
    WHEN ${ON} AND (${sharedMeeting('NEW.meeting_id')} OR NEW.version IS NOT NULL) BEGIN ${enqueue('task', 'NEW.id')} END;
  CREATE TRIGGER sync_tasks_ad AFTER DELETE ON meeting_tasks WHEN OLD.version IS NOT NULL AND ${ON} BEGIN
    ${tombstone('task', 'OLD.id', "json_object('type', 'task', 'id', OLD.id, 'baseVersion', OLD.version, 'data', json_object('deleted', json('true')))", 'OLD.version')}
  END;
  CREATE TRIGGER sync_folders_au AFTER UPDATE OF ${FOLDER_COLS.join(', ')} ON folders
    WHEN ${ON} AND (NEW.is_shared = 1 OR OLD.is_shared = 1) AND ${changed(FOLDER_COLS)} BEGIN ${enqueue('folder', 'NEW.id')} END;
  CREATE TRIGGER sync_folders_look_au AFTER UPDATE OF icon, color ON folders WHEN NEW.is_shared = 1 AND ${ON} BEGIN ${enqueue('folder', 'NEW.id')} END;
  CREATE TRIGGER sync_folders_gone_bu BEFORE UPDATE OF is_shared ON folders WHEN NEW.is_shared = 0 BEGIN ${folderGone} END;
  CREATE TRIGGER sync_folders_gone_bd BEFORE DELETE ON folders BEGIN ${folderGone} END;
  CREATE TRIGGER sync_folders_ad AFTER DELETE ON folders WHEN OLD.is_shared = 1 AND ${ON} BEGIN
    ${tombstone('folder', 'OLD.id', "json_object('type', 'folder', 'id', OLD.id, 'data', json_object('deleted', json('true')))", 'NULL')}
  END;
  CREATE TRIGGER sync_time_ai AFTER INSERT ON time_entries WHEN ${ON} BEGIN ${enqueue('time_entry', 'NEW.id')} END;
  CREATE TRIGGER sync_time_au AFTER UPDATE OF ${TIME_COLS.join(', ')} ON time_entries WHEN ${ON} AND ${changed(TIME_COLS)} BEGIN ${enqueue('time_entry', 'NEW.id')} END;
  CREATE TRIGGER sync_time_ad AFTER DELETE ON time_entries WHEN ${ON} BEGIN
    ${tombstone('time_entry', 'OLD.id', "json_object('type', 'time_entry', 'id', OLD.id, 'data', json_object('label', substr(COALESCE(OLD.label, ''), 1, 1000), 'startedAt', strftime('%Y-%m-%dT%H:%M:%fZ', OLD.started_at / 1000.0, 'unixepoch'), 'source', OLD.source, 'deleted', json('true')))", 'NULL')}
  END;
  CREATE TRIGGER sync_folder_meetings_ai AFTER INSERT ON folder_meetings WHEN ${ON} AND ${sharedMeeting('NEW.meeting_id')} BEGIN ${enqueue('meeting', 'NEW.meeting_id')} END;
  CREATE TRIGGER sync_folder_meetings_ad AFTER DELETE ON folder_meetings WHEN ${ON} AND ${sharedMeeting('OLD.meeting_id')} BEGIN ${enqueue('meeting', 'OLD.meeting_id')} END;`

const columnsOf = (db: DatabaseSync, table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((r) => String(r.name)))
function addColumns(db: DatabaseSync, table: string, cols: Array<[string, string]>) {
  const have = columnsOf(db, table)
  for (const [name, type] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
}

/**
 * A Mac already in use: how a meeting stands today counts as agreed, unless a change to it still waits or it is signed out.
 * The version before never said what the person had changed, nor showed here what another device decided about sharing and
 * folder. So then only what the version on the server guards goes by itself: title, own list, a restore, a take-back, and a
 * deletion made while the change waited (nothing is read from the server meanwhile, so it was made here). Sharing, folder,
 * someone else's list and any other deletion are set aside (UNCLEAR) until the server turns out to have them as they are
 * here, or the person decides again (engine.ts, settleUnclear).
 */
function agreeOnUpdate(db: DatabaseSync) {
  setAsideDeletions(db)
  const own = "q.entity_type = 'meeting' AND q.entity_id = meetings.id", frozen = "entity_type = 'meeting' AND base_version IS NOT NULL AND quarantined_reason IS NULL"
  const folder = sharedFolder('meetings.id'), now = 'version IS NOT NULL AND synced_fields IS NULL', updating = `entity_id IN (SELECT id FROM meetings WHERE ${now})`
  const signedOut = 'NOT COALESCE((SELECT org_id IS NOT NULL AND session_sealed IS NOT NULL FROM sync_state WHERE id = 1), 0)'
  const waits = `(${signedOut} OR EXISTS (SELECT 1 FROM sync_queue q WHERE ${own} AND q.quarantined_reason IS NULL))`
  // trashed_at is taken just before the trigger takes the time: 0 or 1 ms apart. Further apart only sets one more aside.
  // Signed out nothing waits, and no time shows whether it was deleted here or read from the server
  const deletedHere = `COALESCE(trashed_at + 1 >= (SELECT MIN(q.created_at) FROM sync_queue q WHERE ${own} AND q.quarantined_reason IS NULL), 0)`
  db.exec(`INSERT INTO sync_queue (entity_type, entity_id, payload_json, base_version, quarantined_reason, created_at)
    SELECT 'meeting', id, json_object('type', 'meeting', 'id', COALESCE(canonical_server_id, id), 'data', json_patch(json_object('title', title, 'visibility', visibility, 'folderId', ${folder},
      'attendees', json(CASE WHEN json_valid(attendees) THEN attendees ELSE '[]' END)), iif(${deletedHere}, '{}', json_object('deleted', json(iif(trashed_at IS NULL, 'false', 'true')))))), version, '${UNCLEAR}', ${NOW}
    FROM meetings WHERE ${now} AND visibility = 'shared' AND ${waits}`)
  // what was built already named all of it: of an own meeting sharing and folder, of someone else's (never with a sharing) the list
  db.exec(`UPDATE sync_queue SET payload_json = json_remove(payload_json, '$.data.attendees') WHERE ${frozen} AND ${updating} AND json_extract(payload_json, '$.data.visibility') IS NULL`)
  db.exec(`UPDATE sync_queue SET payload_json = json_remove(payload_json, '$.data.visibility', '$.data.folderId') WHERE ${frozen} AND ${updating} AND json_extract(payload_json, '$.data.visibility') = 'shared'`)
  db.exec(`UPDATE sync_queue SET payload_json = json_remove(payload_json, '$.data.deleted') WHERE ${frozen} AND ${updating} AND json_extract(payload_json, '$.data.deleted')
    AND EXISTS (SELECT 1 FROM meetings WHERE id = entity_id AND trashed_at IS NOT NULL AND NOT ${deletedHere})`)
  // folderRefused: the server never took the folder shown here, as far as anybody knows. While private nothing told it
  db.exec(`UPDATE meetings SET synced_fields = CASE WHEN visibility != 'shared' THEN json_object('visibility', visibility, 'folderRefused', json('true'))
      WHEN ${waits} THEN json_patch(json_object('visibility', visibility, 'folderId', ${folder}, 'folderRefused', json('true')), json_patch(iif(${signedOut}, json_object('title', title), '{}'),
        iif(trashed_at IS NULL, '{}', json_object('deleted', json(iif(${deletedHere}, 'false', 'true'))))))
      WHEN EXISTS (SELECT 1 FROM sync_queue q WHERE ${own}) THEN json_set(${SYNCED_NOW}, '$.folderRefused', json('true'))
      ELSE ${SYNCED_NOW} END WHERE ${now}`)
}

/**
 * Deletions that wait at the update: the version before also sent them when someone else's meeting was only removed from this
 * Mac, and its tasks with it. Whose it was is gone with its row, so they go only when an older change to it shows that: the
 * version before named the sharing of own meetings alone. Tasks gone with a meeting lie right before it, in the same
 * moment. A meeting that was sent already leaves a gap behind its tasks; a task deleted by hand has none, and goes.
 */
function setAsideDeletions(db: DatabaseSync) {
  const only = `json_extract(q.payload_json, '$.data') = '{"deleted":true}'`
  const rows = db.prepare(`SELECT seq, entity_type AS type, entity_id AS id, created_at AS at, quarantined_reason IS NOT NULL AS aside,
      CASE entity_type WHEN 'meeting' THEN ${only} AND NOT EXISTS (SELECT 1 FROM meetings WHERE id = q.entity_id) WHEN 'task' THEN ${only} AND NOT EXISTS (SELECT 1 FROM meeting_tasks WHERE id = q.entity_id) END AS gone,
      json_extract(q.payload_json, '$.id') = q.entity_id AND EXISTS (SELECT 1 FROM sync_queue o WHERE o.entity_type = 'meeting' AND o.entity_id = q.entity_id AND json_extract(o.payload_json, '$.data.visibility') IS NOT NULL) AS own
    FROM sync_queue q ORDER BY seq DESC`).all() as Array<{ seq: number; type: string; id: string; at: number; aside: number; gone: number | null; own: number }>
  const last = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'sync_queue'").get() as { seq: number } | undefined
  const set = db.prepare(`UPDATE sync_queue SET quarantined_reason = '${UNCLEAR}', payload_json = json_set(payload_json, '$.meetingId', ?) WHERE seq = ? AND quarantined_reason IS NULL`)
  // from the newest back: what the row behind the current one belongs to
  let behind = { seq: (last?.seq ?? 0) + 1, at: -1, unclear: false, meeting: null as string | null }
  for (const r of rows) {
    const next = r.seq + 1 !== behind.seq ? { unclear: true, meeting: null } : r.at === behind.at ? behind : { unclear: false, meeting: null }
    const mine = !r.gone ? { at: -1, unclear: false, meeting: null } : r.type === 'meeting' ? { at: r.at, unclear: !!r.aside || !r.own, meeting: r.id } : { at: r.at, unclear: next.unclear, meeting: next.meeting }
    if (mine.unclear) set.run(mine.meeting, r.seq)
    behind = { seq: r.seq, ...mine }
  }
}

export function teamSyncTables(db: DatabaseSync) {
  // all or nothing: an update that is cut short starts over as if it had never begun
  db.exec('BEGIN IMMEDIATE')
  try { tables(db); db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e }
}

function tables(db: DatabaseSync) {
  addColumns(db, 'meetings', [['version', 'INTEGER'], ['visibility', "TEXT NOT NULL DEFAULT 'private'"], ['ical_uid', 'TEXT'], ['recurrence_start_utc', 'TEXT'], ['canonical_server_id', 'TEXT'], ['server_owner_id', 'TEXT'],
    // the list as the person last set it: names the app adds by itself (callNames/) never go to someone else's meeting
    ['attendees_edited', 'TEXT']])
  const first = !columnsOf(db, 'meetings').has('synced_fields')
  addColumns(db, 'meetings', [['synced_fields', 'TEXT']])
  // the server versions a meeting's own notes and its summary apart
  addColumns(db, 'notes', [['mine_version', 'INTEGER'], ['summary_version', 'INTEGER']])
  addColumns(db, 'meeting_tasks', [['version', 'INTEGER'], ['assignment_status', "TEXT NOT NULL DEFAULT 'none'"], ['assigned_by', 'TEXT']])
  addColumns(db, 'folders', [['is_shared', 'INTEGER NOT NULL DEFAULT 0'], ['audio_sync_enabled', 'INTEGER NOT NULL DEFAULT 0'], ['audio_retention_days', 'INTEGER NOT NULL DEFAULT 30']])
  // no foreign key to meetings: these belong to this Mac's connection, never to a meeting (backup.ts leaves them out)
  db.exec(`CREATE TABLE IF NOT EXISTS sync_queue (seq INTEGER PRIMARY KEY AUTOINCREMENT, mutation_id TEXT UNIQUE, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      payload_json TEXT, base_version INTEGER, attempts INTEGER NOT NULL DEFAULT 0, next_retry_at INTEGER, quarantined_reason TEXT, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sync_queue_entity ON sync_queue(entity_type, entity_id);
    CREATE TABLE IF NOT EXISTS sync_state (id INTEGER PRIMARY KEY CHECK (id = 1), server_url TEXT, org_id TEXT, cursor INTEGER NOT NULL DEFAULT 0, epoch TEXT,
      last_synced_at INTEGER, session_sealed TEXT, user_id TEXT, user_email TEXT, user_name TEXT, bound_key TEXT, applying INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS meetings_canonical ON meetings(canonical_server_id) WHERE canonical_server_id IS NOT NULL;
    UPDATE sync_state SET applying = 0 WHERE applying != 0;`)
  // the mark that the step is done: a start of an earlier build may have ended right after adding synced_fields
  if (first || !columnsOf(db, 'sync_state').has('agreed_on_update')) {
    addColumns(db, 'sync_state', [['agreed_on_update', 'INTEGER']])
    agreeOnUpdate(db)
  }
  // made again on every open, so a database from before gets the current set
  for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync\\_%' ESCAPE '\\'").all() as Array<{ name: string }>) db.exec(`DROP TRIGGER "${String(r.name)}"`)
  db.exec(TRIGGERS)
}
