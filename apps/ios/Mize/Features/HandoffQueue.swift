import Foundation

/// Atomic file-based queue for `NativeHandoffEnvelope` payloads stored in
/// `<AppGroup>/handoffs/<epochMs>-<uuid>.json`.
///
/// Shared between the main `Mize` app target and `MizeShareExtension`.
/// Depends ONLY on `Foundation` and `StoragePaths` (no app-only APIs).
final class HandoffQueue: @unchecked Sendable {
    static let shared = HandoffQueue()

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

        let data = try JSONSerialization.data(withJSONObject: envelope, options: [])
        let filename = "\(receivedAt)-\(id).json"
        let tempURL = paths.handoffsDirectoryURL.appendingPathComponent(".\(filename).tmp", isDirectory: false)
        let finalURL = paths.handoffsDirectoryURL.appendingPathComponent(filename, isDirectory: false)

        lock.lock()
        defer { lock.unlock() }

        do {
            try data.write(to: tempURL, options: [.withoutOverwriting])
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
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }

        let jsonFiles = urls.filter { $0.pathExtension.lowercased() == "json" }
        var envelopes: [[String: Any]] = []
        envelopes.reserveCapacity(jsonFiles.count)

        for fileURL in jsonFiles {
            defer {
                try? fileManager.removeItem(at: fileURL)
            }
            guard let data = try? Data(contentsOf: fileURL),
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
