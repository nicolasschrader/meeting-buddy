import Foundation

/// Changes waiting for the BYOS server, kept in one JSON file so they survive a quit or crash.
///
/// Order is first in, first out, and a failed head blocks the entries behind it until its backoff passes,
/// so a newer edit never overtakes an older one. `mutationId` is the idempotency key: a mutation enqueued
/// twice is kept once, and it is sent with the same id on every retry.
///
/// Entries the server answered `rejected` or `forbidden` would get that same answer forever (it stores a
/// receipt per mutationId), so they move to `deadLetters`: out of the way, but still there to show or drop.
public actor ServerSyncOutbox {
    public struct Entry: Codable, Sendable, Equatable {
        public let mutation: SyncMutation
        public let enqueuedAt: Date
        public internal(set) var attempts = 0
        public internal(set) var nextAttemptAt: Date
        public internal(set) var lastError: String?
        public var mutationId: String { mutation.mutationId }
    }

    public struct DeadLetter: Codable, Sendable, Equatable {
        public let mutation: SyncMutation
        /// "rejected: text_required", "forbidden: meeting_read_only"
        public let reason: String
        public let at: Date
    }

    private struct Contents: Codable {
        var entries: [Entry] = []
        var dead: [DeadLetter] = []
    }

    public let fileURL: URL
    private let now: @Sendable () -> Date
    private let baseBackoff: TimeInterval
    private let maxBackoff: TimeInterval
    private var contents: Contents

    public init(fileURL: URL, baseBackoff: TimeInterval = 2, maxBackoff: TimeInterval = 300, now: @escaping @Sendable () -> Date = { Date() }) throws {
        self.fileURL = fileURL
        self.now = now
        self.baseBackoff = baseBackoff
        self.maxBackoff = maxBackoff
        if let data = try? Data(contentsOf: fileURL) {
            contents = try JSONDecoder().decode(Contents.self, from: data)
        } else {
            contents = Contents()
        }
    }

    /// Adds a mutation at the end. Returns false (and changes nothing) if its mutationId is already here.
    @discardableResult
    public func enqueue(_ mutation: SyncMutation) throws -> Bool {
        let id = mutation.mutationId
        if contents.entries.contains(where: { $0.mutationId == id }) || contents.dead.contains(where: { $0.mutation.mutationId == id }) { return false }
        let at = now()
        contents.entries.append(Entry(mutation: mutation, enqueuedAt: at, nextAttemptAt: at))
        try save()
        return true
    }

    /// The oldest entries that are due, up to `limit`, stopping at the first one still backing off.
    public func pending(limit: Int = ServerSyncClient.maxBatch) -> [Entry] {
        let t = now()
        return Array(contents.entries.prefix { $0.nextAttemptAt <= t }.prefix(limit))
    }

    public var entries: [Entry] { contents.entries }
    public var deadLetters: [DeadLetter] { contents.dead }

    /// The server took these (ok, conflict or merged): drop them.
    public func markCompleted(_ mutationIds: [String]) throws {
        let ids = Set(mutationIds)
        contents.entries.removeAll { ids.contains($0.mutationId) }
        try save()
    }

    /// Sending these failed: wait `baseBackoff × 2^(attempts−1)`, at most `maxBackoff`, before the next try.
    public func markFailed(_ mutationIds: [String], error: String) throws {
        let ids = Set(mutationIds)
        let t = now()
        for i in contents.entries.indices where ids.contains(contents.entries[i].mutationId) {
            contents.entries[i].attempts += 1
            let delay = min(baseBackoff * pow(2, Double(contents.entries[i].attempts - 1)), maxBackoff)
            contents.entries[i].nextAttemptAt = t.addingTimeInterval(delay)
            contents.entries[i].lastError = error
        }
        try save()
    }

    /// Moves entries the server refused for good to `deadLetters`, keyed mutationId → reason.
    public func markDead(_ reasons: [String: String]) throws {
        let t = now()
        for (id, reason) in reasons {
            guard let i = contents.entries.firstIndex(where: { $0.mutationId == id }) else { continue }
            contents.dead.append(DeadLetter(mutation: contents.entries.remove(at: i).mutation, reason: reason, at: t))
        }
        try save()
    }

    public func clearDeadLetters() throws {
        contents.dead = []
        try save()
    }

    /// Drops everything, waiting and dead (e.g. on sign-out).
    public func clear() throws {
        contents = Contents()
        try save()
    }

    private func save() throws {
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(contents).write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
