import Foundation

/// The recording as the chat sees it.
public struct LiveChatRecording: Sendable, Equatable {
    public let id: String
    public let title: String
    public let startedAt: Date
    public var isPaused: Bool
    /// a thought spoken alone: never opens a chat by itself
    public let isPrivate: Bool
    public init(id: String, title: String, startedAt: Date, isPaused: Bool = false, isPrivate: Bool = false) {
        self.id = id; self.title = title; self.startedAt = startedAt; self.isPaused = isPaused; self.isPrivate = isPrivate
    }
}

/// What the chat needs from the app's recorder.
@MainActor public protocol LiveChatRecorder: AnyObject {
    /// Nothing is being recorded and the microphone isn't turned off for Meeting Buddy.
    var canRecord: Bool { get }
    /// Shows the iOS prompt when it was never asked.
    func requestMicrophone() async -> Bool
    /// The meetings around now with their invitees, from this iPhone. Read once per recording, compared here, never sent.
    func occasions() async -> [LiveChatOccasion]
    /// Starts a recording of its own after a takeover and returns its id. `gap`: when nobody recorded.
    func startRecording(gap: DateInterval?) async -> String?
    /// Pauses this recording and lets go of the microphone; what was recorded stays. Does nothing to any other one.
    func pauseRecording(_ id: String)
    /// Goes on with it, after the person said so and the server agreed.
    func resumeRecording(_ id: String)
    /// Stops this recording and keeps it as a meeting on this iPhone. Does nothing to any other one.
    func stopRecording(_ id: String) async
    func renameRecording(_ title: String)
}

@MainActor public protocol LiveChatNotifier: AnyObject {
    func requestPermission() async -> Bool
    func post(_ notice: LiveChatNotice, title: String, body: String)
    /// Takes the room's notifications off the Lock Screen.
    func clear(roomId: String)
}

#if os(iOS)
import UserNotifications

/// Local notifications only; nothing goes through Apple's push servers.
@MainActor public final class LiveChatLocalNotifier: LiveChatNotifier {
    public init() {}

    public func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    public func post(_ notice: LiveChatNotice, title: String, body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.threadIdentifier = Self.id(notice.roomId)
        // a mention stays silent; the recording needs someone now
        content.sound = notice.kind == .mention ? nil : .default
        // one per kind: a newer one replaces it instead of piling up
        let id = Self.id(notice.roomId) + ".\(notice.kind)"
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    public func clear(roomId: String) {
        let ids = ["mention", "takeover", "resume", "hostRequest"].map { Self.id(roomId) + "." + $0 }
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ids)
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids)
    }

    private static func id(_ roomId: String) -> String { "live-chat.\(roomId)" }
}
#endif
