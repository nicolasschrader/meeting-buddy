import AuthenticationServices
import SwiftUI
import YogurtKit

/// The computer (or connecting one), the permissions, the Face ID lock, and how much the phone keeps.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @AppStorage("lockWithFaceID") private var lockWithFaceID = false
    @AppStorage(RecordingActivityState.transcriptSetting) private var showLockTranscript = true
    /// empty: the iPhone's language
    @AppStorage(SpokenLanguage.defaultsKey) private var spoken = ""
    @State private var confirmUnpair = false
    @State private var syncing = false
    @State private var connecting = false
    @State private var space: Int64?
    @State private var access: [Permission: Permission.Access] = [:]
    @State private var lockAvailable = LockController.available
    @State private var teamServer: ServerAccountState?
    @AppStorage(HomeSections.overview) private var showOverview = true
    @AppStorage(HomeSections.tasks) private var showTasks = true
    @AppStorage(HomeSections.folders) private var showFolders = true
    @ScaledMetric(relativeTo: .body) private var iconWidth: CGFloat = 24

    var body: some View {
        let revision = model.revision
        let status = model.engine.status
        let name = status.computerName
        NavigationStack {
            List {
                computer(status, name: name)
                teamServerRow
                ChatBetaSection(model.liveChat).tint(Theme.accent).listRowBackground(Theme.card)
                display
                if model.phoneCalendar.access != .off {
                    Section {
                        Button { model.phoneCalendar.disable() } label: {
                            rowLabel(S.disconnect, icon: "calendar.badge.minus", color: Theme.accent)
                        }
                        .accessibilityIdentifier("settings-disconnect-calendar")
                    } header: { sectionTitle(S.phoneCalendar) }
                    .listRowBackground(Theme.card)
                }
                spokenLanguage
                permissions
                Section {
                    Toggle(isOn: $showLockTranscript) {
                        rowLabel(String(localized: "Show transcript on the Lock Screen"), icon: "text.bubble")
                    }
                    .tint(Theme.accent)
                    .accessibilityIdentifier("settings-lock-screen-transcript")
                    .onChange(of: showLockTranscript) { _, _ in
                        Task { await RecordingController.active?.refreshActivity() }
                    }
                    Toggle(isOn: $lockWithFaceID) { rowLabel(S.faceIDLock, icon: "faceid") }
                        .tint(Theme.accent)
                        .disabled(!lockAvailable)
                } header: { sectionTitle(S.privacy) } footer: {
                    Text((lockAvailable ? S.faceIDFooter : S.faceIDNeedsPasscode) + " " + S.privacyNote)
                }
                .listRowBackground(Theme.bg)
                Section {
                    LabeledContent(S.meetingsOnPhone, value: "\(model.store.meetings().count)")
                    LabeledContent(S.spaceUsed, value: space.map(Format.bytes) ?? "–")
                } header: { sectionTitle(S.storage) }
                .listRowBackground(Theme.bg)
                .listRowSeparator(.hidden)
                #if DEBUG
                if model.preview.showingSamples {
                    Section { Text(S.sampleOn).font(.footnote).foregroundStyle(Theme.muted) }
                        .listRowBackground(Theme.card)
                }
                #endif
                attribution
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(20)
            .environment(\.defaultMinListRowHeight, 50)
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .tint(Theme.accent)
            .navigationTitle(S.settings)
            .toolbar(.hidden, for: .navigationBar)
            .safeAreaInset(edge: .top, spacing: 0) { SheetHeader(title: S.settings) }
            .confirmationDialog(name.map(S.unpairTitle) ?? S.unpairTitleNoName, isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button(S.unpair, role: .destructive) { model.engine.unpair(); AskSession.shared.clear(); dismiss() }
                Button(S.cancel, role: .cancel) {}
            } message: {
                let unsent = model.store.unsentEdits()
                Text(unsent > 0 ? S.unpairBody + "\n\n" + S.unpairUnsent(unsent) : S.unpairBody)
            }
            .sheet(isPresented: $connecting) { ConnectSheet() }
        }
        // the folder walk reads every file's size, so it runs off the main thread
        .task(id: revision) {
            let folder = model.storeFolder
            space = await Task.detached(priority: .utility) { Library.spaceUsed(in: folder) }.value
        }
        .onAppear(perform: recheck)
        .onChange(of: phase) { _, now in if now == .active { recheck() } }
    }

    @ViewBuilder private func computer(_ status: ConnectionStatus, name: String?) -> some View {
        Section {
            HStack(spacing: 12) {
                Image(systemName: status == .notPaired ? "iphone" : "laptopcomputer")
                    .font(.body)
                    .foregroundStyle(Theme.written)
                    .frame(width: iconWidth)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    if status == .notPaired {
                        Text(S.onPhoneOnly).font(.body.weight(.medium)).foregroundStyle(Theme.ink)
                    } else {
                        Text(name ?? S.computer).font(.headline).foregroundStyle(Theme.ink)
                        TimelineView(.periodic(from: .now, by: 60)) { context in
                            Text(status.label(now: context.date))
                                .font(.footnote)
                                .foregroundStyle(isError(status) ? Theme.danger : Theme.muted)
                        }
                    }
                }
            }
            .padding(.vertical, 6)
            if status == .notPaired {
                Button { connecting = true } label: {
                    rowLabel(S.connectComputer, icon: "link", color: Theme.accent)
                }
                    .accessibilityIdentifier("settings-connect")
            } else {
                Button {
                    syncing = true
                    Task { await model.engine.syncNow(); syncing = false }
                } label: {
                    HStack {
                        rowLabel(S.syncNow, icon: "arrow.triangle.2.circlepath", color: Theme.accent)
                        Spacer()
                        if syncing { ProgressView().controlSize(.small) }
                    }
                }
                .disabled(syncing)
                Button(role: .destructive) { confirmUnpair = true } label: {
                    rowLabel(S.unpair, icon: "minus.circle", color: Theme.danger, iconColor: Theme.danger)
                }
            }
        } header: { sectionTitle(S.computer) } footer: {
            if status == .notPaired { Text(S.connectFooter) }
        }
        .listRowBackground(Theme.card)
        .listRowSeparator(.hidden)
    }

    /// The optional team server, on a page of its own: the computer sync above works the same without it.
    private var teamServerRow: some View {
        Section {
            NavigationLink { TeamServerView() } label: {
                HStack(spacing: 12) {
                    rowLabel(S.teamServer, icon: "server.rack")
                    Spacer()
                    Text(teamServer.map { $0.orgName ?? $0.baseURL.host() ?? "" } ?? S.accessOff)
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
            }
            .accessibilityIdentifier("settings-team-server")
        }
        .listRowBackground(Theme.card)
        // again on the way back from the team server page
        .onAppear { teamServer = ServerAccountKeychain().load() }
    }

    /// Which views Home shows besides meetings and notes: Upcoming, Tasks and Folders, on until turned off.
    private var display: some View {
        Section {
            Toggle(isOn: $showOverview) { rowLabel(S.showUpcoming, icon: "calendar") }
                .accessibilityIdentifier("settings-show-overview")
            Toggle(isOn: $showTasks) { rowLabel(S.showTasks, icon: "checklist") }
                .accessibilityIdentifier("settings-show-tasks")
            Toggle(isOn: $showFolders) { rowLabel(S.showFolders, icon: "folder") }
                .accessibilityIdentifier("settings-show-folders")
        } header: { sectionTitle(S.display) } footer: { Text(S.displayFooter) }
        .tint(Theme.accent)
        .listRowBackground(Theme.card)
    }

    /// Where the app comes from: it's open source under the MIT licence, built on Yogurt by Frigade.
    private var attribution: some View {
        Section {
            VStack(spacing: 6) {
                Image("LaunchMark").renderingMode(.template).resizable().scaledToFit()
                    .frame(height: 20)
                    .foregroundStyle(Theme.accent)
                    .padding(.bottom, 4)
                    .accessibilityHidden(true)
                Text(verbatim: S.attribution).font(.footnote)
                Text(verbatim: S.copyright).font(.caption)
            }
            .foregroundStyle(Theme.muted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("settings-attribution")
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(title)
            .font(.caption.weight(.semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(Theme.muted)
    }

    private func rowLabel(_ title: String, icon: String, color: Color = Theme.ink, iconColor: Color = Theme.muted) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .foregroundStyle(iconColor)
                .frame(width: iconWidth)
                .accessibilityHidden(true)
            Text(title).foregroundStyle(color)
        }
    }

    private var spokenLanguage: some View {
        let value = Spoken.selectionName(spoken)
        return Section {
            NavigationLink {
                SpokenLanguageList(selection: $spoken)
                    .navigationTitle(S.spokenLanguage)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar(.visible, for: .navigationBar)
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "waveform.and.mic")
                        .foregroundStyle(Theme.muted)
                        .frame(width: iconWidth)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(S.spokenLanguage).foregroundStyle(Theme.ink)
                        Text(value)
                            .font(.subheadline)
                            .foregroundStyle(Theme.muted)
                    }
                    .lineLimit(nil)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, 4)
                }
            }
            .accessibilityLabel(S.spokenLanguage)
            .accessibilityValue(value)
            .accessibilityIdentifier("settings-spoken-language")
        } footer: { Text(S.spokenFooter) }
        .listRowBackground(Theme.card)
    }

    private var permissions: some View {
        Section {
            ForEach(Permission.allCases, id: \.self) { p in
                let a = access[p] ?? p.access
                HStack(spacing: 12) {
                    rowLabel(p.name, icon: p.symbol)
                    Spacer()
                    switch a {
                    case .on:
                        Text(S.accessOn).foregroundStyle(Theme.muted)
                    case .off:
                        Button(S.openSettings) { Permission.openSettings() }.foregroundStyle(Theme.accent)
                    case .restricted:
                        Text(S.accessRestricted).foregroundStyle(Theme.muted)
                    case .notAsked:
                        Button(S.allow) { Task { _ = await p.request(); recheck() } }.foregroundStyle(Theme.accent)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(a == .on ? S.accessOn : a == .off ? S.accessOff : a == .restricted ? S.accessRestricted : S.accessNotAsked)
            }
        } header: { sectionTitle(S.permissions) } footer: { Text(S.permissionsFooter) }
        .listRowBackground(Theme.bg)
        .listRowSeparator(.hidden)
    }

    /// Permissions and the passcode can change in the Settings app while Meeting Buddy is open.
    private func recheck() {
        access = Dictionary(uniqueKeysWithValues: Permission.allCases.map { ($0, $0.access) })
        lockAvailable = LockController.available
        // the passcode was removed: the lock can't work, so the switch says so instead of showing On
        if !lockAvailable { lockWithFaceID = false }
    }

    private func isError(_ s: ConnectionStatus) -> Bool { if case .error = s { true } else { false } }
}

/// Sign in to a self-hosted Meeting Buddy server, pick a team, and sync with it. It sits beside the computer sync
/// (Bonjour on this Wi-Fi), which keeps working without it.
struct TeamServerView: View {
    private static let keychain = ServerAccountKeychain()
    private static let transport = URLSessionServerTransport.cookieless()
    @Environment(AppModel.self) private var model
    @AppStorage("teamServerAddress") private var address = ""
    @State private var account = TeamServerView.keychain.load()
    @State private var email = ""
    @State private var password = ""
    @State private var token = ""
    @State private var info: ServerInfo?
    @State private var orgs: [ServerOrg] = []
    @State private var message: String?
    @State private var failed = false
    @State private var busy = false
    @State private var web = WebSignIn()
    @State private var confirmDisconnect = false
    @State private var pendingTeam: ServerOrg?

    var body: some View {
        List {
            Section {
                TextField(S.serverAddress, text: $address, prompt: Text(verbatim: "http://192.168.178.120:8787"))
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(account != nil)
                    .accessibilityIdentifier("team-server-address")
                Button(S.checkServer) { run { try await check() } }
                    .disabled(busy || address.isEmpty)
                if let info {
                    Text(verbatim: "\(info.app) \(info.version)").font(.footnote).foregroundStyle(Theme.muted)
                }
            } header: { header(S.serverAddress) } footer: { Text(S.teamServerFooter) }
            .listRowBackground(Theme.card)
            if let account { signedIn(account) } else { signIn }
            if let message {
                Section {
                    Text(message).font(.footnote).foregroundStyle(failed ? Theme.danger : Theme.muted)
                        .accessibilityIdentifier("team-server-message")
                }
                .listRowBackground(Theme.card)
            }
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(20)
        .environment(\.defaultMinListRowHeight, 50)
        .scrollContentBackground(.hidden)
        .background(Theme.bg)
        .tint(Theme.accent)
        .navigationTitle(S.teamServer)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .task {
            if let account { try? await loadOrgs(account) }
            // quietly, so a server that offers Google shows its button right away
            else if info == nil, let url = ServerAddress.parse(address) {
                info = try? await ServerSyncClient.fetchServerInfo(baseURL: url, transport: Self.transport)
            }
        }
        .onChange(of: address) { _, _ in info = nil }
    }

    @ViewBuilder private var signIn: some View {
        if !address.isEmpty {
            Section {
                if info?.auth.providers.contains("google") == true {
                    Button { run { try await browserSignIn(provider: "google") } } label: {
                        Text(S.continueWithGoogle).font(.body.weight(.semibold)).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(busy)
                    .accessibilityIdentifier("team-server-google")
                }
                if info?.auth.pkce != false {
                    Button { run { try await browserSignIn(provider: nil) } } label: {
                        Label(S.signInInBrowser, systemImage: "safari")
                    }
                    .disabled(busy)
                    .accessibilityIdentifier("team-server-browser")
                }
            } header: { header(S.signIn) }
            .listRowBackground(Theme.card)
        }
        Section {
            TextField(S.email, text: $email)
                .keyboardType(.emailAddress)
                .textContentType(.username)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            SecureField(S.password, text: $password).textContentType(.password)
            Button(S.signIn) { run { try await signIn(create: false) } }
                .disabled(busy || address.isEmpty || email.isEmpty || password.isEmpty)
            Button(S.createAccount) { run { try await signIn(create: true) } }
                .disabled(busy || address.isEmpty || email.isEmpty || password.isEmpty)
        } header: { header(address.isEmpty ? S.signIn : S.signInWithEmail) }
        .listRowBackground(Theme.card)
        Section {
            SecureField(S.sessionToken, text: $token)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button(S.connect) {
                run {
                    try await connect(try baseURL(), token: token.trimmingCharacters(in: .whitespacesAndNewlines), email: nil)
                    token = ""
                }
            }
            .disabled(busy || address.isEmpty || token.isEmpty)
        } header: { header(S.sessionToken) }
        .listRowBackground(Theme.card)
    }

    @ViewBuilder private func signedIn(_ account: ServerAccountState) -> some View {
        Section {
            if let email = account.email { Text(S.signedInAs(email)).foregroundStyle(Theme.ink) }
            if !orgs.isEmpty {
                Picker(S.team, selection: Binding(get: { account.orgId }, set: pick)) {
                    ForEach(orgs) { Text(verbatim: $0.name).tag(Optional($0.id)) }
                }
                .alert(item: $pendingTeam) { team in
                    Alert(
                        title: Text(String(localized: "End chat for everyone?")),
                        message: Text(S.team + ": " + team.name + "\n\n" + String(localized: "The recording may stop and be saved as a meeting.")),
                        primaryButton: .destructive(Text(String(localized: "Switch team"))) { selectTeam(team) },
                        secondaryButton: .cancel(Text(S.cancel))
                    )
                }
            } else if let name = account.orgName {
                LabeledContent(S.team, value: name)
            } else {
                Text(S.noTeam).font(.footnote).foregroundStyle(Theme.muted)
            }
            Button { run { try await syncNow() } } label: {
                HStack {
                    Text(S.syncNow)
                    Spacer()
                    if busy { ProgressView().controlSize(.small) }
                }
            }
            .disabled(busy || account.orgId == nil)
            .accessibilityIdentifier("team-server-sync")
            Button(S.disconnect, role: .destructive) {
                if model.liveChat.needsHostExitConfirmation { confirmDisconnect = true }
                else { disconnect() }
            }
            .confirmationDialog(String(localized: "End chat for everyone?"), isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button(S.disconnect, role: .destructive, action: disconnect)
            } message: {
                Text(String(localized: "The recording may stop and be saved as a meeting."))
            }
        } header: { header(S.teamServer) }
        .listRowBackground(Theme.card)
    }

    private func header(_ title: String) -> some View {
        Text(title).font(.caption.weight(.semibold)).textCase(.uppercase).tracking(0.6).foregroundStyle(Theme.muted)
    }

    // MARK: Actions

    private func run(_ op: @escaping @MainActor () async throws -> Void) {
        busy = true
        message = nil
        Task {
            do { try await op() } catch { show(error) }
            busy = false
        }
    }

    private func baseURL() throws -> URL {
        guard let url = ServerAddress.parse(address) else { throw TeamServerFailure.address }
        return url
    }

    private func check() async throws {
        info = try await ServerSyncClient.fetchServerInfo(baseURL: try baseURL(), transport: Self.transport)
    }

    private func signIn(create: Bool) async throws {
        let url = try baseURL()
        // a wrong address says so before a password goes anywhere
        info = try await ServerSyncClient.fetchServerInfo(baseURL: url, transport: Self.transport)
        let token = create
            ? try await ServerAccount.signUp(baseURL: url, email: email, password: password, transport: Self.transport)
            : try await ServerAccount.signIn(baseURL: url, email: email, password: password, transport: Self.transport)
        password = ""
        try await connect(url, token: token, email: email)
    }

    /// Google or the server's own sign-in page in a browser sheet, then the code it hands back for a session.
    private func browserSignIn(provider: String?) async throws {
        let url = try baseURL()
        if info == nil { info = try await ServerSyncClient.fetchServerInfo(baseURL: url, transport: Self.transport) }
        guard info?.auth.pkce == true else { throw TeamServerFailure.noBrowserSignIn }
        let pkce = ServerPkce()
        let callback: URL
        do {
            callback = try await web.start(pkce.authorizeURL(baseURL: url, provider: provider))
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
            return
        }
        let code = try ServerPkce.parseCallbackURL(callback, expectedState: pkce.state)
        let grant = try await ServerAccount.exchangePkceCode(baseURL: url, code: code, verifier: pkce.verifier, transport: Self.transport)
        var state = ServerAccountState(baseURL: url, accessToken: grant.token, email: grant.email)
        if grant.orgs.count == 1 { state.orgId = grant.orgs[0].id; state.orgName = grant.orgs[0].name }
        try Self.keychain.save(state)
        orgs = grant.orgs
        account = state
        model.reloadServerAccount()
    }

    private func connect(_ url: URL, token: String, email: String?) async throws {
        let found = try await ServerAccount.orgs(baseURL: url, token: token, transport: Self.transport)
        var state = ServerAccountState(baseURL: url, accessToken: token, email: email)
        if found.count == 1 { state.orgId = found[0].id; state.orgName = found[0].name }
        try Self.keychain.save(state)
        orgs = found
        account = state
        model.reloadServerAccount()
    }

    private func loadOrgs(_ account: ServerAccountState) async throws {
        orgs = try await ServerAccount.orgs(baseURL: account.baseURL, token: account.accessToken, transport: Self.transport)
    }

    private func pick(_ orgId: String?) {
        guard let account, let org = orgs.first(where: { $0.id == orgId }), org.id != account.orgId else { return }
        if account.orgId != nil && model.liveChat.needsHostExitConfirmation {
            pendingTeam = org
        } else {
            selectTeam(org)
        }
    }

    private func selectTeam(_ org: ServerOrg) {
        guard var state = account, orgs.contains(org), org.id != state.orgId else { return }
        let switching = state.orgId != nil
        state.orgId = org.id
        state.orgName = org.name
        do { try Self.keychain.save(state) } catch { show(error); return }
        account = state
        Task {
            // another team's meetings and unsent edits don't belong to this one
            if switching { await model.forgetServer() }
            model.reloadServerAccount()
        }
    }

    /// Sends edits made here, then merges what the server has into the meetings on this iPhone.
    private func syncNow() async throws {
        model.reloadServerAccount()
        guard let report = try await model.syncServer() else { return }
        failed = false
        message = S.serverSynced(report.sent, report.received)
    }

    private func disconnect() {
        Self.keychain.delete()
        account = nil
        orgs = []
        message = nil
        // unsent changes and the team's meetings belong to this account's team, not to whichever one comes next
        Task { await model.forgetServer() }
    }

    private func show(_ error: Error) {
        failed = true
        message = Self.text(for: error)
    }

    private static func text(for error: Error) -> String {
        if let error = error as? TeamServerFailure { return error == .address ? S.serverAddressInvalid : S.noBrowserSignIn }
        guard let error = error as? ServerSyncError else { return S.serverFailed(String(describing: type(of: error))) }
        switch error {
        case .network: return S.serverUnreachable
        case .notAMeetingBuddyServer, .invalidResponse: return S.notAServer
        case .http(401, "INVALID_EMAIL_OR_PASSWORD"): return S.wrongPassword
        case .http(401, _): return S.signInEnded
        case .http(let status, let code): return S.serverFailed(code ?? "HTTP \(status)")
        case .pushInterrupted(_, let cause): return text(for: cause)
        }
    }
}

private enum TeamServerFailure: Error { case address, noBrowserSignIn }

/// Shows a sign-in page in a browser sheet and hands back the `yogurt://auth-callback` URL the server redirects to.
/// Ephemeral, like the cookieless transport: a Safari cookie would sign the next person back in after Disconnect.
@MainActor final class WebSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private var waiting: CheckedContinuation<URL, Error>?

    func start(_ url: URL) async throws -> URL {
        session?.cancel()
        return try await withCheckedThrowingContinuation { continuation in
            waiting = continuation
            // the framework may call this off the main thread: hop over, and resume exactly once there
            let session = ASWebAuthenticationSession(url: url, callback: .customScheme("yogurt")) { @Sendable callback, error in
                Task { @MainActor in self.finish(callback, error) }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = true
            self.session = session
            if !session.start() { finish(nil, ASWebAuthenticationSessionError(.presentationContextInvalid)) }
        }
    }

    private func finish(_ callback: URL?, _ error: Error?) {
        guard let waiting else { return }
        self.waiting = nil
        session = nil
        if let callback { waiting.resume(returning: callback) } else { waiting.resume(throwing: error ?? CancellationError()) }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        // a button in this app was just tapped, so it has a scene
        return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor(windowScene: scenes[0])
    }
}
