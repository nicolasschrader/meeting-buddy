import Foundation
import Observation

/// The live team chat of a recording (beta, off by default). While it is off, nothing here makes a request.
///
/// A recording has a room on the server only once a teammate is among its invitees, or the person shows the code or
/// invites someone. What is written there stays in memory here and goes when the room closes.
@MainActor @Observable
public final class LiveChat {
    public static let betaKey = "liveChatBeta"

    public private(set) var isEnabled: Bool
    public internal(set) var availability = LiveChatAvailability.off
    public internal(set) var connection = LiveChatConnection.idle
    public internal(set) var room: LiveChatRoom?
    /// why the last chat closed, until `dismissClosed()`
    public internal(set) var closed: LiveChatClosed?
    /// an earlier host asks for the recording back; answer with `transferHost(to:)` or `dismissHostRequest()`
    public internal(set) var hostRequest: LiveChatPerson?
    /// saved items of meetings that are over, by meeting id, after `loadSaved(meetingId:)`. In memory only.
    public internal(set) var savedByMeeting: [String: LiveChatSaved] = [:]
    /// the team, for the invite and assignee pickers
    public internal(set) var members: [LiveChatPerson] = []
    /// this person's user id
    public internal(set) var me: String?
    /// The chat is on screen: clears the unread count, and mentions don't notify.
    public var isReading = false { didSet { if isReading { markReadSoon() } } }

    var rooms: [LiveChatRoomInfo] = []
    /// what this iPhone records now, known to the chat even while it is off
    var recording: LiveChatRecording?
    var hosting: Hosting?
    var recovery: Recovery?
    /// host while the server can't say whether it still is
    var orphan: Hosting?
    /// The recording is paused because the host role is in doubt or lost; only a tap goes on, see `acceptTakeover()`.
    var held = false
    /// the offer the person said no to
    var declinedOffer: Date?

    /// The words of a notification. Set it once with localized text; without it, the meeting's title and a name are shown.
    @ObservationIgnored public var noticeText: ((LiveChatNotice) -> (title: String, body: String))?

    struct Hosting: Equatable { var roomId: String; var epoch: Int; var userId: String }
    /// A room asked for without a clear answer: it may exist, and a minute later someone else may record there.
    struct Asked: Equatable {
        let recording: String
        var title: String
        var invitees: [String]
        var withCode: Bool
        /// a request ended without an answer, and none since said what became of it
        var unheard = false
    }
    /// this iPhone was the host, lost the server for too long, and nobody has taken over yet
    struct Recovery: Equatable { var host: Hosting; var title: String; var hostName: String; var deadline: Date?; var declined = false }

    @ObservationIgnored let recorder: any LiveChatRecorder
    @ObservationIgnored let notifier: any LiveChatNotifier
    @ObservationIgnored let defaults: UserDefaults
    @ObservationIgnored let folder: URL
    @ObservationIgnored let now: () -> Date
    /// seconds that also count while the iPhone sleeps and don't follow a changed clock
    @ObservationIgnored let uptime: () -> TimeInterval
    @ObservationIgnored let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private let http: any ServerHTTPTransport
    @ObservationIgnored private let events: any ServerEventTransport

