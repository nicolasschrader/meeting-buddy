import Foundation
import Observation

/// What iOS says about reading the calendars.
public enum PhoneCalendarPermission: Sendable, Equatable { case notDetermined, fullAccess, writeOnly, denied, restricted }

/// What the calendar feature shows.
public enum PhoneCalendarAccess: Sendable, Equatable {
    /// not turned on in Meeting Buddy (the default)
    case off
    /// reading: the events are in `PhoneCalendar.events`
    case on
    /// turned on here, but iOS says no (denied, write-only, or taken back in Settings)
    case denied
    /// Screen Time or a work profile decides; the person can't change it
    case restricted
}

/// Where the events come from: EventKit in the app, a fake in tests and DEBUG fixtures.
public protocol PhoneCalendarSource: Sendable {
    func permission() -> PhoneCalendarPermission
    /// Shows the iOS prompt. True when full access was granted.
    func requestAccess() async -> Bool
    /// Timed occurrences (recurring ones expanded; all-day, cancelled and declined ones left out) overlapping start..<end.
    func events(from start: Date, to end: Date) async -> [PhoneCalendarEvent]
    /// Yields when the calendars change.
    func changes() -> AsyncStream<Void>
    /// The timed events around `now` with their invitees, for finding teammates of the recording that is starting.
    func occasions(around now: Date) async -> [LiveChatOccasion]
}

extension PhoneCalendarSource {
    public func occasions(around now: Date) async -> [LiveChatOccasion] { [] }
}

/// The iPhone's calendars for Upcoming, read only and only after the person turned it on. Events stay in memory.
@MainActor @Observable
public final class PhoneCalendar {
    public static let optInKey = "phoneCalendarOptIn"
    /// today and this many days after
    static let days = 30

    public private(set) var access: PhoneCalendarAccess = .off
    public private(set) var events: [PhoneCalendarEvent] = []

    @ObservationIgnored private let source: any PhoneCalendarSource
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var watching: Task<Void, Never>?
    /// bumped by each refresh and by disable(), so an older fetch that lands late is dropped
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var requestingAccess = false
    @ObservationIgnored var now: () -> Date = { .now }
    @ObservationIgnored var calendar = Calendar.autoupdatingCurrent

    public init(source: any PhoneCalendarSource, defaults: UserDefaults) {
        self.source = source
        self.defaults = defaults
        access = resolve()
    }

    #if canImport(EventKit)
    public convenience init() { self.init(source: EventKitCalendarSource(), defaults: .standard) }
    #endif

    /// The only call that can show the iOS prompt. Remembers that the person turned it on.
    public func enable() async {
        guard !requestingAccess else { return }
        defaults.set(true, forKey: Self.optInKey)
        if source.permission() == .notDetermined {
            requestingAccess = true
            _ = await source.requestAccess()
            requestingAccess = false
        }
        await refresh()
    }

    /// Forgets the opt-in and the events. The iOS permission itself stays; only Settings changes it.
    public func disable() {
        defaults.removeObject(forKey: Self.optInKey)
        generation += 1
        stopWatching()
        access = .off
        events = []
    }

    /// Checks the permission again (taken back: `.denied`, no events) and reads the calendars.
    public func refresh() async {
        guard !requestingAccess else { return }
        generation += 1
        let mine = generation
        access = resolve()
        guard access == .on else {
            stopWatching()
            events = []
            return
        }
        startWatching()
        let start = calendar.startOfDay(for: now())
        let end = calendar.date(byAdding: .day, value: Self.days + 1, to: start) ?? start
        let fetched = await source.events(from: start, to: end)
        guard mine == generation else { return }
        var seen = Set<String>()
        events = fetched.filter { $0.startsAt >= start && $0.startsAt < end && seen.insert($0.id).inserted }
            .sorted { ($0.startsAt, $0.id) < ($1.startsAt, $1.id) }
    }

    /// Read when a recording starts with the team chat on; nothing unless the person turned the calendar on. Not kept.
    public func occasions() async -> [LiveChatOccasion] {
        guard resolve() == .on else { return [] }
        return await source.occasions(around: now())
    }

    private func resolve() -> PhoneCalendarAccess {
        guard defaults.bool(forKey: Self.optInKey) else { return .off }
        switch source.permission() {
        case .fullAccess: return .on
        case .restricted: return .restricted
        case .denied, .writeOnly: return .denied
        case .notDetermined:
            // the permission was reset in Settings: ask again only when the person turns it on again
            defaults.removeObject(forKey: Self.optInKey)
            return .off
        }
    }

    private func startWatching() {
        guard watching == nil else { return }
        let changes = source.changes()
        watching = Task { [weak self] in
            for await _ in changes {
                guard let self, !Task.isCancelled else { return }
                await self.refresh()
            }
        }
    }

    private func stopWatching() {
        watching?.cancel()
        watching = nil
    }
}

#if canImport(EventKit)
import EventKit
import Synchronization

/// EventKit, read only: nothing is ever saved or removed.
final class EventKitCalendarSource: PhoneCalendarSource {
    /// replaced after access is granted: a store made before the grant can keep returning nothing
    private let store = Mutex(EKEventStore())

    func permission() -> PhoneCalendarPermission {
        switch EKEventStore.authorizationStatus(for: .event) {
        case .fullAccess: .fullAccess
        case .writeOnly: .writeOnly
        case .notDetermined: .notDetermined
        case .restricted: .restricted
        case .denied: .denied
        @unknown default: .denied
        }
    }

    func requestAccess() async -> Bool {
        let granted = (try? await EKEventStore().requestFullAccessToEvents()) ?? false
        if granted { store.withLock { $0 = EKEventStore() } }
        return granted
    }

    func events(from start: Date, to end: Date) async -> [PhoneCalendarEvent] {
        store.withLock { store in
            store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: nil)).compactMap { e in
                guard !e.isAllDay, e.status != .canceled,
                      e.attendees?.first(where: \.isCurrentUser)?.participantStatus != .declined else { return nil }
                // the same invitation in two accounts shares its external id, so it gets one id here
                let series = e.calendarItemExternalIdentifier ?? e.calendarItemIdentifier
                return PhoneCalendarEvent(id: "\(series)@\(Int(e.startDate.timeIntervalSince1970))", title: e.title ?? "",
                                          startsAt: e.startDate, endsAt: e.endDate)
            }
        }
    }

    func occasions(around now: Date) async -> [LiveChatOccasion] {
        store.withLock { store in
            let predicate = store.predicateForEvents(withStart: now, end: now.addingTimeInterval(LiveChatOccasion.early), calendars: nil)
            return store.events(matching: predicate).compactMap { e in
                guard !e.isAllDay, e.status != .canceled,
                      e.attendees?.first(where: \.isCurrentUser)?.participantStatus != .declined else { return nil }
                // a participant's address is only in its mailto: URL
                let emails = (e.attendees ?? []).compactMap { p in
                    p.url.scheme?.lowercased() == "mailto" ? URLComponents(url: p.url, resolvingAgainstBaseURL: false)?.path : nil
                }
                return LiveChatOccasion(title: e.title ?? "", startsAt: e.startDate, endsAt: e.endDate, inviteeEmails: emails)
            }
        }
    }

    func changes() -> AsyncStream<Void> {
        AsyncStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
            nonisolated(unsafe) let token = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: nil, queue: nil) { _ in
                continuation.yield()
            }
            continuation.onTermination = { _ in NotificationCenter.default.removeObserver(token) }
        }
    }
}
#endif
