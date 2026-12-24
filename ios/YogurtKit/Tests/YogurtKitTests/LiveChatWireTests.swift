import Foundation
import Testing
@testable import YogurtKit

private let creds = ServerCredentials(baseURL: URL(string: "https://mb.example.com")!, accessToken: "sess", orgId: "org-1")

/// What the contract (/v1/chat, 1.0) shows as examples, read as they stand there.
@Suite struct LiveChatWireTests {
    @Test func capabilityIsReadAndMissingOnOlderServers() throws {
        let new = #"""
        {"app":"Meeting Buddy Server","version":"1.5.0","mode":"self-hosted",
         "features":{"teamFolders":true,"googleCalendar":true,"recordingLeases":true,"audioStorage":false,"agentApi":true,"liveChat":true},
         "auth":{"pkce":true,"providers":["email"]},
         "liveChat":{"apiVersion":1,
          "timing":{"heartbeatMs":15000,"disconnectGraceMs":60000,"handoverOfferMs":30000,"handoverMaxMs":120000,"frozenMs":300000},
          "limits":{"maxTextLength":4000,"maxFileBytes":10485760,"maxFilesPerMessage":10,"maxRoomFileBytes":209715200,"maxParticipants":100,"maxTitleLength":200}}}
        """#
        let info = try JSONDecoder().decode(ServerInfo.self, from: Data(new.utf8))
        #expect(info.features.liveChat == true && info.liveChat?.timing.heartbeatMs == 15_000 && info.liveChat?.limits.maxFileBytes == 10_485_760)
        let old = #"{"app":"Meeting Buddy Server","version":"1.4.0","mode":"self-hosted","features":{"teamFolders":true,"googleCalendar":true,"recordingLeases":true,"audioStorage":false,"agentApi":true},"auth":{"pkce":true,"providers":[]}}"#
        #expect(try JSONDecoder().decode(ServerInfo.self, from: Data(old.utf8)).liveChat == nil)
    }

    /// Signing in reads the same answer, with the beta off too: a chat this app can't read is no chat, and nothing else.
    @Test(arguments: ["null", "true", #""soon""#, "[]", "{}", #"{"apiVersion":2,"rooms":{"max":5}}"#,
                      #"{"apiVersion":"2","timing":{"heartbeatMs":15000,"disconnectGraceMs":60000},"limits":{"maxTextLength":1,"maxFileBytes":1,"maxFilesPerMessage":1,"maxTitleLength":1}}"#])
    func aChatInfoOfAnotherShapeLeavesTheServerUsable(_ chat: String) throws {
        let body = #"{"app":"Meeting Buddy Server","version":"9.0.0","mode":"self-hosted","features":{"teamFolders":true,"googleCalendar":true,"recordingLeases":true,"audioStorage":false,"agentApi":true,"liveChat":true},"auth":{"pkce":true,"providers":["email"]},"liveChat":\#(chat)}"#
        let info = try JSONDecoder().decode(ServerInfo.self, from: Data(body.utf8))
        #expect(info.liveChat == nil)
        #expect(info.version == "9.0.0" && info.features.teamFolders && info.auth.providers == ["email"])
        // the rest is still needed: without it this isn't the server
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(ServerInfo.self, from: Data(#"{"app":"Meeting Buddy Server","version":"9","mode":"hosted","liveChat":\#(chat)}"#.utf8)) }
    }

    @Test func roomForAMemberAndForSomeoneInvited() throws {
        let member = #"""
        {"id":"0d0c","rev":12,"meetingId":"local-meeting-id",
         "occurrence":{"icalUid":"abc@google.com","recurrenceStartUtc":"2026-12-23T14:00:00.000Z"},
         "title":"Kundenstrategie","state":"handover","recording":"paused","startedAt":"2026-12-23T14:00:03.120Z",
         "host":{"userId":"u1","name":"Nico"},"participantCount":3,"access":"member",
         "member":{"joinedAt":"2026-12-23T14:01:00.000Z","isHost":false,"hostEpoch":1,"hostDeviceId":null,
          "participants":[{"userId":"u1","name":"Nico","isHost":true,"connection":"reconnecting","joinedAt":"2026-12-23T14:00:03.120Z"}],
          "invitees":null,"code":{"code":"048213","qrPayload":"meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-1&code=048213"},
          "handover":{"kind":"host_lost","hostLostAt":"2026-12-23T14:20:00.000Z","offeredTo":{"userId":"u2","name":"Max"},
           "offerExpiresAt":"2026-12-23T14:21:30.000Z","openToAll":false,"deadlineAt":"2026-12-23T14:23:00.000Z"},
          "lastReadSeq":41,"unread":{"count":2,"mentions":1}}}
        """#
        let info = try LiveChatJSON.decode(LiveChatRoomInfo.self, Data(member.utf8))
        #expect(info.state == .handover && info.paused && info.member?.handover?.offeredTo?.userId == "u2")
        #expect(info.member?.participants.first?.connection == .reconnecting && info.member?.unread == LiveChatUnread(count: 2, mentions: 1))
        #expect(abs(info.startedAt.timeIntervalSince(LiveChatJSON.date("2026-12-23T14:00:03Z")!) - 0.12) < 0.001)
        // leading zero kept
        #expect(info.member?.code?.code == "048213")
        #expect(try LiveChatQR.code(in: info.member!.code!.qrPayload, for: creds) == "048213")

        let joinable = #"{"id":"r","rev":1,"meetingId":"m","occurrence":null,"title":"T","state":"soon","recording":"recording","startedAt":"2026-12-23T14:00:03.120Z","host":{"userId":"u1","name":"Nico"},"participantCount":1,"access":"joinable","member":null,"new":1}"#
        let open = try LiveChatJSON.decode(LiveChatRoomInfo.self, Data(joinable.utf8))
        #expect(open.member == nil && open.occurrence == nil && open.state == .active)
    }

    @Test func messageAndSavedItem() throws {
        let message = #"""
        {"id":"msg1","roomId":"0d0c","seq":42,"clientId":"uuid-from-sender","author":{"userId":"u2","name":"Max"},
         "text":"Untergrenze @Nico siehe https://intern.example/a?b=1 oder mailto:x@y.z","sentAt":"2026-12-23T14:05:00.000Z",
         "replyTo":{"available":false},"mentions":["u1"],
         "attachments":[{"id":"a1","name":"angebot.png","mimeType":"image/png","kind":"image","sizeBytes":48211}],
         "reactions":[{"emoji":"👍","userIds":["u1"]}],"pinnedItemId":null}
        """#
        let m = try LiveChatJSON.decode(LiveChatMessage.self, Data(message.utf8))
        #expect(m.isMine && !m.isPinned && m.replyTo?.available == false && m.attachments[0].isImage && m.delivery == .sent)
        #expect(m.links == [URL(string: "https://intern.example/a?b=1")!])
        let item = #"""
        {"id":"s1","roomId":"0d0c","kind":"task","version":1,"text":"Untergrenze 40k","createdBy":{"userId":"u2","name":"Max"},
         "createdAt":"2026-12-23T14:05:00.000Z","updatedAt":"2026-12-23T14:05:00.000Z",
         "source":{"messageId":"msg1","author":{"userId":"u1","name":"Nico"},"sentAt":"2026-12-23T14:05:00.000Z"},
         "attachments":[],"task":{"done":false,"assignee":{"userId":"u2","name":"Max"},"dueAt":null}}
        """#
        #expect(try LiveChatJSON.decode(LiveChatSavedItem.self, Data(item.utf8)).task?.assignee?.name == "Max")
    }

    @Test(arguments: [
        ("yogurt://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-1&code=048213", LiveChatError.notAMeetingCode),
        ("meetingbuddy://live-chat/join?v=2&server=https%3A%2F%2Fmb.example.com&org=org-1&code=048213", .notAMeetingCode),
        ("meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-1&code=48213", .notAMeetingCode),
        ("meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-1&code=٠٤٨٢١٣", .notAMeetingCode),
        ("meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-1&code=048213&code=111111", .notAMeetingCode),
        ("https://mb.example.com/join?code=048213", .notAMeetingCode),
        ("048213", .notAMeetingCode),
        ("meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fevil.example.com&org=org-1&code=048213", .otherServerAddress),
        ("meetingbuddy://live-chat/join?v=1&server=http%3A%2F%2Fmb.example.com&org=org-1&code=048213", .otherServerAddress),
        ("meetingbuddy://live-chat/join?v=1&server=https%3A%2F%2Fmb.example.com&org=org-2&code=048213", .otherTeam),
    ])
    func qrOfAnythingElseIsRefused(_ text: String, _ error: LiveChatError) {
        #expect(throws: error) { try LiveChatQR.code(in: text, for: creds) }
    }

    @Test func eventsAreReadByteByByte() throws {
        var parser = ServerEventParser()
        let text = ": heartbeat\n\nevent: ready\ndata: {\"a\":1}\n\nevent: chat.read\r\ndata: x\r\ndata:  y\r\nid: 7\r\n\r\ndata: ü👍\n\nevent: empty\n\n"
        var events: [ServerSentEvent] = []
        for byte in text.utf8 { if let e = try parser.push(byte) { events.append(e) } }
        #expect(events == [ServerSentEvent(event: "ready", data: "{\"a\":1}"), ServerSentEvent(event: "chat.read", data: "x\n y", id: "7"),
                           ServerSentEvent(event: "message", data: "ü👍")])
    }

    @Test func aPageDropsDeletedMessagesButNotNewerOnes() throws {
        func message(_ id: String, _ seq: Int) throws -> LiveChatMessage {
            try LiveChatJSON.decode(LiveChatMessage.self, Data(#"{"id":"\#(id)","seq":\#(seq),"clientId":null,"author":{"userId":"u","name":"U"},"text":"\#(id)","sentAt":"2026-12-23T14:05:00.000Z","replyTo":null,"mentions":[],"attachments":[],"reactions":[],"pinnedItemId":null}"#.utf8))
        }
        let info = #"{"id":"r","meetingId":"m","rev":1,"title":"T","state":"active","recording":"recording","startedAt":"2026-12-23T14:00:03.120Z","host":{"userId":"u1","name":"N"},"participantCount":1,"member":null}"#
        var room = LiveChatRoom(try LiveChatJSON.decode(LiveChatRoomInfo.self, Data(info.utf8)))
        room.put(try message("a", 1), rev: 2)
        room.put(try message("b", 2), rev: 3)
        room.put(try message("d", 9), rev: 8)
        room.replace(with: LiveChatMessagePage(messages: [try message("b", 2), try message("c", 5)], hasMore: false, rev: 6))
        #expect(room.messages.map(\.id) == ["b", "c", "d"])
        // looked at again while connected, what the person scrolled back to stays
        var long = room
        long.hasOlder = false
        let newest = LiveChatMessagePage(messages: [try message("d", 9)], hasMore: true, rev: 9)
        long.replace(with: newest, keepingOlder: true)
        #expect(long.messages.map(\.id) == ["b", "c", "d"] && !long.hasOlder)
        long.replace(with: newest)
        #expect(long.messages.map(\.id) == ["d"] && long.hasOlder)
        // deleted for good: a late copy doesn't bring it back
        room.remove("c")
        #expect(room.put(try message("c", 5), rev: 20) == false && room.messages.map(\.id) == ["b", "d"])
    }
}

@Suite struct LiveChatOccasionTests {
    private let start = Date(timeIntervalSince1970: 1_800_000_000)
    private func occasion(_ title: String, _ offset: TimeInterval = 0, minutes: Double = 30, _ emails: [String] = []) -> LiveChatOccasion {
        LiveChatOccasion(title: title, startsAt: start.addingTimeInterval(offset), endsAt: start.addingTimeInterval(offset + minutes * 60), inviteeEmails: emails)
    }

    @Test func onlyOneMeetingAtATimeCounts() {
        let a = occasion("Acme"), b = occasion("Standup", 0)
        #expect(LiveChatOccasion.current(in: [a], now: start.addingTimeInterval(-300)) == a)
        #expect(LiveChatOccasion.current(in: [a], now: start.addingTimeInterval(-700)) == nil)
        #expect(LiveChatOccasion.current(in: [a], now: start.addingTimeInterval(1801)) == nil)
        #expect(LiveChatOccasion.current(in: [a, b], now: start) == nil)
    }

    @Test func theSameMeetingFromComputerAndCalendarIsOne() {
        let found = LiveChatOccasion.current(in: [occasion("Acme ", 0, ["a@x.de"]), occasion("acme", 60, ["B@x.de"])], now: start)
        #expect(found?.inviteeEmails == ["a@x.de", "b@x.de"])
    }

    @Test func theTeamsCopyDecidesWhetherAndAsWhatItIsShared() {
        #expect(!occasion("Acme").isShared)
        let team = LiveChatOccasion(title: "ACME", startsAt: start, endsAt: nil, inviteeEmails: [], isShared: true)
        for order in [[occasion("Acme"), team], [team, occasion("Acme")]] {
            let found = LiveChatOccasion.current(in: order, now: start)
            #expect(found?.isShared == true)
            #expect(found?.title == "ACME")
        }
    }

    @Test func guestsFromOutsideAndThePersonAreLeftOut() {
        let team = [LiveChatPerson(userId: "u1", name: "Nico", email: "nico@team.example"), LiveChatPerson(userId: "u2", name: "Max", email: "Max@Team.example"),
                    LiveChatPerson(userId: "u3", name: "Eva", email: "eva@team.example"), LiveChatPerson(userId: "u4", name: "No mail")]
        let o = occasion("Acme", 0, ["nico@team.example", "max@team.example", "kunde@acme.example", ""])
        #expect(o.internalInvitees(members: team, me: "u1") == ["u2"])
    }
}
