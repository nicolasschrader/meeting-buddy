import Foundation

/// Which team server and team a pull cursor belongs to: a cursor from one server (or team) means nothing on another.
public struct ServerSyncKey: Sendable, Hashable {
    public let baseURL: URL
    public let orgId: String
    public init(baseURL: URL, orgId: String) { self.baseURL = baseURL; self.orgId = orgId }
    var metaKey: String { "server.cursor:\(baseURL.absoluteString)|\(orgId)" }
}

extension ServerCredentials {
    public var syncKey: ServerSyncKey { ServerSyncKey(baseURL: baseURL, orgId: orgId) }
}

/// A change built for the team server from an edit made here, with the entity it is about.
public struct ServerEdit: Sendable, Equatable {
    /// "meeting:<id>", "notes:<meetingId>:mine", "task:<id>"
    public let key: String
    public let mutation: SyncMutation
    /// the dirty fields it was built from; cleared only if nothing was edited again meanwhile
    let fields: String
}

extension SyncMutation {
    /// The entity this mutation changes, in `ServerEdit.key` form.
    public var mirrorKey: String {
        switch payload {
        case .meeting(let id, _, _): "meeting:\(id)"
        case .notes(let meetingId, let kind, _, _): "notes:\(meetingId):\(kind.rawValue)"
        case .task(let id, _, _): "task:\(id)"
        case .timeEntry(let id, _): "time_entry:\(id)"
        case .folder(let id, _): "folder:\(id)"
        }
    }
}

/// The team server's meetings, notes, folders and tasks, kept in the same tables as the computer's.
///
/// The computer (Bonjour) stays the source of what it sent: a server record only fills in what the computer didn't
/// send, and rows made from server records are marked `source = 'server'` (meetings) or `from_server` (server_state).
/// Edits made here go to the server only for rows that came from it and that it shares with the team; a meeting
/// recorded here, or one the computer sent, reaches the server through the computer, and only if it is shared there.
extension Store {
    /// Version 8: what the team server last said about each entity, and the entities edited here since.
    func addServerMirror() throws {
        try db.transaction {
            // entity: meeting, notes (id "<meetingId>:mine|summary"), task, folder
            try db.run("CREATE TABLE IF NOT EXISTS server_state (entity TEXT NOT NULL, id TEXT NOT NULL, version INTEGER, visibility TEXT, from_server INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (entity, id))")
            // fields: comma-separated, what changed (title, deleted, folder, markdown, done, new)
            try db.run("CREATE TABLE IF NOT EXISTS server_dirty (entity TEXT NOT NULL, id TEXT NOT NULL, fields TEXT NOT NULL, PRIMARY KEY (entity, id))")
            try db.run("PRAGMA user_version = 8")
        }
    }

    /// Version 9: what the team server says a meeting is ("meeting", "ideation").
    func addNoteKind() throws {
        try db.transaction {
            if !Set(try db.query("PRAGMA table_info(meetings)").compactMap { $0[1].string }).contains("note_kind") {
                try db.run("ALTER TABLE meetings ADD COLUMN note_kind TEXT")
            }
            try db.run("PRAGMA user_version = 9")
        }
    }

    /// Version 10: an ideation note's framework, and a task's urgency, steps and source, as the team server keeps them.
    /// Rows kept before get them with the server's next version of that meeting or task.
    func addStructuredTasks() throws {
        try db.transaction {
            let meetings = Set(try db.query("PRAGMA table_info(meetings)").compactMap { $0[1].string })
            if !meetings.contains("ideation_framework") { try db.run("ALTER TABLE meetings ADD COLUMN ideation_framework TEXT") }
            let tasks = Set(try db.query("PRAGMA table_info(tasks)").compactMap { $0[1].string })
            // subtasks: a JSON list of {id, text, done}
            for column in ["urgency TEXT", "urgency_reason TEXT", "subtasks TEXT", "source_quote TEXT", "source_speaker TEXT", "source_ts_ms INTEGER"]
            where !tasks.contains(String(column.split(separator: " ")[0])) {
                try db.run("ALTER TABLE tasks ADD COLUMN \(column)")
            }
            try db.run("PRAGMA user_version = 10")
        }
    }

