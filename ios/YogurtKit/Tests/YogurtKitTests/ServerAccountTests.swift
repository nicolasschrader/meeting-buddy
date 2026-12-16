import Foundation
import Testing
@testable import YogurtKit

/// Answers every request with one status, body and headers, and keeps the last request.
private final class OneAnswer: ServerHTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var _last: URLRequest?
    let status: Int, body: String, headers: [String: String]
    init(_ status: Int, _ body: String, headers: [String: String] = [:]) { self.status = status; self.body = body; self.headers = headers }
    var last: URLRequest? { lock.withLock { _last } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lock.withLock { _last = request }
        return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!)
    }
}

private let mini = URL(string: "http://192.168.178.120:8787")!

@Suite struct ServerAddressTests {
    @Test func httpIsAllowedOnlyOnThisNetwork() {
        for ok in ["http://192.168.178.120:8787", "http://10.0.0.2", "http://172.16.0.1", "http://172.31.255.1", "http://100.64.1.2",
                   "http://100.127.0.1", "http://localhost:8787", "http://mac-mini.local:8787", "http://macmini:8787", "http://127.0.0.1",
                   "http://[::1]:8787", "http://[fd7a:115c::1]", "https://mb.example.com", "HTTPS://mb.example.com/api/"] {
            #expect(ServerAddress.parse(ok) != nil, "\(ok)")
        }
        for bad in ["http://mb.example.com", "http://8.8.8.8", "http://172.32.0.1", "http://100.128.0.1", "http://192.169.0.1",
                    "ftp://192.168.1.2", "", "   ", "https://user@mb.example.com", "https://mb.example.com/?x=1"] {
            #expect(ServerAddress.parse(bad) == nil, "\(bad)")
        }
    }

    @Test func aMissingSchemeIsHttpAtHomeAndHttpsElsewhere() {
        #expect(ServerAddress.parse(" 192.168.178.120:8787 ")?.absoluteString == "http://192.168.178.120:8787")
        #expect(ServerAddress.parse("mb.example.com")?.absoluteString == "https://mb.example.com")
    }

    @Test func routesHangOffTheTypedAddress() {
        let url = ServerAddress.parse("http://192.168.178.120:8787")!
        #expect(url.appending(path: "v1/server/info").absoluteString == "http://192.168.178.120:8787/v1/server/info")
    }
}

