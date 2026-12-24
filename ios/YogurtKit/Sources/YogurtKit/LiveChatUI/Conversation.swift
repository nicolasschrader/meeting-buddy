#if os(iOS)
import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

struct Conversation: View {
    let chat: LiveChat
    let room: LiveChatRoom
    let accepted: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var action = ChatAction()
    @State private var deleting: String?
    @State private var draft = LiveChatDraft()
    @State private var edit: ChatEdit?
    @State private var importing = false
    @State private var photo: PhotosPickerItem?
    @State private var pickingPhoto = false
    @State private var atBottom = true
    @State private var visible = false
    @FocusState private var writing: Bool

    var body: some View {
        VStack(spacing: 0) {
            status
            Divider()
            timeline
            if room.state != .frozen { composer }
        }
        .chatFeedback(action)
        .confirmationDialog(chatText("Saved internal notes and tasks will remain."), isPresented: Binding(
            get: { deleting != nil }, set: { if !$0 { deleting = nil } }
        ), titleVisibility: .visible, presenting: deleting) { id in
            Button(chatText("Delete"), role: .destructive) { action.run { try await chat.delete(id) } }
        }
        .onAppear { visible = true; updateReading() }
        .onDisappear { visible = false; updateReading() }
        .onChange(of: phase) { updateReading() }
        .onChange(of: edit) { updateReading() }
        .onChange(of: atBottom) { updateReading() }
        .sheet(item: $edit) { value in ChatEditor(chat: chat, edit: value) }
        .onChange(of: room.messages.map(\.id)) {
            if let id = draft.replyToId, !room.messages.contains(where: { $0.id == id }) { draft.replyToId = nil }
        }
    }

    private func updateReading() {
        chat.isReading = visible && atBottom && phase == .active && edit == nil
    }

    private var status: some View {
        VStack(spacing: 8) {
            HStack {
                Label(room.host.name, systemImage: room.isPaused ? "pause.fill" : "mic.fill")
                Label("\(room.participants.count)", systemImage: "person.2")
                Spacer()
                if case .reconnecting(let until) = chat.connection {
                    Text(chatText("Reconnecting…"))
                    ChatTimer(date: until)
                } else if room.state == .frozen {
                    Text(chatText("Read only"))
                    if chat.takeover == nil { ChatTimer(date: room.handover?.deadlineAt) }
                } else if room.state == .handover { Text(chatText("Nobody is recording")) }
                else if room.isPaused { Text(chatText("Paused")) }
                else { Label(chatText("Recording"), systemImage: "record.circle").foregroundStyle(.red) }
            }
            if let gap = room.recordingGap {
                Text(chatText("Recording paused") + " · " + gap.start.formatted(date: .omitted, time: .standard) + " – " + gap.end.formatted(date: .omitted, time: .standard))
            }
            if let person = chat.hostRequest, room.isHostHere {
                Text(person.name + " · " + chatText("Request to record"))
                HStack {
                    Button(chatText("Not now")) { chat.dismissHostRequest() }
                    Button(chatText("Transfer recording")) {
                        action.run { try await chat.transferHost(to: person.id); chat.dismissHostRequest() }
                    }.buttonStyle(.bordered)
                }
            }
            ChatOffer(chat: chat, accepted: accepted)
        }
        .font(.footnote).foregroundStyle(.secondary).padding(.horizontal).padding(.vertical, 8)
    }