    // MARK: - Cursor

    /// Where pulling from this server and team stands, kept across launches.
    public func serverCursor(for key: ServerSyncKey) -> ServerSyncCursor {
        guard let saved = meta(key.metaKey), let cursor = try? JSONDecoder().decode(ServerSyncCursor.self, from: Data(saved.utf8)) else {
            return ServerSyncCursor()
        }
        return cursor
    }

    /// The computer's rows were dropped (new epoch, unpaired): server rows went with them, so every server is pulled from 0 again.
    func forgetServerCursors() throws {
        try db.run("DELETE FROM meta WHERE key LIKE 'server.cursor:%'")
        try db.run("DELETE FROM server_state")
    }

    /// Signed out of the team server, or another team picked: its rows, cursors and unsent edits go.
    public func forgetServer() throws {
        try db.transaction {
            try dropServerRows()
            try db.run("DELETE FROM meta WHERE key LIKE 'server.cursor:%'")
            try db.run("DELETE FROM server_dirty")
        }
    }

    /// Rows made from server records (never the computer's, never recordings made here), and what the server said.
    private func dropServerRows() throws {
        let meetings = try db.query("""
            SELECT m.id FROM meetings m JOIN server_state s ON s.entity = 'meeting' AND s.id = m.id WHERE m.source = 'server' AND s.from_server = 1
            """).compactMap { $0[0].string }
        for id in meetings { try deleteMeetingRows(id) }
        try db.run("DELETE FROM tasks WHERE id IN (SELECT id FROM server_state WHERE entity = 'task' AND from_server = 1)")
        try db.run("DELETE FROM folder_members WHERE folder_id IN (SELECT id FROM server_state WHERE entity = 'folder' AND from_server = 1)")
        try db.run("DELETE FROM folders WHERE id IN (SELECT id FROM server_state WHERE entity = 'folder' AND from_server = 1)")
        try db.run("DELETE FROM server_state")
        try reindex(Set(meetings))
    }

    private func deleteMeetingRows(_ id: String) throws {
        for sql in ["DELETE FROM meetings WHERE id = ?", "DELETE FROM notes WHERE meeting_id = ?", "DELETE FROM segments WHERE meeting_id = ?",
                    "DELETE FROM one_mic WHERE meeting_id = ?", "DELETE FROM folder_members WHERE meeting_id = ?"] {
            try db.run(sql, [.text(id)])
        }
    }

    // MARK: - Pull

    /// Merges one pull page into the meetings, notes, folders and tasks shown here, and keeps its cursor with it.
    /// `busy`: entities with a change on its way to the server (`ServerEdit.key`); their local copy is newer.
    /// Returns how many changes it applied.
    @discardableResult
    public func applyServerPage(_ page: SyncPullResponse, key: ServerSyncKey, busy: Set<String> = []) throws -> Int {
        try db.transaction {
            // the server was reset or restored: what came from it before is gone or different
            if page.epochReset { try dropServerRows() }
            var touched = Set<String>()
            var applied = 0
            // folders before the meetings filed in them, meetings before their notes and tasks
            let rank = ["folder": 0, "meeting": 1, "note": 2, "task": 3]
            for change in page.changes.filter({ rank[$0.entity] != nil }).sorted(by: { rank[$0.entity]! < rank[$1.entity]! }) {
                if try applyServer(change.entity, change.data, deleted: change.deleted, busy: busy, force: false, touched: &touched) { applied += 1 }
            }
            try reindex(touched)
            try setMeta(key.metaKey, json(ServerSyncCursor(epoch: page.epoch, cursor: page.cursor)))
            return applied
        }
    }

