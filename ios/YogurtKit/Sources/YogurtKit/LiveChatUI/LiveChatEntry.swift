#if os(iOS)
import SwiftUI

func chatText(_ key: String) -> String {
    Bundle.main.localizedString(forKey: key, value: nil, table: nil)
}

let chatPrivacy = "Participants only. Excluded from AI, search, sharing and exports."
let chatDisclosure = "Inviting or showing a code shares the title and invitees with your team server."
let chatLimits = "10 files maximum, 10 MB each."
let chatOffline = "Recording paused. The server must confirm you’re the host before you resume. Stop saves the recording."
let chatSignIn = "Connect to your team server."

extension LiveChatError {
    public var displayText: String {
        switch self {
        case .notAMeetingCode: chatText("This isn’t a meeting QR code.")
        case .invalidCode: chatText("Check the code and enter it again.")
        case .otherServerAddress: chatText("Different server. If this is your team, enter the six digits manually.")
        case .otherTeam: chatText("This code belongs to another team.")
        case .offline: chatText("Reconnecting…")
        case .signedOut: chatText(chatSignIn)
        case .tooManyReactions: chatText("Remove a reaction before adding another.")
        case .tooManyAttempts: chatText("Too many requests. Try again later.")
        case .cannotHost: chatText("This person can’t record on any of their devices.")
        case .notRecording: chatText("Recording unavailable")
        case .busy: chatText("Team chat unavailable") + " · " + chatText("Try again")
        case .takeoverGone: chatText("Takeover expired")
        case .microphoneOff: chatText("Meeting Buddy can't use the microphone. Turn it on in Settings to record.")
        case .versionConflict: chatText("Someone else made a change. Check the latest version.")
        case .tooManyFiles, .fileTooLarge: chatText(chatLimits)
        case .storageFull: chatText("Storage full")
        case .textTooLong(let max): chatText("Message") + " > \(max)"
        case .frozen, .notHost: chatText("Read only")
        case .hostCannotLeave: chatText("Transfer recording")
        case .emptyMessage: chatText("Message")
        case .unavailable, .server, .roomExists, .accessLost: chatText("Team chat unavailable")
        }
    }
}

@MainActor @Observable
final class ChatAction {
    var error: String?
    var busy = false

    func run(offlineMessage: String? = nil, _ action: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await action() }
            catch {
                let reason = error as? LiveChatError ?? .unavailable
                self.error = reason == .offline ? offlineMessage ?? reason.displayText : reason.displayText
            }
        }
    }
}

extension View {
    func chatFeedback(_ action: ChatAction) -> some View {
        disabled(action.busy)
            .overlay { if action.busy { ProgressView().padding().background(.regularMaterial, in: Capsule()) } }
            .alert(action.error ?? "", isPresented: Binding(get: { action.error != nil }, set: { if !$0 { action.error = nil } })) {
                Button(chatText("Close")) { action.error = nil }
            }
    }
}

struct ChatPrivacy<Content: View>: View {
    @Environment(\.scenePhase) private var phase
    @Environment(\.isSceneCaptured) private var captured
    @ViewBuilder let content: () -> Content

    var body: some View {
        if captured || phase == .background {
            Label(chatText("Hidden for privacy"), systemImage: "lock.fill").foregroundStyle(.secondary)
        } else {
            // Keep the visibility modifiers off UINavigationController itself during sheet transitions.
            VStack(spacing: 0) { content() }
                .privacySensitive()
                .opacity(phase == .active ? 1 : 0)
                .accessibilityHidden(phase != .active)
        }
    }
}

extension LiveChat {
    public var needsHostExitConfirmation: Bool {
        room?.isHostHere == true || holdsRecording || hosting != nil || orphan != nil ||
            recovery != nil || asked != nil || opening != nil || parting != nil
    }
}

public struct ChatBetaSection: View {
    let chat: LiveChat
    @State private var confirm = false
    public init(_ chat: LiveChat) { self.chat = chat }

