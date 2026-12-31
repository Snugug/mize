import Foundation
import UIKit

/// Builds the `NativeCapabilities` payload for `app.getCapabilities` (#3 §7).
enum AppCapabilities {
    private static let allowedFlagNames: Set<String> = [
        "byokGemini",
        "nativeLlm",
        "nativeDb",
        "nativeDriveAuth",
        "nativeOcrScanner",
        "nativeWakeLock",
        "nativeFileShare",
        "nativeUrlFetch",
        "nativeQrScanner",
        "nativeShareTarget",
        "serviceWorker",
        "selfHostedFonts",
    ]

    static func build(
        llmService: NativeLLMService,
        scannerService: DocumentScannerService,
        qrService: QRScannerService,
        driveAuthService: GoogleDriveAuthService
    ) -> [String: Any] {
        let osVersion = ProcessInfo.processInfo.operatingSystemVersion
        let osVersionString = "\(osVersion.majorVersion).\(osVersion.minorVersion).\(osVersion.patchVersion)"
        let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0"
        let buildNumber = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"

        var payload: [String: Any] = [
            "platform": "ios",
            "osVersion": osVersionString,
            "appVersion": appVersion,
            "buildNumber": buildNumber,
            "llmAvailability": llmService.availability(),
            "llmProvider": llmService.providerName,
            "hasDocumentScanner": scannerService.isSupported,
            "hasQrScanner": qrService.isSupported,
            "driveAuthConfigured": driveAuthService.isConfigured,
        ]

        if let overrides = loadFlagOverrides(), !overrides.isEmpty {
            payload["flagOverrides"] = overrides
        }

        return payload
    }

    private static func loadFlagOverrides() -> [String: Bool]? {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "MizeFlagOverrides") as? [String: Any] else {
            return nil
        }
        var out: [String: Bool] = [:]
        for (key, value) in raw where allowedFlagNames.contains(key) {
            if let boolVal = value as? Bool {
                out[key] = boolVal
            } else if let num = value as? NSNumber {
                out[key] = num.boolValue
            }
        }
        return out.isEmpty ? nil : out
    }
}