    /// One server record. `force`: the server's answer to a push (conflict), applied whatever version is kept here.
    private func applyServer(_ entity: String, _ data: JSONValue, deleted: Bool, busy: Set<String>, force: Bool, touched: inout Set<String>) throws -> Bool {
        switch entity {
        case "folder": return try applyServerFolder(data, deleted: deleted, busy: busy)
        case "meeting": return try applyServerMeeting(data, deleted: deleted, busy: busy, force: force, touched: &touched)
        case "note": return try applyServerNote(data, busy: busy, force: force, touched: &touched)
        case "task": return try applyServerTask(data, deleted: deleted, busy: busy, force: force)
        default: return false
        }
    }

    private func applyServerFolder(_ d: JSONValue, deleted: Bool, busy: Set<String>) throws -> Bool {
        guard let id = d["id"]?.stringValue, !id.isEmpty, !isEditedHere("folder", id, busy: busy) else { return false }
        let state = serverState("folder", id)
        let exists = try !db.query("SELECT 1 FROM folders WHERE id = ?", [.text(id)]).isEmpty
        if deleted || d["deletedAt"]?.stringValue != nil {
            if state?.fromServer == true {
                try db.run("DELETE FROM folder_members WHERE folder_id = ?", [.text(id)])
                try db.run("DELETE FROM folders WHERE id = ?", [.text(id)])
            }
            try db.run("DELETE FROM server_state WHERE entity = 'folder' AND id = ?", [.text(id)])
            return state?.fromServer == true
        }
        let fromServer = !exists || state?.fromServer == true
        try setServerState("folder", id, version: nil, visibility: nil, fromServer: fromServer)
        // the computer's folder of the same id stays as the computer named it
        guard fromServer, let name = d["name"]?.stringValue else { return false }
        try db.run("INSERT INTO folders (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name",
                   [.text(id), .text(name), .int(ms(serverDate(d["createdAt"]) ?? Date()))])
        return true
    }

    private func applyServerMeeting(_ d: JSONValue, deleted: Bool, busy: Set<String>, force: Bool, touched: inout Set<String>) throws -> Bool {
        guard let id = d["id"]?.stringValue, !id.isEmpty, force || !isEditedHere("meeting", id, busy: busy) else { return false }
        let source = try db.query("SELECT source FROM meetings WHERE id = ?", [.text(id)]).first?[0].string
        let state = serverState("meeting", id)
        // deleted on the server is the Trash, as on the Mac: it can be put back. Nothing here to trash: nothing to add.
        let trashed = deleted || d["deletedAt"]?.stringValue != nil
        if trashed && source == nil { return false }
        let version = d["version"].flatMap(\.intValue)
        if !force, let known = state?.version, let version, known >= version { return false }
        let fromServer = source == nil || source == "server"
        try setServerState("meeting", id, version: version, visibility: d["visibility"]?.stringValue, fromServer: fromServer)
        guard fromServer else { return false }
        let attendees: [Attendee] = (d["attendees"]?.arrayValue ?? []).map { Attendee(name: $0["name"]?.stringValue, email: $0["email"]?.stringValue) }
        let started = serverDate(d["startedAt"]) ?? serverDate(d["updatedAt"]) ?? Date()
        try db.run("""
            INSERT INTO meetings (id, title, started_at, ended_at, attendees, app, trashed_at, language, source, note_kind, ideation_framework)
            VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 'server', ?, ?)
            ON CONFLICT (id) DO UPDATE SET title = excluded.title, started_at = excluded.started_at, ended_at = excluded.ended_at,
              attendees = excluded.attendees, trashed_at = excluded.trashed_at, note_kind = excluded.note_kind,
              ideation_framework = excluded.ideation_framework
            """, [.text(id), .text(d["title"]?.stringValue ?? ""), .int(ms(started)), .of(serverDate(d["endedAt"]).map(ms)), .text(json(attendees)),
                  trashed ? .int(ms(serverDate(d["deletedAt"]) ?? Date())) : .null, .of(d["noteKind"]?.stringValue),
                  .of(d["ideationFramework"]?.stringValue)])
        // a newer version carries the server's whole transcript: it replaces the one kept here, never with nothing
        if case .array(let lines)? = d["transcript"], !lines.isEmpty {
            let segments: [(Int, Int, String?, String)] = lines.compactMap { l in
                guard let text = l["text"]?.stringValue, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
                let speaker = l["track"]?.stringValue == "me" ? "me" : l["speaker"]?.stringValue
                return (l["startMs"]?.intValue ?? 0, l["endMs"]?.intValue ?? 0, speaker, text)
            }
            if !segments.isEmpty && (!hasSegments(id) || lines.allSatisfy({ $0["text"]?.stringValue != nil })) {
                try writeSegments(id, segments)
            }
        }
        // the server files a meeting in one folder: only memberships of the server's folders follow it
        try db.run("DELETE FROM folder_members WHERE meeting_id = ? AND folder_id IN (SELECT id FROM server_state WHERE entity = 'folder' AND from_server = 1)",
                    [.text(id)])
        if let folder = d["folderId"]?.stringValue, try !db.query("SELECT 1 FROM folders WHERE id = ?", [.text(folder)]).isEmpty {
            try db.run("INSERT OR IGNORE INTO folder_members (folder_id, meeting_id, position) VALUES (?, ?, 0)", [.text(folder), .text(id)])
        }
        touched.insert(id)
        return true
    }

