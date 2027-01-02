import SwiftUI
import UIKit

@main
struct MizeApp: App {
    @Environment(\.scenePhase) private var scenePhase

    private let bridgeRouter: BridgeRouter

    init() {
        Self.configurePersistentURLCache()
        FileShareService.cleanupStaleTempDirectories()
        self.bridgeRouter = BridgeRouter()
    }

    var body: some Scene {
        WindowGroup {
            ContentView(bridgeRouter: bridgeRouter)
                .onOpenURL { url in
                    bridgeRouter.handleIncomingURL(url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { userActivity in
                    if let url = userActivity.webpageURL,
                       url.scheme?.lowercased() == "https" {
                        bridgeRouter.handleIncomingURL(url)
                    }
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        bridgeRouter.handleAppBecameActive()
                    }
                }
        }
    }

    /// Configures a persistent 50 MB disk URLCache (used for offline Adobe Fonts / asset caching).
    private static func configurePersistentURLCache() {
        let memoryCapacity = 10 * 1024 * 1024 // 10 MB
        let diskCapacity = 50 * 1024 * 1024   // 50 MB
        let cacheDirectory = FileManager.default
            .urls(for: .cachesDirectory, in: .userDomainMask)
            .first?
            .appendingPathComponent("MizeWebURLCache", isDirectory: true)

        if let cacheDirectory {
            try? FileManager.default.createDirectory(at: cacheDirectory, withIntermediateDirectories: true)
            URLCache.shared = URLCache(
                memoryCapacity: memoryCapacity,
                diskCapacity: diskCapacity,
                directory: cacheDirectory
            )
        } else {
            URLCache.shared = URLCache(
                memoryCapacity: memoryCapacity,
                diskCapacity: diskCapacity,
                diskPath: "MizeWebURLCache"
            )
        }
    }
}
