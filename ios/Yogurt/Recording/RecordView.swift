import SwiftUI
import YogurtKit

/// Recording a meeting in the room: a timer and a gentle level meter, the transcript fading in as people talk,
/// My notes to type meanwhile, and Stop, which saves it as a meeting. Calm like desktop's recording note.
struct RecordView: View {
    enum Tab: String, CaseIterable { case transcript, mine }

    /// called with the new meeting's id after Stop
    let saved: (String) -> Void
    var preview = false
    var trashed: (String) -> Void = { _ in }
    /// "ideation" when opened from Capture idea; an ongoing recording keeps what it started as
    var noteKind: String?
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var recording = RecordingController()
    @State private var pickingLanguage = false
    @State private var signingIn = false
    @Environment(\.isSceneCaptured) private var captured
    /// this recording has a team chat; stays true while it is being saved, when Stop has closed the chat already
    @State private var hasChat = false
    @State private var confirmResume = false
    @State private var resumingChat = false
    @State private var confirmChatStop = false
    @State private var chatError: String?
    @State private var tab: Tab = .transcript
    @Environment(\.scenePhase) private var phase
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            top
            if case .failed(let message) = recording.state.phase {
                failed(message)
            } else if captured && hasChat {
                Label(String(localized: "Hidden for privacy"), systemImage: "lock.fill")
                    .foregroundStyle(Theme.muted).frame(maxHeight: .infinity)
            } else {
                tabs
                Group {
                    switch tab {
                    case .transcript: LiveTranscriptView(transcript: recording.transcript, live: recording.state.phase == .recording)
                    case .mine: notes
                    }
                }
                .frame(maxHeight: .infinity)
            }
        }
        .padding(.horizontal, 20)
        .background(Theme.bg)
        .safeAreaInset(edge: .bottom) {
            VStack {
                ChatHoldView(model.liveChat) { signingIn = true }
                controls
            }
        }
        .sheet(isPresented: $signingIn) {
            NavigationStack {
                TeamServerView().toolbar { Button(S.close) { signingIn = false } }
            }
        }
        .alert(chatError ?? "", isPresented: Binding(get: { chatError != nil }, set: { if !$0 { chatError = nil } })) {
            Button(S.close) { chatError = nil }
        }
        .sheet(isPresented: $pickingLanguage) {
            SpokenLanguageList(selection: Binding(get: { recording.spokenSelection }, set: { recording.changeLanguage(to: $0) }),
                               hint: S.forThisRecording)
                .safeAreaInset(edge: .top, spacing: 0) { SheetHeader(title: S.spokenLanguage) }
                .presentationDetents([.medium, .large])
        }
        .interactiveDismissDisabled()
        .task {
            #if DEBUG
            if preview {
                recording.startPreview()
                pickingLanguage = UserDefaults.standard.bool(forKey: "openRecordLanguage")
                if UserDefaults.standard.bool(forKey: "previewLongTranscript") {
                    var partial = ""
                    for i in 0..<240 {
                        guard !Task.isCancelled, recording.state.phase == .recording else { break }
                        partial += partial.isEmpty ? "We can review the next part of the plan." : " We can review the next part of the plan."
                        let start = 56_000 + (i / 40) * 40_000
                        let end = 57_000 + i * 1000
                        recording.previewTranscript(partial, startMs: start, endMs: end)
                        try? await Task.sleep(for: .milliseconds(250))
                        if i % 40 == 39 {
                            recording.previewTranscript(partial, startMs: start, endMs: end, isFinal: true)
                            partial = ""
                        }
                    }
                    return
                }
                for phrase in ["Leo said he", "Leo says he can", "Leo said he can review it on"] {
                    guard !Task.isCancelled, recording.state.phase == .recording else { break }
                    recording.previewTranscript(phrase)
                    try? await Task.sleep(for: .milliseconds(750))
                }
                return
            }
            #endif
            if let active = RecordingController.active {
                recording = active
            } else {
                recording = RecordingController.acquire(model: model)
                recording.noteKind = noteKind
                await recording.start(model: model)
            }
        }
        .onChange(of: phase) { _, now in if now == .active { recording.cameBack() } }
        .onChange(of: model.liveChat.coversRecording, initial: true) { _, on in if on || recording.state.isLive { hasChat = on } }
        .onChange(of: recording.savedMeetingID) { _, id in
            guard let id else { return }
            dismiss()
            if recording.movedToTrash { trashed(id) } else { saved(id) }
        }
    }

    // MARK: - Timer and level

    private var top: some View {
        VStack(alignment: .leading, spacing: 8) {
            let languageName = SpokenLanguage.name(of: recording.language, in: .current)
            HStack {
                Button { pickingLanguage = true } label: {
                    HStack(spacing: 5) {
                        Circle().fill(dotColor).frame(width: 8, height: 8)
                        Text(phaseLabel).fontWeight(.semibold).foregroundStyle(Theme.ink)
                        Text("·").accessibilityHidden(true)
                        Text(languageName)
                        Image(systemName: "chevron.down").font(.caption2)
                    }
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Theme.card, in: Capsule())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!recording.state.isLive)
                .accessibilityLabel(phaseLabel + ", " + S.spokenLanguage)
                .accessibilityValue(languageName)
                .accessibilityIdentifier("record-language")
                Spacer(minLength: 8)
                if recording.state.isLive {
                    RecordingChatButton(model.liveChat).tint(Theme.accent)
                    Menu {
                        Button(S.moveToTrash, systemImage: "trash", role: .destructive) { Task { await stop(moveToTrash: true) } }
                        .tint(Color(uiColor: .systemRed))
                        .accessibilityIdentifier("record-move-to-trash")
                    } label: {
                        Image(systemName: "ellipsis")
                            .foregroundStyle(Theme.ink)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel(S.more)
                    .accessibilityIdentifier("record-more")
                }
            }
            RecordingMeter(elapsedAt: { recording.state.elapsed(at: $0) },
                           level: { recording.level }, still: recording.state.phase != .recording)
            if let notice = recording.transcriptNotice {
                Text(notice).font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.leading)
                    .padding(.top, 4)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, 18)
        .animation(.easeOut(duration: 0.2), value: recording.transcriptNotice)
    }

    private var dotColor: Color {
        switch recording.state.phase {
        case .recording: Theme.danger
        case .paused: Theme.muted
        default: Theme.line
        }
    }

    private var phaseLabel: String {
        switch recording.state.phase {
        case .idle, .starting: S.starting
        case .recording: S.recording
        case .paused(.byYou): S.paused
        case .paused(.interrupted): S.pausedForCall
        case .stopping, .finished: S.savingRecording
        case .failed: S.stopped
        }
    }

    // MARK: - Transcript and My notes

    private var tabs: some View {
        HStack(spacing: 2) {
            ForEach(Tab.allCases, id: \.self) { t in
                Button(t == .transcript ? S.liveTranscript : S.myNotes) {
                    withAnimation(.easeOut(duration: 0.18)) { tab = t }
                    typing = t == .mine
                }
                .buttonStyle(MeetingTabStyle(selected: tab == t))
                .accessibilityAddTraits(tab == t ? .isSelected : [])
                .accessibilityIdentifier("record-tab-\(t.rawValue)")
            }
        }
        .padding(3)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
    }

    private var notes: some View {
        @Bindable var recording = recording
        return ZStack(alignment: .topLeading) {
            if recording.myNotes.isEmpty {
                Text(S.myNotesWhileRecording)
                    .foregroundStyle(Theme.muted)
                    .padding(.top, 8).padding(.leading, 5)
                    .allowsHitTesting(false)
            }
            TextEditor(text: $recording.myNotes)
                .focused($typing)
                .scrollContentBackground(.hidden)
                .foregroundStyle(Theme.ink)
                .lineSpacing(4)
                .accessibilityLabel(S.myNotes)
                .accessibilityIdentifier("record-my-notes")
        }
        .font(.body)
        .padding(.horizontal, -5)
        .padding(.top, 14)
    }

    private func failed(_ message: String) -> some View {
        VStack(spacing: 18) {
            Text(message).font(.body).foregroundStyle(Theme.ink).multilineTextAlignment(.center)
        }
        .padding(.top, 40)
        .frame(maxHeight: .infinity, alignment: .top)
    }

    // MARK: - Pause and Stop

    private var controls: some View {
        buttons
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 8)
            .background(Theme.bg)
            .animation(.easeOut(duration: 0.18), value: recording.state.phase)
    }

    private var buttons: some View {
        HStack(spacing: 14) {
            switch recording.state.phase {
            case .recording, .paused:
                let resume = recording.state.isPaused || model.liveChat.holdsRecording
                Button {
                    if model.liveChat.holdsRecording {
                        confirmResume = true
                    } else if recording.state.isPaused { recording.resume() } else { recording.pause() }
                } label: {
                    Label(resume ? S.resume : S.pause, systemImage: resume ? "play.fill" : "pause.fill")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.ink)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 52)
                        .background(Theme.card, in: Capsule())
                }
                .buttonStyle(.plain)
                .opacity(resumingChat ? 0 : 1)
                .overlay { if resumingChat { ProgressView() } }
                .disabled(resumingChat || model.liveChat.recordingHold == .signedOut)
                .accessibilityLabel(resume ? S.resume : S.pause)
                .accessibilityIdentifier("record-pause")
                .confirmationDialog(String(localized: "Microphone") + " · " + S.resume + "?",
                                    isPresented: $confirmResume, titleVisibility: .visible) {
                    Button(S.resume) {
                        guard model.liveChat.holdsRecording, !resumingChat else { return }
                        resumingChat = true
                        Task {
                            defer { resumingChat = false }
                            do { try await model.liveChat.acceptTakeover() }
                            catch { chatError = (error as? LiveChatError ?? .unavailable).displayText }
                        }
                    }
                }
                Button {
                    if model.liveChat.holdsRecording { confirmChatStop = true }
                    else { Task { await stop() } }
                } label: {
                    Label(S.stop, systemImage: "stop.fill").frame(maxWidth: .infinity)
                }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("record-stop")
                .confirmationDialog(String(localized: "End chat for everyone?"), isPresented: $confirmChatStop, titleVisibility: .visible) {
                    Button(S.stop, role: .destructive) { Task { await stop() } }
                } message: { Text(S.recordingKeptAsMeeting) }
            case .stopping, .finished:
                ProgressView().frame(height: 54).frame(maxWidth: .infinity)
            case .idle, .starting:
                Color.clear.frame(height: 54)
            case .failed(let message):
                if message == S.micOff {
                    Button(S.close) { dismiss() }.frame(minHeight: 44)
                    Button(S.openSettings) { Permission.openSettings() }.buttonStyle(PrimaryButtonStyle())
                } else {
                    Button(S.close) { dismiss() }.buttonStyle(PrimaryButtonStyle())
                }
            }
        }
    }

    private func stop(moveToTrash: Bool = false) async {
        typing = false
        #if DEBUG
        if preview {
            if moveToTrash {
                guard recording.trashPreview(model: model) else { return }
                trashed(recording.id)
            }
            dismiss()
            return
        }
        #endif
        _ = await recording.stop(model: model, moveToTrash: moveToTrash)
    }
}

