import Foundation
import WebKit

/// CORS-free native HTTP client for `net.fetchUrl`, `net.fetchImage`, and `net.clearSiteLogins`.
/// Automatically attaches cookies from `CaptureWebDataStore` so authenticated recipe pages
/// and dish photos download cleanly.
final class NativeNetworkService {
    static let maxHtmlBytes = 5 * 1024 * 1024 // 5 MB (#3 §6.1)
    static let defaultMaxImageBytes = 15_728_640 // 15 MB (#3 §6.1)
    static let defaultTimeoutMs = 15_000
    static let maxRedirects = 5

    private let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.waitsForConnectivity = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpAdditionalHeaders = [
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
            "Accept-Language": Locale.preferredLanguages.prefix(2).joined(separator: ", "),
        ]
        self.session = URLSession(configuration: config)
    }

    // MARK: - net.fetchUrl

    func fetchUrl(urlString: String, timeoutMs: Int?) async throws -> [String: Any] {
        let url = try validateHTTPURL(urlString)
        try await SSRFGuard.validateURL(url)
        let timeoutSec = max(1.0, min(60.0, Double(timeoutMs ?? Self.defaultTimeoutMs) / 1000.0))

        var request = URLRequest(url: url, timeoutInterval: timeoutSec)
        request.setValue(
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            forHTTPHeaderField: "Accept"
        )
        await attachCaptureCookies(to: &request, url: url)

        let redirectDelegate = SafeRedirectDelegate(
            initialScheme: url.scheme?.lowercased() ?? "https",
            maxRedirects: Self.maxRedirects
        )

        let asyncBytes: URLSession.AsyncBytes
        let response: URLResponse
        do {
            (asyncBytes, response) = try await session.bytes(for: request, delegate: redirectDelegate)
        } catch let bridgeErr as BridgeError {
            throw bridgeErr
        } catch {
            if let redirectErr = redirectDelegate.takeError() {
                throw redirectErr
            }
            throw BridgeError.netFailed("Network request failed: \(error.localizedDescription)")
        }

        if let redirectErr = redirectDelegate.takeError() {
            asyncBytes.task.cancel()
            throw redirectErr
        }

        guard let http = response as? HTTPURLResponse else {
            asyncBytes.task.cancel()
            throw BridgeError.netFailed("Non-HTTP response received")
        }

        let status = http.statusCode
        let finalUrl = http.url?.absoluteString ?? urlString
        let rawContentType = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        let mimeType = rawContentType
            .split(separator: ";")
            .first?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased() ?? ""

        let ok = (200..<300).contains(status)
        let isTextContent = mimeType.isEmpty ||
            mimeType.hasPrefix("text/") ||
            mimeType.contains("html") ||
            mimeType.contains("xml") ||
            mimeType.contains("json")

        let html: String
        if isTextContent {
            let data: Data
            do {
                data = try await Self.readStream(
                    asyncBytes,
                    maxBytes: Self.maxHtmlBytes,
                    expectedContentLength: http.expectedContentLength,
                    abortIfOverLimit: false
                )
            } catch {
                throw BridgeError.netFailed("Failed while reading response body: \(error.localizedDescription)")
            }

            if !data.isEmpty {
                html = String(data: data, encoding: .utf8)
                    ?? String(data: data, encoding: .isoLatin1)
                    ?? ""
            } else {
                html = ""
            }
        } else {
            asyncBytes.task.cancel()
            html = ""
        }

        let needsAuth = Self.detectNeedsAuth(
            status: status,
            requestedUrl: url,
            finalUrlString: finalUrl,
            html: html
        )

        var result: [String: Any] = [
            "ok": ok,
            "status": status,
            "finalUrl": finalUrl,
            "contentType": rawContentType,
            "html": html,
        ]
        if needsAuth {
            result["needsAuth"] = true
        }
        return result
    }

    // MARK: - net.fetchImage

    func fetchImage(urlString: String, maxBytes: Int?) async throws -> [String: Any] {
        let url = try validateHTTPURL(urlString)
        try await SSRFGuard.validateURL(url)
        let limit = max(1024, min(maxBytes ?? Self.defaultMaxImageBytes, Self.defaultMaxImageBytes))

        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("image/webp,image/avif,image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5", forHTTPHeaderField: "Accept")
        await attachCaptureCookies(to: &request, url: url)

        let redirectDelegate = SafeRedirectDelegate(
            initialScheme: url.scheme?.lowercased() ?? "https",
            maxRedirects: Self.maxRedirects
        )

        let asyncBytes: URLSession.AsyncBytes
        let response: URLResponse
        do {
            (asyncBytes, response) = try await session.bytes(for: request, delegate: redirectDelegate)
        } catch {
            return ["ok": false]
        }

        if redirectDelegate.takeError() != nil {
            asyncBytes.task.cancel()
            return ["ok": false]
        }

        guard let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode) else {
            asyncBytes.task.cancel()
            return ["ok": false]
        }

        if http.expectedContentLength > Int64(limit) {
            asyncBytes.task.cancel()
            return ["ok": false]
        }

        let data: Data
        do {
            data = try await Self.readStream(
                asyncBytes,
                maxBytes: limit,
                expectedContentLength: http.expectedContentLength,
                abortIfOverLimit: true
            )
        } catch {
            return ["ok": false]
        }

        guard !data.isEmpty, data.count <= limit else {
            return ["ok": false]
        }

        let rawContentType = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        let headerMime = rawContentType
            .split(separator: ";")
            .first?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased() ?? ""

        let sniffedMime = Self.sniffImageMimeType(data)
        let detectedMime: String
        if let sniffedMime {
            detectedMime = sniffedMime
        } else if headerMime.hasPrefix("image/") {
            detectedMime = headerMime
        } else {
            return ["ok": false]
        }

        guard detectedMime.hasPrefix("image/") else {
            return ["ok": false]
        }

        return [
            "ok": true,
            "base64": data.base64EncodedString(),
            "mimeType": detectedMime,
            "byteLength": data.count,
        ]
    }

    // MARK: - net.clearSiteLogins

    func clearSiteLogins() async {
        await CaptureWebDataStore.shared.clearAll()
    }

    // MARK: - Helpers

    private enum StreamCapError: Error {
        case exceededLimit
    }

    private static func readStream(
        _ asyncBytes: URLSession.AsyncBytes,
        maxBytes: Int,
        expectedContentLength: Int64,
        abortIfOverLimit: Bool
    ) async throws -> Data {
        var data = Data()
        if expectedContentLength > 0 {
            let reserve = Int(min(expectedContentLength, Int64(maxBytes)))
            data.reserveCapacity(reserve)
        }

        for try await byte in asyncBytes {
            if data.count >= maxBytes {
                asyncBytes.task.cancel()
                if abortIfOverLimit {
                    throw StreamCapError.exceededLimit
                }
                break
            }
            data.append(byte)
        }
        return data
    }

    private func validateHTTPURL(_ raw: String) throws -> URL {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              url.host != nil else {
            throw BridgeError.invalidParams("URL must be a valid http:// or https:// address")
        }
        return url
    }

    private func attachCaptureCookies(to request: inout URLRequest, url: URL) async {
        let cookies = await CaptureWebDataStore.shared.cookies(for: url)
        guard !cookies.isEmpty else { return }
        let headers = HTTPCookie.requestHeaderFields(with: cookies)
        for (field, value) in headers {
            request.setValue(value, forHTTPHeaderField: field)
        }
    }

    private static func detectNeedsAuth(
        status: Int,
        requestedUrl: URL,
        finalUrlString: String,
        html: String
    ) -> Bool {
        if status == 401 || status == 403 || status == 402 {
            return true
        }

        // Login redirect detection
        let requestedPath = requestedUrl.path.lowercased()
        if let finalUrl = URL(string: finalUrlString) {
            let finalPath = finalUrl.path.lowercased()
            let authPathMarkers = ["/login", "/signin", "/sign-in", "/sign_in", "/account", "/auth/", "/subscribe", "/paywall"]
            if finalPath != requestedPath && authPathMarkers.contains(where: { finalPath.contains($0) }) {
                return true
            }
        }

        // Lightweight paywall / login-gate heuristic when no Schema.org Recipe JSON-LD is present
        let sample = String(html.prefix(65_536)).lowercased()
        let hasRecipeSchema = sample.contains("\"@type\"") && sample.contains("recipe")
        if !hasRecipeSchema {
            let paywallMarkers = [
                "subscribers only",
                "subscriber-only",
                "create a free account to continue",
                "log in to view this recipe",
                "sign in to continue",
                "already a subscriber",
                "data-testid=\"paywall\"",
                "id=\"gateway-content\"",
                "nytcooking-paywall",
            ]
            if paywallMarkers.contains(where: { sample.contains($0) }) {
                return true
            }
        }

        return false
    }

    private static func sniffImageMimeType(_ data: Data) -> String? {
        let bytes = [UInt8](data.prefix(12))
        guard bytes.count >= 4 else { return nil }
        if bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
            return "image/jpeg"
        }
        if bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 {
            return "image/png"
        }
        if bytes[0] == 0x47 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x38 {
            return "image/gif"
        }
        if bytes.count >= 12 &&
            bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
            bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50 {
            return "image/webp"
        }
        if bytes.count >= 12 &&
            bytes[4] == 0x66 && bytes[5] == 0x74 && bytes[6] == 0x79 && bytes[7] == 0x70 {
            let brand = String(bytes: bytes[8..<12], encoding: .ascii) ?? ""
            if brand.hasPrefix("avif") || brand.hasPrefix("avis") {
                return "image/avif"
            }
            if brand.hasPrefix("heic") || brand.hasPrefix("heix") || brand.hasPrefix("mif1") {
                return "image/heic"
            }
        }
        return nil
    }
}

