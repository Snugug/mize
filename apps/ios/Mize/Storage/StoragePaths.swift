import Foundation

/// Resolves Mize's shared App Group storage root (`group.app.mize.shared`),
/// falling back to `Application Support/Mize` if the App Group entitlement is
/// unavailable (e.g., unsigned local simulator or unit test runs).
///
/// Safe for use in both the main `Mize` app and `MizeShareExtension`.
final class StoragePaths: @unchecked Sendable {
    static let appGroupIdentifier = "group.app.mize.shared"
    static let shared = StoragePaths()

    let rootURL: URL
    let databaseURL: URL
    let imagesDirectoryURL: URL
    let handoffsDirectoryURL: URL

    init(fileManager: FileManager = .default) {
        let baseURL: URL
        if let groupURL = fileManager.containerURL(
            forSecurityApplicationGroupIdentifier: Self.appGroupIdentifier
        ) {
            baseURL = groupURL
        } else {
            let appSupport = fileManager.urls(
                for: .applicationSupportDirectory,
                in: .userDomainMask
            ).first ?? fileManager.temporaryDirectory
            baseURL = appSupport.appendingPathComponent("Mize", isDirectory: true)
        }

        self.rootURL = baseURL
        self.databaseURL = baseURL.appendingPathComponent("mize.sqlite", isDirectory: false)
        self.imagesDirectoryURL = baseURL.appendingPathComponent("images", isDirectory: true)
        self.handoffsDirectoryURL = baseURL.appendingPathComponent("handoffs", isDirectory: true)

        try? ensureDirectoriesExist(fileManager: fileManager)
    }

    func ensureDirectoriesExist(fileManager: FileManager = .default) throws {
        let attributes: [FileAttributeKey: Any] = [
            .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication,
        ]
        for dir in [rootURL, imagesDirectoryURL, handoffsDirectoryURL] {
            try fileManager.createDirectory(
                at: dir,
                withIntermediateDirectories: true,
                attributes: attributes
            )
            try? fileManager.setAttributes(attributes, ofItemAtPath: dir.path)
        }

        var handoffsURL = handoffsDirectoryURL
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        try? handoffsURL.setResourceValues(resourceValues)
    }

    /// Computes total byte size of all files under `rootURL` and volume available capacity.
    func computeStorageInfo(fileManager: FileManager = .default) -> (usageBytes: Int64, availableBytes: Int64) {
        var usage: Int64 = 0
        if let enumerator = fileManager.enumerator(
            at: rootURL,
            includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey],
            options: []
        ) {
            for case let fileURL as URL in enumerator {
                if let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                   values.isRegularFile == true,
                   let size = values.fileSize {
                    usage += Int64(size)
                }
            }
        }

        var available: Int64 = 0
        if let values = try? rootURL.resourceValues(forKeys: [
            .volumeAvailableCapacityForImportantUsageKey,
            .volumeAvailableCapacityKey,
        ]) {
            if let important = values.volumeAvailableCapacityForImportantUsage, important > 0 {
                available = important
            } else if let standard = values.volumeAvailableCapacity, standard > 0 {
                available = Int64(standard)
            }
        }

        return (usageBytes: usage, availableBytes: available)
    }
}
