import Foundation

/// The meeting a recording is most likely of, worked out on this iPhone. Not Codable on purpose: the invitees' emails
/// are only compared with the team's members here (`internalInvitees`) and never sent, stored or logged.
public struct LiveChatOccasion: Sendable, Equatable {
    public let title: String
    public let startsAt: Date
    public let endsAt: Date?
    let inviteeEmails: Set<String>
    /// The team has this meeting already. Anything else stays on this iPhone until a tap shares it, title included.
    let isShared: Bool

    public init(title: String, startsAt: Date, endsAt: Date?, inviteeEmails: [String], isShared: Bool = false) {
        self.title = title; self.startsAt = startsAt; self.endsAt = endsAt; self.isShared = isShared
        self.inviteeEmails = Set(inviteeEmails.map(Self.key).filter { !$0.isEmpty })
    }

    /// people press Record a little before the start
    static let early: TimeInterval = 10 * 60
    /// how long a meeting whose end nobody knows counts as going on
    static let unknownLength: TimeInterval = 30 * 60

    func isOn(at now: Date) -> Bool {
        now >= startsAt.addingTimeInterval(-Self.early) && now < (endsAt ?? startsAt.addingTimeInterval(Self.unknownLength))
    }

    /// The one meeting going on now. Two different ones at once give nil: showing the wrong team a live meeting is
    /// worse than asking for a code. The same meeting from the computer and from the calendar counts once.
    public static func current(in candidates: [LiveChatOccasion], now: Date) -> LiveChatOccasion? {
        var found: [LiveChatOccasion] = []
        for c in candidates where c.isOn(at: now) {
            let key = UpcomingSchedule.matchKey(c.title)
            if let i = found.firstIndex(where: { UpcomingSchedule.matchKey($0.title) == key && abs($0.startsAt.timeIntervalSince(c.startsAt)) <= UpcomingSchedule.matchWindow }) {
                // the calendar may have another name for it than the team
                found[i] = LiveChatOccasion(title: c.isShared ? c.title : found[i].title, startsAt: found[i].startsAt, endsAt: found[i].endsAt ?? c.endsAt,
                                            inviteeEmails: Array(found[i].inviteeEmails.union(c.inviteeEmails)), isShared: found[i].isShared || c.isShared)
            } else {
                found.append(c)
            }
        }
        return found.count == 1 ? found[0] : nil
    }

    /// The team's members among the invitees, without the person themselves. Guests from outside just don't match.
    func internalInvitees(members: [LiveChatPerson], me: String?) -> [LiveChatPerson.ID] {
        members.filter { $0.id != me && $0.email.map { inviteeEmails.contains(Self.key($0)) } == true }.map(\.id)
    }

    private static func key(_ email: String) -> String {
        email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}
