import Foundation

/// An answer that isn't 2xx, with what the chat routes put beside the code.
struct LiveChatFailure: Error, Equatable {
    let status: Int
    let code: String
    var retryAfterMs: Int?
    /// with `room_exists`, when this person may see that room
    var roomId: String?
    /// with `not_host`: who has the role now, or had it last
    var hostId: String?
    var hostEpoch: Int?
    /// The chat's own answer, not a proxy's page while the server restarts.
    var isGone: Bool { status == 404 && code == "not_found" }
}

/// The request certainly never left this iPhone, so the server did nothing. A timeout or a cut connection doesn't say that.
struct LiveChatUnsent: Error {}

/// The chat's routes. Stateless: who is host, and whether a call may be made at all, is `LiveChat`'s business.
struct LiveChatClient: Sendable {
    let credentials: ServerCredentials
    let deviceId: String
    let http: any ServerHTTPTransport
    let stream: any ServerEventTransport

    private struct RoomAnswer: Decodable { let room: LiveChatRoomInfo }
    private struct MessageAnswer: Decodable { let message: LiveChatMessage }
    private struct ItemAnswer: Decodable { let item: LiveChatSavedItem }
    private struct Nothing: Decodable {}

    struct Beat: Decodable { let rev: Int; let hostEpoch: Int }
    struct Read: Decodable { let lastReadSeq: Int?; let unread: LiveChatUnread }
    struct Gap: Decodable, Sendable { let fromAt: Date; let toAt: Date }
    struct Claim: Decodable { let room: LiveChatRoomInfo; let recordingGap: Gap? }

    // MARK: Around the chat

    func info() async throws -> LiveChatInfo? {
        let info = try await ServerSyncClient.fetchServerInfo(baseURL: credentials.baseURL, transport: http)
        guard info.features.liveChat == true, let chat = info.liveChat, chat.apiVersion == LiveChatInfo.supported else { return nil }
        return chat
    }

    func members() async throws -> [LiveChatPerson] {
        struct Answer: Decodable { let members: [LiveChatPerson] }
        return try await call("GET", ["v1", "orgs", "members"], as: Answer.self).members
    }

    func events() -> AsyncThrowingStream<ServerSentEvent, Error> {
        var request = request("GET", ["v1", "events"], query: ["chat": "1"])
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        return stream.events(for: request)
    }

    /// Keeps the lease that came with the host role, so no other device starts recording the same occurrence.
    func holdLease(_ o: LiveChatOccurrence) async throws {
        _ = try await call("POST", ["v1", "leases", "heartbeat"], body: lease(o), as: Nothing.self)
    }

    private func lease(_ o: LiveChatOccurrence) -> [String: JSONValue] {
        ["icalUid": .string(o.icalUid), "recurrenceStartUtc": .string(o.recurrenceStartUtc)]
    }

    // MARK: Rooms

