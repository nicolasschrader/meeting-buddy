import Foundation

/// The event stream, the heartbeat and what they say.
extension LiveChat {
    var grace: TimeInterval { Double(info?.timing.disconnectGraceMs ?? 60_000) / 1000 }
    /// when an open chat closes here if the server stays away
    private var closesAt: Date { now().addingTimeInterval((hosting != nil && !held ? trustedUntil : lastContact + grace) - uptime()) }

    // MARK: - Stream

    /// Connected while Meeting Buddy is on screen, and in the background only for a chat that is open or about to be.
    func updateRunner() {
        let wanted = isEnabled && client != nil && (foreground || room != nil || orphan != nil || recovery != nil || asked != nil || autoPending)
        if !wanted { stopRunner(); return }
        guard runner == nil, let client else { return }
        runnerId += 1
        let id = runnerId
        runner = Task { [weak self] in
            await self?.run(client)
            guard let self, self.runnerId == id else { return }
            self.runner = nil
        }
    }

    func stopRunner() {
        runnerId += 1
        runner?.cancel(); runner = nil
        connection = .idle
    }

    private func run(_ client: LiveChatClient) async {
        var delay = 1
        while !Task.isCancelled {
            connection = room == nil ? .connecting : .reconnecting(until: closesAt)
            do {
                try await prepare(client)
                for try await event in client.events() {
                    guard !Task.isCancelled else { return }
                    if event.event == "ready" {
                        try await resync(client)
                        guard !Task.isCancelled else { return }
                        connection = .online
                        delay = 1
                    } else {
                        await handle(event, client)
                    }
                }
            } catch {
                guard !Task.isCancelled else { return }
                switch await settle(error) {
                case .signedOut: return
                case .unavailable:
                    // The room may still be there, and someone else may record in it: the minute goes on, as after a session
                    // that is over, and the server is asked until it says who records.
                    if recording != nil, let host = hosting { hosting = nil; orphan = host }
                    close(.connectionLost)
                    rooms = []
                    availability = .unsupported
                    // asked again the next time Meeting Buddy comes on screen
                    info = nil
                    connection = .idle
                    if orphan != nil || asked != nil { chase() }
                    return
                default: break
                }
            }
            guard !Task.isCancelled else { return }
            connection = room == nil ? .connecting : .reconnecting(until: closesAt)
            do { try await sleep(.seconds(delay)) } catch { return }
            delay = min(delay * 2, 15)
        }
    }

    func prepare(_ client: LiveChatClient) async throws {
        if info == nil {
            let found: LiveChatInfo?
            do { found = try await client.info() } catch ServerSyncError.notAMeetingBuddyServer { found = nil }
            guard !Task.isCancelled else { throw CancellationError() }
            guard let found else { throw LiveChatError.unavailable }
            info = found
        }
        if members.isEmpty {
            let list = try await client.members()
            guard !Task.isCancelled else { throw CancellationError() }
            learnMembers(list)
        }
        availability = .ready
    }

    /// There is no replay: everything is read again whenever the stream (re)opens.
    private func resync(_ client: LiveChatClient) async throws {
        await flushStops()
        let list = try await client.rooms()
        try Task.checkCancellation()
        rooms = list
        for r in list { revs[r.id] = max(revs[r.id] ?? 0, r.rev) }
        weighTurns(list)
        endOrphans()
        if let orphan { try await resolve(orphan) }
        await checkRecovery()
        if let open = room {
            if let mine = list.first(where: { $0.id == open.id }), mine.member != nil {
                apply(mine)
                try await load(client, mine)
            } else if let hosting {
                await lostHost(hosting)
            } else {
                close(list.contains { $0.id == open.id } ? .connectionLost : .ended)
            }
        }
        try Task.checkCancellation()
        await findOwnRoom(in: list)
        try Task.checkCancellation()
        if autoPending { await openForInvitees() }
    }

    /// Shows a room that was just joined or created, then reads what is in it.
    func open(_ info: LiveChatRoomInfo) async {
        // an event can overtake the answer
        let info = rooms.first { $0.id == info.id && $0.rev > info.rev && $0.member != nil } ?? info
        revs[info.id] = info.rev
        rooms.removeAll { $0.id == info.id }
        rooms.append(info)
        var new = LiveChatRoom(info)
        new.isHostHere = hosting?.roomId == info.id
        room = new
        lastContact = uptime()
        heartFailing = false
        startHeart()
        updateRunner()
        // unread or not, the next `ready` or heartbeat tries again
        if let client { do { try await load(client, info) } catch { heartFailing = true } }
    }

