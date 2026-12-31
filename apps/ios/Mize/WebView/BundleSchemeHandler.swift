import Foundation
import WebKit

/// Custom `WKURLSchemeHandler` serving Mize's offline Vite bundle from `Bundle.main/WebBundle/`
/// at origin `mize-app://app/` with accurate MIME types and SPA fallback to `index.html`
/// for client-side routes (`/recipe/...`, `/meals`, `/grocery`, `/meal/...`, `/sync/...`).
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "mize-app"
    static let host = "app"
    static let entryURL = URL(string: "mize-app://app/")!

    private let bundleRootURL: URL?

    override init() {
        if let folderURL = Bundle.main.resourceURL?.appendingPathComponent("WebBundle", isDirectory: true),
           FileManager.default.fileExists(atPath: folderURL.path) {
            self.bundleRootURL = folderURL.standardizedFileURL
        } else {
            self.bundleRootURL = Bundle.main.url(forResource: "WebBundle", withExtension: nil)?.standardizedFileURL
        }
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let requestURL = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        guard let bundleRootURL else {
            respondWithMissingBundle(url: requestURL, task: urlSchemeTask)
            return
        }

        let resolvedFile = resolveBundleFile(for: requestURL, root: bundleRootURL)
        guard let fileURL = resolvedFile,
              let data = try? Data(contentsOf: fileURL) else {
            respondNotFound(url: requestURL, task: urlSchemeTask)
            return
        }

        let mimeType = Self.mimeType(forPathExtension: fileURL.pathExtension)
        let headers: [String: String] = [
            "Content-Type": Self.contentTypeHeader(for: mimeType),
            "Content-Length": String(data.count),
            "Cache-Control": fileURL.pathExtension.lowercased() == "html"
                ? "no-cache"
                : "public, max-age=31536000, immutable",
        ]

        guard let response = HTTPURLResponse(
            url: requestURL,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            urlSchemeTask.didFailWithError(URLError(.cannotDecodeContentData))
            return
        }

        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Synchronous local bundle reads finish immediately; nothing to cancel.
    }

    // MARK: - Path Resolution & SPA Fallback

    private func resolveBundleFile(for requestURL: URL, root: URL) -> URL? {
        let rawPath = requestURL.path
        let trimmed = rawPath.trimmingCharacters(in: CharacterSet(charactersIn: "/"))

        if !trimmed.isEmpty {
            let candidate = root.appendingPathComponent(trimmed).standardizedFileURL
            // Guard against path traversal outside WebBundle/
            if candidate.path.hasPrefix(root.path + "/") {
                var isDir: ObjCBool = false
                if FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDir) {
                    if !isDir.boolValue {
                        return candidate
                    }
                    let nestedIndex = candidate.appendingPathComponent("index.html")
                    if FileManager.default.fileExists(atPath: nestedIndex.path) {
                        return nestedIndex
                    }
                }
            }

            // If the path explicitly asks for a missing static asset (has a file extension),
            // return 404 instead of serving index.html as JS/CSS/image.
            let ext = URL(fileURLWithPath: trimmed).pathExtension
            if !ext.isEmpty && ext.lowercased() != "html" {
                return nil
            }
        }

        // SPA fallback to WebBundle/index.html for `/`, `/recipe/...`, `/meals`, `/grocery`, `/meal/...`, `/sync/...`
        let indexURL = root.appendingPathComponent("index.html")
        return FileManager.default.fileExists(atPath: indexURL.path) ? indexURL : nil
    }

    private func respondNotFound(url: URL, task: WKURLSchemeTask) {
        let body = Data("Not Found".utf8)
        let response = HTTPURLResponse(
            url: url,
            statusCode: 404,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": "text/plain; charset=utf-8",
                "Content-Length": String(body.count),
            ]
        )!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    private func respondWithMissingBundle(url: URL, task: WKURLSchemeTask) {
        let html = """
        <!doctype html>
        <html lang="en">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Mize WebBundle Missing</title>
        <style>body{font-family:-apple-system,sans-serif;background:#24150b;color:#f5ede3;padding:32px;line-height:1.5}code{background:#3a2416;padding:2px 6px;border-radius:4px}</style>
        </head>
        <body><h1>WebBundle not built</h1><p>Run <code>pnpm build:ios-web &amp;&amp; pnpm build:share-extractor</code> before building the iOS app in Xcode.</p></body>
        </html>
        """
        let body = Data(html.utf8)
        let response = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: [
                "Content-Type": "text/html; charset=utf-8",
                "Content-Length": String(body.count),
            ]
        )!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    // MARK: - MIME Types

    static func mimeType(forPathExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html"
        case "js", "mjs": return "application/javascript"
        case "css": return "text/css"
        case "json", "webmanifest": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "avif": return "image/avif"
        case "gif": return "image/gif"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "wasm": return "application/wasm"
        case "txt": return "text/plain"
        case "xml": return "application/xml"
        default: return "application/octet-stream"
        }
    }

    private static func contentTypeHeader(for mimeType: String) -> String {
        if mimeType.hasPrefix("text/") ||
           mimeType == "application/javascript" ||
           mimeType == "application/json" ||
           mimeType == "image/svg+xml" {
            return "\(mimeType); charset=utf-8"
        }
        return mimeType
    }
}