/// The recording timer and its live microphone meter, also shown in onboarding.
struct RecordingMeter: View {
    let elapsedAt: (Date) -> TimeInterval
    let level: () -> Double
    let still: Bool

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            TimelineView(.periodic(from: .now, by: 0.25)) { context in
                Text(Format.offset(Int(elapsedAt(context.date) * 1000)))
                    .font(.largeTitle.weight(.semibold).monospacedDigit())
                    .foregroundStyle(Theme.heading)
                    .contentTransition(.numericText())
                    .accessibilityLabel(S.recordedTime)
                    .accessibilityValue(Format.offset(Int(elapsedAt(context.date) * 1000)))
            }
            LevelMeter(level: level, still: still)
                .frame(height: 24)
                .accessibilityLabel(S.micLevel)
        }
    }
}

struct LiveTranscriptView: View {
    let transcript: LiveTranscript
    let live: Bool
    @State private var position = ScrollPosition(edge: .bottom)
    @State private var following = true
    @State private var atBottom = true

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 5) {
                if transcript.lines.isEmpty && transcript.volatile.isEmpty {
                    Text(live ? S.listening : S.transcriptWaiting)
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
                ForEach(transcript.bubbles(live: live)) { bubble in
                    RoomTranscriptBubble(bubble: bubble)
                        .accessibilityIdentifier("record-bubble-\(bubble.id)")
                }
            }
            .padding(.top, 16).padding(.bottom, 24)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.top, for: .alignment)
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentSize.height - geometry.visibleRect.maxY <= 44
        } action: { _, bottom in
            atBottom = bottom
        }
        .onScrollPhaseChange { _, phase, context in
            switch phase {
            case .tracking, .interacting, .decelerating:
                following = false
            case .idle:
                following = context.geometry.contentSize.height - context.geometry.visibleRect.maxY <= 44
                if following { position.scrollTo(edge: .bottom) }
            case .animating: break
            @unknown default: break
            }
        }
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.height } action: { _, _ in
            if following { position.scrollTo(edge: .bottom) }
        }
        .overlay(alignment: .bottomTrailing) {
            if !following && !atBottom {
                Button {
                    following = true
                    position.scrollTo(edge: .bottom)
                } label: {
                    Label(S.jumpToLatest, systemImage: "arrow.down")
                        .labelStyle(.iconOnly)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.ink)
                        .frame(width: 44, height: 44)
                        .background(Theme.card, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("record-jump-to-latest")
                .padding(.bottom, 8)
            }
        }
        .scrollIndicators(.hidden)
    }
}

