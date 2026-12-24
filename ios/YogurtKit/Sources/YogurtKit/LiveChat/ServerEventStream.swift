import Foundation

/// One event of the server's `text/event-stream` (GET /v1/events).
public struct ServerSentEvent: Sendable, Equatable {
    public var event: String
    public var data: String
    public var id: String?

    public init(event: String, data: String, id: String? = nil) { self.event = event; self.data = data; self.id = id }
}

/// Turns the stream's bytes into events. `URLSession.AsyncBytes.lines` can't: it drops the empty lines that end an event.
struct ServerEventParser {
    /// an event larger than this isn't one of the server's
    static let maxLine = 1 << 20

    private var line: [UInt8] = []
    private var event = ""
    private var data: [String] = []
    private var id: String?
    private var afterCR = false

    /// The event this byte completes, if it does.
    mutating func push(_ byte: UInt8) throws -> ServerSentEvent? {
        if byte == 0x0A && afterCR { afterCR = false; return nil }
        afterCR = byte == 0x0D
        guard byte == 0x0A || byte == 0x0D else {
            guard line.count < Self.maxLine else { throw ServerSyncError.invalidResponse }
            line.append(byte)
            return nil
        }
        defer { line.removeAll(keepingCapacity: true) }
        return line.isEmpty ? dispatch() : field(String(decoding: line, as: UTF8.self))
    }

    private mutating func dispatch() -> ServerSentEvent? {
        defer { event = ""; data = []; id = nil }
        guard !data.isEmpty else { return nil }
        return ServerSentEvent(event: event.isEmpty ? "message" : event, data: data.joined(separator: "\n"), id: id)
    }

    private mutating func field(_ text: String) -> ServerSentEvent? {
        let parts = text.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        var value = parts.count > 1 ? parts[1] : ""
        if value.first == " " { value.removeFirst() }
        switch parts[0] {
        case "event": event = String(value)
        case "data": data.append(String(value))
        case "id": id = String(value)
        default: break // a comment (": heartbeat") or a field nobody uses
        }
        return nil
    }
}

/// Opens the event stream. A fake in tests.
public protocol ServerEventTransport: Sendable {
    /// Ends when the server closes it; throws `.http` when it isn't answered with 200.
    func events(for request: URLRequest) -> AsyncThrowingStream<ServerSentEvent, Error>
}

public struct URLSessionEventTransport: ServerEventTransport {
    private let session: URLSession

    public init(session: URLSession) { self.session = session }

    /// No cookies or cache, like `URLSessionServerTransport.cookieless()`. The server sends a heartbeat well within the
    /// timeout, so a silent minute means the connection is gone.
    public static func cookieless() -> URLSessionEventTransport {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForRequest = 60
        config.timeoutIntervalForResource = 24 * 3600
        return URLSessionEventTransport(session: URLSession(configuration: config))
    }

    public func events(for request: URLRequest) -> AsyncThrowingStream<ServerSentEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, response) = try await session.bytes(for: request)
                    guard let http = response as? HTTPURLResponse else { throw ServerSyncError.invalidResponse }
                    guard http.statusCode == 200 else {
                        var body = Data()
                        for try await byte in bytes where body.count < 4096 { body.append(byte) }
                        throw ServerSyncClient.httpError(http.statusCode, body)
                    }
                    var parser = ServerEventParser()
                    for try await byte in bytes {
                        if let event = try parser.push(byte) { continuation.yield(event) }
                    }
                    continuation.finish()
                } catch let error as ServerSyncError {
                    continuation.finish(throwing: error)
                } catch {
                    continuation.finish(throwing: ServerSyncError.network(error.localizedDescription))
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
