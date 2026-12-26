import Foundation
import Testing
@testable import YogurtKit

/// Time only moves when the test says so; sleeps end when it has moved far enough.
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var t = Date(timeIntervalSince1970: 1_798_034_400)
    private var up: TimeInterval = 1000
    private var waiting: [UUID: (until: TimeInterval, done: CheckedContinuation<Void, any Error>)] = [:]
    var now: Date { lock.withLock { t } }
    var uptime: TimeInterval { lock.withLock { up } }

    func sleep(_ d: Duration) async throws {
        let id = UUID(), until = uptime + d / .seconds(1)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { c in
                let over = lock.withLock { () -> Bool in
                    if Task.isCancelled || until <= up { return true }
                    waiting[id] = (until, c)
                    return false
                }
                if over { if Task.isCancelled { c.resume(throwing: CancellationError()) } else { c.resume() } }
            }
        } onCancel: { lock.withLock { waiting.removeValue(forKey: id) }?.done.resume(throwing: CancellationError()) }
    }

    /// The iPhone's clock is set by hand or by the network.
    func setClock(by s: TimeInterval) { lock.withLock { t += s } }
    /// Asleep: time goes on, timers don't until `advance`.
    func sleepThrough(_ s: TimeInterval) { lock.withLock { t += s; up += s } }

    func advance(_ s: TimeInterval) {
        let due = lock.withLock { () -> [CheckedContinuation<Void, any Error>] in
            t += s; up += s
            let ids = waiting.filter { $0.value.until <= up }.map(\.key)
            return ids.compactMap { waiting.removeValue(forKey: $0)?.done }
        }
        for c in due { c.resume() }
    }
}

@MainActor final class FakeRecorder: LiveChatRecorder {
    weak var chat: LiveChat?
    var canRecord = true
    var microphone = true
    var starts = true
    /// what happens while the microphone starts
    var starting: () async -> Void = {}
    var asked = 0
    var around: [LiveChatOccasion] = []
    var live: LiveChatRecording?
    var gap: DateInterval?
    var log: [String] = []

    func begin(_ id: String, isPrivate: Bool = false) {
        live = LiveChatRecording(id: id, title: "Meeting at 14:00", startedAt: Date(timeIntervalSince1970: 1_798_034_400), isPrivate: isPrivate)
        canRecord = false
        chat?.recordingStarted(live!)
    }
    func end() { live = nil; canRecord = true; chat?.recordingStopped() }
    func fail() { live = nil; canRecord = true; chat?.recordingFailed() }
    func pause(_ on: Bool) { live?.isPaused = on; chat?.recordingPaused(on) }

    func requestMicrophone() async -> Bool { asked += 1; return microphone }
    func occasions() async -> [LiveChatOccasion] { around }
    func startRecording(gap: DateInterval?) async -> String? {
        log.append("start"); self.gap = gap
        await starting()
        guard starts else { return nil }
        begin("taken-over")
        return "taken-over"
    }
    func pauseRecording(_ id: String) { guard live?.id == id else { return }; log.append("pause"); pause(true) }
    func resumeRecording(_ id: String) { guard live?.id == id else { return }; log.append("resume"); pause(false) }
    func stopRecording(_ id: String) async { guard live?.id == id else { return }; log.append("stop"); end() }
    func renameRecording(_ title: String) { log.append("rename \(title)") }
}

@MainActor final class FakeNotifier: LiveChatNotifier {
    var posted: [(LiveChatNotice, String, String)] = []
    var cleared: [String] = []
    func requestPermission() async -> Bool { true }
    func post(_ notice: LiveChatNotice, title: String, body: String) { posted.append((notice, title, body)) }
    func clear(roomId: String) { cleared.append(roomId) }
}

/// One iPhone of one person, on the shared fake server.
@MainActor final class Phone {
    let chat: LiveChat, recorder = FakeRecorder(), notes = FakeNotifier(), folder: URL, defaults: UserDefaults, user: String
    let account: ServerAccountState

    convenience init(_ server: FakeChatServer, _ user: String, clock: TestClock, enabled: Bool = true) async {
        let link = server.client(user)
        await self.init(user, email: server.people.first { $0.id == user }!.email, org: "org-1", at: URL(string: "https://mb.example.com")!, http: link, events: link, clock: clock, enabled: enabled)
    }

    init(_ user: String, email: String, org: String, at url: URL, http: any ServerHTTPTransport, events: any ServerEventTransport, clock: TestClock, enabled: Bool = true,
         settings: [String: Any] = [:]) async {
        self.user = user
        let id = UUID().uuidString
        folder = FileManager.default.temporaryDirectory.appending(path: "live-chat-test-\(id)")
        defaults = UserDefaults(suiteName: "live-chat-test-\(id)")!
        for (key, value) in settings { defaults.set(value, forKey: key) }
        defaults.set(enabled, forKey: LiveChat.betaKey)
        chat = LiveChat(recorder: recorder, notifier: notes, folder: folder, defaults: defaults, http: http, events: events,
                        now: { clock.now }, uptime: { clock.uptime }, sleep: { try await clock.sleep($0) })
        recorder.chat = chat
        account = ServerAccountState(baseURL: url, accessToken: "session:\(user)", email: email.uppercased(), orgId: org)
        await chat.setAccount(account)
        chat.setForeground(true)
        if enabled { await soon { self.chat.connection == .online } }
    }

    /// The process is gone and the app opened again: only its settings are left, in a store the old process can't write to any more.
    func relaunched(http: Plug, clock: TestClock, account other: ServerAccountState? = nil, user: String? = nil, enabled: Bool = true) async -> Phone {
        let account = other ?? account
        return await Phone(user ?? self.user, email: account.email!, org: account.orgId!, at: account.baseURL, http: http, events: http, clock: clock, enabled: enabled,
                           settings: defaults.dictionaryRepresentation().filter { $0.key.hasPrefix("liveChat") })
    }
}

@MainActor func soon(_ what: Comment? = nil, sourceLocation: SourceLocation = #_sourceLocation, _ check: () -> Bool) async {
    for _ in 0..<2000 {
        if check() { return }
        try? await Task.sleep(for: .milliseconds(1))
    }
    Issue.record(what ?? "didn't happen", sourceLocation: sourceLocation)
}

/// Lets everything already under way finish, to check that something did not happen.
@MainActor private func settle(_ n: Int = 30) async { for _ in 0..<n { try? await Task.sleep(for: .milliseconds(1)) } }

private let start = Date(timeIntervalSince1970: 1_798_034_400)
private func acme(_ emails: String...) -> LiveChatOccasion {
    LiveChatOccasion(title: "Acme GmbH", startsAt: start, endsAt: start.addingTimeInterval(3600), inviteeEmails: emails, isShared: true)
}

@MainActor @Suite struct LiveChatTests {
    let server = FakeChatServer(), clock = TestClock()

    private func phone(_ user: String, enabled: Bool = true) async -> Phone { await Phone(server, user, clock: clock, enabled: enabled) }

