import Foundation
@testable import YogurtKit

/// The chat routes in memory, as the contract describes them, for several devices at once. Handover is started by the
/// test (`loseHost`), the way the real server's timer would.
final class FakeChatServer: @unchecked Sendable {
    struct Person { let id: String; let name: String; let email: String }
    struct Call { let method: String; let path: String; let query: String; let body: [String: Any]; let headers: [String: String]; let user: String }

    final class Room {
        var id = "", meetingId = "", title = "", state = "active", paused = false, rev = 1, epoch = 1
        var host = "" { didSet { hosts.insert(host) } }
        var hostDevice = "", hosts: Set<String> = []
        var devices: [String: Set<String>] = [:]
        var joinOrder: [String] = []
        var invited: Set<String> = []
        var banned: Set<String> = []
        var code: String?
        var occurrence: [String: String]?
        var offeredTo: String?, offerKind = "host_lost"
        var messages: [Message] = []
        var read: [String: Int] = [:]
    }
    struct Message { var id: String; var seq: Int; var clientId: String; var author: String; var text: String; var replyTo: String?; var mentions: [String]
        var files: [String]; var reactions: [(String, Set<String>)] = []; var pin: String?; var audience: Set<String> }
    struct Item { var id: String; var room: String; var meeting: String; var kind: String; var text: String; var by: String; var version = 1; var done = false
        var message: String?; var audience: Set<String> }

    private let lock = NSRecursiveLock()
    let people = [Person(id: "u1", name: "Nico", email: "nico@team.example"), Person(id: "u2", name: "Max", email: "max@team.example"),
                  Person(id: "u3", name: "Eva", email: "eva@team.example")]
    private var _rooms: [Room] = []
    private var items: [Item] = []
    private var files: [String: (name: String, mime: String, data: Data)] = [:]
    private var streams: [UUID: (user: String, continuation: AsyncThrowingStream<ServerSentEvent, Error>.Continuation)] = [:]
    private var _calls: [Call] = []
    private var _offline: Set<String> = []
    private var _signedOut: Set<String> = []
    private var _hanging: Set<String> = []
    private var _failNext: [String: (Int, String)] = [:]
    private var _failing: Set<String> = []
    private var _loseAnswer: [String: (offline: Bool, times: Int, as: any Error)] = [:]
    private var _deaf: Set<String> = []
    private var _pages: [(user: String, suffix: String, status: Int, body: String, carriedOut: Bool, after: Int, times: Int)] = []
    private var _refusing: [String: (Int, String)] = [:]
    private var _held: Set<String> = []
    private var counter = 0
    var chatOn = true
    /// runs after a call was carried out and before its answer is on its way
    var beforeAnswer: (@Sendable (Call) -> Void)?

    // MARK: For the tests

    var calls: [Call] { lock.withLock { _calls } }
    func calls(_ suffix: String, user: String? = nil) -> [Call] { calls.filter { "\($0.method) \($0.path)".hasSuffix(suffix) && (user == nil || $0.user == user) } }
    var rooms: [Room] { lock.withLock { _rooms } }
    func setOffline(_ user: String, _ on: Bool) {
        lock.withLock {
            if on { _offline.insert(user); for (id, s) in streams where s.user == user { s.continuation.finish(throwing: ServerSyncError.network("gone")); streams[id] = nil } }
            else { _offline.remove(user) }
        }
    }
    func signOut(_ user: String) { lock.withLock { _ = _signedOut.insert(user) } }
    func signIn(_ user: String) { lock.withLock { _ = _signedOut.remove(user) } }
    /// Requests go out and nothing comes back, while the stream stays open.
    func hang(_ user: String, _ on: Bool) { lock.withLock { if on { _hanging.insert(user) } else { _hanging.remove(user) } } }
    /// The next call whose "METHOD path" ends so fails like this. Status 0: the connection is cut.
    func failNext(_ suffix: String, _ status: Int, _ code: String) { lock.withLock { _failNext[suffix] = (status, code) } }

