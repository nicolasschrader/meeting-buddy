import Foundation
import Testing
@testable import YogurtKit

// The iPhone's calendar in Home's Upcoming: read only after the person turns it on, folded in with the prepared
// meetings without showing one twice. All events here are made up.

/// Berlin, so day edges are not UTC's
private let berlin: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "Europe/Berlin")!
    return c
}()

private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
    berlin.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
}

private func meeting(_ id: String, _ title: String, _ start: Date) -> Meeting {
    Meeting(id: id, title: title, startedAt: start, endedAt: nil, attendees: [Attendee(name: nil, email: "a@example.com")],
            app: nil, trashedAt: nil, language: nil)
}

private func event(_ id: String, _ title: String, _ start: Date, minutes: Double = 30) -> PhoneCalendarEvent {
    PhoneCalendarEvent(id: id, title: title, startsAt: start, endsAt: start.addingTimeInterval(minutes * 60))
}

private extension UpcomingItem {
    var label: String {
        switch self {
        case .prepared(let m): "m:\(m.title)"
        case .calendar(let e): "c:\(e.title)"
        }
    }
}

@Suite struct UpcomingScheduleTests {
    let now = at(21, 9)

    @Test func aPreparedMeetingHidesItsCalendarEventAndStaysTappable() {
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "Weekly Sync", at(21, 10))],
                                       events: [event("e1@1", "weekly  sync ", at(21, 10, 2))], now: now, calendar: berlin)
        #expect(s.today.map(\.label) == ["m:Weekly Sync"])
        guard case .prepared(let m) = s.today.first else { Issue.record("not the prepared record"); return }
        #expect(m.id == "m1")
    }

    @Test func eventsAtTheSameTimeWithDifferentTitlesAreAllShown() {
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "Design review", at(21, 14))],
                                       events: [event("e1@1", "Design review", at(21, 14)), event("e2@1", "Dentist", at(21, 14)),
                                                event("e3@1", "Board call", at(21, 14))],
                                       now: now, calendar: berlin)
        #expect(s.today.map(\.label) == ["m:Design review", "c:Dentist", "c:Board call"])
    }

    @Test func twoPreparedMeetingsWithTheSameTitleAndTimeEachKeepTheirRowAndHideOneEventEach() {
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "Standup", at(21, 11)), meeting("m2", "Standup", at(21, 11))],
                                       events: [event("e1@1", "Standup", at(21, 11)), event("e2@1", "Standup", at(21, 11)),
                                                event("e3@1", "Standup", at(21, 11))],
                                       now: now, calendar: berlin)
        #expect(s.today.map(\.id) == ["m:m1", "m:m2", "c:e3@1"])
    }

    @Test func aRecurringSeriesKeepsEveryOccurrenceButThePreparedOne() {
        let occurrences = (21...24).map { event("series@\($0)", "1:1 with Sam", at($0, 16)) }
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "1:1 with Sam", at(22, 16))], events: occurrences,
                                       now: now, calendar: berlin)
        #expect(s.today.map(\.id) == ["c:series@21"])
        #expect(s.later.map { $0.items.map(\.id) } == [["m:m1"], ["c:series@23"], ["c:series@24"]])
    }

    @Test func aMeetingOnlyClosesItsOwnOccurrenceNotTheNextDays() {
        // same title one day apart: far outside the match window
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "Standup", at(21, 9, 30))],
                                       events: [event("s@22", "Standup", at(22, 9, 30))], now: now, calendar: berlin)
        #expect(s.today.map(\.id) == ["m:m1"])
        #expect(s.later.flatMap(\.items).map(\.id) == ["c:s@22"])
    }

    @Test func startsMoreThanFiveMinutesApartAreDifferentMeetings() {
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "Sync", at(21, 10))],
                                       events: [event("e1@1", "Sync", at(21, 10, 6))], now: now, calendar: berlin)
        #expect(s.today.map(\.id) == ["m:m1", "c:e1@1"])
    }

    @Test func untitledEventsNeverMatchAnUntitledMeeting() {
        let s = UpcomingSchedule.build(meetings: [meeting("m1", "", at(21, 10))], events: [event("e1@1", "  ", at(21, 10))],
                                       now: now, calendar: berlin)
        #expect(s.today.count == 2)
    }

    @Test func theSameInvitationInTwoAccountsShowsOnce() {
        let s = UpcomingSchedule.build(meetings: [], events: [event("uid@1", "Offsite", at(23, 9)), event("uid@1", "Offsite", at(23, 9))],
                                       now: now, calendar: berlin)
        #expect(s.later.flatMap(\.items).count == 1)
    }

    @Test func daysFollowTheLocalTimeZoneAroundMidnight() {
        // 23:30 and 00:15 Berlin time are 22:30 and 23:15 UTC: one UTC day, two local ones
        let s = UpcomingSchedule.build(meetings: [], events: [event("late@1", "Late call", at(21, 23, 30)), event("early@1", "Early call", at(22, 0, 15))],
                                       now: now, calendar: berlin)
        #expect(s.today.map(\.label) == ["c:Late call"])
        #expect(s.later.map(\.day) == [berlin.startOfDay(for: at(22, 12))])
        #expect(s.later.first?.items.map(\.label) == ["c:Early call"])
    }

    @Test func aBusyCalendarCannotHidePreparedMeetings() {
        let events = (0..<25).map { event("e\($0)", "Appointment", at(22, 9, $0)) }
        let schedule = UpcomingSchedule.build(meetings: [meeting("m1", "Prepared", at(23, 9))],
                                              events: events, now: now, calendar: berlin)
        let rows = schedule.later.flatMap(\.items)
        #expect(rows.count == 21)
        #expect(rows.last?.id == "m:m1")
    }

    @Test func todayKeepsWhatAlreadyStartedAndLaterIsCappedAndOrdered() {
        let events = (0..<30).map { event("e\($0)@1", "Event \($0)", at(22 + $0 / 4, 8 + $0 % 4)) }
        let s = UpcomingSchedule.build(meetings: [meeting("m0", "Earlier today", at(21, 7))], events: events, now: now,
                                       calendar: berlin, laterLimit: 20)
        #expect(s.today.map(\.id) == ["m:m0"])
        let later = s.later.flatMap(\.items)
        #expect(later.count == 20)
        #expect(later.map(\.startsAt) == later.map(\.startsAt).sorted())
    }
}