    @ObservationIgnored private var account: ServerAccountState?
    @ObservationIgnored var client: LiveChatClient?
    @ObservationIgnored var info: LiveChatInfo?
    @ObservationIgnored var foreground = false
    @ObservationIgnored var runner: Task<Void, Never>?
    @ObservationIgnored var runnerId = 0
    @ObservationIgnored var heart: Task<Void, Never>?
    /// in `uptime`
    @ObservationIgnored var lastContact: TimeInterval = 0
    @ObservationIgnored var heartFailing = false
    @ObservationIgnored var revs: [String: Int] = [:]
    /// Up to here nothing of the open room was missed. `revs` can be ahead: a later event arrives though an earlier one got lost.
    @ObservationIgnored var known = 0
    /// until when this iPhone may record for its room without another answer from the server, in `uptime`
    @ObservationIgnored var trustedUntil: TimeInterval = 0
    @ObservationIgnored var watching: Task<Void, Never>?
    /// The recording that goes on after the chat was turned off or signed out: its room may still be there, so it is saved
    /// at `trustedUntil` unless the server says that the room is over.
    @ObservationIgnored var parting: String?
    /// from the moment the request goes out until the server says whether there is a room
    @ObservationIgnored var asked: Asked?
    /// The recording whose request iOS says never left. If a room for it turns up all the same, it is this iPhone's.
    @ObservationIgnored var neverSent: String?
    /// the recording whose room is being asked for right now
    @ObservationIgnored var making: String?
    @ObservationIgnored var chasing: Task<Void, Never>?
    /// the person was told that the recording is paused, in a notification with this room's id
    @ObservationIgnored var announced: String?
    /// this recording hasn't been checked for invited teammates yet
    @ObservationIgnored var autoPending = false
    /// taking the role, or taking it back: its event can arrive before the answer
    @ObservationIgnored var claiming = false
    /// the room taken over while its recording is only starting
    @ObservationIgnored var taking: String?
    /// taking this iPhone's own recording back, until its answer has been dealt with
    @ObservationIgnored var reclaiming: Task<Void, Error>?
    @ObservationIgnored var opening: Task<Void, Error>?
    @ObservationIgnored var customTitle: String?
    @ObservationIgnored var outbox: [String: LiveChatDraft] = [:]
    @ObservationIgnored var uploaded: [String: [LiveChatAttachment]] = [:]
    @ObservationIgnored var sending: Task<Void, Never>?
    @ObservationIgnored var reading: Task<Void, Never>?
    @ObservationIgnored var flushing: Task<Void, Never>?
    @ObservationIgnored var stopping: Task<Void, Never>?

    /// `folder`: for files opened from the chat. Emptied now and whenever a chat closes.
    public init(recorder: any LiveChatRecorder, notifier: any LiveChatNotifier,
                folder: URL = FileManager.default.temporaryDirectory.appending(path: "live-chat", directoryHint: .isDirectory),
                defaults: UserDefaults = .standard,
                http: any ServerHTTPTransport = URLSessionServerTransport.cookieless(),
                events: any ServerEventTransport = URLSessionEventTransport.cookieless(),
                now: @escaping () -> Date = { .now }, uptime: @escaping () -> TimeInterval = LiveChat.uptime,
                sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.recorder = recorder; self.notifier = notifier; self.folder = folder; self.defaults = defaults
        self.http = http; self.events = events; self.now = now; self.uptime = uptime; self.sleep = sleep
        isEnabled = defaults.bool(forKey: Self.betaKey)
        // left behind by a crash
        try? FileManager.default.removeItem(at: folder)
        if isEnabled { availability = .signedOut }
    }

    private nonisolated static let launched = ContinuousClock.now
    public nonisolated static func uptime() -> TimeInterval { launched.duration(to: .now) / .seconds(1) }

    // MARK: - Switch, account, app

    /// The beta switch. Off closes an open chat (for everyone, when this iPhone hosts it) and forgets everything.
    public func setEnabled(_ on: Bool) async {
        guard on != isEnabled else { return }
        isEnabled = on
        defaults.set(on, forKey: Self.betaKey)
        if on { connect() } else { await disconnect() }
    }

    /// Asks iOS for notifications, for mentions and takeovers. From a tap, e.g. when the beta is turned on.
    @discardableResult
    public func requestNotifications() async -> Bool { await notifier.requestPermission() }

    /// The team server sign-in, whenever it is read again. Another account or team closes what the old one had open.
    public func setAccount(_ new: ServerAccountState?) async {
        guard new?.credentials != account?.credentials || new?.email != account?.email else { return }
        // the same person signed in again: what is open, and a recording waiting for the server, goes on
        if let c = new?.credentials, let old = account?.credentials, let deviceId = client?.deviceId,
           c.baseURL == old.baseURL, c.orgId == old.orgId, new?.email == account?.email {
            account = new
            client = LiveChatClient(credentials: c, deviceId: deviceId, http: http, stream: events)
            if availability == .signedOut { availability = .checking }
            stopRunner(); updateRunner()
            return
        }
        account = new
        await disconnect()
        if isEnabled { connect() }
    }

    public func setForeground(_ on: Bool) {
        let returned = on && !foreground
        foreground = on
        checkAuthority()
        if returned {
            // a connection from before the app slept may be dead without having noticed
            if hosting == nil { stopRunner() }
            if room != nil { Task { await beat() } }
            markReadSoon()
        }
        updateRunner()
    }

