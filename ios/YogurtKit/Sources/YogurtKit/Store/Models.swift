import CryptoKit
import Foundation

// What the phone keeps, and the desktop records it is filled from (app/src/main/companion/records.ts).

public struct Attendee: Sendable, Codable, Hashable {
    public var name: String?
    public var email: String?
    public init(name: String?, email: String?) { self.name = name; self.email = email }
}

public struct Meeting: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    public var title: String
    public var startedAt: Date
    public var endedAt: Date?
    public var attendees: [Attendee]
    public var app: String?
    /// set while it is in the desktop's Trash
    public var trashedAt: Date?
    public var language: String?
    /// one microphone in a room (a phone recording, an uploaded file): nobody is named, each line stands alone
    public var oneMic: Bool
    /// what the team server says it is: "meeting", or "ideation" for a thought spoken alone; nil when nobody said
    public var noteKind: String?
    /// how the server shapes an ideation note's summary ("brain_dump", "scamper", ...); nil for a meeting
    public var ideationFramework: String?

    public init(id: String, title: String, startedAt: Date, endedAt: Date?, attendees: [Attendee], app: String?,
                trashedAt: Date?, language: String?, oneMic: Bool = false, noteKind: String? = nil, ideationFramework: String? = nil) {
        self.id = id; self.title = title; self.startedAt = startedAt; self.endedAt = endedAt; self.attendees = attendees
        self.app = app; self.trashedAt = trashedAt; self.language = language; self.oneMic = oneMic; self.noteKind = noteKind
        self.ideationFramework = ideationFramework
    }
}

public struct Notes: Sendable, Codable, Identifiable, Hashable {
    public enum SummarySource: String, Sendable, Codable { case desktop, phoneDraft }
    public var meetingId: String
    /// My notes: what the person typed
    public var mine: String
    /// the written notes; nil until written
    public var summary: String?
    /// phoneDraft: written on the phone for a recording the desktop has not written its own notes for yet
    public var summarySource: SummarySource
    public var id: String { meetingId }
}

public struct Segment: Sendable, Codable, Identifiable, Hashable {
    /// its place in the transcript
    public var index: Int
    public var startMs: Int
    public var endMs: Int
    /// "me" on the mic, the call's name for the other side, nil for Them
    public var speaker: String?
    public var text: String
    public var id: Int { index }

    public init(index: Int, startMs: Int, endMs: Int, speaker: String?, text: String) {
        self.index = index; self.startMs = startMs; self.endMs = endMs; self.speaker = speaker; self.text = text
    }
}

public struct Folder: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var createdAt: Date
    public init(id: String, name: String, createdAt: Date) { self.id = id; self.name = name; self.createdAt = createdAt }
}

public struct Person: Sendable, Codable, Identifiable, Hashable {
    public var email: String
    /// the name the person gave them on the desktop
    public var displayName: String?
    public var id: String { email }
    public init(email: String, displayName: String?) { self.email = email; self.displayName = displayName }
}

/// A task the desktop keeps (its rail and notes), or one added here and not yet answered.
public struct TaskItem: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    /// nil for one of its own (the Inbox) or a day's
    public var meetingId: String?
    public var dayKey: String?
    public var text: String
    public var done: Bool
    public var dueAt: Date?
    /// 0 none, 1 high, 2 medium, 3 low
    public var priority: Int
    /// dueAt carries a time of day, not only a date
    public var hasDueTime: Bool
    /// who it is for, as the desktop names them; nil when no one is set
    public var owner: String?
    /// Eisenhower quadrant as the team server keeps it: "do_first", "schedule", "delegate", "backlog"
    public var urgency: String?
    public var urgencyReason: String?
    public var subtasks: [Subtask]
    /// the words in the recording it came from, who said them, and where (ms into the recording)
    public var sourceQuote: String?
    public var sourceSpeaker: String?
    public var sourceTsMs: Int?
    public init(id: String, meetingId: String?, dayKey: String?, text: String, done: Bool, dueAt: Date?, priority: Int,
                hasDueTime: Bool = false, owner: String? = nil, urgency: String? = nil, urgencyReason: String? = nil, subtasks: [Subtask] = [],
                sourceQuote: String? = nil, sourceSpeaker: String? = nil, sourceTsMs: Int? = nil) {
        self.id = id; self.meetingId = meetingId; self.dayKey = dayKey; self.text = text; self.done = done; self.dueAt = dueAt; self.priority = priority
        self.hasDueTime = hasDueTime; self.owner = owner; self.urgency = urgency; self.urgencyReason = urgencyReason; self.subtasks = subtasks
        self.sourceQuote = sourceQuote; self.sourceSpeaker = sourceSpeaker; self.sourceTsMs = sourceTsMs
    }
}