    /// All that is ever sent about a recording: its own id, a title and teammates' user ids. Safe to repeat; `isNew` is
    /// false when the room was there already, and this iPhone its host.
    func create(meetingId: String, title: String, invitees: [String], withCode: Bool) async throws -> (room: LiveChatRoomInfo, isNew: Bool) {
        var request = request("POST", ["v1", "chat", "rooms"])
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["meetingId": .string(meetingId), "title": .string(title), "deviceId": .string(deviceId),
                                                     "inviteeUserIds": .strings(invitees), "withCode": .bool(withCode)] as [String: JSONValue])
        let (data, status) = try await perform(request)
        return (try LiveChatJSON.decode(RoomAnswer.self, data).room, status == 201)
    }

    func rooms() async throws -> [LiveChatRoomInfo] {
        struct Answer: Decodable { let rooms: [LiveChatRoomInfo] }
        return try await call("GET", ["v1", "chat", "rooms"], as: Answer.self).rooms
    }

    func room(_ id: String) async throws -> LiveChatRoomInfo { try await call("GET", room(id, []), as: RoomAnswer.self).room }

    func rename(_ id: String, epoch: Int, title: String) async throws -> LiveChatRoomInfo {
        try await call("PATCH", room(id, []), body: host(epoch, ["title": .string(title)]), as: RoomAnswer.self).room
    }

    func invite(_ id: String, epoch: Int, userIds: [String]) async throws -> LiveChatRoomInfo {
        try await call("POST", room(id, ["invitees"]), body: host(epoch, ["userIds": .strings(userIds)]), as: RoomAnswer.self).room
    }

    func code(_ id: String, epoch: Int) async throws -> LiveChatRoomInfo {
        try await call("POST", room(id, ["code"]), body: host(epoch), as: RoomAnswer.self).room
    }

    func join(_ id: String, canHost: Bool) async throws -> LiveChatRoomInfo {
        try await call("POST", room(id, ["join"]), body: ["deviceId": .string(deviceId), "canHost": .bool(canHost)], as: RoomAnswer.self).room
    }

    func join(code: String, canHost: Bool) async throws -> LiveChatRoomInfo {
        try await call("POST", ["v1", "chat", "join"], body: ["code": .string(code), "deviceId": .string(deviceId), "canHost": .bool(canHost)],
                       as: RoomAnswer.self).room
    }

    func heartbeat(_ id: String, canHost: Bool, epoch: Int?) async throws -> Beat {
        var body: [String: JSONValue] = ["deviceId": .string(deviceId), "canHost": .bool(canHost)]
        if let epoch { body["hostEpoch"] = .number(Double(epoch)) }
        return try await call("POST", room(id, ["heartbeat"]), body: body, as: Beat.self)
    }

    func leave(_ id: String, allDevices: Bool) async throws {
        _ = try await call("POST", room(id, ["leave"]), body: ["deviceId": .string(deviceId), "allDevices": .bool(allDevices)], as: Nothing.self)
    }

    func remove(_ id: String, epoch: Int, userId: String) async throws -> LiveChatRoomInfo {
        try await call("DELETE", room(id, ["participants", userId]), query: ["deviceId": deviceId, "hostEpoch": String(epoch)], as: RoomAnswer.self).room
    }

    // MARK: Recording and the host role

    func setPaused(_ id: String, epoch: Int, _ paused: Bool) async throws -> LiveChatRoomInfo {
        try await call("POST", room(id, ["recording"]), body: host(epoch, ["recording": .string(paused ? "paused" : "recording")]), as: RoomAnswer.self).room
    }

    func stop(_ id: String, epoch: Int) async throws {
        struct Answer: Decodable { let ok: Bool }
        // a proxy's 2xx ends no chat
        guard try await call("POST", room(id, ["stop"]), body: host(epoch), as: Answer.self).ok else { throw ServerSyncError.invalidResponse }
    }

    func claim(_ id: String) async throws -> Claim {
        try await call("POST", room(id, ["host", "claim"]), body: ["deviceId": .string(deviceId), "micConfirmed": .bool(true)], as: Claim.self)
    }

    func decline(_ id: String) async throws {
        _ = try await call("POST", room(id, ["host", "decline"]), body: ["deviceId": .string(deviceId)], as: Nothing.self)
    }

    func transfer(_ id: String, epoch: Int, to userId: String) async throws -> LiveChatRoomInfo {
        try await call("POST", room(id, ["host", "transfer"]), body: host(epoch, ["userId": .string(userId)]), as: RoomAnswer.self).room
    }

    func requestHost(_ id: String) async throws { _ = try await call("POST", room(id, ["host", "request"]), body: [:], as: Nothing.self) }

    // MARK: Messages

    func messages(_ id: String, before: Int? = nil) async throws -> LiveChatMessagePage {
        var query = ["limit": "200"]
        if let before { query["before"] = String(before) }
        return try await call("GET", room(id, ["messages"]), query: query, as: LiveChatMessagePage.self)
    }

    func send(_ id: String, clientId: String, text: String, replyToId: String?, mentions: [String], attachmentIds: [String]) async throws -> LiveChatMessage {
        try await call("POST", room(id, ["messages"]),
                       body: ["clientId": .string(clientId), "text": .string(text), "replyToId": replyToId.map(JSONValue.string) ?? .null,
                              "mentions": .strings(mentions), "attachmentIds": .strings(attachmentIds)], as: MessageAnswer.self).message
    }

    func deleteMessage(_ id: String, _ messageId: String) async throws {
        _ = try await call("DELETE", room(id, ["messages", messageId]), as: Nothing.self)
    }

    func react(_ id: String, _ messageId: String, emoji: String, on: Bool) async throws -> LiveChatMessage {
        try await call(on ? "PUT" : "DELETE", room(id, ["messages", messageId, "reactions", emoji]), as: MessageAnswer.self).message
    }

    func read(_ id: String, seq: Int) async throws -> Read {
        try await call("POST", room(id, ["read"]), body: ["seq": .number(Double(seq))], as: Read.self)
    }

    // MARK: Files

    func upload(_ id: String, _ file: LiveChatFile) async throws -> LiveChatAttachment {
        struct Answer: Decodable { let attachment: LiveChatAttachment }
        var request = request("POST", room(id, ["attachments"]))
        request.setValue(file.mimeType, forHTTPHeaderField: "Content-Type")
        // encodeURIComponent
        let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
        request.setValue(file.name.addingPercentEncoding(withAllowedCharacters: plain), forHTTPHeaderField: "X-MB-File-Name")
        request.httpBody = file.data
        return try LiveChatJSON.decode(Answer.self, try await perform(request).0).attachment
    }

    func content(of attachmentId: String) async throws -> Data {
        var request = request("GET", ["v1", "chat", "attachments", attachmentId, "content"])
        request.setValue("*/*", forHTTPHeaderField: "Accept")
        return try await perform(request).0
    }

    // MARK: Saved items

    func pin(_ id: String, messageId: String) async throws -> LiveChatSavedItem {
        try await call("POST", room(id, ["pins"]), body: ["messageId": .string(messageId)], as: ItemAnswer.self).item
    }

    func note(_ id: String, text: String, messageId: String?, keepAttachments: Bool) async throws -> LiveChatSavedItem {
        try await call("POST", room(id, ["notes"]), body: ["text": .string(text), "messageId": messageId.map(JSONValue.string) ?? .null,
                                                         "keepAttachments": .bool(keepAttachments)], as: ItemAnswer.self).item
    }

    func task(_ id: String, text: String, messageId: String?, keepAttachments: Bool, assignee: String?, dueAt: Date?) async throws -> LiveChatSavedItem {
        try await call("POST", room(id, ["tasks"]),
                       body: ["text": .string(text), "messageId": messageId.map(JSONValue.string) ?? .null, "keepAttachments": .bool(keepAttachments),
                              "assigneeUserId": assignee.map(JSONValue.string) ?? .null,
                              "dueAt": dueAt.map { .string(LiveChatJSON.string($0)) } ?? .null], as: ItemAnswer.self).item
    }

    func saved(roomId: String? = nil, meetingId: String? = nil) async throws -> LiveChatSaved {
        var query: [String: String] = [:]
        query["roomId"] = roomId
        query["meetingId"] = meetingId
        return try await call("GET", ["v1", "chat", "saved"], query: query, as: LiveChatSaved.self)
    }

    func update(_ item: LiveChatSavedItem, _ edit: LiveChatSavedEdit) async throws -> LiveChatSavedItem {
        var body: [String: JSONValue] = ["baseVersion": .number(Double(item.version))]
        if let text = edit.text { body["text"] = .string(text) }
        if let done = edit.done { body["done"] = .bool(done) }
        if let assignee = edit.assigneeUserId { body["assigneeUserId"] = assignee.map(JSONValue.string) ?? .null }
        if let due = edit.dueAt { body["dueAt"] = due.map { .string(LiveChatJSON.string($0)) } ?? .null }
        return try await call("PATCH", ["v1", "chat", "saved", item.id], body: body, as: ItemAnswer.self).item
    }

    func deleteSaved(_ itemId: String) async throws { _ = try await call("DELETE", ["v1", "chat", "saved", itemId], as: Nothing.self) }

    // MARK: HTTP

    private func room(_ id: String, _ rest: [String]) -> [String] { ["v1", "chat", "rooms", id] + rest }

    private func host(_ epoch: Int, _ more: [String: JSONValue] = [:]) -> [String: JSONValue] {
        more.merging(["deviceId": .string(deviceId), "hostEpoch": .number(Double(epoch))]) { a, _ in a }
    }

    private func call<T: Decodable>(_ method: String, _ path: [String], query: [String: String] = [:], body: [String: JSONValue]? = nil, as: T.Type) async throws -> T {
        var request = request(method, path, query: query)
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        return try LiveChatJSON.decode(T.self, try await perform(request).0)
    }

    private func request(_ method: String, _ path: [String], query: [String: String] = [:]) -> URLRequest {
        // each part is one component, so an id or emoji can't change the path
        var url = path.reduce(credentials.baseURL) { $0.appending(component: $1) }
        if !query.isEmpty { url.append(queryItems: query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(credentials.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue(credentials.orgId, forHTTPHeaderField: "X-MB-Org")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return request
    }

    /// no network, no such host, or nobody there who took the connection
    private static let unsent: Set<URLError.Code> = [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed,
                                                     .dataNotAllowed, .internationalRoamingOff, .callIsActive]

    private func perform(_ request: URLRequest) async throws -> (Data, Int) {
        let data: Data, status: Int
        do {
            let (body, response) = try await http.send(request)
            (data, status) = (body, response.statusCode)
        } catch let error as URLError where Self.unsent.contains(error.code) { throw LiveChatUnsent()
        } catch let error as ServerSyncError { throw error
        } catch is CancellationError { throw CancellationError()
        } catch { throw ServerSyncError.network(error.localizedDescription) }
        guard (200..<300).contains(status) else {
            struct Envelope: Decodable { let error: String?; let retryAfterMs: Int?; let roomId: String?; let host: LiveChatPerson?; let hostEpoch: Int? }
            let envelope = try? JSONDecoder().decode(Envelope.self, from: data)
            throw LiveChatFailure(status: status, code: envelope?.error ?? "", retryAfterMs: envelope?.retryAfterMs, roomId: envelope?.roomId,
                                  hostId: envelope?.host?.userId, hostEpoch: envelope?.hostEpoch)
        }
        return (data, status)
    }
}

private extension JSONValue {
    static func strings(_ values: [String]) -> JSONValue { .array(values.map(JSONValue.string)) }
}
