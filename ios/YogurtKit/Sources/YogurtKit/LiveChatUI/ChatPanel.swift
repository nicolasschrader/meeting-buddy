#if os(iOS)
import SwiftUI
import CoreImage.CIFilterBuiltins
import VisionKit
import AVFoundation

struct ChatPanel: View {
    let chat: LiveChat
    let accepted: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isSceneCaptured) private var captured
    @State private var setup = false

    var body: some View {
        VStack(spacing: 16) {
            if captured {
                Label(chatText("Hidden for privacy"), systemImage: "lock.fill").foregroundStyle(.secondary)
                ChatOffer(chat: chat, accepted: accepted).padding(.horizontal, 20)
                Button(chatText("Close")) { dismiss() }
            } else {
                panel
            }
        }
        .onChange(of: chat.room?.id) { previous, current in
            if previous != nil && previous != current { dismiss() }
        }
        .onChange(of: chat.recordingHold) { _, hold in if hold != nil { dismiss() } }
        .onChange(of: chat.isEnabled) { _, on in if !on { dismiss() } }
    }

    private var panel: some View {
        ChatPrivacy {
            NavigationStack {
                Group {
                    if setup || (chat.canHost && chat.room == nil) {
                        ChatMembers(chat: chat)
                            .onAppear { setup = true }
                            .toolbar {
                                if chat.room != nil {
                                    Button(chatText("Done")) { setup = false }
                                }
                            }
                    } else if let room = chat.room {
                        Conversation(chat: chat, room: room, accepted: accepted).id(room.id)
                            .navigationTitle(room.title)
                            .toolbar {
                                ToolbarItem(placement: .topBarTrailing) {
                                    NavigationLink {
                                        ChatSavedList(chat: chat, meetingID: nil)
                                    } label: { Label(chatText("Saved items"), systemImage: "bookmark") }
                                }
                                ToolbarItem(placement: .topBarTrailing) {
                                    NavigationLink {
                                        ChatMembers(chat: chat)
                                    } label: { Label(chatText("Participants"), systemImage: "person.2") }
                                }
                            }
                    } else {
                        ChatJoin(chat: chat)
                    }
                }
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(chatText("Close"), systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly)
                    }
                }
            }
        }
    }
}

private struct ChatJoin: View {
    let chat: LiveChat
    @State private var digits = ""
    @State private var scanning = false
    @State private var action = ChatAction()
    @FocusState private var focused: Bool

    var body: some View {
        Form {
            Section {
                TextField("000000", text: $digits)
                    .font(.largeTitle.monospacedDigit()).multilineTextAlignment(.center)
                    .keyboardType(.numberPad).focused($focused)
                    .accessibilityLabel(chatText("Meeting code"))
                    .onChange(of: digits) { _, new in
                        digits = String(new.compactMap { $0.wholeNumberValue }.filter { $0 < 10 }.prefix(6).map(String.init).joined())
                    }
                Button(chatText("Join meeting")) {
                    action.run { try await chat.join(code: digits) }
                }.disabled(digits.count != 6)
            } header: { Text(chatText("Meeting code")) } footer: { Text(chatText(chatPrivacy)) }
            Section {
                if scanning {
                    MeetingScanner { payload in
                        scanning = false
                        digits = ""
                        focused = true
                        guard let payload else { action.error = chatText("Meeting code"); return }
                        action.run { try await chat.join(scanned: payload) }
                    }.frame(height: 270)
                    Button(chatText("Cancel")) { scanning = false }
                } else {
                    Button {
                        focused = false
                        digits = ""
                        action.run {
                            guard DataScannerViewController.isSupported,
                                  await AVCaptureDevice.requestAccess(for: .video),
                                  DataScannerViewController.isAvailable else {
                                focused = true
                                action.error = chatText("Scan QR code") + " · " + chatText("Open Settings")
                                return
                            }
                            scanning = true
                        }
                    } label: { Label(chatText("Scan QR code"), systemImage: "qrcode.viewfinder") }
                }
            }
        }
        .chatFeedback(action)
        .navigationTitle(chatText("Join meeting"))
    }
}

private struct MeetingScanner: UIViewControllerRepresentable {
    let finish: (String?) -> Void

    class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var finish: ((String?) -> Void)?
        init(_ finish: @escaping (String?) -> Void) { self.finish = finish }
        func dataScanner(_ scanner: DataScannerViewController, didTapOn item: RecognizedItem) {
            if case .barcode(let code) = item {
                scanner.stopScanning()
                finish?(code.payloadStringValue)
                finish = nil
            }
        }
        func dataScanner(_ scanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            finish?(nil)
            finish = nil
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(finish) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        Task { @MainActor in
            do { try scanner.startScanning() } catch { finish(nil) }
        }
        return scanner
    }
    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Coordinator) {
        coordinator.finish = nil
        controller.stopScanning()
    }
}