    private func connect() {
        guard let account, let credentials = account.credentials else { availability = .signedOut; return }
        var deviceId = defaults.string(forKey: "liveChatDeviceId") ?? ""
        if deviceId.isEmpty {
            deviceId = UUID().uuidString.lowercased()
            defaults.set(deviceId, forKey: "liveChatDeviceId")
        }
        client = LiveChatClient(credentials: credentials, deviceId: deviceId, http: http, stream: events)
        availability = .checking
        autoPending = parting == nil && recording.map { !$0.isPrivate } ?? false
        updateRunner()
    }

    /// Ends or leaves what is open while the old session still works, then forgets it all.
    private func disconnect() async {
        let old = client, host = hosting ?? orphan ?? recovery?.host, open = room?.id, paused = held ? recording?.id : nil, making = opening
        let back = reclaiming
        let lost = host == nil ? asked : nil
        // off and then signed out, or back within the minute: still the same recording and the same minute
        let running = parting ?? (!held && (host != nil || lost != nil || making != nil) ? recording?.id : nil)
        client = nil
        stopRunner()
        close(.left)
        hosting = nil; autoPending = false
        release()
        // whether someone else records can't be asked any more: keep what there is
        if let paused { recording = nil; Task { await recorder.stopRecording(paused) } }
        if let running { part(with: running) }
        rooms = []; members = []; me = nil; info = nil; revs = [:]; savedByMeeting = [:]; closed = nil
        wipeFiles()
        // at launch nobody was signed in yet: a stop from before still has to go out
        if old != nil { defaults.removeObject(forKey: Self.stopsKey); defaults.removeObject(forKey: Self.turnsKey) }
        availability = isEnabled ? .signedOut : .off
        // the last request: nothing is tried again once the chat is off
        if let old, let host { await end(host, old, recording: running) } else if let old, let open { try? await old.leave(open, allDevices: false) }
        // the server may give the role back just now: `reclaim` ends that too
        _ = await back?.result
        // not cut off: the server may have made the room already, and only its answer says which one to end
        var unheard = lost?.unheard ?? false
        if let making {
            do { try await making.value; unheard = false } catch {
                if Self.isUnclear(error) { unheard = true }
                else if !unheard, let running, Self.isRefusal(error) || error is LiveChatUnsent, parting == running { release() }
            }
        }
        if unheard, let old, let lost { await end(lost: lost.recording, old, recording: running) }
    }

    /// The person's id is the member with the email they signed in with.
    func learnMembers(_ list: [LiveChatPerson]) {
        members = list
        if let email = account?.email?.lowercased() { me = list.first { $0.email?.lowercased() == email }?.id ?? me }
    }

    // MARK: - Live meetings

    public var liveMeetings: [LiveMeeting] {
        rooms.map { r in
            LiveMeeting(id: r.id, title: r.title, hostName: r.host.name, participantCount: r.participantCount, startedAt: r.startedAt,
                        isPaused: r.paused, state: r.state, isOpen: room?.id == r.id, isJoinedElsewhere: r.member != nil && room?.id != r.id,
                        occurrenceKey: r.occurrence.flatMap { o in LiveChatJSON.date(o.recurrenceStartUtc).map { "\(o.icalUid)@\(Int($0.timeIntervalSince1970))" } })
        }
    }

    /// The live meeting of a calendar row, only when both name the same occurrence: never by title or time.
    public func liveMeeting(for item: UpcomingItem) -> LiveMeeting? {
        guard case .calendar(let event) = item else { return nil }
        return liveMeetings.first { $0.occurrenceKey == event.id }
    }

    // MARK: - Joining and leaving

    /// Only from a tap.
    public func join(_ meeting: LiveMeeting) async throws {
        if room?.id == meeting.id { return }
        // this iPhone's recording was lost: let the server hand the role over before coming back
        guard rooms.first(where: { $0.id == meeting.id })?.member?.hostDeviceId != client?.deviceId || client == nil else { throw LiveChatError.busy }
        try await join(roomId: meeting.id) { try await $0.join(meeting.id, canHost: self.recorder.canRecord) }
    }

    /// Six digits; spaces don't matter.
    public func join(code: String) async throws {
        let digits = code.filter { !$0.isWhitespace }
        guard LiveChatQR.isCode(digits) else { throw LiveChatError.invalidCode }
        try await join { try await $0.join(code: digits, canHost: self.recorder.canRecord) }
    }

    /// What the camera read from a QR code.
    public func join(scanned text: String) async throws {
        guard let client else { throw LiveChatError.unavailable }
        try await join(code: try LiveChatQR.code(in: text, for: client.credentials))
    }

