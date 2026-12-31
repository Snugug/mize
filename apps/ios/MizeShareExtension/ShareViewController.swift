import Foundation
import ObjectiveC
import UIKit
import UniformTypeIdentifiers

/// iOS Share Extension (`MizeShareExtension`) receiving Safari web pages (via `share-extractor.js`
/// `NSExtensionJavaScriptPreprocessingFile`), URLs, text, images (up to 6), and `.mizerecipe` /
/// `.recipebook` files. Writes an atomic `NativeHandoffEnvelope` to App Group
/// `group.app.mize.shared/handoffs/` and opens the host app via `mize://handoff`.
final class ShareViewController: UIViewController {
    private static let maxImages = 6
    private static let maxImageDimension: CGFloat = 1200
    private static let handoffURL = URL(string: "mize://handoff")!
    private static let recipeTypeID = "app.mize.recipe"
    private static let recipeBookTypeID = "app.mize.recipebook"

    private var hasStartedProcessing = false

    override func viewDidLoad() {
        super.viewDidLoad()
        setupStatusOverlay()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !hasStartedProcessing else { return }
        hasStartedProcessing = true

        Task { @MainActor in
            await processShareItems()
        }
    }

    // MARK: - Minimal Translucent Overlay UI

    private func setupStatusOverlay() {
        view.backgroundColor = UIColor.black.withAlphaComponent(0.28)

        let card = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
        card.translatesAutoresizingMaskIntoConstraints = false
        card.layer.cornerRadius = 16
        card.clipsToBounds = true

        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimating()

        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.text = "Saving to Mize…"
        label.font = .preferredFont(forTextStyle: .headline)
        label.textColor = .label

        let stack = UIStackView(arrangedSubviews: [spinner, label])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .horizontal
        stack.spacing = 12
        stack.alignment = .center

        card.contentView.addSubview(stack)
        view.addSubview(card)

        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),