    public var body: some View {
        Section {
            Toggle(isOn: Binding(get: { chat.isEnabled }, set: { on in
                if !on && chat.needsHostExitConfirmation { confirm = true }
                else {
                    Task {
                        await chat.setEnabled(on)
                        if on { await chat.requestNotifications() }
                    }
                }
            })) {
                Label(chatText("Team chat") + " · Beta", systemImage: "bubble.left.and.bubble.right")
            }
            .accessibilityIdentifier("team-chat-beta")
            .confirmationDialog(chatText("End chat for everyone?"), isPresented: $confirm, titleVisibility: .visible) {
                Button(chatText("Off"), role: .destructive) { Task { await chat.setEnabled(false) } }
            } message: {
                Text(chatText("The recording may stop and be saved as a meeting."))
            }
        } footer: {
            switch chat.availability {
            case .signedOut: Text(chatText(chatSignIn))
            case .unsupported: Text(chatText("Team chat unavailable"))
            case .checking: Text(chatText("Connecting…"))
            default:
                Text(chatText(chatPrivacy) + " " + chatText("No chat alerts when the app is closed."))
            }
        }
    }

    public static func notifications(_ notice: LiveChatNotice) -> (title: String, body: String) {
        let key = switch notice.kind {
        case .mention: "You were mentioned in a live meeting."
        case .resume: chatOffline
        case .hostRequest: "Request to record"
        case .takeover: "Take over recording"
        }
        return (chatText("Team chat"), chatText(key))
    }
}

public struct ChatHome: View {
    let chat: LiveChat
    let meeting: LiveMeeting?
    let recording: () -> Void
    @State private var shown = false
    @State private var archive = false
    @State private var accepted = false
    @State private var action = ChatAction()

    public init(_ chat: LiveChat, meeting: LiveMeeting? = nil, recording: @escaping () -> Void) {
        self.chat = chat
        self.meeting = meeting
        self.recording = recording
    }

    public var body: some View {
        if chat.isEnabled, chat.availability == .ready || chat.closed != nil {
            ChatPrivacy {
                VStack(alignment: .leading, spacing: 10) {
                    if let meeting { row(meeting) }
                    else {
                        HStack {
                            Text(chatText("Live Meetings")).font(.headline).accessibilityAddTraits(.isHeader)
                            Spacer()
                            if chat.availability == .ready {
                                Button { archive = true } label: {
                                    Label(chatText("Saved items"), systemImage: "bookmark")
                                        .labelStyle(.iconOnly).frame(width: 44, height: 44)
                                }
                            }
                            if chat.room == nil, chat.availability == .ready {
                                Button { shown = true } label: {
                                    Label(chatText("Meeting code"), systemImage: "qrcode").labelStyle(.iconOnly).frame(width: 44, height: 44)
                                }
                            }
                        }
                        if let closed = chat.closed {
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(closed.title).bold()
                                    Text(closed.explanation)
                                    if closed.needsCode { Text(chatText("Meeting code")).foregroundStyle(.secondary) }
                                    if closed.savedItems > 0 { Label("\(closed.savedItems)", systemImage: "bookmark") }
                                }
                                Spacer()
                                Button(chatText("Close")) { chat.dismissClosed() }
                            }.font(.subheadline)
                        }
                        if case .reconnecting = chat.connection { Text(chatText("Reconnecting…")).font(.footnote) }
                        ForEach(chat.liveMeetings) { row($0) }
                        if let room = chat.room, !chat.liveMeetings.contains(where: { $0.id == room.id }) {
                            Button(room.title) { shown = true }
                        }
                    }
                }
                .buttonStyle(.borderless)
                .padding(.vertical, 6)
                .chatFeedback(action)
            }
            .sheet(isPresented: $archive) { ChatArchive(chat) }
            .sheet(isPresented: $shown, onDismiss: {
                if accepted { accepted = false; recording() }
            }) {
                ChatPanel(chat: chat) { accepted = true; shown = false }
            }
            if meeting == nil {
                ChatOffer(chat: chat, accepted: recording)
            }
        }
    }

    private func row(_ item: LiveMeeting) -> some View {
        Button {
            if item.isOpen { shown = true }
            else {
                action.run {
                    try await chat.join(item)
                    shown = chat.room?.id == item.id
                }
            }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: item.isPaused ? "pause.circle.fill" : "waveform.circle.fill")
                    .font(.title2).foregroundStyle(item.isPaused ? Color.secondary : .green)
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.title).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                    HStack {
                        Text(item.hostName)
                        Label("\(item.participantCount)", systemImage: "person.2")
                        if item.state == .frozen { Text(chatText("Read only")) }
                        if item.isJoinedElsewhere { Image(systemName: "laptopcomputer.and.iphone") }
                    }.font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if item.isOpen { ChatBadge(chat: chat).foregroundStyle(.tint) }
                else { Text(chatText("Join meeting")).font(.footnote.bold()) }
            }
            .padding(12)
            .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .disabled(!item.isOpen && chat.room != nil)
    }
}

