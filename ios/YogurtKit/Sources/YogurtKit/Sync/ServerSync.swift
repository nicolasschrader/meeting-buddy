import Foundation

/// Keeps the Store in step with one team server and team: edits made here go out through the outbox, the server's
/// changes come back into the same meetings, notes, folders and tasks the screens read. The computer sync
/// (`SyncEngine`) is separate and works the same without this.
///
/// Main actor, like the Store it writes to. One sync runs at a time; a second call waits for it.
@MainActor public final class ServerSync {
    public struct Report: Sendable, Equatable {
        /// mutations the server answered
        public var sent = 0
        /// changes pulled
        public var received = 0
    }

    public let credentials: ServerCredentials
    public let outbox: ServerSyncOutbox
    private let store: Store
    private let transport: any ServerHTTPTransport
    private let maxAttempts: Int
    private let sleep: @Sendable (Duration) async throws -> Void
    private var running: Task<Report, Error>?

    public init(store: Store, credentials: ServerCredentials, outbox: ServerSyncOutbox,
                transport: any ServerHTTPTransport = URLSessionServerTransport(), maxAttempts: Int = 3,
                sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.store = store
        self.credentials = credentials
        self.outbox = outbox
        self.transport = transport
        self.maxAttempts = maxAttempts
        self.sleep = sleep
    }

    /// Sends what was edited here, then pulls until the server has nothing newer.
    @discardableResult
    public func sync() async throws -> Report {
        if let running { return try await running.value }
        let task = Task { try await self.run() }
        running = task
        defer { running = nil }
        return try await task.value
    }

    private func run() async throws -> Report {
        let key = credentials.syncKey
        let client = ServerSyncClient(credentials: credentials, outbox: outbox, cursor: store.serverCursor(for: key),
                                      transport: transport, maxAttempts: maxAttempts, sleep: sleep)
        var report = Report()
        // an edit waits while the one before it for the same entity is on its way, so a second round sends it
        for _ in 0..<3 {
            let edits = try store.prepareServerEdits(skipping: await busyKeys())
            for edit in edits { try await outbox.enqueue(edit.mutation) }
            try store.clearServerDirty(edits)
            let sent = Dictionary(await outbox.entries.map { ($0.mutationId, $0.mutation) }, uniquingKeysWith: { a, _ in a })
            let results: [MutationResult]
            do {
                results = try await client.pushOutbox()
            } catch ServerSyncError.pushInterrupted(let completed, let cause) {
                try store.settleServerResults(completed.compactMap { r in sent[r.mutationId].map { ($0, r) } })
                throw cause
            }
            try store.settleServerResults(results.compactMap { r in sent[r.mutationId].map { ($0, r) } })
            report.sent += results.count
            // an edit held back behind its entity's change goes in the next round, once that change is answered
            if edits.isEmpty && store.serverDirtyKeys.isEmpty { break }
        }
        for _ in 0..<50 {
            let page = try await client.pull(limit: 500)
            report.received += page.changes.count
            try store.applyServerPage(page, key: key, busy: await busyKeys())
            if !page.more { break }
        }
        return report
    }

    /// Entities with a change in the outbox: newer here than anything the server can send.
    private func busyKeys() async -> Set<String> {
        Set(await outbox.entries.map(\.mutation.mirrorKey))
    }
}
