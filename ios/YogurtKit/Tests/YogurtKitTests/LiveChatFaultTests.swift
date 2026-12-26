import Foundation
import Testing
@testable import YogurtKit

@MainActor private func settle(_ n: Int = 30) async { for _ in 0..<n { try? await Task.sleep(for: .milliseconds(1)) } }

/// What gets in between: a proxy's pages, answers cut off, a server that says the chat is off, and several of them in a row.
/// None of that is the server's word on who may record, or on whether a chat is over.
@MainActor @Suite struct LiveChatFaultTests {
    let server = FakeChatServer(), clock = TestClock()
    private let create = "POST /v1/chat/rooms"

    struct Page: CustomTestStringConvertible, Sendable {
        let status: Int, body: String
        init(_ status: Int, _ body: String) { self.status = status; self.body = body }
        var testDescription: String { "\(status) \(body)" }
    }

    private func phone(_ user: String) async -> Phone { await Phone(server, user, clock: clock) }
    /// The iPhone's own clock, one second at a time.
    private func seconds(_ n: Int) async { for _ in 0..<n { clock.advance(1); await settle(2) } }
    private func invited() -> [LiveChatOccasion] {
        [LiveChatOccasion(title: "Acme GmbH", startsAt: clock.now, endsAt: clock.now.addingTimeInterval(3600), inviteeEmails: ["max@team.example"], isShared: true)]
    }
    /// Nico records, and Max is in the chat.
    private func meeting() async throws -> (nico: Phone, max: Phone, room: FakeChatServer.Room) {
        let max = await phone("u2"), nico = await phone("u1")
        nico.recorder.around = invited()
        nico.recorder.begin("rec-1")
        await soon { nico.chat.room != nil && max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        await soon { nico.chat.room?.participants.count == 2 }
        await settle()
        return (nico, max, server.rooms[0])
    }
    /// Max gets the role from the server and records.
    private func takesOver(_ max: Phone) async throws {
        await soon { max.chat.liveMeetings.count == 1 }
        if max.chat.room == nil { try await max.chat.join(max.chat.liveMeetings[0]) }
        server.loseHost(server.rooms[0], offerTo: "u2")
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        #expect(max.recorder.live?.isPaused == false)
    }
    private func stops() -> [Int?] { server.calls("/stop", user: "u1").map { $0.body["hostEpoch"] as? Int } }
    private func reconnect(_ user: String) { server.setOffline(user, true); server.setOffline(user, false) }

    // MARK: The answer to "make a room" got lost, and the next one isn't the chat's

    nonisolated static let foreign = [Page(400, ""), Page(403, ""), Page(404, "404 page not found"), Page(422, "<html>"), Page(429, "{\"error\":\"rate_limited\"}"), Page(503, ""),
                          Page(403, "{\"error\":\"Forbidden\"}"), Page(404, "{\"error\":\"not_found\"}"), Page(501, "{\"error\":\"live_chat_disabled\"}"),
                          Page(200, "<html>"), Page(200, "{}")]

    /// The first request is carried out and its answer lost; every later one gets `page`.
    private func unheard(_ page: Page, times: Int = 1000) async -> Phone {
        let nico = await phone("u1")
        server.page("u1", create, page.status, page.body, after: 1, times: times)
        server.loseAnswer(create)
        nico.recorder.around = invited()
        nico.recorder.begin("rec-1")
        await soon { self.server.calls(create).count >= 2 }
        await settle()
        #expect(server.rooms.count == 1)
        return nico
    }

    @Test(arguments: foreign) func aForeignPageDoesNotEndTheMinute(_ page: Page) async throws {
        let max = await phone("u2"), nico = await unheard(page)
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon("the microphone goes off") { nico.recorder.log == ["pause"] }
        #expect(nico.chat.recordingHold == .noConnection)
        // a tap gets the same page: no reason to switch the microphone on
        await #expect(throws: (any Error).self) { try await nico.chat.acceptTakeover() }
        nico.chat.setForeground(false); nico.chat.setForeground(true)
        await seconds(40)
        #expect(nico.recorder.log == ["pause"] && nico.chat.holdsRecording)
        try await takesOver(max)
        server.noPages()
        await seconds(35)
        await soon("saved") { nico.recorder.log == ["pause", "stop"] }
        #expect(nico.chat.closed?.reason == .takenOver)
        #expect(max.recorder.log == ["start"] && server.rooms.count == 1)
    }

    @Test(arguments: foreign) func oneForeignPageIsAskedAgain(_ page: Page) async throws {
        let nico = await unheard(page, times: 1)
        await seconds(6)
        await soon { nico.chat.room?.isHostHere == true }
        await seconds(120)
        #expect(nico.recorder.log.isEmpty && !nico.chat.holdsRecording)
        #expect(server.rooms.count == 1)
    }

    /// The chat's own no to the request itself: there is no room, whatever became of the first one.
    @Test func theChatsOwnNoSetsTheRecordingFree() async throws {
        let nico = await unheard(Page(422, "{\"error\":\"invitee_not_member\"}"))
        await seconds(130)
        #expect(nico.recorder.log.isEmpty && !nico.chat.holdsRecording)
    }

    /// The room is unheard of, then the server says the chat is off, then it is back: the tap asks for everything it needs.
    @Test func resumeAfterALostAnswerAndAChatThatWasOff() async throws {
        let nico = await unheard(Page(503, ""), times: 1)
        server.chatOn = false
        server.refuse("u1", (501, "live_chat_disabled"))
        reconnect("u1")
        await seconds(62)
        await soon { nico.recorder.log == ["pause"] }
        await #expect(throws: (any Error).self) { try await nico.chat.acceptTakeover() }
        #expect(nico.recorder.log == ["pause"])
        server.chatOn = true
        server.refuse("u1", nil)
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(server.calls("/heartbeat", user: "u1").last?.body["hostEpoch"] as? Int == 1)
        await soon { nico.chat.availability == .ready && nico.chat.connection == .online }
        await seconds(90)
        #expect(nico.recorder.log == ["pause", "resume"] && server.rooms.count == 1)
    }

    // MARK: The server says the chat is off, and this iPhone records for it

    enum Off: CaseIterable { case switchedOff, withoutKeys, foreignInfo }
    private func off(_ how: Off) {
        server.refuse("u1", how == .withoutKeys ? (503, "chat_key_unavailable") : (501, "live_chat_disabled"))
        if how == .switchedOff { server.chatOn = false }
        if how == .foreignInfo { server.page("u1", "/v1/server/info", 200, "<html>", times: 1000) }
        reconnect("u1")
    }
    private func on() { server.chatOn = true; server.noPages(); server.refuse("u1", nil) }

    @Test(arguments: Off.allCases) func theMinuteOutlivesAChatThatIsOff(_ how: Off) async throws {
        let (nico, _, room) = try await meeting()
        off(how)
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon("the microphone goes off") { nico.recorder.log == ["pause"] }
        #expect(nico.chat.recordingHold == .noConnection)
        // without the server's yes neither a tap nor coming back to the app goes on
        await #expect(throws: (any Error).self) { try await nico.chat.acceptTakeover() }
        nico.chat.setForeground(false); nico.chat.setForeground(true)
        await seconds(60)
        #expect(nico.recorder.log == ["pause"] && nico.chat.holdsRecording)
        // back by itself, and the microphone still waits for the tap
        on()
        await seconds(35)
        await soon("the role is confirmed") { nico.chat.recordingHold == .ready }
        #expect(nico.recorder.log == ["pause"])
        let beats = server.calls("/heartbeat", user: "u1").count
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(server.calls("/heartbeat", user: "u1").count > beats)
        #expect(room.epoch == 1 && server.calls("/claim").isEmpty)
    }

    @Test(arguments: Off.allCases) func offForAMomentGoesUnnoticed(_ how: Off) async throws {
        let (nico, _, _) = try await meeting()
        off(how)
        await seconds(10)
        on()
        await seconds(120)
        #expect(nico.recorder.log.isEmpty && !nico.chat.holdsRecording)
        #expect(nico.chat.room?.isHostHere == true && nico.chat.availability == .ready)
    }

    @Test func someoneTookOverWhileTheChatWasOffHere() async throws {
        let (nico, max, _) = try await meeting()
        off(.withoutKeys)
        await seconds(60)
        await soon { nico.recorder.log == ["pause"] }
        try await takesOver(max)
        on()
        // the tap comes too late and finds out
        await #expect(throws: LiveChatError.takeoverGone) { try await nico.chat.acceptTakeover() }
        #expect(nico.recorder.log == ["pause", "stop"])
        #expect(nico.chat.closed?.reason == .takenOver)
        await seconds(30)
        #expect(max.recorder.log == ["start"] && server.calls("/stop").isEmpty)
    }

    @Test func nobodyTookOverWhileTheChatWasOffHere() async throws {
        let (nico, _, room) = try await meeting()
        off(.switchedOff)
        await seconds(60)
        await soon { nico.recorder.log == ["pause"] }
        server.loseHost(room, offerTo: nil)
        on()
        await seconds(35)
        await soon { nico.chat.recordingHold == .nobodyRecords(until: nil) }
        #expect(nico.recorder.log == ["pause"])
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"] && room.epoch == 2)
    }

    @Test(arguments: [10, 70]) func stoppingWhileTheChatIsOff(_ after: Int) async throws {
        let (nico, _, _) = try await meeting()
        off(.switchedOff)
        await seconds(after)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(nico.recorder.live == nil && !nico.chat.holdsRecording)
        #expect(server.rooms.count == 1)
        on()
        await seconds(60)
        await soon("the chat is over") { self.server.rooms.isEmpty }
        #expect(nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
        #expect(!nico.recorder.log.contains("resume"))
    }

    /// A page instead of the room isn't a room that is over.
    @Test(arguments: [Page(403, ""), Page(403, "{\"error\":\"Forbidden\"}"), Page(404, ""), Page(429, ""), Page(200, "{}")]) func aPageInsteadOfTheRoomKeepsTheRecording(_ page: Page) async throws {
        let (nico, _, room) = try await meeting()
        server.page("u1", "GET /v1/chat/rooms/\(room.id)", page.status, page.body, times: 1000)
        server.setOffline("u1", true)
        await seconds(60)
        await soon { nico.recorder.log == ["pause"] }
        server.setOffline("u1", false)
        await seconds(30)
        #expect(nico.recorder.log == ["pause"] && nico.chat.holdsRecording)
        server.noPages()
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
    }

    // MARK: Stop, and an answer that isn't the chat's

    nonisolated static let unusable = [Page(200, ""), Page(200, "<html>"), Page(200, "{}"), Page(200, "{\"ok\":tr"), Page(204, ""), Page(400, ""), Page(403, ""), Page(403, "{\"error\":\"Forbidden\"}"),
                           Page(404, "404 page not found"), Page(409, ""), Page(429, "{\"error\":\"rate_limited\"}"), Page(401, ""), Page(503, ""), Page(501, "{\"error\":\"live_chat_disabled\"}")]

    @Test(arguments: unusable) func aStopIsRepeatedUntilTheChatAnswers(_ page: Page) async throws {
        let (nico, max, _) = try await meeting()
        server.page("u1", "/stop", page.status, page.body, times: 3)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(server.rooms.count == 1)
        await seconds(40)
        await soon("the chat is over") { self.server.rooms.isEmpty }
        await soon { max.chat.closed?.reason == .ended }
        #expect(stops() == [1, 1, 1, 1])
        #expect(nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
        await seconds(300)
        #expect(stops().count == 4)
    }

    /// `heard`: whether Nico's iPhone knows of the takeover when he presses Stop. The event decides that, so the test does too.
    @Test(arguments: [false, true]) func aStopTheChatAnsweredIsNotRepeated(heard: Bool) async throws {
        // carried out, the answer lost: the repeat finds no room
        let (nico, max, _) = try await meeting()
        server.loseAnswer("/stop")
        nico.recorder.end()
        await nico.chat.stopsSent()
        await seconds(300)
        #expect(stops() == [1, 1])
        // someone else has the role: his to stop
        nico.recorder.begin("rec-2")
        await soon { nico.chat.room != nil && !nico.chat.autoPending }
        server.deafen("u1", !heard)
        try await takesOver(max)
        if heard { await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver } }
        else { #expect(nico.chat.hosting?.epoch == 1 && nico.recorder.log.isEmpty) }
        server.setOffline("u1", true)
        nico.recorder.end()
        server.setOffline("u1", false)
        server.deafen("u1", false)
        await seconds(300)
        // refused once with the old turn, or not even asked
        #expect(stops() == (heard ? [1, 1] : [1, 1, 1]))
        #expect(server.rooms.count == 1 && max.recorder.live?.isPaused == false)
        #expect(nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
    }

    @Test(arguments: [Page(200, "{\"rooms\":[{\"id\""), Page(200, "{}"), Page(404, ""), Page(429, "")]) func aStopWaitsForAListThatCanBeRead(_ page: Page) async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.loseAnswer(create, times: 2)
        _ = try? await nico.chat.showCode()
        server.page("u1", "GET /v1/chat/rooms", page.status, page.body, times: 2)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(server.rooms.count == 1)
        await seconds(30)
        await soon("the chat is over") { self.server.rooms.isEmpty }
        #expect(server.calls(create).count == 2)
    }

