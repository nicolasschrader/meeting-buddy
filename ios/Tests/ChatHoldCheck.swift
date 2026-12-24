import Foundation

// Production pause/resume/interruption code and the chat's way into it, against fakes. No microphone, chat server or app is opened.
struct Logger { init(subsystem: String, category: String) {}; func error(_ message: LogText) {} }
struct LogText: ExpressibleByStringInterpolation {
    init(stringLiteral value: String) {}
    init(stringInterpolation: Interpolation) {}
    enum Privacy { case `public` }
    struct Interpolation: StringInterpolationProtocol {
        init(literalCapacity: Int, interpolationCount: Int) {}
        func appendLiteral(_ literal: String) {}
        func appendInterpolation(_ value: String, privacy: Privacy) {}
    }
}
let log = Logger(subsystem: "", category: "")
@MainActor final class UIApplication {
    enum State { case active, background }
    static let shared = UIApplication()
    var applicationState = State.background
}
@MainActor final class AppModel { static var current: AppModel?; var recording: RecordingController? }
@MainActor enum RecordingActivity { static func recover() async {} }

@MainActor final class Recorder {
    struct Busy: Error {}
    var microphoneOn = true
    var resumes = 0
    /// how often the microphone is still taken
    var busy = 0
    func pause(keepingMicrophone: Bool = false) { if !keepingMicrophone { microphoneOn = false } }
    func resume() throws { resumes += 1; if busy > 0 { busy -= 1; throw Busy() }; microphoneOn = true }
}
@MainActor final class Relay { func pause() {} }

/// The real LiveChat asks the server after `acceptTakeover()` and then calls the recorder; YogurtKit's tests cover that part.
@MainActor final class LiveChat {
    var holdsRecording = false
    var accepted = 0
    let recorder = ChatRecorder()
    func recordingPaused(_ paused: Bool) {}
    func hold(_ id: String) { holdsRecording = true; recorder.pauseRecording(id) }
    func acceptTakeover(_ id: String) { accepted += 1; holdsRecording = false; recorder.resumeRecording(id) }
    func acceptTakeover() async throws { acceptTakeover(RecordingController.active!.id) }
}
@MainActor final class ChatRecorder {
// PRODUCTION CHAT RECORDER
}

@MainActor final class RecordingController {
    static var active: RecordingController? { AppModel.current?.recording.flatMap { $0.state.isLive ? $0 : nil } }
    let id = UUID().uuidString
    var state = RecordingState()
    var chat: LiveChat?
    let recorder = Recorder()
    let relay = Relay()
    var resuming: Task<Void, Never>?
    var stops = 0
    init(chat: LiveChat?) { self.chat = chat; _ = state.begin(); _ = state.started(at: .now) }
    func saveProgress() {}
    func refreshActivity() async {}
    func clearPausedNotification() {}
    func postPausedNotification() {}
    func stopFromIntent() async { stops += 1; _ = state.stop(at: .now); _ = state.finished() }
    func call(_ began: Bool) { interrupted(began) }
// PRODUCTION CONTROLLER
}

@main struct ChatHoldCheck {
    @MainActor static var failures = 0
    @MainActor static func check(_ ok: Bool, _ what: String) {
        print("\(ok ? "PASS" : "FAIL"): \(what)")
        if !ok { failures += 1 }
    }
    @MainActor static func recording(chat: LiveChat? = LiveChat()) -> RecordingController {
        let model = AppModel(), recording = RecordingController(chat: chat)
        model.recording = recording
        AppModel.current = model; kept = model
        return recording
    }
    @MainActor static var kept: AppModel?
    @MainActor static func settle() async { try? await Task.sleep(for: .milliseconds(50)) }
    /// Whether the intent sent the person to the app.
    @MainActor static func toggle(_ r: RecordingController) async throws -> Bool {
        do { try await RecordingCommands.perform(.togglePause, recordingID: r.id); return false }
        catch RecordingIntentError.openApp { return true }
    }
    @MainActor static func silent(_ r: RecordingController) -> Bool {
        r.state.isPaused && !r.recorder.microphoneOn && r.recorder.resumes == 0 && r.chat!.accepted == 0
    }

    @MainActor static func main() async throws {
        var r = recording()
        r.chat!.hold(r.id)
        var sent = try await toggle(r); await settle()
        check(sent, "Live Activity: a chat pause sends the person to the app")
        check(silent(r), "Live Activity: a chat pause stays paused, nothing is accepted")

        r = recording()
        r.chat!.hold(r.id)
        r.resume(); await settle()
        check(silent(r), "resume() never accepts for the person")
        r.cameBack(); r.call(true); r.call(false); await settle()
        check(silent(r), "coming back or a call ending doesn't end a chat pause")
        try await r.chat!.acceptTakeover(); await settle()
        check(r.state.phase == .recording && r.recorder.microphoneOn && r.chat!.accepted == 1, "confirmed in the app, it goes on")

        r = recording()
        r.chat!.hold(r.id)
        try await RecordingCommands.perform(.stop, recordingID: r.id)
        check(r.stops == 1 && r.state.phase == .finished, "Stop works during a chat pause")

        // the call came first, the chat's pause during it, and the chat let go without a tap (there is no room any more)
        for late in ["a late end of the call", "coming back"] {
            r = recording()
            r.call(true); r.chat!.hold(r.id); r.chat!.holdsRecording = false
            if late == "coming back" { r.cameBack() } else { r.call(false) }
            await settle()
            check(silent(r), "call, then chat pause, then released: \(late) doesn't start the microphone")
        }

        // the minute runs out while the microphone is still taken after a call; the chat hasn't paused it yet
        r = recording()
        r.recorder.busy = 1
        r.call(true); r.call(false); await settle()
        check(r.recorder.resumes == 1 && !r.recorder.microphoneOn, "after a call the microphone is tried at once")
        r.chat!.holdsRecording = true
        try await Task.sleep(for: .seconds(0.8))
        check(r.recorder.resumes == 1 && !r.recorder.microphoneOn && r.state.phase == .paused(.byYou), "a retry after a call stops at a chat pause")

        for chat in [nil, LiveChat()] {
            let kind = chat == nil ? "without a chat" : "with a chat that agrees"
            r = recording(chat: chat)
            sent = try await toggle(r)
            check(!sent && r.state.phase == .paused(.byYou) && r.recorder.microphoneOn, "\(kind): Pause keeps the microphone")
            sent = try await toggle(r)
            check(!sent && r.state.phase == .recording && r.recorder.resumes == 1, "\(kind): Resume from the Live Activity")
            r.call(true); r.call(false); await settle()
            check(r.state.phase == .recording && r.recorder.microphoneOn, "\(kind): the end of a call resumes")
            r.call(true); r.cameBack(); await settle()
            check(r.state.phase == .recording && r.recorder.microphoneOn, "\(kind): coming back after a call resumes")
            r.recorder.busy = 1; r.call(true); r.call(false)
            try await Task.sleep(for: .seconds(0.8))
            check(r.state.phase == .recording && r.recorder.microphoneOn, "\(kind): a retry after a call resumes")
        }
        if failures > 0 { print("\(failures) failed"); exit(1) }
    }
}
