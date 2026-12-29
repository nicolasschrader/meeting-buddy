import Foundation
import Testing
@testable import YogurtKit

/// The chat against the real server code over HTTP; see ios/Tests/live-chat-server.mts. Skipped without it.
private let liveServer = ProcessInfo.processInfo.environment["LIVE_CHAT_TEST_SERVER"].flatMap(URL.init(string:))

/// The real transports with a plug to pull.
final class Plug: ServerHTTPTransport, ServerEventTransport, @unchecked Sendable {
    private let lock = NSLock(), http: any ServerHTTPTransport, stream: any ServerEventTransport
    private var calls: [String] = [], deaf = false
    private var out = false, cuts = false, lost: String?, pages: [String: (Int, String)] = [:], open: [AsyncThrowingStream<ServerSentEvent, Error>.Continuation] = []

    init(http: any ServerHTTPTransport = URLSessionServerTransport.cookieless(), stream: any ServerEventTransport = URLSessionEventTransport.cookieless()) {
        self.http = http; self.stream = stream
    }

    func pull() { for c in lock.withLock({ out = true; defer { open = [] }; return open }) { c.finish(throwing: ServerSyncError.network("unplugged")) } }
    func plugIn() { lock.withLock { out = false } }
    /// The next call whose "METHOD path" ends so reaches the server, and its answer gets lost; `out`: with the connection.
    func loseAnswer(_ suffix: String, out: Bool = false) { lock.withLock { lost = suffix; cuts = out } }

    /// The stream stays open and says nothing more.
    func loseEvents() { lock.withLock { deaf = true } }
    /// How many calls whose "METHOD path" ends so went out.
    func sent(_ suffix: String) -> Int { lock.withLock { calls.filter { $0.hasSuffix(suffix) }.count } }

    /// Until `noPages()`, calls whose "METHOD path" contains this never reach the server and get this answer.
    func page(_ part: String, _ status: Int, _ body: String) { lock.withLock { pages[part] = (status, body) } }
    func noPages() { lock.withLock { pages = [:] } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        if lock.withLock({ out }) { throw URLError(.notConnectedToInternet) }
        let what = "\(request.httpMethod ?? "GET") \(request.url!.path)"
        lock.withLock { calls.append(what) }
        if let page = lock.withLock({ pages.first { what.contains($0.key) }?.value }) {
            return (Data(page.1.utf8), HTTPURLResponse(url: request.url!, statusCode: page.0, httpVersion: nil, headerFields: nil)!)
        }
        let answer = try await http.send(request)
        let gone = lock.withLock { () -> Bool in
            guard let l = lost, "\(request.httpMethod ?? "GET") \(request.url!.path)".hasSuffix(l) else { return false }
            lost = nil
            return true
        }
        if gone {
            if lock.withLock({ cuts }) { pull() }
            throw URLError(.networkConnectionLost)
        }
        return answer
    }
    func events(for request: URLRequest) -> AsyncThrowingStream<ServerSentEvent, Error> {
        AsyncThrowingStream { c in
            guard lock.withLock({ if !out { open.append(c) }; return !out }) else { c.finish(throwing: ServerSyncError.network("unplugged")); return }
            let task = Task { do { for try await e in self.stream.events(for: request) where !self.lock.withLock({ self.deaf }) { c.yield(e) }; c.finish() } catch { c.finish(throwing: error) } }
            c.onTermination = { _ in task.cancel() }
        }
    }
}