/// Per-request `URLSessionTaskDelegate` that validates every redirect hop against `SSRFGuard`,
/// enforces a 5-hop cap and `http`/`https`-only schemes, strips any carried `Cookie` header,
/// and recomputes matching cookies from `CaptureWebDataStore` (blocking cookie forwarding on
/// `https -> http` protocol downgrades).
private final class SafeRedirectDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private let maxRedirects: Int
    private var redirectCount = 0
    private var lastScheme: String
    private var storedError: Error?

    init(initialScheme: String, maxRedirects: Int) {
        self.lastScheme = initialScheme
        self.maxRedirects = maxRedirects
        super.init()
    }

    func takeError() -> Error? {
        lock.lock()
        defer { lock.unlock() }
        return storedError
    }

    private func recordError(_ error: Error) {
        lock.lock()
        if storedError == nil {
            storedError = error
        }
        lock.unlock()
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        lock.lock()
        redirectCount += 1
        let count = redirectCount
        let priorScheme = response.url?.scheme?.lowercased() ?? lastScheme
        lock.unlock()

        if count > maxRedirects {
            recordError(BridgeError.netFailed("Too many HTTP redirects (max \(maxRedirects))"))
            completionHandler(nil)
            return
        }

        guard let newURL = request.url,
              let newScheme = newURL.scheme?.lowercased(),
              (newScheme == "http" || newScheme == "https"),
              newURL.host != nil else {
            recordError(BridgeError.netFailed("Blocked redirect to unsupported URL scheme"))
            completionHandler(nil)
            return
        }

        let isDowngrade = (priorScheme == "https" && newScheme == "http")

        lock.lock()
        lastScheme = newScheme
        lock.unlock()

        Task {
            do {
                try await SSRFGuard.validateURL(newURL)
            } catch {
                self.recordError(error)
                completionHandler(nil)
                return
            }

            var sanitizedRequest = request
            // Always strip Cookie header on redirect to prevent cross-origin & downgrade leakage
            sanitizedRequest.setValue(nil, forHTTPHeaderField: "Cookie")

            // Recompute cookies for newURL only when not downgrading https -> http
            if !isDowngrade {
                let cookies = await CaptureWebDataStore.shared.cookies(for: newURL)
                if !cookies.isEmpty {
                    let headers = HTTPCookie.requestHeaderFields(with: cookies)
                    for (field, value) in headers {
                        sanitizedRequest.setValue(value, forHTTPHeaderField: field)
                    }
                }
            }

            completionHandler(sanitizedRequest)
        }
    }
}