    private func applyServerNote(_ d: JSONValue, busy: Set<String>, force: Bool, touched: inout Set<String>) throws -> Bool {
        // a conflict note is the server keeping someone's copy: it never replaces My notes or the summary
        guard let meetingId = d["meetingId"]?.stringValue, let kind = d["kind"]?.stringValue, kind == "mine" || kind == "summary",
              let markdown = d["markdown"]?.stringValue else { return false }
        let id = "\(meetingId):\(kind)"
        guard force || !isEditedHere("notes", id, busy: busy),
              let source = try db.query("SELECT source FROM meetings WHERE id = ?", [.text(meetingId)]).first?[0].string else { return false }
        let version = d["version"].flatMap(\.intValue)
        if !force, let known = serverState("notes", id)?.version, let version, known >= version { return false }
        let current = try db.query("SELECT mine, summary FROM notes WHERE meeting_id = ?", [.text(meetingId)]).first
        // the computer's notes stay as it sent them; the server's only fill what is empty here
        if source != "server" {
            let empty = kind == "mine" ? (current?[0].string ?? "").isEmpty : current?[1].string == nil
            guard empty else { return false }
            if kind == "mine", try pendingMine(meetingId) != nil { return false }
        }
        try setServerState("notes", id, version: version, visibility: nil, fromServer: source == "server")
        try db.run("INSERT OR IGNORE INTO notes (meeting_id, mine, summary, mine_hash, summary_source) VALUES (?, '', NULL, ?, 'desktop')",
                   [.text(meetingId), .text(notesHash(""))])
        if kind == "mine" {
            try db.run("UPDATE notes SET mine = ?, mine_hash = ? WHERE meeting_id = ?", [.text(markdown), .text(notesHash(markdown)), .text(meetingId)])
        } else {
            try db.run("UPDATE notes SET summary = ?, summary_source = 'desktop' WHERE meeting_id = ?", [.text(markdown), .text(meetingId)])
        }
        touched.insert(meetingId)
        return true
    }

