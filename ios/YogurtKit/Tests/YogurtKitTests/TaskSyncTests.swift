import Foundation
import Testing
@testable import YogurtKit

/// The Store as a build from before tasks left it (version 5): no tasks table, no task columns on pending_ops.
func asBeforeTasks(_ store: Store) throws {
    try store.db.run("DROP TABLE tasks")
    try store.db.run("ALTER TABLE pending_ops DROP COLUMN task_id")
    try store.db.run("ALTER TABLE pending_ops DROP COLUMN done")
}

/// The wire body of an op, as the engine sends it.
private func wire(_ op: Op) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: try JSONSerialization.jsonObject(with: JSONEncoder().encode(op)), options: .sortedKeys), as: UTF8.self)
}

@Suite struct TaskStoreTests {
    @Test func taskOpsHaveTheBodiesTheDesktopReads() throws {
        // handlers.ts: toggleTask { taskId, done: boolean }; addTask { taskId, text, meetingId? }
        #expect(try wire(.toggleTask("t1", done: true)) == #"{"done":true,"kind":"toggleTask","taskId":"t1"}"#)
        #expect(try wire(Op.addTask("  Buy \n milk ", taskId: "p-1")!) == #"{"kind":"addTask","taskId":"p-1","text":"Buy milk"}"#)
        #expect(try wire(Op.addTask("Book it", meetingId: "m1", taskId: "p-2")!) == #"{"kind":"addTask","meetingId":"m1","taskId":"p-2","text":"Book it"}"#)
        #expect(Op.addTask("   ") == nil)
        // the phone's own id passes the desktop's id check (/^[\w-]{1,64}$/)
        let id = try #require(Op.addTask("x")?.taskId)
        #expect(id.range(of: #"^[\w-]{1,64}$"#, options: .regularExpression) != nil)
        #expect(Op.addTask(String(repeating: "a", count: 2500))?.text?.utf16.count == 2000)
        // other ops are unchanged: meetingId always there
        #expect(try wire(Op(kind: .trash, meetingId: "m1")) == #"{"kind":"trash","meetingId":"m1"}"#)
    }

    @Test func taskRecordsAreKeptAndDeleted() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"""
            [{"entity":"task","id":"t1","record":{"id":"t1","meetingId":"m1","dayKey":null,"text":"Book the room","done":false,"owner":null,"dueAt":null,"hasDueTime":false,"priority":0,"completedAt":null}},
             {"entity":"task","id":"t2","record":{"id":"t2","meetingId":null,"dayKey":"2026-12-13","text":"Water the plants","done":false,"owner":null,"dueAt":1765623600000,"hasDueTime":false,"priority":1,"completedAt":null}},
             {"entity":"task","id":"t3","record":{"id":"t3","meetingId":null,"dayKey":null,"text":"Done already","done":true,"owner":null,"dueAt":null,"hasDueTime":false,"priority":0,"completedAt":5}}]
            """#), cursor: 3)
        // due first, then the rest; a done one isn't open
        #expect(store.openTasks().map(\.id) == ["t2", "t1"])
        #expect(store.openTasks().first?.dayKey == "2026-12-13" && store.openTasks().first?.priority == 1)
        try store.apply(changes(#"[{"entity":"task","id":"t1","deleted":true}]"#), cursor: 4)
        #expect(store.openTasks().map(\.id) == ["t2"])
    }

    @Test func aTickOrAnAddShowsAtOnceAndAnOlderRecordDoesNotUndoIt() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","text":"Book the room","done":false}}]"#), cursor: 1)
        try store.enqueue(PendingOp(.toggleTask("t1", done: true)))
        try store.enqueue(PendingOp(Op.addTask("Call Ann", taskId: "p-1")!))
        #expect(store.openTasks().map(\.text) == ["Call Ann"])
        // the record the desktop had before it got the tick
        try store.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","text":"Book the room","done":false}}]"#), cursor: 2)
        #expect(store.openTasks().map(\.id) == ["p-1"])
        #expect(store.unsentEdits() == 2)
    }