    /// Nico hosts with Max invited and joined.
    private func meeting() async throws -> (nico: Phone, max: Phone, room: FakeChatServer.Room) {
        let nico = await phone("u1"), max = await phone("u2")
        nico.recorder.around = [acme("max@team.example")]
        nico.recorder.begin("rec-1")
        await soon { nico.chat.room != nil && max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        await soon { nico.chat.room?.participants.count == 2 }
        // the timers are running before a test moves the clock
        await settle()
        return (nico, max, server.rooms[0])
    }

    // MARK: Off, private, invited

    @Test func offMakesNoRequestThroughAWholeRecording() async throws {
        let nico = await phone("u1", enabled: false)
        nico.recorder.around = [acme("max@team.example")]
        nico.recorder.begin("rec-1")
        nico.recorder.pause(true); nico.recorder.pause(false)
        await settle()
        #expect(nico.chat.availability == .off)
        #expect(!nico.chat.canHost)
        await #expect(throws: LiveChatError.unavailable) { try await nico.chat.showCode() }
        await #expect(throws: LiveChatError.unavailable) { try await nico.chat.join(code: "048213") }
        nico.recorder.end()
        nico.chat.setForeground(false); nico.chat.setForeground(true)
        clock.advance(120)
        await settle()
        #expect(server.calls.isEmpty)
        #expect(nico.defaults.string(forKey: "liveChatDeviceId") == nil)
    }

    @Test func betaIsOffByDefault() {
        let defaults = UserDefaults(suiteName: "live-chat-default-\(UUID().uuidString)")!
        #expect(!LiveChat(recorder: FakeRecorder(), notifier: FakeNotifier(), folder: .temporaryDirectory.appending(path: UUID().uuidString), defaults: defaults).isEnabled)
    }

    @Test func aRecordingWithoutTeammatesStaysOnTheIPhone() async throws {
        let nico = await phone("u1")
        for (i, around) in [[], [acme("kunde@acme.example")], [acme("nico@team.example")],
                            [acme("max@team.example"), LiveChatOccasion(title: "Other", startsAt: start, endsAt: nil, inviteeEmails: [])]].enumerated() {
            nico.recorder.around = around
            nico.recorder.begin("rec-\(i)")
            await soon { !nico.chat.autoPending }
            await settle()
            #expect(nico.chat.room == nil)
            #expect(nico.chat.canHost)
            nico.recorder.end()
        }
        // a thought spoken alone never opens one, whoever is invited around then
        nico.recorder.around = [acme("max@team.example")]
        nico.recorder.begin("idea", isPrivate: true)
        await settle()
        #expect(!server.calls.contains { $0.method == "POST" })
    }

    /// What the recording screen hides from a screen recording or mirroring: only a recording that has a chat.
    @Test func onlyARecordingWithAChatIsCovered() async throws {
        let off = await phone("u3", enabled: false)
        off.recorder.begin("off")
        #expect(!off.chat.coversRecording)

        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        #expect(!nico.chat.coversRecording)
        _ = try await nico.chat.showCode()
        #expect(nico.chat.coversRecording)
        // the server is out of reach for a minute: the chat closes, its recording waits
        server.setOffline("u1", true)
        for _ in 0..<14 { clock.advance(5); await settle(5) }
        await soon { nico.chat.holdsRecording }
        #expect(nico.chat.room == nil && nico.chat.coversRecording)
        nico.recorder.end()
        #expect(!nico.chat.coversRecording)
    }

    @Test func someoneElsesChatDoesNotCoverAnOwnRecording() async throws {
        let (nico, max, _) = try await meeting()
        max.recorder.begin("own")
        await settle()
        #expect(max.chat.room != nil && !max.chat.coversRecording)
        #expect(nico.chat.coversRecording)
        await nico.chat.setEnabled(false)
        #expect(!nico.chat.coversRecording)
    }

    @Test func invitedTeammatesOpenTheChatAndOnlyTheMinimumIsSent() async throws {
        let nico = await phone("u1")
        nico.recorder.around = [acme("max@team.example", "kunde@acme.example", "nico@team.example")]
        nico.recorder.begin("rec-1")
        await soon { nico.chat.room != nil }
        let call = try #require(server.calls("POST /v1/chat/rooms").first)
        #expect(Set(call.body.keys) == ["meetingId", "title", "deviceId", "inviteeUserIds", "withCode"])
        #expect(call.body["inviteeUserIds"] as? [String] == ["u2"])
        #expect(call.body["title"] as? String == "Acme GmbH")
        #expect(call.body["withCode"] as? Bool == false)
        // no address of anyone, anywhere
        #expect(!server.calls.contains { "\($0.path)\($0.query)\($0.body)".contains("example") })
        #expect(call.headers["X-MB-Org"] == "org-1")
        #expect(nico.chat.room?.isHostHere == true)
        #expect(nico.chat.room?.invite == nil)
    }

    @Test func theCodeOpensTheChatOnceAndIsTheHostsOnly() async throws {
        let nico = await phone("u1"), eva = await phone("u3")
        nico.recorder.begin("rec-1")
        async let first = nico.chat.showCode()
        async let second = nico.chat.showCode()
        let codes = try await [first, second]
        #expect(codes.allSatisfy { $0.code == "048213" } && server.rooms.count == 1)
        #expect(eva.chat.liveMeetings.isEmpty)
        try await eva.chat.join(scanned: codes[0].qrPayload)
        #expect(eva.chat.room?.title == "Meeting at 14:00")
        #expect(eva.chat.room?.invite == nil)
        #expect(eva.chat.room?.isHostHere == false)
        await #expect(throws: LiveChatError.notRecording) { try await eva.chat.showCode() }
        await #expect(throws: LiveChatError.invalidCode) { try await eva.chat.join(code: "12345") }
    }

    @Test func inviteesFoundWhileTheCodeWasShownAreStillInvited() async throws {
        let nico = await phone("u1")
        server.setOffline("u1", true)
        await soon { nico.chat.connection != .online }
        nico.recorder.around = [acme("max@team.example")]
        nico.recorder.begin("rec-1")
        await soon { nico.chat.autoPending }
        server.setOffline("u1", false)
        _ = try await nico.chat.showCode()
        await soon { self.server.rooms.first?.invited == ["u2"] && !nico.chat.autoPending }
        #expect(server.rooms.count == 1)
    }

    @Test func aWrongCodeSaysSo() async throws {
        let eva = await phone("u3")
        await #expect(throws: LiveChatError.invalidCode) { try await eva.chat.join(code: "111 111") }
        server.failNext("POST /v1/chat/join", 429, "too_many_attempts")
        await #expect(throws: LiveChatError.tooManyAttempts(retryAfterMs: nil)) { try await eva.chat.join(code: "111111") }
    }

    // MARK: Chat

    @Test func messagesReachEveryoneOnceAndJoinTimeHides() async throws {
        let (nico, max, _) = try await meeting()
        try nico.chat.send(LiveChatDraft(text: " Hallo @Max ", mentions: ["u2", "u3"]))
        #expect(nico.chat.room?.messages.last?.delivery == .sending)
        await soon { max.chat.room?.messages.count == 1 && nico.chat.room?.messages.last?.delivery == .sent }
        #expect(nico.chat.room?.messages.count == 1)
        #expect(nico.chat.room?.messages[0].isMine == true)
        #expect(max.chat.room?.messages[0].text == "Hallo @Max")
        #expect(max.chat.room?.messages[0].isMine == false)
        // Eva isn't in the chat, so she isn't mentioned
        #expect(max.chat.room?.messages[0].mentions == ["u2"])
        #expect(max.chat.room?.unread == LiveChatUnread(count: 1, mentions: 1))
        // on screen, not reading: counted, no notification
        #expect(max.notes.posted.isEmpty)

        let eva = await phone("u3")
        try await nico.chat.invite(["u3"])
        await soon { eva.chat.liveMeetings.count == 1 }
        #expect(eva.chat.room == nil)
        try await eva.chat.join(eva.chat.liveMeetings[0])
        #expect(eva.chat.room?.messages.isEmpty == true)
        try max.chat.send(LiveChatDraft(text: "Reply", replyToId: max.chat.room!.messages[0].id))
        await soon { eva.chat.room?.messages.count == 1 }
        #expect(eva.chat.room?.messages[0].replyTo?.available == false)
    }

    @Test func reactionsPinsNotesTasksAndDeletion() async throws {
        let (nico, max, _) = try await meeting()
        try nico.chat.send(LiveChatDraft(text: "Untergrenze 40k"))
        await soon { max.chat.room?.messages.count == 1 }
        let id = max.chat.room!.messages[0].id
        try await max.chat.react("👍", to: id)
        await soon { nico.chat.room?.messages[0].reactions.first?.userIds == ["u2"] }
        try await max.chat.react("👍", to: id)
        await soon { nico.chat.room?.messages[0].reactions.isEmpty == true }
        try await max.chat.pin(id)
        await soon { nico.chat.room?.messages[0].isPinned == true && nico.chat.room?.saved.count == 1 }
        try await max.chat.saveNote("intern")
        try await max.chat.createTask("Angebot", from: id, dueAt: start)
        await soon { nico.chat.room?.saved.map(\.kind) == ["pin", "note", "task"] }
        #expect(server.calls("/tasks").last?.body["dueAt"] as? String == "2026-12-23T14:00:00.000Z")
        try await max.chat.update(max.chat.room!.saved[2], LiveChatSavedEdit(done: true, dueAt: .some(nil)))
        #expect(max.chat.room?.saved[2].task?.done == true)
        #expect(server.calls.last { $0.method == "PATCH" }?.body["dueAt"] is NSNull)
        await #expect(throws: LiveChatError.versionConflict) { try await nico.chat.update(nico.chat.room!.saved[2], LiveChatSavedEdit(done: false)) }
        try await nico.chat.delete(id)
        await soon { max.chat.room?.messages.isEmpty == true }
    }

    @Test func readingClearsAndMentionsNotifyOnlyInTheBackground() async throws {
        let (nico, max, _) = try await meeting()
        max.chat.isReading = true
        try nico.chat.send(LiveChatDraft(text: "@Max geheim", mentions: ["u2"]))
        await soon { !self.server.calls("/read", user: "u2").isEmpty }
        #expect(max.chat.room?.unread == LiveChatUnread.none)
        #expect(max.notes.posted.isEmpty)
        max.chat.setForeground(false)
        try nico.chat.send(LiveChatDraft(text: "noch was"))
        try nico.chat.send(LiveChatDraft(text: "@Max streng geheim", mentions: ["u2"]))
        await soon { max.chat.room?.unread == LiveChatUnread(count: 2, mentions: 1) }
        // one, for the mention, without what was written
        #expect(max.notes.posted.count == 1)
        #expect(max.notes.posted[0].0.kind == .mention)
        #expect(!"\(max.notes.posted)".contains("geheim"))
        max.chat.setForeground(true)
        await soon { max.chat.room?.unread == LiveChatUnread.none }
    }

    @Test func filesAreCheckedSentAndWipedWithTheChat() async throws {
        let (nico, max, room) = try await meeting()
        #expect(throws: LiveChatError.fileTooLarge(maxBytes: 1000)) { try nico.chat.send(LiveChatDraft(files: [LiveChatFile(name: "a", mimeType: "x/y", data: Data(count: 1001))])) }
        #expect(throws: LiveChatError.emptyMessage) { try nico.chat.send(LiveChatDraft(text: " \n")) }
        #expect(throws: LiveChatError.textTooLong(max: 4000)) { try nico.chat.send(LiveChatDraft(text: String(repeating: "x", count: 4001))) }
        try nico.chat.send(LiveChatDraft(files: [LiveChatFile(name: "../Angebot ü.png", mimeType: "image/png", data: Data("bild".utf8))]))
        await soon { max.chat.room?.messages.count == 1 }
        let sent = try #require(server.calls("/attachments").first)
        #expect(sent.headers["X-MB-File-Name"] == "..%2FAngebot%20%C3%BC.png")
        #expect(sent.headers["Content-Type"] == "image/png")
        let url = try await max.chat.file(max.chat.room!.messages[0].attachments[0])
        #expect(try Data(contentsOf: url) == Data("bild".utf8))
        #expect(url.standardizedFileURL.path.hasPrefix(max.folder.standardizedFileURL.path))
        #expect(!url.lastPathComponent.contains("/"))
        server.timeOut("u2", in: room)
        await soon { max.chat.room == nil }
        #expect(!FileManager.default.fileExists(atPath: url.path))
    }

    @Test func aFailedMessageStaysForRetryAndIsNotSentTwice() async throws {
        let (nico, max, _) = try await meeting()
        server.failNext("/messages", 422, "reply_not_found")
        try nico.chat.send(LiveChatDraft(text: "eins"))
        await soon { nico.chat.room?.messages.last?.delivery == .failed(.server("reply_not_found")) }
        nico.chat.retry(nico.chat.room!.messages[0].id)
        await soon { max.chat.room?.messages.count == 1 && nico.chat.room?.messages.last?.delivery == .sent }
        #expect(nico.chat.room?.messages.count == 1)
        let ids = server.calls.filter { $0.method == "POST" && $0.path.hasSuffix("/messages") }.compactMap { $0.body["clientId"] as? String }
        #expect(ids.count == 2)
        #expect(Set(ids).count == 1)
    }

    @Test func aCutUploadAsksTheRoomWhy() async throws {
        let (nico, _, room) = try await meeting()
        server.failNext("/attachments", 0, "")
        server.failNext("GET /v1/chat/rooms/\(room.id)", 501, "live_chat_disabled")
        try nico.chat.send(LiveChatDraft(files: [LiveChatFile(name: "a.txt", mimeType: "text/plain", data: Data("x".utf8))]))
        await soon { nico.chat.room?.messages.last?.delivery == .failed(.unavailable) }
        #expect(server.calls("/attachments").count == 1)
    }

    // MARK: Leaving, removal, signing out, end

    @Test func leavingIsImmediateAndTheHostCannot() async throws {
        let (nico, max, room) = try await meeting()
        await #expect(throws: LiveChatError.hostCannotLeave) { try await nico.chat.leave() }
        try await max.chat.leave()
        #expect(max.chat.room == nil)
        #expect(max.chat.closed == nil)
        #expect(server.rooms.first === room)
        #expect(room.devices["u2"] == nil)
        // still invited: may come back, by a tap
        await soon { max.chat.liveMeetings.first?.isJoinedElsewhere == false }
        await settle()
        #expect(max.chat.room == nil)
    }

    @Test func removalClosesTheChatEverywhereAndOnlyTheCodeLeadsBack() async throws {
        let (nico, max, room) = try await meeting()
        let max2 = await phone("u2")
        #expect(max2.chat.liveMeetings.first?.isJoinedElsewhere == true)
        try await max2.chat.join(max2.chat.liveMeetings[0])
        _ = try await nico.chat.showCode()
        try nico.chat.send(LiveChatDraft(text: "vorher"))
        await soon { max2.chat.room?.messages.count == 1 && max.chat.room?.messages.count == 1 }
        try await max.chat.pin(max.chat.room!.messages[0].id)
        try await max2.chat.loadSaved(meetingId: "rec-1")
        #expect(max2.chat.savedByMeeting["rec-1"]?.items.count == 1)
        try await nico.chat.remove("u2")
        for p in [max, max2] {
            await soon { p.chat.room == nil && p.chat.closed?.reason == .removed }
            #expect(p.chat.closed?.needsCode == true)
            #expect(p.chat.liveMeetings.isEmpty)
        }
        #expect(max2.chat.savedByMeeting["rec-1"]?.items.isEmpty == true)
        #expect(room.devices["u2"] == nil)
        try await max.chat.join(code: "048 213")
        #expect(max.chat.room?.messages.isEmpty == true)
        #expect(max.chat.room?.saved.isEmpty == true)
        #expect(max2.chat.room == nil)
    }

    @Test func aDeviceThatMissedTheRemovalFindsOut() async throws {
        let (nico, max, _) = try await meeting()
        try nico.chat.send(LiveChatDraft(text: "vorher"))
        await soon { max.chat.room?.messages.count == 1 }
        server.setOffline("u2", true)
        try await nico.chat.remove("u2")
        server.setOffline("u2", false)
        await max.chat.beat()
        #expect(max.chat.room == nil)
        #expect(max.chat.closed?.reason == .removed)
    }

    @Test func stoppingEndsItForEveryone() async throws {
        let (nico, max, _) = try await meeting()
        nico.recorder.pause(true)
        await soon { max.chat.room?.isPaused == true }
        #expect(max.chat.room?.state == .active)
        nico.recorder.pause(false)
        await soon { max.chat.room?.isPaused == false }
        nico.recorder.end()
        #expect(nico.chat.room == nil)
        await soon { max.chat.room == nil && max.chat.closed?.reason == .ended && self.server.rooms.isEmpty }
        #expect(max.chat.liveMeetings.isEmpty)
        #expect(nico.chat.liveMeetings.isEmpty)
    }

    @Test func aStopWhileOfflineArrivesAfterARelaunch() async throws {
        let (nico, _, _) = try await meeting()
        server.setOffline("u1", true)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(server.rooms.count == 1)
        // the note about it names the room, nothing else
        let kept = String(decoding: try #require(nico.defaults.data(forKey: LiveChat.stopsKey)), as: UTF8.self)
        #expect(!kept.contains("Acme"))
        #expect(!kept.contains("session"))
        server.setOffline("u1", false)
        let link = server.client("u1")
        let again = LiveChat(recorder: FakeRecorder(), notifier: FakeNotifier(), folder: nico.folder, defaults: nico.defaults, http: link, events: link,
                             now: { [clock] in clock.now }, uptime: { [clock] in clock.uptime }, sleep: { [clock] in try await clock.sleep($0) })
        await again.setAccount(nico.account)
        again.setForeground(true)
        await soon { self.server.rooms.isEmpty }
        await soon { nico.defaults.data(forKey: LiveChat.stopsKey) == nil }
        #expect(again.room == nil)
    }

    @Test func turningOffOrSigningOutWipesEverything() async throws {
        let (nico, max, _) = try await meeting()
        try nico.chat.send(LiveChatDraft(text: "x"))
        await soon { max.chat.room?.messages.count == 1 }
        await max.chat.setEnabled(false)
        #expect(max.chat.room == nil)
        #expect(max.chat.rooms.isEmpty)
        #expect(max.chat.members.isEmpty)
        #expect(max.chat.availability == .off)
        #expect(server.rooms[0].devices["u2"] == nil)
        let before = server.calls.count
        for _ in 0..<4 { clock.advance(15); await settle() }
        #expect(!server.calls[before...].contains { $0.user == "u2" })
        await nico.chat.setAccount(nil)
        #expect(server.rooms.isEmpty)
        #expect(nico.chat.room == nil)
        #expect(nico.chat.availability == .signedOut)
        // the recording itself goes on
        #expect(nico.recorder.log.isEmpty)
        #expect(nico.recorder.live != nil)
    }

    @Test func anExpiredSessionClosesTheChat() async throws {
        let (_, max, _) = try await meeting()
        server.signOut("u2")
        await max.chat.beat()
        #expect(max.chat.room == nil)
        #expect(max.chat.closed?.reason == .signedOut)
        #expect(max.chat.availability == .signedOut)
    }

    @Test func aServerWithoutTheChatIsLeftAlone() async throws {
        server.chatOn = false
        let nico = await Phone(server, "u1", clock: clock, enabled: false)
        await nico.chat.setEnabled(true)
        await soon { nico.chat.availability == .unsupported }
        nico.recorder.around = [acme("max@team.example")]
        nico.recorder.begin("rec-1")
        await settle()
        #expect(!server.calls.contains { $0.path.hasPrefix("/v1/chat") || $0.path == "/v1/events" })
    }

    // MARK: Connection

    @Test func aShortDropCatchesUp() async throws {
        let (nico, max, _) = try await meeting()
        server.setOffline("u2", true)
        await soon { if case .reconnecting(.some) = max.chat.connection { true } else { false } }
        try nico.chat.send(LiveChatDraft(text: "verpasst"))
        await soon { nico.chat.room?.messages.last?.delivery == .sent }
        #expect(max.chat.room != nil)
        server.setOffline("u2", false)
        clock.advance(5)
        await soon { max.chat.connection == .online && max.chat.room?.messages.map(\.text) == ["verpasst"] }
        #expect(max.chat.room?.unread.count == 1)
    }

    @Test func aMinuteWithoutTheServerClosesTheChat() async throws {
        let (_, max, room) = try await meeting()
        server.setOffline("u2", true)
        for _ in 0..<11 { clock.advance(5); await settle() }
        #expect(max.chat.room != nil)
        for _ in 0..<3 { clock.advance(5); await settle() }
        #expect(max.chat.room == nil)
        #expect(max.chat.closed?.reason == .connectionLost)
        server.timeOut("u2", in: room)
        server.setOffline("u2", false)
        for _ in 0..<4 { clock.advance(15); await settle() }
        // back online: offered again, not joined by itself
        await soon { max.chat.liveMeetings.count == 1 }
        #expect(max.chat.room == nil)
    }

    @Test func heartbeatsCarryTheEpochOnlyFromTheHost() async throws {
        let (_, _, _) = try await meeting()
        clock.advance(15)
        await soon { self.server.calls("/heartbeat").count >= 2 }
        let beats = server.calls("/heartbeat")
        #expect(beats.filter { $0.user == "u1" }.allSatisfy { $0.body["hostEpoch"] as? Int == 1 })
        #expect(beats.filter { $0.user == "u2" }.allSatisfy { $0.body["hostEpoch"] == nil && $0.body["canHost"] as? Bool == true })
    }

    // MARK: Host changes

    @Test func takingOverNeedsATapAndTheMicrophone() async throws {
        let (nico, max, room) = try await meeting()
        server.setOffline("u1", true)
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover?.reason == .hostLost }
        await settle()
        // offered, not taken
        #expect(max.recorder.asked == 0)
        #expect(max.recorder.log.isEmpty)
        #expect(server.calls("/claim").isEmpty)
        try await max.chat.acceptTakeover()
        #expect(max.recorder.asked == 1)
        #expect(max.recorder.log == ["start"])
        #expect(max.chat.room?.isHostHere == true)
        #expect(max.chat.takeover == nil)
        #expect(max.recorder.gap?.duration == 60)
        #expect(max.chat.room?.recordingGap?.duration == 60)
        #expect(room.host == "u2")
        #expect(server.calls("/claim").count == 1)
        // it doesn't open a second room for the new recording
        await settle()
        #expect(server.rooms.count == 1)

        // the old host comes back: stops, keeps the recording, may join as a participant
        server.setOffline("u1", false)
        await nico.chat.beat()
        await soon { nico.recorder.log == ["pause", "stop"] }
        await soon { nico.chat.closed?.reason == .takenOver }
        #expect(nico.chat.room == nil)
        #expect(nico.chat.takeover == nil)
        #expect(nico.recorder.live == nil)
        #expect(!nico.chat.holdsRecording)
        await soon { nico.chat.liveMeetings.count == 1 }
        // its Stop must not end the new host's room
        #expect(server.rooms.count == 1)
        #expect(server.calls("/stop").isEmpty)
        clock.advance(2)
        await soon { nico.chat.connection == .online }
        try await nico.chat.join(nico.chat.liveMeetings[0])
        #expect(nico.chat.room?.isHostHere == false)
        #expect(nico.chat.room?.host.userId == "u2")
        try await nico.chat.requestHost()
        await soon { max.chat.hostRequest?.userId == "u1" }
        #expect(nico.recorder.asked == 0)
    }

    @Test func withoutTheMicrophoneTheOfferIsDeclined() async throws {
        let (_, max, room) = try await meeting()
        max.recorder.microphone = false
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        await #expect(throws: LiveChatError.microphoneOff) { try await max.chat.acceptTakeover() }
        #expect(server.calls("/claim").isEmpty)
        #expect(server.calls("/decline").count == 1)
        #expect(max.recorder.log.isEmpty)
    }

    @Test func aLostRaceDoesNotRecord() async throws {
        let (_, max, room) = try await meeting()
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        server.failNext("/claim", 409, "claim_not_available")
        await #expect(throws: LiveChatError.takeoverGone) { try await max.chat.acceptTakeover() }
        #expect(max.recorder.log.isEmpty)
        #expect(max.chat.room?.isHostHere == false)
    }

    @Test func frozenIsReadOnlyAndAnyoneMayTakeOver() async throws {
        let (_, max, room) = try await meeting()
        server.loseHost(room, offerTo: nil)
        await soon { max.chat.room?.state == .frozen }
        #expect(throws: LiveChatError.frozen) { try max.chat.send(LiveChatDraft(text: "x")) }
        #expect(max.chat.takeover?.reason == .frozen)
        server.endRoom(room, reason: "host_timeout")
        await soon { max.chat.room == nil && max.chat.closed?.reason == .ended && max.chat.takeover == nil }
    }

    @Test func aHostAloneThatWasGoneTooLongPausesUntilResumed() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        let room = server.rooms[0]
        nico.chat.setForeground(false)
        server.loseHost(room, offerTo: nil)
        await nico.chat.beat()
        await soon { nico.chat.takeover != nil }
        #expect(nico.recorder.log == ["pause"])
        #expect(nico.chat.recordingHold == .nobodyRecords(until: nil))
        // the audio is kept, the microphone is off, and nothing goes on by itself
        #expect(nico.recorder.live?.isPaused == true)
        #expect(nico.chat.holdsRecording)
        #expect(nico.chat.takeover?.reason == .resume)
        #expect(nico.notes.posted.map(\.0.kind) == [.resume])
        nico.chat.setForeground(true)
        nico.recorder.pause(false)
        await settle()
        #expect(server.calls("/claim").isEmpty)
        #expect(nico.chat.holdsRecording)
        nico.recorder.pause(true)
        // the claim's event can arrive before its answer
        server.beforeAnswer = { if $0.path.hasSuffix("/claim") { Thread.sleep(forTimeInterval: 0.05) } }
        try await nico.chat.acceptTakeover()
        await settle()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(nico.recorder.live?.isPaused == false)
        #expect(!nico.chat.holdsRecording)
        #expect(nico.chat.room?.isHostHere == true)
        #expect(room.epoch == 2)
        #expect(room.host == "u1")
        await nico.chat.beat()
        #expect(server.calls("/heartbeat").last?.body["hostEpoch"] as? Int == 2)
    }

