import Foundation
import Testing
@testable import YogurtKit

/// iPhones (this package) and Macs (the desktop app's own live chat) in one room of the real server code over HTTP.
/// See app/test/liveChatCross.test.ts, which serves all but the iPhones. Skipped without it.
private let crossServer = ProcessInfo.processInfo.environment["LIVE_CHAT_CROSS_SERVER"].flatMap(URL.init(string:))

private struct Person: Codable { let id, email, name: String }

private func order(_ what: String, _ body: [String: JSONValue] = [:]) async throws -> JSONValue {
    var request = URLRequest(url: crossServer!.appending(path: "__test").appending(path: what))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    let (data, response) = try await URLSession.shared.data(for: request)
    let answer = try JSONDecoder().decode(JSONValue.self, from: data)
    try #require((response as? HTTPURLResponse)?.statusCode == 200, "\(what): \(answer)")
    return answer
}

private extension JSONValue {
    var string: String? { stringValue }
    var list: [JSONValue] { if case .array(let a) = self { a } else { [] } }
    var int: Int? { if case .number(let n) = self { Int(n) } else { nil } }
    var on: Bool { self == .bool(true) }
    func at(_ path: String) -> JSONValue { path.split(separator: ".").reduce(self) { $0[String($1)] ?? .null } }
}

/// A Mac behind the test server, worked like its page works it.
@MainActor private struct DeskMac {
    let name: String, person: Person

    init(_ person: Person, org: String) async throws {
        self.person = person
        name = "mac of \(person.name)"
        _ = try await order("open", ["mac": .string(name), "org": .string(org),
                                     "user": .object(["id": .string(person.id), "name": .string(person.name), "email": .string(person.email)])])
    }
    func tell(_ what: String, _ more: [String: JSONValue] = [:]) async throws -> JSONValue { try await order(what, more.merging(["mac": .string(name)]) { a, _ in a }) }
    @discardableResult func call(_ method: String, _ args: JSONValue...) async throws -> JSONValue { try await tell("call", ["method": .string(method), "args": .array(args)]) }
    /// The same, and it has to work.
    @discardableResult func done(_ method: String, _ args: JSONValue..., sourceLocation: SourceLocation = #_sourceLocation) async throws -> JSONValue {
        let r = try await tell("call", ["method": .string(method), "args": .array(args)])
        #expect(r.at("ok").on, "\(method): \(r)", sourceLocation: sourceLocation)
        return r.at("value")
    }
    func state() async throws -> JSONValue { try await tell("state") }
    func chat() async throws -> JSONValue { try await state().at("chat") }
    func messages() async throws -> [JSONValue] { try await chat().at("room.messages").list }
    func texts() async throws -> [String] { try await messages().compactMap { $0.at("text").string } }
    func log() async throws -> [String] { try await state().at("log").list.compactMap(\.string) }
    /// Its microphone is on.
    func records() async throws -> Bool { let r = try await state().at("recording"); return r != .null && !r.at("paused").on }
    func until(_ what: Comment? = nil, sourceLocation: SourceLocation = #_sourceLocation, _ check: (JSONValue) -> Bool) async throws {
        var last = JSONValue.null
        for _ in 0..<200 {
            last = try await chat()
            if check(last) { return }
            try await Task.sleep(for: .milliseconds(5))
        }
        Issue.record(what ?? "the Mac never got there: \(last)", sourceLocation: sourceLocation)
    }
}