    @Test func aNewEpochKeepsWhatWaitsToBeSentWithoutDoubles() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","text":"Book the room","done":false}},{"entity":"task","id":"t2","record":{"id":"t2","text":"Old","done":false}}]"#), cursor: 2, epoch: "e1")
        try store.enqueue(PendingOp(Op.addTask("Call Ann", taskId: "p-1")!))
        try store.enqueue(PendingOp(.toggleTask("t1", done: true)))
        try store.resetForNewEpoch()
        #expect(store.openTasks().map(\.id) == ["p-1"])
        // the pull from 0 brings both back, the one added here under its own id
        try store.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","text":"Book the room","done":false}},{"entity":"task","id":"p-1","record":{"id":"p-1","text":"Call Ann","done":false}}]"#), cursor: 2, epoch: "e2")
        #expect(store.openTasks().map(\.id) == ["p-1"])
        #expect(store.pendingOps().count == 2)
    }

    @Test func unpairingDropsTasksAndTheirOps() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","text":"Book the room","done":false}}]"#), cursor: 1)
        try store.enqueue(PendingOp(Op.addTask("Call Ann", taskId: "p-1")!))
        try store.forgetDesktop()
        #expect(store.openTasks().isEmpty && store.pendingOps().isEmpty)
    }

    @Test func versionFiveGainsTasksAndKeepsItsPendingOps() throws {
        let url = tempStoreURL(), old = try Store(url: url)
        try old.apply(changes(#"[{"entity":"meeting","id":"m","record":{"id":"m","title":"Plan","startedAt":1000}}]"#), cursor: 9, epoch: "e1")
        try old.editMine(meetingId: "m", text: "Keep this edit")
        try asBeforeTasks(old)
        try old.db.run("PRAGMA user_version = 5")
        let upgraded = try Store(url: url)
        #expect(try upgraded.db.query("PRAGMA user_version").first?.first?.int == 10)
        #expect(upgraded.pendingOps().map(\.op.text) == ["Keep this edit"] && upgraded.cursor == 9)
        try upgraded.enqueue(PendingOp(.toggleTask("t1", done: true)))
        #expect(upgraded.pendingOps().last?.op == .toggleTask("t1", done: true))
    }

    @Test func aRecordKeepsItsDueTimeAndOwner() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"""
            [{"entity":"task","id":"t1","record":{"id":"t1","meetingId":null,"dayKey":null,"text":"Call Ann","done":false,"owner":"Ann Lee","dueAt":1765623600000,"hasDueTime":true,"priority":1,"completedAt":null}},
             {"entity":"task","id":"t2","record":{"id":"t2","text":"No details","done":false}}]
            """#), cursor: 2)
        let tasks = store.openTasks()
        #expect(tasks.map(\.id) == ["t1", "t2"])
        #expect(tasks[0].hasDueTime && tasks[0].owner == "Ann Lee" && tasks[0].dueAt == Date(timeIntervalSince1970: 1765623600))
        // a record from a desktop that leaves both out: a date only, no one
        #expect(!tasks[1].hasDueTime && tasks[1].owner == nil)
        // the next record replaces both
        try store.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","text":"Call Ann","done":false,"owner":null,"dueAt":1765623600000,"hasDueTime":false}}]"#), cursor: 3)
        #expect(store.openTasks().first { $0.id == "t1" }.map { !$0.hasDueTime && $0.owner == nil } == true)
    }

    @Test func aMeetingListsItsOwnTasksTickedOnesLast() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"""
            [{"entity":"task","id":"t1","record":{"id":"t1","meetingId":"m1","text":"Book the room","done":true}},
             {"entity":"task","id":"t2","record":{"id":"t2","meetingId":"m1","text":"Send the notes","done":false,"owner":"Ann"}},
             {"entity":"task","id":"t3","record":{"id":"t3","meetingId":"m2","text":"Other meeting","done":false}},
             {"entity":"task","id":"t4","record":{"id":"t4","meetingId":null,"text":"Inbox","done":false}}]
            """#), cursor: 4)
        #expect(store.tasks(forMeeting: "m1").map(\.id) == ["t2", "t1"])
        #expect(store.tasks(forMeeting: "m1").map(\.done) == [false, true])
        #expect(store.tasks(forMeeting: "m3").isEmpty)
        // one added in the meeting shows there at once, with the meeting's id; a tick moves it down and back
        let add = try #require(Op.addTask("Follow up", meetingId: "m1", taskId: "p-1"))
        try store.enqueue(PendingOp(add))
        #expect(store.tasks(forMeeting: "m1").map(\.id) == ["t2", "p-1", "t1"])
        #expect(store.tasks(forMeeting: "m1").first { $0.id == "p-1" }?.meetingId == "m1")
        try store.enqueue(PendingOp(.toggleTask("t1", done: false)))
        try store.enqueue(PendingOp(.toggleTask("t2", done: true)))
        #expect(store.tasks(forMeeting: "m1").map(\.id) == ["t1", "p-1", "t2"])
        #expect(!store.openTasks().map(\.id).contains("t2"))
    }

    @Test func aTaskSentAgainKeepsItsPlaceInTheMeeting() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"""
            [{"entity":"task","id":"a","record":{"id":"a","meetingId":"m1","text":"First","done":false}},
             {"entity":"task","id":"b","record":{"id":"b","meetingId":"m1","text":"Second","done":false}},
             {"entity":"task","id":"c","record":{"id":"c","meetingId":"m1","text":"Third","done":false}}]
            """#), cursor: 3)
        // the desktop edits the first one and sends its whole record again
        try store.apply(changes(#"[{"entity":"task","id":"a","record":{"id":"a","meetingId":"m1","text":"First, edited","done":false,"owner":"Ann"}}]"#), cursor: 4)
        let tasks = store.tasks(forMeeting: "m1")
        #expect(tasks.map(\.id) == ["a", "b", "c"])
        #expect(tasks[0].text == "First, edited" && tasks[0].owner == "Ann")
    }

    @Test func versionSixGainsDueTimeAndOwnerAndKeepsItsTasks() throws {
        let url = tempStoreURL(), old = try Store(url: url)
        try old.apply(changes(#"[{"entity":"task","id":"t1","record":{"id":"t1","meetingId":"m1","text":"Book the room","done":false,"priority":1}}]"#), cursor: 1)
        try old.enqueue(PendingOp(Op.addTask("Call Ann", meetingId: "m1", taskId: "p-1")!))
        // the tasks table as version 6 made it
        try old.db.run("ALTER TABLE tasks DROP COLUMN has_due_time")
        try old.db.run("ALTER TABLE tasks DROP COLUMN owner")
        try old.db.run("PRAGMA user_version = 6")
        let upgraded = try Store(url: url)
        #expect(try upgraded.db.query("PRAGMA user_version").first?.first?.int == 10)
        #expect(upgraded.tasks(forMeeting: "m1").map(\.id) == ["t1", "p-1"])
        #expect(upgraded.tasks(forMeeting: "m1").allSatisfy { !$0.hasDueTime && $0.owner == nil })
        #expect(upgraded.pendingOps().count == 1)
        // an add laid over the new columns after a new epoch still lands (the columns have defaults)
        try upgraded.resetForNewEpoch()
        #expect(upgraded.tasks(forMeeting: "m1").map(\.id) == ["p-1"])
        // opening it again changes nothing
        #expect(try Store(url: url).tasks(forMeeting: "m1").map(\.id) == ["p-1"])
    }
}

@MainActor @Suite struct TaskSyncTests {
    @Test func aPhoneFromBeforeTasksPullsEverythingOnceWithoutDoubles() async throws {
        let rig = try Rig { d in
            d.addMeeting("m1", title: "One"); d.addMeeting("m2", title: "Two")
            d.addTask("t1", text: "Book the room", meetingId: "m1")
        }
        // what the older build kept: the log without tasks, under the desktop's other epoch
        try rig.store.apply(changes(#"[{"entity":"meeting","id":"m1","record":{"id":"m1","title":"One","startedAt":1000}},{"entity":"meeting","id":"m2","record":{"id":"m2","title":"Two","startedAt":1000}}]"#),
                            cursor: 2, epoch: "epoch-1:no-tasks")
        try rig.store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m2", title: "Renamed here")))
        let audio = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).m4a")
        try rig.store.saveLocalRecording(LocalRecording(id: "p1", title: "On the phone", startedAt: Date(), endedAt: nil, attendees: [], audioURL: audio,
                                                        myNotes: "", transcript: [], summary: nil))
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.openTasks().map(\.id) == ["t1"] })
        #expect(rig.store.meetings().map(\.id).sorted() == ["m1", "m2", "p1"])
        #expect(rig.store.meeting("m2")?.title == "Renamed here")
        #expect(rig.store.epoch == "epoch-1")
        // every pull says tasks: true, so the epoch stays and the next round goes on from the cursor
        #expect(rig.desktop.requests("pull").allSatisfy { $0["tasks"] as? Bool == true })
        let pulls = rig.desktop.requests("pull").count
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("pull").dropFirst(pulls).map { $0["since"] as? Int } == [rig.desktop.log.count])
    }

    @Test func aTickRoundTripsThroughTheDesktop() async throws {
        let rig = try Rig { d in d.addMeeting("m1", title: "Plan"); d.addTask("t1", text: "Book the room", meetingId: "m1") }
        rig.desktop.opReply = { [desktop = rig.desktop] body in
            // as the rail ticks it: the line is ticked and the task comes back done
            if body["kind"] as? String == "toggleTask", let id = body["taskId"] as? String {
                desktop.addTask(id, text: "Book the room", meetingId: "m1", done: body["done"] as? Bool ?? false)
            }
            return .success(["applied": true])
        }
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.openTasks().count == 1 })
        try rig.store.enqueue(PendingOp(.toggleTask("t1", done: true)))
        #expect(rig.store.openTasks().isEmpty)
        await rig.engine.syncNow()
        #expect(await eventually { rig.store.pendingOps().isEmpty })
        let sent = try #require(rig.desktop.requests("op").last)
        #expect(sent["kind"] as? String == "toggleTask" && sent["taskId"] as? String == "t1" && sent["meetingId"] == nil)
        #expect(String(decoding: try JSONSerialization.data(withJSONObject: sent), as: UTF8.self).contains(#""done":true"#))
        // the desktop's own record says done: nothing left open, nothing waiting
        #expect(rig.store.openTasks().isEmpty && rig.store.cursor == rig.desktop.log.count)
    }

    @Test func anAddedTaskKeepsItsIdAndARefusedOneGoes() async throws {
        let rig = try Rig { d in d.addMeeting("m1", title: "Plan") }
        rig.desktop.opReply = { [desktop = rig.desktop] body in
            guard let id = body["taskId"] as? String, let text = body["text"] as? String else { return .success(["applied": true]) }
            if text == "Refused" { return .failure(.remote("bad-request")) }
            desktop.addTask(id, text: text)
            return .success(["applied": true])
        }
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected })
        let kept = try #require(Op.addTask("Call Ann")), refused = try #require(Op.addTask("Refused"))
        try rig.store.enqueue(PendingOp(kept))
        try rig.store.enqueue(PendingOp(refused))
        #expect(rig.store.openTasks().count == 2)
        await rig.engine.syncNow()
        #expect(await eventually { rig.store.pendingOps().isEmpty })
        #expect(rig.store.openTasks().map(\.id) == [kept.taskId])
        #expect(rig.store.openTasks().map(\.text) == ["Call Ann"])
    }

    @Test func aTickWaitsBehindItsAddWhenTheDesktopIsBusy() async throws {
        let rig = try Rig()
        var busy = true
        rig.desktop.opReply = { body in
            if busy, body["kind"] as? String == "addTask" { return .failure(.remote("busy")) }
            return .success(["applied": true])
        }
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected })
        let add = try #require(Op.addTask("Call Ann"))
        try rig.store.enqueue(PendingOp(add))
        try rig.store.enqueue(PendingOp(.toggleTask(add.taskId!, done: true)))
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["addTask"])
        #expect(rig.store.pendingOps().count == 2)
        busy = false
        await rig.engine.syncNow()
        #expect(await eventually { rig.store.pendingOps().isEmpty })
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["addTask", "addTask", "toggleTask"])
    }
}
