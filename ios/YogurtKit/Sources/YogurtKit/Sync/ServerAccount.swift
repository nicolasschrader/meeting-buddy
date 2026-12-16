import CryptoKit
import Foundation
import Security

/// Where a BYOS server may live: https anywhere, plain http only on this network (a home Mac mini at
/// `http://192.168.178.120:8787`), so a session token never crosses the internet unencrypted.
public enum ServerAddress {
    /// The base URL for what a person typed, or nil. Without a scheme a local host gets http, anything else https.
    public static func parse(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        var candidate = trimmed
        if !trimmed.contains("://") {
            let host = URLComponents(string: "http://" + trimmed)?.host ?? ""
            candidate = (isLocalHost(host) ? "http://" : "https://") + trimmed
        }
        guard let parts = URLComponents(string: candidate), let scheme = parts.scheme?.lowercased(),
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.query == nil, parts.fragment == nil else { return nil }
        switch scheme {
        case "https": break
        case "http" where isLocalHost(host): break
        default: return nil
        }
        return parts.url
    }

    /// localhost, `.local`, a name without dots, and private, loopback, link-local and CGNAT (Tailscale) addresses.
    public static func isLocalHost(_ host: String) -> Bool {
        let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if h.contains(":") { return h == "::1" || h.hasPrefix("fc") || h.hasPrefix("fd") || h.hasPrefix("fe80:") }
        if h == "localhost" || h.hasSuffix(".local") { return true }
        let octets = h.split(separator: ".", omittingEmptySubsequences: false).map { UInt8($0) }
        if octets.count == 4, octets.allSatisfy({ $0 != nil }) {
            let a = octets[0]!, b = octets[1]!
            return a == 10 || a == 127 || (a == 172 && (16...31).contains(b)) || (a == 192 && b == 168)
                || (a == 169 && b == 254) || (a == 100 && (64...127).contains(b))
        }
        return !h.isEmpty && !h.contains(".") && h.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" }
    }
}

/// One org (team) the signed-in person belongs to, from `GET /v1/orgs`.
public struct ServerOrg: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let slug: String
    public let role: String?
}

/// Sign-in before there is an org: better-auth email + password, and the orgs the session can sync.
public enum ServerAccount {
    /// `POST /api/auth/sign-in/email`. Returns the session token the sync routes take as `Bearer`.
    public static func signIn(baseURL: URL, email: String, password: String, transport: any ServerHTTPTransport) async throws -> String {
        try await authenticate(baseURL, "api/auth/sign-in/email", ["email": email, "password": password], transport)
    }

    /// `POST /api/auth/sign-up/email`, named after the part of the email before the @, like the server's sign-in page.
    public static func signUp(baseURL: URL, email: String, password: String, transport: any ServerHTTPTransport) async throws -> String {
        let name = String(email.split(separator: "@").first ?? Substring(email))
        return try await authenticate(baseURL, "api/auth/sign-up/email", ["email": email, "password": password, "name": name], transport)
    }

    /// `GET /v1/orgs`: no `X-MB-Org` yet, the session alone says who this is.
    public static func orgs(baseURL: URL, token: String, transport: any ServerHTTPTransport) async throws -> [ServerOrg] {
        struct Answer: Decodable { let orgs: [ServerOrg] }
        var request = URLRequest(url: baseURL.appending(path: "v1/orgs"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, status) = try await ServerSyncClient.perform(request, with: transport)
        guard (200..<300).contains(status) else { throw ServerSyncClient.httpError(status, data) }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: data) else { throw ServerSyncError.invalidResponse }
        return answer.orgs
    }

    private static func authenticate(_ baseURL: URL, _ path: String, _ body: [String: String], _ transport: any ServerHTTPTransport) async throws -> String {
        struct Answer: Decodable { let token: String? }
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response): (Data, HTTPURLResponse)
        do { (data, response) = try await transport.send(request) } catch is CancellationError { throw CancellationError() } catch {
            throw ServerSyncError.network(error.localizedDescription)
        }
        guard (200..<300).contains(response.statusCode) else { throw ServerSyncClient.httpError(response.statusCode, data) }
        // the body's token; the bearer plugin also sends it as set-auth-token
        if let token = (try? JSONDecoder().decode(Answer.self, from: data))?.token, !token.isEmpty { return token }
        if let token = response.value(forHTTPHeaderField: "set-auth-token"), !token.isEmpty { return token }
        // better-auth answers a sign-up for a taken email (or one waiting for verification) with token null
        throw ServerSyncError.http(status: response.statusCode, code: "no_session")
    }
}

/// One app sign-in in the browser (OAuth 2.0 authorization code + S256 PKCE, server routes/pkce.ts): the verifier
/// stays on this iPhone, only its SHA-256 goes to the browser.
public struct ServerPkce: Sendable, Equatable {
    /// The server accepts a code only for its apps' registered schemes; this one is in Info.plist.
    public static let iosRedirectURI = "yogurt://auth-callback"

