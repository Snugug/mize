package place.mize.app.bridge

import org.json.JSONArray
import org.json.JSONObject

/**
 * Frozen native bridge error codes (spec §1.2 — 19 codes).
 */
enum class NativeErrorCode(val code: String, val defaultJsName: String) {
    UNKNOWN_METHOD("UNKNOWN_METHOD", "Error"),
    INVALID_PARAMS("INVALID_PARAMS", "TypeError"),
    INTERNAL_ERROR("INTERNAL_ERROR", "Error"),
    CANCELLED("CANCELLED", "AbortError"),
    PERMISSION_DENIED("PERMISSION_DENIED", "NotAllowedError"),
    QUOTA_EXCEEDED("QUOTA_EXCEEDED", "QuotaExceededError"),
    LLM_UNAVAILABLE("LLM_UNAVAILABLE", "PromptApiUnavailableError"),
    LLM_NOT_READY("LLM_NOT_READY", "PromptApiModelNotReadyError"),
    LLM_CONTEXT_EXCEEDED("LLM_CONTEXT_EXCEEDED", "PromptApiQuotaError"),
    LLM_CANCELLED("LLM_CANCELLED", "AbortError"),
    LLM_GENERATION_FAILED("LLM_GENERATION_FAILED", "Error"),
    AUTH_UNCONFIGURED("AUTH_UNCONFIGURED", "DriveAuthError"),
    AUTH_CANCELLED("AUTH_CANCELLED", "DriveAuthError"),
    AUTH_SCOPE_DENIED("AUTH_SCOPE_DENIED", "DriveAuthError"),
    AUTH_REVOKED("AUTH_REVOKED", "DriveAuthError"),
    AUTH_INTERACTION_REQUIRED("AUTH_INTERACTION_REQUIRED", "DriveAuthError"),
    AUTH_NETWORK_ERROR("AUTH_NETWORK_ERROR", "DriveAuthError"),
    AUTH_FAILED("AUTH_FAILED", "DriveAuthError"),
    NET_FAILED("NET_FAILED", "Error"),
}

class NativeBridgeException(
    val errorCode: NativeErrorCode,
    override val message: String,
    val jsName: String = errorCode.defaultJsName,
    val details: JSONObject? = null,
    cause: Throwable? = null,
) : Exception(message, cause) {

    fun toJson(): JSONObject = JSONObject().apply {
        put("code", errorCode.code)
        put("name", jsName)
        put("message", message)
        if (details != null) {
            put("details", details)
        }
    }
}

/**
 * Frozen push event names (spec §8 — 4 events).
 */
object NativeEventName {
    const val NATIVE_HANDOFF = "native:handoff"
    const val APP_DEEP_LINK = "app.deepLink"
    const val APP_BACK_PRESSED = "app.backPressed"
    const val LLM_DOWNLOAD_PROGRESS = "llm:downloadProgress"
}

/**
 * Frozen RPC method names (spec §8 — 53 methods).
 */
object NativeMethod {
    // db.* (32)
    const val DB_ALL_RECIPES = "db.allRecipes"
    const val DB_GET_RECIPE = "db.getRecipe"
    const val DB_PUT_RECIPE = "db.putRecipe"
    const val DB_DELETE_RECIPE = "db.deleteRecipe"
    const val DB_ALL_MEALS = "db.allMeals"
    const val DB_GET_MEAL = "db.getMeal"
    const val DB_PUT_MEAL = "db.putMeal"
    const val DB_DELETE_MEAL = "db.deleteMeal"
    const val DB_ALL_SESSIONS = "db.allSessions"
    const val DB_GET_SESSION = "db.getSession"
    const val DB_PUT_SESSION = "db.putSession"
    const val DB_DELETE_SESSION = "db.deleteSession"
    const val DB_GET_DRAFT = "db.getDraft"
    const val DB_PUT_DRAFT = "db.putDraft"
    const val DB_DELETE_DRAFT = "db.deleteDraft"
    const val DB_ALL_DRAFT_KEYS = "db.allDraftKeys"
    const val DB_GET_IMAGE = "db.getImage"
    const val DB_PUT_IMAGE = "db.putImage"
    const val DB_ALL_IMAGE_HASHES = "db.allImageHashes"
    const val DB_GET_IMAGES_BY_HASHES = "db.getImagesByHashes"
    const val DB_GET_GROCERY_LIST = "db.getGroceryList"
    const val DB_PUT_GROCERY_LIST = "db.putGroceryList"
    const val DB_MERGE_ARCHIVE = "db.mergeArchive"
    const val DB_PRUNE_ORPHAN_IMAGES = "db.pruneOrphanImages"
    const val DB_HAS_SECRET = "db.hasSecret"
    const val DB_PUT_SECRET = "db.putSecret"
    const val DB_GET_SECRET = "db.getSecret"
    const val DB_DELETE_SECRET = "db.deleteSecret"
    const val DB_GET_SYNC_META = "db.getSyncMeta"
    const val DB_PUT_SYNC_META = "db.putSyncMeta"
    const val DB_DELETE_SYNC_META = "db.deleteSyncMeta"
    const val DB_GET_STORAGE_INFO = "db.getStorageInfo"

