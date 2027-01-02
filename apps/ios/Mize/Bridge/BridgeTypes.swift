import Foundation

// MARK: - Error Codes (Frozen Contract #3 §1.2 — 19 codes)

enum NativeErrorCode: String, CaseIterable, Sendable {
    case unknownMethod = "UNKNOWN_METHOD"
    case invalidParams = "INVALID_PARAMS"
    case internalError = "INTERNAL_ERROR"
    case cancelled = "CANCELLED"
    case permissionDenied = "PERMISSION_DENIED"
    case quotaExceeded = "QUOTA_EXCEEDED"
    case llmUnavailable = "LLM_UNAVAILABLE"
    case llmNotReady = "LLM_NOT_READY"
    case llmContextExceeded = "LLM_CONTEXT_EXCEEDED"
    case llmCancelled = "LLM_CANCELLED"
    case llmGenerationFailed = "LLM_GENERATION_FAILED"
    case authUnconfigured = "AUTH_UNCONFIGURED"
    case authCancelled = "AUTH_CANCELLED"
    case authScopeDenied = "AUTH_SCOPE_DENIED"
    case authRevoked = "AUTH_REVOKED"
    case authInteractionRequired = "AUTH_INTERACTION_REQUIRED"
    case authNetworkError = "AUTH_NETWORK_ERROR"
    case authFailed = "AUTH_FAILED"
    case netFailed = "NET_FAILED"
}

// MARK: - RPC Method Names (Frozen Contract #3 §8 — 53 methods)

enum NativeMethodName: String, CaseIterable, Sendable {
    // db.* (32)
    case dbAllRecipes = "db.allRecipes"
    case dbGetRecipe = "db.getRecipe"
    case dbPutRecipe = "db.putRecipe"
    case dbDeleteRecipe = "db.deleteRecipe"
    case dbAllMeals = "db.allMeals"
    case dbGetMeal = "db.getMeal"
    case dbPutMeal = "db.putMeal"
    case dbDeleteMeal = "db.deleteMeal"
    case dbAllSessions = "db.allSessions"
    case dbGetSession = "db.getSession"
    case dbPutSession = "db.putSession"
    case dbDeleteSession = "db.deleteSession"
    case dbGetDraft = "db.getDraft"
    case dbPutDraft = "db.putDraft"
    case dbDeleteDraft = "db.deleteDraft"
    case dbAllDraftKeys = "db.allDraftKeys"
    case dbGetImage = "db.getImage"
    case dbPutImage = "db.putImage"
    case dbAllImageHashes = "db.allImageHashes"
    case dbGetImagesByHashes = "db.getImagesByHashes"
    case dbGetGroceryList = "db.getGroceryList"
    case dbPutGroceryList = "db.putGroceryList"
    case dbMergeArchive = "db.mergeArchive"
    case dbPruneOrphanImages = "db.pruneOrphanImages"
    case dbHasSecret = "db.hasSecret"
    case dbPutSecret = "db.putSecret"
    case dbGetSecret = "db.getSecret"
    case dbDeleteSecret = "db.deleteSecret"
    case dbGetSyncMeta = "db.getSyncMeta"
    case dbPutSyncMeta = "db.putSyncMeta"
    case dbDeleteSyncMeta = "db.deleteSyncMeta"
    case dbGetStorageInfo = "db.getStorageInfo"

    // llm.* (4)
    case llmAvailability = "llm.availability"
    case llmDownload = "llm.download"
    case llmPromptText = "llm.promptText"
    case llmCancel = "llm.cancel"

    // scanner.* (2)
    case scannerScanRecipePages = "scanner.scanRecipePages"
    case scannerOcrImages = "scanner.ocrImages"

    // auth.* (3)
    case authDriveStatus = "auth.driveStatus"
    case authDriveSignIn = "auth.driveSignIn"
    case authDriveSignOut = "auth.driveSignOut"

    // net.* (4)
    case netFetchUrl = "net.fetchUrl"
    case netFetchImage = "net.fetchImage"
    case netCaptureAuthenticatedPage = "net.captureAuthenticatedPage"
    case netClearSiteLogins = "net.clearSiteLogins"

