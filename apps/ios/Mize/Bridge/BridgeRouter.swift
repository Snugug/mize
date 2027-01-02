import AuthenticationServices
import Foundation
import SafariServices
import UIKit
import WebKit

/// Central JSON-RPC router bridging `window.webkit.messageHandlers.mizeBridge` to all 53 native
/// iOS capabilities and pushing the 4 native event channels (`native:handoff`, `app.deepLink`,
/// `app.backPressed`, `llm:downloadProgress`) to `window.__mizeNativeEvent`.
final class BridgeRouter: NSObject, WKScriptMessageHandler {
    static let messageHandlerName = "mizeBridge"
    private static let maxIncomingURLLength = 2048
    private static let maxIncomingFileBytes = 25 * 1024 * 1024 // 25 MB
    private static let allowedIncomingFileExtensions: Set<String> = ["mizerecipe", "recipebook"]
    private static let allowedCustomSchemeHosts: Set<String> = [
        "handoff", "sync", "recipe", "meals", "grocery", "import",
    ]
    private static let allowedUniversalLinkHosts: Set<String> = [
        "mize.place", "www.mize.place", "mize.app", "www.mize.app",
    ]

    private let database: SQLiteDatabase?
    private let databaseInitError: Error?
    private let llmService: NativeLLMService
    private let scannerService: DocumentScannerService
    private let driveAuthService: GoogleDriveAuthService
    private let networkService: NativeNetworkService
    private let captureService: AuthenticatedCaptureService
    private let wakeLockService: WakeLockService
    private let fileShareService: FileShareService
    private let qrScannerService: QRScannerService
    private let handoffQueue: HandoffQueue

    private weak var webView: WKWebView?
    private weak var hostViewController: UIViewController?

    private let stateLock = NSLock()
    private var isWebContentLoaded = false
    private var pendingInitialDeepLink: String?

    @MainActor
    init(
        paths: StoragePaths = .shared,
        handoffQueue: HandoffQueue = .shared
    ) {
        do {
            self.database = try SQLiteDatabase(paths: paths)
            self.databaseInitError = nil
        } catch {
            self.database = nil
            self.databaseInitError = error
        }
        self.llmService = NativeLLMService()
        self.scannerService = DocumentScannerService()
        self.driveAuthService = GoogleDriveAuthService()
        self.networkService = NativeNetworkService()
        self.captureService = AuthenticatedCaptureService()
        self.wakeLockService = WakeLockService()
        self.fileShareService = FileShareService()
        self.qrScannerService = QRScannerService()
        self.handoffQueue = handoffQueue
        super.init()
    }

    @MainActor
    func attach(webView: WKWebView, hostViewController: UIViewController) {
        self.webView = webView
        self.hostViewController = hostViewController
    }

    @MainActor
    func markWebContentLoaded() {
        stateLock.lock()
        isWebContentLoaded = true
        stateLock.unlock()

        flushPendingHandoffsIfReady()
    }

    // MARK: - Incoming Deep Links & File Opens

    /// Handles `mize://`, Universal Links (`https://mize.place/...`, `https://mize.app/...`),
    /// and `.mizerecipe` / `.recipebook` document URLs.
    @MainActor
    func handleIncomingURL(_ url: URL) {
        if url.isFileURL {
            handleIncomingFileURL(url)
            return
        }

        let rawURL = url.absoluteString
        guard rawURL.count <= Self.maxIncomingURLLength,
              let scheme = url.scheme?.lowercased(),
              let host = url.host?.lowercased() else {
            return
        }

        if scheme == "mize" {
            guard Self.allowedCustomSchemeHosts.contains(host) else {
                return
            }
            if host == "handoff" {
                flushPendingHandoffsIfReady()
                return
            }
            deliverDeepLink(rawURL)
            return
        }

        // Universal Links must use HTTPS only (never plaintext HTTP)
        if scheme == "https" {
            if Self.allowedUniversalLinkHosts.contains(host) {
                deliverDeepLink(rawURL)
            }
        }
    }

    @MainActor
    func handleAppBecameActive() {
        flushPendingHandoffsIfReady()
    }

