#if os(iOS)
import SwiftUI
import CoreGraphics

private let chatArchiveScope = "You only see items saved while you were in the chat."

public struct ChatArchive: View {
    let chat: LiveChat
    let meetingID: String?
    @Environment(\.dismiss) private var dismiss

    public init(_ chat: LiveChat, meetingID: String? = nil) {
        self.chat = chat
        self.meetingID = meetingID
    }

    public var body: some View {
        ChatPrivacy {
            NavigationStack {
                Group {
                    if let meetingID { ChatSavedList(chat: chat, meetingID: meetingID) }
                    else { ChatArchiveIndex(chat: chat) }
                }
                .toolbar { Button(chatText("Close")) { dismiss() } }
            }
        }
        .onChange(of: chat.availability) { if chat.availability != .ready { dismiss() } }
    }
}

// Participants may have no local meeting. Retain only the eligible room headings until one is opened.
private struct ChatArchiveIndex: View {
    let chat: LiveChat
    @State private var rooms: [LiveChatSaved.Room] = []
    @State private var action = ChatAction()

    var body: some View {
        List {
            Label(chatText(chatArchiveScope), systemImage: "lock").font(.footnote).foregroundStyle(.secondary)
            if rooms.isEmpty && !action.busy { Text(chatText("No saved items")).foregroundStyle(.secondary) }
            ForEach(rooms) { room in
                NavigationLink {
                    ChatSavedList(chat: chat, meetingID: room.meetingId)
                } label: {
                    VStack(alignment: .leading) {
                        Text(room.title)
                        Text(room.startedAt, style: .date).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle(chatText("Saved items"))
        .navigationBarTitleDisplayMode(.inline)
        .chatFeedback(action)
        .task {
            action.run {
                let client = try chat.ready()
                let result = try await chat.asking { try await client.saved() }
                guard chat.isEnabled, chat.client?.credentials == client.credentials else { return }
                let ids = Set(result.items.map(\.roomId))
                var displayed = Set<String>()
                rooms = result.rooms.sorted { $0.startedAt > $1.startedAt }
                    .filter { ids.contains($0.id) && displayed.insert($0.meetingId).inserted }
            }
        }
    }
}

struct ChatSavedList: View {
    let chat: LiveChat
    let meetingID: String?
    @State private var edit: ChatEdit?
    @State private var action = ChatAction()
    @State private var loaded = false

    private var items: [LiveChatSavedItem] {
        if let meetingID { return loaded ? chat.savedByMeeting[meetingID]?.items ?? [] : [] }
        return chat.room?.saved ?? []
    }

    var body: some View {
        List {
            Section {
                Label(chatText(meetingID == nil ? chatPrivacy : chatArchiveScope), systemImage: "lock")
                    .font(.footnote).foregroundStyle(.secondary)
                if meetingID == nil, chat.room?.state != .frozen {
                    Button(chatText("New note"), systemImage: "note.text.badge.plus") { edit = ChatEdit(task: false) }
                    Button(chatText("Add a task"), systemImage: "plus.circle") { edit = ChatEdit(task: true) }
                }
            }
            if items.isEmpty && !action.busy { Text(chatText("No saved items")).foregroundStyle(.secondary) }
            ForEach(items) { item in
                Section {
                    HStack {
                        if let task = item.task {
                            Button {
                                action.run { try await chat.update(item, LiveChatSavedEdit(done: !task.done)) }
                            } label: {
                                Label(chatText(task.done ? "Mark as not done" : "Mark as done"),
                                      systemImage: task.done ? "checkmark.circle.fill" : "circle").labelStyle(.iconOnly)
                            }.disabled(frozen(item))
                        } else { Image(systemName: item.kind == "pin" ? "pin.fill" : "note.text") }
                        Text(item.source?.author.name ?? item.createdBy.name).font(.subheadline.bold())
                        Spacer()
                        Text(item.createdAt, style: .date).font(.caption).foregroundStyle(.secondary)
                    }
                    if !item.text.isEmpty { Text(verbatim: item.text).strikethrough(item.task?.done == true) }
                    if let person = item.task?.assignee { Label(person.name, systemImage: "person") }
                    if let date = item.task?.dueAt { Label(date.formatted(), systemImage: "calendar") }
                    ChatAttachments(chat: chat, files: item.attachments)
                    if !frozen(item) {
                        HStack {
                            if item.task != nil || (item.kind == "note" && item.createdBy.id == chat.me) {
                                Button(chatText("Edit")) { edit = ChatEdit(item: item, task: item.task != nil) }
                            }
                            Spacer()
                            if item.createdBy.id == chat.me || (item.kind == "pin" && item.source?.author.id == chat.me)
                                || (chat.room?.id == item.roomId && chat.room?.isHostHere == true) {
                                Button(chatText(item.kind == "pin" ? "Unpin" : "Delete"), role: .destructive) {
                                    action.run { try await chat.deleteSaved(item.id) }
                                }
                            }
                        }.font(.subheadline)
                    }
                }
            }
        }
        .buttonStyle(.borderless)
        .navigationTitle(chatText("Saved items"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $edit) { value in ChatEditor(chat: chat, edit: value, meetingID: meetingID) }
        .chatFeedback(action)
        .task(id: meetingID) {
            if let meetingID {
                action.run { try await chat.loadSaved(meetingId: meetingID); loaded = true }
            }
        }
    }

    private func frozen(_ item: LiveChatSavedItem) -> Bool {
        chat.room?.id == item.roomId && chat.room?.state == .frozen
    }
}

struct ChatEdit: Identifiable, Equatable {
    let id = UUID()
    var source: LiveChatMessage?
    private(set) var item: LiveChatSavedItem?
    let task: Bool

    func requiresComparison(with current: LiveChatSavedItem?, conflict: Bool) -> Bool {
        conflict || item?.version != current?.version
    }

    func changes(text: String, person: String?, due: Date?) -> LiveChatSavedEdit {
        guard let item else { return LiveChatSavedEdit() }
        var changes = LiveChatSavedEdit(text: text == item.text ? nil : text)
        if task {
            if person != item.task?.assignee?.id { changes.assigneeUserId = .some(person) }
            if due != item.task?.dueAt { changes.dueAt = .some(due) }
        }
        return changes
    }
}

struct ChatEditor: View {
    let chat: LiveChat
    let meetingID: String?
    @State private var edit: ChatEdit
    @State private var conflict = false
    @State private var previous: Draft?

    private struct Draft {
        let text: String
        let person: String?
        let due: Date?
    }

    private var current: LiveChatSavedItem? {
        guard let item = edit.item else { return nil }
        let items = meetingID.map { chat.savedByMeeting[$0]?.items ?? [] } ?? chat.room?.saved ?? []
        return items.first { $0.id == item.id && $0.roomId == item.roomId }
    }

    private var lost: Bool { edit.item != nil && (current == nil || chat.availability != .ready) }
    private var stale: Bool { edit.requiresComparison(with: current, conflict: conflict) }
    private var blocked: Bool {
        lost || stale || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            (edit.item != nil && edit.changes(text: text, person: person, due: hasDate ? deadline : nil) == LiveChatSavedEdit()) ||
            (chat.room?.id == edit.item?.roomId && chat.room?.state == .frozen)
    }

    @State private var text: String
    @State private var keepFiles = false
    @State private var person: String?
    @State private var deadline: Date
    @State private var hasDate: Bool
    @State private var action = ChatAction()
    @Environment(\.dismiss) private var dismiss

    init(chat: LiveChat, edit: ChatEdit, meetingID: String? = nil) {
        self.chat = chat
        self.meetingID = meetingID
        _edit = State(initialValue: edit)
        _text = State(initialValue: edit.item?.text ?? edit.source?.text ?? "")
        _person = State(initialValue: edit.item?.task?.assignee?.id)
        _deadline = State(initialValue: edit.item?.task?.dueAt ?? .now)
        _hasDate = State(initialValue: edit.item?.task?.dueAt != nil)
    }

    var body: some View {
        ChatPrivacy {
            NavigationStack {
                Form {
                    if stale, let latest = current, let base = edit.item {
                        Section {
                            if latest.version > base.version {
                                comparison(latest.text, latest.task?.assignee?.name, latest.task?.dueAt)
                                Button(chatText("Edit latest version")) { adopt(latest) }
                            } else {
                                Button(chatText("Try again")) { action.run { try await refresh(base) } }
                            }
                        } header: {
                            Text(chatText("Someone else made a change. Check the latest version.")).textCase(nil)
                        }
                    }
                    if let previous {
                        Section(chatText("Your draft")) { comparison(previous.text, previous.person, previous.due) }
                    }
                    Section {
                        TextField(chatText(edit.task ? "Add a task" : "New note"), text: $text, axis: .vertical)
                            .lineLimit(3...10).autocorrectionDisabled()
                        if edit.source?.attachments.isEmpty == false { Toggle(chatText("Keep files"), isOn: $keepFiles) }
                    } footer: { Text(chatText(chatPrivacy)) }
                    if edit.task {
                        Picker(chatText("People"), selection: $person) {
                            Text(chatText("Unassigned")).tag(String?.none)
                            ForEach(chat.members.filter { member in
                                guard let room = chat.room, edit.item == nil || edit.item?.roomId == room.id else { return true }
                                return room.participants.contains { $0.id == member.id }
                            }) { member in Text(member.name).tag(Optional(member.id)) }
                        }
                        Toggle(chatText("Date"), isOn: $hasDate)
                        if hasDate { DatePicker(chatText("Date"), selection: $deadline) }
                    }
                }
                .navigationTitle(chatText(edit.task ? "Tasks" : "Notes"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(chatText("Cancel")) { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(chatText("Save"), action: save).disabled(blocked)
                    }
                }
                .chatFeedback(action)
            }
        }
        .opacity(lost ? 0 : 1)
        .accessibilityHidden(lost)
        .onChange(of: lost, initial: true) { if lost { dismiss() } }
    }

    @ViewBuilder private func comparison(_ value: String, _ name: String?, _ date: Date?) -> some View {
        Text(verbatim: value).textSelection(.enabled)
        if edit.task {
            Label(name ?? chatText("Unassigned"), systemImage: "person")
            Label(date?.formatted() ?? "—", systemImage: "calendar")
        }
    }

    private func adopt(_ latest: LiveChatSavedItem) {
        guard let base = edit.item, current == latest, latest.version > base.version else { return }
        let name = chat.members.first { $0.id == person }?.name ?? (person == nil ? nil : edit.item?.task?.assignee?.name)
        previous = Draft(text: text, person: name, due: hasDate ? deadline : nil)
        edit = ChatEdit(item: latest, task: edit.task)
        text = latest.text
        person = latest.task?.assignee?.id
        deadline = latest.task?.dueAt ?? .now
        hasDate = latest.task?.dueAt != nil
        conflict = false
    }

    private func refresh(_ base: LiveChatSavedItem) async throws {
        let client = try chat.ready()
        do {
            let result = try await chat.asking(roomId: base.roomId) { try await client.saved(roomId: base.roomId) }
            guard chat.client?.credentials == client.credentials, let current else { return }
            guard let latest = result.items.first(where: { $0.id == base.id && $0.roomId == base.roomId }) else {
                chat.savedDeleted(base.id)
                return
            }
            if latest.version > current.version { chat.savedChanged(latest) }
        } catch LiveChatError.accessLost {
            if chat.client?.credentials == client.credentials { chat.savedDeleted(base.id) }
        }
    }

    private func save() {
        action.run {
            guard !blocked else { return }
            let due = hasDate ? deadline : nil
            if let item = edit.item {
                let changes = edit.changes(text: text, person: person, due: due)
                do { try await chat.update(item, changes) }
                catch LiveChatError.versionConflict {
                    conflict = true
                    try await refresh(item)
                    return
                } catch LiveChatError.accessLost {
                    if current != nil { chat.savedDeleted(item.id) }
                    return
                }
            } else if edit.task {
                try await chat.createTask(text, from: edit.source?.id, keepFiles: keepFiles, assignee: person, dueAt: due)
            } else {
                try await chat.saveNote(text, from: edit.source?.id, keepFiles: keepFiles)
            }
            dismiss()
        }
    }
}

struct ChatAttachments: View {
    let chat: LiveChat
    let files: [LiveChatAttachment]
    @State private var selected: LiveChatAttachment?
    var body: some View {
        ForEach(files) { file in
            Button { selected = file } label: {
                Label(file.name, systemImage: file.isImage ? "photo" : "paperclip").lineLimit(2)
            }.font(.subheadline)
        }
        .sheet(item: $selected) { file in
            ChatPrivacy { ChatFileView(chat: chat, file: file) }
        }
        .onChange(of: files) { if let selected, !files.contains(selected) { self.selected = nil } }
    }
}

private struct ChatFileView: View {
    let chat: LiveChat
    let file: LiveChatAttachment
    @State private var data: Data?
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let data {
                    if file.isImage, let image = UIImage(data: data) {
                        ScrollView { Image(uiImage: image).resizable().scaledToFit() }
                    } else if let source = CGDataProvider(data: data as CFData), data.starts(with: "%PDF-".utf8),
                              let pdf = CGPDFDocument(source), pdf.numberOfPages > 0 {
                        ScrollView {
                            LazyVStack {
                                ForEach(1...pdf.numberOfPages, id: \.self) { i in
                                    if let page = pdf.page(at: i) { PDFPageView(page: page) }
                                }
                            }
                        }
                    } else if let text = String(data: data, encoding: .utf8) {
                        ScrollView { Text(verbatim: text).padding() }
                    } else {
                        ContentUnavailableView(chatText("Preview unavailable"), systemImage: "doc",
                            description: Text(ByteCountFormatter.string(fromByteCount: Int64(file.sizeBytes), countStyle: .file)))
                    }
                } else if let error { Text(error) }
                else { ProgressView() }
            }
            .navigationTitle(file.name).navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(chatText("Close")) { dismiss() } }
            .task {
                do {
                    let url = try await chat.file(file)
                    try Task.checkCancellation()
                    data = try Data(contentsOf: url)
                } catch { self.error = (error as? LiveChatError ?? .unavailable).displayText }
            }
        }
    }
}

private struct PDFPageView: View {
    let page: CGPDFPage
    var body: some View {
        Canvas { context, size in
            context.withCGContext { cg in
                cg.translateBy(x: 0, y: size.height)
                cg.scaleBy(x: 1, y: -1)
                cg.concatenate(page.getDrawingTransform(.cropBox, rect: CGRect(origin: .zero, size: size), rotate: 0, preserveAspectRatio: true))
                cg.drawPDFPage(page)
            }
        }.aspectRatio(page.getBoxRect(.cropBox).size, contentMode: .fit).background(.white)
    }
}
#endif
