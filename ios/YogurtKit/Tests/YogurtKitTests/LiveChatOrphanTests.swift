import Foundation
import Testing
@testable import YogurtKit

@MainActor private func settle(_ n: Int = 30) async { for _ in 0..<n { try? await Task.sleep(for: .milliseconds(1)) } }

/// The app dies while this iPhone is host, and the person taps Record again. Nobody keeps the old room alive, so the server would ask
/// somebody else to record beside this iPhone. Only the iPhone's own old turn may be ended for that, never anybody else's.
@MainActor @Suite struct LiveChatOrphanTests {
    let server = FakeChatServer(), clock = TestClock()
    enum Old: CaseIterable { case active, handover, frozen }

    private func plug(_ user: String) -> Plug { let link = server.client(user); return Plug(http: link, stream: link) }
    private func phone(_ user: String) async -> (Phone, Plug) {
        let plug = plug(user), email = server.people.first { $0.id == user }!.email
        return (await Phone(user, email: email, org: "org-1", at: URL(string: "https://mb.example.com")!, http: plug, events: plug, clock: clock), plug)
    }
    private func seconds(_ n: Int) async { for _ in 0..<n { clock.advance(1); await settle(2) } }
    private var around: [LiveChatOccasion] {
        [LiveChatOccasion(title: "Acme GmbH", startsAt: clock.now, endsAt: clock.now.addingTimeInterval(3600), inviteeEmails: ["max@team.example"], isShared: true)]
    }
    private func stops() -> [String] { server.calls("/stop", user: "u1").map { "\($0.path.split(separator: "/")[3]) \($0.body["hostEpoch"] as? Int ?? 0)" } }
    private func turns(_ phone: Phone) -> String { phone.defaults.data(forKey: "liveChatTurns").map { String(decoding: $0, as: UTF8.self) } ?? "" }