    // MARK: Stop while the role is on its way back

    /// Nico's minute is over, nobody took his room, and he may have it back.
    private func recoverable() async throws -> (nico: Phone, room: FakeChatServer.Room) {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        let room = server.rooms[0]
        server.loseHost(room, offerTo: nil)
        await nico.chat.beat()
        await soon { nico.chat.recordingHold == .nobodyRecords(until: nil) }
        await settle()
        return (nico, room)
    }

    @Test func stoppingBeforeTheYesArrives() async throws {
        let (nico, room) = try await recoverable()
        server.holdAnswer("/host/claim", true)
        let tap = Task { try await nico.chat.acceptTakeover() }
        await soon { room.epoch == 2 }
        nico.recorder.end()
        let sent = Task { await nico.chat.stopsSent() }
        await settle()
        server.holdAnswer("/host/claim", false)
        await #expect(throws: (any Error).self) { try await tap.value }
        // the app's background time lasts until this
        await sent.value
        #expect(server.rooms.isEmpty)
        #expect(stops().last == 2)
        #expect(nico.recorder.log == ["pause"] && nico.recorder.live == nil && !nico.chat.holdsRecording)
        #expect(nico.chat.room == nil && nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
        await seconds(300)
        #expect(nico.recorder.log == ["pause"])
    }

