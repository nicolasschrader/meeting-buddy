import Foundation

// Wire types of the self-hosted (BYOS) Meeting Buddy server, as server/src defines them.
// Timestamps stay ISO strings: the server writes `toISOString()` (with milliseconds), which
// JSONDecoder's `.iso8601` strategy rejects, and (icalUid, recurrenceStartUtc) keys must round-trip exactly.

/// Any JSON value, for the server's untyped records (`record`, `serverRecord`, `data`).
public enum JSONValue: Codable, Sendable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    public subscript(key: String) -> JSONValue? {
        if case .object(let o) = self { return o[key] }
        return nil
    }

    public var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }
}

// MARK: - Handshake (routes/info.ts)

/// `GET /v1/server/info`: public, read before offering team features.
public struct ServerInfo: Codable, Sendable, Equatable {
    public struct Features: Codable, Sendable, Equatable {
        public let teamFolders: Bool
        public let googleCalendar: Bool
        public let recordingLeases: Bool
        public let audioStorage: Bool
        public let agentApi: Bool
        /// missing on servers from before the team chat
        public let liveChat: Bool?
    }
    public struct Auth: Codable, Sendable, Equatable {
        public let pkce: Bool
        /// "email", "magic-link", "google", "apple"
        public let providers: [String]
    }
    public static let appName = "Meeting Buddy Server"

    public let app: String
    public let version: String
    /// "hosted" or "self-hosted"
    public let mode: String
    public let features: Features
    public let auth: Auth
    /// nil also when this app can't read it: signing in needs only the rest
    public let liveChat: LiveChatInfo?

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        app = try c.decode(String.self, forKey: .app)
        version = try c.decode(String.self, forKey: .version)
        mode = try c.decode(String.self, forKey: .mode)
        features = try c.decode(Features.self, forKey: .features)
        auth = try c.decode(Auth.self, forKey: .auth)
        liveChat = try? c.decodeIfPresent(LiveChatInfo.self, forKey: .liveChat)
    }
}

/// Who talks to which server. `accessToken` is a better-auth session token: sync and lease routes are
/// `sessionOnly`, so a personal access token (`mb_pat_…`) is refused with 403.
public struct ServerCredentials: Codable, Sendable, Equatable {
    public let baseURL: URL
    public let accessToken: String
    public let orgId: String
    public init(baseURL: URL, accessToken: String, orgId: String) {
        self.baseURL = baseURL
        self.accessToken = accessToken
        self.orgId = orgId
    }
}

// MARK: - Push (services/sync.ts MutationSchema)

/// One change for `POST /v1/sync/push`. `mutationId` is the idempotency key: made once, kept across retries,
/// so a replay returns the server's stored receipt instead of applying twice.
///
/// `data` is a patch: an absent key leaves the field unchanged, `.null` clears it. Only nullable fields take
/// `.null` (e.g. `dueAt`, `folderId`); sending null for `title`, `text`, `done`, `deleted` fails the whole batch.
public struct SyncMutation: Codable, Sendable, Equatable {
    public enum NoteKind: String, Codable, Sendable { case mine, summary }

    public enum Payload: Sendable, Equatable {
        case meeting(id: String, baseVersion: Int?, data: [String: JSONValue])
        case notes(meetingId: String, kind: NoteKind, baseVersion: Int?, markdown: String)
        case task(id: String, baseVersion: Int?, data: [String: JSONValue])
        case timeEntry(id: String, data: [String: JSONValue])
        case folder(id: String, data: [String: JSONValue])

        var type: String {
            switch self {
            case .meeting: "meeting"
            case .notes: "notes"
            case .task: "task"
            case .timeEntry: "time_entry"
            case .folder: "folder"
            }
        }
    }

    public let mutationId: String
    public let payload: Payload

    public init(mutationId: String = UUID().uuidString, _ payload: Payload) {
        self.mutationId = mutationId
        self.payload = payload
    }