    private func applyServerTask(_ d: JSONValue, deleted: Bool, busy: Set<String>, force: Bool) throws -> Bool {
        guard let id = d["id"]?.stringValue, !id.isEmpty, force || !isEditedHere("task", id, busy: busy) else { return false }
        let state = serverState("task", id)
        if deleted || d["deletedAt"]?.stringValue != nil {
            if state?.fromServer == true { try db.run("DELETE FROM tasks WHERE id = ?", [.text(id)]) }
            try db.run("DELETE FROM server_state WHERE entity = 'task' AND id = ?", [.text(id)])
            return state?.fromServer == true
        }
        let version = d["version"].flatMap(\.intValue)
        if !force, let known = state?.version, let version, known >= version { return false }
        let exists = try !db.query("SELECT 1 FROM tasks WHERE id = ?", [.text(id)]).isEmpty
        let fromServer = !exists || state?.fromServer == true
        try setServerState("task", id, version: version, visibility: nil, fromServer: fromServer)
        guard fromServer, let text = d["text"]?.stringValue else { return false }
        let priority = ["high": 1, "medium": 2, "low": 3][d["priority"]?.stringValue ?? ""] ?? 0
        // the server keeps subtasks as the clients wrote them: only whole steps (an id and words) are kept
        let subtasks: [Subtask] = (d["subtasks"]?.arrayValue ?? []).compactMap { s in
            guard let sid = s["id"]?.stringValue, !sid.isEmpty, let text = s["text"]?.stringValue, !text.isEmpty else { return nil }
            return Subtask(id: sid, text: text, done: s["done"]?.boolValue == true)
        }
        // an upsert keeps the task's place in its list, as the computer's records do
        try db.run("""
            INSERT INTO tasks (id, meeting_id, day_key, text, done, due_at, priority, has_due_time, owner,
              urgency, urgency_reason, subtasks, source_quote, source_speaker, source_ts_ms) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET meeting_id = excluded.meeting_id, text = excluded.text, done = excluded.done, due_at = excluded.due_at,
            priority = excluded.priority, has_due_time = excluded.has_due_time, owner = excluded.owner,
            urgency = excluded.urgency, urgency_reason = excluded.urgency_reason, subtasks = excluded.subtasks,
            source_quote = excluded.source_quote, source_speaker = excluded.source_speaker, source_ts_ms = excluded.source_ts_ms
            """, [.text(id), .of(d["meetingId"]?.stringValue), .text(text), .of(d["done"]?.boolValue == true ? 1 : 0),
                  .of(serverDate(d["dueAt"]).map(ms)), .of(priority), .of(d["hasDueTime"]?.boolValue == true ? 1 : 0), .of(d["ownerLabel"]?.stringValue),
                  .of(d["urgency"]?.stringValue), .of(d["urgencyReason"]?.stringValue), subtasks.isEmpty ? .null : .text(json(subtasks)),
                  .of(d["sourceQuote"]?.stringValue), .of(d["sourceSpeaker"]?.stringValue), .of(d["sourceTsMs"]?.intValue.map(Int64.init))])
        return true
    }

    // MARK: - Push

    /// Called inside `enqueue`'s transaction. An edit to the server's own meeting (or task) is shown here and kept for
    /// the server only; returns false for everything else, which goes to the computer as before.
    func applyServerOwnedEdit(_ op: Op, at: Date) throws -> Bool {
        let source = op.meetingId.isEmpty ? nil : try db.query("SELECT source FROM meetings WHERE id = ?", [.text(op.meetingId)]).first?[0].string
        let meetingOwned = source == "server"
        switch op.kind {
        case .setMine:
            guard meetingOwned else { return false }
            try db.run("""
                INSERT INTO notes (meeting_id, mine, summary, mine_hash, summary_source) VALUES (?, ?, NULL, ?, 'desktop')
                ON CONFLICT (meeting_id) DO UPDATE SET mine = excluded.mine
                """, [.text(op.meetingId), .text(op.text ?? ""), .text(notesHash(""))])
            try reindex([op.meetingId])
        case .rename:
            guard meetingOwned else { return false }
            if let title = op.title { try db.run("UPDATE meetings SET title = ? WHERE id = ?", [.text(title), .text(op.meetingId)]) }
            try reindex([op.meetingId])
        case .trash, .restore:
            guard meetingOwned else { return false }
            try db.run("UPDATE meetings SET trashed_at = ? WHERE id = ?",
                       [op.kind == .trash ? .int(ms(at)) : .null, .text(op.meetingId)])
            try reindex([op.meetingId])
        case .addToFolder, .removeFromFolder:
            guard meetingOwned, let folder = op.folderId else { return false }
            if op.kind == .addToFolder {
                // the server files a meeting in one of its folders: another of its folders lets it go
                if serverState("folder", folder)?.fromServer == true {
                    try db.run("DELETE FROM folder_members WHERE meeting_id = ? AND folder_id IN (SELECT id FROM server_state WHERE entity = 'folder' AND from_server = 1)",
                               [.text(op.meetingId)])
                }
                try db.run("INSERT OR IGNORE INTO folder_members (folder_id, meeting_id, position) VALUES (?, ?, 0)", [.text(folder), .text(op.meetingId)])
            } else {
                try db.run("DELETE FROM folder_members WHERE folder_id = ? AND meeting_id = ?", [.text(folder), .text(op.meetingId)])
            }
        case .toggleTask:
            guard let taskId = op.taskId, serverState("task", taskId)?.fromServer == true else { return false }
            try db.run("UPDATE tasks SET done = ? WHERE id = ?", [.of(op.done == true ? 1 : 0), .text(taskId)])
        case .addTask:
            guard meetingOwned, let taskId = op.taskId else { return false }
            try db.run("INSERT OR IGNORE INTO tasks (id, meeting_id, day_key, text, done, due_at, priority) VALUES (?, ?, NULL, ?, 0, NULL, 0)",
                       [.text(taskId), .text(op.meetingId), .text(op.text ?? "")])
            // the server's task from now on, with no version until its add is answered: a tick before then waits for
            // that answer and goes on the version it gives, never to the computer, which doesn't have the task
            try setServerState("task", taskId, version: nil, visibility: nil, fromServer: true)
        }
        try markServerDirty(op)
        return true
    }