/// One step of a multi-step task (app/src/shared/structuredTask.ts).
public struct Subtask: Sendable, Codable, Hashable, Identifiable {
    public var id: String
    public var text: String
    public var done: Bool
    public init(id: String, text: String, done: Bool) { self.id = id; self.text = text; self.done = done }
}

/// The wire `op` body.
public struct Op: Sendable, Codable, Hashable {
    public enum Kind: String, Sendable, Codable { case setMine, rename, addToFolder, removeFromFolder, trash, restore, toggleTask, addTask }
    public var kind: Kind
    /// "" for a task op that names no meeting (left out on the wire)
    public var meetingId: String
    public var folderId: String?
    public var text: String?
    public var title: String?
    /// for setMine: the desktop's mineHash the edit started from, so the desktop can tell if both sides changed
    public var baseHash: String?
    /// toggleTask and addTask: the task (for addTask the phone's new id, so a resend adds it once)
    public var taskId: String?
    /// toggleTask: ticked or not
    public var done: Bool?

    public init(kind: Kind, meetingId: String, folderId: String? = nil, text: String? = nil, title: String? = nil, baseHash: String? = nil,
                taskId: String? = nil, done: Bool? = nil) {
        self.kind = kind; self.meetingId = meetingId; self.folderId = folderId; self.text = text; self.title = title; self.baseHash = baseHash
        self.taskId = taskId; self.done = done
    }

    public static func toggleTask(_ taskId: String, done: Bool) -> Op { Op(kind: .toggleTask, meetingId: "", taskId: taskId, done: done) }

    /// A task typed here, with its own new id; nil when there is nothing but spaces. Cut to the 2000 UTF-16 units the
    /// computer takes.
    public static func addTask(_ typed: String, meetingId: String? = nil, taskId: String = UUID().uuidString) -> Op? {
        var text = ""
        for c in typed.split(whereSeparator: \.isWhitespace).joined(separator: " ") {
            guard text.utf16.count + c.utf16.count <= 2000 else { break }
            text.append(c)
        }
        guard !text.isEmpty else { return nil }
        return Op(kind: .addTask, meetingId: meetingId ?? "", text: text, taskId: taskId)
    }