    // share.* (1)
    case shareConsumePendingHandoffs = "share.consumePendingHandoffs"

    // wakelock.* (1)
    case wakelockSet = "wakelock.set"

    // files.* (1)
    case filesShare = "files.share"

    // qr.* (1)
    case qrScanSyncCode = "qr.scanSyncCode"

    // app.* (4)
    case appGetInitialDeepLink = "app.getInitialDeepLink"
    case appBackHandled = "app.backHandled"
    case appOpenExternalUrl = "app.openExternalUrl"
    case appGetCapabilities = "app.getCapabilities"
}

// MARK: - Push Event Names (Frozen Contract #3 §8 — 4 events)

enum NativeEventName: String, CaseIterable, Sendable {
    case nativeHandoff = "native:handoff"
    case appDeepLink = "app.deepLink"
    case appBackPressed = "app.backPressed"
    case llmDownloadProgress = "llm:downloadProgress"
}

// MARK: - Bridge Error

struct BridgeError: Error {
    let code: NativeErrorCode
    let name: String
    let message: String
    let details: [String: Any]?

    init(
        code: NativeErrorCode,
        name: String? = nil,
        message: String,
        details: [String: Any]? = nil
    ) {
        self.code = code
        self.name = name ?? Self.defaultErrorName(for: code)
        self.message = message
        self.details = details
    }

    static func defaultErrorName(for code: NativeErrorCode) -> String {
        switch code {
        case .cancelled, .llmCancelled:
            return "AbortError"
        case .quotaExceeded:
            return "QuotaExceededError"
        case .llmUnavailable:
            return "PromptApiUnavailableError"
        case .llmNotReady:
            return "PromptApiModelNotReadyError"
        case .llmContextExceeded:
            return "PromptApiQuotaError"
        case .authUnconfigured, .authCancelled, .authScopeDenied, .authRevoked,
             .authInteractionRequired, .authNetworkError, .authFailed:
            return "DriveAuthError"
        case .permissionDenied:
            return "NotAllowedError"
        case .invalidParams:
            return "TypeError"
        case .unknownMethod, .internalError, .llmGenerationFailed, .netFailed:
            return "Error"
        }
    }

    func toJSONObject() -> [String: Any] {
        var obj: [String: Any] = [
            "code": code.rawValue,
            "name": name,
            "message": message,
        ]
        if let details, !details.isEmpty {
            obj["details"] = details
        }
        return obj
    }

    static func unknownMethod(_ method: String) -> BridgeError {
        BridgeError(code: .unknownMethod, message: "Unknown bridge method: \(method)")
    }

    static func invalidParams(_ message: String) -> BridgeError {
        BridgeError(code: .invalidParams, message: message)
    }

    static func internalError(_ message: String) -> BridgeError {
        BridgeError(code: .internalError, message: message)
    }

    static func cancelled(_ message: String = "Operation cancelled") -> BridgeError {
        BridgeError(code: .cancelled, name: "AbortError", message: message)
    }

    static func permissionDenied(_ message: String) -> BridgeError {
        BridgeError(code: .permissionDenied, message: message)
    }

    static func quotaExceeded(_ message: String) -> BridgeError {
        BridgeError(code: .quotaExceeded, name: "QuotaExceededError", message: message)
    }

    static func netFailed(_ message: String, details: [String: Any]? = nil) -> BridgeError {
        BridgeError(code: .netFailed, message: message, details: details)
    }
}

// MARK: - Incoming Request Envelope

struct NativeBridgeRequest {
    let id: String
    let method: String
    let params: [String: Any]

