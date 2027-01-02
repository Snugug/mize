import CryptoKit
import Foundation

/// Content-addressed filesystem store for recipe images under `<storageRoot>/images/<hash>.<ext>`.
/// Validates SHA-256 hex hashes strictly to prevent path traversal, verifies decoded bytes match
/// the declared SHA-256 digest and image MIME magic bytes, writes atomically with file protection,
/// and maps out-of-space errors to `QUOTA_EXCEEDED` / `QuotaExceededError`.
final class ImageFileStore {
    static let maxDecodedImageBytes = 15 * 1024 * 1024 // 15 MB
    // Standard base64 is 4 * ceil(N / 3); allow small headroom for optional line breaks/data-URI prefix
    private static let maxEncodedBase64Chars = ((maxDecodedImageBytes + 2) / 3) * 4 + 4096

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

    /// Maps an allowlisted image MIME type to its canonical file extension (`webp|jpg|png|avif|heic`).
    static func allowedExtension(for mimeType: String) -> String? {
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
            return nil
        }
    }

    /// Verifies that decoded image bytes carry magic bytes matching the allowlisted format `expectedExt`.
    private static func matchesImageMagicBytes(_ data: Data, expectedExt: String) -> Bool {
        let header = [UInt8](data.prefix(64))
        guard header.count >= 12 else { return false }

        switch expectedExt {
        case "jpg":
            return header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF

        case "png":
            return header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47 &&
                header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A

        case "webp":
            return header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 &&
                header[8] == 0x57 && header[9] == 0x45 && header[10] == 0x42 && header[11] == 0x50

        case "avif", "heic":
            // ISO BMFF box header: bytes 4..7 == "ftyp"
            guard header[4] == 0x66 && header[5] == 0x74 && header[6] == 0x79 && header[7] == 0x70 else {
                return false
            }
            let avifBrands: Set<String> = ["avif", "avis"]
            let heicBrands: Set<String> = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"]
            let allowed = expectedExt == "avif" ? avifBrands.union(["mif1", "msf1"]) : heicBrands

            let majorBrand = String(bytes: header[8..<12], encoding: .ascii) ?? ""
            if allowed.contains(majorBrand) {
                return true
            }
            // Also inspect compatible brands starting at byte 16 in 4-byte increments
            var offset = 16
            while offset + 4 <= header.count {
                let compat = String(bytes: header[offset..<(offset + 4)], encoding: .ascii) ?? ""
                if (expectedExt == "avif" && avifBrands.contains(compat)) ||
                   (expectedExt == "heic" && heicBrands.contains(compat)) {
                    return true
                }
                offset += 4
            }
            return false

        default:
            return false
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

        guard let ext = Self.allowedExtension(for: mimeType) else {
            throw BridgeError.invalidParams("Unsupported image MIME type '\(mimeType)'")
        }

        // Reject oversized base64 payloads BEFORE decoding to prevent memory exhaustion
        guard base64.utf8.count <= Self.maxEncodedBase64Chars else {
            throw BridgeError.invalidParams("Image exceeds maximum allowed size of 15 MB")
        }

        let cleanedBase64 = Self.stripOptionalDataURIPrefix(base64)
        guard let data = Data(base64Encoded: cleanedBase64, options: .ignoreUnknownCharacters),
              !data.isEmpty,
              data.count <= Self.maxDecodedImageBytes else {
            throw BridgeError.invalidParams("Invalid or oversized base64 image data")
        }

        guard Self.matchesImageMagicBytes(data, expectedExt: ext) else {
            throw BridgeError.invalidParams("Image bytes do not match declared MIME type '\(mimeType)'")
        }

        let computedHash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard computedHash == hash else {
            throw BridgeError.invalidParams("Image SHA-256 content hash mismatch")
        }

        try ensureImagesDirectory()

        let filename = "\(hash).\(ext)"
        let relativePath = "images/\(filename)"
        let destinationURL = paths.imagesDirectoryURL.appendingPathComponent(filename, isDirectory: false)
        let tempURL = paths.imagesDirectoryURL.appendingPathComponent(
            ".\(hash).\(UUID().uuidString).tmp",
            isDirectory: false
        )

        do {
            try data.write(
                to: tempURL,
                options: [.withoutOverwriting, .completeFileProtectionUntilFirstUserAuthentication]
            )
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
        let canonicalImagesDir = paths.imagesDirectoryURL.resolvingSymlinksInPath().standardizedFileURL
        let imagesPrefix = canonicalImagesDir.path.hasSuffix("/")
            ? canonicalImagesDir.path
            : canonicalImagesDir.path + "/"
        let canonicalTarget = url.resolvingSymlinksInPath().standardizedFileURL
        guard canonicalTarget.path.hasPrefix(imagesPrefix) else { return }
        try? fileManager.removeItem(at: canonicalTarget)
    }

    private func resolveSafeURL(relativePath: String) -> URL? {
        guard !relativePath.isEmpty,
              !relativePath.hasPrefix("/"),
              !relativePath.contains(".."),
              !relativePath.contains("\0") else {
            return nil
        }
        let canonicalImagesDir = paths.imagesDirectoryURL.resolvingSymlinksInPath().standardizedFileURL
        let imagesPrefix = canonicalImagesDir.path.hasSuffix("/")
            ? canonicalImagesDir.path
            : canonicalImagesDir.path + "/"

        let resolved = paths.rootURL
            .appendingPathComponent(relativePath)
            .resolvingSymlinksInPath()
            .standardizedFileURL
        guard resolved.path.hasPrefix(imagesPrefix) else {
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