    /// Neither request has arrived yet, and either may be first.
    @Test func stoppingBeforeTheTapArrives() async throws {
        let (nico, _) = try await recoverable()
        server.hang("u1", true)
        let tap = Task { try await nico.chat.acceptTakeover() }
        await soon { nico.chat.claiming }
        nico.recorder.end()
        await settle()
        server.hang("u1", false)
        await #expect(throws: (any Error).self) { try await tap.value }
        await nico.chat.stopsSent()
        #expect(server.rooms.isEmpty && nico.recorder.log == ["pause"])
    }

    enum Lost: CaseIterable { case withTheConnection, asAPage, andGivenUpAgain }
    /// The yes never arrives, and the person stops instead of trying again.
    @Test(arguments: Lost.allCases) func stoppingAfterTheYesGotLost(_ how: Lost) async throws {
        let (nico, room) = try await recoverable()
        if how == .asAPage {
            server.page("u1", "/host/claim", 200, "<html>", carriedOut: true)
            server.page("u1", "GET /v1/chat/rooms/\(room.id)", 403, "", times: 1000)
        } else { server.loseAnswer("/host/claim", offline: true) }
        let tap = Task { try await nico.chat.acceptTakeover() }
        for _ in 0..<6 { await settle(5); clock.advance(1) }
        await #expect(throws: (any Error).self) { try await tap.value }
        #expect(room.epoch == 2 && nico.recorder.log == ["pause"])
        // the server's minute ends as well: nobody in the chat, and still Nico's last role
        if how == .andGivenUpAgain { server.loseHost(room, offerTo: nil) }
        nico.recorder.end()
        await nico.chat.stopsSent()
        server.setOffline("u1", false)
        await seconds(30)
        await soon("the chat is over") { self.server.rooms.isEmpty }
        #expect(stops().last == 2)
        #expect(nico.recorder.log == ["pause"])
    }

