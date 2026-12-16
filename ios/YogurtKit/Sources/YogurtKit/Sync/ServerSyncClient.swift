import Foundation

/// Sends one HTTP request and returns the answer whatever its status: leases answer 409 and 404 with bodies
/// the client reads. Throws only when there is no answer at all.
public protocol ServerHTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionServerTransport: ServerHTTPTransport {
    let session: URLSession
    public init(session: URLSession = .shared) { self.session = session }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ServerSyncError.invalidResponse }
        return (data, http)
    }
}

/// Sync with a self-hosted (BYOS) Meeting Buddy server over HTTPS. This sits beside the Bonjour + Noise LAN
/// sync (`SyncEngine`), which stays the only path for people without a server.
///
/// Every org call carries `Authorization: Bearer <session token>` and `X-MB-Org: <orgId>` (server/src/auth.ts).
public actor ServerSyncClient {
    /// The server's `PushSchema` takes at most 200 mutations per request.
    public static let maxBatch = 200

    public let credentials: ServerCredentials
    public let outbox: ServerSyncOutbox
    /// Where pulling stands. Save it after each pull and pass it back in on the next launch.
    public private(set) var cursor: ServerSyncCursor

    private let transport: any ServerHTTPTransport
    private let maxAttempts: Int
    private let sleep: @Sendable (Duration) async throws -> Void

    public init(credentials: ServerCredentials, outbox: ServerSyncOutbox, cursor: ServerSyncCursor = ServerSyncCursor(),
                transport: any ServerHTTPTransport = URLSessionServerTransport(), maxAttempts: Int = 3,
                sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.credentials = credentials
        self.outbox = outbox
        self.cursor = cursor
        self.transport = transport
        self.maxAttempts = max(1, maxAttempts)
        self.sleep = sleep
    }

    // MARK: Handshake

    /// `GET /v1/server/info`, before sign-in: is this a Meeting Buddy server, and what does it offer?
    public static func fetchServerInfo(baseURL: URL, transport: any ServerHTTPTransport = URLSessionServerTransport()) async throws -> ServerInfo {
        var request = URLRequest(url: baseURL.appending(path: "v1/server/info"))
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, status) = try await perform(request, with: transport)
        guard (200..<300).contains(status) else { throw httpError(status, data) }
        guard let info = try? JSONDecoder().decode(ServerInfo.self, from: data), info.app == ServerInfo.appName else {
            throw ServerSyncError.notAMeetingBuddyServer
        }
        return info
    }

    public func fetchServerInfo(baseURL: URL) async throws -> ServerInfo {
        try await Self.fetchServerInfo(baseURL: baseURL, transport: transport)
    }

    // MARK: Push

    /// Sends the outbox in batches of at most 200, oldest first, until nothing due is left.
    ///
    /// ok, conflict and merged leave the outbox; rejected and forbidden move to its dead letters. All results are
    /// returned, so callers can adopt `canonicalId`s and point people at conflict notes. Network errors, 429 and
    /// 5xx are retried `maxAttempts` times, then the batch backs off in the outbox and the error is thrown;
    /// if earlier batches went through, it is `.pushInterrupted` carrying their results.
    ///
    /// A 400 fails the whole batch for one malformed mutation, so the batch is halved until that one is found
    /// alone; it moves to the dead letters ("invalid: …") and the rest goes on.
    @discardableResult
    public func pushOutbox() async throws -> [MutationResult] {
        var completed: [MutationResult] = []
        var batchSize = Self.maxBatch
        while true {
            let batch = await outbox.pending(limit: batchSize)
            if batch.isEmpty { return completed }
            let ids = batch.map(\.mutationId)
            let response: SyncPushResponse
            do {
                let body = try Self.encoder.encode(PushBody(mutations: batch.map(\.mutation)))
                response = try await withRetry { try await self.call("POST", "v1/sync/push", body: body, as: SyncPushResponse.self) }
            } catch ServerSyncError.http(400, let code) {
                if batch.count > 1 {
                    batchSize = batch.count / 2
                } else {
                    try await outbox.markDead([ids[0]: "invalid: \(code ?? "bad_request")"])
                    batchSize = Self.maxBatch
                }
                continue
            } catch let error as ServerSyncError {
                // 401/403 is the session or membership, not these mutations: keep them due for after sign-in.
                if case .http(let status, _) = error, status == 401 || status == 403 {} else {
                    try await outbox.markFailed(ids, error: "\(error)")
                }
                throw completed.isEmpty ? error : ServerSyncError.pushInterrupted(completed: completed, cause: error)
            }
            var byId: [String: MutationResult] = [:]
            for r in response.results { byId[r.mutationId] = r }
            let results = ids.compactMap { byId[$0] }
            try await outbox.markCompleted(results.filter(\.isAccepted).map(\.mutationId))
            var refused: [String: String] = [:]
            for r in results {
                switch r.outcome {
                case .rejected(let why): refused[r.mutationId] = "rejected: \(why)"
                case .forbidden(let why): refused[r.mutationId] = "forbidden: \(why)"
                default: break
                }
            }
            try await outbox.markDead(refused)
            // The server answers every mutation; one it skipped backs off instead of being resent in a tight loop.
            let unanswered = ids.filter { byId[$0] == nil }
            if !unanswered.isEmpty { try await outbox.markFailed(unanswered, error: "no_result") }
            completed += results
        }
    }

    // MARK: Pull

    /// `GET /v1/sync/pull` from `sinceCursor` (default: where the last pull ended), then moves `cursor` on.
    ///
    /// If the server's epoch differs from the one the cursor came from, the server was reset or restored: the
    /// page is fetched again from 0 and marked `epochReset`, and the caller should replace what it cached from
    /// the server. The first pull ever (no known epoch) is not a reset.
    public func pull(sinceCursor: Int? = nil, limit: Int = 500) async throws -> SyncPullResponse {
        let from = sinceCursor ?? cursor.cursor
        var page = try await pullPage(from: from, limit: limit)
        if let known = cursor.epoch, known != page.epoch {
            if from != 0 { page = try await pullPage(from: 0, limit: limit) }
            page.epochReset = true
        }
        cursor = ServerSyncCursor(epoch: page.epoch, cursor: page.cursor)
        return page
    }

    private func pullPage(from: Int, limit: Int) async throws -> SyncPullResponse {
        let query = [URLQueryItem(name: "cursor", value: String(from)), URLQueryItem(name: "limit", value: String(min(max(limit, 1), 1000)))]
        return try await withRetry { try await self.call("GET", "v1/sync/pull", query: query, as: SyncPullResponse.self) }
    }

    // MARK: Proposed tasks

    /// `POST /v1/tasks/:id/assignment`: accept or decline a task someone proposed to this user. Returns the task.
    @discardableResult
    public func decideTaskAssignment(taskId: String, decision: TaskAssignmentDecision) async throws -> JSONValue {
        struct Body: Encodable { let decision: TaskAssignmentDecision }
        struct Answer: Decodable { let task: JSONValue }
        let url = credentials.baseURL.appending(path: "v1/tasks").appending(component: taskId).appending(path: "assignment")
        return try await call("POST", url: url, body: try Self.encoder.encode(Body(decision: decision)), as: Answer.self).task
    }

    // MARK: Recording leases

    /// `POST /v1/leases/acquire`: claim recording this occurrence. `.heldByOther` (409) means someone else records it.
    public func acquireLease(_ key: LeaseKey, meetingId: String? = nil, holderName: String? = nil) async throws -> LeaseOutcome {
        struct Body: Encodable { let icalUid: String; let recurrenceStartUtc: String; let meetingId: String?; let holderName: String? }
        let body = Body(icalUid: key.icalUid, recurrenceStartUtc: key.recurrenceStartUtc, meetingId: meetingId, holderName: holderName)
        return try await leaseCall("v1/leases/acquire", body: try Self.encoder.encode(body))
    }

    /// `POST /v1/leases/heartbeat`: keep the lease (30 s TTL) alive while recording. `.noLease` if it expired and nobody took it.
    public func heartbeatLease(_ key: LeaseKey) async throws -> LeaseOutcome {
        try await leaseCall("v1/leases/heartbeat", body: try Self.encoder.encode(key))
    }

    /// `POST /v1/leases/release`. Returns whether this user held a lease that is now gone.
    @discardableResult
    public func releaseLease(_ key: LeaseKey) async throws -> Bool {
        struct Answer: Decodable { let released: Bool }
        return try await call("POST", "v1/leases/release", body: try Self.encoder.encode(key), as: Answer.self).released
    }

    /// `GET /v1/leases/active`: who records what in this org right now.
    public func activeLeases() async throws -> [RecordingLease] {
        struct Answer: Decodable { let leases: [RecordingLease] }
        return try await call("GET", "v1/leases/active", as: Answer.self).leases
    }

    private func leaseCall(_ path: String, body: Data) async throws -> LeaseOutcome {
        struct Answer: Decodable { let ok: Bool; let lease: RecordingLease?; let activeHolder: LeaseHolder? }
        let (data, status) = try await send("POST", url: credentials.baseURL.appending(path: path), body: body)
        switch status {
        case 200, 409:
            let answer = try Self.decode(Answer.self, data)
            if answer.ok, let lease = answer.lease { return .held(lease) }
            if !answer.ok, let holder = answer.activeHolder { return .heldByOther(holder) }
            throw ServerSyncError.invalidResponse
        case 404 where (try? Self.decode(Answer.self, data))?.ok == false:
            return .noLease
        default:
            throw Self.httpError(status, data)
        }
    }

    // MARK: HTTP

    private struct PushBody: Encodable { let mutations: [SyncMutation] }

    private static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = .sortedKeys
        return e
    }()

    private func call<T: Decodable>(_ method: String, _ path: String, query: [URLQueryItem] = [], body: Data? = nil, as: T.Type) async throws -> T {
        var url = credentials.baseURL.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query) }
        return try await call(method, url: url, body: body, as: T.self)
    }

    private func call<T: Decodable>(_ method: String, url: URL, body: Data? = nil, as: T.Type) async throws -> T {
        let (data, status) = try await send(method, url: url, body: body)
        guard (200..<300).contains(status) else { throw Self.httpError(status, data) }
        return try Self.decode(T.self, data)
    }

    private func send(_ method: String, url: URL, body: Data?) async throws -> (Data, Int) {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(credentials.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue(credentials.orgId, forHTTPHeaderField: "X-MB-Org")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        return try await Self.perform(request, with: transport)
    }

    static func perform(_ request: URLRequest, with transport: any ServerHTTPTransport) async throws -> (Data, Int) {
        do {
            let (data, response) = try await transport.send(request)
            return (data, response.statusCode)
        } catch let error as ServerSyncError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw ServerSyncError.network(error.localizedDescription)
        }
    }

    /// Tries `op` up to `maxAttempts` times while it fails transiently, waiting 0.5 s, 1 s, 2 s … between tries.
    private func withRetry<T>(_ op: () async throws -> T) async throws -> T {
        var attempt = 1
        while true {
            do {
                return try await op()
            } catch let error as ServerSyncError where error.isTransient && attempt < maxAttempts {
                try await sleep(.milliseconds(500 << (attempt - 1)))
                attempt += 1
            }
        }
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw ServerSyncError.invalidResponse }
    }

    /// Meeting Buddy routes answer `{error}`, better-auth (`/api/auth`) answers `{message, code}`.
    static func httpError(_ status: Int, _ data: Data) -> ServerSyncError {
        struct Envelope: Decodable { let error: String?; let code: String? }
        let envelope = try? JSONDecoder().decode(Envelope.self, from: data)
        return .http(status: status, code: envelope?.error ?? envelope?.code)
    }
}
