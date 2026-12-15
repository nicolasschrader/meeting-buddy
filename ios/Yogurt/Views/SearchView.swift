import SwiftUI
import YogurtKit

struct SearchView: View {
    let open: (String) -> Void
    let ask: (String) -> Void
    @Environment(AppModel.self) private var model
    @State private var loaded: (revision: Int, catalog: SearchCatalog)?
    @State private var failed = false

    var body: some View {
        let revision = model.revision
        Group {
            if let loaded {
                SearchScreen(catalog: loaded.catalog, revision: loaded.revision, open: open, ask: ask)
            } else if failed {
                Text(S.storeFailed).foregroundStyle(Theme.muted)
            } else { ProgressView() }
        }
        .task(id: revision) {
            var domain: String?
            #if DEBUG
            if model.storeFolder == model.samples.folder { domain = SampleData.ownCompanyDomain }
            #endif
            do {
                let catalog = try await model.reader.searchCatalog(ownCompanyDomain: domain)
                if !Task.isCancelled { loaded = (revision, catalog); failed = false }
            } catch {
                if !Task.isCancelled { loaded = nil; failed = true }
            }
        }
    }
}

private struct SearchScreen: View {
    let catalog: SearchCatalog
    let revision: Int
    let open: (String) -> Void
    let ask: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var query = MeetingSearch()
    @State private var submitted = false
    @State private var sheet: SearchFilter?
    @State private var opened = false
    @FocusState private var focused: Bool
    private struct Request: Hashable { let query: MeetingSearch; let revision: Int }
    private var request: Request { Request(query: query, revision: revision) }
    @State private var titleMatches: (request: Request, titles: [Meeting]?)?

    var body: some View {
        GeometryReader { bounds in searchBody(width: bounds.size.width) }
            .background(Theme.bg)
            .tint(Theme.accent)
            .navigationBarTitleDisplayMode(.inline)
            .onChange(of: focused) { _, editing in if editing { submitted = false } }
            .onAppear(perform: launch)
            .sheet(item: $sheet) { filter in
                SearchFilterSheet(filter: filter, catalog: catalog, query: query) { next in
                    query = next
                    submit()
                }
            }
    }

    private var text: Binding<String> {
        Binding(get: { query.text }, set: { value in
            guard query.text != value else { return }
            query.text = value
            submitted = false
        })
    }