    /// `info`: asked for before this, so a change in between counts as not known yet.
    private func load(_ client: LiveChatClient, _ info: LiveChatRoomInfo, keepingOlder: Bool = false) async throws {
        let id = info.id
        async let page = client.messages(id)
        async let saved = client.saved(roomId: id)
        let (messages, items) = try await (page, saved)
        guard room?.id == id else { return }
        room?.replace(with: messages, keepingOlder: keepingOlder)
        room?.saved = items.items
        known = info.rev
        markReadSoon()
    }

    // MARK: - Heartbeat

    func startHeart() {
        heart?.cancel()
        heart = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let ms = self.heartFailing ? 5000 : (self.info?.timing.heartbeatMs ?? 15_000)
                do { try await self.sleep(.milliseconds(ms)) } catch { return }
                guard !Task.isCancelled else { return }
                await self.beat()
            }
        }
    }

    func beat() async {
        checkAuthority()
        guard room != nil else { return }
        if let orphan { try? await resolve(orphan) }
        guard let client, let id = room?.id else { return }
        // the server takes this iPhone for the host, and nothing is recorded here (the answer to a claim got lost): fall
        // silent, so it asks someone who does
        if hosting == nil, orphan == nil, recovery == nil, !claiming, rooms.first(where: { $0.id == id })?.member?.hostDeviceId == client.deviceId {
            close(.recordingFailed)
            return
        }
        let host = hosting, sent = uptime()
        do {
            let answer = try await client.heartbeat(id, canHost: host != nil || recorder.canRecord, epoch: host?.epoch)
            if let host, answer.hostEpoch == host.epoch { confirmed(host, sentAt: sent) }
            guard room?.id == id else { return }
            lastContact = uptime()
            if heartFailing || answer.rev > known {
                let fresh = try await client.room(id)
                guard room?.id == id else { return }
                apply(fresh)
                guard room?.id == id else { return }
                try await load(client, fresh, keepingOlder: !heartFailing)
                guard room?.id == id else { return }
                heartFailing = false
            }
            await syncPause()
            if hosting != nil, let occurrence = room?.occurrence { try? await client.holdLease(occurrence) }
        } catch let failure as LiveChatFailure where failure.code == "device_not_joined" && hosting == nil {
            // the person is still in on another device, only this one was dropped
            guard room?.id == id else { return }
            do { apply(try await client.join(id, canHost: recorder.canRecord)); lastContact = uptime() } catch { await beatFailed(error, id) }
        } catch {
            // an answer to a role that changed meanwhile says nothing about the one now
            guard hosting == host else { return }
            await beatFailed(error, id)
        }
    }

    private func beatFailed(_ error: any Error, _ id: String) async {
        guard room?.id == id, !(error is CancellationError) else { return }
        if (error as? LiveChatFailure)?.isGone == true {
            // over, and with it a recording made for it
            if hosting != nil { finish(.ended, id, title: room?.title) } else { close(.ended) }
            return
        }
        _ = await settle(error)
        guard room?.id == id else { return }
        heartFailing = true
        // out of reach for a minute: the chat closes here as it does on the server
        if hosting != nil && !held { checkAuthority(); return }
        guard uptime() - lastContact >= grace else { return }
        if let hosting { outOfReach(hosting) } else { close(.connectionLost) }
    }

    // MARK: - Events

    private struct AnyEvent: Decodable { let roomId: String; let rev: Int }
    private struct RoomEvent: Decodable { let room: LiveChatRoomInfo }
    private struct MessageEvent: Decodable { let roomId: String; let rev: Int; let message: LiveChatMessage }
    private struct DeletedEvent: Decodable { let roomId: String; let rev: Int; let messageId: String }
    private struct ReadEvent: Decodable { let roomId: String; let lastReadSeq: Int?; let unread: LiveChatUnread }
    private struct SavedEvent: Decodable { let roomId: String; let item: LiveChatSavedItem }
    private struct SavedDeletedEvent: Decodable { let roomId: String; let itemId: String }
    private struct EndedEvent: Decodable { let roomId: String; let savedItems: Int? }
    private struct LostEvent: Decodable { let roomId: String; let reason: String; let rejoin: String? }
    private struct OfferedEvent: Decodable { let roomId: String }
    private struct RequestedEvent: Decodable { let roomId: String; let from: LiveChatPerson }

    private func handle(_ event: ServerSentEvent, _ client: LiveChatClient) async {
        guard event.event.hasPrefix("chat.") else { return }
        let data = Data(event.data.utf8)
        func read<T: Decodable>(_ type: T.Type) -> T? { try? LiveChatJSON.decode(type, data) }
        // after a gap the next heartbeat reads everything again; it may only have been something this person can't see
        if let e = read(AnyEvent.self), room?.id == e.roomId, e.rev == known + 1 { known = e.rev }
        switch event.event {
        case "chat.room.updated":
            if let e = read(RoomEvent.self) { apply(e.room) }
        case "chat.message.created":
            if let e = read(MessageEvent.self) { arrived(e.message, in: e.roomId, rev: e.rev) }
        case "chat.message.updated":
            if let e = read(MessageEvent.self), room?.id == e.roomId { seen(e.roomId, e.rev); room?.put(e.message, rev: e.rev) }
        case "chat.message.deleted":
            if let e = read(DeletedEvent.self), room?.id == e.roomId { seen(e.roomId, e.rev); forget(messageId: e.messageId) }
        case "chat.read":
            if let e = read(ReadEvent.self), let room, room.id == e.roomId {
                self.room?.unread = e.unread
                self.room?.lastReadSeq = max(room.lastReadSeq, e.lastReadSeq ?? 0)
            }
        case "chat.saved.updated":
            if let e = read(SavedEvent.self) { savedChanged(e.item) }
        case "chat.saved.deleted":
            if let e = read(SavedDeletedEvent.self) { savedDeleted(e.itemId) }
        case "chat.room.ended":
            if let e = read(EndedEvent.self) { ended(e.roomId, savedItems: e.savedItems ?? 0) }
        case "chat.access.lost":
            if let e = read(LostEvent.self) { await lost(e.roomId, reason: e.reason, needsCode: e.rejoin == "code") }
        case "chat.host.offered":
            guard let e = read(OfferedEvent.self), room?.id == e.roomId else { return }
            if let fresh = try? await client.room(e.roomId) {
                // only the person asked gets this event
                me = me ?? fresh.member?.handover?.offeredTo?.userId
                apply(fresh)
            }
            if let takeover { notify(.takeover, roomId: e.roomId, title: takeover.title, person: takeover.hostName) }
        case "chat.host.requested":
            guard let e = read(RequestedEvent.self), let hosting, hosting.roomId == e.roomId, let room else { return }
            hostRequest = e.from
            notify(.hostRequest, roomId: e.roomId, title: room.title, person: e.from.name)
        default: break
        }
    }

    private func seen(_ id: String, _ rev: Int) { revs[id] = max(revs[id] ?? 0, rev) }

    /// A room as the server has it now, unless something newer is known.
    func apply(_ info: LiveChatRoomInfo) {
        guard info.rev >= revs[info.id] ?? 0 else { return }
        revs[info.id] = info.rev
        if let i = rooms.firstIndex(where: { $0.id == info.id }) { rooms[i] = info } else { rooms.append(info) }
        if recovery?.host.roomId == info.id { Task { await checkRecovery() } }
        guard room?.id == info.id else { return }
        guard let member = info.member else {
            if let hosting { lost(hosting) } else { Task { await droppedOut() } }
            return
        }
        if let h = hosting {
            if info.host.userId != h.userId || member.hostEpoch > h.epoch { handedOver() }
            else if info.state != .active || member.hostDeviceId != client?.deviceId { lost(h) }
        }
        room?.apply(info)
        room?.isHostHere = hosting?.roomId == info.id
        if takeover == nil, hosting == nil, recovery == nil { notifier.clear(roomId: info.id) }
        markReadSoon()
    }

    private func arrived(_ message: LiveChatMessage, in roomId: String, rev: Int) {
        guard room?.id == roomId else { return }
        seen(roomId, rev)
        guard room?.put(message, rev: rev) == true, !message.isMine else { return }
        if isReading && foreground { markReadSoon(); return }
        room?.unread.count += 1
        guard let me, message.mentions.contains(me) else { return }
        room?.unread.mentions += 1
        notify(.mention, roomId: roomId, title: room?.title ?? "", person: message.author.name)
    }

    private func ended(_ id: String, savedItems: Int) {
        rooms.removeAll { $0.id == id }
        forgetTurn(id)
        if recordingRoom == id { finish(.ended, id, title: nil, savedItems: savedItems) }
        else if room?.id == id { close(.ended, savedItems: savedItems) }
        updateRunner()
    }

    private func lost(_ id: String, reason: String, needsCode: Bool) async {
        if needsCode { rooms.removeAll { $0.id == id } }
        if reason == "removed" { removed(from: id); return }
        guard room?.id == id else { return }
        if let hosting { await lostHost(hosting); return }
        close(reason == "left" ? .left : .connectionLost)
        closed?.needsCode = needsCode
        if !needsCode, let list = try? await client?.rooms() { rooms = list }
    }
}