    /// Notes what the server should hear about, if it may: only what it shares with the team.
    private func markServerDirty(_ op: Op) throws {
        let (entity, id, field): (String, String, String)
        switch op.kind {
        case .setMine:
            guard try pushable(op.meetingId) else { return }
            (entity, id, field) = ("notes", "\(op.meetingId):mine", "markdown")
        case .rename, .trash, .restore:
            guard try pushable(op.meetingId) else { return }
            (entity, id, field) = ("meeting", op.meetingId, op.kind == .rename ? "title" : "deleted")
        case .addToFolder, .removeFromFolder:
            guard try pushable(op.meetingId), let folder = op.folderId, serverState("folder", folder)?.fromServer == true else { return }
            (entity, id, field) = ("meeting", op.meetingId, "folder")
        case .toggleTask:
            guard let taskId = op.taskId, serverState("task", taskId)?.fromServer == true else { return }
            (entity, id, field) = ("task", taskId, "done")
        case .addTask:
            guard let taskId = op.taskId, !op.meetingId.isEmpty, try pushable(op.meetingId) else { return }
            (entity, id, field) = ("task", taskId, "new")
        }
        try db.run("""
            INSERT INTO server_dirty (entity, id, fields) VALUES (?, ?, ?)
            ON CONFLICT (entity, id) DO UPDATE SET fields = server_dirty.fields || ',' || excluded.fields
            """, [.text(entity), .text(id), .text(field)])
    }

    /// The server's own meeting, shared with the team: the only kind whose edits here go to it.
    private func pushable(_ meetingId: String) throws -> Bool {
        try !db.query("""
            SELECT 1 FROM meetings m JOIN server_state s ON s.entity = 'meeting' AND s.id = m.id
            WHERE m.id = ? AND m.source = 'server' AND s.visibility = 'shared'
            """, [.text(meetingId)]).isEmpty
    }

    /// A meeting the team server owns and shares: a task added to it here reaches the team.
    public func isSharedServerMeeting(_ meetingId: String) -> Bool { (try? pushable(meetingId)) ?? false }

    /// The team server has this meeting as shared, whether it came from there or from the computer.
    public func isSharedWithTeam(_ meetingId: String) -> Bool { serverState("meeting", meetingId)?.visibility == "shared" }

    /// Entities edited here and not yet sent.
    public var serverDirtyKeys: Set<String> {
        Set(((try? db.query("SELECT entity, id FROM server_dirty")) ?? []).map { "\($0[0].string ?? ""):\($0[1].string ?? "")" })
    }

