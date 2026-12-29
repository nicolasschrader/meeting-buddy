import Foundation

/// The recording's side: opening a room for it, keeping both in step, and the host role changing hands.
extension LiveChat {
    static let stopsKey = "liveChatStops", turnsKey = "liveChatTurns"

    /// A chat can be opened for what this iPhone records.
    public var canHost: Bool { isEnabled && availability == .ready && recording != nil && parting == nil && (room == nil || hosting != nil) }

    // MARK: - From the recorder

    /// Every recording is announced, whether the chat is on or not; off, it is only remembered here.
    public func recordingStarted(_ new: LiveChatRecording) {
        recording = new
        customTitle = nil
        if let hosting, hosting.roomId == taking { keepTurn(hosting.roomId, hosting.epoch) }
        endOrphans()
        // after a takeover the room is there already
        guard isEnabled, client != nil, hosting == nil, orphan == nil, !held, room == nil, !new.isPrivate else { return }
        autoPending = true
        updateRunner()
        if connection == .online { Task { await openForInvitees() } }
    }

    public func recordingPaused(_ paused: Bool) {
        guard recording != nil, recording?.isPaused != paused else { return }
        recording?.isPaused = paused
        guard hosting != nil else { return }
        // after a long call the role may be gone: ask now, not at the next heartbeat
        Task { await syncPause(); if !paused { await beat() } }
    }

    /// This iPhone's recording is paused until a tap and the server agree, and why. Show it with Resume and Stop.
    public var recordingHold: LiveChatHold? {
        guard held else { return nil }
        if let recovery { return .nobodyRecords(until: recovery.deadline) }
        if hosting != nil { return .ready }
        return availability == .signedOut ? .signedOut : .noConnection
    }

    /// The recorder must not go on by itself (a call that ends, the app coming back): Resume goes through
    /// `acceptTakeover()`. True from the second the minute is over, even if the iPhone slept through it.
    public var holdsRecording: Bool { held || expired }

    /// This iPhone's recording has a chat, or waits because of one. False for any other recording, also while a teammate's
    /// chat is open here or this one's room is still being asked for.
    public var coversRecording: Bool { recordingRoom != nil || holdsRecording }

    /// Stopped by the person: the chat closes for everyone and what wasn't saved is deleted on the server.
    public func recordingStopped() {
        let host = hosting ?? orphan ?? recovery?.host, lost = asked?.recording
        recording = nil; autoPending = false; customTitle = nil; hosting = nil
        release()
        // if someone else has the role by now, the server doesn't listen to it
        if let host {
            rooms.removeAll { $0.id == host.roomId }
            addStop(host.roomId, epoch: host.epoch)
            if room?.id == host.roomId { close(.ended) }
        } else if let lost { addStop(nil, meetingId: lost, epoch: 1) } else { updateRunner(); return }
        let back = reclaiming
        flushing = Task {
            await flushStops()
            // the server may have given the role back meanwhile: then the stop needs the new epoch
            if let back { _ = await back.result; await flushStops() }
            updateRunner(); stopAgain()
        }
    }

    /// Waits until the last stop reached the server or couldn't; for the app's background time.
    public func stopsSent() async { await flushing?.value }

    /// The microphone or the file failed. With others in the chat, this iPhone falls silent and the server asks one of
    /// them to go on recording; alone, there is nothing to hand over.
    public func recordingFailed() {
        guard let hosting, let room, room.participants.contains(where: { $0.userId != hosting.userId }) else {
            // the server is asking the others already
            if recovery != nil { recording = nil; customTitle = nil; release(); updateRunner() } else { recordingStopped() }
            return
        }
        recording = nil; autoPending = false; customTitle = nil
        self.hosting = nil
        release()
        close(.recordingFailed)
    }

    // MARK: - Opening the room

    /// Opens the chat when teammates are invited to the meeting being recorded. Without any, nothing leaves the iPhone.
    func openForInvitees() async {
        guard autoPending, let rec = recording, room == nil || hosting != nil, client != nil, info != nil else { return }
        let around = await recorder.occasions()
        guard recording?.id == rec.id, autoPending else { return }
        // a meeting only this iPhone or the computer knows is shared by showing the code or inviting someone, never by itself
        guard let occasion = LiveChatOccasion.current(in: around, now: rec.startedAt), occasion.isShared else { autoPending = false; return }
        let invited = occasion.internalInvitees(members: members, me: me)
        guard !invited.isEmpty else { autoPending = false; return }
        do {
            try await openRoom(title: occasion.title, invitees: invited, withCode: false)
            // the code was shown first: the room is there, without them
            try await addInvitees(invited)
            autoPending = false
        } catch {
            // otherwise kept for the next time the server answers
            if !Self.isTransient(error), error as? LiveChatError != .offline { autoPending = false; _ = await settle(error) }
        }
    }

