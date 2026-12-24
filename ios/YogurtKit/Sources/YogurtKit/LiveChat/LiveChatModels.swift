import Foundation

// The live team chat as the server sends it (contract 1.0, /v1/chat/*). Nothing here is Encodable and nothing goes into
// the Store: chat lives in memory and leaves with the room, so sync, search, Ask, notes and exports never see it.

/// `GET /v1/server/info` → `liveChat`, there when the server offers the chat.
public struct LiveChatInfo: Codable, Sendable, Equatable {
    public struct Timing: Codable, Sendable, Equatable {
        public var heartbeatMs: Int
        public var disconnectGraceMs: Int
    }
    public struct Limits: Codable, Sendable, Equatable {
        public var maxTextLength: Int
        public var maxFileBytes: Int
        public var maxFilesPerMessage: Int
        public var maxTitleLength: Int
    }
    /// the version this app speaks
    static let supported = 1

    public var apiVersion: Int
    public var timing: Timing
    public var limits: Limits
}

/// Someone on the team.
public struct LiveChatPerson: Decodable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let name: String
    /// only from the member list, to compare with calendar invitees on this iPhone
    public let email: String?
    public var id: String { userId }

    public init(userId: String, name: String, email: String? = nil) { self.userId = userId; self.name = name; self.email = email }
}

public struct LiveChatParticipant: Decodable, Sendable, Hashable, Identifiable {
    public enum Connection: String, Sendable { case online, reconnecting }
    public let userId: String
    public let name: String
    public let isHost: Bool
    public let connection: Connection
    public var id: String { userId }

    private enum Keys: String, CodingKey { case userId, name, isHost, connection }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        name = try c.decode(String.self, forKey: .name)
        isHost = try c.decode(Bool.self, forKey: .isHost)
        connection = Connection(rawValue: try c.decode(String.self, forKey: .connection)) ?? .online
    }
}

public struct LiveChatInvitee: Decodable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let name: String
    public let joined: Bool
    public var id: String { userId }
}

/// The recording lease's key; the start stays the server's own string so it round-trips exactly.
struct LiveChatOccurrence: Decodable, Sendable, Hashable {
    let icalUid: String
    let recurrenceStartUtc: String
}

public struct LiveChatInvite: Decodable, Sendable, Hashable {
    /// six digits, leading zeros included
    public let code: String
    /// the exact text to draw as a QR code
    public let qrPayload: String
}

public enum LiveChatRoomState: Sendable, Equatable {
    case active
    /// the host is gone and someone is being asked to take over; the chat still works
    case handover
    /// nobody took over yet: read only until someone does, or it closes
    case frozen
}

struct LiveChatHandover: Decodable, Sendable, Equatable {
    /// "host_lost" or "transfer"
    let kind: String
    let hostLostAt: Date?
    let offeredTo: LiveChatPerson?
    let offerExpiresAt: Date?
    let openToAll: Bool
    let deadlineAt: Date?
}

public struct LiveChatUnread: Decodable, Sendable, Equatable {
    public var count: Int
    public var mentions: Int
    public static let none = LiveChatUnread(count: 0, mentions: 0)
}

/// A room as this person may see it: `member` is nil until they joined.
struct LiveChatRoomInfo: Decodable, Sendable, Equatable {
    struct Member: Decodable, Sendable, Equatable {
        let isHost: Bool
        let hostEpoch: Int
        let hostDeviceId: String?
        let participants: [LiveChatParticipant]
        let invitees: [LiveChatInvitee]?
        let code: LiveChatInvite?
        let handover: LiveChatHandover?
        let lastReadSeq: Int?
        let unread: LiveChatUnread
    }
    let id: String
    let rev: Int
    /// the first host's recording; stays the same when someone takes over
    let meetingId: String
    let occurrence: LiveChatOccurrence?
    let title: String
    let state: LiveChatRoomState
    let paused: Bool
    let startedAt: Date
    let host: LiveChatPerson
    let participantCount: Int
    let member: Member?

