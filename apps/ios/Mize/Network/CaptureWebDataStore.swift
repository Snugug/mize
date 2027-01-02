import Foundation
import WebKit

/// Dedicated persistent `WKWebsiteDataStore` for authenticated recipe capture
/// (`net.captureAuthenticatedPage`) and authenticated image fetching (`net.fetchImage`).
///
/// Kept strictly isolated from `WKWebsiteDataStore.default()` so user logins on
/// recipe publishers (NYT Cooking, America's Test Kitchen, etc.) persist across app
/// launches and can be wiped cleanly via `net.clearSiteLogins` without affecting
/// Mize's own origin or data.
@MainActor
final class CaptureWebDataStore {
    static let shared = CaptureWebDataStore()

    private static let storeIdentifier = UUID(uuidString: "A6E3B7F1-4D2C-4E8A-9B1F-7C3D5E2A8F01")!

    let dataStore: WKWebsiteDataStore

    private init() {
        self.dataStore = WKWebsiteDataStore(forIdentifier: Self.storeIdentifier)
    }

    /// Returns all persisted cookies matching `url` so `URLSession` requests (such as `net.fetchImage`
    /// or `net.fetchUrl`) can authenticate seamlessly against logged-in recipe sites.
    func cookies(for url: URL) async -> [HTTPCookie] {
        let allCookies = await dataStore.httpCookieStore.allCookies()
        guard let host = url.host?.lowercased() else { return [] }
        let path = url.path.isEmpty ? "/" : url.path
        let isSecure = url.scheme?.lowercased() == "https"
        let now = Date()

        return allCookies.filter { cookie in
            if let expires = cookie.expiresDate, expires < now {
                return false
            }
            if cookie.isSecure && !isSecure {
                return false
            }
            let domain = cookie.domain.lowercased()
            let domainMatches: Bool
            if domain.hasPrefix(".") {
                let suffix = String(domain.dropFirst())
                domainMatches = host == suffix || host.hasSuffix(domain)
            } else {
                // RFC 6265 §5.1.3: host-only cookies (no leading dot) match exact host only
                domainMatches = host == domain
            }
            guard domainMatches else { return false }

            let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
            return path == cookiePath ||
                path.hasPrefix(cookiePath.hasSuffix("/") ? cookiePath : cookiePath + "/")
        }
    }

    /// Wipes all cookies, localStorage, IndexedDB, and caches for the authenticated capture WebView.
    func clearAll() async {
        let allTypes = WKWebsiteDataStore.allWebsiteDataTypes()
        await dataStore.removeData(ofTypes: allTypes, modifiedSince: .distantPast)
    }
}
