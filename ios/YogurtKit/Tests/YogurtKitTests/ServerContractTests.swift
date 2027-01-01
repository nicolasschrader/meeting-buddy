import Foundation
import Testing
@testable import YogurtKit

private let examples = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("docs/contracts/examples")

private struct Required: Decodable { let always: [String]; let withLiveChat: [String] }

/// `ServerInfo` forgives a chat it can't read, and apps from before 9c660c65 don't. So the chat is read on its own too.
private struct StrictChat: Decodable { let liveChat: LiveChatInfo }

/// The reader in the apps people have installed, frozen: the server info of c1e30333 and the chat of 6dc9577e. It keeps the list
/// from getting shorter when today's reader asks for less. Add what a newly shipped app needs; never take anything away.
private struct InstalledApp: Decodable {
    struct Features: Decodable { let teamFolders, googleCalendar, recordingLeases, audioStorage, agentApi: Bool }
    struct Auth: Decodable { let pkce: Bool; let providers: [String] }
    struct Chat: Decodable {
        struct Timing: Decodable { let heartbeatMs, disconnectGraceMs: Int }
        struct Limits: Decodable { let maxTextLength, maxFileBytes, maxFilesPerMessage, maxTitleLength: Int }
        let apiVersion: Int, timing: Timing, limits: Limits
    }
    let app, version, mode: String
    let features: Features, auth: Auth, liveChat: Chat
}

private func readStrictly(_ data: Data) throws -> ServerInfo {
    _ = try JSONDecoder().decode(StrictChat.self, from: data)
    return try JSONDecoder().decode(ServerInfo.self, from: data)
}

private func leaves(_ value: Any, _ path: [String] = []) -> [String] {
    guard let object = value as? [String: Any] else { return [path.joined(separator: ".")] }
    return object.flatMap { leaves($0.value, path + [$0.key]) }
}

private func without(_ path: ArraySlice<String>, _ object: [String: Any]) -> [String: Any] {
    guard let key = path.first else { return object }
    var copy = object
    copy[key] = path.count == 1 ? nil : (object[key] as? [String: Any]).map { without(path.dropFirst(), $0) }
    return copy
}

/// docs/contracts/server-info.md. The server compares its real answer with the same file in server/test/contracts.test.ts.
@Suite struct ServerContractTests {
    private let data: Data
    private let object: [String: Any]
    private let required: Required

    init() throws {
        data = try Data(contentsOf: examples.appendingPathComponent("server-info.json"))
        object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        required = try JSONDecoder().decode(Required.self, from: Data(contentsOf: examples.appendingPathComponent("server-info.required.json")))
    }

    @Test func theExampleIsReadInFull() throws {
        let info = try readStrictly(data)
        #expect(info.app == ServerInfo.appName && info.mode == "self-hosted" && info.features.audioStorage)
        #expect(info.auth.pkce && info.auth.providers == ["email", "magic-link", "google", "apple"])
        #expect(info.features.liveChat == true && info.liveChat?.apiVersion == LiveChatInfo.supported)
    }

    @Test func installedAppsReadTheExample() {
        #expect(throws: Never.self, "installed apps refuse this answer") { try JSONDecoder().decode(InstalledApp.self, from: data) }
    }

    /// Both ways: what the list names is needed, by installed apps or by today's, and a field that is not on it may be missing.
    /// A new need of the app has to be listed; a need it drops stays listed for the apps already installed.
    @Test func exactlyTheListedFieldsAreNeeded() throws {
        let listed = Set(required.always + required.withLiveChat), all = Set(leaves(object))
        #expect(listed.isSubset(of: all))
        for path in all.sorted() {
            let rest = try JSONSerialization.data(withJSONObject: without(path.split(separator: ".").map(String.init)[...], object))
            let installed = (try? JSONDecoder().decode(InstalledApp.self, from: rest)) == nil, today = (try? readStrictly(rest)) == nil
            #expect(listed.contains(path) == (installed || today), "\(path): needed by installed apps \(installed), by today's app \(today)")
        }
    }
}
