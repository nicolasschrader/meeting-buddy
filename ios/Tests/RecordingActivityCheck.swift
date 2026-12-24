import Foundation

// Host-only fakes for the real intent router. No microphone, library or app is opened.
@MainActor final class AppModel {
    static var current: AppModel?
    var recording: RecordingController?
    static func open() -> AppModel? { current }
}
@MainActor enum RecordingActivity {
    static var recoveries = 0
    static func recover() async { recoveries += 1 }
}
@MainActor final class RecordingController {
    var id = UUID().uuidString
    var state = RecordingState()
    var starts = 0
    var stops = 0
    var refreshes = 0
    var heldByChat = false
    static var active: RecordingController? {
        guard let r = AppModel.current?.recording, r.state.isLive else { return nil }
        return r
    }
    static func acquire(model: AppModel) -> RecordingController {
        if let active { return active }
        let r = RecordingController(); model.recording = r; return r
    }
    func start(model: AppModel) async {
        guard state.begin() else { return }
        starts += 1
        _ = state.started(at: .now)
    }
    func pause() { _ = state.pause(.byYou, at: .now) }
    func resume() { _ = state.resume(at: .now) }
    func refreshActivity() async { refreshes += 1 }
    func stopFromIntent() async { stops += 1; _ = state.stop(at: .now); _ = state.finished() }
}

