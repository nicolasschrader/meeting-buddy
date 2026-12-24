import Foundation

/// Writing, reading and keeping messages.
extension LiveChat {
    // MARK: - Sending

    /// Checks the draft and shows it at once; it goes out in order behind what was sent before. A failed one stays in
    /// `room.messages` as `.failed` for `retry` or `discard`.
    public func send(_ draft: LiveChatDraft) throws {
        let (_, room) = try inRoom()
        guard room.state != .frozen else { throw LiveChatError.frozen }
        var draft = draft
        draft.text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !draft.text.isEmpty || !draft.files.isEmpty else { throw LiveChatError.emptyMessage }
        if let limits = info?.limits {
            // counted like the server does (JavaScript string length)
            guard draft.text.utf16.count <= limits.maxTextLength else { throw LiveChatError.textTooLong(max: limits.maxTextLength) }
            guard draft.files.count <= limits.maxFilesPerMessage else { throw LiveChatError.tooManyFiles(max: limits.maxFilesPerMessage) }
            guard draft.files.allSatisfy({ $0.data.count <= limits.maxFileBytes }) else { throw LiveChatError.fileTooLarge(maxBytes: limits.maxFileBytes) }
        }
        guard draft.files.allSatisfy({ !$0.data.isEmpty }) else { throw LiveChatError.emptyMessage }
        // someone who left meanwhile can't be mentioned
        draft.mentions = draft.mentions.filter { id in room.participants.contains { $0.userId == id } }
        let clientId = UUID().uuidString.lowercased()
        outbox[clientId] = draft
        let parent = room.sent.first { $0.id == draft.replyToId }
        let author = LiveChatPerson(userId: me ?? "", name: room.participants.first { $0.userId == me }?.name ?? "")
        self.room?.pending.append(LiveChatMessage(
            id: clientId, seq: .max, clientId: clientId, author: author, text: draft.text, sentAt: now(),
            replyTo: parent.map { LiveChatReply(available: true, messageId: $0.id, author: $0.author, excerpt: String($0.text.prefix(140))) },
            mentions: draft.mentions, delivery: .sending))
        enqueue(clientId)
    }

    public func retry(_ messageId: LiveChatMessage.ID) {
        guard outbox[messageId] != nil, mark(messageId, .sending) else { return }
        enqueue(messageId)
    }

    /// Takes an unsent message away.
    public func discard(_ messageId: LiveChatMessage.ID) {
        guard outbox.removeValue(forKey: messageId) != nil else { return }
        uploaded[messageId] = nil
        room?.pending.removeAll { $0.id == messageId }
    }

    private func enqueue(_ clientId: String) {
        let before = sending
        sending = Task { [weak self] in
            await before?.value
            guard !Task.isCancelled else { return }
            await self?.deliver(clientId)
        }
    }

    @discardableResult
    private func mark(_ clientId: String, _ delivery: LiveChatMessage.Delivery) -> Bool {
        guard let i = room?.pending.firstIndex(where: { $0.id == clientId }) else { return false }
        room?.pending[i].delivery = delivery
        return true
    }

    private func deliver(_ clientId: String) async {
        guard let client, let id = room?.id, let draft = outbox[clientId] else { return }
        var tries = 0
        while true {
            do {
                for file in draft.files.dropFirst(uploaded[clientId]?.count ?? 0) {
                    let done = try await client.upload(id, file)
                    guard room?.id == id, outbox[clientId] != nil else { return }
                    uploaded[clientId, default: []].append(done)
                }
                // the same clientId again returns the message instead of sending it twice
                let message = try await client.send(id, clientId: clientId, text: draft.text, replyToId: draft.replyToId, mentions: draft.mentions,
                                                    attachmentIds: (uploaded[clientId] ?? []).map(\.id))
                guard room?.id == id else { return }
                me = me ?? message.author.userId
                outbox[clientId] = nil
                uploaded[clientId] = nil
                // an event may have brought a newer state of it already
                if room?.sent.contains(where: { $0.id == message.id }) != true { room?.put(message, rev: 0) }
                room?.pending.removeAll { $0.clientId == clientId }
                markReadSoon()
                return
            } catch {
                guard room?.id == id, outbox[clientId] != nil, !Task.isCancelled else { return }
                var error = error
                if !(error is LiveChatFailure), uploaded[clientId]?.count ?? 0 < draft.files.count {
                    // a server that refuses a file may cut the connection instead of answering: the room says why
                    do { apply(try await client.room(id)) } catch let why as LiveChatFailure { error = why } catch {}
                    guard room?.id == id, outbox[clientId] != nil, !Task.isCancelled else { return }
                    if room?.state == .frozen { error = LiveChatError.frozen }
                }
                tries += 1
                var wait: Duration?
                if Self.isTransient(error), tries < 3 { wait = .seconds(tries) }
                if let failure = error as? LiveChatFailure {
                    if failure.code == "too_many_messages", tries < 3 { wait = .milliseconds(min(failure.retryAfterMs ?? 2000, 10_000)) }
                    // uploaded files are kept for ten minutes only: a retry sends them again
                    if failure.code == "attachment_not_found" { uploaded[clientId] = nil; if tries < 2 { wait = .zero } }
                }
                if let wait {
                    do { try await sleep(wait) } catch { return }
                    guard room?.id == id, outbox[clientId] != nil else { return }
                    continue
                }
                let why = await settle(error)
                mark(clientId, .failed(why))
                return
            }
        }
    }