            stack.topAnchor.constraint(equalTo: card.contentView.topAnchor, constant: 18),
            stack.bottomAnchor.constraint(equalTo: card.contentView.bottomAnchor, constant: -18),
            stack.leadingAnchor.constraint(equalTo: card.contentView.leadingAnchor, constant: 22),
            stack.trailingAnchor.constraint(equalTo: card.contentView.trailingAnchor, constant: -22),
        ])
    }

    // MARK: - Share Extraction Pipeline

    private func processShareItems() async {
        guard let extensionItems = extensionContext?.inputItems as? [NSExtensionItem],
              !extensionItems.isEmpty else {
            finishExtension()
            return
        }

        let providers = extensionItems.flatMap { $0.attachments ?? [] }
        let sharedTitle = extensionItems
            .compactMap { $0.attributedTitle?.string ?? $0.attributedContentText?.string }
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first(where: { !$0.isEmpty })

        if let payload = await extractPayload(from: providers, titleHint: sharedTitle) {
            do {
                try HandoffQueue.shared.enqueue(payload: payload)
                await openHostApp()
            } catch {
                // Even if disk write fails, complete extension cleanly without hanging host app
            }
        }

        finishExtension()
    }

    private func extractPayload(
        from providers: [NSItemProvider],
        titleHint: String?
    ) async -> [String: Any]? {
        // 1. Safari JavaScript preprocessing (`scrapedPage` from share-extractor.js)
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.propertyList.identifier) {
            if let scrapedPage = await loadScrapedPage(from: provider) {
                return [
                    "kind": "scraped-page",
                    "page": scrapedPage,
                ]
            }
        }

        // 2. `.mizerecipe` / `.recipebook` files
        for provider in providers {
            if let filePayload = await loadMizeFile(from: provider) {
                return filePayload
            }
        }

        // 3. Images (up to 6, resized JPEG raw base64)
        let imageProviders = providers.filter {
            $0.hasItemConformingToTypeIdentifier(UTType.image.identifier)
        }
        if !imageProviders.isEmpty {
            var encodedImages: [[String: Any]] = []
            for (index, provider) in imageProviders.prefix(Self.maxImages).enumerated() {
                if let encoded = await loadEncodedImage(from: provider, fallbackIndex: index + 1) {
                    encodedImages.append(encoded)
                }
            }
            if !encodedImages.isEmpty {
                return [
                    "kind": "images",
                    "images": encodedImages,
                ]
            }
        }

        // 4. Web URLs
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            if let url = await loadURL(from: provider) {
                let scheme = url.scheme?.lowercased() ?? ""
                if scheme == "http" || scheme == "https" {
                    var payload: [String: Any] = [
                        "kind": "url",
                        "url": url.absoluteString,
                    ]
                    if let titleHint, !titleHint.isEmpty, titleHint != url.absoluteString {
                        payload["title"] = titleHint
                    }
                    return payload
                } else if url.isFileURL, let filePayload = Self.readMizeFileIfSupported(url) {
                    return filePayload
                }
            }
        }

        // 5. Plain text (or single URL shared as plain text)
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = await loadText(from: provider) {
                let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { continue }

                if let singleURL = Self.extractSingleHTTPURL(from: trimmed) {
                    var payload: [String: Any] = [
                        "kind": "url",
                        "url": singleURL.absoluteString,
                    ]
                    if let titleHint, !titleHint.isEmpty, titleHint != singleURL.absoluteString {
                        payload["title"] = titleHint
                    }
                    return payload
                }

                return [
                    "kind": "text",
                    "text": trimmed,
                ]
            }
        }

        return nil
    }

    // MARK: - Provider Loaders

    private func loadScrapedPage(from provider: NSItemProvider) async -> [String: Any]? {
        guard let item = await loadItem(from: provider, typeIdentifier: UTType.propertyList.identifier),
              let dict = item as? [String: Any],
              let jsResults = dict[NSExtensionJavaScriptPreprocessingResultsKey] as? [String: Any],
              let scrapedPage = jsResults["scrapedPage"] as? [String: Any] else {
            return nil
        }
        return scrapedPage
    }

    private func loadMizeFile(from provider: NSItemProvider) async -> [String: Any]? {
        let candidateTypes = [
            Self.recipeTypeID,
            Self.recipeBookTypeID,
            UTType.json.identifier,
            UTType.fileURL.identifier,
            UTType.data.identifier,
        ]

        for typeId in candidateTypes where provider.hasItemConformingToTypeIdentifier(typeId) {
            guard let item = await loadItem(from: provider, typeIdentifier: typeId) else { continue }

            if let fileURL = item as? URL {
                if let payload = Self.readMizeFileIfSupported(fileURL) {
                    return payload
                }
            } else if let data = item as? Data,
                      (typeId == Self.recipeTypeID || typeId == Self.recipeBookTypeID),
                      let content = String(data: data, encoding: .utf8) {
                let defaultExt = typeId == Self.recipeBookTypeID ? "recipebook" : "mizerecipe"
                let baseName = provider.suggestedName ?? "shared"
                let filename = baseName.hasSuffix(".\(defaultExt)") ? baseName : "\(baseName).\(defaultExt)"
                return [
                    "kind": "file",
                    "filename": filename,
                    "content": content,
                ]
            }
        }

        return nil
    }

    private static func readMizeFileIfSupported(_ url: URL) -> [String: Any]? {
        let ext = url.pathExtension.lowercased()
        guard ext == "mizerecipe" || ext == "recipebook" else {
            return nil
        }
        let didAccess = url.startAccessingSecurityScopedResource()
        defer {
            if didAccess { url.stopAccessingSecurityScopedResource() }
        }
        guard let data = try? Data(contentsOf: url),
              let content = String(data: data, encoding: .utf8) else {
            return nil
        }
        return [
            "kind": "file",
            "filename": url.lastPathComponent,
            "content": content,
        ]
    }

    private func loadEncodedImage(
        from provider: NSItemProvider,
        fallbackIndex: Int
    ) async -> [String: Any]? {
        guard let item = await loadItem(from: provider, typeIdentifier: UTType.image.identifier) else {
            return nil
        }

        let image: UIImage?
        var filename = provider.suggestedName

        if let uiImage = item as? UIImage {
            image = uiImage
        } else if let fileURL = item as? URL {
            let didAccess = fileURL.startAccessingSecurityScopedResource()
            defer {
                if didAccess { fileURL.stopAccessingSecurityScopedResource() }
            }
            filename = filename ?? fileURL.lastPathComponent
            if let data = try? Data(contentsOf: fileURL) {
                image = UIImage(data: data)
            } else {
                image = nil
            }
        } else if let data = item as? Data {
            image = UIImage(data: data)
        } else {
            image = nil
        }

        guard let image,
              let jpegData = Self.encodeResizedJPEG(image, maxDimension: Self.maxImageDimension) else {
            return nil
        }

        var entry: [String: Any] = [
            "base64": jpegData.base64EncodedString(),
            "mimeType": "image/jpeg",
        ]
        if let filename, !filename.isEmpty {
            entry["filename"] = filename
        } else {
            entry["filename"] = "shared-image-\(fallbackIndex).jpg"
        }
        return entry
    }

    private func loadURL(from provider: NSItemProvider) async -> URL? {
        guard let item = await loadItem(from: provider, typeIdentifier: UTType.url.identifier) else {
            return nil
        }
        if let url = item as? URL {
            return url
        }
        if let str = item as? String {
            return URL(string: str)
        }
        if let data = item as? Data, let str = String(data: data, encoding: .utf8) {
            return URL(string: str)
        }
        return nil
    }

    private func loadText(from provider: NSItemProvider) async -> String? {
        guard let item = await loadItem(from: provider, typeIdentifier: UTType.plainText.identifier) else {
            return nil
        }
        if let str = item as? String {
            return str
        }
        if let data = item as? Data {
            return String(data: data, encoding: .utf8)
        }
        return nil
    }

    private func loadItem(from provider: NSItemProvider, typeIdentifier: String) async -> NSSecureCoding? {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: typeIdentifier, options: nil) { item, _ in
                continuation.resume(returning: item)
            }
        }
    }

    // MARK: - Open Host App (`mize://handoff`) & Complete

    private func openHostApp() async {
        let url = Self.handoffURL

        // Walk the responder chain to reach UIApplication safely under APPLICATION_EXTENSION_API_ONLY=YES
        let selector = sel_registerName("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: selector) {
                typealias OpenURLIMP = @convention(c) (
                    AnyObject,
                    Selector,
                    NSURL,
                    NSDictionary,
                    (@convention(block) (Bool) -> Void)?
                ) -> Void
                if let imp = current.method(for: selector) {
                    let fn = unsafeBitCast(imp, to: OpenURLIMP.self)
                    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                        let gate = ContinuationGate(continuation: continuation)
                        fn(current, selector, url as NSURL, [:]) { _ in
                            gate.resumeOnce()
                        }
                        // Safety timeout so extension never hangs if SpringBoard drops the callback
                        Task { @MainActor in
                            try? await Task.sleep(nanoseconds: 400_000_000)
                            gate.resumeOnce()
                        }
                    }
                    return
                }
            }
            responder = current.next
        }

        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            if let context = extensionContext {
                context.open(url) { _ in
                    continuation.resume()
                }
            } else {
                continuation.resume()
            }
        }
    }

    private final class ContinuationGate: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<Void, Never>?

        init(continuation: CheckedContinuation<Void, Never>) {
            self.continuation = continuation
        }

        func resumeOnce() {
            lock.lock()
            let cont = continuation
            continuation = nil
            lock.unlock()
            cont?.resume()
        }
    }

    private func finishExtension() {
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }

    // MARK: - Utilities

    private static func extractSingleHTTPURL(from text: String) -> URL? {
        guard !text.contains(where: \.isWhitespace),
              let url = URL(string: text),
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              url.host != nil else {
            return nil
        }
        return url
    }

    private static func encodeResizedJPEG(
        _ image: UIImage,
        maxDimension: CGFloat,
        quality: CGFloat = 0.82
    ) -> Data? {
        let size = image.size
        let longest = max(size.width, size.height)
        guard longest > 0 else { return nil }

        let target: UIImage
        if longest > maxDimension {
            let scale = maxDimension / longest
            let newSize = CGSize(
                width: (size.width * scale).rounded(),
                height: (size.height * scale).rounded()
            )
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1.0
            let renderer = UIGraphicsImageRenderer(size: newSize, format: format)
            target = renderer.image { _ in
                image.draw(in: CGRect(origin: .zero, size: newSize))
            }
        } else {
            target = image
        }

        return target.jpegData(compressionQuality: quality)
    }
}