    /// Builds what edits made here should tell the server, from the rows as they are now. Skips entities in `busy`
    /// (one change per entity on its way at a time); drops marks for what may not or can no longer go.
    public func prepareServerEdits(skipping busy: Set<String> = []) throws -> [ServerEdit] {
        var out: [ServerEdit] = []
        for row in try db.query("SELECT entity, id, fields FROM server_dirty ORDER BY rowid") {
            guard let entity = row[0].string, let id = row[1].string, let fields = row[2].string else { continue }
            let key = "\(entity):\(id)"
            if busy.contains(key) { continue }
            if let mutation = try buildServerMutation(entity, id, fields: Set(fields.split(separator: ",").map(String.init))) {
                out.append(ServerEdit(key: key, mutation: mutation, fields: fields))
            } else {
                try db.run("DELETE FROM server_dirty WHERE entity = ? AND id = ?", [.text(entity), .text(id)])
            }
        }
        return out
    }

    /// These are in the outbox now. A mark edited again meanwhile stays, for the next sync.
    public func clearServerDirty(_ edits: [ServerEdit]) throws {
        try db.transaction {
            for e in edits {
                let parts = e.key.split(separator: ":", maxSplits: 1).map(String.init)
                try db.run("DELETE FROM server_dirty WHERE entity = ? AND id = ? AND fields = ?", [.text(parts[0]), .text(parts[1]), .text(e.fields)])
            }
        }
    }

    private func buildServerMutation(_ entity: String, _ id: String, fields: Set<String>) throws -> SyncMutation? {
        switch entity {
        case "meeting":
            guard try pushable(id), let m = meeting(id) else { return nil }
            var data: [String: JSONValue] = [:]
            if fields.contains("title") {
                let title = Op.title(m.title)
                if !title.isEmpty { data["title"] = .string(title) }
            }
            if fields.contains("deleted") { data["deleted"] = .bool(m.trashedAt != nil) }
            if fields.contains("folder") {
                let folder = try db.query("""
                    SELECT f.folder_id FROM folder_members f JOIN server_state s ON s.entity = 'folder' AND s.id = f.folder_id AND s.from_server = 1
                    WHERE f.meeting_id = ? ORDER BY f.position, f.folder_id LIMIT 1
                    """, [.text(id)]).first?[0].string
                data["folderId"] = folder.map(JSONValue.string) ?? .null
            }
            guard !data.isEmpty else { return nil }
            return SyncMutation(.meeting(id: id, baseVersion: serverState("meeting", id)?.version, data: data))
        case "notes":
            let parts = id.split(separator: ":").map(String.init)
            guard parts.count == 2, parts[1] == "mine", try pushable(parts[0]) else { return nil }
            return SyncMutation(.notes(meetingId: parts[0], kind: .mine, baseVersion: serverState("notes", id)?.version,
                                       markdown: notes(parts[0])?.mine ?? ""))
        case "task":
            guard let t = try db.query("SELECT meeting_id, text, done FROM tasks WHERE id = ?", [.text(id)]).first else { return nil }
            let state = serverState("task", id)
            if let state, state.fromServer, state.version != nil {
                return SyncMutation(.task(id: id, baseVersion: state.version, data: ["done": .bool(t[2].int == 1)]))
            }
            // new here: it goes only into a meeting the team shares, never as a private task of this phone
            guard fields.contains("new"), let meetingId = t[0].string, try pushable(meetingId), let text = t[1].string, !text.isEmpty else { return nil }
            return SyncMutation(.task(id: id, baseVersion: nil, data: ["text": .string(text), "meetingId": .string(meetingId), "done": .bool(t[2].int == 1)]))
        default:
            return nil
        }
    }