/// desktop's five-bar meter: quick to rise, gentle to fall, three still dots while paused.
struct LevelMeter: View {
    /// read each frame, so the level never goes through the view's state
    let level: () -> Double
    let still: Bool
    @State private var wave = WaveBox()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let weights: [Double] = [0.5, 0.75, 1, 0.75, 0.5]
    private let bar: CGFloat = 4
    private let gap: CGFloat = 4

    var body: some View {
        TimelineView(.animation(minimumInterval: reduceMotion ? 0.1 : nil, paused: still)) { context in
            Canvas { ctx, size in
                let level = wave.step(to: still ? 0 : self.level(), at: context.date, instant: reduceMotion)
                let heights = still ? [0.0, 0, 0] : weights.map { $0 * level }
                let alpha = still ? 0.5 : 0.45 + 0.55 * level
                let width = CGFloat(heights.count) * bar + CGFloat(heights.count - 1) * gap
                for (i, v) in heights.enumerated() {
                    let h = bar + CGFloat(v) * (size.height - bar)
                    let rect = CGRect(x: (size.width - width) / 2 + CGFloat(i) * (bar + gap), y: (size.height - h) / 2, width: bar, height: h)
                    ctx.fill(Path(roundedRect: rect, cornerRadius: bar / 2), with: .color(Theme.accent.opacity(alpha)))
                }
            }
        }
        .frame(width: 5 * bar + 4 * gap + 8)
        .accessibilityHidden(true)
    }
}

/// The meter's smoothing, kept across frames without redrawing the view.
final class WaveBox {
    private var wave = Wave()
    private var last: Date?

    func step(to target: Double, at now: Date, instant: Bool) -> Double {
        wave.target = target
        let dt = min(100, (last.map { now.timeIntervalSince($0) } ?? 0) * 1000)
        last = now
        if instant { wave.step(10_000) } else { wave.step(dt) }
        return wave.level
    }
}

#if DEBUG
extension LiveTranscript {
    static var roomPreview: Self {
        var transcript = Self()
        for (ms, text) in [(0, "So the plan is to ship the beta on Thursday."),
                           (5400, "Maya, can you write the post by Wednesday?"),
                           (12_500, "Yes, I'll send a draft tomorrow morning."),
                           (49_000, "Great. And the pricing page needs the new tiers.")] {
            transcript.update(text, startMs: ms, endMs: ms + 5000, isFinal: true)
        }
        return transcript
    }
}
#endif