    private enum Keys: String, CodingKey { case id, rev, meetingId, occurrence, title, state, recording, startedAt, host, participantCount, member }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        rev = try c.decode(Int.self, forKey: .rev)
        meetingId = try c.decode(String.self, forKey: .meetingId)
        occurrence = try c.decodeIfPresent(LiveChatOccurrence.self, forKey: .occurrence)
        title = try c.decode(String.self, forKey: .title)
        switch try c.decode(String.self, forKey: .state) {
        case "handover": state = .handover
        case "frozen": state = .frozen
        default: state = .active
        }
        paused = try c.decode(String.self, forKey: .recording) == "paused"
        startedAt = try c.decode(Date.self, forKey: .startedAt)
        host = try c.decode(LiveChatPerson.self, forKey: .host)
        participantCount = try c.decode(Int.self, forKey: .participantCount)
        member = try c.decodeIfPresent(Member.self, forKey: .member)
    }
}

public struct LiveChatAttachment: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let mimeType: String
    /// "image" only when the server checked the bytes are one
    public let kind: String
    public let sizeBytes: Int
    public var isImage: Bool { kind == "image" }
}

public struct LiveChatReaction: Decodable, Sendable, Hashable, Identifiable {
    public let emoji: String
    public let userIds: [String]
    public var id: String { emoji }
}

public struct LiveChatReply: Decodable, Sendable, Hashable {
    /// false: it answers something sent before this person joined, and that is all they learn
    public let available: Bool
    public let messageId: String?
    public let author: LiveChatPerson?
    public let excerpt: String?
}

public struct LiveChatMessage: Decodable, Sendable, Hashable, Identifiable {
    public enum Delivery: Sendable, Hashable { case sent, sending, failed(LiveChatError) }

    public let id: String
    let seq: Int
    /// only on the person's own messages
    let clientId: String?
    public let author: LiveChatPerson
    public let text: String
    public let sentAt: Date
    public let replyTo: LiveChatReply?
    public let mentions: [String]
    public let attachments: [LiveChatAttachment]
    public let reactions: [LiveChatReaction]
    let pinnedItemId: String?
    public internal(set) var delivery = Delivery.sent

    public var isMine: Bool { clientId != nil }
    public var isPinned: Bool { pinnedItemId != nil }
    /// Web links in the text, found on this iPhone. Nothing is fetched for them.
    public var links: [URL] { Self.links(in: text) }

    private enum CodingKeys: String, CodingKey { case id, seq, clientId, author, text, sentAt, replyTo, mentions, attachments, reactions, pinnedItemId }

    init(id: String, seq: Int, clientId: String?, author: LiveChatPerson, text: String, sentAt: Date, replyTo: LiveChatReply?,
         mentions: [String], delivery: Delivery) {
        self.id = id; self.seq = seq; self.clientId = clientId; self.author = author; self.text = text; self.sentAt = sentAt
        self.replyTo = replyTo; self.mentions = mentions; self.delivery = delivery
        attachments = []; reactions = []; pinnedItemId = nil
    }

    static func links(in text: String) -> [URL] {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return [] }
        return detector.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap(\.url)
            .filter { ["http", "https"].contains($0.scheme?.lowercased() ?? "") }
    }
}

struct LiveChatMessagePage: Decodable, Sendable {
    let messages: [LiveChatMessage]
    let hasMore: Bool
    let rev: Int
}

/// A pin, internal note or task. It outlives the recording, for the people who were in the chat at that moment only.
public struct LiveChatSavedItem: Decodable, Sendable, Hashable, Identifiable {
    public struct Source: Decodable, Sendable, Hashable {
        public let messageId: String
        public let author: LiveChatPerson
        public let sentAt: Date
    }
    public struct TaskInfo: Decodable, Sendable, Hashable {
        public let done: Bool
        public let assignee: LiveChatPerson?
        public let dueAt: Date?
    }
    public let id: String
    public let roomId: String
    /// "pin", "note" or "task"
    public let kind: String
    public let version: Int
    public let text: String
    public let createdBy: LiveChatPerson
    public let createdAt: Date
    public let source: Source?
    public let attachments: [LiveChatAttachment]
    public let task: TaskInfo?
}

/// The saved items of meetings that are over (or of the one going on).
public struct LiveChatSaved: Decodable, Sendable {
    public struct Room: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let meetingId: String
        public let title: String
        public let startedAt: Date
        public let endedAt: Date?
    }
    public let items: [LiveChatSavedItem]
    public let rooms: [Room]
}

