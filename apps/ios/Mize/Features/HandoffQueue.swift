import Foundation

/// Atomic file-based queue for `NativeHandoffEnvelope` payloads stored in
/// `<AppGroup>/handoffs/<epochMs>-<uuid>.json`.
///
/// Shared between the main `Mize` app target and `MizeShareExtension`.
/// Depends ONLY on `Foundation` and `StoragePaths` (no app-only APIs).
final class HandoffQueue: @unchecked Sendable {
    static let shared = HandoffQueue()
    static let maxQueuedItems = 20
    static let maxEnvelopeBytes = 15 * 1024 * 1024 // 15 MB

    enum QueueError: Error {
        case invalidPayload
        case envelopeTooLarge
        case queueFull
    }

    private let paths: StoragePaths
    private let fileManager: FileManager
    private let lock = NSLock()

    init(paths: StoragePaths = .shared, fileManager: FileManager = .default) {
        self.paths = paths
        self.fileManager = fileManager
    }

    /// Writes a new `NativeHandoffEnvelope` atomically (`.tmp` -> `.json`) and returns it.
    @discardableResult
    func enqueue(payload: [String: Any]) throws -> [String: Any] {
        try paths.ensureDirectoriesExist(fileManager: fileManager)

        let id = UUID().uuidString.lowercased()
        let receivedAt = Int64(Date().timeIntervalSince1970 * 1000)
        let envelope: [String: Any] = [
            "id": id,
            "receivedAt": receivedAt,
            "payload": payload,
        ]

        guard JSONSerialization.isValidJSONObject(envelope) else {
            throw QueueError.invalidPayload
        }

        let data = try JSONSerialization.data(withJSONObject: envelope, options: [])
        guard data.count <= Self.maxEnvelopeBytes else {
            throw QueueError.envelopeTooLarge
        }

        let filename = "\(receivedAt)-\(id).json"
        let tempURL = paths.handoffsDirectoryURL.appendingPathComponent(".\(filename).tmp", isDirectory: false)
        let finalURL = paths.handoffsDirectoryURL.appendingPathComponent(filename, isDirectory: false)

        lock.lock()
        defer { lock.unlock() }

        let existing = (try? fileManager.contentsOfDirectory(
            at: paths.handoffsDirectoryURL,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ))?.filter { $0.pathExtension.lowercased() == "json" } ?? []

        guard existing.count < Self.maxQueuedItems else {
            throw QueueError.queueFull
        }

        do {
            try data.write(
                to: tempURL,
                options: [.withoutOverwriting, .completeFileProtectionUntilFirstUserAuthentication]
            )
            try fileManager.moveItem(at: tempURL, to: finalURL)
        } catch {
            try? fileManager.removeItem(at: tempURL)
            throw error
        }

        return envelope
    }

    /// Atomically reads and deletes all queued `.json` handoff envelopes, sorted oldest-first by `receivedAt`.
    func consumeAll() -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }

        try? paths.ensureDirectoriesExist(fileManager: fileManager)

        guard let urls = try? fileManager.contentsOfDirectory(
            at: paths.handoffsDirectoryURL,
            includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey],
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }

        let jsonFiles = urls.filter { $0.pathExtension.lowercased() == "json" }
        var envelopes: [[String: Any]] = []
        envelopes.reserveCapacity(min(jsonFiles.count, Self.maxQueuedItems))

        for fileURL in jsonFiles {
            defer {
                try? fileManager.removeItem(at: fileURL)
            }
            guard envelopes.count < Self.maxQueuedItems else {
                continue
            }
            guard let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                  values.isRegularFile == true,
                  let fileSize = values.fileSize,
                  fileSize > 0,
                  fileSize <= Self.maxEnvelopeBytes else {
                continue
            }
            guard let data = try? Data(contentsOf: fileURL),
                  data.count <= Self.maxEnvelopeBytes,
                  let obj = try? JSONSerialization.jsonObject(with: data, options: []),
                  let dict = obj as? [String: Any],
                  dict["id"] is String,
                  dict["payload"] is [String: Any] else {
                continue
            }
            envelopes.append(dict)
        }

        envelopes.sort { lhs, rhs in
            let lTs = (lhs["receivedAt"] as? NSNumber)?.int64Value ?? 0
            let rTs = (rhs["receivedAt"] as? NSNumber)?.int64Value ?? 0
            if lTs != rTs { return lTs < rTs }
            let lId = lhs["id"] as? String ?? ""
            let rId = rhs["id"] as? String ?? ""
            return lId < rId
        }

        return envelopes
    }
}
