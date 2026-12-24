import Foundation
import Testing
@testable import YogurtKit

@MainActor private func settle(_ n: Int = 30) async { for _ in 0..<n { try? await Task.sleep(for: .milliseconds(1)) } }

/// No answer means "unknown", not "failed" (contract draft-6, 4e): the server may have made the room, and a minute later
/// someone else may record there.
@MainActor @Suite struct LiveChatLostAnswerTests {
    let server = FakeChatServer(), clock = TestClock()
    private let create = "POST /v1/chat/rooms"

    private func phone(_ user: String) async -> Phone { await Phone(server, user, clock: clock) }
    /// The iPhone's own clock, one second at a time.
    private func seconds(_ n: Int) async { for _ in 0..<n { clock.advance(1); await settle(2) } }
    private func invited(_ email: String = "max@team.example") -> [LiveChatOccasion] {
        [LiveChatOccasion(title: "Acme GmbH", startsAt: clock.now, endsAt: clock.now.addingTimeInterval(3600), inviteeEmails: [email], isShared: true)]
    }
    /// Nico records with Max invited, and the server's yes gets lost: with the connection, or twice in a row while it holds.
    private func unheard(offline: Bool) async -> Phone {
        let nico = await phone("u1")
        server.loseAnswer(create, offline: offline, times: offline ? 1 : 2)
        nico.recorder.around = invited()
        nico.recorder.begin("rec-1")
        await soon { self.server.rooms.count == 1 }
        await settle()
        return nico
    }

    // MARK: Making the room

    @Test func offlineTheMicrophoneIsOffBeforeAnyoneElseCanRecord() async throws {
        let max = await phone("u2")
        let nico = await unheard(offline: true)
        await soon { max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon { nico.recorder.log == ["pause"] }
        #expect(nico.chat.holdsRecording)
        #expect(nico.chat.recordingHold == .noConnection)
        // the server's minute ends later than the iPhone's
        server.loseHost(server.rooms[0], offerTo: "u2")
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        #expect(max.recorder.live != nil)
        await #expect(throws: LiveChatError.offline) { try await nico.chat.acceptTakeover() }
        server.setOffline("u1", false)
        await seconds(35)
        await soon { nico.recorder.log == ["pause", "stop"] }
        #expect(nico.chat.closed?.reason == .takenOver)
        #expect(nico.chat.recordingHold == nil)
        #expect(server.rooms.count == 1 && server.rooms[0].host == "u2")
        #expect(max.recorder.log == ["start"])
        #expect(nico.chat.canHost == false)
    }

    @Test func askedAgainItIsTheSameRoom() async throws {
        let nico = await unheard(offline: false)
        // the stream is fine and says nothing: asked again all the same
        await seconds(6)
        await soon { nico.chat.room?.isHostHere == true }
        #expect(server.rooms.count == 1)
        #expect(Set(server.calls(create).map { $0.body["meetingId"] as? String }) == ["rec-1"])
        #expect(server.calls("/heartbeat", user: "u1").first?.body["hostEpoch"] as? Int == 1)
        await seconds(90)
        #expect(nico.recorder.log.isEmpty)
        #expect(server.calls(create).count == 3)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(server.rooms.isEmpty)
    }

    /// A repeated create proves the role, and the server still counts from the first one.
    @Test func theSecondAnswerDoesNotRestartTheMinute() async throws {
        server.fail("/heartbeat", true)
        let nico = await unheard(offline: false)
        await seconds(20)
        await soon { nico.chat.room?.isHostHere == true }
        await seconds(39)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon { nico.recorder.log == ["pause"] }
        server.fail("/heartbeat", false)
        await seconds(35)
        await soon { nico.chat.recordingHold == .ready }
        // and only a tap goes on
        #expect(nico.recorder.log == ["pause"])
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
    }

    @Test func nobodyTookItMeanwhile() async throws {
        let nico = await unheard(offline: true)
        await seconds(61)
        await soon { nico.recorder.log == ["pause"] }
        server.loseHost(server.rooms[0], offerTo: nil)
        server.setOffline("u1", false)
        await seconds(35)
        await soon { nico.chat.recordingHold == .nobodyRecords(until: nil) }
        #expect(nico.recorder.log == ["pause"])
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(server.rooms.count == 1 && server.rooms[0].epoch == 2)
        await nico.chat.beat()
        #expect(server.calls("/heartbeat", user: "u1").last?.body["hostEpoch"] as? Int == 2)
    }

    /// Nobody is invited, but this person's Mac may take the room over.
    @Test func aCodeNobodySawCountsTheSame() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.loseAnswer(create, offline: true)
        await #expect(throws: LiveChatError.offline) { try await nico.chat.showCode() }
        #expect(server.rooms.count == 1)
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon { nico.recorder.log == ["pause"] }
        // the tap itself asks, and the server never missed anyone
        server.setOffline("u1", false)
        try await nico.chat.acceptTakeover()
        #expect(nico.recorder.log == ["pause", "resume"])
        #expect(nico.chat.room?.invite?.code == "048213")
        #expect(server.rooms.count == 1)
        #expect(!nico.chat.holdsRecording)
    }