    /// This person's calls that end so get exactly this answer, after the first `after` ones: a proxy's page, or an answer cut off.
    func page(_ user: String, _ suffix: String, _ status: Int, _ body: String, carriedOut: Bool = false, after: Int = 0, times: Int = 1) {
        lock.withLock { _pages.append((user, suffix, status, body, carriedOut, after, times)) }
    }
    func noPages() { lock.withLock { _pages = [] } }
    /// Every chat call of this person is refused, as when the server starts without its keys or its switch. nil: over.
    func refuse(_ user: String, _ answer: (Int, String)?) { lock.withLock { _refusing[user] = answer } }
    /// Such calls are carried out, and their answers stay on their way until this is taken back.
    func holdAnswer(_ suffix: String, _ on: Bool) { lock.withLock { if on { _held.insert(suffix) } else { _held.remove(suffix) } } }

    /// Every such call gets a proxy's 503, until switched off.
    func fail(_ suffix: String, _ on: Bool) { lock.withLock { if on { _failing.insert(suffix) } else { _failing.remove(suffix) } } }

    /// The next such call is carried out and its answer lost; `offline`: from then on the person is out of reach.
    func loseAnswer(_ suffix: String, offline: Bool = false, times: Int = 1, as error: any Error = URLError(.networkConnectionLost)) {
        lock.withLock { _loseAnswer[suffix] = (offline, times, error) }
    }
    /// Events for this person get lost while the stream stays open (another server process, a full buffer).
    func deafen(_ user: String, _ on: Bool) { lock.withLock { if on { _deaf.insert(user) } else { _deaf.remove(user) } } }

    /// The host's minute is over: only now does the server know, and it asks `offerTo` (nil: nobody, frozen).
    func loseHost(_ room: Room, offerTo: String?) {
        lock.withLock {
            room.devices[room.host] = nil
            room.offerKind = "host_lost"
            room.offeredTo = offerTo
            room.state = offerTo == nil ? "frozen" : "handover"
            changed(room)
            if let offerTo { emit("chat.host.offered", room, ["kind": "host_lost", "offerExpiresAt": Self.later], to: [offerTo]) }
        }
    }
    /// A person's minute is over.
    func timeOut(_ user: String, in room: Room) {
        lock.withLock {
            room.devices[user] = nil
            room.rev += 1
            emit("chat.access.lost", room, ["reason": "timeout", "rejoin": room.invited.contains(user) ? "join" : "code"], to: [user])
            changed(room)
        }
    }
    func endRoom(_ room: Room, reason: String) { lock.withLock { end(room, reason) } }

    static let start = "2026-12-23T14:00:00.000Z", later = "2026-12-23T14:21:30.000Z"

    // MARK: Transport

    func client(_ user: String) -> Link { Link(server: self) }

