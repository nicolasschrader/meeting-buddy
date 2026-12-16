import Foundation
import Testing
@testable import YogurtKit

// MARK: - Fakes

/// A server in memory: answers each request with `handler`, and remembers every request it got.
private final class FakeServer: ServerHTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [URLRequest] = []
    private let handler: @Sendable (URLRequest, Int) throws -> (Int, String)

    /// `handler` gets the request and its 0-based index and returns (status, JSON body).
    init(_ handler: @escaping @Sendable (URLRequest, Int) throws -> (Int, String)) { self.handler = handler }

    var requests: [URLRequest] { lock.withLock { _requests } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let n = lock.withLock { _requests.append(request); return _requests.count - 1 }
        let (status, body) = try handler(request, n)
        return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }
}

private final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var t = Date(timeIntervalSince1970: 1_800_000_000)
    var now: Date { lock.withLock { t } }
    func advance(_ s: TimeInterval) { lock.withLock { t += s } }
}

private final class Sleeps: @unchecked Sendable {
    private let lock = NSLock()
    private var _all: [Duration] = []
    var all: [Duration] { lock.withLock { _all } }
    func record(_ d: Duration) { lock.withLock { _all.append(d) } }
}

private let base = URL(string: "https://mb.example.com/api/")!
private let creds = ServerCredentials(baseURL: base, accessToken: "sess-token", orgId: "org-1")

private func tempFile() -> URL {
    FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)").appending(path: "outbox.json")
}

private func makeClient(_ server: FakeServer, clock: Clock = Clock(), sleeps: Sleeps = Sleeps(), cursor: ServerSyncCursor = ServerSyncCursor()) throws -> (ServerSyncClient, ServerSyncOutbox) {
    let outbox = try ServerSyncOutbox(fileURL: tempFile(), now: { clock.now })
    let client = ServerSyncClient(credentials: creds, outbox: outbox, cursor: cursor, transport: server, sleep: { sleeps.record($0) })
    return (client, outbox)
}

private func json(_ request: URLRequest) throws -> [String: Any] {
    let body = try #require(request.httpBody)
    return try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
}

private func wire(_ m: SyncMutation) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: try JSONSerialization.jsonObject(with: JSONEncoder().encode(m)), options: .sortedKeys), as: UTF8.self)
}

