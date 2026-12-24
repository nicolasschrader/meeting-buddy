import Foundation
import Testing
@testable import YogurtKit

// The team server's records merged into the Store, edits made here pushed back, and the pull cursor kept per server
// and team. Records are shaped as server/src/types.ts writes them.

/// A server in memory: answers each request with `handler` and keeps every request.
private final class MirrorServer: ServerHTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [URLRequest] = []
    private let handler: @Sendable (URLRequest) throws -> (Int, String)

    init(_ handler: @escaping @Sendable (URLRequest) throws -> (Int, String)) { self.handler = handler }

    var requests: [URLRequest] { lock.withLock { _requests } }
    var pushes: [[[String: Any]]] {
        requests.filter { $0.url?.path().hasSuffix("v1/sync/push") == true }.compactMap {
            ($0.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any])?["mutations"] as? [[String: Any]]
        }
    }
    var pullCursors: [String] {
        requests.filter { $0.url?.path().hasSuffix("v1/sync/pull") == true }.compactMap {
            URLComponents(url: $0.url!, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "cursor" }?.value
        }
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lock.withLock { _requests.append(request) }
        let (status, body) = try handler(request)
        return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }
}

private let base = URL(string: "https://mb.example.com/")!
private let creds = ServerCredentials(baseURL: base, accessToken: "sess", orgId: "org-1")

private func page(_ changes: [String], epoch: String = "e1", cursor: Int = 9) -> String {
    #"{"epoch":"\#(epoch)","cursor":\#(cursor),"serverTime":"2026-12-18T10:00:00.000Z","more":false,"changes":[\#(changes.joined(separator: ","))]}"#
}