    public let verifier: String
    public let challenge: String
    public let state: String

    public init() { self.init(verifier: Self.random(), state: Self.random()) }

    init(verifier: String, state: String) {
        self.verifier = verifier
        self.state = state
        // RFC 7636: SHA-256 of the verifier's ASCII text, like the server's createHash(...).update(verifier, 'ascii')
        challenge = Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    /// 32 random bytes: 43 base64url characters, the shortest verifier the server takes.
    private static func random() -> String {
        base64url(Data(SymmetricKey(size: .bits256).withUnsafeBytes { Array($0) }))
    }

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// `GET /api/auth/desktop/authorize`: a sign-in page, then a redirect to `redirectURI?code=…&state=…`.
    public func authorizeURL(baseURL: URL, provider: String? = nil, redirectURI: String = Self.iosRedirectURI) -> URL {
        var parts = URLComponents(url: baseURL.appending(path: "api/auth/desktop/authorize"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
        ] + (provider.map { [URLQueryItem(name: "provider", value: $0)] } ?? [])
        return parts.url!
    }

    /// The code from the browser's redirect, once its state is the one this sign-in sent.
    public static func parseCallbackURL(_ url: URL, expectedState: String) throws -> String {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              "\(parts.scheme ?? "")://\(parts.host ?? "")" == iosRedirectURI else { throw ServerSyncError.http(status: 400, code: "invalid_callback") }
        let query = parts.queryItems ?? []
        func value(_ name: String) -> String? { query.first { $0.name == name }?.value }
        if let error = value("error") { throw ServerSyncError.http(status: 400, code: error) }
        guard value("state") == expectedState else { throw ServerSyncError.http(status: 400, code: "state_mismatch") }
        guard let code = value("code"), !code.isEmpty else { throw ServerSyncError.http(status: 400, code: "missing_code") }
        return code
    }
}

/// What `POST /api/auth/desktop/token` gives for a code: a session token, who it is, and their orgs.
public struct ServerPkceGrant: Sendable, Equatable {
    public let token: String
    public let email: String?
    public let orgs: [ServerOrg]
}

extension ServerAccount {
    /// `POST /api/auth/desktop/token`. A code is good for one attempt only, right or wrong.
    public static func exchangePkceCode(baseURL: URL, code: String, verifier: String, redirectURI: String = ServerPkce.iosRedirectURI,
                                        transport: any ServerHTTPTransport) async throws -> ServerPkceGrant {
        struct Answer: Decodable {
            struct User: Decodable { let email: String? }
            let token: String
            let user: User?
            let orgs: [ServerOrg]?
        }
        var request = URLRequest(url: baseURL.appending(path: "api/auth/desktop/token"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(["grant_type": "authorization_code", "code": code, "code_verifier": verifier,
                                                     "redirect_uri": redirectURI])
        let (data, status) = try await ServerSyncClient.perform(request, with: transport)
        guard (200..<300).contains(status) else { throw ServerSyncClient.httpError(status, data) }
        guard let answer = try? JSONDecoder().decode(Answer.self, from: data), !answer.token.isEmpty else { throw ServerSyncError.invalidResponse }
        return ServerPkceGrant(token: answer.token, email: answer.user?.email, orgs: answer.orgs ?? [])
    }
}

extension URLSessionServerTransport {
    /// No cookie jar: better-auth also sets a session cookie, and a kept one would outlive Disconnect.
    public static func cookieless() -> URLSessionServerTransport {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 20
        return URLSessionServerTransport(session: URLSession(configuration: config))
    }
}

/// The team server sign-in on this iPhone. The password is never kept, only the session token.
public struct ServerAccountState: Codable, Sendable, Equatable {
    public var baseURL: URL
    public var accessToken: String
    public var email: String?
    public var orgId: String?
    public var orgName: String?

    public init(baseURL: URL, accessToken: String, email: String? = nil, orgId: String? = nil, orgName: String? = nil) {
        self.baseURL = baseURL; self.accessToken = accessToken; self.email = email; self.orgId = orgId; self.orgName = orgName
    }

    /// What the sync client needs, once an org is picked.
    public var credentials: ServerCredentials? {
        orgId.map { ServerCredentials(baseURL: baseURL, accessToken: accessToken, orgId: $0) }
    }
}

/// One Keychain item like the pairing's (`KeychainVault`), under its own service.
public final class ServerAccountKeychain: Sendable {
    private let service: String

    public init(service: String = "chat.yogurt.server-account") { self.service = service }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "account",
         kSecUseDataProtectionKeychain as String: true]
    }

    public func load() -> ServerAccountState? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(ServerAccountState.self, from: data)
    }

    public func save(_ state: ServerAccountState) throws {
        let fields: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(state),
                                     kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, fields as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(query.merging(fields) { $1 } as CFDictionary, nil) }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    public func delete() { SecItemDelete(query as CFDictionary) }
}