    static func parse(from messageBody: Any) throws -> NativeBridgeRequest {
        let object: Any
        if let jsonString = messageBody as? String {
            guard let data = jsonString.data(using: .utf8) else {
                throw BridgeError.invalidParams("Bridge payload is not valid UTF-8")
            }
            do {
                object = try JSONSerialization.jsonObject(with: data, options: [])
            } catch {
                throw BridgeError.invalidParams("Bridge payload is not valid JSON: \(error.localizedDescription)")
            }
        } else if let dict = messageBody as? [String: Any] {
            object = dict
        } else {
            throw BridgeError.invalidParams("Bridge payload must be a JSON string")
        }

        guard let dict = object as? [String: Any] else {
            throw BridgeError.invalidParams("Bridge payload must be a JSON object")
        }
        guard let id = dict["id"] as? String, !id.isEmpty else {
            throw BridgeError.invalidParams("Missing or invalid request id")
        }
        guard let method = dict["method"] as? String, !method.isEmpty else {
            throw BridgeError.invalidParams("Missing or invalid request method")
        }
        let params: [String: Any]
        if let rawParams = dict["params"] as? [String: Any] {
            params = rawParams
        } else if dict["params"] == nil || dict["params"] is NSNull {
            params = [:]
        } else {
            throw BridgeError.invalidParams("Request params must be a JSON object")
        }

        return NativeBridgeRequest(id: id, method: method, params: params)
    }
}

// MARK: - Safe JSON Serialization & Parameter Helpers

enum BridgeJSON {
    /// Serializes any JSON-compatible value (including primitives and nil) into a valid JS literal.
    static func serializeLiteral(_ value: Any?) -> String {
        guard let value, !(value is NSNull) else {
            return "null"
        }

        if let str = value as? String {
            return serializeFragment(str)
        }
        if let boolVal = value as? Bool {
            return boolVal ? "true" : "false"
        }
        if let intVal = value as? Int {
            return String(intVal)
        }
        if let int64Val = value as? Int64 {
            return String(int64Val)
        }
        if let doubleVal = value as? Double {
            if doubleVal.isFinite {
                return serializeFragment(NSNumber(value: doubleVal))
            }
            return "null"
        }

        let sanitized = sanitizeForJSON(value)
        if JSONSerialization.isValidJSONObject(sanitized),
           let data = try? JSONSerialization.data(withJSONObject: sanitized, options: []),
           let str = String(data: data, encoding: .utf8) {
            return escapeLineSeparatorsForJS(str)
        }

        return serializeFragment(sanitized)
    }

    private static func serializeFragment(_ value: Any) -> String {
        if value is NSNull {
            return "null"
        }
        if let num = value as? NSNumber {
            if CFGetTypeID(num) == CFBooleanGetTypeID() {
                return num.boolValue ? "true" : "false"
            }
            guard num.doubleValue.isFinite else {
                return "null"
            }
        } else if !(value is String) {
            return "null"
        }

        if let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
           let str = String(data: data, encoding: .utf8) {
            return escapeLineSeparatorsForJS(str)
        }
        return "null"
    }

    /// Escapes U+2028 and U+2029 so injected JS literals never trigger syntax errors in older JS engines.
    private static func escapeLineSeparatorsForJS(_ json: String) -> String {
        json
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }

    static func sanitizeForJSON(_ value: Any) -> Any {
        switch value {
        case let dict as [String: Any]:
            var out: [String: Any] = [:]
            out.reserveCapacity(dict.count)
            for (k, v) in dict {
                out[k] = sanitizeForJSON(v)
            }
            return out
        case let arr as [Any]:
            return arr.map { sanitizeForJSON($0) }
        case is NSNull:
            return NSNull()
        case let s as String:
            return s
        case let num as NSNumber:
            if CFGetTypeID(num) == CFBooleanGetTypeID() {
                return num
            }
            let d = num.doubleValue
            if !d.isFinite {
                return NSNull()
            }
            return num
        case let d as Double:
            return d.isFinite ? d : NSNull()
        case let f as Float:
            return f.isFinite ? f : NSNull()
        default:
            return NSNull()
        }
    }

    /// Converts a finite `Double` to `Int64` without trapping on out-of-range values (e.g. `1e25`).
    static func safeInt64(from value: Double) -> Int64? {
        guard value.isFinite else { return nil }
        // Double(Int64.min) is exact (-2^63); Double(Int64.max) rounds up to 2^63, so require strict `<`.
        guard value >= Double(Int64.min) && value < Double(Int64.max) else {
            return nil
        }
        return Int64(value)
    }