    @Test func aSuccessorEndsThePausedRecording() async throws {
        let (nico, max, room) = try await meeting()
        server.loseHost(room, offerTo: "u2")
        await nico.chat.beat()
        await soon { nico.recorder.log == ["pause"] }
        try await max.chat.acceptTakeover()
        await soon { nico.recorder.log == ["pause", "stop"] }
        #expect(!nico.chat.holdsRecording)
        #expect(nico.chat.recordingHold == nil)
        #expect(nico.chat.closed?.reason == .takenOver)
        #expect(server.rooms.count == 1)
        #expect(server.calls("/stop").isEmpty)
    }

    @Test func aClosedRoomKeepsThePausedRecordingAsAMeeting() async throws {
        let (nico, room) = try await alone()
        server.loseHost(room, offerTo: nil)
        await nico.chat.beat()
        // the server said that nobody records; that it closed comes as an event
        await soon { nico.chat.recordingHold == .nobodyRecords(until: nil) }
        server.endRoom(room, reason: "host_timeout")
        await soon { nico.recorder.log == ["pause", "stop"] }
        #expect(!nico.chat.holdsRecording)
        #expect(nico.chat.closed?.reason == .ended)
        #expect(nico.recorder.live == nil)
    }

    @Test func aRoomThatIsGoneEndsItsRecordingAtOnce() async throws {
        let (nico, _) = try await alone()
        server.failNext("/heartbeat", 404, "not_found")
        await nico.chat.beat()
        await soon { nico.recorder.log == ["stop"] }
        #expect(nico.chat.room == nil)
        #expect(nico.chat.closed?.reason == .ended)
    }