    private func join(roomId: String? = nil, _ call: @escaping (LiveChatClient) async throws -> LiveChatRoomInfo) async throws {
        let client = try ready()
        guard hosting == nil, orphan == nil, asked == nil, !held, opening == nil else { throw LiveChatError.busy }
        if room != nil { try await leave(); _ = try ready() }
        let joined = try await asking(roomId: roomId) { try await call(client) }
        // turned off, signed out or recording meanwhile
        guard self.client?.credentials == client.credentials, hosting == nil else {
            // off is off: the server lets this iPhone go after its minute
            if isEnabled { try? await client.leave(joined.id, allDevices: false) }
            throw LiveChatError.unavailable
        }
        closed = nil
        await open(joined)
    }

    /// Takes the chat off this iPhone at once. The recording iPhone can't: it stops or hands over.
    public func leave(everywhere: Bool = false) async throws {
        guard let id = room?.id else { return }
        guard hosting == nil else { throw LiveChatError.hostCannotLeave }
        close(.left)
        closed = nil
        let client = client
        // unreached, the server lets this iPhone go a minute after its last heartbeat
        for wait in [1, 3, 0] {
            do { try await client?.leave(id, allDevices: everywhere); break } catch {
                guard Self.isTransient(error), wait > 0 else { break }
                try? await sleep(.seconds(wait))
                // turned off or signed out meanwhile
                guard let client, self.client?.credentials == client.credentials else { break }
            }
        }
    }

    public func dismissClosed() { closed = nil }
    public func dismissHostRequest() { hostRequest = nil }

    // MARK: - Shared by the parts

    func ready() throws -> LiveChatClient {
        guard isEnabled, let client, info != nil else { throw LiveChatError.unavailable }
        return client
    }

    /// The room and client for something done in the open chat.
    func inRoom() throws -> (LiveChatClient, LiveChatRoom) {
        let client = try ready()
        guard let room else { throw LiveChatError.accessLost }
        return (client, room)
    }

    /// Runs a call the person asked for and turns what goes wrong into a `LiveChatError`.
    func asking<T>(roomId: String? = nil, _ work: () async throws -> T) async throws -> T {
        do { return try await work() } catch { throw await settle(error, roomId: roomId) }
    }

    /// An answer that ends the session or this person's access closes the chat, whichever call it came from.
    func settle(_ error: any Error, roomId: String? = nil) async -> LiveChatError {
        if let error = error as? LiveChatError { return error }
        var error = error
        // the event stream's refusals mean the same as any other call's
        if case .http(let status, let code) = error as? ServerSyncError { error = LiveChatFailure(status: status, code: code ?? "", retryAfterMs: nil) }
        if let failure = error as? LiveChatFailure {
            switch (failure.status, failure.code) {
            case (401, _), (403, "not_an_org_member"), (403, "session_required"):
                sessionOver()
                return .signedOut
            case (403, "code_required"):
                if let id = roomId ?? room?.id { removed(from: id) }
                return .accessLost
            case (409, "not_host"), (403, "host_required"):
                if let hosting { await lostHost(hosting) }
                return .notHost
            case (403, "join_required"):
                if let hosting { await lostHost(hosting) } else { await droppedOut() }
                return .accessLost
            default:
                // the thing asked for is gone, or the whole room: the recording mustn't go on for one that is
                if failure.isGone, hosting != nil { Task { await beat() } }
                return Self.error(failure, limits: info?.limits)
            }
        }
        if error is LiveChatUnsent { return .offline }
        if case .network = error as? ServerSyncError { return .offline }
        return .server((error as? ServerSyncError).map { "\($0)" } ?? "unknown")
    }

    /// Worth trying again: no answer, or the server is having trouble.
    static func isTransient(_ error: any Error) -> Bool {
        if let failure = error as? LiveChatFailure { return failure.status >= 500 && failure.status != 501 }
        return error is LiveChatUnsent || (error as? ServerSyncError)?.isTransient ?? false
    }

    /// "Unknown", not "failed": the server may have done it. Not when the request never left, or the chat itself said no.
    static func isUnclear(_ error: any Error) -> Bool {
        if let failure = error as? LiveChatFailure { return failure.status == 408 || failure.status >= 500 && !["live_chat_disabled", "chat_key_unavailable"].contains(failure.code) }
        return error is ServerSyncError || error is CancellationError
    }

