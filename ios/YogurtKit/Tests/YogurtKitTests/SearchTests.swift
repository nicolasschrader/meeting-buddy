import Foundation
import Testing
@testable import YogurtKit

@Suite struct SearchTests {
    func filled() throws -> Store {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes("""
        [
          {"entity":"meeting","id":"m1","record":{"id":"m1","title":"Banana sync","startedAt":1000,"endedAt":2000,"attendees":[],"app":null,"trashedAt":null,"language":null}},
          {"entity":"notes","id":"m1","record":{"meetingId":"m1","mine":"ask about the mango budget","summary":"The team chose papaya for the launch.","mineHash":"h"}},
          {"entity":"segments","id":"m1","record":{"meetingId":"m1","segments":[{"startMs":0,"endMs":900,"speaker":"me","text":"let us talk about the kumquat order"},{"startMs":1000,"endMs":1900,"speaker":null,"text":"sounds good"}]}},
          {"entity":"meeting","id":"m2","record":{"id":"m2","title":"Weekly kumquat review","startedAt":5000,"endedAt":null,"attendees":[],"app":null,"trashedAt":null,"language":null}}
        ]
        """), cursor: 4)
        return store
    }

    @Test func findsWordsInEachFieldWithASnippet() throws {
        let store = try filled()
        let title = try #require(store.search("banana", limit: 10).first)
        #expect(title.meetingId == "m1")
        #expect(title.title == "Banana sync")
        #expect(title.field == .title)

        let mine = try #require(store.search("mango", limit: 10).first)
        #expect(mine.field == .mine)
        #expect(mine.snippet.contains("mango budget"))
        #expect(mine.highlights.map { String(mine.snippet[$0]) } == ["mango"])

        #expect(store.search("papaya", limit: 10).first?.field == .summary)
        let said = try #require(store.search("order", limit: 10).first)
        #expect(said.field == .transcript)
        #expect(said.snippet.contains("kumquat order"))
    }

    @Test func aTitleMatchRanksAboveATranscriptMatch() throws {
        let hits = try filled().search("kumquat", limit: 10)
        #expect(hits.map(\.meetingId) == ["m2", "m1"])
        #expect(hits.map(\.field) == [.title, .transcript])
    }

    @Test func allWordsMustMatchAndTheLastCanBeUnfinished() throws {
        let store = try filled()
        #expect(store.search("ban", limit: 10).map(\.meetingId) == ["m1"])
        #expect(store.search("kumquat order", limit: 10).map(\.meetingId) == ["m1"])
        #expect(store.search("kumquat nothing", limit: 10).isEmpty)
        #expect(try filled().search("kumquat", limit: 1).count == 1)
    }

    @Test func oddInputNeverThrows() throws {
        let store = try filled()
        for q in ["", "   ", "\"", "\"banana", "banana\"", "AND", "banana OR", "(banana", "title:banana", "*", "^banana", "NEAR(banana", "-", "a-b", "don't", "banana:*"] {
            _ = store.search(q, limit: 10)
            // search() hides errors, so check SQLite takes the cleaned query itself
            if let match = ftsQuery(q) {
                #expect(throws: Never.self) { try store.db.query("SELECT meeting_id FROM search WHERE search MATCH ?", [.text(match)]) }
            }
        }
        #expect(store.search("\"banana\"", limit: 10).map(\.meetingId) == ["m1"])
        #expect(store.search("title:banana", limit: 10).isEmpty)
        #expect(store.search("", limit: 10).isEmpty)
    }

    @Test func theIndexFollowsChangesTrashAndDeletes() throws {
        let store = try filled()
        try store.apply(changes("""
        [{"entity":"meeting","id":"m1","record":{"id":"m1","title":"Apple sync","startedAt":1000,"endedAt":2000,"attendees":[],"app":null,"trashedAt":null,"language":null}},
         {"entity":"segments","id":"m1","record":{"meetingId":"m1","segments":[]}},
         {"entity":"meeting","id":"m2","record":{"id":"m2","title":"Weekly kumquat review","startedAt":5000,"endedAt":null,"attendees":[],"app":null,"trashedAt":7000,"language":null}}]
        """), cursor: 5)
        #expect(store.search("banana", limit: 10).isEmpty)
        #expect(store.search("apple", limit: 10).map(\.meetingId) == ["m1"])
        #expect(store.search("kumquat", limit: 10).isEmpty)
        #expect(store.search("mango", limit: 10).map(\.meetingId) == ["m1"])

        try store.apply(changes(#"[{"entity":"meeting","id":"m1","deleted":true}]"#), cursor: 6)
        #expect(store.search("mango", limit: 10).isEmpty)
    }

    @Test func aPhoneEditIsFoundAtOnce() throws {
        let store = try filled()
        try store.editMine(meetingId: "m1", text: "call the plumber")
        #expect(store.search("plumber", limit: 10).first?.field == .mine)
        #expect(store.search("mango", limit: 10).isEmpty)
    }

    private func save(_ store: Store, id: String, title: String = "Planning", at: Double,
                      attendees: [Attendee] = [], mine: String = "", summary: String? = nil, transcript: String = "") throws {
        try store.saveLocalRecording(LocalRecording(
            id: id, title: title, startedAt: Date(timeIntervalSince1970: at), endedAt: nil, attendees: attendees,
            audioURL: URL(fileURLWithPath: "/tmp/\(id).m4a"), myNotes: mine,
            transcript: [.init(startMs: 0, endMs: 1000, text: transcript)], summary: summary))
    }

    @Test func strictTiersThenNewestFirstBeforeLimiting() throws {
        let store = try Store(url: tempStoreURL())
        let person = Attendee(name: "Rowan Vale", email: "rowan@example.test")
        for (id, at) in [("body-old", 90.0), ("body-new", 100.0)] {
            try save(store, id: id, at: at, mine: "Rowan Vale", summary: String(repeating: "Rowan Vale ", count: 100), transcript: "Rowan Vale")
        }
        for (id, at) in [("attendee-old", 30.0), ("attendee-new", 40.0)] {
            try save(store, id: id, at: at, attendees: [person])
        }
        for (id, at) in [("title-old", 1.0), ("title-new", 2.0)] {
            try save(store, id: id, title: "Roadmap with Rowan Vale", at: at)
        }
        let hits = store.search("rowan va", limit: 10)
        #expect(hits.map(\.meetingId) == ["title-new", "title-old", "attendee-new", "attendee-old", "body-new", "body-old"])
        #expect(hits.map(\.field) == [.title, .title, .attendees, .attendees, .mine, .mine])
        #expect(Set(hits.map(\.meetingId)).count == hits.count)
        #expect(store.search("rowan va", limit: 1).map(\.meetingId) == ["title-new"])
        #expect(store.search("rowan va", limit: 0).isEmpty)
    }

    @Test func titleTierRequiresEveryWordAndDatesHaveAStableTieBreak() throws {
        let store = try Store(url: tempStoreURL())
        try save(store, id: "partial", title: "Mango", at: 100, summary: "Budget")
        try save(store, id: "b", title: "Budget for mango", at: 1)
        try save(store, id: "a", title: "Mango budget", at: 1)
        let hits = store.search("mango budget", limit: 10)
        #expect(hits.map(\.meetingId) == ["a", "b", "partial"])
        #expect(hits.last?.field == .summary && hits.last?.snippet == "Budget")
    }

    @Test func attendeeNamesAndEmailsFollowEditsTrashAndDeletes() throws {
        let store = try Store(url: tempStoreURL())
        try save(store, id: "m", at: 1, attendees: [Attendee(name: "Rowan Vale", email: "rowan@example.test")])
        for query in ["rowan vale", "rowan@example.test", "rowan@exam"] {
            let hit = try #require(store.search(query, limit: 5).first)
            #expect(hit.meetingId == "m" && hit.field == .attendees)
            #expect(!hit.highlights.isEmpty)
        }
        try save(store, id: "m", at: 1, attendees: [Attendee(name: "Mira Finch", email: "mira@example.test")])
        #expect(store.search("rowan", limit: 5).isEmpty)
        #expect(store.search("mira", limit: 5).count == 1)
        try store.enqueue(PendingOp(Op(kind: .trash, meetingId: "m")))
        #expect(store.search("mira", limit: 5).isEmpty)
        try store.enqueue(PendingOp(Op(kind: .restore, meetingId: "m")))
        #expect(store.search("mira", limit: 5).count == 1)
        try store.apply(changes(#"[{"entity":"meeting","id":"m","deleted":true}]"#), cursor: 1)
        #expect(store.search("mira", limit: 5).isEmpty)
    }

    @Test func snippetsAreOnePlainLineWithHighlightsInTheCleanText() throws {
        let store = try Store(url: tempStoreURL())
        let markdown = "### **Café** &amp; _pear_\n\n- [mango](https://example.test/fruit) &#x1F34B; &nbsp; &#233;"
        try save(store, id: "m", at: 1, summary: markdown)
        let hit = try #require(store.search("mango", limit: 5).first)
        #expect(hit.field == .summary)
        #expect(hit.snippet == "…mango 🍋 é")
        #expect(hit.highlights.map { String(hit.snippet[$0]) } == ["mango"])
        let accent = try #require(store.search("cafe", limit: 5).first)
        #expect(accent.snippet == "Café & pear")
        #expect(accent.highlights.map { String(accent.snippet[$0]) } == ["Café"])
        #expect(store.search("amp", limit: 5).isEmpty)
        #expect(store.search("https", limit: 5).isEmpty)
        #expect(store.notes("m")?.summary == markdown)
    }

    @Test func aDeepSnippetKeepsTheFirstMatchNearTheFrontAtWholeWords() throws {
        let store = try Store(url: tempStoreURL())
        let lead = String(repeating: "Earlier background details ", count: 80)
        try save(store, id: "deep", at: 1, mine: "- \(lead)ask about the beta numbers\n- pricing page copy?")
        let hit = try #require(store.search("pric", limit: 1).first)
        #expect(hit.snippet == "…the beta numbers pricing page copy?")
        #expect(hit.highlights.map { String(hit.snippet[$0]) } == ["pricing"])
        let first = try #require(store.search("earl", limit: 1).first)
        #expect(first.snippet == "Earlier background details Earlier background details Earlier background details…")
        #expect(first.highlights.map { String(first.snippet[$0]) } == ["Earlier", "Earlier", "Earlier"])
    }

    @Test func aLaterClusterOfMatchesDoesNotReplaceTheFirstMatch() throws {
        let store = try Store(url: tempStoreURL())
        let longWord = String(repeating: "x", count: 80)
        let gap = String(repeating: "More background. ", count: 30)
        try save(store, id: "several", at: 1, summary: "\(longWord) pricing was first.\n\(gap)\nPricing and budget were last.")
        let hit = try #require(store.search("pricing budget", limit: 1).first)
        #expect(hit.snippet == "…pricing was first.")
        #expect(hit.highlights.map { String(hit.snippet[$0]) } == ["pricing"])
    }

    @Test func aSnippetStaysWithTheMatchingHeadingOrBodyLine() throws {
        let store = try Store(url: tempStoreURL())
        try save(store, id: "renewal", at: 1, summary: """
            ### Billing &amp; renewal
            - Share the **pricing** proposal before Friday.
            - Reserve a room for the next meeting.
            """)
        let body = try #require(store.search("pric", limit: 1).first)
        #expect(body.snippet == "…Share the pricing proposal before Friday.")
        #expect(body.highlights.map { String(body.snippet[$0]) } == ["pricing"])
        let heading = try #require(store.search("renewal", limit: 1).first)
        #expect(heading.snippet == "Billing & renewal")
        #expect(heading.highlights.map { String(heading.snippet[$0]) } == ["renewal"])
        let phrase = try #require(store.search("renewal-share", limit: 1).first)
        #expect(phrase.snippet == heading.snippet)
        #expect(phrase.highlights.map { String(phrase.snippet[$0]) } == ["renewal"])
    }

    @Test(arguments: [1, 2, 3]) func oldIndexesAreRebuiltWithoutChangingStoredMeetings(version: Int) throws {
        let url = tempStoreURL()
        let old = try Store(url: url)
        try save(old, id: "m", at: 1, attendees: [Attendee(name: "Rowan Vale", email: "rowan@example.test")], summary: "### **Mango** &amp; pear")
        try old.editMine(meetingId: "m", text: "Keep this edit")
        try old.apply([], cursor: 12)
        // Recreate the previous index schema, as it exists before this upgrade.
        try old.db.run("DROP TABLE search_documents")
        try old.db.run("DROP TABLE search_attendees")
        try old.db.run("DROP INDEX search_contact_email")
        try old.db.run("DROP INDEX active_meeting_dates")
        try old.db.run("DROP TABLE search")
        try old.db.run("CREATE VIRTUAL TABLE search USING fts5 (meeting_id UNINDEXED, title, mine, summary, transcript, tokenize = 'unicode61 remove_diacritics 2')")
        if version == 3 {
            try old.db.run("DROP TABLE search")
            try old.db.run("CREATE VIRTUAL TABLE search USING fts5 (meeting_id UNINDEXED, title, attendees, mine, summary, transcript)")
        }
        if version == 1 { try old.db.run("DROP TABLE one_mic") }
        try asBeforeTasks(old)
        try old.db.run("PRAGMA user_version = \(version)")

        let upgraded = try Store(url: url)
        #expect(try upgraded.db.query("PRAGMA user_version").first?.first?.int == 10)
        #expect(upgraded.search("rowan@example.test", limit: 5).first?.field == .attendees)
        #expect(upgraded.search("mango", limit: 5).first?.snippet == "Mango & pear")
        #expect(upgraded.meeting("m")?.attendees == old.meeting("m")?.attendees)
        #expect(upgraded.notes("m")?.summary == "### **Mango** &amp; pear")
        #expect(upgraded.notes("m")?.mine == "Keep this edit")
        #expect(upgraded.pendingOps().count == 1 && upgraded.cursor == 12)
        #expect(try Store(url: url).search("rowan", limit: 5).count == 1)
    }

    @Test func versionFourRestoresSnippetLinesFromTheSavedNotes() throws {
        let url = tempStoreURL(), old = try Store(url: url)
        let summary = "### Billing &amp; renewal\n- Share the **pricing** proposal before Friday."
        try save(old, id: "m", at: 1, summary: summary)
        try old.editMine(meetingId: "m", text: "Keep this edit")
        try old.apply([], cursor: 12)
        try old.db.run("UPDATE search SET summary = 'Billing & renewal Share the pricing proposal before Friday.'")
        try asBeforeTasks(old)
        try old.db.run("PRAGMA user_version = 4")

        let upgraded = try Store(url: url)
        #expect(try upgraded.db.query("PRAGMA user_version").first?.first?.int == 10)
        #expect(upgraded.search("pricing", limit: 1).first?.snippet == "…Share the pricing proposal before Friday.")
        #expect(upgraded.notes("m")?.summary == summary)
        #expect(upgraded.notes("m")?.mine == "Keep this edit")
        #expect(upgraded.pendingOps().count == 1 && upgraded.cursor == 12)
    }

    @Test func aFailedIndexUpgradeRollsBackAndCanBeRetried() throws {
        let url = tempStoreURL()
        let old = try Store(url: url)
        try save(old, id: "m", at: 1, summary: "Mango")
        try old.db.run("DROP TABLE search_documents")
        try old.db.run("DROP TABLE search_attendees")
        try old.db.run("DROP INDEX search_contact_email")
        try old.db.run("DROP INDEX active_meeting_dates")
        try old.db.run("DROP TABLE search")
        try old.db.run("CREATE VIRTUAL TABLE search USING fts5 (meeting_id UNINDEXED, title, mine, summary, transcript)")
        try old.db.run("INSERT INTO search VALUES ('m', 'Planning', '', 'Mango', '')")
        try asBeforeTasks(old)
        try old.db.run("PRAGMA user_version = 2")
        try old.db.run("ALTER TABLE notes RENAME TO unavailable_notes")
        #expect(throws: (any Error).self) { try Store(url: url) }
        #expect(try old.db.query("PRAGMA user_version").first?.first?.int == 2)
        #expect(try old.db.query("SELECT meeting_id FROM search WHERE search MATCH 'Mango'") == [[.text("m")]])
        try old.db.run("ALTER TABLE unavailable_notes RENAME TO notes")
        #expect(try Store(url: url).search("mango", limit: 5).first?.meetingId == "m")
    }
}