/// A calendar in memory: what iOS would answer, and what was asked of it.
private final class FakeSource: PhoneCalendarSource, @unchecked Sendable {
    private let lock = NSLock()
    private var _permission: PhoneCalendarPermission
    private var _events: [PhoneCalendarEvent]
    private var _grant: Bool
    private var _requests = 0
    private var _fetches: [(Date, Date)] = []
    private var continuation: AsyncStream<Void>.Continuation?
    var duringRequest: (@Sendable () async -> Void)?
    var duringFetch: (@Sendable () async -> Void)?

    init(_ permission: PhoneCalendarPermission, events: [PhoneCalendarEvent] = [], grant: Bool = true) {
        _permission = permission; _events = events; _grant = grant
    }

    var requests: Int { lock.withLock { _requests } }
    var fetches: [(Date, Date)] { lock.withLock { _fetches } }
    func set(_ permission: PhoneCalendarPermission) { lock.withLock { _permission = permission } }
    func set(_ events: [PhoneCalendarEvent]) { lock.withLock { _events = events } }
    func calendarsChanged() { lock.withLock { continuation }?.yield() }

    func permission() -> PhoneCalendarPermission { lock.withLock { _permission } }
    func requestAccess() async -> Bool {
        await duringRequest?()
        return lock.withLock {
            _requests += 1
            _permission = _grant ? .fullAccess : .denied
            return _grant
        }
    }
    func events(from start: Date, to end: Date) async -> [PhoneCalendarEvent] {
        let result = lock.withLock { _fetches.append((start, end)); return _events }
        await duringFetch?()
        return result
    }
    func changes() -> AsyncStream<Void> {
        let (stream, c) = AsyncStream<Void>.makeStream()
        lock.withLock { continuation = c }
        return stream
    }
}