private func meeting(_ id: String, title: String, visibility: String = "shared", version: Int = 2, folder: String? = nil, deleted: Bool = false,
                     transcript: String = #"[{"track":"me","startMs":0,"endMs":900,"text":"hello team"}]"#) -> String {
    let folderId = folder.map { "\"\($0)\"" } ?? "null"
    return #"""
    {"seq":1,"entity":"meeting","id":"\#(id)","deleted":\#(deleted),"data":{"id":"\#(id)","orgId":"org-1","ownerUserId":"u1","folderId":\#(folderId),
     "visibility":"\#(visibility)","title":"\#(title)","startedAt":"2026-12-18T09:00:00.000Z","endedAt":"2026-12-18T09:30:00.000Z",
     "attendees":[{"email":"ada@example.com","name":"Ada"}],"transcript":\#(transcript),
     "version":\#(version),"updatedAt":"2026-12-18T09:30:00.000Z","deletedAt":\#(deleted ? "\"2026-12-18T10:00:00.000Z\"" : "null")}}
    """#
}

private func note(_ meetingId: String, kind: String, _ markdown: String, version: Int = 1) -> String {
    #"{"seq":2,"entity":"note","id":"n-\#(meetingId)-\#(kind)","deleted":false,"data":{"id":"n-\#(meetingId)-\#(kind)","meetingId":"\#(meetingId)","userId":"u1","kind":"\#(kind)","markdown":"\#(markdown)","version":\#(version),"updatedAt":"2026-12-18T09:31:00.000Z"}}"#
}

private func task(_ id: String, meetingId: String?, text: String, done: Bool = false, version: Int = 3) -> String {
    let m = meetingId.map { "\"\($0)\"" } ?? "null"
    return #"{"seq":3,"entity":"task","id":"\#(id)","deleted":false,"data":{"id":"\#(id)","orgId":"org-1","meetingId":\#(m),"creatorUserId":"u1","assigneeUserId":null,"assignmentStatus":"accepted","text":"\#(text)","ownerLabel":"Ada","dueAt":"2026-12-19T00:00:00.000Z","hasDueTime":false,"priority":"high","done":\#(done),"version":\#(version),"updatedAt":"2026-12-18T09:32:00.000Z","deletedAt":null}}"#
}

private let folder = #"{"seq":0,"entity":"folder","id":"f-team","deleted":false,"data":{"id":"f-team","orgId":"org-1","name":"Team","isShared":true,"createdAt":"2026-12-01T08:00:00.000Z","updatedAt":"2026-12-01T08:00:00.000Z","deletedAt":null}}"#
private let folder2 = #"{"seq":0,"entity":"folder","id":"f-sales","deleted":false,"data":{"id":"f-sales","orgId":"org-1","name":"Sales","isShared":true,"createdAt":"2026-12-01T08:00:00.000Z","updatedAt":"2026-12-01T08:00:00.000Z","deletedAt":null}}"#

/// Answers every pushed mutation `ok` with a record at `version`.
private func okAll(_ request: URLRequest, version: Int) -> String {
    let body = (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: Any]
    let ids = ((body?["mutations"] as? [[String: Any]]) ?? []).compactMap { $0["mutationId"] as? String }
    let results = ids.map { #"{"mutationId":"\#($0)","status":"ok","record":{"version":\#(version),"visibility":"shared"}}"# }
    return #"{"results":[\#(results.joined(separator: ","))],"serverTime":"2026-12-18T10:00:00.000Z"}"#
}

private func isPull(_ r: URLRequest) -> Bool { r.url?.path().hasSuffix("v1/sync/pull") == true }

@MainActor
private func sync(_ store: Store, _ server: MirrorServer, credentials: ServerCredentials = creds) async throws -> ServerSync.Report {
    let outbox = try ServerSyncOutbox(fileURL: FileManager.default.temporaryDirectory.appending(path: "mirror-\(UUID().uuidString).json"))
    return try await ServerSync(store: store, credentials: credentials, outbox: outbox, transport: server, sleep: { _ in }).sync()
}

@MainActor @Suite struct ServerMirrorTests {
    @Test func pulledMeetingsNotesFoldersAndTasksLandInTheStore() async throws {
        let store = try Store(url: tempStoreURL())
        let server = MirrorServer { r in
            guard isPull(r) else { return (500, "{}") }
            return (200, page([note("m1", kind: "mine", "my words"), note("m1", kind: "summary", "We shipped."),
                               note("m1", kind: "conflict", "someone's copy"), task("t1", meetingId: "m1", text: "Send deck"),
                               #"{"seq":4,"entity":"time_entry","id":"e1","deleted":false,"data":{"id":"e1"}}"#,
                               meeting("m1", title: "Team standup", folder: "f-team"), folder]))
        }
        let report = try await sync(store, server)
        #expect(report.received == 7 && report.sent == 0)
        #expect(server.pushes.isEmpty)

        let m = try #require(store.meeting("m1"))
        #expect(m.title == "Team standup" && m.attendees == [Attendee(name: "Ada", email: "ada@example.com")])
        #expect(m.startedAt == Date(timeIntervalSince1970: 1_797_584_400))
        #expect(store.folders().map(\.name) == ["Team"] && store.folderIds(of: "m1") == ["f-team"])
        #expect(store.meetings(folder: "f-team").map(\.id) == ["m1"])
        let notes = try #require(store.notes("m1"))
        // the conflict note is someone's kept copy: it never replaces My notes
        #expect(notes.mine == "my words" && notes.summary == "We shipped.")
        #expect(store.segments("m1").map(\.text) == ["hello team"] && store.segments("m1").first?.speaker == "me")
        let t = try #require(store.openTasks().first)
        #expect(t.id == "t1" && t.text == "Send deck" && t.priority == 1 && t.meetingId == "m1" && t.owner == "Ada")
        #expect(store.search("shipped", limit: 5).map(\.meetingId) == ["m1"])
    }

    @Test func aNewerServerVersionReplacesTheTranscriptButNeverEmptiesIt() async throws {
        let store = try Store(url: tempStoreURL())
        let first = MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Live", version: 2)])) : (500, "{}") }
        _ = try await sync(store, first)
        #expect(store.segments("m1").map(\.text) == ["hello team"])
        #expect(store.isSharedServerMeeting("m1") && !store.isSharedServerMeeting("nope"))

        let longer = #"[{"track":"me","startMs":0,"endMs":900,"text":"hello team"},{"track":"them","startMs":900,"endMs":1800,"speaker":"Ada","text":"hi"}]"#
        let second = MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Live", version: 3, transcript: longer)])) : (500, "{}") }
        _ = try await sync(store, second)
        #expect(store.segments("m1").map(\.text) == ["hello team", "hi"])

        let empty = MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Renamed", version: 4, transcript: "[]")])) : (500, "{}") }
        _ = try await sync(store, empty)
        #expect(store.meeting("m1")?.title == "Renamed" && store.segments("m1").count == 2)

        let incomplete = #"[{"text":"partial"},{"text":"  "},{}]"#
        let malformed = MirrorServer { r in isPull(r) ? (200, page([
            meeting("m1", title: "Updated", version: 5, transcript: incomplete),
            meeting("m2", title: "First pull", transcript: incomplete)
        ])) : (500, "{}") }
        _ = try await sync(store, malformed)
        #expect(store.meeting("m1")?.title == "Updated")
        #expect(store.segments("m1").map(\.text) == ["hello team", "hi"])
        #expect(store.segments("m2").map(\.text) == ["partial"])

        let padded = #"[{"text":"  "},{"text":"revised"}]"#
        let revision = MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Updated", version: 6, transcript: padded)])) : (500, "{}") }
        _ = try await sync(store, revision)
        #expect(store.segments("m1").map(\.text) == ["revised"])
    }

    @Test func theCursorIsKeptPerServerAndTeamAcrossLaunches() async throws {
        let url = tempStoreURL()
        let server = MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Kept")], epoch: "e7", cursor: 42)) : (500, "{}") }
        _ = try await sync(try Store(url: url), server)

        let reopened = try Store(url: url)
        #expect(reopened.serverCursor(for: creds.syncKey) == ServerSyncCursor(epoch: "e7", cursor: 42))
        // another team on the same server, and the same team on another server, start from 0
        #expect(reopened.serverCursor(for: ServerSyncKey(baseURL: base, orgId: "org-2")) == ServerSyncCursor())
        #expect(reopened.serverCursor(for: ServerSyncKey(baseURL: URL(string: "https://other.example.com/")!, orgId: "org-1")) == ServerSyncCursor())

        let next = MirrorServer { r in isPull(r) ? (200, page([], epoch: "e7", cursor: 42)) : (500, "{}") }
        _ = try await sync(reopened, next)
        #expect(next.pullCursors == ["42"])
    }

    @Test func editsToSharedServerMeetingsArePushedOnTheServersVersions() async throws {
        let store = try Store(url: tempStoreURL())
        let pull = MirrorServer { r in
            isPull(r) ? (200, page([meeting("m1", title: "Standup", version: 2), note("m1", kind: "mine", "draft", version: 1),
                                    task("t1", meetingId: "m1", text: "Send deck", version: 3), folder, folder2])) : (500, "{}")
        }
        _ = try await sync(store, pull)

        try store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "  Daily standup ")))
        try store.editMine(meetingId: "m1", text: "draft, then more")
        try store.editMine(meetingId: "m1", text: "draft, then more and more")
        try store.enqueue(PendingOp(.toggleTask("t1", done: true)))
        try store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: "f-sales")))
        let added = try #require(Op.addTask("Book the room", meetingId: "m1", taskId: "t-new"))
        try store.enqueue(PendingOp(added))
        #expect(store.serverDirtyKeys == ["meeting:m1", "notes:m1:mine", "task:t1", "task:t-new"])

        let server = MirrorServer { r in isPull(r) ? (200, page([], cursor: 9)) : (200, okAll(r, version: 5)) }
        let report = try await sync(store, server)
        let sent = try #require(server.pushes.first)
        #expect(server.pushes.count == 1 && report.sent == 4 && sent.count == 4)
        let byType = Dictionary(grouping: sent) { "\($0["type"]!)" }
        let meetingData = try #require(byType["meeting"]?.first)
        #expect(meetingData["baseVersion"] as? Int == 2)
        #expect((meetingData["data"] as? [String: Any])?["title"] as? String == "Daily standup")
        #expect((meetingData["data"] as? [String: Any])?["folderId"] as? String == "f-sales")
        let notes = try #require(byType["notes"]?.first)
        // two edits in a row go as one, on the version the server last had
        #expect(notes["markdown"] as? String == "draft, then more and more" && notes["baseVersion"] as? Int == 1 && notes["kind"] as? String == "mine")
        let tasks = try #require(byType["task"])
        let tick = try #require(tasks.first { $0["id"] as? String == "t1" })
        #expect(tick["baseVersion"] as? Int == 3 && (tick["data"] as? [String: Any])?["done"] as? Bool == true)
        let new = try #require(tasks.first { $0["id"] as? String == "t-new" })
        #expect(new["baseVersion"] == nil && (new["data"] as? [String: Any])?["text"] as? String == "Book the room")
        #expect(store.serverDirtyKeys.isEmpty)
        #expect(store.folderIds(of: "m1") == ["f-sales"])

        // the next edit builds on the versions the server answered with
        try store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "Standup again")))
        try store.enqueue(PendingOp(.toggleTask("t-new", done: true)))
        let again = MirrorServer { r in isPull(r) ? (200, page([], cursor: 9)) : (200, okAll(r, version: 6)) }
        _ = try await sync(store, again)
        let second = try #require(again.pushes.first)
        #expect(second.first { $0["type"] as? String == "meeting" }?["baseVersion"] as? Int == 5)
        #expect(second.first { $0["id"] as? String == "t-new" }?["baseVersion"] as? Int == 5)
    }

    @Test func aTickOnATaskAddedOfflineFollowsItsAddToTheServerNotTheComputer() async throws {
        let store = try Store(url: tempStoreURL())
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Standup", version: 2)])) : (500, "{}") })
        // no backoff: the next sync is when the network is back
        let outbox = try ServerSyncOutbox(fileURL: FileManager.default.temporaryDirectory.appending(path: "mirror-\(UUID().uuidString).json"), baseBackoff: 0)
        let added = try #require(Op.addTask("Book the room", meetingId: "m1", taskId: "t-off"))
        try store.enqueue(PendingOp(added))

        // offline: the add stays in the outbox
        let down = MirrorServer { r in isPull(r) ? (200, page([])) : (503, "{}") }
        await #expect(throws: ServerSyncError.self) { try await ServerSync(store: store, credentials: creds, outbox: outbox, transport: down, sleep: { _ in }).sync() }
        #expect(await outbox.entries.count == 1)

        try store.enqueue(PendingOp(.toggleTask("t-off", done: true)))
        // the computer doesn't have this task: nothing for it, the tick waits for the server
        #expect(store.pendingOps().isEmpty && store.serverDirtyKeys == ["task:t-off"])
        #expect(store.openTasks().isEmpty)

        let up = MirrorServer { r in isPull(r) ? (200, page([], cursor: 9)) : (200, okAll(r, version: 5)) }
        _ = try await ServerSync(store: store, credentials: creds, outbox: outbox, transport: up, sleep: { _ in }).sync()
        // one sync: the add first, then the tick on the version the add was answered with
        let pushes = up.pushes
        #expect(pushes.count == 2)
        #expect(pushes.first?.first?["baseVersion"] == nil && (pushes.first?.first?["data"] as? [String: Any])?["done"] as? Bool == false)
        let tick = try #require(pushes.last?.first)
        #expect(tick["id"] as? String == "t-off" && tick["baseVersion"] as? Int == 5 && (tick["data"] as? [String: Any])?.keys.sorted() == ["done"])
        #expect((tick["data"] as? [String: Any])?["done"] as? Bool == true)
        #expect(store.serverDirtyKeys.isEmpty && store.pendingOps().isEmpty)
    }

    @Test func aFutureSharedMeetingFromTheServerIsKeptWithItsStartForUpcoming() async throws {
        let store = try Store(url: tempStoreURL())
        let future = meeting("up1", title: "Quarterly planning", transcript: "[]")
            .replacingOccurrences(of: "2026-12-18T09:00:00.000Z", with: "2027-01-14T15:00:00.000Z")
            .replacingOccurrences(of: #""endedAt":"2026-12-18T09:30:00.000Z""#, with: #""endedAt":null"#)
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([future, meeting("m1", title: "Earlier")])) : (500, "{}") })
        let up = try #require(store.meeting("up1"))
        #expect(up.startedAt == serverDate(.string("2027-01-14T15:00:00.000Z")) && up.endedAt == nil && up.trashedAt == nil && up.attendees.count == 1)
        #expect(store.segments("up1").isEmpty)
        // what Home's Upcoming reads: not yet started, newest first
        #expect(store.meetings().map(\.id) == ["up1", "m1"])
        #expect(store.meetings().filter { $0.startedAt > Date(timeIntervalSince1970: 1_798_000_000) }.map(\.id) == ["up1"])
    }

    @Test func privateMeetingsAndTheComputersStayOffTheServer() async throws {
        let store = try Store(url: tempStoreURL())
        // the computer sent m1 over Bonjour; the server has it too (the Mac shared it there)
        try store.apply(changes(pageOne), cursor: 7)
        let pull = MirrorServer { r in
            isPull(r) ? (200, page([meeting("m1", title: "Server title for m1", version: 4), note("m1", kind: "mine", "server words"),
                                    meeting("p1", title: "Only mine", visibility: "private")])) : (500, "{}")
        }
        _ = try await sync(store, pull)
        // the computer's copy stays as the computer sent it
        #expect(store.meeting("m1")?.title == "Banana sync" && store.notes("m1")?.mine == "buy apples")
        #expect(store.meeting("p1")?.title == "Only mine")
        // for the team chat it counts that the team has it, not who sent it here
        #expect(store.isSharedWithTeam("m1") && !store.isSharedServerMeeting("m1"))
        #expect(!store.isSharedWithTeam("p1") && !store.isSharedWithTeam("nope"))

        try store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "Renamed on phone")))
        try store.editMine(meetingId: "p1", text: "private thoughts")
        try store.enqueue(PendingOp(Op(kind: .trash, meetingId: "p1")))
        let rec = LocalRecording(id: "r1", title: "Idea", startedAt: Date(), endedAt: Date(), attendees: [],
                                 audioURL: URL(fileURLWithPath: "/tmp/r1.m4a"), myNotes: "", transcript: [], summary: nil)
        try store.saveLocalRecording(rec)
        try store.editMine(meetingId: "r1", text: "voice idea")
        #expect(store.serverDirtyKeys.isEmpty)

        let server = MirrorServer { r in isPull(r) ? (200, page([], cursor: 9)) : (200, okAll(r, version: 9)) }
        let report = try await sync(store, server)
        #expect(server.pushes.isEmpty && report.sent == 0)
        // the computer gets its own meeting's rename and the recording's notes; the server's meeting p1 isn't the computer's
        #expect(store.pendingOps().map(\.op.meetingId).sorted() == ["m1", "r1"])
        #expect(store.notes("p1")?.mine == "private thoughts" && store.meeting("p1")?.trashedAt != nil)
    }

    @Test func aConflictShowsTheServersCopyAndBuildsOnItsVersion() async throws {
        let store = try Store(url: tempStoreURL())
        let pull = MirrorServer { r in isPull(r) ? (200, page([meeting("m1", title: "Standup", version: 2)])) : (500, "{}") }
        _ = try await sync(store, pull)
        try store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "Mine")))
        let server = MirrorServer { r in
            if isPull(r) { return (200, page([], cursor: 9)) }
            let id = (((try? JSONSerialization.jsonObject(with: r.httpBody!)) as? [String: Any])?["mutations"] as? [[String: Any]])?.first?["mutationId"] as? String ?? ""
            return (200, #"{"results":[{"mutationId":"\#(id)","status":"conflict","conflictNoteId":"c1","serverRecord":{"id":"m1","title":"Theirs","visibility":"shared","version":7,"attendees":[],"startedAt":"2026-12-18T09:00:00.000Z"}}],"serverTime":"x"}"#)
        }
        _ = try await sync(store, server)
        // the server's copy shows (it kept this phone's as a conflict note), and the next edit builds on its version
        #expect(store.meeting("m1")?.title == "Theirs" && store.serverState("meeting", "m1")?.version == 7)
        try store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "Mine again")))
        let edit = try #require(try store.prepareServerEdits().first)
        guard case .meeting(_, let version, _) = edit.mutation.payload else { Issue.record("not a meeting edit"); return }
        #expect(version == 7)
    }

    @Test func aServerResetDropsOnlyWhatCameFromTheServer() async throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(pageOne), cursor: 7)
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([meeting("s1", title: "Old server"), folder], epoch: "e1", cursor: 5)) : (500, "{}") })
        #expect(store.meeting("s1") != nil)

        // restored from a backup: another epoch, so the client pulls from 0 and the page replaces what came before
        let server = MirrorServer { r in isPull(r) ? (200, page([meeting("s2", title: "New server")], epoch: "e2", cursor: 3)) : (500, "{}") }
        _ = try await sync(store, server)
        #expect(server.pullCursors == ["5", "0"])
        #expect(store.meeting("s1") == nil && store.meeting("s2")?.title == "New server")
        #expect(store.folders().map(\.id) == ["f1"])
        #expect(store.meeting("m1")?.title == "Banana sync" && store.meeting("m2") != nil)
        #expect(store.serverCursor(for: creds.syncKey) == ServerSyncCursor(epoch: "e2", cursor: 3))
    }

    @Test func deletionsAndSignOutRemoveServerRowsOnly() async throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(pageOne), cursor: 7)
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([meeting("s1", title: "A"), meeting("s2", title: "B")])) : (500, "{}") })
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([meeting("s1", title: "A", version: 3, deleted: true)], cursor: 10)) : (500, "{}") })
        // deleted on the server is its Trash, as on the Mac
        #expect(store.meeting("s1")?.trashedAt != nil && store.meetings().map(\.id).contains("s1") == false && store.meeting("s2") != nil)

        try store.forgetServer()
        #expect(store.meeting("s2") == nil && store.meeting("m1") != nil)
        #expect(store.serverCursor(for: creds.syncKey) == ServerSyncCursor())
    }

    @Test func aNewComputerEpochForgetsTheServerCursorToo() async throws {
        let store = try Store(url: tempStoreURL())
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([meeting("s1", title: "A")], cursor: 12)) : (500, "{}") })
        try store.resetForNewEpoch()
        // the reset took the server's rows with the computer's: the next pull brings them back from 0
        #expect(store.meeting("s1") == nil && store.serverCursor(for: creds.syncKey) == ServerSyncCursor())
        let server = MirrorServer { r in isPull(r) ? (200, page([meeting("s1", title: "A")], cursor: 12)) : (500, "{}") }
        _ = try await sync(store, server)
        #expect(server.pullCursors == ["0"] && store.meeting("s1") != nil)
    }

    @Test func withNoComputerTheServersNewerCopiesShowAfterEditsHere() async throws {
        let store = try Store(url: tempStoreURL())
        _ = try await sync(store, MirrorServer { r in
            isPull(r) ? (200, page([meeting("m1", title: "Standup", version: 2), note("m1", kind: "mine", "draft", version: 1),
                                    task("t1", meetingId: "m1", text: "Send deck", version: 3)])) : (500, "{}")
        })
        try store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "Phone title")))
        try store.editMine(meetingId: "m1", text: "phone words")
        try store.enqueue(PendingOp(.toggleTask("t1", done: true)))
        // shown at once, and nothing waits for a computer that never had them
        #expect(store.meeting("m1")?.title == "Phone title" && store.notes("m1")?.mine == "phone words" && store.openTasks().isEmpty)
        #expect(store.pendingOps().isEmpty)
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([], cursor: 9)) : (200, okAll(r, version: 5)) })

        // the Mac changed them all on the server since
        _ = try await sync(store, MirrorServer { r in
            isPull(r) ? (200, page([meeting("m1", title: "Mac title", version: 6), note("m1", kind: "mine", "mac words", version: 6),
                                    task("t1", meetingId: "m1", text: "Send deck", done: false, version: 6)], cursor: 20)) : (500, "{}")
        })
        #expect(store.meeting("m1")?.title == "Mac title" && store.notes("m1")?.mine == "mac words")
        #expect(store.openTasks().map(\.id) == ["t1"])
    }

    @Test func aVersionEightFileGainsNoteKindAndKeepsItsMeetings() throws {
        let url = tempStoreURL()
        let old = try Store(url: url)
        try old.apply(changes(pageOne), cursor: 7)
        try old.db.run("ALTER TABLE meetings DROP COLUMN note_kind")
        try old.db.run("PRAGMA user_version = 8")
        let upgraded = try Store(url: url)
        #expect(try upgraded.db.query("PRAGMA user_version").first?.first?.int == 10)
        #expect(upgraded.meetings().map(\.id) == ["m2", "m1"])
    }

    @Test func theComputersCopyOfATaskIsNotPushedByThePhone() async throws {
        let store = try Store(url: tempStoreURL())
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([task("t9", meetingId: nil, text: "Inbox task")])) : (500, "{}") })
        try store.apply(changes(#"[{"entity":"task","id":"t9","record":{"id":"t9","text":"Inbox task","done":false}}]"#), cursor: 8)
        try store.enqueue(PendingOp(.toggleTask("t9", done: true)))
        // the computer relays it to the server: the phone sending too would only make a conflict
        #expect(store.serverDirtyKeys.isEmpty)
    }
}

// Ideation notes and structured tasks, as the updated server (server/src/types.ts) writes them.
private let ideation = #"""
{"seq":5,"entity":"meeting","id":"i1","deleted":false,"data":{"id":"i1","orgId":"org-1","ownerUserId":"u1","recordedByUserId":"u1","folderId":null,
 "visibility":"shared","icalUid":null,"recurrenceStartUtc":null,"title":"Pricing idea","startedAt":"2026-12-18T08:00:00.000Z","endedAt":"2026-12-18T08:05:00.000Z",
 "attendees":[],"calendarEvent":null,"transcript":null,"audioObjectKey":null,"noteKind":"ideation","ideationFramework":"scamper",
 "version":4,"updatedAt":"2026-12-18T08:05:00.000Z","deletedAt":null}}
"""#

private let structuredTask = #"""
{"seq":6,"entity":"task","id":"s1","deleted":false,"data":{"id":"s1","orgId":"org-1","meetingId":"i1","creatorUserId":"u1","assigneeUserId":null,
 "assignmentStatus":"accepted","text":"Draft the pricing page","ownerLabel":null,"dueAt":null,"hasDueTime":false,"priority":"medium",
 "estimatedMinutes":45,"scheduledStart":null,"scheduledEnd":null,"scheduledTz":null,"googleEventId":null,
 "subtasks":[{"id":"st-1","text":"List tiers","done":true},{"id":"st-2","text":"Write copy","done":false},{"text":"no id"},"not a step",{"id":"st-3","text":""}],
 "sourceQuote":"we should really rethink the tiers","sourceSpeaker":"me","sourceTsMs":0,
 "urgency":"do_first","urgencyReason":"launch is Friday","done":false,"version":7,"updatedAt":"2026-12-18T08:06:00.000Z","deletedAt":null}}
"""#

/// The same task with every new field null, as the server sends one made by an older client.
private let plainTask = #"""
{"seq":7,"entity":"task","id":"s2","deleted":false,"data":{"id":"s2","orgId":"org-1","meetingId":"i1","creatorUserId":"u1","assigneeUserId":null,
 "assignmentStatus":"accepted","text":"Plain task","ownerLabel":null,"dueAt":null,"hasDueTime":false,"priority":null,
 "subtasks":null,"sourceQuote":null,"sourceSpeaker":null,"sourceTsMs":null,"urgency":null,"urgencyReason":null,
 "done":false,"version":1,"updatedAt":"2026-12-18T08:06:00.000Z","deletedAt":null}}
"""#

@MainActor @Suite struct ServerIdeationAndStructuredTaskTests {
    @Test func aPullPageWithTheNewColumnsDecodes() throws {
        let decoded = try JSONDecoder().decode(SyncPullResponse.self, from: Data(page([ideation, structuredTask, plainTask], cursor: 12).utf8))
        #expect(decoded.cursor == 12 && decoded.changes.map(\.id) == ["i1", "s1", "s2"])
        #expect(decoded.changes[0].data["noteKind"]?.stringValue == "ideation" && decoded.changes[0].data["ideationFramework"]?.stringValue == "scamper")
        #expect(decoded.changes[1].data["subtasks"]?.arrayValue?.count == 5 && decoded.changes[1].data["sourceTsMs"]?.intValue == 0)
        #expect(decoded.changes[2].data["urgency"] == .null)
    }

    @Test func anIdeationNoteAndItsStructuredTasksAreMirrored() async throws {
        let store = try Store(url: tempStoreURL())
        let report = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([plainTask, structuredTask, ideation], cursor: 12)) : (500, "{}") })
        #expect(report.received == 3)

        let m = try #require(store.meeting("i1"))
        #expect(m.noteKind == "ideation" && m.ideationFramework == "scamper" && m.title == "Pricing idea")

        let tasks = store.tasks(forMeeting: "i1")
        let s1 = try #require(tasks.first { $0.id == "s1" })
        #expect(s1.urgency == "do_first" && s1.urgencyReason == "launch is Friday")
        // only whole steps are kept: an id and words
        #expect(s1.subtasks == [Subtask(id: "st-1", text: "List tiers", done: true), Subtask(id: "st-2", text: "Write copy", done: false)])
        #expect(s1.sourceQuote == "we should really rethink the tiers" && s1.sourceSpeaker == "me" && s1.sourceTsMs == 0)
        #expect(s1.priority == 2 && s1.text == "Draft the pricing page")

        let s2 = try #require(tasks.first { $0.id == "s2" })
        #expect(s2.urgency == nil && s2.urgencyReason == nil && s2.subtasks.isEmpty)
        #expect(s2.sourceQuote == nil && s2.sourceSpeaker == nil && s2.sourceTsMs == nil && s2.priority == 0)
    }

    @Test func aNewerServerVersionClearsWhatItNoLongerHas() async throws {
        let store = try Store(url: tempStoreURL())
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([ideation, structuredTask], cursor: 12)) : (500, "{}") })
        let cleared = plainTask.replacingOccurrences(of: #""id":"s2""#, with: #""id":"s1""#)
            .replacingOccurrences(of: #""version":1"#, with: #""version":8"#)
        let meeting = ideation.replacingOccurrences(of: #""noteKind":"ideation","ideationFramework":"scamper""#, with: #""noteKind":"meeting","ideationFramework":null"#)
            .replacingOccurrences(of: #""version":4"#, with: #""version":5"#)
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([meeting, cleared], cursor: 14)) : (500, "{}") })
        let m = try #require(store.meeting("i1"))
        #expect(m.noteKind == "meeting" && m.ideationFramework == nil)
        let t = try #require(store.tasks(forMeeting: "i1").first { $0.id == "s1" })
        #expect(t.text == "Plain task" && t.urgency == nil && t.subtasks.isEmpty && t.sourceQuote == nil && t.sourceTsMs == nil)
    }

    @Test func tickingAStructuredTaskSendsOnlyTheTick() async throws {
        let store = try Store(url: tempStoreURL())
        _ = try await sync(store, MirrorServer { r in isPull(r) ? (200, page([ideation, structuredTask], cursor: 12)) : (500, "{}") })
        try store.enqueue(PendingOp(.toggleTask("s1", done: true)))
        let server = MirrorServer { r in isPull(r) ? (200, page([], cursor: 12)) : (200, okAll(r, version: 8)) }
        _ = try await sync(store, server)
        let sent = try #require(server.pushes.first?.first)
        // the server's steps, urgency and source stay as they are: a patch names only what changed
        #expect(sent["id"] as? String == "s1" && sent["baseVersion"] as? Int == 7)
        #expect((sent["data"] as? [String: Any])?.keys.sorted() == ["done"])
        let t = try #require(store.tasks(forMeeting: "i1").first { $0.id == "s1" })
        #expect(t.done && t.urgency == "do_first" && t.subtasks.count == 2)
    }

    @Test func aVersionNineFileGainsTheStructuredColumnsAndKeepsItsTasks() async throws {
        let url = tempStoreURL()
        let old = try Store(url: url)
        _ = try await sync(old, MirrorServer { r in isPull(r) ? (200, page([ideation, task("t1", meetingId: "i1", text: "Keep me")], cursor: 12)) : (500, "{}") })
        for column in ["urgency", "urgency_reason", "subtasks", "source_quote", "source_speaker", "source_ts_ms"] {
            try old.db.run("ALTER TABLE tasks DROP COLUMN \(column)")
        }
        try old.db.run("ALTER TABLE meetings DROP COLUMN ideation_framework")
        try old.db.run("PRAGMA user_version = 9")
        let upgraded = try Store(url: url)
        #expect(try upgraded.db.query("PRAGMA user_version").first?.first?.int == 10)
        #expect(upgraded.tasks(forMeeting: "i1").map(\.text) == ["Keep me"])
        #expect(upgraded.meeting("i1")?.noteKind == "ideation" && upgraded.meeting("i1")?.ideationFramework == nil)
    }
}