/// A change to a saved item. nil leaves a field as it is.
public struct LiveChatSavedEdit: Sendable, Equatable {
    public var text: String?
    public var done: Bool?
    /// `.some(nil)` takes the assignee or due date away
    public var assigneeUserId: String??
    public var dueAt: Date??
    public init(text: String? = nil, done: Bool? = nil, assigneeUserId: String?? = nil, dueAt: Date?? = nil) {
        self.text = text; self.done = done; self.assigneeUserId = assigneeUserId; self.dueAt = dueAt
    }
}

/// A file to send. Its bytes stay in memory until they are sent or the chat closes.
public struct LiveChatFile: Sendable, Hashable {
    public let name: String
    public let mimeType: String
    public let data: Data
    public init(name: String, mimeType: String, data: Data) { self.name = name; self.mimeType = mimeType; self.data = data }
}

public struct LiveChatDraft: Sendable, Hashable {
    public var text: String
    public var replyToId: String?
    /// user ids; names in the text alone mention nobody
    public var mentions: [String]
    public var files: [LiveChatFile]
    public init(text: String = "", replyToId: String? = nil, mentions: [String] = [], files: [LiveChatFile] = []) {
        self.text = text; self.replyToId = replyToId; self.mentions = mentions; self.files = files
    }
}

/// What can go wrong, without wording: the screens say it.
public enum LiveChatError: Error, Sendable, Hashable {
    /// the beta is off, nobody is signed in to a team server, or its server has no chat
    case unavailable
    case offline, signedOut
    case invalidCode
    case tooManyAttempts(retryAfterMs: Int?)
    /// the QR isn't a Meeting Buddy code, or is another team's
    case notAMeetingCode, otherTeam
    /// this team's QR, but with another server address than the one signed in to (e.g. the home network's): the six
    /// digits typed in still work
    case otherServerAddress
    /// removed, timed out or over
    case accessLost
    case notHost
    /// the recording iPhone can't leave: stop the recording or hand it over
    case hostCannotLeave
    case notRecording
    /// already in another chat, or this iPhone is recording something else
    case busy
    case roomExists
    case frozen
    case takeoverGone, microphoneOff
    /// none of that person's devices in the chat can record
    case cannotHost
    case emptyMessage, textTooLong(max: Int), tooManyFiles(max: Int), fileTooLarge(maxBytes: Int), storageFull
    case versionConflict
    /// 20 different ones per person and message
    case tooManyReactions
    /// anything else, by the server's code
    case server(String)
}

/// JSON of the chat routes: dates are ISO 8601 with milliseconds.
enum LiveChatJSON {
    static func date(_ text: String) -> Date? {
        (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(text, strategy: .iso8601))
    }

    static func string(_ date: Date) -> String { date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }

    static func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { d in
            let text = try d.singleValueContainer().decode(String.self)
            guard let date = date(text) else { throw DecodingError.dataCorrupted(.init(codingPath: d.codingPath, debugDescription: "not a date")) }
            return date
        }
        do { return try decoder.decode(type, from: data) } catch { throw ServerSyncError.invalidResponse }
    }
}

/// The text in a meeting's QR code: `meetingbuddy://live-chat/join?v=1&server=…&org=…&code=…`.
enum LiveChatQR {
    /// The code in it, once it is for the server and team this iPhone is signed in to. A QR never picks a server.
    static func code(in text: String, for credentials: ServerCredentials) throws -> String {
        guard let parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "meetingbuddy", parts.host == "live-chat", parts.path == "/join" else { throw LiveChatError.notAMeetingCode }
        func value(_ name: String) -> String? {
            let found = (parts.queryItems ?? []).filter { $0.name == name }
            return found.count == 1 ? found[0].value : nil
        }
        guard value("v") == "1", let code = value("code"), isCode(code),
              let server = value("server").flatMap(URL.init(string:)), let org = value("org") else { throw LiveChatError.notAMeetingCode }
        guard org == credentials.orgId else { throw LiveChatError.otherTeam }
        guard let theirs = origin(server), theirs == origin(credentials.baseURL) else { throw LiveChatError.otherServerAddress }
        return code
    }

    static func isCode(_ text: String) -> Bool { text.utf8.count == 6 && text.utf8.allSatisfy { (0x30...0x39).contains($0) } }

    private static func origin(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), let host = url.host()?.lowercased() else { return nil }
        return "\(scheme)://\(host):\(url.port ?? (scheme == "https" ? 443 : 80))"
    }
}