    @Test func onlyTheChatsOwn404EndsTheRecording() async throws {
        let (nico, _) = try await alone()
        server.failNext("/heartbeat", 404, "")
        await nico.chat.beat()
        await settle()
        #expect(nico.recorder.log.isEmpty)
        #expect(nico.chat.room != nil)
        // any host call finds out that the room is gone
        server.failNext("/host/transfer", 404, "not_found")
        server.failNext("/heartbeat", 404, "not_found")
        await #expect(throws: LiveChatError.accessLost) { try await nico.chat.transferHost(to: "u2") }
        await soon { nico.recorder.log == ["stop"] }
    }

    // MARK: A minute without the server

    /// Nico records with the code shown and nobody else there.
    private func alone() async throws -> (Phone, FakeChatServer.Room) {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        await settle()
        return (nico, server.rooms[0])
    }

    @Test func offlineTheMicrophoneGoesOffAMinuteAfterTheLastHeartbeatWasSent() async throws {
        let (nico, room) = try await alone()
        nico.chat.setForeground(false)
        clock.advance(15)
        await soon { self.server.calls("/heartbeat").count == 1 }
        await settle()
        server.setOffline("u1", true)
        for _ in 0..<59 { clock.advance(1); await settle(5) }
        #expect(nico.recorder.log.isEmpty)
        #expect(!nico.chat.holdsRecording)
        clock.advance(1)
        await soon { nico.recorder.log == ["pause"] }
        #expect(nico.chat.recordingHold == .noConnection)
        #expect(nico.chat.closed?.reason == .connectionLost)
        #expect(nico.recorder.live?.isPaused == true)
        #expect(nico.notes.posted.map(\.0.kind) == [.resume])
        // a tap without the server changes nothing
        await #expect(throws: LiveChatError.offline) { try await nico.chat.acceptTakeover() }
        #expect(nico.recorder.log == ["pause"])
        #expect(nico.chat.recordingHold == .noConnection)

        // back, and still the host: the chat is there again, the microphone waits for a tap
        server.setOffline("u1", false)
        clock.advance(15)
        await soon { nico.chat.recordingHold == .ready }
        for _ in 0..<10 { clock.advance(15); await settle() }
        #expect(nico.recorder.log == ["pause"])
        #expect(nico.chat.room?.isHostHere == true)
        #expect(nico.chat.takeover?.reason == .resume)
        #expect(nico.notes.posted.count == 1)
        #expect(room.paused)
        let beats = server.calls("/heartbeat").count
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(nico.chat.recordingHold == nil)
        #expect(!nico.chat.holdsRecording)
        // asked after the tap, and no claim: the role was never lost
        #expect(server.calls("/heartbeat").count > beats)
        #expect(server.calls("/claim").isEmpty)
        #expect(room.epoch == 1)
        await soon { !room.paused }
    }