    /// Nico hosts with Max in the chat, and then his app is gone without a word.
    private func crashed(_ old: Old) async throws -> (nico: Phone, max: Phone, room: FakeChatServer.Room) {
        let (max, _) = await phone("u2"), (nico, line) = await phone("u1")
        nico.recorder.around = around
        nico.recorder.begin("rec-1")
        await soon { nico.chat.room != nil && !nico.chat.autoPending && max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        let room = server.rooms[0]
        line.pull()
        switch old {
        case .active: break
        case .handover: server.loseHost(room, offerTo: "u2")
        case .frozen: server.loseHost(room, offerTo: nil)
        }
        return (nico, max, room)
    }
    private func relaunch(_ dead: Phone, account: ServerAccountState? = nil, user: String = "u1", enabled: Bool = true) async -> (Phone, Plug) {
        let plug = plug(user), phone = await dead.relaunched(http: plug, clock: clock, account: account, user: user, enabled: enabled)
        phone.recorder.around = around
        return (phone, plug)
    }
    /// Max records in the old room, and so does Nico in a recording of his own.
    private func bothGoOn(_ nico: Phone, _ max: Phone, _ room: FakeChatServer.Room) {
        #expect(server.rooms.contains { $0 === room } && room.host == "u2" && max.chat.room?.isHostHere == true)
        #expect(max.recorder.log == ["start"] && max.recorder.live?.isPaused == false)
        #expect(nico.recorder.log.isEmpty && nico.recorder.live?.isPaused == false)
    }

    @Test(arguments: Old.allCases) func aNewRecordingEndsTheRoomOfTheDeadOne(_ old: Old) async throws {
        let (dead, max, room) = try await crashed(old)
        let (nico, _) = await relaunch(dead)
        #expect(stops().isEmpty)
        nico.recorder.begin("rec-2")
        await soon("the old chat is over") { max.chat.closed?.roomId == room.id && max.chat.closed?.reason == .ended }
        await soon { nico.chat.room?.isHostHere == true && max.chat.liveMeetings.count == 1 }
        #expect(server.rooms.map(\.meetingId) == ["rec-2"])
        await seconds(300)
        #expect(stops() == ["\(room.id) 1"])
        #expect(server.calls("/stop").first?.body["deviceId"] as? String == nico.defaults.string(forKey: "liveChatDeviceId"))
        #expect(max.chat.takeover == nil && max.recorder.log.isEmpty)
        // the new recording is never touched, and no microphone goes on by itself
        #expect(nico.recorder.log.isEmpty && nico.recorder.asked == 0 && nico.recorder.live?.isPaused == false)
        #expect(server.calls("/host/claim").isEmpty)
    }

    /// The recording starts before there is a connection, and the stop doesn't get through at first, not even before the app dies again.
    @Test func theOldRoomEndsOnceTheServerAnswers() async throws {
        let (dead, _, room) = try await crashed(.frozen)
        server.setOffline("u1", true)
        let link = plug("u1"), nico = await dead.relaunched(http: link, clock: clock, enabled: false)
        await nico.chat.setEnabled(true)
        nico.recorder.begin("rec-2")
        await settle()
        #expect(server.rooms.count == 1)
        server.fail("/stop", true)
        server.setOffline("u1", false)
        await seconds(20)
        await soon { !self.stops().isEmpty }
        #expect(server.rooms.contains { $0 === room })
        link.pull()
        server.fail("/stop", false)
        _ = await relaunch(nico)
        await soon("the old chat is over") { !self.server.rooms.contains { $0 === room } }
        #expect(Set(stops()) == ["\(room.id) 1"])
    }

    @Test func withoutANewRecordingNothingIsEnded() async throws {
        let (dead, max, room) = try await crashed(.frozen)
        let (nico, _) = await relaunch(dead)
        await seconds(60)
        // a thought spoken alone isn't the meeting
        nico.recorder.begin("note-1", isPrivate: true)
        await seconds(60)
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(stops().isEmpty && server.rooms.first === room)
        await soon { max.chat.takeover?.reason == .frozen }
        try await max.chat.acceptTakeover()
        #expect(max.recorder.live?.isPaused == false && nico.recorder.log.isEmpty)
    }

    /// He takes the old room back with a tap: his recording for it is new too, and the room is this one's now.
    @Test func theOldRoomTakenBackIsNotEnded() async throws {
        let (dead, _, room) = try await crashed(.frozen)
        let (nico, _) = await relaunch(dead)
        try await nico.chat.join(try #require(nico.chat.liveMeetings.first))
        try await nico.chat.acceptTakeover()
        await seconds(150)
        // everything is read again
        nico.chat.stopRunner(); nico.chat.updateRunner()
        await seconds(150)
        #expect(nico.recorder.log == ["start"] && nico.chat.room?.isHostHere == true)
        #expect(stops().isEmpty && server.rooms.first === room && room.epoch == 2)
        // off and on again without the server: the recording runs out its minute, and is no new one
        server.setOffline("u1", true)
        await nico.chat.setEnabled(false)
        server.setOffline("u1", false)
        await nico.chat.setEnabled(true)
        await soon { nico.chat.connection == .online }
        await seconds(30)
        #expect(stops().isEmpty && nico.recorder.log == ["start"])
    }

    @Test func maxHasItAlready() async throws {
        let (dead, max, room) = try await crashed(.handover)
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        let (nico, _) = await relaunch(dead)
        nico.recorder.begin("rec-2")
        await seconds(300)
        #expect(stops().isEmpty)
        bothGoOn(nico, max, room)
    }

    /// Max had it and is gone as well: his to take back.
    @Test func maxHadItAndLostIt() async throws {
        let (dead, max, room) = try await crashed(.handover)
        await soon { max.chat.takeover != nil }
        try await max.chat.acceptTakeover()
        server.setOffline("u2", true)
        server.loseHost(room, offerTo: nil)
        let (nico, _) = await relaunch(dead)
        nico.recorder.begin("rec-2")
        await seconds(120)
        #expect(stops().isEmpty && server.rooms.contains { $0 === room })
    }

    /// The new recording's own room is on the list before its answer is here.
    @Test func theNewRoomIsNotALeftover() async throws {
        let (dead, _, room) = try await crashed(.frozen)
        let (nico, _) = await relaunch(dead)
        server.holdAnswer("POST /v1/chat/rooms", true)
        nico.recorder.begin("rec-2")
        await soon { self.server.rooms.contains { $0.meetingId == "rec-2" } && !self.server.rooms.contains { $0 === room } }
        nico.chat.stopRunner(); nico.chat.updateRunner()
        await settle()
        server.holdAnswer("POST /v1/chat/rooms", false)
        await soon { nico.chat.room?.isHostHere == true }
        await seconds(60)
        #expect(stops() == ["\(room.id) 1"] && server.rooms.map(\.meetingId) == ["rec-2"])
    }

    /// Max is faster by a moment: this iPhone's list still says that nobody has it.
    @Test func maxTakesItJustBeforeTheStop() async throws {
        let (dead, max, room) = try await crashed(.handover)
        let (nico, _) = await relaunch(dead)
        await soon { max.chat.takeover != nil }
        server.deafen("u1", true)
        try await max.chat.acceptTakeover()
        nico.recorder.begin("rec-2")
        await seconds(300)
        // refused once, and never asked with the turn he has
        #expect(stops() == ["\(room.id) 1"])
        bothGoOn(nico, max, room)
    }

    /// Nico's Mac took the room over: his, but not this iPhone's, in every state it can get into. `heard`: this iPhone is in the
    /// room as well and sees the newer turn.
    @Test(arguments: Old.allCases, [false, true]) func hisMacHasIt(_ now: Old, heard: Bool) async throws {
        let (dead, _, room) = try await crashed(.frozen)
        room.hostDevice = "mac"; room.epoch = 2; room.state = "active"; room.devices["u1"] = heard ? ["mac", "x"] : nil
        if now != .active { room.state = now == .handover ? "handover" : "frozen"; room.offeredTo = now == .handover ? "u2" : nil }
        let (nico, _) = await relaunch(dead)
        nico.recorder.begin("rec-2")
        await seconds(300)
        // once nobody has it, the view names no device or turn to somebody outside: asked once with the old turn, and refused
        #expect(stops() == (now == .active || heard ? [] : ["\(room.id) 1"]))
        #expect(server.rooms.contains { $0 === room } && room.epoch == 2)
        #expect(nico.recorder.log.isEmpty && nico.recorder.live?.isPaused == false)
    }

    /// Back within the minute after a claim whose answer the dead app never got: the room names this iPhone and its newer turn.
    @Test func aTurnTheDeadAppNeverHeardOf() async throws {
        let (dead, _, room) = try await crashed(.active)
        room.epoch = 2
        let (nico, _) = await relaunch(dead)
        await settle()
        server.loseHost(room, offerTo: "u2")
        nico.recorder.begin("rec-2")
        await soon("the old chat is over") { !self.server.rooms.contains { $0 === room } }
        #expect(stops() == ["\(room.id) 2"])
    }

    enum Else: CaseIterable { case otherTeam, otherServer, otherPerson, off }
    @Test(arguments: Else.allCases) func signedInDifferentlyOrOff(_ how: Else) async throws {
        let (dead, _, room) = try await crashed(.frozen)
        let before = server.calls.count
        var account = dead.account
        switch how {
        case .otherTeam: account.orgId = "org-2"
        case .otherServer: account.baseURL = URL(string: "https://other.example.com")!
        case .otherPerson: account.email = "eva@team.example"; room.invited.insert("u3")
        case .off: break
        }
        let (nico, _) = await relaunch(dead, account: account, user: how == .otherPerson ? "u3" : "u1", enabled: how != .off)
        nico.recorder.begin("rec-2")
        await seconds(60)
        #expect(!server.calls[before...].contains { $0.path.hasSuffix("/stop") })
        #expect(server.rooms.contains { $0 === room })
        if how == .off { #expect(!server.calls[before...].contains { $0.user == "u1" }) }
    }

    /// The recorder broke, and he taps Record again in the same app: the same two recordings without it.
    @Test func theRecorderBrokeAndHeRecordsAgain() async throws {
        let (max, _) = await phone("u2"), (nico, _) = await phone("u1")
        nico.recorder.around = around
        nico.recorder.begin("rec-1")
        await soon { nico.chat.room != nil && !nico.chat.autoPending && max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        await soon { nico.chat.room?.participants.count == 2 }
        let room = server.rooms[0]
        nico.recorder.fail()
        await settle()
        #expect(stops().isEmpty)
        nico.recorder.begin("rec-2")
        await soon("the old chat is over") { !self.server.rooms.contains { $0 === room } }
        await soon { nico.chat.room?.isHostHere == true }
        await seconds(60)
        #expect(stops() == ["\(room.id) 1"] && server.rooms.map(\.meetingId) == ["rec-2"])
        #expect(nico.recorder.log.isEmpty)
    }

    /// The role goes to somebody else while the microphone for it is starting: that room isn't this iPhone's leftover.
    @Test func theRoleIsLostWhileTheMicrophoneStarts() async throws {
        let (dead, max, room) = try await crashed(.handover)
        await soon { max.chat.takeover != nil }
        max.recorder.starting = { [server] in
            server.loseHost(room, offerTo: nil)
            await max.chat.beat()
        }
        await #expect(throws: LiveChatError.takeoverGone) { try await max.chat.acceptTakeover() }
        await seconds(30)
        #expect(server.calls("/stop").isEmpty && server.rooms.first === room)
        #expect(max.recorder.live == nil && dead.user == "u1")
    }

    /// Max took the role, his microphone didn't start, and he taps Record himself. The role is his iPhone's all the same: left alone,
    /// the room would go to somebody else beside his recording. The Mac does the same.
    @Test func aTakeoverThatNeverRecordedAndThenARecordingOfHisOwn() async throws {
        let (_, max, room) = try await crashed(.handover)
        await soon { max.chat.takeover != nil }
        // alone in the chat, the room would end at once
        room.devices["u3"] = ["eva"]; room.joinOrder.append("u3")
        max.recorder.starts = false
        await #expect(throws: LiveChatError.microphoneOff) { try await max.chat.acceptTakeover() }
        await seconds(30)
        // until then it is there for the others
        #expect(server.calls("/stop").isEmpty && server.rooms.first === room)
        max.recorder.begin("rec-max")
        await soon("the old chat is over") { !self.server.rooms.contains { $0 === room } }
        await seconds(60)
        #expect(server.calls("/stop").map { "\($0.user) \($0.body["hostEpoch"] as? Int ?? 0)" } == ["u2 2"])
        #expect(max.recorder.log == ["start"] && max.recorder.live?.isPaused == false)
    }

    @Test func onlyIdsAreKeptAndNotForLong() async throws {
        let (nico, _) = await phone("u1")
        nico.recorder.around = around
        nico.recorder.begin("rec-1")
        await soon { nico.chat.room != nil && !nico.chat.autoPending }
        let kept = turns(nico)
        #expect(kept.contains(server.rooms[0].id))
        for secret in ["Acme", "session", "team.example", "u1", "u2", "Nico"] { #expect(!kept.contains(secret), "\(secret)") }
        // stopped
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(turns(nico).isEmpty)
        // given away
        nico.recorder.begin("rec-2")
        await soon { nico.chat.room != nil && !nico.chat.autoPending }
        let room = server.rooms[0]
        room.host = "u2"; room.hostDevice = "other"; room.epoch = 2
        nico.chat.stopRunner(); nico.chat.updateRunner()
        await soon { nico.chat.connection == .online && self.turns(nico).isEmpty }
        try await nico.chat.leave()
        // turned off
        nico.recorder.begin("rec-3")
        await soon { nico.chat.room?.isHostHere == true }
        #expect(!turns(nico).isEmpty)
        await nico.chat.setEnabled(false)
        #expect(turns(nico).isEmpty)
    }
}
