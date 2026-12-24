import SwiftUI
import YogurtKit

enum Route: Hashable {
    case meeting(String)
    /// a meeting's transcript, scrolled to this moment (ms)
    case transcript(String, Int)
    /// a meeting's transcript where it says this (an Ask answer's claim from the notes); the notes when it doesn't
    case cited(String, String)
    case search
    /// Ask across meetings; with a meeting id, about that meeting first
    case ask(String?, question: String? = nil)
}

/// Meetings by day, newest first, with the connection always showing at the top.
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.undoManager) private var undoManager
    @State private var path: [Route] = []
    @State private var filter = MeetingFilter.all
    @State private var scheduleDate = Date.now
    @State private var newTask = ""
    @State private var trashNotice: (id: UUID, text: String)?
    @State private var showSettings = false
    @State private var showConnect = false
    @AccessibilityFocusState private var recordFocused: Bool
    @State private var showRecord = false
    /// set only by the Capture idea tap, so a relaunch or a recording opened again never becomes an idea
    @State private var recordKind: String?
    @Environment(\.scenePhase) private var phase
    @AppStorage(HomeSections.overview) private var showOverview = true
    @AppStorage(HomeSections.tasks) private var showTasks = true
    @AppStorage(HomeSections.folders) private var showFolders = true

    var body: some View {
        NavigationStack(path: $path) {
            list
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .meeting(let id): NoteView(meetingId: id, trashed: didTrash)
                    case .transcript(let id, let atMs): NoteView(meetingId: id, atMs: atMs, trashed: didTrash)
                    case .cited(let id, let claim): NoteView(meetingId: id, claim: claim, trashed: didTrash)
                    case .search:
                        SearchView(open: { path.append(.meeting($0)) }, ask: { path.append(.ask(nil, question: $0)) })
                            .id(model.storeFolder)
                    case .ask(let id, let question): AskView(meetingId: id, searchQuestion: question)
                    }
                }
        }
        .overlay(alignment: .bottom) {
            if let trashNotice { NoteToast(text: trashNotice.text) }
        }
        .task(id: trashNotice?.id) {
            guard trashNotice != nil else { return }
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            withAnimation { trashNotice = nil }
        }
        .sheet(isPresented: $showSettings) { SettingsView() }
        .sheet(isPresented: $showConnect) { ConnectSheet() }
        // captured here, so the cover is built with the kind the tap just set
        .fullScreenCover(isPresented: $showRecord, onDismiss: { recordKind = nil }) { [recordKind] in
            RecordView(saved: { path.append(.meeting($0)) },
                       preview: RecordingController.active == nil && UserDefaults.standard.bool(forKey: "previewRecording"), trashed: didTrash,
                       noteKind: recordKind)
        }
        .onAppear {
            model.liveChat.noticeText = { ChatBetaSection.notifications($0) }
            applyLaunch()
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in
            scheduleDate = .now
        }
        .onChange(of: phase) { _, value in
            if value == .active { scheduleDate = .now }
        }
        .task(id: scheduleDate) {
            if phase == .active { await model.phoneCalendar.refresh() }
        }
        // recordings a crash left behind, and notes not written yet
        .task(id: phase) {
            if phase == .active {
                await openRecording()
                await PhoneDrafts.shared.resume(model: model)
            }
        }
        .task(id: RecordingNavigation.shared.recordingID) { await openRecording() }
    }

    private func openRecording() async {
        guard phase == .active else { return }
        guard let destination = await RecordingNavigation.shared.destination(model: model) else { return }
        showSettings = false
        showConnect = false
        switch destination {
        case .live: showRecord = true
        case .saved(let id): path = [.meeting(id)]
        }
    }

    private var list: some View {
        let _ = model.revision
        // Meetings and notes always show; Upcoming, Tasks and Folders are on unless turned off (Settings › Display)
        let folders = showFolders ? model.store.folders() : []
        let hasTrash = model.store.hasTrashedMeetings
        let tasks = model.store.openTasks()
        // tasks come from the computer or the team server; ones still here show until they are ticked
        let hasTasks = showTasks && (model.engine.status.isPaired || model.serverSync != nil || !tasks.isEmpty)
        let shown: MeetingFilter = switch filter {
        case .trash where !hasTrash: .all
        case .tasks where !hasTasks: .all
        case .overview where !showOverview: .all
        case .folder(let id) where !folders.contains(where: { $0.id == id }): .all
        default: filter
        }
        let meetings: [Meeting] = switch shown {
        case .tasks, .overview: []
        case .notes: model.store.meetings().filter(\.isNote)
        default: model.store.meetings(folder: shown.folderID, trashed: shown == .trash)
        }
        let filed = shown == .all || shown == .notes || shown == .overview ? folderMap(folders) : [:]
        let alone = !model.engine.status.isPaired
        let recordings = Dictionary(model.store.localRecordings().map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        // a List, not a stack: it gives every meeting the standard swipe to the Trash
        return List {
            Group {
                FolderFilter(folders: folders, hasTrash: hasTrash, hasTasks: hasTasks, hasOverview: showOverview, selected: shown) { picked in
                    withAnimation(.easeOut(duration: 0.18)) { filter = picked }
                }
                .padding(.top, 8)
                .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                if shown == .all || shown == .overview {
                    ChatHome(model.liveChat) { if RecordingController.active != nil { showRecord = true } }
                        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                }
                if shown == .tasks {
                    taskList(tasks)
                } else if shown == .overview {
                    upcoming(filed: filed, recordings: recordings)
                } else if meetings.isEmpty {
                    EmptyMeetings(inFolder: shown.folderID != nil, alone: alone, notes: shown == .notes).padding(.top, 72)
                        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                } else {
                    ForEach(days(meetings), id: \.label) { day in
                        Text(day.label)
                            .font(.caption.weight(.semibold))
                            .textCase(.uppercase)
                            .tracking(0.6)
                            .foregroundStyle(Theme.muted)
                            .padding(.top, 22).padding(.bottom, 2)
                            .accessibilityAddTraits(.isHeader)
                            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                        ForEach(day.meetings) { m in meetingRow(m, filed: filed, recordings: recordings) }
                    }
                }
            }
            .listRowSeparator(.hidden)
            .listRowBackground(Theme.bg)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 0)
        .onChange(of: shown) { _, value in filter = value }
        .scrollIndicators(.hidden)
        .background(Theme.bg)
        .refreshable {
            if shown == .overview { await model.phoneCalendar.refresh() }
            await model.engine.syncNow()
            _ = try? await model.syncServer()
        }
        .safeAreaBar(edge: .top) { header }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            recordButton
                .padding(.top, 16)
                .frame(maxWidth: .infinity)
                .background {
                    LinearGradient(stops: [.init(color: Theme.bg.opacity(0), location: 0),
                                           .init(color: Theme.bg, location: 0.4)],
                                   startPoint: .top, endPoint: .bottom)
                        .ignoresSafeArea(edges: .bottom)
                        .allowsHitTesting(false)
                }
        }
    }

    private func meetingRow(_ m: Meeting, filed: [String: [Folder]], recordings: [String: LocalRecording]) -> some View {
        // a button, not a NavigationLink: inside a List that would add a chevron the design has no room for
        Button { path.append(.meeting(m.id)) } label: {
            MeetingRow(meeting: m, folders: filed[m.id] ?? [], detail: PhoneDrafts.shared.homeDetail(for: m, recordings: recordings, model: model))
        }
        .buttonStyle(RowButtonStyle())
        .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            if m.trashedAt == nil {
                Button(role: .destructive) { trash(m.id) } label: { Label(S.trash, systemImage: "trash") }
            }
        }
    }

    @ViewBuilder private func upcoming(filed: [String: [Folder]], recordings: [String: LocalRecording]) -> some View {
        let calendar = model.phoneCalendar
        let today = Calendar.current.startOfDay(for: scheduleDate)
        let meetings = model.store.meetings().filter { !$0.isNote && $0.startedAt >= today }
        let schedule = UpcomingSchedule.build(meetings: meetings, events: calendar.events, now: scheduleDate)
        switch calendar.access {
        case .off:
            CalendarInvitation(blocked: false) { Task { await calendar.enable() } }
        case .denied:
            CalendarInvitation(blocked: true) { Permission.openSettings() }
        case .restricted:
            overviewEmpty(S.phoneCalendar + " · " + S.accessRestricted)
        case .on:
            EmptyView()
        }
        sectionHeader(S.today)
        if schedule.today.isEmpty { overviewEmpty(S.nothingToday) }
        upcomingRows(schedule.today, filed: filed, recordings: recordings)
        sectionHeader(S.upcoming)
        if schedule.later.isEmpty { overviewEmpty(S.nothingUpcoming) }
        ForEach(schedule.later) { day in
            sectionHeader(day.day.formatted(.dateTime.weekday(.wide).day().month(.wide).year()))
            upcomingRows(day.items, filed: filed, recordings: recordings)
        }
    }

    private func upcomingRows(_ items: [UpcomingItem], filed: [String: [Folder]], recordings: [String: LocalRecording]) -> some View {
        ForEach(items) { item in
            if let live = model.liveChat.liveMeeting(for: item) {
                ChatHome(model.liveChat, meeting: live) { if RecordingController.active != nil { showRecord = true } }
            }
            switch item {
            case .prepared(let meeting):
                meetingRow(meeting, filed: filed, recordings: recordings)
            case .calendar(let event):
                CalendarEventRow(title: event.title, start: event.startsAt)
            }
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.caption.weight(.semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(Theme.muted)
            .padding(.top, 22).padding(.bottom, 2)
            .accessibilityAddTraits(.isHeader)
            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
    }

    private func overviewEmpty(_ text: String) -> some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(Theme.muted)
            .padding(.vertical, 10)
            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
    }

    /// The open tasks, and (with a computer paired) a field to add one of the person's own: it goes to the computer's
    /// Inbox. The team server never gets a private task from this phone.
    @ViewBuilder private func taskList(_ tasks: [TaskItem]) -> some View {
        if model.engine.status.isPaired {
            TextField(S.addTask, text: $newTask)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .submitLabel(.done)
                .onSubmit(addTask)
                .padding(.horizontal, 14).padding(.vertical, 12)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.top, 14).padding(.bottom, 6)
                .accessibilityIdentifier("addTask")
                .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
        }
        if tasks.isEmpty {
            Text(S.noOpenTasks)
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
                .frame(maxWidth: .infinity)
                .padding(.top, 40)
                .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
        }
        ForEach(tasks) { t in
            TaskRow(task: t, meetingTitle: t.meetingId.flatMap { model.store.meeting($0) }.map { $0.title.isEmpty ? S.personalNotes : $0.title }) {
                send(.toggleTask(t.id, done: true))
            }
            .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
        }
    }

    private func addTask() {
        guard let op = Op.addTask(newTask) else { return }
        if send(op) { newTask = "" }
    }

    /// A tick or a new task: shown at once, and sent to the computer now or next time they connect.
    @discardableResult private func send(_ op: Op) -> Bool {
        do {
            if let queued = try withAnimation(.easeOut(duration: 0.18), { try model.send(op) }) { trashNotice = (UUID(), queued) }
            return true
        } catch {
            trashNotice = (UUID(), S.notSaved)
            return false
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack {
                    title.fixedSize()
                    Spacer(minLength: 8)
                    tools.fixedSize()
                }
                VStack(alignment: .leading, spacing: 0) { title; tools }
            }
            if model.engine.status.showsPill {
                StatusPill(status: model.engine.status) { showSettings = true }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 4)
        .background(Theme.bg)
    }

    private var title: some View {
        Text(S.meetings)
            .font(.largeTitle.weight(.semibold))
            .foregroundStyle(Theme.heading)
            .accessibilityAddTraits(.isHeader)
    }

    private var tools: some View {
        HStack(spacing: 0) {
            Button { path.append(.ask(nil)) } label: {
                Text(S.ask)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Theme.ink)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(Theme.card, in: Capsule())
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("ask")
            IconButton(symbol: "magnifyingglass", label: S.search) { path.append(.search) }
            IconButton(symbol: "gearshape", label: S.settings) { showSettings = true }
        }
    }

    private var recordButton: some View {
        Button {
            recordKind = filter == .notes ? "ideation" : nil
            showRecord = true
        } label: {
            // in Notes it says what it's for there: a thought, by voice
            Label(filter == .notes ? S.captureIdea : S.record, systemImage: filter == .notes ? "lightbulb" : "mic.fill")
        }
        .buttonStyle(PrimaryButtonStyle())
        .background {
            RecordRevealAnchor(available: path.isEmpty && !showSettings && !showConnect && !showRecord) {
                recordFocused = true
            }
        }
        .accessibilityFocused($recordFocused)
        .padding(.horizontal, 20)
        .accessibilityIdentifier("record")
        .padding(.bottom, 12)
    }

    /// every meeting's folders, from one read
    private func folderMap(_ folders: [Folder]) -> [String: [Folder]] {
        let byId = Dictionary(folders.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return model.store.memberships().mapValues { $0.compactMap { byId[$0] } }
    }

    private func days(_ meetings: [Meeting]) -> [(label: String, meetings: [Meeting])] {
        var out: [(label: String, meetings: [Meeting])] = []
        for m in meetings {
            let label = Format.day(m.startedAt)
            if out.last?.label == label { out[out.count - 1].meetings.append(m) } else { out.append((label, [m])) }
        }
        return out
    }

    /// the swipe: to the Trash like the note's menu does, with Undo (shake) and a word when it waits for the computer
    private func trash(_ id: String) {
        do { try model.send(Op(kind: .trash, meetingId: id)) } catch { trashNotice = (UUID(), S.notSaved); return }
        didTrash(id)
    }

    private func didTrash(_ id: String) {
        if model.waitsToSync(id) { trashNotice = (UUID(), S.changeQueued) }
        if let undoManager {
            model.registerTrashUndo(id, with: undoManager) { [notice = $trashNotice] text in
                notice.wrappedValue = (UUID(), text)
            }
        }
    }

    private func applyLaunch() {
        #if DEBUG
        let d = UserDefaults.standard
        if let id = d.string(forKey: "openMeeting"), path.isEmpty {
            path = [d.object(forKey: "openAtMs") != nil ? .transcript(id, d.integer(forKey: "openAtMs")) : .meeting(id)]
        }
        if d.string(forKey: "openSearch") != nil, path.isEmpty { path = [.search] }
        if d.object(forKey: "openAsk") != nil, path.count <= 1 { path.append(.ask(path.isEmpty ? nil : d.string(forKey: "openMeeting"))) }
        if d.bool(forKey: "openSettings") { showSettings = true }
        if d.bool(forKey: "openConnect") { showConnect = true }
        if d.bool(forKey: "openRecord") { showRecord = true }
        if let f = d.string(forKey: "openFolder") { filter = .folder(f) }
        if d.bool(forKey: "openTasks") { filter = .tasks }
        if d.bool(forKey: "openUpcoming") { filter = .overview }
        #endif
    }
}