    @Test func theCodeIsShownWhenOnlyOneAnswerGotLost() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        server.loseAnswer(create)
        #expect(try await nico.chat.showCode().code == "048213")
        #expect(server.rooms.count == 1)
        #expect(nico.chat.room?.isHostHere == true)
    }

    @Test func aRequestWithoutAnEndCountsFromWhenItWasSent() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.hang("u1", true)
        let code = Task { try? await nico.chat.showCode() }
        await soon { nico.chat.opening != nil }
        await settle()
        await seconds(59)
        #expect(nico.recorder.log.isEmpty)
        // asleep past the end: a call that ends meanwhile must not switch the microphone on
        clock.sleepThrough(1)
        #expect(nico.chat.holdsRecording)
        nico.chat.checkAuthority()
        #expect(nico.recorder.log == ["pause"])
        server.hang("u1", false)
        _ = await code.value
        await soon { nico.chat.recordingHold == .ready }
        #expect(nico.recorder.log == ["pause"])
    }

    /// Offline from the start there is no room, and nobody to wait for.
    @Test func aRequestThatNeverLeftCountsForNothing() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.setOffline("u1", true)
        await #expect(throws: LiveChatError.offline) { try await nico.chat.showCode() }
        await seconds(130)
        #expect(nico.recorder.log.isEmpty)
        #expect(!nico.chat.holdsRecording)
        #expect(server.calls(create).isEmpty)
        // and one the server refused neither
        server.setOffline("u1", false)
        await seconds(20)
        server.failNext(create, 422, "invitee_not_member")
        await #expect(throws: LiveChatError.self) { try await nico.chat.showCode() }
        await seconds(130)
        #expect(nico.recorder.log.isEmpty)
        #expect(nico.chat.canHost)
    }

    /// Cut on its way there: the iPhone can't tell, and asking again makes the room.
    @Test func whatNeverArrivedIsMadeTheSecondTime() async throws {
        let nico = await phone("u1")
        server.failNext(create, 0, "")
        nico.recorder.around = invited()
        nico.recorder.begin("rec-1")
        await soon { !self.server.calls(create).isEmpty }
        await seconds(40)
        await soon { nico.chat.room?.isHostHere == true }
        await seconds(60)
        #expect(nico.recorder.log.isEmpty)
        #expect(server.rooms.count == 1 && server.rooms[0].invited == ["u2"])
    }

    @Test func theOwnLostRoomCannotBeJoinedAsAGuest() async throws {
        let nico = await unheard(offline: true)
        await seconds(61)
        server.fail(create, true)
        server.setOffline("u1", false)
        await seconds(35)
        await soon { nico.chat.liveMeetings.count == 1 }
        await #expect(throws: LiveChatError.busy) { try await nico.chat.join(nico.chat.liveMeetings[0]) }
        #expect(nico.recorder.log == ["pause"])
    }

    /// Thrown out by whoever took over: the server no longer says which room it is.
    @Test func thrownOutOfTheRoomThatWasNeverHeardOf() async throws {
        let nico = await unheard(offline: true)
        await seconds(61)
        let room = server.rooms[0]
        room.host = "u2"; room.hostDevice = "other"; room.epoch = 2; room.devices = ["u2": ["other"]]; room.banned = ["u1"]
        server.setOffline("u1", false)
        await seconds(35)
        await soon { nico.recorder.log == ["pause", "stop"] }
        #expect(nico.chat.recordingHold == nil)
    }

    /// iOS called it "never sent", and it was: the list of rooms has it as soon as the server is there again.
    @Test func aRoomNobodyKnewOfIsFoundInTheList() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.loseAnswer(create, offline: true, as: URLError(.notConnectedToInternet))
        await #expect(throws: LiveChatError.offline) { try await nico.chat.showCode() }
        #expect(server.rooms.count == 1)
        server.setOffline("u1", false)
        await seconds(20)
        await soon { nico.chat.room?.isHostHere == true }
        #expect(server.rooms.count == 1)
        #expect(server.calls("/heartbeat", user: "u1").first?.body["hostEpoch"] as? Int == 1)
    }

    /// Not this iPhone's room and nothing of its own unanswered: record on without a chat.
    @Test(arguments: [true, false]) func someoneElsesRoomLeavesTheRecordingAlone(_ visible: Bool) async throws {
        let max = await phone("u2"), nico = await phone("u1")
        max.recorder.begin("same")
        _ = try await max.chat.showCode()
        if visible { try await max.chat.invite(["u1"]) }
        // the list came before that room, so only the refusal tells
        nico.recorder.begin("same")
        await soon { !nico.chat.autoPending }
        await #expect(throws: LiveChatError.roomExists) { try await nico.chat.showCode() }
        await seconds(130)
        // and seeing it in the list later changes nothing
        server.setOffline("u1", true)
        server.setOffline("u1", false)
        await seconds(130)
        await soon { nico.chat.connection == .online }
        #expect(nico.recorder.log.isEmpty && !nico.chat.holdsRecording)
        #expect(server.rooms.count == 1 && server.rooms[0].host == "u2")
    }

    /// The same, and someone has taken over by then: this one stops as soon as the server says so.
    @Test func aRoomNobodyKnewOfAndASuccessor() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.loseAnswer(create, offline: true, as: URLError(.notConnectedToInternet))
        await #expect(throws: LiveChatError.offline) { try await nico.chat.showCode() }
        let room = server.rooms[0]
        room.host = "u2"; room.hostDevice = "other"; room.epoch = 2; room.devices = ["u2": ["other"]]
        server.setOffline("u1", false)
        await seconds(20)
        await soon { nico.recorder.log == ["pause", "stop"] }
        #expect(nico.chat.closed?.reason == .takenOver)
    }

    /// Signed in again while the request hangs: its answer gets lost with the old session.
    @Test func signingInAgainWhileTheAnswerIsOnItsWay() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        await soon { !nico.chat.autoPending }
        server.hang("u1", true)
        let code = Task { try? await nico.chat.showCode() }
        await soon { nico.chat.opening != nil }
        await settle()
        var again = nico.account
        again.accessToken = "session:u1#2"
        await nico.chat.setAccount(again)
        server.loseAnswer(create, times: 2)
        server.hang("u1", false)
        _ = await code.value
        await seconds(20)
        await soon { nico.chat.room?.isHostHere == true }
        #expect(server.rooms.count == 1)
        await seconds(60)
        #expect(nico.recorder.log.isEmpty)
    }

    // MARK: Stop, off and signed out before the answer

    @Test(arguments: [false, true]) func stoppingEndsTheRoomThatWasNeverHeardOf(_ offline: Bool) async throws {
        let max = await phone("u2")
        let nico = await unheard(offline: offline)
        let made = server.calls(create).count
        nico.recorder.end()
        await nico.chat.stopsSent()
        if offline {
            #expect(server.rooms.count == 1)
            server.setOffline("u1", false)
            await seconds(20)
        }
        await soon { self.server.rooms.isEmpty }
        await soon { max.chat.liveMeetings.isEmpty }
        // asked for once, never made again
        #expect(server.calls(create).count == made)
        await seconds(60)
        #expect(server.rooms.isEmpty)
        #expect(nico.defaults.data(forKey: LiveChat.stopsKey) == nil)
    }

    enum Goodbye: CaseIterable { case off, signedOut }
    private func part(_ phone: Phone, _ how: Goodbye) async { if how == .off { await phone.chat.setEnabled(false) } else { await phone.chat.setAccount(nil) } }

    @Test(arguments: Goodbye.allCases) func offEndsTheRoomThatWasNeverHeardOf(_ how: Goodbye) async throws {
        let nico = await unheard(offline: false), made = server.calls(create).count
        await part(nico, how)
        #expect(server.rooms.isEmpty)
        let before = server.calls.count
        await seconds(130)
        #expect(nico.recorder.log.isEmpty && nico.recorder.live?.id == "rec-1")
        #expect(server.calls.count == before)
        #expect(server.calls(create).count == made)
    }

    @Test(arguments: Goodbye.allCases) func offWithoutTheServerSavesTheRecordingAtTheMinute(_ how: Goodbye) async throws {
        let nico = await unheard(offline: true)
        await seconds(20)
        await part(nico, how)
        server.setOffline("u1", false)
        let before = server.calls.count
        await seconds(39)
        #expect(nico.recorder.log.isEmpty)
        await seconds(1)
        await soon { nico.recorder.log == ["stop"] }
        await seconds(60)
        #expect(server.calls.count == before)
    }

    @Test func theSessionExpiresBeforeTheAnswer() async throws {
        let nico = await unheard(offline: false)
        server.signOut("u1")
        await seconds(60)
        await soon { nico.recorder.log == ["pause"] && nico.chat.recordingHold == .signedOut }
        server.signIn("u1")
        var again = nico.account
        again.accessToken = "session:u1#2"
        await nico.chat.setAccount(again)
        await soon { nico.chat.recordingHold == .ready }
        #expect(nico.recorder.log == ["pause"])
        #expect(server.rooms.count == 1)
    }

    /// The next recording has nothing to do with the last one's room.
    @Test func aNewRecordingIsFreeOfTheOldAnswer() async throws {
        let nico = await unheard(offline: true)
        nico.recorder.end()
        nico.recorder.around = []
        nico.recorder.begin("rec-2")
        await seconds(130)
        #expect(nico.recorder.log.isEmpty && nico.recorder.live?.id == "rec-2")
    }

    // MARK: Stop without a connection

    @Test func stoppingWhatNobodyTookOverClosesItsRoom() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        server.loseHost(server.rooms[0], offerTo: nil)
        await nico.chat.beat()
        await soon { nico.chat.recordingHold == .nobodyRecords(until: nil) }
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(server.calls("/stop").last?.body["hostEpoch"] as? Int == 1)
        #expect(server.rooms.isEmpty)
    }

    /// The recorder broke, the person didn't stop: whoever is being asked may still take over.
    @Test func aBrokenRecorderLeavesTheRoomToTheOthers() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        server.loseHost(server.rooms[0], offerTo: nil)
        await nico.chat.beat()
        await soon { nico.chat.recordingHold == .nobodyRecords(until: nil) }
        nico.recorder.fail()
        await settle()
        #expect(server.calls("/stop").isEmpty && server.rooms.count == 1)
        #expect(!nico.chat.holdsRecording)
    }

    @Test func aStopIsTriedAgainWhileTheStreamStaysOpen() async throws {
        let nico = await phone("u1")
        nico.recorder.begin("rec-1")
        _ = try await nico.chat.showCode()
        server.fail("/stop", true)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(server.rooms.count == 1)
        server.fail("/stop", false)
        await seconds(40)
        #expect(server.rooms.isEmpty)
        #expect(server.calls("GET /v1/events", user: "u1").count == 1)
    }

    // MARK: Taking over

    /// Max is asked, says yes, and the yes that comes back gets lost with the connection.
    @Test func aSecondTapFindsTheRoleItAlreadyHas() async throws {
        let max = await phone("u2")
        let nico = await unheard(offline: false)
        await seconds(6)
        await soon { max.chat.liveMeetings.count == 1 && nico.chat.room != nil }
        try await max.chat.join(max.chat.liveMeetings[0])
        let room = server.rooms[0]
        server.setOffline("u1", true)
        server.loseHost(room, offerTo: "u2")
        await soon { max.chat.takeover != nil }
        server.deafen("u2", true)
        server.loseAnswer("/host/claim")
        server.fail("GET /v1/chat/rooms/\(room.id)", true)
        let tap = Task { try await max.chat.acceptTakeover() }
        for _ in 0..<6 { await settle(5); clock.advance(1) }
        await #expect(throws: (any Error).self) { try await tap.value }
        #expect(max.recorder.log.isEmpty)
        #expect(room.host == "u2" && room.epoch == 2)
        server.fail("GET /v1/chat/rooms/\(room.id)", false)
        try await max.chat.acceptTakeover()
        #expect(max.recorder.log == ["start"])
        #expect(room.epoch == 2)
        // the server heard of the recording before the microphone went on
        #expect(server.calls("/heartbeat", user: "u2").last?.body["hostEpoch"] as? Int == 2)
        #expect(max.chat.room?.isHostHere == true)
    }

    @Test func theRoleAloneIsNotEnoughToRecord() async throws {
        let max = await phone("u2")
        let nico = await unheard(offline: false)
        await seconds(6)
        await soon { max.chat.liveMeetings.count == 1 && nico.chat.room != nil }
        try await max.chat.join(max.chat.liveMeetings[0])
        server.setOffline("u1", true)
        server.loseHost(server.rooms[0], offerTo: "u2")
        await soon { max.chat.takeover != nil }
        server.loseAnswer("/host/claim")
        server.fail("/heartbeat", true)
        let tap = Task { try await max.chat.acceptTakeover() }
        for _ in 0..<6 { await settle(5); clock.advance(1) }
        await #expect(throws: (any Error).self) { try await tap.value }
        #expect(max.recorder.log.isEmpty)
    }

    // MARK: What the successor finds afterwards

    @Test func theSuccessorsMeetingHasTheRoomsSavedItems() async throws {
        let max = await phone("u2")
        let nico = await phone("u1")
        nico.recorder.around = invited()
        nico.recorder.begin("rec-1")
        await soon { max.chat.liveMeetings.count == 1 && nico.chat.room != nil }
        // before Max was there: never his
        try await nico.chat.saveNote("vorher")
        try await max.chat.join(max.chat.liveMeetings[0])
        try await nico.chat.saveNote("gemeinsam")
        let room = server.rooms[0]
        try await nico.chat.transferHost(to: "u2")
        await soon { max.chat.takeover?.reason == .transfer }
        try await max.chat.acceptTakeover()
        #expect(max.recorder.live?.id == "taken-over")
        try await max.chat.saveNote("danach")
        max.recorder.end()
        await max.chat.stopsSent()
        try await max.chat.loadSaved(meetingId: "taken-over")
        #expect(max.chat.savedByMeeting["taken-over"]?.items.map(\.text) == ["gemeinsam", "danach"])
        #expect(max.chat.savedByMeeting["taken-over"]?.rooms.map(\.id) == [room.id])
        // the link stays on this iPhone and is only ids
        #expect(!server.calls.contains { "\($0.query)\($0.body)".contains("taken-over") })
        #expect(!"\(max.defaults.dictionaryRepresentation())".contains("gemeinsam"))
        // still there after a relaunch, and never asked of another team
        let link = server.client("u2")
        let later = LiveChat(recorder: FakeRecorder(), notifier: FakeNotifier(), folder: max.folder, defaults: max.defaults, http: link, events: link)
        await later.setAccount(max.account)
        later.setForeground(true)
        await soon { later.availability == .ready }
        try await later.loadSaved(meetingId: "taken-over")
        #expect(later.savedByMeeting["taken-over"]?.items.count == 2)
        var other = max.account
        other.orgId = "org-2"
        await later.setAccount(other)
        await soon { later.availability == .ready }
        let before = server.calls.count
        try await later.loadSaved(meetingId: "taken-over")
        #expect(!server.calls[before...].contains { $0.query.contains(room.id) })
        // the first host's own meeting is found as ever, and he learns nothing new
        try await nico.chat.loadSaved(meetingId: "rec-1")
        #expect(nico.chat.savedByMeeting["rec-1"]?.items.map(\.text) == ["vorher", "gemeinsam", "danach"])
    }
}