    enum Goodbye: CaseIterable { case off, signedOut, otherTeam }
    @Test(arguments: Goodbye.allCases) func goingBeforeTheYesArrives(_ how: Goodbye) async throws {
        let (nico, room) = try await recoverable()
        server.holdAnswer("/host/claim", true)
        let tap = Task { try await nico.chat.acceptTakeover() }
        await soon { room.epoch == 2 }
        let gone = Task {
            switch how {
            case .off: await nico.chat.setEnabled(false)
            case .signedOut: await nico.chat.setAccount(nil)
            case .otherTeam: var other = nico.account; other.orgId = "org-2"; await nico.chat.setAccount(other)
            }
        }
        await settle()
        server.holdAnswer("/host/claim", false)
        await #expect(throws: (any Error).self) { try await tap.value }
        await gone.value
        #expect(server.rooms.isEmpty)
        #expect(server.calls("/stop").allSatisfy { $0.headers["X-MB-Org"] == "org-1" })
        #expect(nico.recorder.log == ["pause", "stop"])
        // and then nothing more
        let before = server.calls.filter { $0.path.hasPrefix("/v1/chat/rooms/") }.count
        await seconds(130)
        #expect(server.calls.filter { $0.path.hasPrefix("/v1/chat/rooms/") }.count == before)
    }