@Suite struct ServerAccountTests {
    @Test func signInSendsEmailAndPasswordAndReturnsTheSessionToken() async throws {
        let server = OneAnswer(200, #"{"redirect":false,"token":"sess-abc","user":{"id":"u1"}}"#)
        let token = try await ServerAccount.signIn(baseURL: mini, email: "nico@example.com", password: "pw-123456", transport: server)
        #expect(token == "sess-abc")
        let request = try #require(server.last)
        #expect(request.url?.absoluteString == "http://192.168.178.120:8787/api/auth/sign-in/email")
        #expect(request.httpMethod == "POST")
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
        let raw = try #require(request.httpBody)
        let body = try #require(try JSONSerialization.jsonObject(with: raw) as? [String: String])
        #expect(body == ["email": "nico@example.com", "password": "pw-123456"])
    }

    @Test func signUpNamesThePersonAfterTheirEmail() async throws {
        let server = OneAnswer(200, #"{"token":null}"#, headers: ["set-auth-token": "from-header"])
        let token = try await ServerAccount.signUp(baseURL: mini, email: "nico@example.com", password: "pw-123456", transport: server)
        #expect(token == "from-header")
        let request = try #require(server.last)
        #expect(request.url?.path() == "/api/auth/sign-up/email")
        let raw = try #require(request.httpBody)
        let body = try #require(try JSONSerialization.jsonObject(with: raw) as? [String: String])
        #expect(body["name"] == "nico")
    }

    @Test func aWrongPasswordCarriesBetterAuthsCode() async throws {
        let server = OneAnswer(401, #"{"message":"Invalid email or password","code":"INVALID_EMAIL_OR_PASSWORD"}"#)
        await #expect(throws: ServerSyncError.http(status: 401, code: "INVALID_EMAIL_OR_PASSWORD")) {
            try await ServerAccount.signIn(baseURL: mini, email: "a@b.c", password: "x", transport: server)
        }
    }

    @Test func aSignUpWithoutASessionSaysSoInsteadOfBlamingTheServer() async throws {
        let server = OneAnswer(200, #"{"token":null,"user":{"id":"u1"}}"#)
        await #expect(throws: ServerSyncError.http(status: 200, code: "no_session")) {
            try await ServerAccount.signUp(baseURL: mini, email: "a@b.c", password: "pw-123456", transport: server)
        }
    }

    @Test func orgsAreListedWithTheSessionAndNoOrgHeader() async throws {
        let server = OneAnswer(200, #"{"orgs":[{"id":"o1","name":"Home","slug":"home","createdAt":"2026-12-01T00:00:00.000Z","role":"admin"}]}"#)
        let orgs = try await ServerAccount.orgs(baseURL: mini, token: "sess-abc", transport: server)
        #expect(orgs == [ServerOrg(id: "o1", name: "Home", slug: "home", role: "admin")])
        let request = try #require(server.last)
        #expect(request.url?.absoluteString == "http://192.168.178.120:8787/v1/orgs")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer sess-abc")
        #expect(request.value(forHTTPHeaderField: "X-MB-Org") == nil)
    }

    @Test func anExpiredSessionSaysSo() async throws {
        let server = OneAnswer(401, #"{"error":"unauthenticated"}"#)
        await #expect(throws: ServerSyncError.http(status: 401, code: "unauthenticated")) {
            try await ServerAccount.orgs(baseURL: mini, token: "old", transport: server)
        }
    }

    @Test func credentialsNeedAnOrg() {
        var state = ServerAccountState(baseURL: mini, accessToken: "t")
        #expect(state.credentials == nil)
        state.orgId = "o1"
        #expect(state.credentials == ServerCredentials(baseURL: mini, accessToken: "t", orgId: "o1"))
    }
}

@Suite struct ServerPkceTests {
    @Test func theChallengeIsTheSha256OfTheVerifier() {
        // expected value from `printf %s <verifier> | openssl dgst -sha256 -binary | base64`, made url-safe
        let pkce = ServerPkce(verifier: "dBjftJeZ4CVP-mJ92K1aDBo-v1d3T6mQ_7Ga1KaPE6Q", state: "s")
        #expect(pkce.challenge == "dJ1LjOxKP-Tw7G52LMMx-vGKUL4wjXTIbutX44d9y60")
    }

    @Test func freshValuesAreUrlSafeAndFitTheServersRules() {
        let a = ServerPkce(), b = ServerPkce()
        let urlSafe = { (s: String) in s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") } }
        for s in [a.verifier, a.challenge, a.state] {
            #expect(s.count == 43)
            #expect(urlSafe(s), "\(s)")
        }
        #expect(a.verifier != b.verifier)
        #expect(a.state != b.state)
    }

    @Test func authorizeCarriesTheChallengeStateAndRedirect() throws {
        let pkce = ServerPkce(verifier: "dBjftJeZ4CVP-mJ92K1aDBo-v1d3T6mQ_7Ga1KaPE6Q", state: "st-1")
        let url = pkce.authorizeURL(baseURL: mini, provider: "google")
        let parts = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
        #expect(parts.host == "192.168.178.120")
        #expect(parts.path == "/api/auth/desktop/authorize")
        let query = Dictionary(uniqueKeysWithValues: (parts.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(query == ["response_type": "code", "code_challenge": pkce.challenge, "code_challenge_method": "S256",
                          "state": "st-1", "redirect_uri": "yogurt://auth-callback", "provider": "google"])
        let plain = try #require(URLComponents(url: pkce.authorizeURL(baseURL: mini), resolvingAgainstBaseURL: false))
        #expect(plain.queryItems?.contains { $0.name == "provider" } == false)
    }

    @Test func theCallbackGivesTheCodeOnlyForItsOwnState() throws {
        let ok = URL(string: "yogurt://auth-callback?code=abc_123&state=st-1")!
        #expect(try ServerPkce.parseCallbackURL(ok, expectedState: "st-1") == "abc_123")
        #expect(throws: ServerSyncError.http(status: 400, code: "state_mismatch")) {
            try ServerPkce.parseCallbackURL(ok, expectedState: "other")
        }
        #expect(throws: ServerSyncError.http(status: 400, code: "missing_code")) {
            try ServerPkce.parseCallbackURL(URL(string: "yogurt://auth-callback?state=st-1")!, expectedState: "st-1")
        }
        #expect(throws: ServerSyncError.http(status: 400, code: "invalid_callback")) {
            try ServerPkce.parseCallbackURL(URL(string: "yogurt://recording?code=abc&state=st-1")!, expectedState: "st-1")
        }
        #expect(throws: ServerSyncError.http(status: 400, code: "access_denied")) {
            try ServerPkce.parseCallbackURL(URL(string: "yogurt://auth-callback?error=access_denied&state=st-1")!, expectedState: "st-1")
        }
    }

    @Test func theCodeAndVerifierAreExchangedForASessionEmailAndOrgs() async throws {
        let server = OneAnswer(200, #"{"token":"sess-xyz","access_token":"sess-xyz","token_type":"Bearer","user":{"id":"u1","email":"nico@example.com","name":"Nico"},"orgs":[{"id":"o1","name":"Home","slug":"home","createdAt":"2026-12-01T00:00:00.000Z","role":"admin"}]}"#)
        let grant = try await ServerAccount.exchangePkceCode(baseURL: mini, code: "abc", verifier: "v".padding(toLength: 43, withPad: "v", startingAt: 0), transport: server)
        #expect(grant == ServerPkceGrant(token: "sess-xyz", email: "nico@example.com", orgs: [ServerOrg(id: "o1", name: "Home", slug: "home", role: "admin")]))
        let request = try #require(server.last)
        #expect(request.url?.absoluteString == "http://192.168.178.120:8787/api/auth/desktop/token")
        #expect(request.httpMethod == "POST")
        let raw = try #require(request.httpBody)
        let body = try #require(try JSONSerialization.jsonObject(with: raw) as? [String: String])
        #expect(body == ["grant_type": "authorization_code", "code": "abc", "code_verifier": String(repeating: "v", count: 43),
                         "redirect_uri": "yogurt://auth-callback"])
    }

    @Test func aSpentCodeCarriesTheServersError() async throws {
        let server = OneAnswer(400, #"{"error":"invalid_grant","message":"Unknown, used or expired code"}"#)
        await #expect(throws: ServerSyncError.http(status: 400, code: "invalid_grant")) {
            try await ServerAccount.exchangePkceCode(baseURL: mini, code: "old", verifier: "v", transport: server)
        }
    }
}