    /// The server's answers to pushed edits: versions to build the next edit on, and its copy where it had a newer one.
    /// Returns whether anything shown here changed.
    @discardableResult
    public func settleServerResults(_ answers: [(SyncMutation, MutationResult)]) throws -> Bool {
        try db.transaction {
            var touched = Set<String>()
            var changed = false
            for (sent, result) in answers {
                switch result.outcome {
                case .ok(let record):
                    try adoptVersion(of: sent, record: record)
                case .conflict(let server, _), .merged(_, let server, _):
                    // the server keeps this phone's copy as a conflict note; its own version shows here, unless edited again
                    try adoptVersion(of: sent, record: server)
                    let key = sent.mirrorKey
                    let parts = key.split(separator: ":", maxSplits: 1).map(String.init)
                    let edited = try !db.query("SELECT 1 FROM server_dirty WHERE entity = ? AND id = ?", [.text(parts[0]), .text(parts[1])]).isEmpty
                    guard !edited, server != .null else { continue }
                    let entity = parts[0] == "notes" ? "note" : parts[0]
                    changed = try applyServer(entity, server, deleted: false, busy: [], force: true, touched: &touched) || changed
                case .rejected, .forbidden:
                    break
                }
            }
            try reindex(touched)
            return changed
        }
    }

    private func adoptVersion(of sent: SyncMutation, record: JSONValue) throws {
        guard let version = record["version"].flatMap(\.intValue) else { return }
        switch sent.payload {
        case .meeting(let id, _, _):
            try db.run("UPDATE server_state SET version = ?, visibility = COALESCE(?, visibility) WHERE entity = 'meeting' AND id = ?",
                       [.of(Int64(version)), .of(record["visibility"]?.stringValue), .text(id)])
        case .notes(let meetingId, let kind, _, _):
            let source = try db.query("SELECT source FROM meetings WHERE id = ?", [.text(meetingId)]).first?[0].string
            try setServerState("notes", "\(meetingId):\(kind.rawValue)", version: version, visibility: nil, fromServer: source == "server")
        case .task(let id, _, _):
            // a task added here is the server's now too: its ticks go there from now on
            try setServerState("task", id, version: version, visibility: nil, fromServer: true)
        case .timeEntry, .folder:
            break
        }
    }

    // MARK: - Helpers

    struct ServerState { var version: Int?; var visibility: String?; var fromServer: Bool }

    func serverState(_ entity: String, _ id: String) -> ServerState? {
        guard let r = (try? db.query("SELECT version, visibility, from_server FROM server_state WHERE entity = ? AND id = ?", [.text(entity), .text(id)]))?.first
        else { return nil }
        return ServerState(version: r[0].int.map { Int($0) }, visibility: r[1].string, fromServer: r[2].int == 1)
    }

    private func setServerState(_ entity: String, _ id: String, version: Int?, visibility: String?, fromServer: Bool) throws {
        try db.run("""
            INSERT INTO server_state (entity, id, version, visibility, from_server) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (entity, id) DO UPDATE SET version = COALESCE(excluded.version, server_state.version),
              visibility = COALESCE(excluded.visibility, server_state.visibility), from_server = excluded.from_server
            """, [.text(entity), .text(id), .of(version.map(Int64.init)), .of(visibility), .of(fromServer ? 1 : 0)])
    }

    /// An edit made here, waiting to be built or already on its way: newer than what the server has.
    private func isEditedHere(_ entity: String, _ id: String, busy: Set<String>) -> Bool {
        if busy.contains("\(entity):\(id)") { return true }
        return ((try? db.query("SELECT 1 FROM server_dirty WHERE entity = ? AND id = ?", [.text(entity), .text(id)])) ?? []).isEmpty == false
    }

    /// The computer sent this task or folder too: its copy rules, and a server reset must not take it.
    func computerOwns(_ entity: String, _ id: String) throws {
        try db.run("UPDATE server_state SET from_server = 0 WHERE entity = ? AND id = ?", [.text(entity), .text(id)])
    }
}

extension JSONValue {
    var intValue: Int? {
        if case .number(let n) = self, n.isFinite { return Int(clampedInt64(n)) }
        return nil
    }
    var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }
    var arrayValue: [JSONValue]? {
        if case .array(let a) = self { return a }
        return nil
    }
}

/// The server writes `toISOString()` (with milliseconds); other clients may leave them out.
func serverDate(_ value: JSONValue?) -> Date? {
    guard let s = value?.stringValue else { return nil }
    return (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(s)) ?? (try? Date.ISO8601FormatStyle().parse(s))
}