@MainActor @Suite(.enabled(if: liveServer != nil), .serialized) struct LiveChatServerTests {
    private struct Team: Decodable { struct Person: Decodable { let id, email, name: String }; let org: String; let people: [Person] }
    let clock = TestClock()

    private func test(_ path: String) async throws -> Data { try await URLSession.shared.data(from: liveServer!.appending(path: "__test").absoluteURL.appending(path: path)).0 }
    private func team() async throws -> [(phone: Phone, plug: Plug)] {
        let team = try JSONDecoder().decode(Team.self, from: await test("team"))
        var all: [(Phone, Plug)] = []
        for p in team.people {
            let plug = Plug()
            all.append((await Phone(p.id, email: p.email, org: team.org, at: liveServer!, http: plug, events: plug, clock: clock), plug))
        }
        return all
    }
    /// Both clocks, in steps short enough for every heartbeat to be sent and answered.
    private func pass(_ seconds: Int) async throws {
        for _ in 0..<seconds / 5 {
            clock.advance(5)
            try await Task.sleep(for: .milliseconds(60))
            var url = URLComponents(url: liveServer!, resolvingAgainstBaseURL: false)!
            url.path = "/__test/advance"; url.queryItems = [URLQueryItem(name: "ms", value: "5000")]
            _ = try await URLSession.shared.data(from: url.url!)
        }
    }
    private func occasion(_ emails: String...) -> LiveChatOccasion {
        LiveChatOccasion(title: "Acme GmbH", startsAt: clock.now, endsAt: clock.now.addingTimeInterval(3600), inviteeEmails: emails, isShared: true)
    }

    @Test func aWholeMeeting() async throws {
        let all = try await team(), nico = all[0].phone, max = all[1].phone, eva = all[2].phone
        nico.recorder.around = [occasion(max.account.email!.lowercased(), "kunde@acme.example")]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { nico.chat.room != nil && max.chat.liveMeetings.count == 1 }
        #expect(eva.chat.liveMeetings.isEmpty)
        try await max.chat.join(max.chat.liveMeetings[0])
        try nico.chat.send(LiveChatDraft(text: "Untergrenze 40k @Max", mentions: [max.user]))
        await soon { max.chat.room?.unread.mentions == 1 && max.chat.room?.messages.first?.text == "Untergrenze 40k @Max" }
        max.chat.isReading = true
        await soon { max.chat.room?.unread == LiveChatUnread.none }

        let invite = try await nico.chat.showCode()
        try await eva.chat.join(scanned: invite.qrPayload)
        #expect(eva.chat.room?.messages.isEmpty == true)
        let png = Data([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) + Data("pixels".utf8)
        try eva.chat.send(LiveChatDraft(text: "Logo", files: [LiveChatFile(name: "Logo ü.png", mimeType: "image/png", data: png)]))
        await soon { nico.chat.room?.messages.count == 2 && max.chat.room?.messages.count == 2 }
        let sent = try #require(max.chat.room?.messages.last)
        #expect(sent.attachments.first?.name == "Logo ü.png")
        #expect(sent.attachments.first?.isImage == true)
        #expect(try Data(contentsOf: await max.chat.file(sent.attachments[0])) == png)
        try await max.chat.react("👍", to: sent.id)
        await soon { eva.chat.room?.messages.last?.reactions.first?.userIds == [max.user] }
        try nico.chat.send(LiveChatDraft(text: "Danke", replyToId: sent.id))
        await soon { eva.chat.room?.messages.last?.replyTo?.available == true }
        try await max.chat.pin(sent.id)
        try await max.chat.saveNote("intern", from: nil)
        try await max.chat.createTask("Angebot", from: sent.id, keepFiles: true, assignee: nico.user, dueAt: clock.now)
        await soon { nico.chat.room?.saved.count == 3 }
        try await nico.chat.rename("Preisrunde")
        await soon { eva.chat.room?.title == "Preisrunde" }
        nico.recorder.pause(true)
        await soon { eva.chat.room?.isPaused == true }
        nico.recorder.pause(false)
        await soon { eva.chat.room?.isPaused == false }

        try await nico.chat.remove(eva.user)
        await soon { eva.chat.closed?.reason == .removed && eva.chat.liveMeetings.isEmpty }
        try await eva.chat.join(code: invite.code)
        #expect(eva.chat.room?.messages.isEmpty == true)
        #expect(eva.chat.room?.saved.isEmpty == true)
        try await eva.chat.leave()

        let id = nico.recorder.live!.id
        nico.recorder.end()
        await soon { max.chat.closed?.reason == .ended }
        try await max.chat.loadSaved(meetingId: id)
        #expect(max.chat.savedByMeeting[id]?.items.count == 3)
        try await eva.chat.loadSaved(meetingId: id)
        #expect(eva.chat.savedByMeeting[id]?.items.isEmpty == true)
    }

    @Test func handingOverAndTakingOver() async throws {
        let all = try await team(), nico = all[0].phone, max = all[1].phone
        nico.recorder.around = [occasion(max.account.email!.lowercased())]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        await soon { nico.chat.room?.participants.count == 2 }

        // Nico's connection goes: his microphone stops by itself, then Max is asked
        all[0].plug.pull()
        try await pass(55)
        #expect(nico.recorder.log.isEmpty)
        try await pass(15)
        await soon { nico.recorder.log == ["pause"] && nico.chat.recordingHold == .noConnection && max.chat.takeover?.reason == .hostLost }
        try await max.chat.acceptTakeover()
        #expect(max.chat.room?.isHostHere == true)
        #expect((max.chat.room?.recordingGap?.duration ?? 0) > 0)
        all[0].plug.plugIn()
        try await pass(15)
        await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver }
        await soon { nico.chat.liveMeetings.count == 1 }
        try await nico.chat.join(nico.chat.liveMeetings[0])
        #expect(nico.chat.room?.isHostHere == false)

        // and back, on purpose
        try await nico.chat.requestHost()
        await soon { max.chat.hostRequest?.userId == nico.user }
        try await max.chat.transferHost(to: nico.user)
        await soon { nico.chat.takeover?.reason == .transfer }
        #expect(max.recorder.live != nil)
        try await nico.chat.acceptTakeover()
        await soon { max.recorder.log == ["start", "stop"] }
        #expect(max.chat.room?.isHostHere == false)
        try await pass(30)
        #expect(nico.chat.room?.isHostHere == true)
        #expect(!nico.chat.holdsRecording)
        nico.recorder.end()
        await soon { max.chat.closed?.reason == .ended }
    }

    @Test func aloneAndOfflineThenTakenBack() async throws {
        let all = try await team(), nico = all[0].phone, plug = all[0].plug
        nico.recorder.begin(UUID().uuidString.lowercased())
        _ = try await nico.chat.showCode()
        try await pass(15)
        plug.pull()
        try await pass(90)
        await soon { nico.recorder.log == ["pause"] }
        plug.plugIn()
        try await pass(15)
        await soon { if case .nobodyRecords = nico.chat.recordingHold { true } else { false } }
        #expect(nico.recorder.log == ["pause"])
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(nico.chat.room?.isHostHere == true)
        try await pass(90)
        #expect(!nico.chat.holdsRecording)

        // never back in time: the room goes, the recording is kept
        plug.pull()
        try await pass(420)
        plug.plugIn()
        try await pass(15)
        await soon { nico.recorder.log == ["pause", "resume", "pause", "stop"] && nico.chat.closed?.reason == .ended }
    }

    /// The iPhone's app dies as host with Max in the chat, `gone` seconds pass, and Nico taps Record again.
    @Test(arguments: [5, 65, 100]) func theAppDiesAsHostAndANewRecordingStarts(gone: Int) async throws {
        let all = try await team(), nico = all[0].phone, max = all[1].phone, around = [occasion(max.account.email!.lowercased())]
        nico.recorder.around = around
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        try await max.chat.saveNote("aufgehoben")
        let old = max.chat.room!.id
        all[0].plug.pull()
        try await pass(gone)
        #expect(max.chat.room?.state == (gone < 60 ? .active : gone < 90 ? .handover : .frozen))

        let again = await nico.relaunched(http: Plug(), clock: clock)
        again.recorder.around = around
        again.recorder.begin(UUID().uuidString.lowercased())
        await soon("the old chat is over") { max.chat.closed?.reason == .ended && max.chat.closed?.roomId == old }
        await soon("and there is a new one") { again.chat.room?.isHostHere == true && max.chat.liveMeetings.map(\.id) == [again.chat.room!.id] }
        try await max.chat.join(max.chat.liveMeetings[0])
        for _ in 0..<26 { try await pass(5); #expect(max.chat.takeover == nil) }
        #expect(again.recorder.log.isEmpty && again.recorder.live?.isPaused == false && max.recorder.log.isEmpty)
        #expect(try await max.chat.client!.saved(roomId: old).items.map(\.text) == ["aufgehoben"])
        again.recorder.end()
        await again.chat.stopsSent()
    }

    /// Max took over while the app was dead: his room and his recording stay. `heard`: whether the new app knows that when Nico
    /// taps Record; if not, the server refuses the old turn.
    @Test(arguments: [true, false]) func theAppDiesAsHostAndMaxTookOver(heard: Bool) async throws {
        let all = try await team(), nico = all[0].phone, max = all[1].phone
        nico.recorder.around = [occasion(max.account.email!.lowercased())]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        let room = max.chat.room!.id
        all[0].plug.pull()
        try await pass(65)
        await soon { max.chat.takeover?.reason == .hostLost }
        let plug = Plug()
        var again: Phone!
        if !heard {
            again = await nico.relaunched(http: plug, clock: clock)
            plug.loseEvents()
        }
        try await max.chat.acceptTakeover()
        if heard { again = await nico.relaunched(http: plug, clock: clock) }
        again.recorder.begin(UUID().uuidString.lowercased())
        try await pass(130)
        #expect(plug.sent("/stop") == (heard ? 0 : 1))
        #expect(max.chat.room?.id == room && max.chat.room?.isHostHere == true && max.recorder.log == ["start"] && max.recorder.live?.isPaused == false)
        #expect(again.recorder.log.isEmpty && again.recorder.live?.isPaused == false)
        max.recorder.end()
        await max.chat.stopsSent()
    }

    /// Nico's app dies as host, Max accepts and his microphone doesn't start. `eva`: she is in the chat as well.
    private func tookItAndCouldNotRecord(eva with: Bool) async throws -> (all: [(phone: Phone, plug: Plug)], room: String) {
        let all = try await team(), nico = all[0].phone, max = all[1].phone, eva = all[2].phone
        nico.recorder.around = [occasion(max.account.email!.lowercased(), eva.account.email!.lowercased())]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { max.chat.liveMeetings.count == 1 && eva.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        if with { try await eva.chat.join(eva.chat.liveMeetings[0]) }
        all[0].plug.pull()
        try await pass(65)
        await soon { max.chat.takeover?.reason == .hostLost }
        max.recorder.starts = false
        await #expect(throws: LiveChatError.microphoneOff) { try await max.chat.acceptTakeover() }
        max.recorder.starts = true
        #expect(max.chat.closed?.reason == .recordingFailed && max.recorder.log == ["start"])
        // his own meetings are with Eva too, so each gets a chat of its own
        max.recorder.around = [occasion(eva.account.email!.lowercased())]
        return (all, nico.chat.room?.id ?? max.chat.closed!.roomId)
    }
    private func serverNow() async throws -> Date {
        struct Now: Decodable { let now: String }
        var url = URLComponents(url: liveServer!, resolvingAgainstBaseURL: false)!
        url.path = "/__test/advance"; url.queryItems = [URLQueryItem(name: "ms", value: "0")]
        return try #require(LiveChatJSON.date(try JSONDecoder().decode(Now.self, from: try await URLSession.shared.data(from: url.url!).0).now))
    }

    /// Max's next recording leaves the offer to Eva and its time alone, whenever it starts, and she can accept.
    @Test(arguments: [5, 65, 100]) func aTakeoverWithoutAMicrophoneAndTheNextOneAccepts(later: Int) async throws {
        let (all, room) = try await tookItAndCouldNotRecord(eva: true), max = all[1].phone, eva = all[2].phone
        try await pass(later)
        await soon { eva.chat.room?.state == (later < 60 ? .active : later < 90 ? .handover : .frozen) }
        let before = eva.chat.room?.handover
        #expect((before == nil) == (later < 60))
        max.recorder.begin(UUID().uuidString.lowercased())
        await soon("his own chat") { max.chat.room?.isHostHere == true }
        try await pass(10)
        #expect(eva.chat.room?.id == room && eva.chat.closed == nil)
        #expect(eva.chat.room?.handover?.deadlineAt == before?.deadlineAt && eva.chat.room?.handover?.offerExpiresAt == before?.offerExpiresAt)
        if later < 60 { try await pass(50) }
        await soon("Eva is asked") { eva.chat.takeover?.roomId == room }
        #expect(eva.recorder.log.isEmpty && eva.recorder.asked == 0)
        try await eva.chat.acceptTakeover()
        try await pass(90)
        #expect(eva.chat.room?.id == room && eva.chat.room?.isHostHere == true && eva.recorder.live?.isPaused == false)
        #expect(all[1].plug.sent("/chat/rooms/\(room)/stop") == 0 && all[1].plug.sent("/host/claim") == 1)
        #expect(max.recorder.log == ["start"] && max.recorder.live?.isPaused == false && max.chat.room?.isHostHere == true)
        for phone in [max, eva] { phone.recorder.end(); await phone.chat.stopsSent() }
    }

    /// Nobody accepts: the server closes the old room when its own five minutes are over, not earlier and not later.
    @Test func aTakeoverWithoutAMicrophoneAndNobodyAccepts() async throws {
        let (all, room) = try await tookItAndCouldNotRecord(eva: true), max = all[1].phone, eva = all[2].phone
        try await pass(100)
        await soon { eva.chat.room?.state == .frozen }
        let deadline = try #require(eva.chat.room?.handover?.deadlineAt)
        #expect(deadline.timeIntervalSince(try await serverNow()) > 280)
        max.recorder.begin(UUID().uuidString.lowercased())
        await soon("his own chat") { max.chat.room?.isHostHere == true }
        let own = max.chat.room!.id
        while deadline.timeIntervalSince(try await serverNow()) > 5 {
            #expect(eva.chat.room?.id == room && eva.chat.room?.handover?.deadlineAt == deadline && eva.chat.takeover?.expiresAt == deadline)
            try await pass(5)
        }
        #expect(eva.chat.room?.id == room)
        try await pass(5)
        await soon("the time is over") { eva.chat.closed?.reason == .ended && eva.chat.closed?.roomId == room }
        #expect(all[1].plug.sent("/chat/rooms/\(room)/stop") == 0 && all[1].plug.sent("/host/claim") == 1)
        #expect(eva.recorder.log.isEmpty && max.recorder.log == ["start"] && max.recorder.live?.isPaused == false && max.chat.room?.id == own)
        max.recorder.end()
        await max.chat.stopsSent()
    }

    /// Max's microphone did run after the takeover, and then his app dies: over a minute later only the turn kept on his iPhone can end it.
    @Test func aTakeoverThatRecordedAndThenTheAppDies() async throws {
        let all = try await team(), nico = all[0].phone, max = all[1].phone, eva = all[2].phone
        nico.recorder.around = [occasion(max.account.email!.lowercased(), eva.account.email!.lowercased())]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { max.chat.liveMeetings.count == 1 && eva.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        try await eva.chat.join(eva.chat.liveMeetings[0])
        let room = eva.chat.room!.id
        all[0].plug.pull()
        try await pass(65)
        await soon { max.chat.takeover?.reason == .hostLost }
        try await max.chat.acceptTakeover()
        try await pass(15)
        all[1].plug.pull()
        try await pass(65)
        await soon { eva.chat.takeover?.roomId == room }
        let plug = Plug(), again = await max.relaunched(http: plug, clock: clock)
        #expect(plug.sent("/stop") == 0)
        again.recorder.begin(UUID().uuidString.lowercased())
        await soon("the old chat is over") { eva.chat.closed?.reason == .ended && eva.chat.closed?.roomId == room }
        try await pass(60)
        #expect(plug.sent("/chat/rooms/\(room)/stop") == 1 && eva.chat.takeover == nil && eva.recorder.log.isEmpty)
        #expect(again.recorder.log.isEmpty && again.recorder.live?.isPaused == false)
        again.recorder.end()
        await again.chat.stopsSent()
    }

    /// Max was the only one left in the chat: Nico comes back and takes it, and Max's recording goes on beside it.
    @Test func aTakeoverWithoutAMicrophoneAndTheFirstHostComesBack() async throws {
        let (all, room) = try await tookItAndCouldNotRecord(eva: false), max = all[1].phone
        max.recorder.begin(UUID().uuidString.lowercased())
        try await pass(70)
        let plug = Plug(), nico = await all[0].phone.relaunched(http: plug, clock: clock)
        try await nico.chat.join(try #require(nico.chat.liveMeetings.first { $0.id == room }))
        await soon { nico.chat.takeover?.roomId == room }
        #expect(nico.recorder.log.isEmpty && nico.recorder.asked == 0)
        try await nico.chat.acceptTakeover()
        try await pass(90)
        #expect(nico.chat.room?.id == room && nico.chat.room?.isHostHere == true && nico.recorder.log == ["start"])
        #expect(all[1].plug.sent("/chat/rooms/\(room)/stop") == 0 && max.recorder.live?.isPaused == false)
        for phone in [max, nico] { phone.recorder.end(); await phone.chat.stopsSent() }
    }

    /// The server gives the role back and the answer gets lost; Stop then comes with the old epoch. `later`: only after the
    /// server's minute, when nobody has the role any more.
    @Test(arguments: [false, true]) func stoppingAfterTheRoleCameBackUnheard(_ later: Bool) async throws {
        let all = try await team(), nico = all[0].phone, plug = all[0].plug
        nico.recorder.begin(UUID().uuidString.lowercased())
        _ = try await nico.chat.showCode()
        let room = nico.chat.room!.id
        try await pass(15)
        plug.pull()
        try await pass(90)
        plug.plugIn()
        try await pass(15)
        await soon { if case .nobodyRecords = nico.chat.recordingHold { true } else { false } }
        plug.loseAnswer("/host/claim", out: true)
        let tap = Task { try await nico.chat.acceptTakeover() }
        for _ in 0..<6 { try await Task.sleep(for: .milliseconds(20)); clock.advance(1) }
        await #expect(throws: LiveChatError.offline) { try await tap.value }
        if later { try await pass(90) }
        nico.recorder.end()
        await nico.chat.stopsSent()
        plug.plugIn()
        #expect(try await nico.chat.client!.rooms().map(\.id) == [room])
        try await pass(40)
        #expect(try await nico.chat.client!.rooms().isEmpty)
        #expect(nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
        #expect(nico.recorder.log == ["pause"])
    }

    @Test func offlineForAMinuteWhileTheServerStillWaits() async throws {
        let all = try await team(), nico = all[0].phone, plug = all[0].plug
        nico.recorder.begin(UUID().uuidString.lowercased())
        _ = try await nico.chat.showCode()
        // only this iPhone's minute passes, so the server never gives the role up
        plug.pull()
        clock.advance(60)
        await soon { nico.recorder.log == ["pause"] }
        plug.plugIn()
        clock.advance(15)
        await soon { nico.chat.recordingHold == .ready }
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(nico.chat.recordingHold == nil)
    }
}
