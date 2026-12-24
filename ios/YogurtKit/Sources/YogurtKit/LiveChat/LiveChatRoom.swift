import Foundation

/// A recording with a team chat that is going on now and that this person may open: Home's "Live Meetings".
public struct LiveMeeting: Sendable, Equatable, Identifiable {
    /// the room's id
    public let id: String
    public let title: String
    public let hostName: String
    public let participantCount: Int
    public let startedAt: Date
    public let isPaused: Bool
    public let state: LiveChatRoomState
    /// open on this iPhone now
    public let isOpen: Bool
    /// joined on another device of this person: joining here just adds this iPhone
    public let isJoinedElsewhere: Bool
    /// "uid@start" of the recording lease, when the team already shares one
    let occurrenceKey: String?
}

/// The chat on screen. A value: read it from `LiveChat.room`, change it through `LiveChat`.
public struct LiveChatRoom: Sendable, Equatable, Identifiable {
    public let id: String
    public internal(set) var title: String
    public internal(set) var state: LiveChatRoomState
    public internal(set) var isPaused: Bool
    public internal(set) var startedAt: Date
    public internal(set) var host: LiveChatPerson
    /// this iPhone is the one recording: it may rename, invite, remove, show the code and hand over
    public internal(set) var isHostHere = false
    public internal(set) var participants: [LiveChatParticipant] = []
    /// host only
    public internal(set) var invitees: [LiveChatInvitee] = []
    /// host only, once asked for
    public internal(set) var invite: LiveChatInvite?
    public internal(set) var unread = LiveChatUnread.none
    /// oldest first; the person's own unsent ones last
    public var messages: [LiveChatMessage] { sent + pending }
    /// there are earlier ones to load with `loadOlder()`
    public internal(set) var hasOlder = false
    /// pins, internal notes and tasks
    public internal(set) var saved: [LiveChatSavedItem] = []
    /// when nobody recorded, after this iPhone took over
    public internal(set) var recordingGap: DateInterval?

    var sent: [LiveChatMessage] = []
    var pending: [LiveChatMessage] = []
    var handover: LiveChatHandover?
    var occurrence: LiveChatOccurrence?
    var lastReadSeq = 0
    /// the newest change known of each message, so an answer that was overtaken by an event doesn't undo it
    private var messageRevs: [String: Int] = [:]
    private var deleted: Set<String> = []

    init(_ info: LiveChatRoomInfo) {
        id = info.id; title = info.title; state = info.state; isPaused = info.paused; startedAt = info.startedAt; host = info.host
        apply(info)
    }

    mutating func apply(_ info: LiveChatRoomInfo) {
        title = info.title; state = info.state; isPaused = info.paused; startedAt = info.startedAt; host = info.host
        occurrence = info.occurrence
        guard let m = info.member else { return }
        participants = m.participants
        invitees = m.invitees ?? []
        invite = m.code
        handover = m.handover
        unread = m.unread
        lastReadSeq = max(lastReadSeq, m.lastReadSeq ?? 0)
    }

    /// One message as an event or an answer brought it. True when it is new here.
    @discardableResult
    mutating func put(_ message: LiveChatMessage, rev: Int) -> Bool {
        guard !deleted.contains(message.id), rev >= messageRevs[message.id] ?? 0 else { return false }
        messageRevs[message.id] = rev
        if let clientId = message.clientId { pending.removeAll { $0.clientId == clientId } }
        if let i = sent.firstIndex(where: { $0.id == message.id }) { sent[i] = message; return false }
        sent.insert(message, at: sent.firstIndex { $0.seq > message.seq } ?? sent.endIndex)
        return true
    }

    mutating func remove(_ messageId: String) {
        deleted.insert(messageId)
        sent.removeAll { $0.id == messageId }
    }