/// Answers a push with `ok` for every mutation in it.
private func okForAll(_ request: URLRequest) throws -> String {
    let mutations = try #require(try json(request)["mutations"] as? [[String: Any]])
    let results = mutations.map { #"{"mutationId":"\#($0["mutationId"] as! String)","status":"ok","record":{}}"# }
    return #"{"results":[\#(results.joined(separator: ","))],"serverTime":"2026-12-16T10:00:00.000Z"}"#
}

private func task(_ id: String, _ text: String = "Do it") -> SyncMutation {
    SyncMutation(mutationId: "m-\(id)", .task(id: id, baseVersion: nil, data: ["text": .string(text)]))
}

private let infoBody = #"""
{"app":"Meeting Buddy Server","version":"1.4.0","mode":"self-hosted",
 "features":{"teamFolders":true,"googleCalendar":true,"recordingLeases":true,"audioStorage":false,"agentApi":true},
 "auth":{"pkce":true,"providers":["email","magic-link","google"]}}
"""#

private let leaseJSON = #"{"icalUid":"uid-1","recurrenceStartUtc":"2026-12-16T09:00:00.000Z","orgId":"org-1","meetingId":"meet-1","holderUserId":"u1","holderName":"Nico","expiresAt":"2026-12-16T09:00:30.000Z","updatedAt":"2026-12-16T09:00:00.000Z"}"#
private let key = LeaseKey(icalUid: "uid-1", recurrenceStartUtc: "2026-12-16T09:00:00.000Z")

// MARK: - Handshake

@Suite struct ServerHandshakeTests {
    @Test func readsCapabilitiesWithoutCredentials() async throws {
        let server = FakeServer { _, _ in (200, infoBody) }
        let info = try await ServerSyncClient.fetchServerInfo(baseURL: base, transport: server)
        #expect(info.app == "Meeting Buddy Server" && info.version == "1.4.0" && info.mode == "self-hosted")
        #expect(info.features.recordingLeases && info.features.teamFolders && !info.features.audioStorage)
        #expect(info.auth.pkce && info.auth.providers == ["email", "magic-link", "google"])
        let r = try #require(server.requests.first)
        #expect(r.httpMethod == "GET" && r.url?.absoluteString == "https://mb.example.com/api/v1/server/info")
        #expect(r.value(forHTTPHeaderField: "Authorization") == nil && r.value(forHTTPHeaderField: "X-MB-Org") == nil)
    }

    @Test func refusesSomethingElse() async throws {
        let other = FakeServer { _, _ in (200, #"{"app":"Some Wiki","version":"1"}"#) }
        await #expect(throws: ServerSyncError.notAMeetingBuddyServer) { try await ServerSyncClient.fetchServerInfo(baseURL: base, transport: other) }
        let missing = FakeServer { _, _ in (404, #"{"error":"not_found"}"#) }
        await #expect(throws: ServerSyncError.http(status: 404, code: "not_found")) { try await ServerSyncClient.fetchServerInfo(baseURL: base, transport: missing) }
        let offline = FakeServer { _, _ in throw URLError(.notConnectedToInternet) }
        await #expect(throws: ServerSyncError.self) { try await ServerSyncClient.fetchServerInfo(baseURL: base, transport: offline) }
    }
}

// MARK: - Wire format

@Suite struct ServerMutationWireTests {
    @Test func mutationsHaveTheShapesPushSchemaReads() throws {
        // services/sync.ts MutationSchema: notes is flat; time_entry and folder carry no baseVersion
        #expect(try wire(SyncMutation(mutationId: "a", .notes(meetingId: "m1", kind: .mine, baseVersion: 3, markdown: "Hi")))
            == #"{"baseVersion":3,"kind":"mine","markdown":"Hi","meetingId":"m1","mutationId":"a","type":"notes"}"#)
        #expect(try wire(SyncMutation(mutationId: "b", .meeting(id: "m1", baseVersion: nil, data: ["title": .string("Standup"), "folderId": .null])))
            == #"{"data":{"folderId":null,"title":"Standup"},"id":"m1","mutationId":"b","type":"meeting"}"#)
        #expect(try wire(SyncMutation(mutationId: "c", .task(id: "t1", baseVersion: 2, data: ["done": .bool(true), "estimatedMinutes": .number(30)])))
            == #"{"baseVersion":2,"data":{"done":true,"estimatedMinutes":30},"id":"t1","mutationId":"c","type":"task"}"#)
        #expect(try wire(SyncMutation(mutationId: "d", .timeEntry(id: "e1", data: ["label": .string("Focus"), "startedAt": .string("2026-12-16T09:00:00.000Z"), "source": .string("timer")])))
            == #"{"data":{"label":"Focus","source":"timer","startedAt":"2026-12-16T09:00:00.000Z"},"id":"e1","mutationId":"d","type":"time_entry"}"#)
        #expect(try wire(SyncMutation(mutationId: "e", .folder(id: "f1", data: ["name": .string("Sales")])))
            == #"{"data":{"name":"Sales"},"id":"f1","mutationId":"e","type":"folder"}"#)
    }

    @Test func mutationsRoundTrip() throws {
        for m in [SyncMutation(.notes(meetingId: "m", kind: .summary, baseVersion: nil, markdown: "x")),
                  SyncMutation(.timeEntry(id: "e", data: ["note": .null])), task("t")] {
            #expect(try JSONDecoder().decode(SyncMutation.self, from: JSONEncoder().encode(m)) == m)
        }
    }

    @Test func everyResultStatusDecodes() throws {
        let body = #"""
        {"serverTime":"2026-12-16T10:00:00.000Z","results":[
          {"mutationId":"1","status":"ok","record":{"id":"t1","version":2}},
          {"mutationId":"2","status":"conflict","serverRecord":null,"conflictNoteId":"note-9"},
          {"mutationId":"3","status":"merged","canonicalId":"meet-canon","serverRecord":{"id":"meet-canon"},"conflictNoteId":null},
          {"mutationId":"4","status":"rejected","reason":"text_required"},
          {"mutationId":"5","status":"forbidden","reason":"meeting_read_only"}]}
        """#
        let r = try JSONDecoder().decode(SyncPushResponse.self, from: Data(body.utf8)).results.map(\.outcome)
        #expect(r[0] == .ok(record: .object(["id": .string("t1"), "version": .number(2)])))
        #expect(r[1] == .conflict(serverRecord: .null, conflictNoteId: "note-9"))
        #expect(r[2] == .merged(canonicalId: "meet-canon", serverRecord: .object(["id": .string("meet-canon")]), conflictNoteId: nil))
        #expect(r[3] == .rejected(reason: "text_required") && r[4] == .forbidden(reason: "meeting_read_only"))
    }
}

// MARK: - Outbox

@Suite struct ServerSyncOutboxTests {
    @Test func survivesAReopen() async throws {
        let file = tempFile()
        let first = try ServerSyncOutbox(fileURL: file)
        try await first.enqueue(task("a"))
        try await first.enqueue(task("b"))
        let reopened = try ServerSyncOutbox(fileURL: file)
        #expect(await reopened.entries.map(\.mutationId) == ["m-a", "m-b"])
        #expect(await reopened.entries.first?.mutation == task("a"))
        // numbers and booleans keep their kind through the file (0/1 must not come back as false/true)
        let mixed = SyncMutation(mutationId: "m-n", .task(id: "n", baseVersion: 1, data: ["estimatedMinutes": .number(1), "n": .number(0), "done": .bool(false), "x": .bool(true)]))
        try await reopened.enqueue(mixed)
        #expect(try await ServerSyncOutbox(fileURL: file).entries.last?.mutation == mixed)
        try await reopened.clear()
        #expect(try await ServerSyncOutbox(fileURL: file).entries.isEmpty)
    }

    @Test func keepsAMutationIdOnce() async throws {
        let outbox = try ServerSyncOutbox(fileURL: tempFile())
        #expect(try await outbox.enqueue(task("a")))
        #expect(try await !outbox.enqueue(task("a", "changed")))
        let entries = await outbox.entries
        #expect(entries.count == 1 && entries.first?.mutation == task("a"))
    }

    @Test func backsOffExponentiallyAndBlocksWhatComesAfter() async throws {
        let clock = Clock()
        let outbox = try ServerSyncOutbox(fileURL: tempFile(), baseBackoff: 2, maxBackoff: 10, now: { clock.now })
        try await outbox.enqueue(task("a"))
        try await outbox.enqueue(task("b"))
        try await outbox.markFailed(["m-a"], error: "http 500")
        // the failed head holds back the newer entry, so b can't overtake a
        #expect(await outbox.pending().isEmpty)
        clock.advance(2)
        #expect(await outbox.pending().map(\.mutationId) == ["m-a", "m-b"])
        try await outbox.markFailed(["m-a"], error: "http 500")
        clock.advance(3.9)
        #expect(await outbox.pending().isEmpty)
        clock.advance(0.1)
        #expect(await outbox.pending(limit: 1).map(\.mutationId) == ["m-a"])
        for _ in 0..<5 { try await outbox.markFailed(["m-a"], error: "x") }
        let head = try #require(await outbox.entries.first)
        #expect(head.attempts == 7 && head.lastError == "x" && head.nextAttemptAt == clock.now.addingTimeInterval(10))
    }
}

// MARK: - Push

@Suite struct ServerPushTests {
    @Test func drainsInBatchesOf200WithAuthHeaders() async throws {
        let server = FakeServer { r, _ in (200, try okForAll(r)) }
        let (client, outbox) = try makeClient(server)
        for i in 0..<450 { try await outbox.enqueue(task("\(i)")) }
        let results = try await client.pushOutbox()
        #expect(results.count == 450 && results.allSatisfy { $0.outcome == .ok(record: .object([:])) })
        #expect(await outbox.entries.isEmpty)
        let sizes = try server.requests.map { try #require(try json($0)["mutations"] as? [Any]).count }
        #expect(sizes == [200, 200, 50])
        let first = try #require(server.requests.first)
        #expect(first.httpMethod == "POST" && first.url?.absoluteString == "https://mb.example.com/api/v1/sync/push")
        #expect(first.value(forHTTPHeaderField: "Authorization") == "Bearer sess-token")
        #expect(first.value(forHTTPHeaderField: "X-MB-Org") == "org-1")
        #expect(first.value(forHTTPHeaderField: "Content-Type") == "application/json")
        // oldest first
        let ids = try #require(try json(first)["mutations"] as? [[String: Any]]).prefix(2).map { $0["mutationId"] as? String }
        #expect(ids == ["m-0", "m-1"])
    }

    @Test func sendsNothingWhenEmpty() async throws {
        let server = FakeServer { _, _ in (500, "") }
        let (client, _) = try makeClient(server)
        #expect(try await client.pushOutbox().isEmpty)
        #expect(server.requests.isEmpty)
    }

    @Test func retriesA500WithTheSameMutationIds() async throws {
        let server = FakeServer { r, n in n == 0 ? (500, #"{"error":"internal_error"}"#) : (200, try okForAll(r)) }
        let sleeps = Sleeps()
        let (client, outbox) = try makeClient(server, sleeps: sleeps)
        try await outbox.enqueue(task("a"))
        #expect(try await client.pushOutbox().map(\.mutationId) == ["m-a"])
        #expect(server.requests.count == 2 && sleeps.all == [.milliseconds(500)])
        #expect(try server.requests.map { try json($0) as NSDictionary }.allSatisfy { $0 == (try json(server.requests[0]) as NSDictionary) })
        #expect(await outbox.entries.isEmpty)
    }

    @Test func backsOffInTheOutboxWhenTheServerStaysDown() async throws {
        let server = FakeServer { _, _ in (503, "") }
        let clock = Clock(), sleeps = Sleeps()
        let (client, outbox) = try makeClient(server, clock: clock, sleeps: sleeps)
        try await outbox.enqueue(task("a"))
        await #expect(throws: ServerSyncError.http(status: 503, code: nil)) { try await client.pushOutbox() }
        #expect(server.requests.count == 3 && sleeps.all == [.milliseconds(500), .seconds(1)])
        let entry = try #require(await outbox.entries.first)
        #expect(entry.attempts == 1 && entry.lastError != nil)
        // not due yet: a second push sends nothing
        #expect(try await client.pushOutbox().isEmpty && server.requests.count == 3)
        clock.advance(2)
        await #expect(throws: ServerSyncError.self) { try await client.pushOutbox() }
        #expect(server.requests.count == 6)
    }

    @Test func networkErrorsAreRetriedToo() async throws {
        let server = FakeServer { r, n in
            if n == 0 { throw URLError(.networkConnectionLost) }
            return (200, try okForAll(r))
        }
        let (client, outbox) = try makeClient(server)
        try await outbox.enqueue(task("a"))
        #expect(try await client.pushOutbox().count == 1 && server.requests.count == 2)
    }

    @Test func aMalformedMutationIsIsolatedAndTheRestGoesThrough() async throws {
        // the server answers 400 for a whole batch if any mutation in it fails PushSchema
        let server = FakeServer { r, _ in
            let mutations = try #require(try json(r)["mutations"] as? [[String: Any]])
            return mutations.contains { $0["mutationId"] as? String == "m-b" } ? (400, #"{"error":"invalid_request"}"#) : (200, try okForAll(r))
        }
        let (client, outbox) = try makeClient(server)
        for id in ["a", "b", "c"] { try await outbox.enqueue(task(id)) }
        #expect(try await client.pushOutbox().map(\.mutationId) == ["m-a", "m-c"])
        #expect(await outbox.entries.isEmpty)
        #expect(await outbox.deadLetters.map(\.reason) == ["invalid: invalid_request"])
        #expect(await outbox.deadLetters.first?.mutation == task("b"))
        let sizes = try server.requests.map { try #require(try json($0)["mutations"] as? [Any]).count }
        #expect(sizes == [3, 1, 1, 1])
    }

    @Test func authFailuresKeepEntriesDue() async throws {

        let signedOut = FakeServer { _, _ in (401, #"{"error":"unauthenticated"}"#) }
        let (client2, outbox2) = try makeClient(signedOut)
        try await outbox2.enqueue(task("a"))
        await #expect(throws: ServerSyncError.http(status: 401, code: "unauthenticated")) { try await client2.pushOutbox() }
        let due = await outbox2.pending().count
        #expect(signedOut.requests.count == 1 && due == 1)
    }

    @Test func conflictsAndMergesLeaveTheOutboxWithTheirDetails() async throws {
        // results deliberately out of order: they're matched by mutationId
        let server = FakeServer { _, _ in (200, #"""
            {"serverTime":"2026-12-16T10:00:00.000Z","results":[
              {"mutationId":"m-merge","status":"merged","canonicalId":"meet-canon","serverRecord":{"id":"meet-canon"},"conflictNoteId":"note-2"},
              {"mutationId":"m-ok","status":"ok","record":{"id":"t1"}},
              {"mutationId":"m-bad","status":"rejected","reason":"text_required"},
              {"mutationId":"m-notes","status":"conflict","serverRecord":{"markdown":"theirs"},"conflictNoteId":"note-1"}]}
            """#) }
        let (client, outbox) = try makeClient(server)
        try await outbox.enqueue(SyncMutation(mutationId: "m-ok", .task(id: "t1", baseVersion: 1, data: ["done": .bool(true)])))
        try await outbox.enqueue(SyncMutation(mutationId: "m-notes", .notes(meetingId: "meet-1", kind: .mine, baseVersion: 1, markdown: "mine")))
        try await outbox.enqueue(SyncMutation(mutationId: "m-merge", .meeting(id: "meet-local", baseVersion: nil, data: ["icalUid": .string("uid-1")])))
        try await outbox.enqueue(SyncMutation(mutationId: "m-bad", .task(id: "t2", baseVersion: nil, data: [:])))

        let results = try await client.pushOutbox()
        #expect(results.map(\.mutationId) == ["m-ok", "m-notes", "m-merge", "m-bad"])
        #expect(results[1].outcome == .conflict(serverRecord: .object(["markdown": .string("theirs")]), conflictNoteId: "note-1"))
        guard case .merged(let canonicalId, _, let noteId) = results[2].outcome else { Issue.record("not merged"); return }
        #expect(canonicalId == "meet-canon" && noteId == "note-2")
        #expect(await outbox.entries.isEmpty)
        // the refused one is kept aside, not resent
        #expect(await outbox.deadLetters.map(\.reason) == ["rejected: text_required"])
        #expect(try await client.pushOutbox().isEmpty && server.requests.count == 1)
    }

    @Test func aFailureAfterAGoodBatchStillReturnsItsResults() async throws {
        let server = FakeServer { r, n in n == 0 ? (200, try okForAll(r)) : (500, "") }
        let (client, outbox) = try makeClient(server)
        for i in 0..<250 { try await outbox.enqueue(task("\(i)")) }
        do {
            try await client.pushOutbox()
            Issue.record("expected a throw")
        } catch ServerSyncError.pushInterrupted(let completed, let cause) {
            #expect(completed.count == 200 && cause == .http(status: 500, code: nil))
        }
        #expect(await outbox.entries.count == 50)
    }
}

// MARK: - Pull

@Suite struct ServerPullTests {
    private func page(epoch: String, cursor: Int, more: Bool = false) -> String {
        #"{"epoch":"\#(epoch)","cursor":\#(cursor),"serverTime":"2026-12-16T10:00:00.000Z","more":\#(more),"changes":[{"seq":\#(cursor),"entity":"note","id":"n1","deleted":false,"data":{"markdown":"hi"}}]}"#
    }

    private func query(_ r: URLRequest) -> [String: String] {
        let items = URLComponents(url: r.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
    }

    @Test func advancesTheCursor() async throws {
        let server = FakeServer { _, n in (200, n == 0 ? self.page(epoch: "e1", cursor: 42, more: true) : self.page(epoch: "e1", cursor: 57)) }
        let (client, _) = try makeClient(server)
        let first = try await client.pull()
        #expect(first.cursor == 42 && first.more && !first.epochReset)
        #expect(first.changes == [SyncChange(seq: 42, entity: "note", id: "n1", deleted: false, data: .object(["markdown": .string("hi")]))])
        let second = try await client.pull(limit: 100)
        #expect(second.cursor == 57 && !second.more)
        #expect(await client.cursor == ServerSyncCursor(epoch: "e1", cursor: 57))
        #expect(server.requests.map(query) == [["cursor": "0", "limit": "500"], ["cursor": "42", "limit": "100"]])
        let r = server.requests[0]
        #expect(r.httpMethod == "GET" && r.url?.path() == "/api/v1/sync/pull")
        #expect(r.value(forHTTPHeaderField: "Authorization") == "Bearer sess-token" && r.value(forHTTPHeaderField: "X-MB-Org") == "org-1")
    }

    @Test func startsOverWhenTheEpochChanges() async throws {
        let server = FakeServer { _, n in (200, n == 0 ? self.page(epoch: "restored", cursor: 900) : self.page(epoch: "restored", cursor: 12)) }
        let (client, _) = try makeClient(server, cursor: ServerSyncCursor(epoch: "old", cursor: 900))
        let page = try await client.pull()
        #expect(page.epochReset && page.cursor == 12)
        #expect(server.requests.map(query) == [["cursor": "900", "limit": "500"], ["cursor": "0", "limit": "500"]])
        #expect(await client.cursor == ServerSyncCursor(epoch: "restored", cursor: 12))
        // the next pull in the same epoch is normal again
        #expect(try await !client.pull().epochReset)
    }

    @Test func retriesATransientFailure() async throws {
        let server = FakeServer { _, n in n == 0 ? (502, "") : (200, self.page(epoch: "e1", cursor: 1)) }
        let (client, _) = try makeClient(server)
        #expect(try await client.pull().cursor == 1 && server.requests.count == 2)
    }
}

// MARK: - Proposed tasks

@Suite struct ServerTaskAssignmentTests {
    @Test func acceptsAndDeclines() async throws {
        let server = FakeServer { r, _ in
            let decision = try json(r)["decision"] as? String
            return (200, #"{"task":{"id":"t/1","assignmentStatus":"\#(decision == "accept" ? "accepted" : "declined")"}}"#)
        }
        let (client, _) = try makeClient(server)
        let accepted = try await client.decideTaskAssignment(taskId: "t/1", decision: .accept)
        #expect(accepted["assignmentStatus"] == .string("accepted"))
        let declined = try await client.decideTaskAssignment(taskId: "t/1", decision: .decline)
        #expect(declined["assignmentStatus"]?.stringValue == "declined")
        let r = server.requests[0]
        // the id is one path segment, whatever it holds
        #expect(r.httpMethod == "POST" && r.url?.absoluteString == "https://mb.example.com/api/v1/tasks/t%2F1/assignment")
        #expect(String(decoding: try #require(r.httpBody), as: UTF8.self) == #"{"decision":"accept"}"#)
        #expect(r.value(forHTTPHeaderField: "X-MB-Org") == "org-1" && r.value(forHTTPHeaderField: "Authorization") == "Bearer sess-token")
    }

    @Test func notTheAssignee() async throws {
        let server = FakeServer { _, _ in (403, #"{"error":"not_assignee","message":"not_assignee"}"#) }
        let (client, _) = try makeClient(server)
        await #expect(throws: ServerSyncError.http(status: 403, code: "not_assignee")) { try await client.decideTaskAssignment(taskId: "t1", decision: .accept) }
    }
}

// MARK: - Recording leases

@Suite struct ServerLeaseTests {
    @Test func acquiresAFreeOccurrence() async throws {
        let server = FakeServer { _, _ in (200, #"{"ok":true,"lease":\#(leaseJSON)}"#) }
        let (client, _) = try makeClient(server)
        guard case .held(let lease) = try await client.acquireLease(key, meetingId: "meet-1") else { Issue.record("not held"); return }
        #expect(lease.key == key && lease.holderName == "Nico" && lease.meetingId == "meet-1")
        let r = server.requests[0]
        #expect(r.httpMethod == "POST" && r.url?.path() == "/api/v1/leases/acquire")
        // holderName is optional but not nullable on the server: left out, not null
        #expect(try json(r) as NSDictionary == ["icalUid": "uid-1", "recurrenceStartUtc": "2026-12-16T09:00:00.000Z", "meetingId": "meet-1"] as NSDictionary)
        #expect(r.value(forHTTPHeaderField: "X-MB-Org") == "org-1")
    }

    @Test func someoneElseRecords() async throws {
        let server = FakeServer { _, _ in (409, #"{"ok":false,"activeHolder":{"userId":"u2","name":"Ada","meetingId":null,"expiresAt":"2026-12-16T09:00:30.000Z"}}"#) }
        let (client, _) = try makeClient(server)
        let outcome = try await client.acquireLease(key, holderName: "Nico’s iPhone")
        #expect(outcome == .heldByOther(LeaseHolder(userId: "u2", name: "Ada", meetingId: nil, expiresAt: "2026-12-16T09:00:30.000Z")))
        #expect(try json(server.requests[0])["holderName"] as? String == "Nico’s iPhone")
    }

    @Test func heartbeats() async throws {
        let server = FakeServer { _, n in
            switch n {
            case 0: (200, #"{"ok":true,"lease":\#(leaseJSON)}"#)
            case 1: (404, #"{"ok":false,"reason":"no_lease"}"#)
            default: (409, #"{"ok":false,"activeHolder":{"userId":"u2","name":"Ada","meetingId":"m9","expiresAt":"x"}}"#)
            }
        }
        let (client, _) = try makeClient(server)
        guard case .held = try await client.heartbeatLease(key) else { Issue.record("not held"); return }
        #expect(try await client.heartbeatLease(key) == .noLease)
        guard case .heldByOther(let holder) = try await client.heartbeatLease(key) else { Issue.record("not taken"); return }
        #expect(holder.name == "Ada")
        #expect(server.requests.allSatisfy { $0.url?.path() == "/api/v1/leases/heartbeat" })
        #expect(try json(server.requests[0]) as NSDictionary == ["icalUid": "uid-1", "recurrenceStartUtc": "2026-12-16T09:00:00.000Z"] as NSDictionary)
    }

    @Test func releasesAndLists() async throws {
        let server = FakeServer { r, _ in
            r.url?.path() == "/api/v1/leases/release" ? (200, #"{"ok":true,"released":true}"#) : (200, #"{"leases":[\#(leaseJSON)]}"#)
        }
        let (client, _) = try makeClient(server)
        #expect(try await client.releaseLease(key))
        let active = try await client.activeLeases()
        #expect(active.map(\.holderUserId) == ["u1"] && active.first?.expiresAt == "2026-12-16T09:00:30.000Z")
        #expect(server.requests.map(\.httpMethod) == ["POST", "GET"])
        #expect(server.requests[1].url?.path() == "/api/v1/leases/active")
    }

    @Test func otherErrorsThrow() async throws {
        let server = FakeServer { _, _ in (403, #"{"error":"session_required"}"#) }
        let (client, _) = try makeClient(server)
        await #expect(throws: ServerSyncError.http(status: 403, code: "session_required")) { try await client.acquireLease(key) }
    }
}
