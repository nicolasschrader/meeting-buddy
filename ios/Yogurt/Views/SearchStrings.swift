import Foundation
import YogurtKit

extension S {
    static let keywords = String(localized: "Keywords")
    static let clearSearch = String(localized: "Clear search")
    static func removeToken(_ name: String) -> String { String(localized: "Remove \(name)") }
    static func withPerson(_ name: String) -> String { String(localized: "With \(name)") }
    static func searchAll(_ words: String) -> String { String(localized: "Search all meetings for “\(words)”") }
    static func searchThese(_ words: String) -> String { String(localized: "Search these meetings for “\(words)”") }
    static let askBuddy = String(localized: "Ask Buddy")
    static let people = String(localized: "People")
    static let companies = String(localized: "Companies")
    static let folders = String(localized: "Folders")
    static let withFilter = String(localized: "With")
    static let company = String(localized: "Company")
    static let folder = String(localized: "Folder")
    static let date = String(localized: "Date")
    static let inFilter = String(localized: "In")
    static let sort = String(localized: "Sort")
    static let anyone = String(localized: "Anyone")
    static let anyCompany = String(localized: "Any company")
    static let anyFolder = String(localized: "Any folder")
    static let apply = String(localized: "Apply")
    static let noFilteredMeetings = String(localized: "No meetings match these filters.")
    static let attendees = String(localized: "Attendees")
    static func meetingCount(_ n: Int) -> String { String(localized: "\(n) meetings") }
}

extension MeetingSearch.Scope {
    var label: String {
        switch self {
        case .all: String(localized: "All")
        case .titles: String(localized: "Titles")
        case .mine: S.myNotes
        case .summaries: String(localized: "Summaries")
        case .transcripts: String(localized: "Transcripts")
        }
    }
    var fieldLabel: String {
        switch self {
        case .all: S.inFilter
        case .titles: S.foundInTitle
        case .mine: S.foundInMine
        case .summaries: S.foundInSummary
        case .transcripts: S.foundInTranscript
        }
    }
}

extension MeetingSearch.Period {
    var label: String {
        switch self {
        case .any: String(localized: "Any time")
        case .week: String(localized: "Last 7 days")
        case .month: String(localized: "Last 30 days")
        }
    }
}

extension MeetingSearch.Sort {
    var label: String {
        switch self {
        case .best: String(localized: "Best match")
        case .newest: String(localized: "Newest")
        }
    }
}

extension SearchEntity.Kind {
    var searchPrompt: String {
        switch self {
        case .person: String(localized: "Search people")
        case .company: String(localized: "Search companies")
        case .folder: String(localized: "Search folders")
        }
    }
}