    /// The server heard it and said no, for a reason that signing in again or waiting doesn't change.
    static func isRefusal(_ error: any Error) -> Bool {
        guard let failure = error as? LiveChatFailure else { return false }
        return (400..<500).contains(failure.status) && failure.status != 401 && failure.status != 429 && !failure.code.isEmpty
    }

    /// The chat looked for this recording's room first, found none, and said no to making one. Any other no, the session's or a
    /// proxy's, doesn't say what became of an earlier request.
    static func provesNoRoom(_ error: any Error) -> Bool {
        guard let failure = error as? LiveChatFailure else { return false }
        return failure.status == 422 && !failure.code.isEmpty || failure.code == "recording_lease_held"
    }

    private static func error(_ f: LiveChatFailure, limits: LiveChatInfo.Limits?) -> LiveChatError {
        switch f.code {
        case "invalid_code": .invalidCode
        case "too_many_attempts", "too_many_messages": .tooManyAttempts(retryAfterMs: f.retryAfterMs)
        case "not_found": .accessLost
        case "host_cannot_leave": .hostCannotLeave
        case "room_exists": .roomExists
        case "room_frozen": .frozen
        case "claim_not_available": .takeoverGone
        case "cannot_host": .cannotHost
        case "mic_confirmation_required": .microphoneOff
        case "file_too_large": .fileTooLarge(maxBytes: limits?.maxFileBytes ?? 0)
        case "room_storage_full": .storageFull
        case "version_conflict": .versionConflict
        case "too_many_reactions": .tooManyReactions
        case "live_chat_disabled", "chat_key_unavailable": .unavailable
        default: .server(f.code.isEmpty ? "http_\(f.status)" : f.code)
        }
    }

    func sessionOver() {
        // signed in again within the minute, the recording doesn't even pause
        let host = recording == nil ? nil : hosting ?? orphan ?? recovery?.host
        close(.signedOut)
        hosting = nil; recovery = nil; autoPending = false
        orphan = host
        rooms = []; savedByMeeting = [:]
        wipeFiles()
        availability = .signedOut
        stopRunner()
    }

    /// The chat leaves this iPhone: messages, unsent ones, files and notifications.
    func close(_ reason: LiveChatClosed.Reason, savedItems: Int = 0) {
        guard let old = room else { return }
        room = nil
        if hosting?.roomId == old.id { hosting = nil }
        heart?.cancel(); heart = nil
        sending?.cancel(); sending = nil
        reading?.cancel(); reading = nil
        outbox = [:]; uploaded = [:]
        hostRequest = nil; declinedOffer = nil; heartFailing = false
        try? FileManager.default.removeItem(at: folder.appending(component: old.id))
        notifier.clear(roomId: old.id)
        closed = LiveChatClosed(reason: reason, roomId: old.id, title: old.title, savedItems: savedItems, needsCode: reason == .removed)
        updateRunner()
    }

    /// The server let this person go after a minute of silence. Whoever was invited can still join without the code.
    func droppedOut() async {
        guard let id = room?.id else { return }
        close(.connectionLost)
        guard let list = try? await client?.rooms() else { return }
        rooms = list
        if closed?.roomId == id { closed?.needsCode = !list.contains { $0.id == id } }
    }

    /// Taken out by the host: also what was saved from that room goes, and only the code leads back.
    func removed(from roomId: String) {
        rooms.removeAll { $0.id == roomId }
        forgetSaved(roomId: roomId)
        if recordingRoom == roomId { handedOver() }
        if room?.id == roomId { close(.removed) }
    }

    func wipeFiles() { try? FileManager.default.removeItem(at: folder) }

    func forgetSaved(roomId: String) {
        for (meeting, saved) in savedByMeeting where saved.items.contains(where: { $0.roomId == roomId }) || saved.rooms.contains(where: { $0.id == roomId }) {
            savedByMeeting[meeting] = LiveChatSaved(items: saved.items.filter { $0.roomId != roomId }, rooms: saved.rooms.filter { $0.id != roomId })
        }
        // files opened from its saved items may be among them
        try? FileManager.default.removeItem(at: folder.appending(path: "saved"))
    }

    func notify(_ kind: LiveChatNotice.Kind, roomId: String, title: String, person: String) {
        guard !foreground else { return }
        let notice = LiveChatNotice(kind: kind, roomId: roomId, title: title, person: person)
        let text = noticeText?(notice) ?? (title: title, body: kind == .mention ? "@ \(person)" : person)
        notifier.post(notice, title: text.title, body: text.body)
    }
}