@MainActor @Suite struct PhoneCalendarTests {
    let defaults: UserDefaults = {
        let name = "phone-calendar-\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }()

    private func make(_ source: FakeSource) -> PhoneCalendar {
        let c = PhoneCalendar(source: source, defaults: defaults)
        c.now = { at(21, 9) }
        c.calendar = berlin
        return c
    }

    @Test func foregroundRefreshDuringPermissionPromptKeepsOptIn() async {
        let source = FakeSource(.notDetermined)
        let c = make(source)
        source.duringRequest = { [weak c] in await c?.refresh() }
        await c.enable()
        #expect(c.access == .on)
        #expect(source.fetches.count == 1)
    }

    @Test func aLateFetchCannotRestoreEventsAfterDisconnect() async {
        let source = FakeSource(.fullAccess, events: [event("e", "Sync", at(21, 10))])
        let c = make(source)
        source.duringFetch = { [weak c] in await c?.disable() }
        await c.enable()
        #expect(c.access == .off)
        #expect(c.events.isEmpty)
    }

    @Test func nothingIsReadOrAskedUntilThePersonTurnsItOn() async {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.refresh()
        #expect(c.access == .off)
        #expect(c.events.isEmpty)
        #expect(source.requests == 0)
        #expect(source.fetches.isEmpty)
    }

    @Test func turningItOnAsksOnceAndReadsFromTheStartOfTodayLocal() async {
        let source = FakeSource(.notDetermined, events: [event("e@1", "Sync", at(21, 10)), event("old@1", "Yesterday", at(20, 10))])
        let c = make(source)
        await c.enable()
        #expect(source.requests == 1)
        #expect(c.access == .on)
        #expect(c.events.map(\.id) == ["e@1"])
        #expect(source.fetches.first?.0 == at(21, 0))
        #expect(defaults.bool(forKey: PhoneCalendar.optInKey))
        await c.enable()
        #expect(source.requests == 1)
    }

    @Test func sayingNoAtThePromptShowsDeniedWithNoEvents() async {
        let source = FakeSource(.notDetermined, events: [event("e@1", "Sync", at(21, 10))], grant: false)
        let c = make(source)
        await c.enable()
        #expect(c.access == .denied)
        #expect(c.events.isEmpty)
        #expect(source.fetches.isEmpty)
    }

    @Test func writeOnlyAccessIsNotReading() async {
        let source = FakeSource(.writeOnly, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.enable()
        #expect(source.requests == 0)
        #expect(c.access == .denied)
        #expect(c.events.isEmpty)
    }

    @Test func restrictedIsShownAsSuch() async {
        let c = make(FakeSource(.restricted))
        await c.enable()
        #expect(c.access == .restricted)
    }

    @Test func takingAccessBackInSettingsDropsTheEventsOnTheNextRefresh() async {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.enable()
        #expect(c.events.count == 1)
        source.set(.denied)
        await c.refresh()
        #expect(c.access == .denied)
        #expect(c.events.isEmpty)
    }

    @Test func aPermissionResetInSettingsTurnsItOffWithoutAsking() async {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.enable()
        source.set(.notDetermined)
        await c.refresh()
        #expect(c.access == .off)
        #expect(c.events.isEmpty)
        #expect(source.requests == 0)
        #expect(!defaults.bool(forKey: PhoneCalendar.optInKey))
    }

    @Test func turningItOffForgetsTheChoiceAndTheEvents() async {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.enable()
        c.disable()
        #expect(c.access == .off)
        #expect(c.events.isEmpty)
        #expect(!defaults.bool(forKey: PhoneCalendar.optInKey))
        let again = make(source)
        await again.refresh()
        #expect(again.access == .off)
    }

    @Test func theChoiceIsRememberedAcrossLaunches() async {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        await make(source).enable()
        let next = make(source)
        #expect(next.access == .on)
        #expect(next.events.isEmpty)
        await next.refresh()
        #expect(next.events.count == 1)
    }

    @Test func aChangedCalendarIsReadAgain() async throws {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.enable()
        source.set([event("e@1", "Sync", at(21, 10)), event("n@1", "New", at(21, 15))])
        source.calendarsChanged()
        for _ in 0..<200 where c.events.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        #expect(c.events.map(\.id) == ["e@1", "n@1"])
    }

    @Test func aChangeAfterTurningItOffReadsNothing() async throws {
        let source = FakeSource(.fullAccess, events: [event("e@1", "Sync", at(21, 10))])
        let c = make(source)
        await c.enable()
        let fetches = source.fetches.count
        c.disable()
        source.calendarsChanged()
        try await Task.sleep(for: .milliseconds(100))
        #expect(source.fetches.count == fetches)
        #expect(c.events.isEmpty)
    }

    @Test func eventsAreNotStoredAnywhere() async {
        let source = FakeSource(.fullAccess, events: [event("secret@1", "Private appointment", at(21, 10))])
        let c = make(source)
        await c.enable()
        let stored = defaults.dictionaryRepresentation().values.map { "\($0)" }.joined()
        #expect(!stored.contains("Private appointment"))
        #expect(!stored.contains("secret@1"))
    }
}