    // MARK: - Messages

    public func loadOlder() async throws {
        let (client, room) = try inRoom()
        guard room.hasOlder, let first = room.sent.first else { return }
        let page = try await asking { try await client.messages(room.id, before: first.seq) }
        guard self.room?.id == room.id else { return }
        self.room?.prepend(page)
    }

    /// Adds this person's reaction, or takes it back.
    public func react(_ emoji: String, to messageId: LiveChatMessage.ID) async throws {
        let (client, room) = try inRoom()
        guard let message = room.sent.first(where: { $0.id == messageId }) else { return }
        let mine = message.reactions.contains { r in r.emoji == emoji && me.map(r.userIds.contains) == true }
        // an event that comes meanwhile knows better than this answer
        let rev = revs[room.id] ?? 0
        let new = try await asking { try await client.react(room.id, messageId, emoji: emoji, on: !mine) }
        guard self.room?.id == room.id else { return }
        self.room?.put(new, rev: rev)
    }

    /// The person's own message, or any for the host.
    public func delete(_ messageId: LiveChatMessage.ID) async throws {
        let (client, room) = try inRoom()
        try await asking { try await client.deleteMessage(room.id, messageId) }
        if self.room?.id == room.id { forget(messageId: messageId) }
    }

    func forget(messageId: String) {
        guard let room else { return }
        for a in room.sent.first(where: { $0.id == messageId })?.attachments ?? [] {
            try? FileManager.default.removeItem(at: folder.appending(component: room.id).appending(component: a.id))
        }
        self.room?.remove(messageId)
    }

    // MARK: - Read

    /// Tells the server how far this person has read, once at a time and always up to the newest.
    func markReadSoon() {
        guard isReading, foreground, reading == nil, let client, let id = room?.id,
              let newest = room?.sent.last?.seq, newest > room?.lastReadSeq ?? 0 else { return }
        room?.unread = .none
        reading = Task {
            let answer = try? await client.read(id, seq: newest)
            guard !Task.isCancelled else { return }
            reading = nil
            guard room?.id == id, let answer else { return }
            room?.lastReadSeq = max(newest, answer.lastReadSeq ?? newest)
            markReadSoon()
        }
    }

    // MARK: - Files

