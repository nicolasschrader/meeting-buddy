import Foundation

@MainActor
enum RecordingCommands {
    static func perform(_ command: RecordingCommand, recordingID: String = "") async throws {
        guard let recording = RecordingController.active else {
            await RecordingActivity.recover()
            if command == .togglePause { throw RecordingIntentError.openApp }
            return
        }
        guard recordingID == recording.id else { return }
        switch command {
        case .stop:
            await recording.stopFromIntent()
            if case .failed(let message) = recording.state.phase { throw RecordingIntentError.failed(message) }
        case .togglePause:
            // only a tap in the app, which asks about the microphone, ends a pause the team chat made
            if recording.state.isPaused, recording.heldByChat { throw RecordingIntentError.openApp }
            if recording.state.isPaused { recording.resume() } else { recording.pause() }
            await recording.refreshActivity()
        }
    }
}
