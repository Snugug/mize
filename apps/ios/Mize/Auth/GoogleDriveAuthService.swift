import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

/// Persistent Google Drive OAuth 2.0 Authorization Code + PKCE (S256) client.
/// Persists `refresh_token`, `access_token`, `expiresAt`, and `email` in iOS Keychain
/// (`app.mize.oauth.gdrive`) and transparently refreshes before expiry (`TOKEN_SKEW_MS = 120_000`).
///
/// Serialized via Swift `actor` isolation with single-flight refresh/sign-in tasks and a
/// sign-out generation counter so in-flight refreshes can never resurrect tokens after sign-out.
actor GoogleDriveAuthService {
    static let driveAppDataScope = "https://www.googleapis.com/auth/drive.appdata"
    static let tokenSkewMs: Int64 = 120_000

    private static let authEndpoint = "https://accounts.google.com/o/oauth2/v2/auth"
    private static let tokenEndpoint = "https://oauth2.googleapis.com/token"
    private static let revokeEndpoint = "https://oauth2.googleapis.com/revoke"
    private static let driveAboutEndpoint = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)"
    private static let keychainAccount = "gdrive_oauth_tokens"
    private static let expectedRedirectPath = "/oauth2redirect/google"

    private struct StoredTokens: Codable, Sendable {
        var accessToken: String
        var refreshToken: String?
        var expiresAt: Int64
        var email: String?
    }

    private let keychain: KeychainStore
    private let session: URLSession
    private let authSessionHolder = ActiveAuthSessionHolder()

    private var authGeneration: UInt64 = 0
    private var inFlightRefresh: (generation: UInt64, task: Task<StoredTokens, Error>)?
    private var inFlightInteractiveSignIn: (generation: UInt64, task: Task<StoredTokens, Error>)?

    private static func makeEphemeralSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }

    init(
        keychain: KeychainStore = KeychainStore(service: KeychainStore.gdriveOAuthService),
        session: URLSession? = nil
    ) {
        self.keychain = keychain
        self.session = session ?? Self.makeEphemeralSession()
    }

    nonisolated private var clientId: String {
        (Bundle.main.object(forInfoDictionaryKey: "MizeGoogleClientID") as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    nonisolated private var redirectScheme: String {
        (Bundle.main.object(forInfoDictionaryKey: "MizeGoogleRedirectScheme") as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    nonisolated var isConfigured: Bool {
        !clientId.isEmpty &&
        !redirectScheme.isEmpty &&
        !clientId.contains("$(") &&
        !redirectScheme.contains("$(") &&
        !redirectScheme.contains("REPLACE-ME")
    }

    nonisolated private var redirectURI: String {
        "\(redirectScheme):\(Self.expectedRedirectPath)"
    }

    // MARK: - auth.driveStatus

    func driveStatus() -> [String: Any] {
        guard isConfigured else {
            return [
                "configured": false,
                "signedIn": false,
            ]
        }

        let stored = loadTokens()
        let now = Self.epochMsNow()
        let hasValidOrRefreshable = stored.map { tokens in
            (tokens.refreshToken != nil && !(tokens.refreshToken?.isEmpty ?? true)) ||
            (tokens.expiresAt > now && !tokens.accessToken.isEmpty)
        } ?? false

        var result: [String: Any] = [
            "configured": true,
            "signedIn": hasValidOrRefreshable,
        ]
        if hasValidOrRefreshable, let stored {
            if let email = stored.email, !email.isEmpty {
                result["email"] = email
            }
            result["expiresAt"] = stored.expiresAt
        }
        return result
    }

    // MARK: - auth.driveSignIn

    func driveSignIn(
        interactive: Bool,
        loginHint: String?,
        forceAccountPicker: Bool,
        anchorProvider: @escaping @MainActor () -> ASPresentationAnchor?
    ) async throws -> [String: Any] {
        guard isConfigured else {
            throw BridgeError(
                code: .authUnconfigured,
                name: "DriveAuthError",
                message: "Google Drive OAuth client ID is not configured in Info.plist."
            )
        }

        let startGeneration = authGeneration
        let now = Self.epochMsNow()

        if !forceAccountPicker, let stored = loadTokens() {
            if !stored.accessToken.isEmpty && (stored.expiresAt - now) > Self.tokenSkewMs {
                return Self.tokenResult(from: stored)
            }

            if let refreshToken = stored.refreshToken, !refreshToken.isEmpty {
                do {
                    let refreshed = try await runSingleFlightRefresh(
                        refreshToken: refreshToken,
                        existingEmail: stored.email,
                        generation: startGeneration
                    )
                    guard authGeneration == startGeneration else {
                        throw BridgeError(
                            code: .authCancelled,
                            name: "DriveAuthError",
                            message: "Google sign-in was superseded by sign-out."
                        )
                    }
                    saveTokens(refreshed)
                    return Self.tokenResult(from: refreshed)
                } catch is CancellationError {
                    throw BridgeError(
                        code: .authCancelled,
                        name: "DriveAuthError",
                        message: "Google token refresh was cancelled."
                    )
                } catch let err as BridgeError where err.code == .authRevoked {
                    if authGeneration == startGeneration {
                        clearTokens()
                    }
                    if !interactive {
                        throw err
                    }
                } catch {
                    throw error
                }
            }
        }

        guard interactive else {
            throw BridgeError(
                code: .authInteractionRequired,
                name: "DriveAuthError",
                message: "Interactive Google sign-in is required."
            )
        }

        do {
            let tokens = try await runSingleFlightInteractiveSignIn(
                loginHint: loginHint,
                anchorProvider: anchorProvider,
                generation: startGeneration
            )
            guard authGeneration == startGeneration else {
                throw BridgeError(
                    code: .authCancelled,
                    name: "DriveAuthError",
                    message: "Google sign-in was superseded by sign-out."
                )
            }
            saveTokens(tokens)
            return Self.tokenResult(from: tokens)
        } catch is CancellationError {
            throw BridgeError(
                code: .authCancelled,
                name: "DriveAuthError",
                message: "Google sign-in was cancelled."
            )
        }
    }

    private func runSingleFlightRefresh(
        refreshToken: String,
        existingEmail: String?,
        generation: UInt64
    ) async throws -> StoredTokens {
        if let existing = inFlightRefresh, existing.generation == generation {
            return try await existing.task.value
        }

        let task = Task<StoredTokens, Error> {
            try await self.refreshAccessToken(
                refreshToken: refreshToken,
                existingEmail: existingEmail
            )
        }
        inFlightRefresh = (generation, task)
        defer {
            if let current = inFlightRefresh, current.generation == generation {
                inFlightRefresh = nil
            }
        }
        return try await task.value
    }

    private func runSingleFlightInteractiveSignIn(
        loginHint: String?,
        anchorProvider: @escaping @MainActor () -> ASPresentationAnchor?,
        generation: UInt64
    ) async throws -> StoredTokens {
        if let existing = inFlightInteractiveSignIn, existing.generation == generation {
            return try await existing.task.value
        }

        let task = Task<StoredTokens, Error> {
            try await self.performInteractiveOAuth(
                loginHint: loginHint,
                anchorProvider: anchorProvider
            )
        }
        inFlightInteractiveSignIn = (generation, task)
        defer {
            if let current = inFlightInteractiveSignIn, current.generation == generation {
                inFlightInteractiveSignIn = nil
            }
        }
        return try await task.value
    }

    // MARK: - auth.driveSignOut

    func driveSignOut(revoke: Bool) async {
        // Bump generation first so any in-flight refresh/sign-in cannot re-save tokens
        authGeneration &+= 1
        inFlightRefresh?.task.cancel()
        inFlightRefresh = nil
        inFlightInteractiveSignIn?.task.cancel()
        inFlightInteractiveSignIn = nil

        let holder = authSessionHolder
        await MainActor.run {
            holder.cancelAndClear()
        }

        let existing = loadTokens()
        clearTokens()

        guard revoke, let tokenToRevoke = existing?.refreshToken ?? existing?.accessToken,
              !tokenToRevoke.isEmpty,
              let url = URL(string: Self.revokeEndpoint) else {
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Self.formEncodedBody(["token": tokenToRevoke])
        _ = try? await session.data(for: request)
    }

    // MARK: - OAuth 2.0 Authorization Code + PKCE (S256)

    private func performInteractiveOAuth(
        loginHint: String?,
        anchorProvider: @escaping @MainActor () -> ASPresentationAnchor?
    ) async throws -> StoredTokens {
        let codeVerifier = Self.generateCodeVerifier()
        let codeChallenge = Self.computeS256Challenge(for: codeVerifier)
        let state = Self.randomBase64URL(byteCount: 16)

        guard var components = URLComponents(string: Self.authEndpoint) else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Invalid OAuth endpoint.")
        }
        var queryItems: [URLQueryItem] = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: Self.driveAppDataScope),
            URLQueryItem(name: "code_challenge", value: codeChallenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "access_type", value: "offline"),
            URLQueryItem(name: "prompt", value: "consent select_account"),
            URLQueryItem(name: "state", value: state),
        ]
        if let loginHint, !loginHint.isEmpty {
            queryItems.append(URLQueryItem(name: "login_hint", value: loginHint))
        }
        components.queryItems = queryItems

        guard let authURL = components.url else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Failed to build OAuth URL.")
        }

        let callbackScheme = redirectScheme
        let holder = authSessionHolder

        let callbackURL: URL = try await withCheckedThrowingContinuation { continuation in
            Task { @MainActor in
                let contextProvider = AuthPresentationContextProvider(anchorProvider: anchorProvider)
                let authSession = ASWebAuthenticationSession(
                    url: authURL,
                    callbackURLScheme: callbackScheme
                ) { url, error in
                    // Keep strong reference to contextProvider until callback fires
                    _ = contextProvider
                    Task { @MainActor in
                        holder.clear()
                    }
                    if let error {
                        let nsErr = error as NSError
                        if nsErr.domain == ASWebAuthenticationSessionErrorDomain &&
                           nsErr.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                            continuation.resume(throwing: BridgeError(
                                code: .authCancelled,
                                name: "DriveAuthError",
                                message: "Google sign-in was cancelled."
                            ))
                        } else {
                            continuation.resume(throwing: BridgeError(
                                code: .authFailed,
                                name: "DriveAuthError",
                                message: error.localizedDescription
                            ))
                        }
                        return
                    }
                    guard let url else {
                        continuation.resume(throwing: BridgeError(
                            code: .authFailed,
                            name: "DriveAuthError",
                            message: "Missing OAuth callback URL."
                        ))
                        return
                    }
                    continuation.resume(returning: url)
                }
                authSession.presentationContextProvider = contextProvider
                authSession.prefersEphemeralWebBrowserSession = false
                holder.set(authSession)
                if !authSession.start() {
                    holder.clear()
                    continuation.resume(throwing: BridgeError(
                        code: .authFailed,
                        name: "DriveAuthError",
                        message: "Unable to start authentication session."
                    ))
                }
            }
        }

        try Task.checkCancellation()

        // Strictly validate callback scheme, empty host, and exact path /oauth2redirect/google
        guard let callbackComponents = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false),
              callbackComponents.scheme?.lowercased() == callbackScheme.lowercased(),
              (callbackComponents.host ?? "").isEmpty,
              callbackComponents.path == Self.expectedRedirectPath else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Invalid OAuth redirect URI.")
        }

        // Parse query parameters safely without Dictionary(uniqueKeysWithValues:) crash;
        // reject duplicate critical parameters (code, state, error, error_description).
        var params: [String: String] = [:]
        let criticalKeys: Set<String> = ["code", "state", "error", "error_description"]
        for item in callbackComponents.queryItems ?? [] {
            if params[item.name] != nil {
                if criticalKeys.contains(item.name) {
                    throw BridgeError(
                        code: .authFailed,
                        name: "DriveAuthError",
                        message: "Duplicate OAuth callback parameter '\(item.name)'."
                    )
                }
                continue
            }
            if let value = item.value {
                params[item.name] = value
            }
        }

        // Always verify `state` BEFORE inspecting `error` or `code`
        guard params["state"] == state else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "OAuth state mismatch.")
        }

        if let errorParam = params["error"] {
            if errorParam == "access_denied" {
                throw BridgeError(code: .authCancelled, name: "DriveAuthError", message: "Google sign-in cancelled.")
            }
            throw BridgeError(
                code: .authFailed,
                name: "DriveAuthError",
                message: params["error_description"] ?? errorParam
            )
        }

        guard let code = params["code"], !code.isEmpty else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Missing OAuth authorization code.")
        }

        return try await exchangeAuthorizationCode(code: code, codeVerifier: codeVerifier)
    }

    private func exchangeAuthorizationCode(code: String, codeVerifier: String) async throws -> StoredTokens {
        let payload = try await postTokenRequest([
            "client_id": clientId,
            "code": code,
            "code_verifier": codeVerifier,
            "grant_type": "authorization_code",
            "redirect_uri": redirectURI,
        ])

        let grantedScopes = (payload["scope"] as? String ?? "")
            .split(whereSeparator: \.isWhitespace)
            .map(String.init)
        if !grantedScopes.isEmpty && !grantedScopes.contains(Self.driveAppDataScope) {
            throw BridgeError(
                code: .authScopeDenied,
                name: "DriveAuthError",
                message: "Google Drive appDataFolder permission was not granted."
            )
        }

        guard let accessToken = payload["access_token"] as? String, !accessToken.isEmpty else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Missing access_token in response.")
        }
        let expiresIn = (payload["expires_in"] as? NSNumber)?.int64Value ?? 3600
        let refreshToken = payload["refresh_token"] as? String
        let expiresAt = Self.epochMsNow() + max(60, expiresIn) * 1000
        let email = await fetchDriveUserEmail(accessToken: accessToken)

        return StoredTokens(
            accessToken: accessToken,
            refreshToken: refreshToken,
            expiresAt: expiresAt,
            email: email
        )
    }

    private func refreshAccessToken(refreshToken: String, existingEmail: String?) async throws -> StoredTokens {
        let payload = try await postTokenRequest([
            "client_id": clientId,
            "grant_type": "refresh_token",
            "refresh_token": refreshToken,
        ])

        guard let accessToken = payload["access_token"] as? String, !accessToken.isEmpty else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Missing refreshed access_token.")
        }
        let expiresIn = (payload["expires_in"] as? NSNumber)?.int64Value ?? 3600
        let updatedRefresh = (payload["refresh_token"] as? String) ?? refreshToken
        let expiresAt = Self.epochMsNow() + max(60, expiresIn) * 1000
        let email = existingEmail ?? (await fetchDriveUserEmail(accessToken: accessToken))

        return StoredTokens(
            accessToken: accessToken,
            refreshToken: updatedRefresh,
            expiresAt: expiresAt,
            email: email
        )
    }

    private func postTokenRequest(_ params: [String: String]) async throws -> [String: Any] {
        guard let url = URL(string: Self.tokenEndpoint) else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Invalid token endpoint URL.")
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Self.formEncodedBody(params)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw BridgeError(
                code: .authNetworkError,
                name: "DriveAuthError",
                message: "Network error contacting Google OAuth: \(error.localizedDescription)"
            )
        }

        let httpStatus = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]

        if let oauthError = json["error"] as? String {
            let desc = (json["error_description"] as? String) ?? oauthError
            if oauthError == "invalid_grant" {
                throw BridgeError(code: .authRevoked, name: "DriveAuthError", message: desc)
            }
            if oauthError == "access_denied" {
                throw BridgeError(code: .authScopeDenied, name: "DriveAuthError", message: desc)
            }
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: desc)
        }

        guard (200..<300).contains(httpStatus) else {
            throw BridgeError(
                code: .authFailed,
                name: "DriveAuthError",
                message: "Google OAuth token request failed with HTTP \(httpStatus)."
            )
        }

        return json
    }

    private func fetchDriveUserEmail(accessToken: String) async -> String? {
        guard let url = URL(string: Self.driveAboutEndpoint) else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 10
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await session.data(for: request),
              let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let user = json["user"] as? [String: Any],
              let email = user["emailAddress"] as? String,
              !email.isEmpty else {
            return nil
        }
        return email
    }

    // MARK: - Keychain Persistence

    private func loadTokens() -> StoredTokens? {
        guard let raw = keychain.getSecret(name: Self.keychainAccount),
              let data = raw.data(using: .utf8) else {
            return nil
        }
        return try? JSONDecoder().decode(StoredTokens.self, from: data)
    }

    private func saveTokens(_ tokens: StoredTokens) {
        guard let data = try? JSONEncoder().encode(tokens),
              let raw = String(data: data, encoding: .utf8) else {
            return
        }
        keychain.putSecret(name: Self.keychainAccount, plaintext: raw)
    }

    private func clearTokens() {
        keychain.deleteSecret(name: Self.keychainAccount)
    }

    // MARK: - PKCE & Encoding Utilities

    private static func generateCodeVerifier() -> String {
        randomBase64URL(byteCount: 32)
    }

    private static func computeS256Challenge(for verifier: String) -> String {
        let digest = SHA256.hash(data: Data(verifier.utf8))
        return base64URLEncode(Data(digest))
    }

    private static func randomBase64URL(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        let status = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        if status != errSecSuccess {
            for idx in 0..<byteCount {
                bytes[idx] = UInt8.random(in: 0...255)
            }
        }
        return base64URLEncode(Data(bytes))
    }

    private static func base64URLEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func formEncodedBody(_ params: [String: String]) -> Data? {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "+&=")
        let encoded = params.map { key, value in
            let k = key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key
            let v = value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
            return "\(k)=\(v)"
        }.joined(separator: "&")
        return encoded.data(using: .utf8)
    }

    private static func tokenResult(from tokens: StoredTokens) -> [String: Any] {
        var dict: [String: Any] = [
            "accessToken": tokens.accessToken,
            "expiresAt": tokens.expiresAt,
        ]
        if let email = tokens.email, !email.isEmpty {
            dict["email"] = email
        }
        return dict
    }

    private static func epochMsNow() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }
}

private final class AuthPresentationContextProvider: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let anchorProvider: @MainActor () -> ASPresentationAnchor?

    init(anchorProvider: @escaping @MainActor () -> ASPresentationAnchor?) {
        self.anchorProvider = anchorProvider
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let anchor = MainActor.assumeIsolated({ anchorProvider() }) {
            return anchor
        }
        return ASPresentationAnchor()
    }
}

@MainActor
private final class ActiveAuthSessionHolder {
    private var session: ASWebAuthenticationSession?

    nonisolated init() {}

    func set(_ newSession: ASWebAuthenticationSession) {
        session?.cancel()
        session = newSession
    }

    func clear() {
        session = nil
    }

    func cancelAndClear() {
        session?.cancel()
        session = nil
    }
}