    @MainActor
    private func handleIncomingFileURL(_ fileURL: URL) {
        let ext = fileURL.pathExtension.lowercased()
        let didAccess = fileURL.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                fileURL.stopAccessingSecurityScopedResource()
            }
        }

        let resolvedURL = fileURL.resolvingSymlinksInPath().standardizedFileURL
        let isInboxCopy = Self.isInsideDocumentsInbox(resolvedURL)

        // Reject files inside App Group / Library / Application Support / Caches containers
        guard !Self.isInsideRestrictedContainer(resolvedURL) else {
            return
        }

        // Clean up Documents/Inbox copies once handled (whether valid or rejected)
        defer {
            if isInboxCopy {
                try? FileManager.default.removeItem(at: resolvedURL)
            }
        }

        guard Self.allowedIncomingFileExtensions.contains(ext) else {
            return
        }

        // Enforce regular file and <= 25 MB size cap BEFORE reading into memory
        guard let values = try? resolvedURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true,
              let fileSize = values.fileSize,
              fileSize > 0,
              fileSize <= Self.maxIncomingFileBytes else {
            return
        }

        guard let data = try? Data(contentsOf: resolvedURL),
              data.count <= Self.maxIncomingFileBytes,
              let content = String(data: data, encoding: .utf8) else {
            return
        }

        let rawName = resolvedURL.lastPathComponent
        let defaultMime = ext == "recipebook"
            ? "application/vnd.mize.recipebook+json"
            : "application/vnd.mize.recipe+json"
        let filename = FileShareService.sanitizeFilename(rawName, mimeType: defaultMime)
        let payload: [String: Any] = [
            "kind": "file",
            "filename": filename,
            "content": content,
        ]

        if let envelope = try? handoffQueue.enqueue(payload: payload) {
            stateLock.lock()
            let ready = isWebContentLoaded
            stateLock.unlock()
            if ready {
                // Consume so disk copy is removed when pushing live (#3 §6.3)
                let drained = handoffQueue.consumeAll()
                if drained.isEmpty {
                    pushEvent(.nativeHandoff, payload: envelope)
                } else {
                    for item in drained {
                        pushEvent(.nativeHandoff, payload: item)
                    }
                }
            }
        }
    }

    private static func isInsideDocumentsInbox(_ resolvedURL: URL) -> Bool {
        guard let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            return false
        }
        let inboxPath = docsDir
            .appendingPathComponent("Inbox", isDirectory: true)
            .resolvingSymlinksInPath()
            .standardizedFileURL
            .path
        let prefix = inboxPath.hasSuffix("/") ? inboxPath : inboxPath + "/"
        return resolvedURL.path.hasPrefix(prefix)
    }

    private static func isInsideRestrictedContainer(_ resolvedURL: URL) -> Bool {
        let path = resolvedURL.path
        var restrictedDirs: [URL] = [StoragePaths.shared.rootURL]
        if let libDir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first {
            restrictedDirs.append(libDir)
        }
        if let appSupportDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
            restrictedDirs.append(appSupportDir)
        }
        if let cachesDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first {
            restrictedDirs.append(cachesDir)
        }
        for dir in restrictedDirs {
            let canonical = dir.resolvingSymlinksInPath().standardizedFileURL.path
            let prefix = canonical.hasSuffix("/") ? canonical : canonical + "/"
            if path == canonical || path.hasPrefix(prefix) {
                return true
            }
        }
        return false
    }

    @MainActor
    private func deliverDeepLink(_ urlString: String) {
        stateLock.lock()
        let ready = isWebContentLoaded
        if !ready {
            pendingInitialDeepLink = urlString
        }
        stateLock.unlock()

        if ready {
            pushEvent(.appDeepLink, payload: ["url": urlString])
        }
    }

    @MainActor
    func flushPendingHandoffsIfReady() {
        stateLock.lock()
        let ready = isWebContentLoaded
        stateLock.unlock()
        guard ready else { return }

        let items = handoffQueue.consumeAll()
        for envelope in items {
            pushEvent(.nativeHandoff, payload: envelope)
        }
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == Self.messageHandlerName,
              let currentWebView = self.webView,
              message.webView === currentWebView,
              message.frameInfo.isMainFrame else {
            return
        }

        let origin = message.frameInfo.securityOrigin
        guard origin.protocol.lowercased() == BundleSchemeHandler.scheme,
              origin.host.lowercased() == BundleSchemeHandler.host,
              origin.port == 0 else {
            return
        }

        let request: NativeBridgeRequest
        do {
            request = try NativeBridgeRequest.parse(from: message.body)
        } catch let bridgeError as BridgeError {
            if let dict = message.body as? [String: Any], let id = dict["id"] as? String {
                reply(id: id, ok: false, payload: bridgeError.toJSONObject())
            }
            return
        } catch {
            return
        }

        Task.detached(priority: .userInitiated) { [weak self] in
            guard let self else { return }
            do {
                let result = try await self.dispatch(request)
                self.reply(id: request.id, ok: true, payload: result)
            } catch let bridgeErr as BridgeError {
                self.reply(id: request.id, ok: false, payload: bridgeErr.toJSONObject())
            } catch {
                let err = BridgeError.internalError(error.localizedDescription)
                self.reply(id: request.id, ok: false, payload: err.toJSONObject())
            }
        }
    }

    // MARK: - Exhaustive 53-Method RPC Dispatch

    private func dispatch(_ request: NativeBridgeRequest) async throws -> Any? {
        guard let method = NativeMethodName(rawValue: request.method) else {
            throw BridgeError.unknownMethod(request.method)
        }

        let params = request.params

        switch method {
        // MARK: db.* (32)
        case .dbAllRecipes:
            let db = try requireDatabase()
            return try db.allRecipes(includeDeleted: params.optionalBool("includeDeleted", default: false))

        case .dbGetRecipe:
            let db = try requireDatabase()
            return try db.getRecipe(id: try params.requiredString("id"))

        case .dbPutRecipe:
            let db = try requireDatabase()
            try db.putRecipe(try params.requiredObject("recipe"))
            return nil

        case .dbDeleteRecipe:
            let db = try requireDatabase()
            try db.deleteRecipe(
                id: try params.requiredString("id"),
                now: params.optionalInt64("now")
            )
            return nil

        case .dbAllMeals:
            let db = try requireDatabase()
            return try db.allMeals(includeDeleted: params.optionalBool("includeDeleted", default: false))

        case .dbGetMeal:
            let db = try requireDatabase()
            return try db.getMeal(id: try params.requiredString("id"))

        case .dbPutMeal:
            let db = try requireDatabase()
            try db.putMeal(try params.requiredObject("meal"))
            return nil

        case .dbDeleteMeal:
            let db = try requireDatabase()
            try db.deleteMeal(
                id: try params.requiredString("id"),
                now: params.optionalInt64("now")
            )
            return nil

        case .dbAllSessions:
            let db = try requireDatabase()
            return try db.allSessions()

        case .dbGetSession:
            let db = try requireDatabase()
            return try db.getSession(key: try params.requiredString("key"))

        case .dbPutSession:
            let db = try requireDatabase()
            try db.putSession(try params.requiredObject("session"))
            return nil

        case .dbDeleteSession:
            let db = try requireDatabase()
            try db.deleteSession(key: try params.requiredString("key"))
            return nil

        case .dbGetDraft:
            let db = try requireDatabase()
            return try db.getDraft(key: try params.requiredString("key"))

        case .dbPutDraft:
            let db = try requireDatabase()
            try db.putDraft(try params.requiredObject("draft"))
            return nil

        case .dbDeleteDraft:
            let db = try requireDatabase()
            try db.deleteDraft(key: try params.requiredString("key"))
            return nil

        case .dbAllDraftKeys:
            let db = try requireDatabase()
            return try db.allDraftKeys()

        case .dbGetImage:
            let db = try requireDatabase()
            return try db.getImage(hash: try params.requiredString("hash"))

        case .dbPutImage:
            let db = try requireDatabase()
            try db.putImage(try params.requiredObject("image"))
            return nil

        case .dbAllImageHashes:
            let db = try requireDatabase()
            return try db.allImageHashes()

        case .dbGetImagesByHashes:
            let db = try requireDatabase()
            return try db.getImagesByHashes(params.optionalStringArray("hashes"))

        case .dbGetGroceryList:
            let db = try requireDatabase()
            return try db.getGroceryList()

        case .dbPutGroceryList:
            let db = try requireDatabase()
            try db.putGroceryList(try params.requiredObject("grocery"))
            return nil

        case .dbMergeArchive:
            let db = try requireDatabase()
            return try db.mergeArchive(
                recipes: params.optionalObjectArray("recipes"),
                meals: params.optionalObjectArray("meals"),
                images: params.optionalObjectArray("images"),
                grocery: params.optionalObject("grocery"),
                sessions: params["sessions"] as? [[String: Any]]
            )

        case .dbPruneOrphanImages:
            let db = try requireDatabase()
            return try db.pruneOrphanImages()

        case .dbHasSecret:
            let db = try requireDatabase()
            return db.hasSecret(name: try params.requiredString("name"))

        case .dbPutSecret:
            let db = try requireDatabase()
            return db.putSecret(
                name: try params.requiredString("name"),
                plaintext: try params.requiredString("plaintext")
            )

        case .dbGetSecret:
            let db = try requireDatabase()
            return db.getSecret(name: try params.requiredString("name"))

        case .dbDeleteSecret:
            let db = try requireDatabase()
            db.deleteSecret(name: try params.requiredString("name"))
            return nil

        case .dbGetSyncMeta:
            let db = try requireDatabase()
            return try db.getSyncMeta(key: try params.requiredString("key"))

        case .dbPutSyncMeta:
            let db = try requireDatabase()
            try db.putSyncMeta(
                key: try params.requiredString("key"),
                valueJson: try params.requiredString("valueJson")
            )
            return nil

        case .dbDeleteSyncMeta:
            let db = try requireDatabase()
            try db.deleteSyncMeta(key: try params.requiredString("key"))
            return nil

        case .dbGetStorageInfo:
            let db = try requireDatabase()
            return db.getStorageInfo()

        // MARK: llm.* (4)
        case .llmAvailability:
            return llmService.availability()

        case .llmDownload:
            return llmService.download()

        case .llmPromptText:
            return try await llmService.promptText(
                systemPrompt: try params.requiredString("systemPrompt"),
                prompt: try params.requiredString("prompt"),
                responseSchema: params.optionalObject("responseSchema"),
                requestId: try params.requiredString("requestId"),
                maxOutputChars: params.optionalInt("maxOutputChars") ?? 16_000
            )

        case .llmCancel:
            await llmService.cancel(requestId: try params.requiredString("requestId"))
            return nil

        // MARK: scanner.* (2)
        case .scannerScanRecipePages:
            return try await scannerService.scanRecipePages(
                maxPages: params.optionalInt("maxPages") ?? 10,
                includeImages: params.optionalBool("includeImages", default: false),
                presenter: { [weak self] in self?.topPresentingViewController() }
            )

        case .scannerOcrImages:
            guard let images = params["images"] as? [[String: Any]] else {
                throw BridgeError.invalidParams("Missing required 'images' array")
            }
            return try await scannerService.ocrImages(images)

        // MARK: auth.* (3)
        case .authDriveStatus:
            return await driveAuthService.driveStatus()

        case .authDriveSignIn:
            let interactive = params.optionalBool("interactive", default: false)
            let loginHint = params.optionalString("loginHint")
            let forceAccountPicker = params.optionalBool("forceAccountPicker", default: false)
            return try await driveAuthService.driveSignIn(
                interactive: interactive,
                loginHint: loginHint,
                forceAccountPicker: forceAccountPicker,
                anchorProvider: { [weak self] in self?.presentationAnchor() }
            )

        case .authDriveSignOut:
            let revoke = params.optionalBool("revoke", default: true)
            await driveAuthService.driveSignOut(revoke: revoke)
            return nil

        // MARK: net.* (4)
        case .netFetchUrl:
            return try await networkService.fetchUrl(
                urlString: try params.requiredString("url"),
                timeoutMs: params.optionalInt("timeoutMs")
            )

        case .netFetchImage:
            return try await networkService.fetchImage(
                urlString: try params.requiredString("url"),
                maxBytes: params.optionalInt("maxBytes")
            )

        case .netCaptureAuthenticatedPage:
            return try await captureService.captureAuthenticatedPage(
                urlString: try params.requiredString("url"),
                presenter: { [weak self] in self?.topPresentingViewController() }
            )

        case .netClearSiteLogins:
            await networkService.clearSiteLogins()
            return nil

        // MARK: share.* (1)
        case .shareConsumePendingHandoffs:
            return ["items": handoffQueue.consumeAll()]

        // MARK: wakelock.* (1)
        case .wakelockSet:
            let enabled = try params.requiredBool("enabled")
            return await wakeLockService.setEnabled(enabled)

        // MARK: files.* (1)
        case .filesShare:
            return try await fileShareService.shareFile(
                filename: try params.requiredString("filename"),
                content: try params.requiredString("content"),
                mimeType: params.optionalString("mimeType") ?? "application/json",
                presenter: { [weak self] in self?.topPresentingViewController() }
            )

        // MARK: qr.* (1)
        case .qrScanSyncCode:
            return try await qrScannerService.scanSyncCode(
                presenter: { [weak self] in self?.topPresentingViewController() }
            )

        // MARK: app.* (4)
        case .appGetInitialDeepLink:
            stateLock.lock()
            let initial = pendingInitialDeepLink
            pendingInitialDeepLink = nil
            stateLock.unlock()
            return ["url": initial ?? NSNull()]

        case .appBackHandled:
            // Android hardware/gesture back ack; valid no-op on iOS
            return nil

        case .appOpenExternalUrl:
            let urlString = try params.requiredString("url")
            try await openExternalURL(urlString)
            return nil

        case .appGetCapabilities:
            return AppCapabilities.build(
                llmService: llmService,
                scannerService: scannerService,
                qrService: qrScannerService,
                driveAuthService: driveAuthService
            )
        }
    }

    // MARK: - Native -> JS Replies & Push Events (Main Thread, JSON-Serialized)

    private func reply(id: String, ok: Bool, payload: Any?) {
        let idLiteral = BridgeJSON.serializeLiteral(id)
        let okLiteral = ok ? "true" : "false"
        let payloadLiteral = BridgeJSON.serializeLiteral(payload)
        let js = "window.__mizeNativeCallback?.(\(idLiteral), \(okLiteral), \(payloadLiteral));"

        Task { @MainActor [weak self] in
            guard let webView = self?.webView,
                  BundleSchemeHandler.isAppOrigin(webView.url) else {
                return
            }
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func pushEvent(_ event: NativeEventName, payload: Any?) {
        let eventLiteral = BridgeJSON.serializeLiteral(event.rawValue)
        let payloadLiteral = BridgeJSON.serializeLiteral(payload)
        let js = "window.__mizeNativeEvent?.(\(eventLiteral), \(payloadLiteral));"

        Task { @MainActor [weak self] in
            guard let webView = self?.webView,
                  BundleSchemeHandler.isAppOrigin(webView.url) else {
                return
            }
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    // MARK: - External Browser & Presenter Helpers

    @MainActor
    func openExternalURL(_ urlString: String) throws {
        guard let url = URL(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https") else {
            throw BridgeError.invalidParams("External URL must use http:// or https://")
        }
        guard let presenter = topPresentingViewController() else {
            UIApplication.shared.open(url)
            return
        }
        let safariVC = SFSafariViewController(url: url)
        safariVC.preferredBarTintColor = UIColor(red: 0.141, green: 0.082, blue: 0.043, alpha: 1.0)
        safariVC.preferredControlTintColor = .white
        presenter.present(safariVC, animated: true)
    }

    @MainActor
    func topPresentingViewController() -> UIViewController? {
        var current = hostViewController
            ?? UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .flatMap(\.windows)
                .first(where: \.isKeyWindow)?
                .rootViewController

        while let presented = current?.presentedViewController {
            current = presented
        }
        return current
    }

    @MainActor
    private func presentationAnchor() -> ASPresentationAnchor? {
        hostViewController?.view.window
            ?? UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .flatMap(\.windows)
                .first(where: \.isKeyWindow)
    }

    private func requireDatabase() throws -> SQLiteDatabase {
        if let database {
            return database
        }
        throw BridgeError.internalError(
            "Native database failed to initialize: \(databaseInitError?.localizedDescription ?? "Unknown error")"
        )
    }
}
