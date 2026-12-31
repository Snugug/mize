import Foundation
import WebKit

/// CORS-free native HTTP client for `net.fetchUrl`, `net.fetchImage`, and `net.clearSiteLogins`.
/// Automatically attaches cookies from `CaptureWebDataStore` so authenticated recipe pages
/// and dish photos download cleanly.
final class NativeNetworkService {
    static let maxHtmlBytes = 5 * 1024 * 1024 // 5 MB (#3 §6.1)
    static let defaultMaxImageBytes = 15_728_640 // 15 MB (#3 §6.1)
    static let defaultTimeoutMs = 15_000

    private let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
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
        let timeoutSec = max(1.0, min(60.0, Double(timeoutMs ?? Self.defaultTimeoutMs) / 1000.0))

        var request = URLRequest(url: url, timeoutInterval: timeoutSec)
        request.setValue(
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            forHTTPHeaderField: "Accept"
        )
        await attachCaptureCookies(to: &request, url: url)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw BridgeError.netFailed("Network request failed: \(error.localizedDescription)")
        }

        guard let http = response as? HTTPURLResponse else {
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
        if isTextContent && !data.isEmpty {
            let cappedData = data.count > Self.maxHtmlBytes
                ? data.prefix(Self.maxHtmlBytes)
                : data
            html = String(data: cappedData, encoding: .utf8)
                ?? String(data: cappedData, encoding: .isoLatin1)
                ?? ""
        } else {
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
        let limit = max(1024, maxBytes ?? Self.defaultMaxImageBytes)

        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("image/webp,image/avif,image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5", forHTTPHeaderField: "Accept")
        await attachCaptureCookies(to: &request, url: url)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            return ["ok": false]
        }

        guard let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode),
              !data.isEmpty,
              data.count <= limit else {
            return ["ok": false]
        }

        let rawContentType = http.value(forHTTPHeaderField: "Content-Type") ?? ""
        let headerMime = rawContentType
            .split(separator: ";")
            .first?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased() ?? ""

        let detectedMime = headerMime.hasPrefix("image/")
            ? headerMime
            : (Self.sniffImageMimeType(data) ?? headerMime)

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