    /// Clamps a finite `Double` safely into `Int64` range without trapping.
    static func clampedInt64(from value: Double) -> Int64 {
        guard value.isFinite else { return 0 }
        if value <= Double(Int64.min) { return Int64.min }
        if value >= Double(Int64.max) { return Int64.max }
        return Int64(value)
    }

    /// Clamps a finite `Double` safely into `Int` range without trapping.
    static func clampedInt(from value: Double) -> Int {
        Int(clamping: clampedInt64(from: value))
    }

    static func parseObject(from jsonString: String) -> [String: Any]? {
        guard let data = jsonString.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data, options: []),
              let dict = obj as? [String: Any] else {
            return nil
        }
        return dict
    }

    static func encodeObject(_ object: Any) throws -> String {
        let sanitized = sanitizeForJSON(object)
        guard JSONSerialization.isValidJSONObject(sanitized) else {
            throw BridgeError.internalError("Object is not valid JSON")
        }
        let data = try JSONSerialization.data(withJSONObject: sanitized, options: [])
        guard let str = String(data: data, encoding: .utf8) else {
            throw BridgeError.internalError("Failed to encode UTF-8 JSON")
        }
        return str
    }
}

// MARK: - Strict Parameter Extraction Helpers

extension Dictionary where Key == String, Value == Any {
    func requiredString(_ key: String) throws -> String {
        guard let value = self[key] as? String else {
            throw BridgeError.invalidParams("Missing required string parameter '\(key)'")
        }
        return value
    }

    func optionalString(_ key: String) -> String? {
        if let value = self[key] as? String {
            return value
        }
        return nil
    }

    func requiredBool(_ key: String) throws -> Bool {
        guard let num = self[key] as? NSNumber, CFGetTypeID(num) == CFBooleanGetTypeID() else {
            if let b = self[key] as? Bool {
                return b
            }
            throw BridgeError.invalidParams("Missing required boolean parameter '\(key)'")
        }
        return num.boolValue
    }

    func optionalBool(_ key: String, default defaultValue: Bool = false) -> Bool {
        if let num = self[key] as? NSNumber, CFGetTypeID(num) == CFBooleanGetTypeID() {
            return num.boolValue
        }
        if let b = self[key] as? Bool {
            return b
        }
        return defaultValue
    }

    func optionalInt64(_ key: String) -> Int64? {
        guard let raw = self[key], !(raw is NSNull) else { return nil }
        if let num = raw as? NSNumber, CFGetTypeID(num) == CFBooleanGetTypeID() {
            return nil
        }
        if let i = raw as? Int64 { return i }
        if let i = raw as? Int { return Int64(i) }
        if let d = raw as? Double {
            return BridgeJSON.safeInt64(from: d)
        }
        if let num = raw as? NSNumber {
            let d = num.doubleValue
            guard d.isFinite, d >= Double(Int64.min), d < Double(Int64.max) else {
                return nil
            }
            return num.int64Value
        }
        return nil
    }

    func optionalInt(_ key: String) -> Int? {
        guard let v = optionalInt64(key) else { return nil }
        return Int(clamping: v)
    }

    func optionalDouble(_ key: String) -> Double? {
        guard let raw = self[key], !(raw is NSNull) else { return nil }
        if let num = raw as? NSNumber, CFGetTypeID(num) == CFBooleanGetTypeID() {
            return nil
        }
        if let d = raw as? Double, d.isFinite { return d }
        if let i = raw as? Int { return Double(i) }
        if let i = raw as? Int64 { return Double(i) }
        if let num = raw as? NSNumber {
            let d = num.doubleValue
            return d.isFinite ? d : nil
        }
        return nil
    }

    func requiredObject(_ key: String) throws -> [String: Any] {
        guard let obj = self[key] as? [String: Any] else {
            throw BridgeError.invalidParams("Missing required object parameter '\(key)'")
        }
        return obj
    }

    func optionalObject(_ key: String) -> [String: Any]? {
        self[key] as? [String: Any]
    }

    func optionalObjectArray(_ key: String) -> [[String: Any]] {
        self[key] as? [[String: Any]] ?? []
    }

    func optionalStringArray(_ key: String) -> [String] {
        self[key] as? [String] ?? []
    }
}