@main struct RecordingActivityCheck {
    @MainActor static func main() async throws {
        let suite = "recording-test-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removeVolatileDomain(forName: UserDefaults.argumentDomain) }
        assert(RecordingActivityState.showsTranscript(in: defaults))
        defaults.setVolatileDomain([RecordingActivityState.transcriptSetting: false], forName: UserDefaults.argumentDomain)
        assert(!RecordingActivityState.showsTranscript(in: defaults))
        defaults.setVolatileDomain([RecordingActivityState.transcriptSetting: true], forName: UserDefaults.argumentDomain)
        assert(RecordingActivityState.showsTranscript(in: defaults))
        let t = Date(timeIntervalSince1970: 1_000)
        func sample(_ words: String, hidden: Bool = false, paused: Bool = false) -> RecordingActivityState {
            .init(elapsed: 75, paused: paused, transcript: words, showsTranscript: !hidden, now: t)
        }
        assert(sample("private words", hidden: true).transcript.isEmpty)
        let privatePayload = try JSONEncoder().encode(sample("private words", hidden: true))
        assert(!String(data: privatePayload, encoding: .utf8)!.contains("private"))
        assert(sample("a").timerStart == t.addingTimeInterval(-75))
        assert(sample("a").expiresAt == t.addingTimeInterval(20))
        assert(sample("a").elapsedText == "1:15")
        for words in [String(repeating: "👨‍👩‍👧‍👦", count: 300), "a" + String(repeating: "\u{0301}", count: 10_000)] {
            let encoded = try JSONEncoder().encode(sample(words))
            assert(encoded.count < 4_096)
        }
        var state = RecordingState()
        assert(state.begin()); assert(!state.begin()); assert(state.started(at: t))
        assert(state.pause(.byYou, at: t.addingTimeInterval(10)))
        assert(state.elapsed(at: t.addingTimeInterval(20)) == 10)
        assert(state.resume(at: t.addingTimeInterval(25)))
        assert(state.elapsed(at: t.addingTimeInterval(30)) == 15)
        assert(state.stop(at: t.addingTimeInterval(30))); assert(!state.stop(at: t))
        assert(state.finished())
        var events: [String] = []
        var updates: [RecordingActivityState] = []
        var updatesInFlight = 0
        let lifecycle = RecordingActivityLifecycle(start: { id, _ in
            events.append("start:" + id); return "activity:" + id
        }, update: { _, state in
            updatesInFlight += 1; assert(updatesInFlight == 1)
            try? await Task.sleep(for: .milliseconds(20))
            updates.append(state); updatesInFlight -= 1
        }, end: { id in events.append("end:" + (id ?? "all")) })
        try await lifecycle.begin("one", state: sample("first"))
        try await lifecycle.begin("one", state: sample("duplicate"))
        assert(events == ["end:all", "start:one"])
        await lifecycle.refresh("one", state: sample("visible"))
        await lifecycle.refresh("one", state: sample("secret", hidden: true))
        assert(updates.last?.transcript == "" && updates.count == 2)
        await lifecycle.refresh("one", state: sample("", paused: true))
        assert(updates.last!.paused)
        await lifecycle.refresh("one", state: sample("resumed"))
        assert(!updates.last!.paused)
        await lifecycle.end("one")
        try await lifecycle.begin("two", state: sample("new"))
        await lifecycle.refresh("two", state: sample("newest"))
        await lifecycle.refresh("one", state: sample("obsolete"))
        await lifecycle.end("one")
        try await Task.sleep(for: .milliseconds(350))
        assert(lifecycle.recordingID == "two" && updates.last?.transcript == "newest")
        assert(!updates.contains { $0.transcript == "late" || $0.transcript == "obsolete" })
        await lifecycle.end("two")
        assert(lifecycle.recordingID == nil && events.last == "end:activity:two")
        // A fresh process owns no handle but must end the OS's orphaned activities.
        var clearedOrphans = false
        let restarted = RecordingActivityLifecycle(start: { _, _ in "unused" }, update: { _, _ in }, end: { id in
            assert(id == nil); clearedOrphans = true
        })
        await restarted.end()
        assert(clearedOrphans)
        let failing = RecordingActivityLifecycle(start: { _, _ in throw RecordingIntentError.activitiesOff }, update: { _, _ in }, end: { _ in })
        do { try await failing.begin("failed", state: sample("")); assertionFailure("must throw") } catch { }
        assert(failing.recordingID == nil)
        // Overlapping requests are serialized; ending cannot overtake an unfinished start.
        let begin = Task { try await lifecycle.begin("three", state: sample("")) }
        await Task.yield()
        let end = Task { await lifecycle.end("three") }
        try await begin.value; await end.value
        assert(lifecycle.recordingID == nil)

        let model = AppModel(); AppModel.current = model
        let recording = RecordingController.acquire(model: model)
        await recording.start(model: model)
        try await RecordingCommands.perform(.togglePause, recordingID: recording.id)
        assert(recording.state.isPaused)
        try await RecordingCommands.perform(.togglePause, recordingID: recording.id)
        assert(!recording.state.isPaused && recording.refreshes == 2)
        for invalid in ["", "old-recording"] {
            try await RecordingCommands.perform(.stop, recordingID: invalid)
            try await RecordingCommands.perform(.togglePause, recordingID: invalid)
        }
        assert(recording.stops == 0 && !recording.state.isPaused)
        try await RecordingCommands.perform(.stop, recordingID: recording.id)
        assert(recording.stops == 1 && recording.state.phase == .finished)
        try await RecordingCommands.perform(.stop, recordingID: recording.id)
        assert(RecordingActivity.recoveries == 1)
        do { try await RecordingCommands.perform(.togglePause, recordingID: recording.id); assertionFailure("cannot resume a dead process") } catch { }
        assert(RecordingActivity.recoveries == 2)
        for text in [String(repeating: "👨‍👩‍👧‍👦", count: 400), String(repeating: "\\\"\n", count: 1000), "a" + String(repeating: "\u{0301}", count: 10_000)] {
            let rows = (0..<8).map { RecordingActivityLine(id: $0, text: text) }
            let payload = RecordingActivityState(elapsed: 3, paused: false, transcript: text, showsTranscript: true, lines: rows)
            assert(payload.visibleLines.map(\.id) == [5, 6, 7])
            let encoded = try JSONEncoder().encode(payload)
            assert(encoded.count < 4000)
            let hidden = RecordingActivityState(elapsed: 3, paused: false, transcript: text, showsTranscript: false, lines: rows)
            assert(hidden.visibleLines.isEmpty && hidden.transcript.isEmpty)
        }
        assert(RecordingActivityState.visibleCount(rowHeight: 24, availableHeight: 56) == 2)
        assert(RecordingActivityState.visibleCount(rowHeight: 40, availableHeight: 56) == 1)
        assert(RecordingActivityState.visibleCount(rowHeight: 24, availableHeight: 64) == 2)
        assert(RecordingActivityState.visibleCount(rowHeight: 40, availableHeight: 64) == 1)
        assert(RecordingActivityState.visibleCount(rowHeight: 65, availableHeight: 64) == 0)
        assert(RecordingActivityState.visibleCount(rowHeight: 24) == 3)
        // Pending update, Stop, and late refresh: the ended activity must stay ended.
        try await lifecycle.begin("four", state: sample(""))
        let updating = Task { await lifecycle.refresh("four", state: sample("in flight")) }
        await Task.yield()
        let stopping = Task { await lifecycle.end("four") }
        await updating.value; await stopping.value
        let count = updates.count
        await lifecycle.refresh("four", state: sample("after stop"))
        assert(lifecycle.recordingID == nil && updates.count == count)
        print("PASS: timing, bounded/private payload, serialized updates, pause/resume/stop, stale requests, restart cleanup, intent routing and errors")
    }
}