    @Test func untilTheFirstHeartbeatTheMinuteCountsFromTheRequestThatOpenedTheRoom() async throws {
        let nico = await phone("u1")
        // the answer takes 12 seconds
        server.beforeAnswer = { [clock] in if $0.method == "POST" && $0.path == "/v1/chat/rooms" { clock.sleepThrough(12) } }
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        server.beforeAnswer = nil
        server.setOffline("u1", true)
        clock.advance(47); await settle()
        #expect(nico.recorder.log.isEmpty)
        clock.advance(1)
        await soon { nico.recorder.log == ["pause"] }
    }

    @Test func anAnswerThatComesTooLateDoesNotCount() async throws {
        let (nico, _) = try await alone()
        server.beforeAnswer = { [clock] in if $0.path.hasSuffix("/heartbeat") { clock.sleepThrough(61) } }
        await nico.chat.beat()
        #expect(nico.recorder.log == ["pause"])
        #expect(nico.chat.holdsRecording)
        // nor for the tap
        await soon { nico.chat.recordingHold == .ready }
        await #expect(throws: LiveChatError.offline) { try await nico.chat.acceptTakeover() }
        #expect(nico.recorder.log == ["pause"])
        #expect(nico.chat.holdsRecording)
    }

    @Test func settingTheClockNeitherExtendsNorEndsTheMinute() async throws {
        let (nico, _) = try await alone()
        server.setOffline("u1", true)
        clock.setClock(by: 3600)
        #expect(!nico.chat.holdsRecording)
        // heartbeats fail under the wrong time
        for _ in 0..<11 { clock.advance(5); await settle(5) }
        #expect(nico.recorder.log.isEmpty)
        clock.setClock(by: -7200)
        clock.advance(5)
        await soon { nico.recorder.log == ["pause"] }
    }

