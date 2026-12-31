import Foundation

/// Content-addressed filesystem store for recipe images under `<storageRoot>/images/<hash>.<ext>`.
/// Validates SHA-256 hex hashes strictly to prevent path traversal, writes atomically,
/// and maps out-of-space errors to `QUOTA_EXCEEDED` / `QuotaExceededError`.
final class ImageFileStore {
    private let paths: StoragePaths
    private let fileManager: FileManager

    init(paths: StoragePaths = .shared, fileManager: FileManager = .default) {
        self.paths = paths
        self.fileManager = fileManager
    }

    /// Validates `hash` against `/^[a-f0-9]{64}$/`.
    static func isValidHash(_ hash: String) -> Bool {
        guard hash.count == 64 else { return false }
        for scalar in hash.unicodeScalars {
            let v = scalar.value
            let isDigit = v >= 0x30 && v <= 0x39 // '0'...'9'
            let isLowerHex = v >= 0x61 && v <= 0x66 // 'a'...'f'
            if !isDigit && !isLowerHex {
                return false
            }
        }
        return true
    }

    /// Maps MIME type to extension per #3 §1.3 (`webp|jpg|png|avif|heic|bin`).
    static func fileExtension(for mimeType: String) -> String {
        let normalized = mimeType
            .split(separator: ";")
            .first?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased() ?? ""

        switch normalized {
        case "image/webp":
            return "webp"
        case "image/jpeg", "image/jpg":
            return "jpg"
        case "image/png":
            return "png"
        case "image/avif":
            return "avif"
        case "image/heic", "image/heif":
            return "heic"
        default:
            return "bin"
        }
    }

    /// Atomically decodes raw RFC 4648 base64 bytes and writes them to `<root>/images/<hash>.<ext>`.
    /// Returns the relative `file_path` (e.g. `images/<hash>.jpg`), absolute URL, and decoded byte length.
    func writeImage(
        hash: String,
        mimeType: String,
        base64: String
    ) throws -> (relativePath: String, fileURL: URL, byteLength: Int) {
        guard Self.isValidHash(hash) else {
            throw BridgeError.invalidParams("Invalid image hash format; expected 64 lowercase hex characters")
        }

        let cleanedBase64 = Self.stripOptionalDataURIPrefix(base64)
        guard let data = Data(base64Encoded: cleanedBase64, options: .ignoreUnknownCharacters) else {
            throw BridgeError.invalidParams("Invalid base64 image data")
        }

        try ensureImagesDirectory()

        let ext = Self.fileExtension(for: mimeType)
        let filename = "\(hash).\(ext)"
        let relativePath = "images/\(filename)"
        let destinationURL = paths.imagesDirectoryURL.appendingPathComponent(filename, isDirectory: false)
        let tempURL = paths.imagesDirectoryURL.appendingPathComponent(
            ".\(hash).\(UUID().uuidString).tmp",
            isDirectory: false
        )

        do {
            try data.write(to: tempURL, options: [.withoutOverwriting])
            if fileManager.fileExists(atPath: destinationURL.path) {
                _ = try fileManager.replaceItemAt(destinationURL, withItemAt: tempURL)
            } else {
                try fileManager.moveItem(at: tempURL, to: destinationURL)
            }
            return (relativePath: relativePath, fileURL: destinationURL, byteLength: data.count)
        } catch {
            try? fileManager.removeItem(at: tempURL)
            if Self.isOutOfSpaceError(error) {
                throw BridgeError.quotaExceeded("Insufficient device storage space to save image")
            }
            throw BridgeError.internalError("Failed to write image file: \(error.localizedDescription)")
        }
    }

    /// Reads an image by its stored relative path and returns raw standard RFC 4648 base64 string,
    /// or `nil` if the file does not exist on disk.
    func readBase64(relativePath: String) -> String? {
        guard let fileURL = resolveSafeURL(relativePath: relativePath),
              fileManager.fileExists(atPath: fileURL.path),
              let data = try? Data(contentsOf: fileURL) else {
            return nil
        }
        return data.base64EncodedString()
    }

    /// Deletes an image file by relative path (safe no-op if already missing).
    func deleteImage(relativePath: String) {
        guard let fileURL = resolveSafeURL(relativePath: relativePath) else { return }
        try? fileManager.removeItem(at: fileURL)
    }

    /// Deletes a specific file URL (used for transaction rollback cleanup).
    func deleteFile(at url: URL) {
        try? fileManager.removeItem(at: url)
    }

    private func resolveSafeURL(relativePath: String) -> URL? {
        guard !relativePath.isEmpty,
              !relativePath.hasPrefix("/"),
              !relativePath.contains("..") else {
            return nil
        }
        let resolved = paths.rootURL.appendingPathComponent(relativePath).standardizedFileURL
        let rootPath = paths.rootURL.standardizedFileURL.path
        guard resolved.path.hasPrefix(rootPath + "/") else {
            return nil
        }
        return resolved
    }

    private func ensureImagesDirectory() throws {
        do {
            try paths.ensureDirectoriesExist(fileManager: fileManager)
        } catch {
            if Self.isOutOfSpaceError(error) {
                throw BridgeError.quotaExceeded("Insufficient device storage space")
            }
            throw BridgeError.internalError("Failed to create images directory: \(error.localizedDescription)")
        }
    }

    private static func stripOptionalDataURIPrefix(_ raw: String) -> String {
        if raw.hasPrefix("data:"), let commaIndex = raw.firstIndex(of: ",") {
            return String(raw[raw.index(after: commaIndex)...])
        }
        return raw
    }

    private static func isOutOfSpaceError(_ error: Error) -> Bool {
        let nsError = error as NSError
        if nsError.domain == NSCocoaErrorDomain && nsError.code == NSFileWriteOutOfSpaceError {
            return true
        }
        if nsError.domain == NSPOSIXErrorDomain && nsError.code == Int(ENOSPC) {
            return true
        }
        if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? Error {
            return isOutOfSpaceError(underlying)
        }
        return false
    }
}