extension LiveChatClosed {
    var explanation: String {
        switch reason {
        case .left: chatText("Team chat") + " · " + chatText("Off")
        case .removed: chatText("Removed from chat")
        case .ended: chatText("Meeting ended")
        case .takenOver: chatText("Recording transferred and saved")
        case .connectionLost: chatText("Connection lost")
        case .recordingFailed: chatText("Recording unavailable")
        case .signedOut: chatText(chatSignIn)
        }
    }
}

struct ChatBadge: View {
    let chat: LiveChat
    var body: some View {
        Label(chatText("Team chat"), systemImage: "bubble.left.and.bubble.right").labelStyle(.iconOnly)
        if let unread = chat.room?.unread, unread.count > 0 {
            Text((unread.mentions > 0 ? "@ " : "") + String(unread.count))
                .font(.caption.bold()).padding(6).background(.tint, in: Capsule()).foregroundStyle(.white)
        }
    }
}

public struct RecordingChatButton: View {
    let chat: LiveChat
    @State private var show = false
    public init(_ chat: LiveChat) { self.chat = chat }
    public var body: some View {
        if chat.isEnabled, !chat.holdsRecording, chat.canHost || chat.room != nil {
            Button { show = true } label: {
                HStack {
                    ChatBadge(chat: chat)
                    if chat.hostRequest != nil { Image(systemName: "mic.badge.plus") }
                }.frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel(chatText("Team chat"))
            .sheet(isPresented: $show) { ChatPanel(chat: chat) { show = false } }
        }
    }
}

struct ChatTimer: View {
    let date: Date?
    var body: some View {
        if let date {
            let start = min(Date.now, date)
            Text(timerInterval: start...date, countsDown: true).monospacedDigit().fixedSize()
        }
    }
}

public struct ChatHoldView: View {
    let chat: LiveChat
    let signIn: () -> Void
    public init(_ chat: LiveChat, signIn: @escaping () -> Void) { self.chat = chat; self.signIn = signIn }
    public var body: some View {
        if let hold = chat.recordingHold {
            Group {
                switch hold {
                case .signedOut: Button(chatText("Sign in"), action: signIn)
                case .ready: Text(chatText("Connected. Resume recording on this iPhone."))
                case .noConnection: Text(chatText(chatOffline))
                case .nobodyRecords(let until): HStack { Text(chatText("Nobody is recording")); ChatTimer(date: until) }
                }
            }.font(.subheadline.weight(.medium)).padding(.horizontal)
        } else if chat.availability == .unsupported, chat.orphan != nil || chat.hosting != nil {
            Text(chatText("Team chat unavailable. Recording pauses after 60 seconds without host confirmation."))
                .font(.subheadline.weight(.medium)).padding(.horizontal)
        }
    }
}

struct ChatOffer: View {
    let chat: LiveChat
    let accepted: () -> Void
    @Environment(\.scenePhase) private var phase
    @Environment(\.isSceneCaptured) private var captured
    @State private var pending: LiveChatTakeover?
    @State private var action = ChatAction()
    var body: some View {
        VStack(spacing: 0) {
            if phase == .active, let offer = chat.takeover, offer.reason != .resume {
                VStack {
                    HStack {
                        if captured {
                            Label(chatText("Microphone"), systemImage: "mic.fill").bold()
                        } else { Text(offer.hostName).bold().privacySensitive() }
                        Spacer()
                        ChatTimer(date: offer.expiresAt)
                    }
                    ViewThatFits {
                        HStack { choices }
                        VStack { choices }
                    }
                }
                .font(.subheadline)
                .padding(.vertical, 6)
                .confirmationDialog(chatText("Microphone") + " · " + chatText("Take over recording") + "?", isPresented: Binding(
                    get: { pending != nil }, set: { if !$0 { pending = nil } }
                ), titleVisibility: .visible, presenting: pending) { requested in
                    Button(chatText("Record")) {
                        action.run {
                            guard chat.takeover == requested else { throw LiveChatError.takeoverGone }
                            try await chat.acceptTakeover()
                            accepted()
                        }
                    }
                }
            }
        }.chatFeedback(action)
    }

    @ViewBuilder var choices: some View {
        Button(chatText("Not now")) { Task { await chat.declineTakeover() } }.buttonStyle(.bordered)
        Button(chatText("Take over recording")) { pending = chat.takeover }.buttonStyle(.borderedProminent)
    }
}
#endif