    private enum Keys: String, CodingKey { case mutationId, type, id, meetingId, kind, baseVersion, markdown, data }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(mutationId, forKey: .mutationId)
        try c.encode(payload.type, forKey: .type)
        switch payload {
        case .meeting(let id, let base, let data), .task(let id, let base, let data):
            try c.encode(id, forKey: .id)
            try c.encodeIfPresent(base, forKey: .baseVersion)
            try c.encode(data, forKey: .data)
        case .notes(let meetingId, let kind, let base, let markdown):
            try c.encode(meetingId, forKey: .meetingId)
            try c.encode(kind, forKey: .kind)
            try c.encodeIfPresent(base, forKey: .baseVersion)
            try c.encode(markdown, forKey: .markdown)
        case .timeEntry(let id, let data), .folder(let id, let data):
            try c.encode(id, forKey: .id)
            try c.encode(data, forKey: .data)
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        mutationId = try c.decode(String.self, forKey: .mutationId)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "meeting", "task":
            let id = try c.decode(String.self, forKey: .id)
            let base = try c.decodeIfPresent(Int.self, forKey: .baseVersion)
            let data = try c.decode([String: JSONValue].self, forKey: .data)
            payload = type == "meeting" ? .meeting(id: id, baseVersion: base, data: data) : .task(id: id, baseVersion: base, data: data)
        case "notes":
            payload = .notes(meetingId: try c.decode(String.self, forKey: .meetingId), kind: try c.decode(NoteKind.self, forKey: .kind),
                             baseVersion: try c.decodeIfPresent(Int.self, forKey: .baseVersion), markdown: try c.decode(String.self, forKey: .markdown))
        case "time_entry", "folder":
            let id = try c.decode(String.self, forKey: .id)
            let data = try c.decode([String: JSONValue].self, forKey: .data)
            payload = type == "folder" ? .folder(id: id, data: data) : .timeEntry(id: id, data: data)
        default:
            throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown mutation type \(type)")
        }
    }
}

/// The server's answer for one mutation. It stores this as a receipt, so every status is final for that `mutationId`.
public struct MutationResult: Decodable, Sendable, Equatable {
    public enum Outcome: Sendable, Equatable {
        case ok(record: JSONValue)
        /// Stale `baseVersion`. For meetings and notes the device's copy is kept server-side as a conflict note.
        case conflict(serverRecord: JSONValue, conflictNoteId: String?)
        /// A new meeting for a calendar event that already has one: use `canonicalId` from now on.
        case merged(canonicalId: String, serverRecord: JSONValue, conflictNoteId: String?)
        case rejected(reason: String)
        case forbidden(reason: String)
    }

    public let mutationId: String
    public let outcome: Outcome

    public init(mutationId: String, outcome: Outcome) {
        self.mutationId = mutationId
        self.outcome = outcome
    }

    /// Applied or kept by the server (ok/conflict/merged); rejected and forbidden would be refused again.
    public var isAccepted: Bool {
        switch outcome {
        case .ok, .conflict, .merged: true
        case .rejected, .forbidden: false
        }
    }

    private enum Keys: String, CodingKey { case mutationId, status, record, serverRecord, conflictNoteId, canonicalId, reason }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        mutationId = try c.decode(String.self, forKey: .mutationId)
        let status = try c.decode(String.self, forKey: .status)
        func json(_ k: Keys) throws -> JSONValue { try c.decodeIfPresent(JSONValue.self, forKey: k) ?? .null }
        switch status {
        case "ok": outcome = .ok(record: try json(.record))
        case "conflict": outcome = .conflict(serverRecord: try json(.serverRecord), conflictNoteId: try c.decodeIfPresent(String.self, forKey: .conflictNoteId))
        case "merged":
            outcome = .merged(canonicalId: try c.decode(String.self, forKey: .canonicalId), serverRecord: try json(.serverRecord),
                              conflictNoteId: try c.decodeIfPresent(String.self, forKey: .conflictNoteId))
        case "rejected": outcome = .rejected(reason: try c.decode(String.self, forKey: .reason))
        case "forbidden": outcome = .forbidden(reason: try c.decode(String.self, forKey: .reason))
        default: throw DecodingError.dataCorruptedError(forKey: .status, in: c, debugDescription: "unknown status \(status)")
        }
    }
}