    /// Downloads a file to open on this iPhone. It is deleted when the chat closes; don't offer to share it.
    public func file(_ attachment: LiveChatAttachment) async throws -> URL {
        let client = try ready()
        let place = room.flatMap { r in (r.sent.flatMap(\.attachments) + r.saved.flatMap(\.attachments)).contains(attachment) ? r.id : nil }
        let dir = folder.appending(component: place ?? "saved").appending(component: attachment.id)
        // the name is someone else's text: never a path
        let safe = attachment.name.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).joined(separator: "_")
        let name = safe.trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        let url = dir.appending(component: name.isEmpty ? "file" : String(name.suffix(120)))
        if FileManager.default.fileExists(atPath: url.path) { return url }
        let data = try await asking { try await client.content(of: attachment.id) }
        // closed or signed out while it was loading
        guard self.client?.credentials == client.credentials, isEnabled, place == nil || room?.id == place else { throw LiveChatError.accessLost }
        do {
            try PrivateFolder.make(folder)
            try PrivateFolder.make(dir)
            try data.write(to: url, options: .atomic)
        } catch { throw LiveChatError.storageFull }
        return url
    }

    // MARK: - Pins, internal notes, tasks

    /// Keeps a message and its files after the meeting, for the people in the chat now.
    public func pin(_ messageId: LiveChatMessage.ID) async throws {
        let (client, room) = try inRoom()
        savedChanged(try await asking { try await client.pin(room.id, messageId: messageId) })
    }

    public func unpin(_ messageId: LiveChatMessage.ID) async throws {
        let (_, room) = try inRoom()
        guard let id = room.sent.first(where: { $0.id == messageId })?.pinnedItemId ?? room.saved.first(where: { $0.kind == "pin" && $0.source?.messageId == messageId })?.id else { return }
        try await deleteSaved(id)
    }

    /// An internal note, from a message or from scratch. Separate from My notes and never in a summary.
    public func saveNote(_ text: String, from messageId: LiveChatMessage.ID? = nil, keepFiles: Bool = false) async throws {
        let (client, room) = try inRoom()
        savedChanged(try await asking { try await client.note(room.id, text: text, messageId: messageId, keepAttachments: keepFiles) })
    }

    /// An internal task, from a message or from scratch. Separate from the Tasks on Home.
    public func createTask(_ text: String, from messageId: LiveChatMessage.ID? = nil, keepFiles: Bool = false,
                           assignee: LiveChatPerson.ID? = nil, dueAt: Date? = nil) async throws {
        let (client, room) = try inRoom()
        savedChanged(try await asking {
            try await client.task(room.id, text: text, messageId: messageId, keepAttachments: keepFiles, assignee: assignee, dueAt: dueAt)
        })
    }

    public func update(_ item: LiveChatSavedItem, _ edit: LiveChatSavedEdit) async throws {
        let client = try ready()
        savedChanged(try await asking { try await client.update(item, edit) })
    }

    public func deleteSaved(_ itemId: LiveChatSavedItem.ID) async throws {
        let client = try ready()
        try await asking { try await client.deleteSaved(itemId) }
        savedDeleted(itemId)
    }

    /// What this person can still open of a meeting's chat, into `savedByMeeting`. Asked of the server each time, so
    /// access taken away shows at once. The server decides what that is; for a recording made after a takeover this iPhone
    /// only knows which room to ask for.
    public func loadSaved(meetingId: String) async throws {
        let client = try ready(), kept = keptRooms(for: meetingId)
        var found = kept.isEmpty ? try await asking { try await client.saved(meetingId: meetingId) } : LiveChatSaved(items: [], rooms: [])
        for id in kept {
            let more = try await asking { try await client.saved(roomId: id) }
            found = LiveChatSaved(items: found.items + more.items, rooms: found.rooms + more.rooms)
        }
        // turned off or signed out meanwhile
        guard self.client?.credentials == client.credentials else { throw LiveChatError.unavailable }
        savedByMeeting[meetingId] = found
    }

    static let roomsKey = "liveChatRooms"

    /// The room keeps the first host's meeting id and the server never learns the successor's, so this iPhone remembers
    /// which room its own meeting belongs to. Ids only, in no sync, and only ever asked of the same server and team.
    private struct Kept: Codable { var key, meetingId, roomId: String }
    private var kept: [Kept] { defaults.data(forKey: Self.roomsKey).flatMap { try? JSONDecoder().decode([Kept].self, from: $0) } ?? [] }

    func keepRoom(_ roomId: String, for meetingId: String, _ client: LiveChatClient) {
        let key = Self.key(client.credentials)
        guard !kept.contains(where: { $0.key == key && $0.meetingId == meetingId && $0.roomId == roomId }) else { return }
        defaults.set(try? JSONEncoder().encode(Array((kept + [Kept(key: key, meetingId: meetingId, roomId: roomId)]).suffix(500))), forKey: Self.roomsKey)
    }

    func keptRooms(for meetingId: String) -> [String] {
        guard let client else { return [] }
        let key = Self.key(client.credentials)
        return kept.filter { $0.key == key && $0.meetingId == meetingId }.map(\.roomId)
    }

    func savedChanged(_ item: LiveChatSavedItem) {
        if room?.id == item.roomId { room?.put(item) }
        for (meeting, saved) in savedByMeeting where saved.rooms.contains(where: { $0.id == item.roomId }) {
            var items = saved.items
            items.put(item)
            savedByMeeting[meeting] = LiveChatSaved(items: items, rooms: saved.rooms)
        }
    }

    func savedDeleted(_ itemId: String) {
        room?.saved.removeAll { $0.id == itemId }
        for (meeting, saved) in savedByMeeting where saved.items.contains(where: { $0.id == itemId }) {
            savedByMeeting[meeting] = LiveChatSaved(items: saved.items.filter { $0.id != itemId }, rooms: saved.rooms)
        }
    }
}
