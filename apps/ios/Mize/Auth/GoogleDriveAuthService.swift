import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

/// Persistent Google Drive OAuth 2.0 Authorization Code + PKCE (S256) client.
/// Persists `refresh_token`, `access_token`, `expiresAt`, and `email` in iOS Keychain
/// (`app.mize.oauth.gdrive`) and transparently refreshes before expiry (`TOKEN_SKEW_MS = 120_000`).
final class GoogleDriveAuthService: NSObject {
    static let driveAppDataScope = "https://www.googleapis.com/auth/drive.appdata"
    static let tokenSkewMs: Int64 = 120_000

    private static let authEndpoint = "https://accounts.google.com/o/oauth2/v2/auth"
    private static let tokenEndpoint = "https://oauth2.googleapis.com/token"
    private static let revokeEndpoint = "https://oauth2.googleapis.com/revoke"
    private static let driveAboutEndpoint = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)"
    private static let keychainAccount = "gdrive_oauth_tokens"

    private struct StoredTokens: Codable {
        var accessToken: String
        var refreshToken: String?
        var expiresAt: Int64
        var email: String?
    }

    private let keychain: KeychainStore
    private let session: URLSession
    @MainActor private var activeAuthSession: ASWebAuthenticationSession?

    init(
        keychain: KeychainStore = KeychainStore(service: KeychainStore.gdriveOAuthService),
        session: URLSession = .shared
    ) {
        self.keychain = keychain
        self.session = session
    }

    private var clientId: String {
        (Bundle.main.object(forInfoDictionaryKey: "MizeGoogleClientID") as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var redirectScheme: String {
        (Bundle.main.object(forInfoDictionaryKey: "MizeGoogleRedirectScheme") as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var isConfigured: Bool {
        !clientId.isEmpty &&
        !redirectScheme.isEmpty &&
        !clientId.contains("$(") &&
        !redirectScheme.contains("$(") &&
        !redirectScheme.contains("REPLACE-ME")
    }

    private var redirectURI: String {
        "\(redirectScheme):/oauth2redirect/google"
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

        let now = Self.epochMsNow()

        if !forceAccountPicker, let stored = loadTokens() {
            if !stored.accessToken.isEmpty && (stored.expiresAt - now) > Self.tokenSkewMs {
                return Self.tokenResult(from: stored)
            }

            if let refreshToken = stored.refreshToken, !refreshToken.isEmpty {
                do {
                    let refreshed = try await refreshAccessToken(
                        refreshToken: refreshToken,
                        existingEmail: stored.email
                    )
                    saveTokens(refreshed)
                    return Self.tokenResult(from: refreshed)
                } catch let err as BridgeError where err.code == .authRevoked {
                    clearTokens()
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

        let tokens = try await performInteractiveOAuth(
            loginHint: loginHint,
            anchorProvider: anchorProvider
        )
        saveTokens(tokens)
        return Self.tokenResult(from: tokens)
    }

    // MARK: - auth.driveSignOut

    func driveSignOut(revoke: Bool) async {
        let existing = loadTokens()
        clearTokens()

        guard revoke, let tokenToRevoke = existing?.refreshToken ?? existing?.accessToken,
              !tokenToRevoke.isEmpty,
              let url = URL(string: Self.revokeEndpoint) else {
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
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

        var components = URLComponents(string: Self.authEndpoint)!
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

        let callbackURL: URL = try await withCheckedThrowingContinuation { continuation in
            Task { @MainActor in
                let contextProvider = AuthPresentationContextProvider(anchorProvider: anchorProvider)
                let authSession = ASWebAuthenticationSession(
                    url: authURL,
                    callbackURLScheme: self.redirectScheme
                ) { [weak self] url, error in
                    // Keep strong reference to contextProvider until callback fires
                    _ = contextProvider
                    Task { @MainActor in
                        self?.activeAuthSession = nil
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
                self.activeAuthSession = authSession
                if !authSession.start() {
                    self.activeAuthSession = nil
                    continuation.resume(throwing: BridgeError(
                        code: .authFailed,
                        name: "DriveAuthError",
                        message: "Unable to start authentication session."
                    ))
                }
            }
        }

        guard let callbackComponents = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false) else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "Invalid OAuth redirect URI.")
        }

        let params = Dictionary(
            uniqueKeysWithValues: (callbackComponents.queryItems ?? []).compactMap { item -> (String, String)? in
                guard let value = item.value else { return nil }
                return (item.name, value)
            }
        )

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

        guard params["state"] == state else {
            throw BridgeError(code: .authFailed, name: "DriveAuthError", message: "OAuth state mismatch.")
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