    /// One room per recording: a second caller waits for the first and uses its room.
    private func openRoom(title: String?, invitees: [String], withCode: Bool) async throws {
        while let opening { _ = try? await opening.value; if self.opening == opening { self.opening = nil } }
        if hosting != nil { return }
        guard let client, let rec = recording else { throw LiveChatError.notRecording }
        guard room == nil, parting == nil else { throw LiveChatError.busy }
        let fallback = title.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 } ?? rec.title
        let name = String((customTitle ?? fallback).prefix(info?.limits.maxTitleLength ?? 200))
        let task = Task { @MainActor in try await self.ask(client, for: rec.id, title: name, invitees: invitees, withCode: withCode) }
        opening = task
        defer { if opening == task { opening = nil } }
        try await task.value
    }

    /// The request itself, and what its answer means for the microphone (contract 4e). An answer that got lost is asked for
    /// once more here and then by `chase`: the same request again never makes a second room.
    private func ask(_ client: LiveChatClient, for id: String, title: String, invitees: [String], withCode: Bool) async throws {
        making = id
        defer {
            making = nil
            if asked?.unheard == true || (orphan != nil && room == nil) { chase() }
        }
        var ask = asked ?? Asked(recording: id, title: title, invitees: [], withCode: false)
        ask.invitees += invitees.filter { !ask.invitees.contains($0) }
        ask.withCode = ask.withCode || withCode
        // from the first request on the server may count this iPhone as a host; a recording still waiting for its own room keeps its minute
        if asked == nil, orphan == nil { trustedUntil = uptime() + grace }
        asked = ask
        watch()
        for again in [true, false] {
            let sent = uptime()
            do {
                let made = try await client.create(meetingId: id, title: ask.title, invitees: ask.invitees, withCode: ask.withCode)
                guard let member = made.room.member else { throw ServerSyncError.invalidResponse }
                let host = Hosting(roomId: made.room.id, epoch: member.hostEpoch, userId: made.room.host.userId)
                guard recording?.id == id, self.client?.credentials == client.credentials else {
                    // stopped, or the chat turned off, while the room was being made. Signed in again: asked anew
                    if asked?.recording == id { asked?.unheard = true }
                    await end(host, client, recording: id)
                    throw LiveChatError.notRecording
                }
                // a room that was there already has been waiting for a heartbeat since the first request
                hosts(host, until: made.isNew ? sent + grace : trustedUntil)
                me = host.userId
                closed = nil
                if !keptRooms(for: id).isEmpty { keepRoom(host.roomId, for: id, client) }
                if !made.isNew { do { try await prove(host, client) } catch { if !Self.isTransient(error) { _ = await settle(error) } } }
                guard hosting == host else { throw LiveChatError.notHost }
                await open(made.room)
                await syncPause()
                return
            } catch {
                // what became of it is the business of whoever stopped or turned it off
                guard recording?.id == id, asked?.recording == id else { throw error }
                if Self.isUnclear(error) {
                    asked?.unheard = true
                    if again { continue }
                } else if let failure = error as? LiveChatFailure, failure.code == "room_exists" {
                    // without its id it may have ended this moment
                    if failure.roomId == nil, asked?.unheard == true, again { continue }
                    await exists(failure.roomId, client)
                } else {
                    // most say nothing about an earlier one
                    if asked?.unheard != true || Self.provesNoRoom(error) { noRoom() }
                    if error is LiveChatUnsent { neverSent = id }
                }
                throw error
            }
        }
    }

    /// There is a room for this recording, and this iPhone isn't its host, or no longer.
    private func exists(_ roomId: String?, _ client: LiveChatClient) async {
        guard let ask = asked else { return }
        guard let roomId else {
            // Paused, someone had the time to take over and to throw this person out. Otherwise it is a stranger's.
            if held { finish(.takenOver, "", title: ask.title) } else { noRoom() }
            return
        }
        if !ask.unheard {
            // never this iPhone's, unless this person is its host
            guard let there = try? await client.room(roomId), there.host.userId == me else { if asked == ask { noRoom() }; return }
            guard asked == ask, recording?.id == ask.recording else { return }
        }
        asked = nil
        let host = Hosting(roomId: roomId, epoch: 1, userId: me ?? "")
        hold(host)
        try? await resolve(host)
    }

    /// The server has no room for this recording: it is as free as any other. Paused, it waits for the person.
    private func noRoom() {
        asked = nil
        if held, hosting == nil, orphan == nil, recovery == nil { release() }
    }

    /// Asks again for the room whose answer never came.
    private func askAgain() async throws {
        guard let client, asked != nil else { return }
        // forgotten when the server said that the chat is off
        if info == nil { try await prepare(client); updateRunner() }
        guard let ask = asked, recording?.id == ask.recording, self.client?.credentials == client.credentials else { return }
        try await openRoom(title: ask.title, invitees: ask.invitees, withCode: ask.withCode)
        if autoPending { await openForInvitees() }
    }

    /// The stream may stay open and say nothing, or be down as well: asked until the server has answered.
    func chase() {
        guard chasing == nil else { return }
        chasing = Task { [weak self, sleep] in
            var wait = 5
            while true {
                try? await sleep(.seconds(wait))
                guard let self else { return }
                guard self.client != nil, self.availability != .signedOut, self.asked != nil || (self.orphan != nil && self.room == nil) else { break }
                wait = min(wait * 2, 30)
                if self.opening != nil { continue }
                if let orphan = self.orphan { try? await self.resolve(orphan) } else {
                    do { try await self.askAgain() } catch { if !Self.isTransient(error) { _ = await self.settle(error) } }
                }
            }
            self?.chasing = nil
        }
    }

    /// What the list of rooms says about a recording whose room isn't known here.
    func findOwnRoom(in list: [LiveChatRoomInfo]) async {
        guard let id = recording?.id, room == nil, hosting == nil, orphan == nil, recovery == nil, parting == nil, opening == nil else { return }
        if asked == nil {
            guard neverSent == id, let own = list.first(where: { $0.meetingId == id }) else { return }
            asked = Asked(recording: id, title: own.title, invitees: [], withCode: true, unheard: true)
            trustedUntil = uptime() + grace
        }
        do { try await askAgain() } catch { if !Self.isTransient(error) { _ = await settle(error) } }
    }

    /// The six digits and QR text for teammates who aren't invited. Opens the chat if there is none yet.
    public func showCode() async throws -> LiveChatInvite {
        _ = try ready()
        guard recording != nil else { throw LiveChatError.notRecording }
        try await asking { try await openRoom(title: nil, invitees: [], withCode: true) }
        if autoPending { Task { await openForInvitees() } }
        if let invite = room?.invite { return invite }
        let (client, room, host) = try asHost()
        apply(try await asking { try await client.code(room.id, epoch: host.epoch) })
        guard let invite = self.room?.invite else { throw LiveChatError.accessLost }
        return invite
    }

    /// Lets teammates join without the code. Opens the chat if there is none yet.
    public func invite(_ people: [LiveChatPerson.ID]) async throws {
        _ = try ready()
        guard recording != nil else { throw LiveChatError.notRecording }
        let others = people.filter { $0 != me }
        guard !others.isEmpty else { return }
        try await asking { try await openRoom(title: nil, invitees: others, withCode: false) }
        try await addInvitees(others)
    }

    private func addInvitees(_ others: [String]) async throws {
        let (client, room, host) = try asHost()
        let missing = others.filter { id in !room.invitees.contains { $0.userId == id } }
        guard !missing.isEmpty else { return }
        apply(try await asking { try await client.invite(room.id, epoch: host.epoch, userIds: missing) })
    }

    // MARK: - Host only

    private func asHost() throws -> (LiveChatClient, LiveChatRoom, Hosting) {
        let (client, room) = try inRoom()
        guard let hosting, hosting.roomId == room.id else { throw LiveChatError.notHost }
        return (client, room, hosting)
    }

    /// Names the meeting here and for everyone in the chat. Before there is a chat it only stays on this iPhone.
    public func rename(_ title: String) async throws {
        let name = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(info?.limits.maxTitleLength ?? 200))
        guard !name.isEmpty else { throw LiveChatError.emptyMessage }
        guard recording != nil else { throw LiveChatError.notRecording }
        if hosting != nil {
            let (client, room, host) = try asHost()
            apply(try await asking { try await client.rename(room.id, epoch: host.epoch, title: name) })
        } else if room != nil { throw LiveChatError.notHost }
        customTitle = name
        recorder.renameRecording(name)
    }

    /// Out at once on all their devices. The code would let them in again, without what was written before.
    public func remove(_ userId: LiveChatPerson.ID) async throws {
        let (client, room, host) = try asHost()
        apply(try await asking { try await client.remove(room.id, epoch: host.epoch, userId: userId) })
    }

    /// Offers the recording to someone in the chat. This iPhone goes on recording until they accept.
    public func transferHost(to userId: LiveChatPerson.ID) async throws {
        let (client, room, host) = try asHost()
        apply(try await asking { try await client.transfer(room.id, epoch: host.epoch, to: userId) })
        hostRequest = nil
    }

    /// Asks the one recording to hand it over. Never starts the microphone.
    public func requestHost() async throws {
        let (client, room) = try inRoom()
        guard hosting == nil else { return }
        try await asking { try await client.requestHost(room.id) }
    }

    func syncPause() async {
        guard let client, let hosting, let room, room.id == hosting.roomId, room.state == .active,
              let paused = recording?.isPaused, paused != room.isPaused else { return }
        // otherwise the next heartbeat tries again
        do { apply(try await client.setPaused(room.id, epoch: hosting.epoch, paused)) } catch { if !Self.isTransient(error) { _ = await settle(error) } }
    }

    // MARK: - The right to record

    /// The room whose recording is on this iPhone, whoever has the role now.
    var recordingRoom: String? { recording == nil ? nil : (hosting ?? orphan ?? recovery?.host)?.roomId }

    /// Nothing was heard for a minute while the microphone is on: the server may have asked someone else by now.
    private var expired: Bool { !held && ((hosting ?? orphan) != nil || parting != nil || asked != nil) && uptime() >= trustedUntil }

    /// `until`: a minute after the request was sent, not answered: that is the latest moment the server knew this iPhone was there.
    private func hosts(_ host: Hosting, until: TimeInterval) {
        hosting = host; orphan = nil; recovery = nil; parting = nil; asked = nil
        // a role taken over counts from when its microphone runs, see `recordingStarted`
        if host.roomId == taking { forgetTurn(host.roomId) } else { keepTurn(host.roomId, host.epoch) }
        trustedUntil = until
        watch()
    }

    /// Only this counts for the server: that a room names this iPhone its host doesn't restart the minute.
    private func prove(_ host: Hosting, _ client: LiveChatClient) async throws {
        let sent = uptime()
        if try await client.heartbeat(host.roomId, canHost: true, epoch: host.epoch).hostEpoch == host.epoch { confirmed(host, sentAt: sent) }
    }

    /// The server answered a heartbeat of the host. A late answer counts from when it was asked.
    func confirmed(_ host: Hosting, sentAt: TimeInterval) {
        guard hosting == host else { return }
        trustedUntil = max(trustedUntil, sentAt + grace)
        watch()
        checkAuthority()
    }

    /// A timer of its own: a heartbeat that hangs or a stream that says nothing can't put it off.
    private func watch() {
        watching?.cancel()
        watching = Task { [weak self, sleep] in
            // measured here and again after each sleep: this may start late
            while !Task.isCancelled, let left = self.map({ $0.trustedUntil - $0.uptime() }) {
                guard left > 0 else { self?.checkAuthority(); return }
                // short steps: a sleep that begins late can't run past the end by more than one
                do { try await sleep(.seconds(min(left, 5))) } catch { return }
            }
        }
    }

    /// Also asked wherever the iPhone may just have woken up, since timers run late then.
    func checkAuthority() {
        guard expired else { return }
        // no chat to wait in: saved instead of paused
        if parting != nil { handedOver(); return }
        if let host = hosting ?? orphan { outOfReach(host); return }
        // whether there is a room at all isn't known yet
        guard let asked else { return }
        pauseHeld()
        announce(asked.recording, title: asked.title, name: members.first { $0.id == me }?.name ?? "")
        stopRunner(); updateRunner()
    }

    /// The chat goes and this recording runs on, for the rest of the minute the server last granted it.
    func part(with id: String) {
        parting = id
        watch()
    }

    /// Ends the room of a recording whose chat goes away here. Only a room that is over sets the recording free; a no means
    /// that someone else has the role; no answer leaves it to the minute.
    func end(_ host: Hosting, _ client: LiveChatClient, recording id: String?) async {
        var refused = false
        do { try await client.stop(host.roomId, epoch: host.epoch) } catch {
            if (error as? LiveChatFailure)?.isGone != true {
                guard Self.isRefusal(error) else { return }
                refused = true
            }
        }
        // stopped by hand, or already saved
        guard let id, parting == id else { return }
        if refused { handedOver() } else { release() }
    }

    /// The same for a room whose id never arrived. The list of rooms has it if it exists; nothing is made any more.
    func end(lost meetingId: String, _ client: LiveChatClient, recording id: String?) async {
        guard let list = try? await client.rooms() else { return }
        if let room = list.first(where: { $0.meetingId == meetingId }) {
            await end(Hosting(roomId: room.id, epoch: room.member?.hostEpoch ?? 1, userId: room.host.userId), client, recording: id)
        } else if let id, parting == id { release() }
    }

    /// The microphone goes off, the chat closes, and the server is asked as soon as it answers.
    func outOfReach(_ host: Hosting) {
        let title = room?.title ?? recording?.title ?? "", name = room?.host.name ?? ""
        hold(host)
        if room?.id == host.roomId { close(.connectionLost) }
        announce(host.roomId, title: title, name: name)
        stopRunner(); updateRunner()
    }

    /// Everything recorded so far stays. Only the recording of this room is ever touched.
    private func hold(_ host: Hosting) {
        hosting = nil; recovery = nil; autoPending = false; hostRequest = nil
        room?.isHostHere = false
        orphan = recording == nil ? nil : host
        pauseHeld()
    }

    private func pauseHeld() {
        guard !held, let id = recording?.id else { return }
        held = true
        recording?.isPaused = true
        recorder.pauseRecording(id)
    }

    private func announce(_ roomId: String, title: String, name: String) {
        guard held, announced == nil else { return }
        announced = roomId
        notify(.resume, roomId: roomId, title: title, person: name)
    }

    /// The recording is no longer waiting for the server.
    func release() {
        unannounce()
        orphan = nil; recovery = nil; parting = nil; asked = nil; held = false
        watching?.cancel(); watching = nil
    }

    private func unannounce() {
        if let announced { notifier.clear(roomId: announced) }
        announced = nil
    }

    /// Someone else records now, or the room is gone: this iPhone stops and keeps what it has as a meeting.
    func handedOver() {
        let mine = recording?.id
        if let id = recordingRoom { forgetTurn(id) }
        release()
        hosting = nil; autoPending = false; hostRequest = nil
        room?.isHostHere = false
        recording = nil; customTitle = nil
        if let mine { Task { await recorder.stopRecording(mine) } }
    }

    /// The same with the chat closed, and a word on why.
    func finish(_ reason: LiveChatClosed.Reason, _ roomId: String, title: String?, savedItems: Int = 0) {
        let name = title ?? room?.title ?? closed?.title ?? recording?.title ?? ""
        handedOver()
        if reason == .ended { rooms.removeAll { $0.id == roomId } }
        if room?.id == roomId { close(reason, savedItems: savedItems) }
        else { closed = LiveChatClosed(reason: reason, roomId: roomId, title: name, savedItems: savedItems, needsCode: false) }
        updateRunner()
    }

    /// The server no longer takes this iPhone for the host: the microphone goes off first, then it is asked who is.
    func lostHost(_ host: Hosting) async {
        guard hosting == host else { return }
        hold(host)
        // no answer: asked again with the next heartbeat or connection
        try? await resolve(host)
    }

    func lost(_ host: Hosting) {
        hold(host)
        Task { try? await resolve(host) }
    }

    /// Who records now? Throws when the server couldn't say.
    func resolve(_ host: Hosting) async throws {
        guard orphan == host, let client else { return }
        let fresh: LiveChatRoomInfo
        do { fresh = try await client.room(host.roomId) } catch {
            guard orphan == host else { return }
            guard let failure = error as? LiveChatFailure else { throw error }
            switch (failure.status, failure.code) {
            case (401, _), (403, "session_required"):
                sessionOver()
                throw LiveChatError.signedOut
            case (403, "code_required"): removed(from: host.roomId)
            case (403, "not_an_org_member"), (404, "not_found"): finish(.ended, host.roomId, title: nil)
            default: throw error
            }
            return
        }
        guard orphan == host, recording != nil else { return }
        // who this person is may not be known yet when only a room of their own was found
        let host = host.userId.isEmpty ? Hosting(roomId: host.roomId, epoch: host.epoch, userId: fresh.host.userId) : host
        if fresh.state == .active, fresh.host.userId == host.userId, let member = fresh.member, member.hostDeviceId == client.deviceId {
            // Nobody was asked: the server was away itself and doesn't count that time. With a newer epoch, this iPhone took
            // the role back and never got the answer.
            let host = Hosting(roomId: host.roomId, epoch: member.hostEpoch, userId: host.userId)
            hosting = host; orphan = nil
            keepTurn(host.roomId, host.epoch)
            if room == nil { await open(fresh) } else { apply(fresh); room?.isHostHere = hosting == host }
            await beat()
            if hosting == host { announce(fresh.id, title: fresh.title, name: fresh.host.name) }
        } else if fresh.state != .active, fresh.host.userId == host.userId {
            pauseHeld()
            orphan = nil
            recovery = Recovery(host: host, title: fresh.title, hostName: fresh.host.name, deadline: fresh.member?.handover?.deadlineAt)
            if room?.id == host.roomId { close(.connectionLost) }
            announce(fresh.id, title: fresh.title, name: fresh.host.name)
            updateRunner()
        } else if room?.id == host.roomId, fresh.member != nil {
            // still in the chat, as a participant
            handedOver()
            apply(fresh)
        } else {
            finish(.takenOver, host.roomId, title: fresh.title)
        }
    }

    /// While nobody has the role: did someone take it, or did the room close?
    func checkRecovery() async {
        guard let r = recovery, !claiming else { return }
        if let info = rooms.first(where: { $0.id == r.host.roomId }), info.state != .active, info.host.userId == r.host.userId { return }
        orphan = r.host; recovery = nil
        try? await resolve(r.host)
    }

    /// Asks for the role, after a tap and with the microphone granted. When the answer gets lost, now or with an earlier tap
    /// (the server gives the role only once), the room says who has it, and a heartbeat that this iPhone still does.
    private func claim(_ roomId: String, _ client: LiveChatClient, lostAt: Date?) async throws -> (won: LiveChatClient.Claim, sentAt: TimeInterval) {
        var sent = uptime()
        do { return (try await client.claim(roomId), sent) } catch where Self.isUnclear(error) || (error as? LiveChatFailure)?.code == "claim_not_available" {
            for wait in [0, 1, 3] {
                if wait > 0 { try await sleep(.seconds(wait)) }
                guard self.client?.credentials == client.credentials else { break }
                do {
                    let fresh = try await client.room(roomId)
                    guard fresh.state == .active, let member = fresh.member, member.isHost, member.hostDeviceId == client.deviceId else { break }
                    sent = uptime()
                    guard try await client.heartbeat(roomId, canHost: true, epoch: member.hostEpoch).hostEpoch == member.hostEpoch else { break }
                    return (LiveChatClient.Claim(room: fresh, recordingGap: lostAt.map { .init(fromAt: $0, toAt: now()) }), sent)
                } catch where Self.isTransient(error) { continue } catch { break }
            }
            throw error
        }
    }

    private func claimBack(_ r: Recovery) async throws {
        guard let client, !claiming else { throw LiveChatError.takeoverGone }
        claiming = true
        let task = Task { @MainActor in
            defer { claiming = false; reclaiming = nil }
            try await reclaim(r, client)
        }
        reclaiming = task
        try await task.value
    }

    private func reclaim(_ r: Recovery, _ client: LiveChatClient) async throws {
        let mine = recording?.id
        do {
            let (won, sent) = try await claim(r.host.roomId, client, lostAt: nil)
            guard recovery == r else {
                // Turned off or signed out meanwhile, which wanted this chat to end. After a stop, `recordingStopped` goes on.
                if recording?.id != mine, self.client?.credentials != client.credentials, !stops.contains(where: { $0.roomId == won.room.id }) {
                    try? await client.stop(won.room.id, epoch: won.room.member?.hostEpoch ?? r.host.epoch + 1)
                }
                throw LiveChatError.takeoverGone
            }
            await took(won, client, sentAt: sent)
        } catch let failure as LiveChatFailure where Self.isRefusal(failure) {
            // someone was faster, or it closed: the server says which
            guard recovery == r else { throw LiveChatError.takeoverGone }
            orphan = r.host; recovery = nil
            try? await resolve(r.host)
            throw LiveChatError.takeoverGone
        } catch { throw await settle(error) }
    }

    private func took(_ won: LiveChatClient.Claim, _ client: LiveChatClient, sentAt: TimeInterval) async {
        guard let member = won.room.member, self.client?.credentials == client.credentials else { return }
        hosts(Hosting(roomId: won.room.id, epoch: member.hostEpoch, userId: won.room.host.userId), until: sentAt + grace)
        me = won.room.host.userId
        declinedOffer = nil; closed = nil
        // an old stop was about the recording before
        stops.removeAll { $0.roomId == won.room.id }
        notifier.clear(roomId: won.room.id)
        if room?.id == won.room.id { apply(won.room); room?.isHostHere = true; lastContact = uptime() } else { await open(won.room) }
        room?.recordingGap = won.recordingGap.map { DateInterval(start: min($0.fromAt, $0.toAt), end: max($0.fromAt, $0.toAt)) }
    }

    /// The person tapped Resume on their own paused recording. It goes on only with a yes from the server that was asked
    /// after the tap.
    private func resumeHeld() async throws {
        guard let id = recording?.id else { throw LiveChatError.takeoverGone }
        if availability == .signedOut { throw LiveChatError.signedOut }
        guard await recorder.requestMicrophone() else { throw LiveChatError.microphoneOff }
        if let orphan { try await asking { try await resolve(orphan) } }
        else if asked != nil {
            // "someone has it" isn't an error here: what was found out follows below
            do { try await askAgain() } catch let failure as LiveChatFailure where failure.code == "room_exists" {} catch {
                let why = await settle(error)
                if held { throw why }
            }
            // the server knows of no room, so there is nobody to ask
            if !held, recording?.id == id { recorder.resumeRecording(id); return }
        }
        guard held, recording?.id == id else { throw LiveChatError.takeoverGone }
        if let recovery { try await claimBack(recovery) } else {
            guard let client, let host = hosting else { throw LiveChatError.offline }
            try await asking { try await prove(host, client) }
        }
        guard held, recording?.id == id, hosting != nil else { throw LiveChatError.takeoverGone }
        // the answer took so long that it is worth nothing
        guard uptime() < trustedUntil else { throw LiveChatError.offline }
        held = false
        unannounce()
        watch()
        // the recorder reports back with `recordingPaused(false)`, or stays paused when the microphone is taken
        recorder.resumeRecording(id)
    }

    // MARK: - Taking over

    /// There while this person may take over the recording. Show it with both answers; never accept by itself.
    public var takeover: LiveChatTakeover? {
        if let r = recovery {
            return r.declined ? nil : LiveChatTakeover(roomId: r.host.roomId, title: r.title, reason: .resume, hostName: r.hostName, expiresAt: r.deadline)
        }
        if held, hosting != nil, let room { return LiveChatTakeover(roomId: room.id, title: room.title, reason: .resume, hostName: room.host.name, expiresAt: nil) }
        guard hosting == nil, !held, recorder.canRecord, let room, let h = room.handover else { return nil }
        func offer(_ reason: LiveChatTakeover.Reason, _ until: Date?) -> LiveChatTakeover? {
            until != nil && until == declinedOffer ? nil
                : LiveChatTakeover(roomId: room.id, title: room.title, reason: reason, hostName: room.host.name, expiresAt: until)
        }
        if room.state == .frozen { return h.openToAll ? offer(.frozen, h.deadlineAt) : nil }
        guard let to = h.offeredTo, to.userId == me else { return nil }
        return offer(h.kind == "transfer" ? .transfer : .hostLost, h.offerExpiresAt)
    }

    /// Only from a tap: asks for the microphone if needed, takes the role, and records once the server agreed. For this
    /// iPhone's own paused recording it works whenever `recordingHold` is set, also without a `takeover`.
    public func acceptTakeover() async throws {
        checkAuthority()
        if held { try await resumeHeld(); return }
        guard let offer = takeover else { throw LiveChatError.takeoverGone }
        let client = try ready()
        guard recording == nil else { throw LiveChatError.busy }
        guard await recorder.requestMicrophone() else {
            await declineTakeover()
            throw LiveChatError.microphoneOff
        }
        // iOS's prompt can outlast the offer
        guard takeover?.roomId == offer.roomId else { throw LiveChatError.takeoverGone }
        guard !claiming else { throw LiveChatError.busy }
        claiming = true
        taking = offer.roomId
        defer { taking = nil }
        // the answer may get lost: a turn from before must not grow into the one asked for here
        turns = turns.map { var turn = $0; if turn.roomId == offer.roomId { turn.onlyThisTurn = true }; return turn }
        let lostAt = room?.handover?.hostLostAt
        do {
            defer { claiming = false }
            let (won, sent) = try await asking { try await claim(offer.roomId, client, lostAt: lostAt) }
            await took(won, client, sentAt: sent)
        }
        checkAuthority()
        guard hosting?.roomId == offer.roomId else { throw LiveChatError.takeoverGone }
        let gap = room?.recordingGap
        let started = await recorder.startRecording(gap: gap)
        guard let started else {
            // Nothing was recorded here: falls silent, and the server asks the next one. Not ended, also when nobody else is in it now.
            if hosting?.roomId == offer.roomId {
                forgetTurn(offer.roomId)
                hosting = nil
                release()
                close(.recordingFailed)
            }
            throw LiveChatError.microphoneOff
        }
        keepRoom(offer.roomId, for: started, client)
        // given to someone else, or out of reach, while the microphone started
        checkAuthority()
        if hosting?.roomId != offer.roomId {
            await recorder.stopRecording(started)
            throw LiveChatError.takeoverGone
        }
    }

    public func declineTakeover() async {
        guard let offer = takeover else { return }
        if offer.reason == .resume {
            // stays paused, and Resume still works, until someone takes over or the chat closes
            guard recovery != nil else { return }
            recovery?.declined = true
            notifier.clear(roomId: offer.roomId)
            try? await client?.decline(offer.roomId)
            return
        }
        declinedOffer = offer.expiresAt
        notifier.clear(roomId: offer.roomId)
        // in `frozen` nobody in particular was asked
        if offer.reason != .frozen { try? await client?.decline(offer.roomId) }
    }

    // MARK: - Stops that still have to reach the server

    private struct Stop: Codable, Equatable {
        /// server and team, so a stop never goes to another one
        var key: String
        /// nil: only the recording is known, the answer with the room never arrived
        var roomId: String?
        var meetingId: String?
        var epoch: Int
        var at: Date
        /// never asked again with a newer turn, see `endOrphans`
        var onlyThisTurn: Bool?
    }

    private var stops: [Stop] { get { stored(Self.stopsKey) } set { store(newValue, Self.stopsKey) } }
    private func stored(_ key: String) -> [Stop] { defaults.data(forKey: key).flatMap { try? JSONDecoder().decode([Stop].self, from: $0) } ?? [] }
    private func store(_ list: [Stop], _ key: String) {
        if list.isEmpty { defaults.removeObject(forKey: key) } else { defaults.set(try? JSONEncoder().encode(list), forKey: key) }
    }

    /// Kept over a relaunch (ids only), so a recording stopped offline still deletes its chat.
    private func addStop(_ roomId: String?, meetingId: String? = nil, epoch: Int, onlyThisTurn: Bool? = nil) {
        guard let client else { return }
        stops.append(Stop(key: Self.key(client.credentials), roomId: roomId, meetingId: meetingId, epoch: epoch, at: now(), onlyThisTurn: onlyThisTurn))
        if let roomId { forgetTurn(roomId) }
    }

    // MARK: - A role left behind

    /// The rooms this iPhone is host of and recorded for, as the stop each would need (ids only). They outlive the app: once the
    /// host's minute is over the server names neither the device nor the turn.
    private var turns: [Stop] { get { stored(Self.turnsKey) } set { if newValue != turns { store(newValue, Self.turnsKey) } } }

    /// Only for a turn the server gave this iPhone.
    private func keepTurn(_ roomId: String, _ epoch: Int) {
        guard let client else { return }
        let key = Self.key(client.credentials)
        guard !turns.contains(where: { $0.key == key && $0.roomId == roomId && $0.epoch == epoch }) else { return }
        turns = turns.filter { $0.roomId != roomId } + [Stop(key: key, roomId: roomId, epoch: epoch, at: now())]
    }

    func forgetTurn(_ roomId: String) { turns.removeAll { $0.roomId == roomId } }

    /// What a fresh list says about them. A turn it names as this iPhone's counts also when the answer that gave it got lost, but only if
    /// this iPhone recorded for the room: it made it (turn 1), or has a turn there already. Not one from a takeover that never recorded.
    func weighTurns(_ list: [LiveChatRoomInfo]) {
        guard let client else { return }
        for r in list where r.state == .active && !stops.contains(where: { $0.roomId == r.id }) {
            if let member = r.member, member.isHost, member.hostDeviceId == client.deviceId,
               member.hostEpoch == 1 || turns.contains(where: { $0.roomId == r.id && $0.onlyThisTurn != true }) { keepTurn(r.id, member.hostEpoch) }
        }
        turns.removeAll { turn in
            if turn.roomId == recordingRoom || turn.roomId == hosting?.roomId { return false }
            guard turn.key == Self.key(client.credentials) else { return now().timeIntervalSince(turn.at) >= 24 * 3600 }
            return !list.contains { isOwn(turn, $0) }
        }
    }

    /// As far as the room shows: still this person's, on this iPhone while it names a device, and nobody had a later turn.
    private func isOwn(_ turn: Stop, _ r: LiveChatRoomInfo) -> Bool {
        r.id == turn.roomId && (me == nil || r.host.userId == me) && (r.state != .active || r.member?.hostDeviceId == client?.deviceId)
            && (r.member == nil || r.member?.hostEpoch == turn.epoch)
    }

    /// The app went down as host, or its recorder broke while it ran, and something new is recorded here. Nobody keeps the old
    /// room alive, so within a minute somebody else would be asked to record beside this iPhone: it is ended, as Stop would have done. Unlike on the Mac
    /// (contract 4f) the event can't be compared, an iPhone names none. The server refuses the old turn once anybody took over.
    func endOrphans() {
        guard let rec = recording, !rec.isPrivate, parting == nil, let client else { return }
        let left = turns.filter { turn in
            turn.key == Self.key(client.credentials) && turn.roomId != recordingRoom && turn.roomId != taking
                && rooms.contains { $0.meetingId != rec.id && isOwn(turn, $0) }
        }
        guard !left.isEmpty else { return }
        for turn in left {
            addStop(turn.roomId, epoch: turn.epoch, onlyThisTurn: true)
            if let room, room.id == turn.roomId { close(.ended) }
        }
        Task { await flushStops(); stopAgain() }
    }

    /// Again while the app runs, until the server has closed the room by itself.
    private func stopAgain() {
        stopping?.cancel()
        guard !stops.isEmpty else { return }
        stopping = Task { [weak self, sleep] in
            for wait in [5, 10, 15, 30, 60, 120, 240] {
                do { try await sleep(.seconds(wait)) } catch { return }
                guard let self, self.client != nil, !self.stops.isEmpty else { return }
                await self.flushStops()
            }
        }
    }

    static func key(_ c: ServerCredentials) -> String { "\(c.baseURL.absoluteString) \(c.orgId)" }

    func flushStops() async {
        guard let client else { return }
        for stop in stops {
            guard self.client?.credentials == client.credentials else { return }
            // the server closes a room by itself long before that
            if stop.key == Self.key(client.credentials), now().timeIntervalSince(stop.at) < 24 * 3600 {
                // as long as the request is under way, a list without the room proves nothing
                if let meeting = stop.meetingId, making == meeting { continue }
                do {
                    let found = stop.roomId == nil ? try await client.rooms().first { $0.meetingId == stop.meetingId } : nil
                    if stop.onlyThisTurn == true, let id = stop.roomId { try await client.stop(id, epoch: stop.epoch) }
                    else if let id = stop.roomId ?? found?.id { try await end(id, epoch: found?.member?.hostEpoch ?? stop.epoch, client) }
                } catch {
                    // only the chat itself says that there is nothing left to end (contract 4d)
                    guard let failure = error as? LiveChatFailure, failure.isGone || failure.code == "not_host" && !claiming else { continue }
                }
            }
            stops.removeAll { $0 == stop }
        }
    }

    /// A stop with the epoch this iPhone knows. The server may have given it the role again and the answer got lost: its no then
    /// carries a newer epoch, and it takes that one only from the device that has the role.
    private func end(_ roomId: String, epoch: Int, _ client: LiveChatClient) async throws {
        do { try await client.stop(roomId, epoch: epoch) } catch let failure as LiveChatFailure where failure.code == "not_host" {
            guard let newer = failure.hostEpoch, newer > epoch, me == nil || failure.hostId == me, !claiming, hosting?.roomId != roomId,
                  self.client?.credentials == client.credentials else { throw failure }
            try await client.stop(roomId, epoch: newer)
        }
    }
}