    private func searchBody(width: CGFloat) -> some View {
        let request = self.request
        return VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted).accessibilityHidden(true)
                    let stacked = typeSize.isAccessibilitySize || query.tokens.count > 1 || width < 360
                    let arrangement = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
                                              : AnyLayout(HStackLayout(spacing: 5))
                    arrangement {
                        if query.tokens.count == 1, let token = query.tokens.first {
                            tokenButton(token).layoutPriority(1)
                        } else if !query.tokens.isEmpty {
                            ScrollView(.horizontal) {
                                HStack(spacing: 4) {
                                    ForEach(query.tokens) { token in tokenButton(token) }
                                }
                            }
                            .scrollIndicators(.hidden)
                        }
                        TextField(query.tokens.isEmpty ? S.searchPrompt : S.keywords, text: text)
                            .focused($focused)
                            .submitLabel(.search)
                            .onSubmit(submit)
                            .frame(minWidth: 68, minHeight: 44)
                            .accessibilityLabel(S.searchPrompt)
                    }
                    if !query.text.isEmpty {
                        Button { text.wrappedValue = ""; focused = true } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted)
                                .frame(width: 44, height: 44)
                        }
                        .accessibilityLabel(S.clearSearch)
                    }
                }
                .padding(.leading, 12).padding(.trailing, query.text.isEmpty ? 10 : 2)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 22))
                IconButton(symbol: "xmark", label: S.cancel) { dismiss() }
                    .background(Theme.card, in: Circle())
            }
            .padding(.horizontal, 16).padding(.vertical, 6)
            if submitted {
                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        ForEach(SearchFilter.allCases) { filter in
                            Button { sheet = filter } label: {
                                HStack(spacing: 5) {
                                    Text(filter.chip(query))
                                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                                }
                                .font(.footnote.weight(.medium))
                                .padding(.horizontal, 11).padding(.vertical, 6)
                                .foregroundStyle(filter.active(query) ? Theme.accent : Theme.ink)
                                .background(filter.active(query) ? Theme.accentSoft : Theme.card, in: Capsule())
                                .frame(minHeight: 44)
                            }
                            .accessibilityLabel(filter.label)
                            .accessibilityValue(filter.chip(query))
                            .accessibilityAddTraits(filter.active(query) ? .isSelected : [])
                        }
                    }.padding(.horizontal, 16)
                }.scrollIndicators(.hidden)
            }
            Divider()
            if submitted { SearchResultsView(query: query, hasMeetings: catalog.hasMeetings, open: open).id(request) }
            else {
                List { suggestions }
                    .task(id: request) {
                        guard !request.query.words.isEmpty else { return }
                        do {
                            let titles = try await model.reader.titles(request.query)
                            if !Task.isCancelled { titleMatches = (request, titles) }
                        } catch {
                            if !Task.isCancelled { titleMatches = (request, nil) }
                        }
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                    .background(Theme.bg)
                    .scrollDismissesKeyboard(.interactively)
            }
        }
        .buttonStyle(.plain)
        .toolbar(.hidden, for: .navigationBar)
    }

    private func tokenButton(_ token: SearchEntity) -> some View {
        Button { query.tokens.removeAll { $0.id == token.id } } label: {
            HStack(spacing: 4) {
                Text(token.chip).font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.tail)
                Image(systemName: "xmark").font(.caption2.weight(.semibold)).fixedSize()
            }
            .padding(.horizontal, 8).padding(.vertical, 4)
            .foregroundStyle(Theme.accent)
            .background(Theme.accentSoft, in: Capsule())
            .frame(minHeight: 44)
        }
        .accessibilityLabel(S.removeToken(token.chip))
    }

    @ViewBuilder private var suggestions: some View {
        let words = query.words
        if query.isQuestion { askRow }
        if !words.isEmpty {
            Button(action: submit) {
                let filtered = !query.tokens.isEmpty || query.period != .any || query.scope != .all
                suggestion(filtered ? S.searchThese(words) : S.searchAll(words), symbol: "magnifyingglass")
            }
        }
        ForEach(SearchEntity.Kind.allCases, id: \.self) { kind in
            let matches = catalog.choices(kind, matching: words, excluding: query.tokens, limit: words.isEmpty ? 3 : 6)
            if !matches.isEmpty {
                Section(kind.heading) {
                    ForEach(matches) { entity in
                        Button { pick(entity) } label: {
                            let showKey = kind == .company || (kind == .person && catalog.showsAddress(entity))
                            suggestion(entity.name, symbol: kind.symbol, subtitle: showKey ? entity.key : nil,
                                       detail: S.meetingCount(entity.count))
                        }
                    }
                }
            }
        }
        if !words.isEmpty, let titleMatches, titleMatches.request == request {
            if let titles = titleMatches.titles {
                if !titles.isEmpty {
                    Section(S.meetings) {
                        ForEach(titles) { meeting in
                            Button { open(meeting.id) } label: {
                                suggestion(meeting.title, symbol: "doc.text", detail: Format.day(meeting.startedAt))
                            }
                        }
                    }
                }
            } else { Text(S.storeFailed).foregroundStyle(Theme.muted) }
        }
        if !words.isEmpty && !query.isQuestion { askRow }
        if words.isEmpty && (!catalog.hasMeetings || catalog.isEmpty) {
            Text(catalog.hasMeetings ? S.searchHint : S.emptyTitle).foregroundStyle(Theme.muted)
        }
    }

    private var askRow: some View {
        Button { ask(query.words) } label: { suggestion(S.askBuddy, symbol: "text.bubble") }
    }

    private func suggestion(_ title: String, symbol: String, subtitle: String? = nil, detail: String? = nil) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.body).foregroundStyle(Theme.muted)
                .frame(width: 22).accessibilityHidden(true)
            let arrangement = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                                                          : AnyLayout(HStackLayout(spacing: 4))
            arrangement {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.body).foregroundStyle(Theme.ink).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    if let subtitle {
                        Text(subtitle).font(.footnote).foregroundStyle(Theme.muted).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    }
                }
                .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                if let detail {
                    Text(detail).font(.footnote).foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.trailing).layoutPriority(1)
                }
            }
        }
        .frame(minHeight: 40).contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func submit() { submitted = true; focused = false }

    private func pick(_ entity: SearchEntity) {
        query.toggle(entity)
        query.text = ""
        submit()
    }

    private func launch() {
        guard !opened else { return }
        opened = true
        #if DEBUG
        let defaults = UserDefaults.standard
        if let text = defaults.string(forKey: "openSearch") {
            query.text = text
            let state = defaults.bool(forKey: "sample") ? defaults.string(forKey: "searchState") : nil
            if state == "filtered" {
                if let key = defaults.string(forKey: "searchPerson"),
                   let person = catalog.choices(.person, matching: key).first(where: { $0.key == key }) {
                    query.toggle(person)
                }
                query.period = .week
            }
            sheet = SearchFilter.allCases.first { "sheet-" + $0.rawValue == state }
            submitted = state != "typing" && (!query.words.isEmpty || state != nil)
        }
        #endif
        focused = !submitted
    }
}

extension SearchEntity.Kind {
    var heading: String {
        switch self { case .person: S.people; case .company: S.companies; case .folder: S.folders }
    }
    var symbol: String {
        switch self { case .person: "person"; case .company: "building.2"; case .folder: "folder" }
    }
}

private extension SearchEntity {
    var chip: String { kind == .person ? S.withPerson(name) : name }
}