public struct SyncPushResponse: Decodable, Sendable, Equatable {
    public let results: [MutationResult]
    public let serverTime: String
}

// MARK: - Pull (routes/sync.ts, types.ts SyncChange)

/// Pull entities differ from push types: `note` (singular) and `timeline` only come this way.
public struct SyncChange: Codable, Sendable, Equatable {
    public let seq: Int
    /// meeting, note, task, time_entry, folder, timeline
    public let entity: String
    public let id: String
    public let deleted: Bool
    public let data: JSONValue
}

public struct SyncPullResponse: Decodable, Sendable, Equatable {
    /// Changes when the server's database is reset or restored; cursors from another epoch mean nothing.
    public let epoch: String
    public let cursor: Int
    public let serverTime: String
    public let changes: [SyncChange]
    public let more: Bool
    /// Set by the client, not the server: the epoch changed, so this page was re-pulled from cursor 0 and
    /// everything cached from the server before should be replaced.
    public internal(set) var epochReset = false

    private enum CodingKeys: String, CodingKey { case epoch, cursor, serverTime, changes, more }
}

/// Where pulling stands: keep it between launches and hand it back to the client.
public struct ServerSyncCursor: Codable, Sendable, Equatable {
    public var epoch: String?
    public var cursor: Int
    public init(epoch: String? = nil, cursor: Int = 0) {
        self.epoch = epoch
        self.cursor = cursor
    }
}

// MARK: - Recording leases (routes/leases.ts)

/// One calendar occurrence. `recurrenceStartUtc` is ISO 8601 with an offset.
public struct LeaseKey: Codable, Sendable, Equatable {
    public let icalUid: String
    public let recurrenceStartUtc: String
    public init(icalUid: String, recurrenceStartUtc: String) {
        self.icalUid = icalUid
        self.recurrenceStartUtc = recurrenceStartUtc
    }
}

public struct RecordingLease: Codable, Sendable, Equatable {
    public let icalUid: String
    public let recurrenceStartUtc: String
    public let orgId: String
    public let meetingId: String?
    public let holderUserId: String
    public let holderName: String
    public let expiresAt: String
    public let updatedAt: String

    public var key: LeaseKey { LeaseKey(icalUid: icalUid, recurrenceStartUtc: recurrenceStartUtc) }
}

public struct LeaseHolder: Codable, Sendable, Equatable {
    public let userId: String
    public let name: String
    public let meetingId: String?
    public let expiresAt: String
}

/// What acquire or heartbeat got: 200 held, 409 someone else records, 404 (heartbeat only) no lease to extend.
public enum LeaseOutcome: Sendable, Equatable {
    case held(RecordingLease)
    case heldByOther(LeaseHolder)
    case noLease
}

// MARK: - Proposed task assignments (routes/orgs.ts)

public enum TaskAssignmentDecision: String, Codable, Sendable {
    case accept, decline
}

// MARK: - Errors

public enum ServerSyncError: Error, Sendable, Equatable {
    /// No HTTP answer (offline, DNS, TLS, timeout).
    case network(String)
    /// Non-2xx with the server's `{error}` code, if any.
    case http(status: Int, code: String?)
    /// The base URL answers, but not as a Meeting Buddy server.
    case notAMeetingBuddyServer
    case invalidResponse
    /// A later push batch failed after earlier ones were applied: their results are here, nothing is lost.
    indirect case pushInterrupted(completed: [MutationResult], cause: ServerSyncError)

    public var isTransient: Bool {
        switch self {
        case .network: true
        case .http(let status, _): status >= 500 || status == 429
        case .pushInterrupted(_, let cause): cause.isTransient
        default: false
        }
    }
}