    struct Link: ServerHTTPTransport, ServerEventTransport {
        let server: FakeChatServer
        func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
            while server.lock.withLock({ server._hanging.contains(server.user(request)) }) { try await Task.sleep(for: .milliseconds(1)) }
            let answer = try server.answer(request)
            let what = "\(request.httpMethod ?? "GET") \(request.url!.path(percentEncoded: false))"
            while server.lock.withLock({ server._held.contains { what.hasSuffix($0) } }) { try await Task.sleep(for: .milliseconds(1)) }
            return answer
        }
        func events(for request: URLRequest) -> AsyncThrowingStream<ServerSentEvent, Error> { server.open(request) }
    }

    private func user(_ r: URLRequest) -> String { String((r.value(forHTTPHeaderField: "Authorization") ?? "").dropFirst("Bearer session:".count).prefix { $0 != "#" }) }

    private func open(_ request: URLRequest) -> AsyncThrowingStream<ServerSentEvent, Error> {
        AsyncThrowingStream { c in
            lock.withLock {
                let who = user(request)
                _calls.append(Call(method: "GET", path: "/v1/events", query: request.url!.query() ?? "", body: [:], headers: request.allHTTPHeaderFields ?? [:], user: who))
                if _offline.contains(who) { c.finish(throwing: ServerSyncError.network("offline")); return }
                if _signedOut.contains(who) { c.finish(throwing: ServerSyncError.http(status: 401, code: "unauthenticated")); return }
                let id = UUID()
                streams[id] = (who, c)
                c.onTermination = { [weak self] _ in self?.lock.withLock { _ = self?.streams.removeValue(forKey: id) } }
                c.yield(ServerSentEvent(event: "ready", data: "{}"))
            }
        }
    }

    private func answer(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
        let url = request.url!, who = user(request)
        let body = (request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
        let call = Call(method: request.httpMethod ?? "GET", path: url.path(percentEncoded: false), query: url.query() ?? "", body: body,
                        headers: request.allHTTPHeaderFields ?? [:], user: who)
        let (status, data): (Int, Data) = try lock.withLock {
            if _offline.contains(who) { throw URLError(.notConnectedToInternet) }
            _calls.append(call)
            if _signedOut.contains(who), call.path != "/v1/server/info" { return (401, Self.json(["error": "unauthenticated"])) }
            let what = "\(call.method) \(call.path)"
            if let refused = _refusing[who], call.path.hasPrefix("/v1/chat/") { return no(refused.0, refused.1) }
            if let i = _pages.firstIndex(where: { $0.user == who && what.hasSuffix($0.suffix) && $0.times > 0 }) {
                if _pages[i].after > 0 { _pages[i].after -= 1 } else {
                    _pages[i].times -= 1
                    if _pages[i].carriedOut { _ = route(call, raw: request.httpBody ?? Data()) }
                    return (_pages[i].status, Data(_pages[i].body.utf8))
                }
            }
            if let key = _failNext.keys.first(where: { "\(call.method) \(call.path)".hasSuffix($0) }), let (s, code) = _failNext.removeValue(forKey: key) {
                if s == 0 { throw ServerSyncError.network("cut") }
                return (s, Self.json(["error": code]))
            }
            if _failing.contains(where: { "\(call.method) \(call.path)".hasSuffix($0) }) { return (503, Data()) }
            let answer = route(call, raw: request.httpBody ?? Data())
            if let key = _loseAnswer.keys.first(where: { "\(call.method) \(call.path)".hasSuffix($0) }), let lost = _loseAnswer.removeValue(forKey: key) {
                if lost.times > 1 { _loseAnswer[key] = (lost.offline, lost.times - 1, lost.as) }
                if lost.offline { setOffline(who, true) }
                throw lost.as
            }
            return answer
        }
        beforeAnswer?(call)
        return (data, HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }

    private static func json(_ o: Any) -> Data { try! JSONSerialization.data(withJSONObject: o) }
    private func ok(_ o: Any, _ status: Int = 200) -> (Int, Data) { (status, Self.json(o)) }
    private func no(_ status: Int, _ code: String) -> (Int, Data) { (status, Self.json(["error": code])) }
    private func next(_ p: String) -> String { counter += 1; return "\(p)\(counter)" }

    private func route(_ c: Call, raw: Data) -> (Int, Data) {
        let p = c.path.split(separator: "/").map(String.init), me = c.user
        if c.path == "/v1/server/info" {
            return ok(["app": "Meeting Buddy Server", "version": "1", "mode": "self-hosted", "auth": ["pkce": true, "providers": []] as [String: Any],
                       "features": ["teamFolders": true, "googleCalendar": true, "recordingLeases": true, "audioStorage": false, "agentApi": true, "liveChat": chatOn],
                       "liveChat": chatOn ? ["apiVersion": 1, "timing": ["heartbeatMs": 15000, "disconnectGraceMs": 60000],
                                             "limits": ["maxTextLength": 4000, "maxFileBytes": 1000, "maxFilesPerMessage": 10, "maxTitleLength": 200]] as [String: Any] as Any : NSNull() as Any])
        }
        if c.path == "/v1/orgs/members" { return ok(["members": people.map { ["userId": $0.id, "name": $0.name, "email": $0.email, "role": "editor"] }]) }
        if p.starts(with: ["v1", "leases"]) { return ok(["ok": true]) }
        guard p.count >= 3, p[1] == "chat" else { return no(404, "not_found") }
        if p[2] == "saved" { return saved(c, p) }
        if p[2] == "attachments" {
            guard let f = files[p[3]] else { return no(404, "not_found") }
            return (200, f.data)
        }
        if p[2] == "join" {
            guard let room = _rooms.first(where: { $0.code == c.body["code"] as? String }) else { return no(404, "invalid_code") }
            room.banned.remove(me)
            return join(room, me, c)
        }
        if p.count == 3 {
            if c.method == "GET" { return ok(["rooms": _rooms.compactMap { view($0, me) }, "serverTime": Self.start]) }
            return create(c)
        }
        guard let room = _rooms.first(where: { $0.id == p[3] }) else { return no(404, "not_found") }
        let member = room.devices[me] != nil
        if room.banned.contains(me) { return no(403, "code_required") }
        if p.count == 4, c.method == "GET" { return view(room, me).map { ok(["room": $0]) } ?? no(404, "not_found") }
        if p.last == "claim" { return claim(room, me, c) }
        if p.last == "join" { return room.invited.contains(me) || room.hosts.contains(me) || member ? join(room, me, c) : no(404, "not_found") }
        if c.method == "POST", p.last == "stop", room.host == me, room.hostDevice == c.body["deviceId"] as? String, room.epoch == c.body["hostEpoch"] as? Int {
            end(room, "stopped")
            return ok(["ok": true, "savedItems": 0])
        }
        // whoever was host once hears who is now, in the chat or not
        if c.method == "POST", p.last == "stop", room.hosts.contains(me) { return notHost(room) }
        guard member else { return view(room, me) == nil ? no(404, "not_found") : no(room.host == me ? 409 : 403, room.host == me ? "not_host" : "join_required") }
        return inside(room, me, c, p, raw)
    }

    private func notHost(_ room: Room) -> (Int, Data) { (409, Self.json(["error": "not_host", "host": person(room.host), "hostEpoch": room.epoch])) }

    private func isHost(_ room: Room, _ me: String, device: String?, epoch: Int?) -> Bool {
        room.host == me && room.hostDevice == device && room.epoch == epoch && room.state == "active"
    }

    private func inside(_ room: Room, _ me: String, _ c: Call, _ p: [String], _ raw: Data) -> (Int, Data) {
        let host = isHost(room, me, device: c.body["deviceId"] as? String, epoch: c.body["hostEpoch"] as? Int)
        func change(_ work: () -> Void) -> (Int, Data) {
            guard host else { return room.host == me ? no(409, "not_host") : no(403, "host_required") }
            work()
            changed(room)
            return ok(["room": view(room, me)!])
        }
        let what = p.count > 4 ? p[4] : ""
        switch (c.method, what) {
        case ("PATCH", ""): return change { room.title = c.body["title"] as! String }
        case ("POST", "invitees"): return change { room.invited.formUnion(c.body["userIds"] as! [String]) }
        case ("POST", "code"): return change { if room.code == nil { room.code = "048213" } }
        case ("POST", "recording"): return change { room.paused = c.body["recording"] as? String == "paused" }
        case ("POST", "heartbeat"):
            if c.body["hostEpoch"] != nil, !host { return no(409, "not_host") }
            guard room.devices[me]!.contains(c.body["deviceId"] as! String) else { return no(409, "device_not_joined") }
            return ok(["ok": true, "rev": room.rev, "state": room.state, "hostEpoch": room.epoch, "serverTime": Self.start])
        case ("POST", "leave"):
            if room.host == me, room.hostDevice == c.body["deviceId"] as? String { return no(409, "host_cannot_leave") }
            room.devices[me]!.remove(c.body["deviceId"] as! String)
            if room.devices[me]!.isEmpty || c.body["allDevices"] as? Bool == true { room.devices[me] = nil }
            changed(room)
            return ok(["ok": true, "left": true])
        case ("POST", "stop"):
            return no(409, "not_host")
        case ("DELETE", "participants"):
            guard c.query.contains("hostEpoch=\(room.epoch)"), room.host == me else { return no(409, "not_host") }
            let gone = p[5]
            room.devices[gone] = nil
            room.banned.insert(gone)
            room.messages = room.messages.map { var m = $0; m.audience.remove(gone); return m }
            items = items.map { var i = $0; if i.room == room.id { i.audience.remove(gone) }; return i }
            room.rev += 1
            emit("chat.access.lost", room, ["reason": "removed", "rejoin": "code"], to: [gone])
            changed(room)
            return ok(["room": view(room, me)!])
        case ("POST", "host"):
            switch p[5] {
            case "decline": room.offeredTo = nil; if room.state == "handover" { room.state = "frozen" }; changed(room); return ok(["ok": true])
            case "transfer":
                return change { room.offeredTo = c.body["userId"] as? String; room.offerKind = "transfer"
                    emit("chat.host.offered", room, ["kind": "transfer", "offerExpiresAt": Self.later], to: [room.offeredTo!]) }
            default:
                emit("chat.host.requested", room, ["from": person(me)], to: [room.host])
                return ok(["ok": true])
            }
        case ("GET", "messages"):
            let mine = room.messages.filter { $0.audience.contains(me) }
            return ok(["messages": mine.map { show($0, me) }, "hasMore": false, "rev": room.rev])
        case ("POST", "read"):
            room.read[me] = c.body["seq"] as? Int
            emit("chat.read", room, ["lastReadSeq": room.read[me]!, "unread": ["count": 0, "mentions": 0]], to: [me])
            return ok(["lastReadSeq": room.read[me]!, "unread": ["count": 0, "mentions": 0]])
        default: break
        }
        if room.state == "frozen" { return no(409, "room_frozen") }
        switch (c.method, what) {
        case ("POST", "attachments"):
            let id = next("a")
            files[id] = (c.headers["X-MB-File-Name"]!.removingPercentEncoding!, c.headers["Content-Type"]!, raw)
            return ok(["attachment": file(id)], 201)
        case ("POST", "messages") where p.count == 5:
            let clientId = c.body["clientId"] as! String
            if let old = room.messages.first(where: { $0.clientId == clientId }) { return ok(["message": show(old, me)]) }
            let m = Message(id: next("msg"), seq: counter, clientId: clientId, author: me, text: c.body["text"] as! String, replyTo: c.body["replyToId"] as? String,
                            mentions: c.body["mentions"] as! [String], files: c.body["attachmentIds"] as! [String], audience: Set(room.devices.keys))
            room.messages.append(m)
            room.rev += 1
            for u in m.audience { emit("chat.message.created", room, ["message": show(m, u)], to: [u]) }
            return ok(["message": show(m, me)], 201)
        case ("POST", "pins"), ("POST", "notes"), ("POST", "tasks"):
            let source = c.body["messageId"] as? String, i = room.messages.firstIndex { $0.id == source }
            let item = Item(id: next("s"), room: room.id, meeting: room.meetingId, kind: String(what.dropLast()), text: c.body["text"] as? String ?? i.map { room.messages[$0].text } ?? "",
                            by: me, message: source, audience: i.map { room.messages[$0].audience } ?? Set(room.devices.keys))
            items.append(item)
            room.rev += 1
            if item.kind == "pin", let i { room.messages[i].pin = item.id; for u in room.messages[i].audience { emit("chat.message.updated", room, ["message": show(room.messages[i], u)], to: [u]) } }
            emit("chat.saved.updated", room, ["item": show(item)], to: item.audience)
            return ok(["item": show(item)], 201)
        default: break
        }
        guard what == "messages", p.count > 5, let i = room.messages.firstIndex(where: { $0.id == p[5] && $0.audience.contains(me) }) else { return no(404, "not_found") }
        room.rev += 1
        if p.count == 6 {
            let gone = room.messages.remove(at: i)
            emit("chat.message.deleted", room, ["messageId": gone.id], to: gone.audience)
            return ok(["ok": true])
        }
        let emoji = p[7]
        var users = room.messages[i].reactions.first { $0.0 == emoji }?.1 ?? []
        if c.method == "PUT" { users.insert(me) } else { users.remove(me) }
        room.messages[i].reactions.removeAll { $0.0 == emoji }
        if !users.isEmpty { room.messages[i].reactions.append((emoji, users)) }
        for u in room.messages[i].audience { emit("chat.message.updated", room, ["message": show(room.messages[i], u)], to: [u]) }
        return ok(["message": show(room.messages[i], me)])
    }

    private func create(_ c: Call) -> (Int, Data) {
        let invitees = Set(c.body["inviteeUserIds"] as! [String]).subtracting([c.user]), code = c.body["withCode"] as! Bool
        guard code || !invitees.isEmpty else { return no(422, "room_not_needed") }
        if let old = _rooms.first(where: { $0.meetingId == c.body["meetingId"] as? String }) {
            // draft-6: only while this device is host right now
            if isHost(old, c.user, device: c.body["deviceId"] as? String, epoch: old.epoch) { return ok(["room": view(old, c.user)!]) }
            return (409, Self.json(view(old, c.user) == nil ? ["error": "room_exists"] : ["error": "room_exists", "roomId": old.id]))
        }
        let r = Room()
        r.id = next("room"); r.meetingId = c.body["meetingId"] as! String; r.title = c.body["title"] as! String
        r.host = c.user; r.hostDevice = c.body["deviceId"] as! String; r.invited = invitees; r.code = code ? "048213" : nil
        r.devices[c.user] = [r.hostDevice]; r.joinOrder = [c.user]
        _rooms.append(r)
        changed(r)
        return ok(["room": view(r, c.user)!], 201)
    }

    private func join(_ room: Room, _ me: String, _ c: Call) -> (Int, Data) {
        room.devices[me, default: []].insert(c.body["deviceId"] as! String)
        if !room.joinOrder.contains(me) { room.joinOrder.append(me) }
        changed(room)
        return ok(["room": view(room, me)!])
    }

    private func claim(_ room: Room, _ me: String, _ c: Call) -> (Int, Data) {
        guard c.body["micConfirmed"] as? Bool == true else { return no(422, "mic_confirmation_required") }
        let open = room.state == "frozen" || room.offeredTo == me || (room.state == "handover" && room.host == me)
        guard open else { return no(409, "claim_not_available") }
        let transfer = room.state == "active"
        room.host = me; room.hostDevice = c.body["deviceId"] as! String; room.epoch += 1; room.state = "active"; room.offeredTo = nil; room.paused = false
        room.devices[me, default: []].insert(room.hostDevice)
        if !room.joinOrder.contains(me) { room.joinOrder.append(me) }
        changed(room)
        return ok(["room": view(room, me)!, "recordingGap": transfer ? NSNull() : ["fromAt": "2026-12-23T14:20:00.000Z", "toAt": "2026-12-23T14:21:00.000Z"] as Any])
    }

    private func saved(_ c: Call, _ p: [String]) -> (Int, Data) {
        if p.count == 4 {
            guard let i = items.firstIndex(where: { $0.id == p[3] && $0.audience.contains(c.user) }) else { return no(404, "not_found") }
            if c.method == "DELETE" { items.remove(at: i); return ok(["ok": true]) }
            guard c.body["baseVersion"] as? Int == items[i].version else { return no(409, "version_conflict") }
            if let t = c.body["text"] as? String { items[i].text = t }
            if let d = c.body["done"] as? Bool { items[i].done = d }
            items[i].version += 1
            return ok(["item": show(items[i])])
        }
        let q = URLComponents(string: "x:?" + c.query)?.queryItems ?? []
        let room = q.first { $0.name == "roomId" }?.value, meeting = q.first { $0.name == "meetingId" }?.value
        let found = items.filter { $0.audience.contains(c.user) && (room == nil || $0.room == room) && (meeting == nil || $0.meeting == meeting) }
        let rooms = Set(found.map(\.room)).map { id in ["id": id, "meetingId": found.first { $0.room == id }!.meeting, "occurrence": NSNull(), "title": "T", "startedAt": Self.start, "endedAt": NSNull()] as [String: Any] }
        return ok(["items": found.map(show), "rooms": rooms])
    }

    // MARK: Views and events

    private func person(_ id: String) -> [String: Any] { ["userId": id, "name": people.first { $0.id == id }?.name ?? "?"] }
    private func file(_ id: String) -> [String: Any] {
        let f = files[id]!
        return ["id": id, "name": f.name, "mimeType": f.mime, "kind": f.mime.hasPrefix("image/") ? "image" : "file", "sizeBytes": f.data.count]
    }

    private func view(_ r: Room, _ me: String) -> [String: Any]? {
        guard !r.banned.contains(me), r.devices[me] != nil || r.invited.contains(me) || r.hosts.contains(me) else { return nil }
        let host = r.host == me
        var v: [String: Any] = ["id": r.id, "rev": r.rev, "meetingId": r.meetingId, "occurrence": r.occurrence as Any? ?? NSNull(), "title": r.title, "state": r.state,
                                "recording": r.paused ? "paused" : "recording", "startedAt": Self.start, "host": person(r.host), "participantCount": r.devices.count,
                                "access": r.devices[me] == nil ? "joinable" : "member", "member": NSNull()]
        guard r.devices[me] != nil else { return v }
        let seen = r.messages.filter { $0.audience.contains(me) && $0.author != me && $0.seq > r.read[me] ?? 0 }
        v["member"] = [
            "joinedAt": Self.start, "isHost": host, "hostEpoch": r.epoch, "hostDeviceId": host ? r.hostDevice : NSNull(),
            "participants": r.joinOrder.filter { r.devices[$0] != nil }.map { person($0).merging(["isHost": $0 == r.host, "connection": "online", "joinedAt": Self.start]) { a, _ in a } },
            "invitees": host ? r.invited.sorted().map { person($0).merging(["joined": r.devices[$0] != nil]) { a, _ in a } } : NSNull(),
            "code": host && r.code != nil ? ["code": r.code!, "qrPayload": "meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-1&code=\(r.code!)"] : NSNull(),
            "handover": r.offeredTo == nil && r.state == "active" ? NSNull() : [
                "kind": r.offerKind, "hostLostAt": r.state == "active" ? NSNull() : Self.start as Any, "offeredTo": r.offeredTo.map(person) as Any? ?? NSNull(),
                "offerExpiresAt": r.offeredTo == nil ? NSNull() : Self.later, "openToAll": r.state == "frozen", "deadlineAt": Self.later] as [String: Any],
            "lastReadSeq": r.read[me] ?? 0, "unread": ["count": seen.count, "mentions": seen.filter { $0.mentions.contains(me) }.count],
        ] as [String: Any]
        return v
    }

    private func show(_ m: Message, _ me: String) -> [String: Any] {
        ["id": m.id, "roomId": "", "seq": m.seq, "clientId": m.author == me ? m.clientId : NSNull(), "author": person(m.author), "text": m.text, "sentAt": Self.start,
         "replyTo": m.replyTo == nil ? NSNull() : ["available": false], "mentions": m.mentions, "attachments": m.files.map(file),
         "reactions": m.reactions.map { ["emoji": $0.0, "userIds": $0.1.sorted()] as [String: Any] }, "pinnedItemId": m.pin as Any? ?? NSNull()]
    }

    private func show(_ i: Item) -> [String: Any] {
        ["id": i.id, "roomId": i.room, "kind": i.kind, "version": i.version, "text": i.text, "createdBy": person(i.by), "createdAt": Self.start, "updatedAt": Self.start,
         "source": NSNull(), "attachments": [], "task": i.kind == "task" ? ["done": i.done, "assignee": NSNull(), "dueAt": NSNull()] as [String: Any] : NSNull()]
    }

    private func changed(_ r: Room) {
        r.rev += 1
        for u in people.map(\.id) { if let v = view(r, u) { emit("chat.room.updated", r, ["room": v], to: [u]) } }
    }

    private func end(_ r: Room, _ reason: String) {
        r.rev += 1
        emit("chat.room.ended", r, ["reason": reason, "savedItems": items.filter { $0.room == r.id }.count], to: Set(r.devices.keys).union(r.invited).union(r.hosts).subtracting(r.banned))
        _rooms.removeAll { $0 === r }
    }

    private func emit(_ event: String, _ r: Room, _ data: [String: Any], to users: Set<String>) {
        let text = String(decoding: Self.json(data.merging(["roomId": r.id, "rev": r.rev]) { a, _ in a }), as: UTF8.self)
        for s in streams.values where users.contains(s.user) && !_deaf.contains(s.user) { s.continuation.yield(ServerSentEvent(event: event, data: text)) }
    }
}