    // llm.* (4)
    const val LLM_AVAILABILITY = "llm.availability"
    const val LLM_DOWNLOAD = "llm.download"
    const val LLM_PROMPT_TEXT = "llm.promptText"
    const val LLM_CANCEL = "llm.cancel"

    // scanner.* (2)
    const val SCANNER_SCAN_RECIPE_PAGES = "scanner.scanRecipePages"
    const val SCANNER_OCR_IMAGES = "scanner.ocrImages"

    // auth.* (3)
    const val AUTH_DRIVE_STATUS = "auth.driveStatus"
    const val AUTH_DRIVE_SIGN_IN = "auth.driveSignIn"
    const val AUTH_DRIVE_SIGN_OUT = "auth.driveSignOut"

    // net.* (4)
    const val NET_FETCH_URL = "net.fetchUrl"
    const val NET_FETCH_IMAGE = "net.fetchImage"
    const val NET_CAPTURE_AUTHENTICATED_PAGE = "net.captureAuthenticatedPage"
    const val NET_CLEAR_SITE_LOGINS = "net.clearSiteLogins"

    // share.* (1)
    const val SHARE_CONSUME_PENDING_HANDOFFS = "share.consumePendingHandoffs"

    // wakelock.* (1)
    const val WAKELOCK_SET = "wakelock.set"

    // files.* (1)
    const val FILES_SHARE = "files.share"

    // qr.* (1)
    const val QR_SCAN_SYNC_CODE = "qr.scanSyncCode"

    // app.* (4)
    const val APP_GET_INITIAL_DEEP_LINK = "app.getInitialDeepLink"
    const val APP_BACK_HANDLED = "app.backHandled"
    const val APP_OPEN_EXTERNAL_URL = "app.openExternalUrl"
    const val APP_GET_CAPABILITIES = "app.getCapabilities"
}

/**
 * Helpers for safely encoding Kotlin/org.json values into JS literals for evaluateJavascript,
 * and validating required JSON RPC parameters.
 */
object BridgeJson {
    fun escapeForJs(json: String): String = json
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
        .replace("<", "\\u003c")

    fun quoteJsString(value: String): String = escapeForJs(JSONObject.quote(value))

    fun toJsLiteral(value: Any?): String = when (value) {
        null, JSONObject.NULL -> "null"
        is JSONObject -> escapeForJs(value.toString())
        is JSONArray -> escapeForJs(value.toString())
        is Boolean -> if (value) "true" else "false"
        is Int, is Long -> value.toString()
        is Double -> if (value.isFinite()) value.toString() else "null"
        is Float -> if (value.isFinite()) value.toString() else "null"
        is String -> quoteJsString(value)
        else -> quoteJsString(value.toString())
    }

    fun requireString(params: JSONObject, key: String): String {
        if (!params.has(key) || params.isNull(key)) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Missing required string parameter '$key'",
            )
        }
        val raw = params.opt(key)
        if (raw !is String) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Parameter '$key' must be a string",
            )
        }
        return raw
    }

    fun optionalString(params: JSONObject, key: String): String? {
        if (!params.has(key) || params.isNull(key)) return null
        val raw = params.opt(key)
        return raw as? String
    }

    fun requireBoolean(params: JSONObject, key: String): Boolean {
        if (!params.has(key) || params.isNull(key)) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Missing required boolean parameter '$key'",
            )
        }
        val raw = params.opt(key)
        if (raw !is Boolean) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Parameter '$key' must be a boolean",
            )
        }
        return raw
    }

    fun optionalBoolean(params: JSONObject, key: String, default: Boolean = false): Boolean {
        if (!params.has(key) || params.isNull(key)) return default
        return (params.opt(key) as? Boolean) ?: default
    }

    fun optionalLong(params: JSONObject, key: String): Long? {
        if (!params.has(key) || params.isNull(key)) return null
        val raw = params.opt(key)
        return when (raw) {
            is Number -> raw.toLong()
            else -> null
        }
    }

    fun optionalInt(params: JSONObject, key: String, default: Int): Int {
        if (!params.has(key) || params.isNull(key)) return default
        val raw = params.opt(key)
        return (raw as? Number)?.toInt() ?: default
    }

    fun requireObject(params: JSONObject, key: String): JSONObject {
        val obj = params.optJSONObject(key)
            ?: throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Missing required object parameter '$key'",
            )
        return obj
    }

    fun requireArray(params: JSONObject, key: String): JSONArray {
        val arr = params.optJSONArray(key)
            ?: throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Missing required array parameter '$key'",
            )
        return arr
    }
}