    /// Nobody pressed Stop: the others may still take it.
    @Test func theRecorderBreaksBeforeTheYesArrives() async throws {
        let (nico, room) = try await recoverable()
        server.holdAnswer("/host/claim", true)
        let tap = Task { try await nico.chat.acceptTakeover() }
        await soon { room.epoch == 2 }
        nico.recorder.fail()
        server.holdAnswer("/host/claim", false)
        await #expect(throws: (any Error).self) { try await tap.value }
        await seconds(60)
        #expect(stops().isEmpty && server.rooms.count == 1)
        #expect(nico.recorder.log == ["pause"] && nico.chat.hosting == nil)
    }

    /// A stop that never got through is about the old recording, not about the one this person took over later.
    @Test func anOldStopDoesNotEndTheNewRole() async throws {
        let (nico, _, room) = try await meeting()
        server.fail("/stop", true)
        nico.recorder.end()
        await nico.chat.stopsSent()
        server.fail("/stop", false)
        // before the repeat: Max had it, and gives it back
        room.host = "u2"; room.hostDevice = "other"; room.epoch = 2; room.devices["u1"] = nil
        nico.chat.setForeground(false); nico.chat.setForeground(true)
        await soon { nico.chat.connection == .online }
        try await nico.chat.join(try #require(nico.chat.liveMeetings.first))
        server.loseHost(room, offerTo: "u1")
        nico.chat.stopRunner(); nico.chat.updateRunner()
        await soon { nico.chat.takeover != nil }
        try await nico.chat.acceptTakeover()
        #expect(room.epoch == 3)
        await seconds(400)
        #expect(server.rooms.count == 1 && nico.chat.room?.isHostHere == true)
        #expect(nico.recorder.log == ["start"])
        #expect(!stops().contains(3))
    }
}