    enum CodingKeys: String, CodingKey { case kind, meetingId, folderId, text, title, baseHash, taskId, done }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(Kind.self, forKey: .kind)
        meetingId = try c.decodeIfPresent(String.self, forKey: .meetingId) ?? ""
        folderId = try c.decodeIfPresent(String.self, forKey: .folderId)
        text = try c.decodeIfPresent(String.self, forKey: .text)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        baseHash = try c.decodeIfPresent(String.self, forKey: .baseHash)
        taskId = try c.decodeIfPresent(String.self, forKey: .taskId)
        done = try c.decodeIfPresent(Bool.self, forKey: .done)
    }

    /// as records.ts reads it: a task op without a meeting leaves meetingId out (the Inbox)
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        if !meetingId.isEmpty || taskId == nil { try c.encode(meetingId, forKey: .meetingId) }
        try c.encodeIfPresent(folderId, forKey: .folderId)
        try c.encodeIfPresent(text, forKey: .text)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(baseHash, forKey: .baseHash)
        try c.encodeIfPresent(taskId, forKey: .taskId)
        try c.encodeIfPresent(done, forKey: .done)
    }

    /// A title typed here, trimmed and cut to the 200 UTF-16 units the computer takes (it refuses a longer one), at
    /// a whole character.
    public static func title(_ typed: String) -> String {
        var out = ""
        for c in typed.trimmingCharacters(in: .whitespacesAndNewlines) {
            guard out.utf16.count + c.utf16.count <= 200 else { break }
            out.append(c)
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// An edit made on the phone, kept until the desktop says ok.
public struct PendingOp: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    public var createdAt: Date
    public var op: Op

    public init(_ op: Op, id: String = UUID().uuidString, createdAt: Date = Date()) {
        self.op = op; self.id = id; self.createdAt = createdAt
    }
}

/// A meeting recorded on the phone or watch, kept (with its audio) until the desktop has it.
public struct LocalRecording: Sendable, Codable, Identifiable, Hashable {
    public enum Source: String, Sendable, Codable { case phone, watch }
    /// who gave it its title, so the computer knows whether to name it: the default "Meeting at 3:04 PM", Apple's
    /// model, or the person (the wire's uploadMeeting titleSource)
    public enum TitleSource: String, Sendable, Codable { case `default`, model, typed }
    public struct Line: Sendable, Codable, Hashable {
        public var startMs: Int
        public var endMs: Int
        public var text: String
        public init(startMs: Int, endMs: Int, text: String) { self.startMs = startMs; self.endMs = endMs; self.text = text }
    }
    public var id: String
    public var title: String
    public var titleSource: TitleSource = .default
    public var source: Source = .phone
    public var startedAt: Date
    public var endedAt: Date?
    public var attendees: [Attendee]
    public var audioURL: URL
    public var myNotes: String
    public var transcript: [Line]
    /// the phone's draft notes
    public var summary: String?
    public var uploadedAt: Date?
    /// the spoken language (BCP-47) it was transcribed in, for its notes and the computer; nil from an older build
    public var language: String?
    /// "ideation" for a thought captured from Notes; nil for a meeting (and from an older build)
    public var noteKind: String?

    enum CodingKeys: String, CodingKey { case id, title, titleSource, source, startedAt, endedAt, attendees, audioPath, myNotes, transcript, summary, uploadedAt, language, noteKind }

    /// The app container's path changes with updates and restores, so the audio is kept relative to it.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        let home = URL(fileURLWithPath: NSHomeDirectory()).standardizedFileURL.path + "/"
        let path = audioURL.standardizedFileURL.path
        try c.encode(path.hasPrefix(home) ? String(path.dropFirst(home.count)) : path, forKey: .audioPath)
        try c.encode(id, forKey: .id)
        try c.encode(title, forKey: .title)
        try c.encode(titleSource, forKey: .titleSource)
        try c.encode(source, forKey: .source)
        try c.encode(startedAt, forKey: .startedAt)
        try c.encodeIfPresent(endedAt, forKey: .endedAt)
        try c.encode(attendees, forKey: .attendees)
        try c.encode(myNotes, forKey: .myNotes)
        try c.encode(transcript, forKey: .transcript)
        try c.encodeIfPresent(summary, forKey: .summary)
        try c.encodeIfPresent(uploadedAt, forKey: .uploadedAt)
        try c.encodeIfPresent(language, forKey: .language)
        try c.encodeIfPresent(noteKind, forKey: .noteKind)
    }

    /// Every field but the id and audio has a default, so a recording saved by an older build still loads.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        // without its audio a recording is nothing to upload; resolving "" would point at the app's home folder
        let path = try c.decode(String.self, forKey: .audioPath)
        guard !path.isEmpty else { throw DecodingError.dataCorruptedError(forKey: .audioPath, in: c, debugDescription: "no audio path") }
        audioURL = path.hasPrefix("/") ? URL(fileURLWithPath: path) : URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(path)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        titleSource = (try? c.decodeIfPresent(TitleSource.self, forKey: .titleSource)) ?? .default
        source = try c.decodeIfPresent(Source.self, forKey: .source) ?? .phone
        startedAt = try c.decodeIfPresent(Date.self, forKey: .startedAt) ?? Date(timeIntervalSince1970: 0)
        endedAt = try c.decodeIfPresent(Date.self, forKey: .endedAt)
        attendees = try c.decodeIfPresent([Attendee].self, forKey: .attendees) ?? []
        myNotes = try c.decodeIfPresent(String.self, forKey: .myNotes) ?? ""
        transcript = try c.decodeIfPresent([Line].self, forKey: .transcript) ?? []
        summary = try c.decodeIfPresent(String.self, forKey: .summary)
        uploadedAt = try c.decodeIfPresent(Date.self, forKey: .uploadedAt)
        language = try c.decodeIfPresent(String.self, forKey: .language)
        noteKind = try c.decodeIfPresent(String.self, forKey: .noteKind)
    }

    public init(id: String, title: String, startedAt: Date, endedAt: Date?, attendees: [Attendee], audioURL: URL,
                myNotes: String, transcript: [Line], summary: String?, uploadedAt: Date? = nil, language: String? = nil, noteKind: String? = nil) {
        self.id = id; self.title = title; self.startedAt = startedAt; self.endedAt = endedAt; self.attendees = attendees
        self.audioURL = audioURL; self.myNotes = myNotes; self.transcript = transcript; self.summary = summary; self.uploadedAt = uploadedAt
        self.language = language; self.noteKind = noteKind
    }
}

/// sha256 hex of the NFC text, the same as the desktop's notesHash, so the same notes hash the same on both sides.
public func notesHash(_ text: String) -> String {
    SHA256.hash(data: Data(text.precomposedStringWithCanonicalMapping.utf8)).map { String(format: "%02x", $0) }.joined()
}