@MainActor @Suite(.enabled(if: crossServer != nil), .serialized) struct LiveChatCrossTests {
    private let clock = TestClock()

    private struct Team { let org: String; let nico, max, eva: Person }
    private func team() async throws -> Team {
        let t = try await order("team")
        let p = t.at("people").list.map { Person(id: $0.at("id").string!, email: $0.at("email").string!, name: $0.at("name").string!) }
        return Team(org: t.at("org").string!, nico: p[0], max: p[1], eva: p[2])
    }
    private func phone(_ p: Person, _ team: Team) async -> (Phone, Plug) {
        let plug = Plug()
        return (await Phone(p.id, email: p.email, org: team.org, at: crossServer!, http: plug, events: plug, clock: clock), plug)
    }
    private func meeting(_ emails: String...) -> LiveChatOccasion {
        LiveChatOccasion(title: "Kundenstrategie", startsAt: clock.now, endsAt: clock.now.addingTimeInterval(3600), inviteeEmails: emails, isShared: true)
    }
    private func records(_ phone: Phone) -> Bool { phone.recorder.live.map { !$0.isPaused } ?? false }
    /// Everybody's time, and at every step only one microphone.
    private func pass(_ seconds: Int, _ phone: Phone, _ mac: DeskMac, sourceLocation: SourceLocation = #_sourceLocation) async throws {
        for step in 0..<seconds / 5 {
            // the server's clock first: a heartbeat can't arrive before it was sent
            _ = try await order("tick", ["ms": .number(5000)])
            clock.advance(5)
            try await Task.sleep(for: .milliseconds(30))
            _ = try await order("advance", ["ms": .number(5000)])
            try await Task.sleep(for: .milliseconds(10))
            let both = try await mac.records() && records(phone)
            #expect(!both, "two recordings after \(step * 5 + 5) s", sourceLocation: sourceLocation)
        }
    }
    private func calls(of p: Person) async throws -> [JSONValue] { try await order("wire").list.filter { $0.at("user").string == p.id } }
    /// What the server says to someone who asks without the app.
    private func ask(_ path: String, as p: Person, _ team: Team) async throws -> (Int, JSONValue) {
        var r = URLRequest(url: URL(string: crossServer!.absoluteString + path)!)
        r.setValue("Bearer session:\(p.id)", forHTTPHeaderField: "Authorization")
        r.setValue(team.org, forHTTPHeaderField: "X-MB-Org")
        let (data, response) = try await URLSession.shared.data(for: r)
        return ((response as! HTTPURLResponse).statusCode, try JSONDecoder().decode(JSONValue.self, from: data))
    }
    private let png = Data([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) + Data("pixels".utf8)

    /// Nico's Mac records; Max has his iPhone and is in.
    private func macHosts(_ team: Team) async throws -> (mac: DeskMac, phone: Phone, plug: Plug) {
        let mac = try await DeskMac(team.nico, org: team.org), (max, plug) = await phone(team.max, team)
        _ = try await mac.tell("record", ["id": "m1-\(team.org)", "title": "Kundenstrategie"].mapValues(JSONValue.string))
        try await mac.done("invite", .array([.string(team.max.id)]))
        await soon { max.chat.liveMeetings.count == 1 }
        try await max.chat.join(max.chat.liveMeetings[0])
        try await mac.until { $0.at("room.participants").list.count == 2 }
        return (mac, max, plug)
    }
    /// Nico's iPhone records; Max has his Mac and is in.
    private func phoneHosts(_ team: Team) async throws -> (phone: Phone, plug: Plug, mac: DeskMac) {
        let (nico, plug) = await phone(team.nico, team), mac = try await DeskMac(team.max, org: team.org)
        nico.recorder.around = [meeting(team.max.email, "kunde@customer.example")]
        nico.recorder.begin(UUID().uuidString.lowercased())
        try await mac.until { $0.at("liveMeetings").list.count == 1 }
        let id = try #require(try await mac.chat().at("liveMeetings").list.first).at("roomId")
        try await mac.done("join", .object(["roomId": id]))
        await soon { nico.chat.room?.participants.count == 2 }
        return (nico, plug, mac)
    }

    // MARK: Content

    @Test func aMeetingOnTheMacWithIPhonesInIt() async throws {
        let team = try await team()
        let mac = try await DeskMac(team.nico, org: team.org), (max, _) = await phone(team.max, team), (eva, _) = await phone(team.eva, team)
        let meetingId = "m1-\(team.org)"
        _ = try await mac.tell("record", ["id": .string(meetingId), "title": .string("Kundenstrategie")])
        try await mac.done("invite", .array([.string(team.max.id)]))
        await soon { max.chat.liveMeetings.count == 1 }

        // before joining: that it goes on, and nothing else
        try await mac.done("send", .object(["text": .string("vorher")]))
        let room = max.chat.liveMeetings[0].id
        #expect(max.chat.liveMeetings[0].title == "Kundenstrategie")
        #expect(max.chat.rooms[0].member == nil && max.chat.room == nil)
        #expect(eva.chat.liveMeetings.isEmpty)
        for path in ["messages", "messages?limit=1"] {
            #expect(try await ask("/v1/chat/rooms/\(room)/\(path)", as: team.max, team).0 == 403)
            #expect(try await ask("/v1/chat/rooms/\(room)/\(path)", as: team.eva, team).0 == 404)
        }
        #expect(try await ask("/v1/chat/rooms/\(room)", as: team.eva, team).0 == 404)
        try await max.chat.join(max.chat.liveMeetings[0])
        #expect(max.chat.room?.messages.isEmpty == true)
        #expect(max.chat.room?.isHostHere == false && max.chat.room?.host.userId == team.nico.id && max.chat.room?.invite == nil)

        // Mac to iPhone
        try await mac.done("send", .object(["text": .string("Untergrenze 40k @Max"), "mentions": .array([.string(team.max.id)])]))
        await soon { max.chat.room?.unread == LiveChatUnread(count: 1, mentions: 1) }
        max.chat.isReading = true
        await soon { max.chat.room?.unread == LiveChatUnread.none }
        let first = try #require(max.chat.room?.messages.first)
        #expect(first.text == "Untergrenze 40k @Max" && !first.isMine && first.author.userId == team.nico.id)
        let draft = try await mac.tell("addDraft", ["name": .string("Größe 1.png"), "mime": .string("image/png"), "base64": .string(png.base64EncodedString())])
        try await mac.done("send", .object(["text": .string(""), "files": .array([draft.at("value.token")])]))
        await soon { max.chat.room?.messages.last?.attachments.first?.name == "Größe 1.png" }
        let file = try #require(max.chat.room?.messages.last?.attachments.first)
        #expect(file.isImage)
        #expect(try Data(contentsOf: await max.chat.file(file)) == png)

        // iPhone to Mac
        try max.chat.send(LiveChatDraft(text: "Einverstanden 👩‍💻", replyToId: first.id, mentions: [team.nico.id]))
        try await mac.until { $0.at("room.messages").list.last?.at("text").string == "Einverstanden 👩‍💻" }
        let reply = try #require(try await mac.messages().last)
        #expect(reply.at("replyTo.excerpt").string == "Untergrenze 40k @Max" && reply.at("replyTo.authorName").string == team.nico.name)
        #expect(reply.at("mentionsMe").on)
        for emoji in ["👍🏽", "👩‍💻", "❤️"] {
            try await max.chat.react(emoji, to: first.id)
            try await mac.until("\(emoji) on the Mac") { $0.at("room.messages").list.first { $0.at("id").string == first.id }!.at("reactions").list.contains { $0.at("emoji").string == emoji } }
            try await mac.done("react", .string(first.id), .string(emoji))
            await soon("\(emoji) of both") { max.chat.room?.messages.first { $0.id == first.id }?.reactions.first { $0.emoji == emoji }?.userIds.count == 2 }
            // and taken back again, which only works with the very same characters
            try await max.chat.react(emoji, to: first.id)
            await soon("\(emoji) taken back") { max.chat.room?.messages.first { $0.id == first.id }?.reactions.first { $0.emoji == emoji }?.userIds == [team.nico.id] }
        }

        // kept items, both ways
        let due = Date(timeIntervalSince1970: 1_798_100_000)
        try await max.chat.createTask("Angebot", from: first.id, assignee: team.nico.id, dueAt: due)
        try await max.chat.saveNote("intern")
        try await mac.done("pin", .string(first.id), .bool(true))
        await soon { max.chat.room?.saved.count == 3 && max.chat.room?.messages.first { $0.id == first.id }?.isPinned == true }
        let kept = try await mac.chat().at("room.saved").list
        let task = try #require(kept.first { $0.at("kind").string == "task" })
        #expect(kept.count == 3 && task.at("assignee.id").string == team.nico.id && task.at("dueAt").int == 1_798_100_000_000)
        try await mac.done("updateSaved", task.at("id"), .object(["done": .bool(true)]))
        await soon { max.chat.room?.saved.first { $0.kind == "task" }?.task?.done == true }

        // name, pause
        try await mac.done("rename", .string("Preisrunde"))
        await soon { max.chat.room?.title == "Preisrunde" }
        _ = try await mac.tell("pause", ["on": .bool(true)])
        await soon { max.chat.room?.isPaused == true }
        _ = try await mac.tell("pause", ["on": .bool(false)])
        await soon { max.chat.room?.isPaused == false }

        // the Mac's QR on an iPhone; thrown out, and back in with the code to an empty chat
        let code = try await mac.done("showCode")
        let qr = String(try #require(code.at("qr").string).dropFirst(3))
        try await eva.chat.join(scanned: qr)
        #expect(eva.chat.room?.messages.isEmpty == true && eva.chat.room?.saved.isEmpty == true)
        try await mac.done("send", .object(["text": .string("mit Eva")]))
        await soon { eva.chat.room?.messages.map(\.text) == ["mit Eva"] }
        try await mac.done("removeParticipant", .string(team.eva.id))
        await soon { eva.chat.closed?.reason == .removed && eva.chat.liveMeetings.isEmpty }
        #expect(try await ask("/v1/chat/rooms/\(room)/messages", as: team.eva, team).0 != 200)
        try await eva.chat.join(code: code.at("code").string!)
        #expect(eva.chat.room?.messages.isEmpty == true)

        // over: the chat is gone everywhere, and what was kept is there for who was there
        _ = try await mac.tell("stop")
        await soon { max.chat.closed?.reason == .ended && eva.chat.closed?.reason == .ended }
        #expect(max.chat.closed?.savedItems == 3 && eva.chat.closed?.savedItems == 0)
        #expect(try await ask("/v1/chat/rooms/\(room)", as: team.max, team).0 == 404)
        try await max.chat.loadSaved(meetingId: meetingId)
        #expect(max.chat.savedByMeeting[meetingId]?.items.map(\.kind).sorted() == ["note", "pin", "task"])
        try await eva.chat.loadSaved(meetingId: meetingId)
        #expect(eva.chat.savedByMeeting[meetingId]?.items.isEmpty == true)
        #expect(max.recorder.log.isEmpty && eva.recorder.log.isEmpty)
    }

    @Test func aMeetingOnTheIPhoneWithMacsInIt() async throws {
        let team = try await team()
        let (nico, _) = await phone(team.nico, team), mac = try await DeskMac(team.max, org: team.org), other = try await DeskMac(team.eva, org: team.org)
        nico.recorder.around = [meeting(team.max.email, "kunde@customer.example")]
        let meetingId = UUID().uuidString.lowercased()
        nico.recorder.begin(meetingId)
        try await mac.until { $0.at("liveMeetings").list.count == 1 }
        await soon { nico.chat.room != nil }
        try nico.chat.send(LiveChatDraft(text: "vorher"))
        await soon { nico.chat.room?.sent.count == 1 }
        #expect(try await other.chat().at("liveMeetings").list.isEmpty)
        #expect(try await mac.chat().at("room") == .null)
        try await mac.done("join", .object(["roomId": .string(nico.chat.room!.id)]))
        #expect(try await mac.texts().isEmpty)
        #expect(try await mac.chat().at("room.invite") == .null)

        try nico.chat.send(LiveChatDraft(text: "Hallo @Max", mentions: [team.max.id], files: [LiveChatFile(name: "Größe 2.png", mimeType: "image/png", data: png)]))
        try await mac.until { $0.at("room.messages").list.count == 1 }
        let first = try #require(try await mac.messages().first)
        #expect(first.at("mentionsMe").on && first.at("files").list[0].at("name").string == "Größe 2.png")
        #expect(try await mac.done("image", first.at("files").list[0].at("id")).string == "data:image/png;base64,\(png.base64EncodedString())")
        try await mac.done("send", .object(["text": .string("Antwort"), "replyTo": first.at("id")]))
        await soon { nico.chat.room?.messages.last?.replyTo?.excerpt == "Hallo @Max" }
        try await mac.done("react", first.at("id"), .string("👍🏽"))
        await soon { nico.chat.room?.messages.first { $0.id == first.at("id").string }?.reactions.first?.userIds == [team.max.id] }
        try await mac.done("addTask", .object(["text": .string("Angebot"), "assigneeId": .string(team.nico.id), "dueAt": .number(1_798_100_000_000)]))
        await soon { nico.chat.room?.saved.first?.task?.dueAt == Date(timeIntervalSince1970: 1_798_100_000) }
        try await nico.chat.update(nico.chat.room!.saved[0], LiveChatSavedEdit(done: true))
        try await mac.until { $0.at("room.saved").list.first?.at("done").on == true }
        try await nico.chat.rename("Preisrunde")
        try await mac.until { $0.at("room.title").string == "Preisrunde" }
        nico.recorder.pause(true)
        try await mac.until { $0.at("room.phase").string == "paused" }
        nico.recorder.pause(false)
        try await mac.until { $0.at("room.phase").string == "recording" }

        // the iPhone's QR on a Mac
        let invite = try await nico.chat.showCode()
        try await other.done("join", .object(["code": .string(invite.qrPayload)]))
        #expect(try await other.texts().isEmpty)
        try nico.chat.send(LiveChatDraft(text: "mit Eva"))
        try await other.until { $0.at("room.messages").list.count == 1 }
        try await nico.chat.remove(team.eva.id)
        try await other.until { $0.at("closed.reason").string == "removed" && $0.at("room") == .null }
        try await other.done("join", .object(["code": .string(invite.code)]))
        #expect(try await other.texts().isEmpty)
        // deleted here, gone there
        try await nico.chat.delete(first.at("id").string!)
        try await mac.until { !$0.at("room.messages").list.contains { $0.at("text").string == "Hallo @Max" } }

        nico.recorder.end()
        try await mac.until { $0.at("closed.reason").string == "ended" && $0.at("room") == .null }
        try await mac.call("setSavedOpen", .bool(true))
        #expect(try await mac.done("savedFor", .string(meetingId)).list.compactMap { $0.at("text").string } == ["Angebot"])
        try await other.call("setSavedOpen", .bool(true))
        #expect(try await other.done("savedFor", .string(meetingId)).list.isEmpty)
        #expect(try await mac.log().isEmpty)
        // of the guests, nothing was ever sent
        #expect(try await !"\(order("wire"))".contains("customer"))
    }

    // MARK: The recording changes hands

    @Test func theIPhoneIsLostAndTheMacTakesOver() async throws {
        let team = try await team()
        let (nico, plug, mac) = try await phoneHosts(team)
        let original = nico.recorder.live!.id
        plug.pull()
        try await pass(70, nico, mac)
        #expect(nico.recorder.log == ["pause"])
        #expect(try await mac.chat().at("takeover.kind").string == "host_lost")
        #expect(try await mac.log().isEmpty)
        try await mac.done("acceptTakeover")
        #expect(try await mac.records())
        plug.plugIn()
        try await pass(15, nico, mac)
        await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver && nico.chat.liveMeetings.count == 1 }
        // back as a participant, and the role again only by asking
        try await nico.chat.join(nico.chat.liveMeetings[0])
        #expect(nico.chat.room?.isHostHere == false)
        try await nico.chat.requestHost()
        try await mac.until { $0.at("room.hostRequest.id").string == team.nico.id }
        try await mac.done("transferHost", .string(team.nico.id))
        await soon { nico.chat.takeover?.reason == .transfer }
        try await nico.chat.acceptTakeover()
        try await mac.until { $0.at("room.host") == .bool(false) }
        #expect(try await !mac.records())
        try await pass(70, nico, mac)
        #expect(nico.chat.room?.isHostHere == true && records(nico))
        // the room keeps the first recording's id: what is kept is found there
        try await nico.chat.saveNote("nach der Übergabe")
        nico.recorder.end()
        try await mac.until { $0.at("closed.reason").string == "ended" }
        try await nico.chat.loadSaved(meetingId: original)
        #expect(nico.chat.savedByMeeting[original]?.items.count == 1)
    }

    /// Nico's app dies while it records and he taps Record again: the Mac isn't asked to record the same meeting as well.
    @Test(arguments: [5, 65, 100]) func theIPhonesAppDiesAndItRecordsAgain(gone: Int) async throws {
        let team = try await team()
        let (dead, line, mac) = try await phoneHosts(team)
        let old = try #require(dead.chat.room?.id)
        line.pull()
        for _ in 0..<gone / 5 {
            _ = try await order("tick", ["ms": .number(5000)])
            clock.advance(5)
            _ = try await order("advance", ["ms": .number(5000)])
        }
        let nico = await dead.relaunched(http: Plug(), clock: clock)
        nico.recorder.around = [meeting(team.max.email)]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { nico.chat.room?.isHostHere == true }
        let new = try #require(nico.chat.room?.id)
        try await mac.until("the old chat is over, the new one is offered") { chat in
            chat.at("room") == .null && chat.at("liveMeetings").list.map { $0.at("roomId").string } == [new]
        }
        try await mac.done("join", .object(["roomId": .string(new)]))
        for _ in 0..<13 {
            try await pass(10, nico, mac)
            #expect(try await mac.chat().at("takeover") == .null)
        }
        #expect(old != new && records(nico) && nico.recorder.log.isEmpty)
        #expect(try await mac.log().isEmpty)
        #expect(try await calls(of: team.nico).filter { $0.at("call").string == "POST /v1/chat/rooms/\(old)/stop" }.map { $0.at("status").int } == [200])
        nico.recorder.end()
        await nico.chat.stopsSent()
    }

    @Test func theMacIsLostAndTheIPhoneTakesOver() async throws {
        let team = try await team()
        let (mac, max, plug) = try await macHosts(team)
        _ = try await mac.tell("offline", ["on": .bool(true)])
        try await pass(70, max, mac)
        #expect(try await mac.log() == ["pause m1-\(team.org)"])
        await soon { max.chat.takeover?.reason == .hostLost }
        // the server gives the role, and the answer never arrives
        plug.loseAnswer("/host/claim")
        try await max.chat.acceptTakeover()
        #expect(max.recorder.log == ["start"] && max.chat.room?.isHostHere == true)
        #expect((max.recorder.gap?.duration ?? 0) > 0)
        _ = try await mac.tell("offline", ["on": .bool(false)])
        try await pass(20, max, mac)
        #expect(try await mac.log() == ["pause m1-\(team.org)", "stop m1-\(team.org)"])
        let live = try await mac.chat().at("liveMeetings").list
        if let id = live.first?.at("roomId") { try await mac.done("join", .object(["roomId": id])) }
        try await mac.until { $0.at("room.host") == .bool(false) }
        try await mac.done("requestHost")
        await soon { max.chat.hostRequest?.userId == team.nico.id }
        try await max.chat.transferHost(to: team.nico.id)
        try await mac.until { $0.at("takeover.kind").string == "transfer" }
        #expect(records(max))
        try await mac.done("acceptTakeover")
        await soon { max.recorder.log == ["start", "stop"] }
        #expect(try await mac.records())
        try await pass(70, max, mac)
        #expect(try await mac.records())
        #expect(try await mac.chat().at("room.host").on)
        _ = try await mac.tell("stop")
        await soon { max.chat.closed?.reason == .ended }
    }

    @Test func nobodyTakesItAndTheRoomIsPurged() async throws {
        let team = try await team()
        let (mac, max, _) = try await macHosts(team)
        try await mac.done("send", .object(["text": .string("bald weg")]))
        _ = try await mac.tell("offline", ["on": .bool(true)])
        try await pass(70, max, mac)
        await soon { max.chat.takeover?.reason == .hostLost }
        await max.chat.declineTakeover()
        await soon { max.chat.room?.state == .frozen }
        #expect(throws: LiveChatError.frozen) { try max.chat.send(LiveChatDraft(text: "x")) }
        #expect(max.chat.room?.messages.map(\.text) == ["bald weg"])
        try await pass(310, max, mac)
        await soon { max.chat.closed?.reason == .ended && max.chat.room == nil && max.chat.liveMeetings.isEmpty }
        _ = try await mac.tell("offline", ["on": .bool(false)])
        try await pass(20, max, mac)
        // kept as it was, not left paused
        #expect(try await mac.log() == ["pause m1-\(team.org)", "stop m1-\(team.org)"])
        #expect(max.recorder.log.isEmpty)
    }

    // MARK: Answers that get lost

    /// Nico's iPhone asks for a room with Max in it, the server makes it, and the connection goes with the answer.
    private func unheard(_ team: Team, out: Bool) async throws -> (phone: Phone, plug: Plug, mac: DeskMac, room: String) {
        let (nico, plug) = await phone(team.nico, team), mac = try await DeskMac(team.max, org: team.org)
        plug.loseAnswer("POST /v1/chat/rooms", out: out)
        nico.recorder.around = [meeting(team.max.email)]
        nico.recorder.begin(UUID().uuidString.lowercased())
        try await mac.until { $0.at("liveMeetings").list.count == 1 }
        let room = try #require(try await mac.chat().at("liveMeetings").list.first).at("roomId").string!
        return (nico, plug, mac, room)
    }

    @Test func theIPhoneNeverHearsOfItsRoomAndTheMacTakesOver() async throws {
        let team = try await team()
        let (nico, plug, mac, room) = try await unheard(team, out: true)
        #expect(nico.chat.room == nil && records(nico))
        try await mac.done("join", .object(["roomId": .string(room)]))
        // `pass` looks for a second microphone at every step
        try await pass(55, nico, mac)
        #expect(records(nico))
        try await pass(15, nico, mac)
        #expect(nico.recorder.log == ["pause"] && nico.chat.recordingHold == .noConnection)
        #expect(try await mac.chat().at("takeover.kind").string == "host_lost")
        try await mac.done("acceptTakeover")
        #expect(try await mac.records())
        try await pass(20, nico, mac)
        plug.plugIn()
        try await pass(35, nico, mac)
        await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver }
        // the server's word for it: there is that room, and this iPhone isn't its host
        #expect(try await calls(of: team.nico).contains { $0.at("call").string == "POST /v1/chat/rooms" && $0.at("status").int == 409 && $0.at("error").string == "room_exists" })
        #expect(try await mac.records())
        #expect(try await ask("/v1/chat/rooms", as: team.max, team).1.at("rooms").list.count == 1)
        #expect(try await ask("/v1/chat/rooms/\(room)", as: team.max, team).1.at("room.member.hostEpoch").int == 2)
        _ = try await mac.tell("stop")
    }

    @Test func theIPhoneAsksAgainAndStaysTheHost() async throws {
        let team = try await team()
        let (nico, _, mac, room) = try await unheard(team, out: false)
        await soon { nico.chat.room?.id == room && nico.chat.room?.isHostHere == true }
        let made = try await calls(of: team.nico), again = try #require(made.lastIndex { $0.at("call").string == "POST /v1/chat/rooms" })
        #expect(made.filter { $0.at("call").string == "POST /v1/chat/rooms" }.map { $0.at("status").int } == [201, 200])
        // a heartbeat before anything else
        #expect(made[again + 1].at("call").string == "POST /v1/chat/rooms/\(room)/heartbeat" && made[again + 1].at("status").int == 200)
        try await mac.done("join", .object(["roomId": .string(room)]))
        try await pass(130, nico, mac)
        #expect(records(nico) && nico.recorder.log.isEmpty)
        #expect(try await mac.chat().at("takeover") == .null)
        #expect(try await ask("/v1/chat/rooms", as: team.max, team).1.at("rooms").list.count == 1)
        nico.recorder.end()
        try await mac.until { $0.at("closed.reason").string == "ended" }
    }

    /// The answer gets lost, and from then on a proxy answers for the server.
    @Test(arguments: [404, 403, 429]) func aProxysPageAfterTheLostAnswerAndTheMacTakesOver(_ status: Int) async throws {
        let team = try await team()
        let (nico, plug) = await phone(team.nico, team), mac = try await DeskMac(team.max, org: team.org)
        plug.loseAnswer("POST /v1/chat/rooms", out: true)
        nico.recorder.around = [meeting(team.max.email)]
        nico.recorder.begin(UUID().uuidString.lowercased())
        try await mac.until { $0.at("liveMeetings").list.count == 1 }
        plug.page("POST /v1/chat/rooms", status, "page not found")
        plug.plugIn()
        try await mac.done("join", .object(["roomId": try #require(try await mac.chat().at("liveMeetings").list.first).at("roomId")]))
        try await pass(70, nico, mac)
        #expect(nico.recorder.log == ["pause"])
        await #expect(throws: (any Error).self) { try await nico.chat.acceptTakeover() }
        try await mac.done("acceptTakeover")
        try await pass(120, nico, mac)
        #expect(try await mac.records())
        #expect(nico.recorder.log == ["pause"])
        plug.noPages()
        try await pass(35, nico, mac)
        await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver }
        #expect(try await mac.records())
        _ = try await mac.tell("stop")
    }

    /// For the iPhone the chat is off, for the Mac it goes on.
    @Test func theChatIsOffForTheIPhoneAndTheMacTakesOver() async throws {
        let team = try await team()
        let (nico, plug, mac) = try await phoneHosts(team)
        plug.page(" /v1/chat/", 503, "{\"error\":\"chat_key_unavailable\"}")
        plug.pull()
        plug.plugIn()
        try await pass(70, nico, mac)
        #expect(nico.recorder.log == ["pause"])
        await #expect(throws: (any Error).self) { try await nico.chat.acceptTakeover() }
        try await mac.done("acceptTakeover")
        try await pass(70, nico, mac)
        #expect(try await mac.records())
        plug.noPages()
        try await pass(35, nico, mac)
        await soon { nico.recorder.log == ["pause", "stop"] && nico.chat.closed?.reason == .takenOver }
        #expect(try await mac.records())
        _ = try await mac.tell("stop")
    }

    /// The Mac's person sees the chat end although the iPhone's first stop got a page for an answer.
    @Test func aStopAnsweredByAProxyStillEndsItOnTheMac() async throws {
        let team = try await team()
        let (nico, plug, mac) = try await phoneHosts(team)
        plug.page("/stop", 200, "<html>")
        nico.recorder.end()
        await nico.chat.stopsSent()
        #expect(try await mac.chat().at("room") != .null)
        plug.noPages()
        try await pass(10, nico, mac)
        try await mac.until { $0.at("closed.reason").string == "ended" && $0.at("room") == .null }
        #expect(try await mac.log().isEmpty)
    }

    /// Nobody was invited, and still someone can take over: Nico himself, on his Mac.
    @Test func aCodeNobodySawAndTheOwnMac() async throws {
        let team = try await team()
        let (nico, plug) = await phone(team.nico, team), mac = try await DeskMac(team.nico, org: team.org)
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { !nico.chat.autoPending }
        plug.loseAnswer("POST /v1/chat/rooms", out: true)
        await #expect(throws: LiveChatError.offline) { try await nico.chat.showCode() }
        try await mac.until { $0.at("liveMeetings").list.count == 1 }
        try await mac.done("join", .object(["roomId": try #require(try await mac.chat().at("liveMeetings").list.first).at("roomId")]))
        try await pass(70, nico, mac)
        #expect(nico.recorder.log == ["pause"])
        #expect(try await mac.chat().at("takeover") != .null)
        try await mac.done("acceptTakeover")
        #expect(try await mac.records())
        plug.plugIn()
        try await pass(35, nico, mac)
        await soon { nico.recorder.log == ["pause", "stop"] }
        #expect(try await mac.records())
        _ = try await mac.tell("stop")
    }

    @Test(arguments: [true, false]) func offBeforeTheIPhoneHeardOfItsRoom(_ out: Bool) async throws {
        let team = try await team()
        let (nico, plug, mac, room) = try await unheard(team, out: true)
        try await mac.done("join", .object(["roomId": .string(room)]))
        try await pass(20, nico, mac)
        if !out { plug.plugIn() }
        await nico.chat.setEnabled(false)
        plug.plugIn()
        let before = try await calls(of: team.nico).count
        if out {
            try await pass(50, nico, mac)
            #expect(nico.recorder.log == ["stop"])
            #expect(try await mac.chat().at("takeover.kind").string == "host_lost")
            try await mac.done("acceptTakeover")
            #expect(try await mac.records())
        } else {
            // the server ended it, so the recording is nobody else's
            try await mac.until { $0.at("closed.reason").string == "ended" }
            try await pass(70, nico, mac)
            #expect(records(nico) && nico.recorder.log.isEmpty)
        }
        #expect(try await calls(of: team.nico).count == before)
    }

    /// The server gives Max the role and he never hears of it: without a heartbeat with the new epoch it moves on.
    @Test func aClaimNobodyHeardOfIsGivenToTheNext() async throws {
        let team = try await team()
        let (mac, max, plug) = try await macHosts(team)
        _ = try await mac.tell("offline", ["on": .bool(true)])
        try await pass(70, max, mac)
        await soon { max.chat.takeover?.reason == .hostLost }
        plug.loseAnswer("/host/claim", out: true)
        let tap = Task { try await max.chat.acceptTakeover() }
        for _ in 0..<6 { try await Task.sleep(for: .milliseconds(20)); clock.advance(1) }
        await #expect(throws: LiveChatError.offline) { try await tap.value }
        #expect(max.recorder.log.isEmpty)
        _ = try await mac.tell("offline", ["on": .bool(false)])
        plug.plugIn()
        try await pass(20, max, mac)
        if let id = try await mac.chat().at("liveMeetings").list.first?.at("roomId") { try await mac.done("join", .object(["roomId": id])) }
        try await pass(70, max, mac)
        #expect(try await mac.chat().at("takeover") != .null)
        try await mac.done("acceptTakeover")
        #expect(try await mac.records())
        #expect(max.recorder.log.isEmpty)
        _ = try await mac.tell("stop")
    }

    // MARK: What the successor finds afterwards

    @Test func aMacThatTookOverFindsWhatWasSavedInItsOwnMeeting() async throws {
        let team = try await team()
        let (nico, _) = await phone(team.nico, team), mac = try await DeskMac(team.max, org: team.org), other = try await DeskMac(team.eva, org: team.org)
        nico.recorder.around = [meeting(team.max.email)]
        nico.recorder.begin(UUID().uuidString.lowercased())
        await soon { nico.chat.room != nil }
        try await nico.chat.saveNote("vorher")
        let room = nico.chat.room!.id
        try await mac.until { $0.at("liveMeetings").list.count == 1 }
        try await mac.done("join", .object(["roomId": .string(room)]))
        try await nico.chat.saveNote("gemeinsam")
        try await nico.chat.transferHost(to: team.max.id)
        try await mac.until { $0.at("takeover.kind").string == "transfer" }
        try await mac.done("acceptTakeover")
        let own = try #require(try await mac.state().at("recording.id").string)
        try await mac.done("addNote", .object(["text": .string("danach")]))
        await soon { nico.chat.room?.saved.count == 3 }
        _ = try await mac.tell("stop")
        for m in [mac, other] { try await m.call("setSavedOpen", .bool(true)) }
        #expect(try await mac.done("savedFor", .string(own)).list.compactMap { $0.at("text").string }.sorted() == ["danach", "gemeinsam"])
        // nobody else gets in by knowing the ids
        #expect(try await other.done("savedFor", .string(own)).list.isEmpty)
        #expect(try await ask("/v1/chat/saved?roomId=\(room)", as: team.eva, team).1.at("items").list.isEmpty)
        #expect(try await ask("/v1/chat/saved?roomId=\(room)", as: team.max, team).1.at("items").list.count == 2)
    }

    @Test func anIPhoneThatTookOverFindsWhatWasSavedInItsOwnMeeting() async throws {
        let team = try await team()
        let mac = try await DeskMac(team.nico, org: team.org), (max, _) = await phone(team.max, team), (eva, _) = await phone(team.eva, team)
        let original = "m1-\(team.org)"
        _ = try await mac.tell("record", ["id": .string(original), "title": .string("Kundenstrategie")])
        try await mac.done("invite", .array([.string(team.max.id)]))
        try await mac.done("addNote", .object(["text": .string("vorher")]))
        await soon { max.chat.liveMeetings.count == 1 }
        let room = max.chat.liveMeetings[0].id
        try await max.chat.join(max.chat.liveMeetings[0])
        try await mac.done("addNote", .object(["text": .string("gemeinsam")]))
        try await mac.done("transferHost", .string(team.max.id))
        await soon { max.chat.takeover?.reason == .transfer }
        try await max.chat.acceptTakeover()
        let own = try #require(max.recorder.live?.id)
        #expect(own != original)
        try await max.chat.saveNote("danach")
        max.recorder.end()
        await max.chat.stopsSent()
        try await max.chat.loadSaved(meetingId: own)
        #expect(max.chat.savedByMeeting[own]?.items.map(\.text).sorted() == ["danach", "gemeinsam"])
        // asked for by the room, and the server never learned the iPhone's own meeting id
        let wire = try await calls(of: team.max).compactMap { $0.at("call").string }
        #expect(wire.last == "GET /v1/chat/saved?roomId=\(room)")
        #expect(!wire.contains { $0.contains(own) })
        try await eva.chat.loadSaved(meetingId: original)
        #expect(eva.chat.savedByMeeting[original]?.items.isEmpty == true)
        #expect(try await ask("/v1/chat/saved?roomId=\(room)", as: team.eva, team).1.at("items").list.isEmpty)
        // the first host finds it under his own meeting, as before
        try await mac.call("setSavedOpen", .bool(true))
        #expect(try await mac.done("savedFor", .string(original)).list.compactMap { $0.at("text").string }.sorted() == ["danach", "gemeinsam", "vorher"])
    }

    // MARK: The iPhone's chat goes while it records

    @Test(arguments: [true, false]) func offWithTheServerThereEndsTheRoomForTheMac(_ switchOff: Bool) async throws {
        let team = try await team()
        let (nico, _, mac) = try await phoneHosts(team)
        if switchOff { await nico.chat.setEnabled(false) } else { await nico.chat.setAccount(nil) }
        try await mac.until { $0.at("closed.reason").string == "ended" }
        let before = try await calls(of: team.nico).count
        try await pass(130, nico, mac)
        #expect(records(nico) && nico.recorder.log.isEmpty)
        #expect(try await mac.chat().at("takeover") == .null)
        #expect(try await calls(of: team.nico).count == before)
    }

    @Test(arguments: [true, false]) func offWithoutTheServerSavesTheRecordingBeforeTheMacIsAsked(_ switchOff: Bool) async throws {
        let team = try await team()
        let (nico, plug, mac) = try await phoneHosts(team)
        try await pass(20, nico, mac)
        plug.pull()
        if switchOff { await nico.chat.setEnabled(false) } else { await nico.chat.setAccount(nil) }
        plug.plugIn()
        let before = try await calls(of: team.nico).count
        var asked = false
        for _ in 0..<16 where !asked {
            try await pass(5, nico, mac)
            asked = try await mac.chat().at("takeover") != .null
            #expect(!(asked && records(nico)))
        }
        #expect(asked)
        #expect(nico.recorder.log == ["stop"])
        try await mac.done("acceptTakeover")
        try await pass(70, nico, mac)
        #expect(try await mac.records())
        #expect(nico.recorder.log == ["stop"] && nico.recorder.live == nil)
        #expect(try await calls(of: team.nico).count == before)
        _ = try await mac.tell("stop")
    }

    @Test func offAfterTheMacTookOverSavesAtOnce() async throws {
        let team = try await team()
        let (nico, _, mac) = try await phoneHosts(team)
        // offered on purpose, taken, and the iPhone doesn't hear of it before it is switched off
        try await nico.chat.transferHost(to: team.max.id)
        try await mac.until { $0.at("takeover.kind").string == "transfer" }
        nico.chat.stopRunner()
        try await mac.done("acceptTakeover")
        #expect(records(nico))
        await nico.chat.setEnabled(false)
        await soon { nico.recorder.log == ["stop"] }
        #expect(try await mac.records())
        #expect(try await mac.chat().at("room.host").on)
        try await pass(70, nico, mac)
        #expect(try await mac.records())
    }
}