    /// The newest page replaces what was known: what it leaves out was deleted, unless it came after the page was made.
    /// `keepingOlder`: earlier ones the person loaded stay, for a look again while connected.
    mutating func replace(with page: LiveChatMessagePage, keepingOlder: Bool = false) {
        let listed = Set(page.messages.map(\.id)), first = keepingOlder && page.hasMore ? page.messages.first?.seq ?? 0 : 0
        sent.removeAll { $0.seq >= first && !listed.contains($0.id) && messageRevs[$0.id] ?? 0 <= page.rev }
        let older = sent.contains { $0.seq < first }
        for m in page.messages { put(m, rev: page.rev) }
        if !older { hasOlder = page.hasMore }
    }

    mutating func prepend(_ page: LiveChatMessagePage) {
        for m in page.messages { put(m, rev: page.rev) }
        hasOlder = page.hasMore
    }

    mutating func put(_ item: LiveChatSavedItem) { saved.put(item) }
}

extension [LiveChatSavedItem] {
    /// Newer versions win; new items go last.
    mutating func put(_ item: LiveChatSavedItem) {
        if let i = firstIndex(where: { $0.id == item.id }) { if item.version >= self[i].version { self[i] = item } } else { append(item) }
    }
}

public enum LiveChatAvailability: Sendable, Equatable {
    /// the beta switch is off: nothing is asked of the server
    case off
    /// no team server, no team picked, or the session is over
    case signedOut
    case checking
    /// this server has no team chat
    case unsupported
    case ready
}

public enum LiveChatConnection: Sendable, Equatable {
    case idle, connecting, online
    /// `until`: when the chat closes on this iPhone if the server isn't reached before; nil without an open chat
    case reconnecting(until: Date?)
}

/// Why the chat closed. Its messages and files are gone from this iPhone already.
public struct LiveChatClosed: Sendable, Equatable {
    public enum Reason: Sendable, Equatable {
        case left
        /// the host removed this person: back in only with the code
        case removed
        /// the recording ended
        case ended
        /// out of reach for over a minute
        case connectionLost
        /// this iPhone couldn't go on recording; the server asks someone else
        case recordingFailed
        /// someone else records the meeting now; what this iPhone recorded was saved
        case takenOver
        case signedOut
    }
    public let reason: Reason
    public let roomId: String
    public let title: String
    /// pins, notes and tasks this person can still open
    public let savedItems: Int
    /// false: `join` works without the code as long as the meeting is in `liveMeetings`
    public internal(set) var needsCode: Bool
}

/// "Take over the recording?" Accepting turns the microphone on, so only ever from a tap.
public struct LiveChatTakeover: Sendable, Equatable {
    public enum Reason: Sendable, Equatable {
        /// the host is gone and the server asks this person
        case hostLost
        /// the host wants to hand it over
        case transfer
        /// nobody took over: anyone may, until the chat closes
        case frozen
        /// this iPhone's own recording is paused, see `LiveChat.recordingHold`: go on with it?
        case resume
    }
    public let roomId: String
    public let title: String
    public let reason: Reason
    public let hostName: String
    /// count down to this
    public let expiresAt: Date?
}

/// Why this iPhone paused its own recording: without the server it can't know whether someone else records by now.
/// The microphone is off and everything recorded so far is kept. Resume always goes through `acceptTakeover()`.
public enum LiveChatHold: Sendable, Equatable {
    /// no answer for a minute, and still none: Resume asks again
    case noConnection
    /// the session is over: sign in again, or stop to keep what there is
    case signedOut
    /// connected again and still the one recording: a tap goes on
    case ready
    /// connected again, the role is lost and nobody has it yet: a tap takes it back. `until`: when the chat closes, if known
    case nobodyRecords(until: Date?)
}

/// Something worth a local notification while Meeting Buddy isn't on screen. Never carries a message's text.
public struct LiveChatNotice: Sendable, Equatable {
    public enum Kind: Sendable, Equatable { case mention, takeover, resume, hostRequest }
    public let kind: Kind
    public let roomId: String
    public let title: String
    public let person: String
}