private struct ChatMembers: View {
    let chat: LiveChat
    @State private var action = ChatAction()
    @State private var sharing: ShareRequest?
    private enum ShareRequest {
        case code, invite([String])
        var label: String {
            switch self {
            case .code: chatText("Meeting code")
            case .invite: chatText("Invite")
            }
        }
    }
    @State private var codeShown = false
    @State private var rename = false
    @State private var title = ""
    @State private var leaving = false
    @State private var selected = Set<String>()
    @State private var removing: LiveChatParticipant?
    @State private var sent = false

    var body: some View {
        List {
            if chat.canHost { hostControls }
            if let room = chat.room {
                Section(chatText("Participants")) {
                    ForEach(room.participants) { person in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(person.name)
                                if person.connection == .reconnecting { Text(chatText("Reconnecting…")).font(.caption) }
                            }
                            Spacer()
                            if person.isHost { Image(systemName: "mic.fill").accessibilityLabel(chatText("Recording")) }
                            else if room.isHostHere, room.state == .active {
                                Menu {
                                    Button(chatText("Transfer recording")) { action.run { try await chat.transferHost(to: person.id) } }
                                    Button(removeText(person), role: .destructive) { removing = person }
                                } label: { Label(chatText("More"), systemImage: "ellipsis.circle").labelStyle(.iconOnly) }
                            }
                        }
                    }
                }
                if !room.isHostHere {
                    Section {
                        if room.state == .active && room.host.id != chat.me {
                            Button(chatText("Request to record"), systemImage: sent ? "checkmark" : "mic") {
                                action.run { try await chat.requestHost(); sent = true }
                            }.disabled(sent)
                        }
                        Button(chatText("Leave"), role: .destructive) { leaving = true }
                            .confirmationDialog(chatText("Leave"), isPresented: $leaving) {
                                Button(chatText("On this iPhone only"), role: .destructive) { action.run { try await chat.leave() } }
                                Button(chatText("All devices"), role: .destructive) { action.run { try await chat.leave(everywhere: true) } }
                            }
                    }
                }
            }
        }
        .navigationTitle(chatText("Team chat"))
        .chatFeedback(action)
        .confirmationDialog(chatText(chatDisclosure), isPresented: Binding(
            get: { sharing != nil }, set: { if !$0 { sharing = nil } }
        ), titleVisibility: .visible, presenting: sharing) { request in
            Button(request.label) {
                action.run(offlineMessage: chatText("No reply from the team server. After a minute without a reply, recording pauses.")) {
                    switch request {
                    case .code: _ = try await chat.showCode(); codeShown = true
                    case .invite(let ids): try await chat.invite(ids); selected = []
                    }
                }
            }
        } message: { _ in
            Text(verbatim: chat.room?.title ?? chat.asked?.title ?? chat.customTitle ?? chat.recording?.title ?? "")
        }
        .alert(chatText("Rename meeting"), isPresented: $rename) {
            TextField(chatText("Title"), text: $title)
            Button(chatText("Cancel"), role: .cancel) {}
            Button(chatText("Save")) { action.run { try await chat.rename(title) } }
        } message: {
            if chat.room != nil { Text(chatText(chatDisclosure)) }
        }
        .confirmationDialog(removing.map(removeText) ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { person in
            Button(removeText(person), role: .destructive) { action.run { try await chat.remove(person.id) } }
        }
    }

    private func removeText(_ person: LiveChatParticipant) -> String {
        String(format: chatText("Remove %@"), person.name)
    }

    @ViewBuilder private var hostControls: some View {
        Section {
            Button(chatText("Rename"), systemImage: "pencil") {
                title = chat.room?.title ?? chat.asked?.title ?? chat.customTitle ?? chat.recording?.title ?? ""
                rename = true
            }
            Button(chatText("Meeting code"), systemImage: "qrcode") {
                sharing = .code
            }
            if codeShown, let invite = chat.room?.invite {
                VStack(spacing: 10) {
                    if let image = qr(invite.qrPayload) {
                        Image(decorative: image, scale: 1).interpolation(.none).resizable().scaledToFit()
                            .padding(14).background(.white).frame(maxWidth: 220)
                    }
                    Text(invite.code).font(.largeTitle.monospacedDigit()).speechSpellsOutCharacters()
                }.frame(maxWidth: .infinity)
            }
        }
        Section(chatText("Invite")) {
            ForEach(chat.members.filter { $0.id != chat.me }) { person in
                let invited = chat.room?.invitees.contains(where: { $0.id == person.id }) == true ||
                    chat.room?.participants.contains(where: { $0.id == person.id }) == true
                Button {
                    if !selected.insert(person.id).inserted { selected.remove(person.id) }
                } label: {
                    Label(person.name, systemImage: invited || selected.contains(person.id) ? "checkmark.circle.fill" : "circle")
                }.disabled(invited)
            }
            Button(chatText("Invite")) {
                sharing = .invite(Array(selected))
            }.disabled(selected.isEmpty)
        }
    }

    private func qr(_ payload: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(payload.utf8)
        guard let output = filter.outputImage else { return nil }
        return CIContext().createCGImage(output, from: output.extent)
    }
}
#endif
