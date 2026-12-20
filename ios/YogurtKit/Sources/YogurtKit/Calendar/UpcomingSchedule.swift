import Foundation

/// One timed occurrence from the iPhone's own calendars. Kept in memory only: not Codable, never stored, synced or
/// logged, and without url, location, notes or attendees, so nothing can be joined or leaked from it.
public struct PhoneCalendarEvent: Sendable, Hashable, Identifiable {
    /// unique per occurrence (the series' id and this occurrence's start), stable across refreshes
    public let id: String
    public let title: String
    public let startsAt: Date
    public let endsAt: Date

    public init(id: String, title: String, startsAt: Date, endsAt: Date) {
        self.id = id; self.title = title; self.startsAt = startsAt; self.endsAt = endsAt
    }
}

/// A row in Home's Upcoming: a Meeting Buddy record (tappable), or an event only the phone's calendar has.
public enum UpcomingItem: Sendable, Hashable, Identifiable {
    case prepared(Meeting)
    case calendar(PhoneCalendarEvent)

    public var id: String {
        switch self {
        case .prepared(let m): "m:\(m.id)"
        case .calendar(let e): "c:\(e.id)"
        }
    }

    public var startsAt: Date {
        switch self {
        case .prepared(let m): m.startedAt
        case .calendar(let e): e.startsAt
        }
    }
}

public struct UpcomingDay: Sendable, Hashable, Identifiable {
    public let day: Date
    public let items: [UpcomingItem]
    public var id: Date { day }
}

/// Today's and later meetings with the phone's calendar folded in: an event a prepared meeting already stands for is
/// left out, so each meeting shows once and stays tappable.
public struct UpcomingSchedule: Sendable, Equatable {
    /// everything starting today (local), earlier ones included, soonest first
    public let today: [UpcomingItem]
    /// All later prepared meetings plus up to `laterLimit` calendar rows, grouped by local day.
    public let later: [UpcomingDay]

    /// how far apart a prepared meeting and its calendar event may start (the computer may round or nudge it)
    static let matchWindow: TimeInterval = 5 * 60

    /// `meetings` as Upcoming already picks them (notes left out); every one of them is kept.
    public static func build(meetings: [Meeting], events: [PhoneCalendarEvent], now: Date = .now,
                             calendar: Calendar = .current, laterLimit: Int = 20) -> UpcomingSchedule {
        let items = merge(meetings: meetings, events: events)
        let today = items.filter { calendar.isDate($0.startsAt, inSameDayAs: now) }
        var remaining = laterLimit
        let visible = items.filter { item in
            guard calendar.compare(item.startsAt, to: now, toGranularity: .day) == .orderedDescending else { return false }
            if item.isPrepared { return true }
            guard remaining > 0 else { return false }
            remaining -= 1
            return true
        }
        let byDay = Dictionary(grouping: visible) { calendar.startOfDay(for: $0.startsAt) }
        return UpcomingSchedule(today: today, later: byDay.keys.sorted().map { UpcomingDay(day: $0, items: byDay[$0] ?? []) })
    }

    /// All meetings, plus the events no meeting stands for, soonest first.
    static func merge(meetings: [Meeting], events: [PhoneCalendarEvent]) -> [UpcomingItem] {
        // the same occurrence in two accounts (an invitation on both iCloud and Exchange) carries the same id
        var seen = Set<String>()
        let events = events.filter { seen.insert($0.id).inserted }

        // one event per meeting and one meeting per event, the closest starts first
        var pairs: [(meeting: Int, event: Int, gap: TimeInterval)] = []
        let eventKeys = events.map { matchKey($0.title) }
        let first = events.map(\.startsAt).min() ?? .distantFuture, last = events.map(\.startsAt).max() ?? .distantPast
        for (mi, m) in meetings.enumerated() {
            // the whole store comes in: skip what can't be near any event before folding its title
            guard m.startedAt >= first.addingTimeInterval(-matchWindow), m.startedAt <= last.addingTimeInterval(matchWindow) else { continue }
            let key = matchKey(m.title)
            guard !key.isEmpty else { continue }
            for (ei, e) in events.enumerated() where eventKeys[ei] == key {
                let gap = abs(e.startsAt.timeIntervalSince(m.startedAt))
                if gap <= matchWindow { pairs.append((mi, ei, gap)) }
            }
        }
        pairs.sort { ($0.gap, meetings[$0.meeting].id, events[$0.event].id) < ($1.gap, meetings[$1.meeting].id, events[$1.event].id) }
        var usedMeetings = Set<Int>(), shownFor = Set<Int>()
        for p in pairs where !usedMeetings.contains(p.meeting) && !shownFor.contains(p.event) {
            usedMeetings.insert(p.meeting); shownFor.insert(p.event)
        }

        let items = meetings.map(UpcomingItem.prepared)
            + events.indices.filter { !shownFor.contains($0) }.map { UpcomingItem.calendar(events[$0]) }
        return items.sorted { a, b in
            if a.startsAt != b.startsAt { return a.startsAt < b.startsAt }
            if a.isPrepared != b.isPrepared { return a.isPrepared }
            return a.id < b.id
        }
    }

    /// "  Weekly  Sync " and "weekly sync" are the same title; "" matches nothing.
    static func matchKey(_ title: String) -> String {
        title.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}

private extension UpcomingItem {
    var isPrepared: Bool { if case .prepared = self { true } else { false } }
}