    @Test func wakingUpAfterTheMinuteHoldsBeforeAnyTimerFires() async throws {
        let (nico, _) = try await alone()
        // a call pauses it, the iPhone sleeps, the call ends
        nico.recorder.pause(true)
        await settle()
        server.setOffline("u1", true)
        clock.sleepThrough(300)
        #expect(nico.chat.holdsRecording)
        nico.chat.setForeground(true)
        #expect(nico.chat.recordingHold == .noConnection)
        #expect(nico.recorder.log == ["pause"])
    }

    @Test func aHangingHeartbeatDoesNotPutOffTheMinute() async throws {
        let (nico, _) = try await alone()
        server.hang("u1", true)
        clock.advance(15); await settle()
        clock.advance(45)
        await soon { nico.recorder.log == ["pause"] }
        server.hang("u1", false)
    }

    @Test func offlineWhileSomeoneTookOverTheRecordingIsKeptAndClosed() async throws {
        let (nico, max, room) = try await meeting()
        server.setOffline("u1", true)
        for _ in 0..<60 { clock.advance(1); await settle(3) }
        await soon { nico.recorder.log == ["pause"] }
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        server.setOffline("u1", false)
        clock.advance(15)
        await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver }
        #expect(!nico.chat.holdsRecording)
        #expect(server.calls("/claim", user: "u1").isEmpty)
        #expect(server.calls("/stop").isEmpty)
    }

    @Test func withoutTheMicrophoneOwnRecordingStaysPaused() async throws {
        let (nico, room) = try await alone()
        server.loseHost(room, offerTo: nil)
        await nico.chat.beat()
        await soon { nico.chat.takeover?.reason == .resume }
        nico.recorder.microphone = false
        await #expect(throws: LiveChatError.microphoneOff) { try await nico.chat.acceptTakeover() }
        #expect(server.calls("/claim").isEmpty)
        #expect(nico.chat.holdsRecording)
        #expect(nico.recorder.log == ["pause"])
        await nico.chat.declineTakeover()
        #expect(nico.chat.takeover == nil)
        #expect(nico.chat.holdsRecording)
    }

    @Test func recordingsWithoutARoomAreNeverPaused() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.setOffline("u1", true)
        for _ in 0..<20 { clock.advance(15); await settle(5) }
        #expect(nico.recorder.log.isEmpty)
        #expect(!nico.chat.holdsRecording)
    }

    @Test func signingInAgainWithinTheMinuteKeepsTheMicrophoneOn() async throws {
        let (nico, _) = try await alone()
        server.signOut("u1")
        await nico.chat.beat()
        #expect(nico.chat.closed?.reason == .signedOut)
        #expect(nico.recorder.log.isEmpty)
        #expect(!nico.chat.holdsRecording)
        server.signIn("u1")
        var again = nico.account
        again.accessToken = "session:u1#2"
        await nico.chat.setAccount(again)
        await soon { nico.chat.room?.isHostHere == true }
        #expect(nico.recorder.log.isEmpty)
        // and without it, the minute counts all the same
        server.signOut("u1")
        await nico.chat.beat()
        for _ in 0..<12 { clock.advance(5); await settle(3) }
        await soon { nico.recorder.log == ["pause"] }
        #expect(nico.chat.holdsRecording)
        await soon { nico.chat.recordingHold == .signedOut }
        await #expect(throws: LiveChatError.signedOut) { try await nico.chat.acceptTakeover() }
    }

    // MARK: Off or signed out while recording

    enum Goodbye: CaseIterable { case off, signedOut, otherTeam }
    private func part(_ phone: Phone, _ how: Goodbye) async {
        switch how {
        case .off: await phone.chat.setEnabled(false)
        case .signedOut: await phone.chat.setAccount(nil)
        case .otherTeam:
            var other = phone.account
            other.orgId = "org-2"
            await phone.chat.setAccount(other)
        }
    }
    /// The iPhone's own clock, one second at a time.
    private func seconds(_ n: Int) async { for _ in 0..<n { clock.advance(1); await settle(2) } }

    @Test(arguments: Goodbye.allCases) func theRecordingOutlivesItsRoomOnlyWhenTheServerEndedIt(_ how: Goodbye) async throws {
        let (nico, max, _) = try await meeting()
        await part(nico, how)
        #expect(server.rooms.isEmpty)
        await soon { max.chat.closed?.reason == .ended }
        await seconds(130)
        #expect(nico.recorder.log.isEmpty)
        #expect(nico.recorder.live?.id == "rec-1")
        #expect(!nico.chat.holdsRecording)
        #expect(max.chat.takeover == nil)
    }

    @Test(arguments: Goodbye.allCases) func unheardTheRecordingIsSavedBeforeAnyoneElseCanHaveIt(_ how: Goodbye) async throws {
        let (nico, max, room) = try await meeting()
        server.setOffline("u1", true)
        await seconds(20)
        await part(nico, how)
        #expect(nico.chat.room == nil)
        await seconds(39)
        #expect(nico.recorder.log.isEmpty)
        #expect(nico.recorder.live != nil)
        await seconds(1)
        await soon { nico.recorder.log == ["stop"] }
        #expect(nico.recorder.live == nil)
        // the server's minute ends later than the iPhone's
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        server.setOffline("u1", false)
        await seconds(30)
        #expect(nico.recorder.log == ["stop"])
        #expect(max.recorder.live != nil)
    }

    @Test func aStopWithoutAnAnswerDoesNotPutOffTheMinute() async throws {
        let (nico, _, _) = try await meeting()
        server.hang("u1", true)
        let off = Task { await nico.chat.setEnabled(false) }
        await soon { !nico.chat.isEnabled && nico.chat.room == nil }
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        #expect(!nico.chat.holdsRecording)
        // asleep past the end: a call that ends meanwhile must not switch the microphone on
        clock.sleepThrough(1)
        #expect(nico.chat.holdsRecording)
        nico.chat.setForeground(true)
        await soon { nico.recorder.log == ["stop"] }
        server.hang("u1", false)
        await off.value
        await settle()
        #expect(nico.recorder.log == ["stop"])
        #expect(!nico.chat.holdsRecording)
    }

    @Test func offAfterSomeoneTookOverSavesTheRecordingAtOnce() async throws {
        let (nico, max, room) = try await meeting()
        // the takeover never reached this iPhone
        server.setOffline("u1", true)
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        server.setOffline("u1", false)
        await nico.chat.setEnabled(false)
        await soon { nico.recorder.log == ["stop"] }
        #expect(server.rooms.count == 1)
        #expect(max.recorder.live != nil)
        #expect(max.chat.room?.isHostHere == true)
    }

    @Test func offAfterTheSessionExpiredKeepsTheMinute() async throws {
        let (nico, _, _) = try await meeting()
        server.signOut("u1")
        await nico.chat.beat()
        await seconds(20)
        await nico.chat.setEnabled(false)
        #expect(nico.recorder.log.isEmpty)
        await seconds(40)
        await soon { nico.recorder.log == ["stop"] }
    }

    @Test func askingForTheCodeAfterTheSessionExpiredDoesNotExtendTheMinute() async throws {
        let (nico, _, _) = try await meeting()
        server.signOut("u1")
        await nico.chat.beat()
        await seconds(30)
        await #expect(throws: LiveChatError.self) { try await nico.chat.showCode() }
        await seconds(30)
        await soon { nico.recorder.log == ["pause"] }
    }

    @Test func offWhileTheRoomIsBeingMadeEndsThatRoomToo() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        server.hang("u1", true)
        let code = Task { try? await nico.chat.showCode() }
        await soon { nico.chat.opening != nil }
        let off = Task { await nico.chat.setEnabled(false) }
        await soon { !nico.chat.isEnabled }
        server.hang("u1", false)
        await off.value
        _ = await code.value
        #expect(server.calls("POST /v1/chat/rooms").count == 1)
        #expect(server.rooms.isEmpty)
        await seconds(70)
        #expect(nico.recorder.log.isEmpty)
        #expect(nico.recorder.live != nil)
    }

    @Test func offWhileTheRoomIsBeingMadeAndNoAnswerSavesTheRecording() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.hang("u1", true)
        let code = Task { try? await nico.chat.showCode() }
        await soon { nico.chat.opening != nil }
        await settle()
        let off = Task { await nico.chat.setEnabled(false) }
        await soon { !nico.chat.isEnabled }
        await seconds(60)
        await soon { nico.recorder.log == ["stop"] }
        server.hang("u1", false)
        await off.value
        _ = await code.value
        #expect(server.rooms.isEmpty)
    }

    @Test func offLeavesOtherRecordingsAlone() async throws {
        // never had a room
        let eva = await phone("u3")
        eva.recorder.begin("own")
        await soon { !eva.chat.autoPending }
        server.setOffline("u3", true)
        await eva.chat.setEnabled(false)
        // the room's recording was stopped by hand, and another one began before the minute was over
        let (nico, _, _) = try await meeting()
        server.setOffline("u1", true)
        await nico.chat.setEnabled(false)
        nico.recorder.end()
        nico.recorder.begin("rec-2")
        // a participant's own recording is not the room's
        let max = await phone("u2")
        nico.recorder.around = []
        max.recorder.begin("private", isPrivate: true)
        server.setOffline("u2", true)
        await max.chat.setEnabled(false)
        await seconds(130)
        #expect(eva.recorder.log.isEmpty && eva.recorder.live?.id == "own")
        #expect(nico.recorder.log.isEmpty && nico.recorder.live?.id == "rec-2")
        #expect(max.recorder.log.isEmpty && max.recorder.live?.id == "private")
    }

    @Test func onAgainDoesNotSaveTheOldMinuteFromEnding() async throws {
        let (nico, _, room) = try await meeting()
        server.setOffline("u1", true)
        await nico.chat.setEnabled(false)
        server.setOffline("u1", false)
        await nico.chat.setEnabled(true)
        await soon { nico.chat.connection == .online }
        #expect(!nico.chat.canHost)
        await #expect(throws: LiveChatError.busy) { try await nico.chat.showCode() }
        #expect(room.epoch == 1)
        await seconds(60)
        await soon { nico.recorder.log == ["stop"] }
        // the next one is as free as ever
        nico.recorder.around = []
        nico.recorder.begin("rec-2")
        #expect(nico.chat.canHost)
    }

    enum Second: CaseIterable { case offThenSignedOut, signedOutThenBack, backWhileTheStopHangs }
    @Test(arguments: Second.allCases) func aSecondGoodbyeKeepsTheMinute(_ how: Second) async throws {
        let (nico, _, _) = try await meeting()
        var first: Task<Void, Never>?
        switch how {
        case .offThenSignedOut:
            server.setOffline("u1", true)
            await nico.chat.setEnabled(false)
            await nico.chat.setAccount(nil)
        case .signedOutThenBack:
            server.setOffline("u1", true)
            await nico.chat.setAccount(nil)
            server.setOffline("u1", false)
            await nico.chat.setAccount(nico.account)
        case .backWhileTheStopHangs:
            server.hang("u1", true)
            first = Task { await nico.chat.setAccount(nil) }
            await soon { nico.chat.room == nil }
            await nico.chat.setAccount(nico.account)
        }
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon { nico.recorder.log == ["stop"] }
        server.hang("u1", false)
        await first?.value
        await settle()
        #expect(server.calls("POST /v1/chat/rooms").count == 1)
        #expect(nico.recorder.log == ["stop"])
    }

    @Test func offIsSilentWhateverWasGoingOn() async throws {
        let (nico, max, _) = try await meeting()
        // a stop that never arrived, a leave being tried again, a message on its way
        server.setOffline("u1", true)
        nico.recorder.end()
        await nico.chat.stopsSent()
        server.setOffline("u1", false)
        try max.chat.send(LiveChatDraft(text: "x"))
        server.failNext("/leave", 503, "")
        let leaving = Task { try? await max.chat.leave() }
        await soon { self.server.calls("/leave").count == 1 }
        await nico.chat.setEnabled(false)
        await max.chat.setEnabled(false)
        let before = server.calls.count
        for p in [nico, max] { p.chat.setForeground(false); p.chat.setForeground(true) }
        nico.recorder.around = [acme("max@team.example")]
        nico.recorder.begin("rec-2")
        for _ in 0..<20 { clock.advance(15); await settle(5) }
        nico.recorder.end()
        await leaving.value
        await settle()
        #expect(server.calls[before...].map(\.path) == [])
        #expect(nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
    }

    // MARK: Answers and events that get lost

    @Test func aTakeoverWhoseAnswerWasLostRecordsAllTheSame() async throws {
        let (_, max, room) = try await meeting()
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        server.loseAnswer("/host/claim")
        try await max.chat.acceptTakeover()
        #expect(max.recorder.log == ["start"])
        #expect(max.chat.room?.isHostHere == true)
        #expect(max.recorder.gap?.start == start)
        #expect(server.calls("/host/claim").count == 1)
        clock.advance(15)
        await soon { self.server.calls("/heartbeat", user: "u2").last?.body["hostEpoch"] as? Int == 2 }
    }

    @Test func aHostWithoutARecordingLetsTheRoleGo() async throws {
        let (_, max, room) = try await meeting()
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        server.loseAnswer("/host/claim", offline: true)
        let tap = Task { try await max.chat.acceptTakeover() }
        for _ in 0..<6 { await settle(5); clock.advance(1) }
        await #expect(throws: LiveChatError.offline) { try await tap.value }
        #expect(max.recorder.log.isEmpty)
        #expect(room.hostDevice == max.chat.client?.deviceId)
        server.setOffline("u2", false)
        let beats = server.calls("/heartbeat", user: "u2").count
        for _ in 0..<8 { clock.advance(5); await settle(5) }
        await soon { max.chat.closed?.reason == .recordingFailed }
        for _ in 0..<8 { clock.advance(15); await settle(5) }
        // each heartbeat would keep a host alive that records nothing
        #expect(server.calls("/heartbeat", user: "u2").count <= beats + 1)
        #expect(max.recorder.log.isEmpty)
        #expect(server.calls("/stop").isEmpty)
    }

    @Test func takingBackTheOwnRecordingSurvivesALostAnswer() async throws {
        for offline in [false, true] {
            let nico = await phone("u1")
            nico.recorder.begin("rec-\(offline)")
            _ = try await nico.chat.showCode()
            await settle()
            let room = server.rooms.last!
            server.loseHost(room, offerTo: nil)
            await nico.chat.beat()
            await soon { nico.chat.takeover?.reason == .resume }
            server.loseAnswer("/host/claim", offline: offline)
            let tap = Task { try await nico.chat.acceptTakeover() }
            for _ in 0..<6 { await settle(5); clock.advance(1) }
            if offline {
                await #expect(throws: LiveChatError.offline) { try await tap.value }
                #expect(nico.recorder.log == ["pause"])
                server.setOffline("u1", false)
                for _ in 0..<4 { clock.advance(5); await settle() }
                // it has the role, and still waits for a tap
                await soon { nico.chat.recordingHold == .ready }
                #expect(nico.recorder.log == ["pause"])
                try await nico.chat.acceptTakeover()
            } else { try await tap.value }
            #expect(nico.recorder.log == ["pause", "resume"])
            #expect(room.epoch == 2)
            nico.recorder.end()
            await nico.chat.stopsSent()
        }
    }

    @Test func aMissedEventIsMadeUpForEvenWhenALaterOneArrives() async throws {
        let (nico, max, _) = try await meeting()
        server.deafen("u2", true)
        try nico.chat.send(LiveChatDraft(text: "missed"))
        await soon { nico.chat.room?.sent.count == 1 }
        try await nico.chat.rename("Missed too")
        _ = try await nico.chat.saveNote("and this")
        server.deafen("u2", false)
        try nico.chat.send(LiveChatDraft(text: "heard"))
        await soon { max.chat.room?.messages.map(\.text) == ["heard"] }
        clock.advance(15)
        await soon { max.chat.room?.messages.map(\.text) == ["missed", "heard"] && max.chat.room?.title == "Missed too" && max.chat.room?.saved.count == 1 }
        // and with nothing missed, nothing is read again
        await settle()
        let reads = server.calls("/messages", user: "u2").filter { $0.method == "GET" }.count
        try nico.chat.send(LiveChatDraft(text: "third"))
        await soon { max.chat.room?.messages.count == 3 }
        clock.advance(15); await settle()
        #expect(server.calls("/messages", user: "u2").filter { $0.method == "GET" }.count == reads)
    }

    @Test func aPrivateMeetingIsSharedOnlyByATap() async throws {
        let nico = await phone("u1"), max = await phone("u2")
        nico.recorder.around = [LiveChatOccasion(title: "Kündigung", startsAt: start, endsAt: nil, inviteeEmails: ["max@team.example"])]
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        await settle()
        #expect(server.calls("POST /v1/chat/rooms").isEmpty)
        // the code brings in who has it, and nobody else learns of the meeting
        _ = try await nico.chat.showCode()
        await settle()
        #expect(server.rooms[0].invited.isEmpty)
        #expect(max.chat.liveMeetings.isEmpty)
        #expect(!server.calls.contains { "\($0.body)".contains("Kündigung") })
        try await nico.chat.invite(["u2"])
        await soon { max.chat.liveMeetings.count == 1 }
        #expect(!server.calls.contains { "\($0.body)".contains("Kündigung") })
    }

    @Test func aNewRecordingIsNotTouchedByTheOldRoom() async throws {
        let (nico, max, room) = try await meeting()
        server.loseHost(room, offerTo: "u2")
        await nico.chat.beat()
        await soon { nico.recorder.log == ["pause"] }
        nico.recorder.end()
        nico.recorder.around = []
        nico.recorder.begin("rec-2")
        try await max.chat.acceptTakeover()
        await settle()
        #expect(nico.recorder.log == ["pause"])
        #expect(nico.recorder.live?.id == "rec-2")
    }

    @Test func handingOverOnPurpose() async throws {
        let (nico, max, _) = try await meeting()
        server.failNext("/transfer", 422, "cannot_host")
        await #expect(throws: LiveChatError.cannotHost) { try await nico.chat.transferHost(to: "u2") }
        #expect(nico.chat.room?.isHostHere == true)
        #expect(nico.recorder.live != nil)
        #expect(nico.recorder.log.isEmpty)
        try await nico.chat.transferHost(to: "u2")
        await soon { max.chat.takeover?.reason == .transfer }
        #expect(nico.recorder.live != nil)
        try await max.chat.acceptTakeover()
        await soon { nico.recorder.log == ["stop"] }
        #expect(nico.chat.room?.isHostHere == false)
        #expect(nico.chat.room?.host.userId == "u2")
        #expect(max.chat.room?.recordingGap == nil)
        #expect(server.rooms.count == 1)
    }

    @Test func aBrokenRecorderFallsSilentInsteadOfEndingTheChat() async throws {
        let (nico, max, room) = try await meeting()
        nico.recorder.fail()
        #expect(nico.chat.room == nil)
        #expect(nico.chat.closed?.reason == .recordingFailed)
        let before = server.calls("/heartbeat", user: "u1").count
        clock.advance(15)
        await settle()
        #expect(server.calls("/heartbeat", user: "u1").count == before)
        #expect(server.calls("/stop").isEmpty)
        // it can't hold on to the role by joining again
        await soon { nico.chat.liveMeetings.count == 1 }
        await #expect(throws: LiveChatError.busy) { try await nico.chat.join(nico.chat.liveMeetings[0]) }
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
    }

    @Test func whenTheTakeoverCannotRecordTheRoleIsLetGo() async throws {
        let (_, max, room) = try await meeting()
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        max.recorder.starts = false
        await #expect(throws: LiveChatError.microphoneOff) { try await max.chat.acceptTakeover() }
        #expect(max.chat.room?.isHostHere != true)
        #expect(max.chat.hosting == nil)
    }

    @Test func renameReachesEveryoneAndTheRecording() async throws {
        let (nico, max, _) = try await meeting()
        await #expect(throws: LiveChatError.notRecording) { try await max.chat.rename("x") }
        try await nico.chat.rename("  Preisrunde ")
        await soon { max.chat.room?.title == "Preisrunde" && max.chat.liveMeetings.first?.title == "Preisrunde" }
        #expect(nico.recorder.log == ["rename Preisrunde"])
    }

    // MARK: Calendar

    @Test func aCalendarRowIsLiveOnlyForTheSameOccurrence() async throws {
        let (_, max, room) = try await meeting()
        func row(_ id: String, _ title: String) -> UpcomingItem { .calendar(PhoneCalendarEvent(id: id, title: title, startsAt: start, endsAt: start)) }
        #expect(max.chat.liveMeeting(for: row("abc@1798034400", "Acme GmbH")) == nil)
        room.occurrence = ["icalUid": "abc", "recurrenceStartUtc": "2026-12-23T14:00:00.000Z"]
        await max.chat.beat()
        max.chat.setForeground(false); max.chat.setForeground(true)
        await soon { max.chat.liveMeeting(for: row("abc@1798034400", "Other name")) != nil }
        #expect(max.chat.liveMeeting(for: row("abc@1798038000", "Acme GmbH")) == nil)
    }

    // MARK: Nothing of it in the rest of the app

    @Test func chatNeverReachesTheStore() async throws {
        let url = FileManager.default.temporaryDirectory.appending(path: "chat-store-\(UUID().uuidString).sqlite")
        let store = try Store(url: url)
        let (nico, max, _) = try await meeting()
        try nico.chat.send(LiveChatDraft(text: "Untergrenzwort"))
        await soon { max.chat.room?.messages.count == 1 }
        try await max.chat.createTask("Untergrenzwort")
        #expect(store.meetings().isEmpty)
        #expect(store.openTasks().isEmpty)
        #expect(!"\(max.defaults.dictionaryRepresentation())".contains("Untergrenzwort"))
        #expect(!FileManager.default.fileExists(atPath: max.folder.path))
    }
}

@Suite struct TakeoverTranscriptTests {
    @Test func theGapStaysALineOfItsOwn() {
        var t = LiveTranscript()
        t.begin(with: "… 14:20 – 14:21 …")
        t.update("Weiter geht es", startMs: 200, endMs: 900, isFinal: true)
        #expect(t.settled.map(\.text) == ["… 14:20 – 14:21 …", "Weiter geht es"])
    }

    @Test func aNameGivenInTheChatIsKept() throws {
        var p = RecordingInProgress(id: "r", startedAt: .now, audioFile: "r.m4a")
        #expect(p.recording(in: .temporaryDirectory, title: "Meeting at 14:00", durationMs: 1).titleSource == .default)
        p.title = "Preisrunde"
        let again = try JSONDecoder().decode(RecordingInProgress.self, from: JSONEncoder().encode(p))
        let rec = again.recording(in: .temporaryDirectory, title: "Meeting at 14:00", durationMs: 1)
        #expect(rec.title == "Preisrunde")
        #expect(rec.titleSource == .typed)
    }
}