    private var timeline: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if room.hasOlder {
                        Button(chatText("Show earlier lines")) { action.run { try await chat.loadOlder() } }
                    }
                    ForEach(room.messages) { message in
                        messageRow(message)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding()
            }
            .task {
                await Task.yield()
                reader.scrollTo("end")
            }
            .scrollDismissesKeyboard(.interactively)
            .onScrollGeometryChange(for: Bool.self) { g in
                g.visibleRect.maxY >= g.contentSize.height - 44
            } action: { _, latest in atBottom = latest }
            .onChange(of: room.messages.last?.id) {
                if atBottom || room.messages.last?.isMine == true { reader.scrollTo("end") }
            }
            .overlay {
                if room.messages.isEmpty {
                    ContentUnavailableView(chatText("Team chat"), systemImage: "bubble.left.and.bubble.right",
                                           description: Text(chatText(chatPrivacy)))
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if !atBottom {
                    Button { reader.scrollTo("end") } label: {
                        Label(room.unread.count > 0 ? "\(room.unread.count)" : chatText("Jump to latest"), systemImage: "arrow.down")
                    }.buttonStyle(.bordered).background(.regularMaterial, in: Capsule()).padding()
                }
            }
        }
    }

    private func messageRow(_ message: LiveChatMessage) -> some View {
        HStack {
            if message.isMine { Spacer(minLength: 20) }
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(message.isMine ? chatText("You") : message.author.name).fontWeight(.semibold)
                    Text(message.sentAt, style: .time).foregroundStyle(.secondary)
                    if message.isPinned { Image(systemName: "pin.fill").accessibilityLabel(chatText("Pin")) }
                    if message.mentions.contains(chat.me ?? "") { Image(systemName: "at") }
                    if message.delivery == .sent && room.state != .frozen {
                        Menu { messageMenu(message) } label: {
                            Image(systemName: "ellipsis").frame(width: 40, height: 28).contentShape(Rectangle())
                        }.accessibilityLabel(chatText("More"))
                    }
                }.font(.caption)
                if let reply = message.replyTo {
                    Label(reply.available ? [reply.author?.name, reply.excerpt].compactMap { $0 }.joined(separator: " · ") : chatText("Earlier message"),
                          systemImage: "arrowshape.turn.up.left").font(.footnote).lineLimit(2).foregroundStyle(.secondary)
                }
                if !message.text.isEmpty { Text(verbatim: message.text).fixedSize(horizontal: false, vertical: true) }
                ChatAttachments(chat: chat, files: message.attachments)
                if !message.reactions.isEmpty {
                    ScrollView(.horizontal) {
                        HStack {
                            ForEach(message.reactions) { reaction in
                                Button("\(reaction.emoji) \(reaction.userIds.count)") {
                                    action.run { try await chat.react(reaction.emoji, to: message.id) }
                                }
                                .buttonStyle(.bordered)
                                .tint(reaction.userIds.contains(chat.me ?? "") ? Color.accentColor : .secondary)
                                .disabled(room.state == .frozen)
                            }
                        }
                    }.scrollIndicators(.hidden).fixedSize(horizontal: false, vertical: true)
                }
                if case .failed(let reason) = message.delivery {
                    Text(reason.displayText).font(.footnote)
                    HStack {
                        Button(chatText("Try again")) { chat.retry(message.id) }.disabled(room.state == .frozen)
                        Button(chatText("Delete"), role: .destructive) { chat.discard(message.id) }
                    }
                } else if message.delivery == .sending { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(message.isMine ? Color.accentColor.opacity(0.11) : Color(uiColor: .secondarySystemBackground),
                        in: RoundedRectangle(cornerRadius: 18))
            if !message.isMine { Spacer(minLength: 20) }
        }
        .frame(maxWidth: .infinity, alignment: message.isMine ? .trailing : .leading)
    }

    @ViewBuilder private func messageMenu(_ message: LiveChatMessage) -> some View {
        ControlGroup {
            ForEach(["👍","❤️","😂","🎉","👀"], id: \.self) { emoji in
                Button(emoji) { action.run { try await chat.react(emoji, to: message.id) } }
            }
        }
        Button(chatText("Reply"), systemImage: "arrowshape.turn.up.left") { draft.replyToId = message.id; writing = true }
        Button(chatText(message.isPinned ? "Unpin" : "Pin"), systemImage: message.isPinned ? "pin.slash" : "pin") {
            action.run {
                if message.isPinned { try await chat.unpin(message.id) } else { try await chat.pin(message.id) }
            }
        }
        Button(chatText("New note"), systemImage: "note.text") { edit = ChatEdit(source: message, task: false) }
        Button(chatText("Add a task"), systemImage: "checkmark.circle") { edit = ChatEdit(source: message, task: true) }
        if message.isMine || (room.isHostHere && room.state == .active) {
            Button(chatText("Delete"), systemImage: "trash", role: .destructive) { deleting = message.id }
        }
    }

    private var composer: some View {
        VStack(alignment: .leading) {
            if let reply = room.messages.first(where: { $0.id == draft.replyToId }) {
                HStack {
                    Label(reply.author.name + " · " + reply.text, systemImage: "arrowshape.turn.up.left").lineLimit(1)
                    Spacer()
                    Button(chatText("Cancel")) { draft.replyToId = nil }
                }.font(.footnote)
            }
            ForEach(draft.files.indices, id: \.self) { index in
                Button { if draft.files.indices.contains(index) { draft.files.remove(at: index) } } label: {
                    Label(draft.files[index].name, systemImage: "xmark.circle").font(.footnote).lineLimit(1)
                }
            }
            HStack(alignment: .bottom, spacing: 6) {
                Menu {
                    Button(chatText("Photos"), systemImage: "photo") { pickingPhoto = true }
                    Button(chatText("Upload a file"), systemImage: "paperclip") { importing = true }
                    Section("@") {
                        ForEach(room.participants.filter { $0.id != chat.me }) { person in
                            Button(person.name) {
                                draft.text += (draft.text.isEmpty ? "" : " ") + "@" + person.name + " "
                                if !draft.mentions.contains(person.id) { draft.mentions.append(person.id) }
                                writing = true
                            }
                        }
                    }
                } label: {
                    Image(systemName: "plus.circle").font(.title2).frame(width: 44, height: 44)
                }.accessibilityLabel(chatText("More"))
                TextField(chatText("Message"), text: $draft.text, axis: .vertical)
                    .focused($writing).lineLimit(1...5).autocorrectionDisabled().textInputAutocapitalization(.sentences)
                    .padding(.horizontal, 14).padding(.vertical, 11)
                    .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 22))
                Button {
                    do {
                        let text = draft.text
                        draft.mentions = room.participants.filter { draft.mentions.contains($0.id) && text.contains("@" + $0.name) }.map(\.id)
                        try chat.send(draft)
                        draft = LiveChatDraft()
                    } catch { action.error = (error as? LiveChatError ?? .unavailable).displayText }
                } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.largeTitle).frame(width: 44, height: 44)
                }.accessibilityLabel(chatText("Send"))
                .disabled(draft.files.isEmpty && draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .fixedSize(horizontal: false, vertical: true)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            action.run {
                let url = try result.get()
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }
                let data = try handle.read(upToCount: maxBytes + 1) ?? Data()
                try attach(data, name: url.lastPathComponent, type: UTType(filenameExtension: url.pathExtension))
            }
        }
        .photosPicker(isPresented: $pickingPhoto, selection: $photo, matching: .images)
        .onChange(of: photo) { _, selected in
            guard let selected else { return }
            action.run {
                defer { photo = nil }
                let type = selected.supportedContentTypes.first
                guard let data = try await selected.loadTransferable(type: Data.self) else { throw LiveChatError.unavailable }
                try attach(data, name: "IMG." + (type?.preferredFilenameExtension ?? "jpg"), type: type)
            }
        }
    }

    private var maxBytes: Int { chat.info?.limits.maxFileBytes ?? 10_485_760 }
    private func attach(_ data: Data, name: String, type: UTType?) throws {
        guard chat.room?.id == room.id else { return }
        guard data.count <= maxBytes else { throw LiveChatError.fileTooLarge(maxBytes: maxBytes) }
        guard draft.files.count < (chat.info?.limits.maxFilesPerMessage ?? 10) else { throw LiveChatError.tooManyFiles(max: 10) }
        draft.files.append(LiveChatFile(name: name, mimeType: type?.preferredMIMEType ?? "application/octet-stream", data: data))
    }
}
#endif
