import Foundation
import UIKit

/// Presents `UIActivityViewController` with a sanitized temporary file URL ONLY
/// (never an extra text item, so "Save to Files" writes only the `.mizerecipe` / `.recipebook` file).
@MainActor
final class FileShareService {
    static let maxShareContentBytes = 25 * 1024 * 1024 // 25 MB
    static let maxFilenameLength = 128
    private static let tempDirPrefix = "mize-share-"
    private static let allowedExtensions: Set<String> = ["mizerecipe", "recipebook", "json"]

    func shareFile(
        filename: String,
        content: String,
        mimeType: String,
        presenter: @MainActor () -> UIViewController?
    ) async throws -> [String: Any] {
        guard content.utf8.count <= Self.maxShareContentBytes else {
            throw BridgeError.invalidParams("File exceeds maximum share size of 25 MB")
        }
        guard let data = content.data(using: .utf8) else {
            throw BridgeError.invalidParams("File content is not valid UTF-8")
        }
        guard let hostVC = presenter() else {
            throw BridgeError.internalError("No active view controller to present share sheet")
        }

        let safeName = Self.sanitizeFilename(filename, mimeType: mimeType)
        let shareDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(Self.tempDirPrefix)\(UUID().uuidString)", isDirectory: true)
        let fileURL = shareDir.appendingPathComponent(safeName, isDirectory: false)

        do {
            try FileManager.default.createDirectory(
                at: shareDir,
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.complete]
            )
            try data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        } catch {
            try? FileManager.default.removeItem(at: shareDir)
            throw BridgeError.internalError("Failed to prepare file for sharing: \(error.localizedDescription)")
        }

        return await withCheckedContinuation { continuation in
            let activityVC = UIActivityViewController(
                activityItems: [fileURL],
                applicationActivities: nil
            )

            // Configure popover anchor for iPad safety
            if let popover = activityVC.popoverPresentationController {
                popover.sourceView = hostVC.view
                popover.sourceRect = CGRect(
                    x: hostVC.view.bounds.midX,
                    y: hostVC.view.bounds.midY,
                    width: 1,
                    height: 1
                )
                popover.permittedArrowDirections = []
            }

            var resumed = false
            activityVC.completionWithItemsHandler = { _, completed, _, _ in
                try? FileManager.default.removeItem(at: shareDir)
                guard !resumed else { return }
                resumed = true
                continuation.resume(returning: [
                    "outcome": completed ? "shared" : "cancelled",
                ])
            }

            hostVC.present(activityVC, animated: true)
        }
    }

    /// Removes stale `mize-share-*` temporary directories left behind if the app was terminated mid-share.
    nonisolated static func cleanupStaleTempDirectories(fileManager: FileManager = .default) {
        let tempDir = fileManager.temporaryDirectory
        guard let entries = try? fileManager.contentsOfDirectory(
            at: tempDir,
            includingPropertiesForKeys: nil,
            options: []
        ) else {
            return
        }
        for url in entries where url.lastPathComponent.hasPrefix(Self.tempDirPrefix) {
            try? fileManager.removeItem(at: url)
        }
    }

    nonisolated static func sanitizeFilename(_ raw: String, mimeType: String) -> String {
        let base = URL(fileURLWithPath: raw).lastPathComponent
        let forbiddenChars = CharacterSet(charactersIn: "/\\:*?\"<>|")
            .union(.controlCharacters)
            .union(.illegalCharacters)

        // Strip Unicode BiDi override / isolate controls (U+202A..U+202E, U+2066..U+2069, U+200E, U+200F, U+061C)
        var filteredScalars: [UnicodeScalar] = []
        filteredScalars.reserveCapacity(base.unicodeScalars.count)
        for scalar in base.unicodeScalars {
            let v = scalar.value
            let isBidiControl =
                (v >= 0x202A && v <= 0x202E) ||
                (v >= 0x2066 && v <= 0x2069) ||
                v == 0x200E || v == 0x200F || v == 0x061C
            if isBidiControl {
                continue
            }
            if forbiddenChars.contains(scalar) {
                filteredScalars.append("-")
            } else {
                filteredScalars.append(scalar)
            }
        }

        let cleaned = String(String.UnicodeScalarView(filteredScalars))
            .trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))

        let fallbackExt = mimeType.lowercased().contains("recipebook") ? "recipebook" : "mizerecipe"
        let defaultStem = fallbackExt == "recipebook" ? "cookbook" : "recipe"

        let parsedURL = URL(fileURLWithPath: cleaned)
        let candidateExt = parsedURL.pathExtension.lowercased()
        let finalExt: String
        var stem: String
        if Self.allowedExtensions.contains(candidateExt) {
            finalExt = candidateExt
            stem = parsedURL.deletingPathExtension().lastPathComponent
        } else {
            finalExt = fallbackExt
            stem = candidateExt.isEmpty ? cleaned : parsedURL.deletingPathExtension().lastPathComponent
        }

        stem = stem.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        if stem.isEmpty || stem == "." || stem == ".." {
            stem = defaultStem
        }

        let maxStemLen = max(1, Self.maxFilenameLength - finalExt.count - 1)
        if stem.count > maxStemLen {
            stem = String(stem.prefix(maxStemLen))
                .trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
            if stem.isEmpty {
                stem = defaultStem
            }
        }

        return "\(stem).\(finalExt)"
    }
}