// MARK: - Desktop records

/// One entry of a `pull` reply. An entity this version doesn't know comes through with no record and is skipped,
/// so a newer desktop doesn't stop an older phone from syncing. A record that doesn't decode never fails the page:
/// it comes through `undecodable`, and the store logs its id and skips it.
public struct Change: Sendable, Codable {
    public enum Record: Sendable {
        case meeting(MeetingRecord), notes(NotesRecord), segments(SegmentsRecord)
        case folder(FolderRecord), folderMembers(FolderMembersRecord), people(PersonRecord), task(TaskRecord)
    }
    public var entity: String
    public var id: String
    public var deleted: Bool
    public var record: Record?
    public var undecodable = false

    enum CodingKeys: String, CodingKey { case entity, id, deleted, record }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        entity = (try? c.decodeIfPresent(String.self, forKey: .entity)) ?? ""
        id = (try? c.decodeIfPresent(String.self, forKey: .id)) ?? ""
        deleted = (try? c.decodeIfPresent(Bool.self, forKey: .deleted)) ?? false
        record = nil
        guard !entity.isEmpty, !id.isEmpty else { undecodable = true; return }
        guard !deleted, c.contains(.record) else { return }
        do { record = try Change.record(entity, c) } catch { undecodable = true }
    }

    private static func record(_ entity: String, _ c: KeyedDecodingContainer<CodingKeys>) throws -> Record? {
        switch entity {
        case "meeting": .meeting(try c.decode(MeetingRecord.self, forKey: .record))
        case "notes": .notes(try c.decode(NotesRecord.self, forKey: .record))
        case "segments": .segments(try c.decode(SegmentsRecord.self, forKey: .record))
        case "folder": .folder(try c.decode(FolderRecord.self, forKey: .record))
        case "folderMembers": .folderMembers(try c.decode(FolderMembersRecord.self, forKey: .record))
        case "people": .people(try c.decode(PersonRecord.self, forKey: .record))
        case "task": .task(try c.decode(TaskRecord.self, forKey: .record))
        default: nil
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(entity, forKey: .entity)
        try c.encode(id, forKey: .id)
        if deleted { try c.encode(true, forKey: .deleted) }
        switch record {
        case .meeting(let r): try c.encode(r, forKey: .record)
        case .notes(let r): try c.encode(r, forKey: .record)
        case .segments(let r): try c.encode(r, forKey: .record)
        case .folder(let r): try c.encode(r, forKey: .record)
        case .folderMembers(let r): try c.encode(r, forKey: .record)
        case .people(let r): try c.encode(r, forKey: .record)
        case .task(let r): try c.encode(r, forKey: .record)
        case nil: break
        }
    }
}

/// Times are ms since 1970, as JavaScript numbers.
public struct MeetingRecord: Sendable, Codable {
    public var id: String
    public var title: String?
    public var startedAt: Double
    public var endedAt: Double?
    public var attendees: [Attendee]?
    public var app: String?
    public var trashedAt: Double?
    public var language: String?
}

public struct NotesRecord: Sendable, Codable {
    public var meetingId: String?
    /// nil when the record leaves My notes out: the phone keeps what it has
    public var mine: String?
    public var summary: String?
    /// nil when left out: the hash of `mine` (what the desktop would have sent), else the one kept here
    public var mineHash: String?
}

public struct SegmentsRecord: Sendable, Codable {
    public struct Line: Sendable, Codable {
        public var startMs: Double
        public var endMs: Double
        public var speaker: String?
        public var text: String
    }
    public var meetingId: String
    /// one microphone in a room: every speaker is nil (left out by an older desktop)
    public var oneMic: Bool?
    public var segments: [Line]
}

public struct FolderRecord: Sendable, Codable {
    public var id: String
    public var name: String
    public var createdAt: Double
}

public struct FolderMembersRecord: Sendable, Codable {
    public var folderId: String
    public var meetingIds: [String]
}

public struct PersonRecord: Sendable, Codable {
    public var email: String
    public var displayName: String?
}

/// Sent only to a phone that says tasks: true. dueAt and completedAt are ms; priority 0 none, 1 high, 2 medium, 3 low.
public struct TaskRecord: Sendable, Codable {
    public var id: String
    public var meetingId: String?
    public var dayKey: String?
    public var text: String
    public var done: Bool
    public var owner: String?
    public var dueAt: Double?
    public var hasDueTime: Bool?
    public var priority: Int?
    public var completedAt: Double?
}