struct IconButton: View {
    let symbol: String
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// The optional views on Home, switched in Settings › Display. Meetings and notes always show.
enum HomeSections {
    /// Upcoming (kept under its old key, so a choice made before stays)
    static let overview = "showOverview"
    static let tasks = "showTasks"
    static let folders = "showFolders"
}

extension Meeting {
    /// A thought captured by voice, not a meeting: the team server says ideation, or (where nobody says) no one else
    /// is on it and no call app recorded it.
    var isNote: Bool { noteKind == "ideation" || (noteKind == nil && attendees.isEmpty && app == nil) }
}

private enum MeetingFilter: Equatable {
    case all, folder(String), trash, tasks, overview, notes

    var folderID: String? {
        if case .folder(let id) = self { return id }
        return nil
    }
}

private struct FolderFilter: View {
    let folders: [Folder]
    let hasTrash: Bool
    let hasTasks: Bool
    let hasOverview: Bool
    let selected: MeetingFilter
    let pick: (MeetingFilter) -> Void

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                if hasOverview { chip(S.upcoming, id: .overview) }
                chip(S.allMeetings, id: .all)
                chip(S.notes, id: .notes)
                if hasTasks { chip(S.tasks, id: .tasks) }
                ForEach(folders) { chip($0.name, id: .folder($0.id)) }
                if hasTrash { chip(S.trash, id: .trash) }
            }
            .padding(.horizontal, 20)
        }
        .scrollIndicators(.hidden)
        .padding(.horizontal, -20)
    }

    private func chip(_ name: String, id: MeetingFilter) -> some View {
        let on = selected == id
        return Button { pick(id) } label: {
            Text(name)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(on ? Theme.accent : Theme.written)
            .padding(.horizontal, 13)
            .frame(minHeight: 32)
            .background(on ? Theme.accentSoft : Theme.card, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// One task: a ring to tick it (or untick it, where ticked ones show), its text, when it is due, its owner and which
/// meeting it came from.
struct TaskRow: View {
    let task: TaskItem
    let meetingTitle: String?
    let tick: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            Button(action: tick) {
                Image(systemName: task.done ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(task.done ? Theme.accent : task.priority == 1 ? Theme.priorityHigh : Theme.muted)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // the label says what a tap does: in a meeting the same button opens a ticked task again
            .accessibilityLabel(task.done ? S.markNotDone : S.markDone)
            .accessibilityAddTraits(task.done ? .isSelected : [])
            VStack(alignment: .leading, spacing: 3) {
                Text(task.text)
                    .font(.body)
                    .foregroundStyle(task.done ? Theme.muted : Theme.ink)
                    .strikethrough(task.done, color: Theme.muted)
                if detail != nil || owner != nil {
                    HStack(spacing: 8) {
                        if let detail {
                            Text(detail)
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)
                        }
                        if let owner {
                            HStack(spacing: 3) {
                                Image(systemName: "person").imageScale(.small).accessibilityHidden(true)
                                Text(owner).lineLimit(1)
                            }
                            .foregroundStyle(Theme.muted)
                            .padding(.horizontal, 6).padding(.vertical, 1)
                            .background(Theme.control, in: Capsule())
                        }
                    }
                    .font(.subheadline)
                }
            }
            .padding(.vertical, 10)
            Spacer(minLength: 0)
        }
        .padding(.trailing, 8)
    }

    private var owner: String? {
        task.owner.map { $0.trimmingCharacters(in: .whitespaces) }.flatMap { $0.isEmpty ? nil : $0 }
    }

    private var detail: String? {
        // the time only when the desktop set one: a date alone is due all day
        let due = task.dueAt.map { task.hasDueTime ? Format.day($0) + " " + Format.time($0) : Format.day($0) }
        let parts = [due, meetingTitle].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// desktop's empty library: a soft tile, a title and one line
struct EmptyMeetings: View {
    let inFolder: Bool
    var alone = false
    var notes = false
    @ScaledMetric(relativeTo: .title) private var tile: CGFloat = 64
    var body: some View {
        VStack(spacing: 0) {
            Image(systemName: inFolder ? "folder" : notes ? "lightbulb" : "doc.text")
                .font(.title.weight(.light))
                .foregroundStyle(Theme.written)
                .frame(width: tile, height: tile)
                .background(Theme.card, in: Circle())
                .accessibilityHidden(true)
                .padding(.bottom, 16)
            Text(inFolder ? S.emptyFolder : notes ? S.emptyNotes : S.emptyTitle)
                .font(.headline)
                .foregroundStyle(Theme.heading)
            if !inFolder {
                Text(notes ? S.emptyNotesBody : alone ? S.emptyBodyAlone : S.emptyBody)
                    .font(.subheadline)
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .padding(.top, 6)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
    }
}

/// Measures only the styled capsule, before HomeView adds its outer padding.
private struct RecordRevealAnchor: UIViewRepresentable {
    let available: Bool
    let focus: () -> Void
    func makeUIView(context: Context) -> RecordRevealTarget {
        let view = RecordRevealTarget()
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        return view
    }
    func updateUIView(_ view: RecordRevealTarget, context: Context) {
        view.available = available
        view.focus = focus
    }
}

final class RecordRevealTarget: UIView {
    var available = false
    var focus: () -> Void = {}

    static func find(in overlay: UIWindow) -> RecordRevealTarget? {
        func find(_ view: UIView) -> RecordRevealTarget? {
            if let target = view as? RecordRevealTarget, target.frame(in: overlay) != nil { return target }
            for child in view.subviews { if let target = find(child) { return target } }
            return nil
        }
        for window in overlay.windowScene?.windows ?? [] where window !== overlay && window.windowLevel == .normal && !window.isHidden {
            window.layoutIfNeeded()
            if let target = find(window) { return target }
        }
        return nil
    }

    func frame(in overlay: UIWindow) -> CGRect? {
        guard available, let window, window.windowScene === overlay.windowScene,
              window.rootViewController?.presentedViewController == nil else { return nil }
        var ancestor: UIView? = self
        while let view = ancestor {
            if view.isHidden || view.alpha <= 0.01 { return nil }
            ancestor = view.superview
        }
        let frame = convert(bounds, to: overlay)
        guard frame.width > 0, frame.height > 0, !frame.isInfinite, !frame.isNull,
              overlay.bounds.contains(frame) else { return nil }
        return frame
    }
}

private struct CalendarEventRow: View {
    let title: String
    let start: Date
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "calendar")
                .foregroundStyle(Theme.muted)
                .frame(width: 38, height: 38)
                .background(Theme.card, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(title.isEmpty ? S.untitled : title)
                    .font(.body.weight(.medium))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                Text(S.phoneCalendar)
                    .font(.subheadline)
                    .foregroundStyle(Theme.muted)
                if typeSize.isAccessibilitySize { time }
            }
            if !typeSize.isAccessibilitySize {
                Spacer(minLength: 4)
                time
            }
        }
        .padding(.vertical, 12)
        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
        .accessibilityElement(children: .combine)
    }

    private var time: some View {
        Text(Format.time(start))
            .font(.footnote.monospacedDigit())
            .foregroundStyle(Theme.muted)
            .fixedSize()
    }
}

private struct CalendarInvitation: View {
    let blocked: Bool
    let connect: () -> Void

    var body: some View {
        Button(action: connect) {
            HStack(spacing: 12) {
                Image(systemName: blocked ? "calendar" : "calendar.badge.plus")
                    .frame(width: 38, height: 38)
                    .background(Theme.card, in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(blocked ? S.openSettings : S.showCalendarEvents)
                        .font(.subheadline.weight(.semibold))
                    Text(blocked ? S.calendarAccessOff : S.onPhoneOnly)
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                }
            }
            .foregroundStyle(Theme.accent)
            .multilineTextAlignment(.leading)
            .padding(.top, 16)
            .padding(.bottom, 4)
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
    }
}
