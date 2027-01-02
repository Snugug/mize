import Foundation
import ImageIO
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
    private static let maxFileBytes = 25 * 1024 * 1024 // 25 MB
    private static let maxTextBytes = 200 * 1024 // 200 KB
    private static let maxScrapedPageBytes = 512 * 1024 // 512 KB
    private static let maxImageInputBytes = 25 * 1024 * 1024 // 25 MB
    private static let maxURLLength = 4096
    private static let maxTitleLength = 512
    private static let maxFilenameLength = 128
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
            .map { String($0.prefix(Self.maxTitleLength)) }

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

        // 3. Images (up to 6, downsampled JPEG raw base64 via CGImageSource)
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
                if (scheme == "http" || scheme == "https"), url.absoluteString.count <= Self.maxURLLength {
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
                guard !trimmed.isEmpty, trimmed.utf8.count <= Self.maxTextBytes else { continue }

                if let singleURL = Self.extractSingleHTTPURL(from: trimmed),
                   singleURL.absoluteString.count <= Self.maxURLLength {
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
              let scrapedPage = jsResults["scrapedPage"] as? [String: Any],
              JSONSerialization.isValidJSONObject(scrapedPage),
              let serialized = try? JSONSerialization.data(withJSONObject: scrapedPage, options: []),
              serialized.count <= Self.maxScrapedPageBytes else {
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
                      data.count > 0,
                      data.count <= Self.maxFileBytes,
                      let content = String(data: data, encoding: .utf8) {
                let defaultExt = typeId == Self.recipeBookTypeID ? "recipebook" : "mizerecipe"
                let rawName = provider.suggestedName ?? "shared.\(defaultExt)"
                let filename = Self.sanitizeFilename(rawName, requiredExtension: defaultExt)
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
        // Pre-read size cap check (<= 25 MB) before loading into extension memory
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true,
              let fileSize = values.fileSize,
              fileSize > 0,
              fileSize <= Self.maxFileBytes else {
            return nil
        }
        guard let data = try? Data(contentsOf: url),
              data.count <= Self.maxFileBytes,
              let content = String(data: data, encoding: .utf8) else {
            return nil
        }
        let filename = Self.sanitizeFilename(url.lastPathComponent, requiredExtension: ext)
        return [
            "kind": "file",
            "filename": filename,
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

        var rawFilename = provider.suggestedName
        let jpegData: Data?

        if let fileURL = item as? URL {
            let didAccess = fileURL.startAccessingSecurityScopedResource()
            defer {
                if didAccess { fileURL.stopAccessingSecurityScopedResource() }
            }
            rawFilename = rawFilename ?? fileURL.lastPathComponent
            if let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
               values.isRegularFile == true,
               let fileSize = values.fileSize,
               fileSize > 0,
               fileSize <= Self.maxImageInputBytes {
                jpegData = Self.downsampleImageToJPEG(fromURL: fileURL, maxPixelSize: Int(Self.maxImageDimension))
            } else {
                jpegData = nil
            }
        } else if let data = item as? Data {
            if data.count > 0 && data.count <= Self.maxImageInputBytes {
                jpegData = Self.downsampleImageToJPEG(fromData: data, maxPixelSize: Int(Self.maxImageDimension))
            } else {
                jpegData = nil
            }
        } else if let uiImage = item as? UIImage {
            jpegData = Self.encodeResizedJPEG(uiImage, maxDimension: Self.maxImageDimension)
        } else {
            jpegData = nil
        }

        guard let jpegData, !jpegData.isEmpty else {
            return nil
        }

        let fallbackName = "shared-image-\(fallbackIndex).jpg"
        let safeFilename = Self.sanitizeFilename(rawFilename ?? fallbackName, requiredExtension: "jpg")

        return [
            "base64": jpegData.base64EncodedString(),
            "mimeType": "image/jpeg",
            "filename": safeFilename,
        ]
    }

    private func loadURL(from provider: NSItemProvider) async -> URL? {
        guard let item = await loadItem(from: provider, typeIdentifier: UTType.url.identifier) else {
            return nil
        }
        if let url = item as? URL {
            return url
        }
        if let str = item as? String, str.count <= Self.maxURLLength {
            return URL(string: str)
        }
        if let data = item as? Data,
           data.count <= Self.maxURLLength,
           let str = String(data: data, encoding: .utf8) {
            return URL(string: str)
        }
        return nil
    }

    private func loadText(from provider: NSItemProvider) async -> String? {
        guard let item = await loadItem(from: provider, typeIdentifier: UTType.plainText.identifier) else {
            return nil
        }
        if let str = item as? String {
            return str.utf8.count <= Self.maxTextBytes ? str : nil
        }
        if let data = item as? Data {
            guard data.count <= Self.maxTextBytes else { return nil }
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

        // Walk the responder chain to reach UIApplication safely under APPLICATION_EXTENSION_API_ONLY=YES,
        // verifying the responder is strictly a UIApplication instance before IMP invocation.
        let selector = sel_registerName("openURL:options:completionHandler:")
        let uiApplicationClass: AnyClass? = NSClassFromString("UIApplication")
        var responder: UIResponder? = self
        while let current = responder {
            if let appClass = uiApplicationClass,
               current.isKind(of: appClass),
               current.responds(to: selector) {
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

    private static func sanitizeFilename(_ raw: String, requiredExtension: String) -> String {
        let base = URL(fileURLWithPath: raw).lastPathComponent
        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|")
            .union(.controlCharacters)
            .union(.illegalCharacters)

        var filtered: [UnicodeScalar] = []
        filtered.reserveCapacity(base.unicodeScalars.count)
        for scalar in base.unicodeScalars {
            let v = scalar.value
            let isBidi =
                (v >= 0x202A && v <= 0x202E) ||
                (v >= 0x2066 && v <= 0x2069) ||
                v == 0x200E || v == 0x200F || v == 0x061C
            if isBidi {
                continue
            }
            if forbidden.contains(scalar) {
                filtered.append("-")
            } else {
                filtered.append(scalar)
            }
        }

        let cleaned = String(String.UnicodeScalarView(filtered))
            .trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        let parsed = URL(fileURLWithPath: cleaned)
        var stem = parsed.pathExtension.isEmpty
            ? cleaned
            : parsed.deletingPathExtension().lastPathComponent
        stem = stem.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        if stem.isEmpty || stem == "." || stem == ".." {
            stem = "shared"
        }

        let maxStemLen = max(1, Self.maxFilenameLength - requiredExtension.count - 1)
        if stem.count > maxStemLen {
            stem = String(stem.prefix(maxStemLen))
                .trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
            if stem.isEmpty {
                stem = "shared"
            }
        }

        return "\(stem).\(requiredExtension)"
    }

    /// Memory-safe downsampling using ImageIO (`CGImageSourceCreateThumbnailAtIndex`) so large
    /// camera photos never decode full uncompressed bitmaps inside the ~120 MB Share Extension limit.
    private static func downsampleImageToJPEG(
        fromURL url: URL,
        maxPixelSize: Int,
        quality: CGFloat = 0.82
    ) -> Data? {
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, sourceOptions as CFDictionary) else {
            return nil
        }
        return encodeThumbnailJPEG(from: source, maxPixelSize: maxPixelSize, quality: quality)
    }

    private static func downsampleImageToJPEG(
        fromData data: Data,
        maxPixelSize: Int,
        quality: CGFloat = 0.82
    ) -> Data? {
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else {
            return nil
        }
        return encodeThumbnailJPEG(from: source, maxPixelSize: maxPixelSize, quality: quality)
    }

    private static func encodeThumbnailJPEG(
        from source: CGImageSource,
        maxPixelSize: Int,
        quality: CGFloat
    ) -> Data? {
        let thumbOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
            return nil
        }
        return UIImage(cgImage: cgImage).jpegData(compressionQuality: quality)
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
