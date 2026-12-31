import Foundation
import UIKit

/// Presents `UIActivityViewController` with a sanitized temporary file URL ONLY
/// (never an extra text item, so "Save to Files" writes only the `.mizerecipe` / `.recipebook` file).
@MainActor
final class FileShareService {
    func shareFile(
        filename: String,
        content: String,
        mimeType: String,
        presenter: @MainActor () -> UIViewController?
    ) async throws -> [String: Any] {
        guard let hostVC = presenter() else {
            throw BridgeError.internalError("No active view controller to present share sheet")
        }

        let safeName = Self.sanitizeFilename(filename, mimeType: mimeType)
        let shareDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("mize-share-\(UUID().uuidString)", isDirectory: true)
        let fileURL = shareDir.appendingPathComponent(safeName, isDirectory: false)

        do {
            try FileManager.default.createDirectory(at: shareDir, withIntermediateDirectories: true)
            try content.write(to: fileURL, atomically: true, encoding: .utf8)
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

    static func sanitizeFilename(_ raw: String, mimeType: String) -> String {
        let base = URL(fileURLWithPath: raw).lastPathComponent
        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|\0\n\r\t")
        let cleaned = base
            .components(separatedBy: forbidden)
            .joined(separator: "-")
            .trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))

        if !cleaned.isEmpty && cleaned != "." && cleaned != ".." {
            return cleaned
        }

        if mimeType.lowercased().contains("recipebook") {
            return "cookbook.recipebook"
        }
        return "recipe.mizerecipe"
    }
}
