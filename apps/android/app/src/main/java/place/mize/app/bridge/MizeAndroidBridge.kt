package place.mize.app.bridge

import android.content.pm.PackageManager
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import place.mize.app.BuildConfig
import place.mize.app.ai.NativeLlmService
import place.mize.app.auth.GoogleDriveAuthService
import place.mize.app.features.FileShareService
import place.mize.app.features.HandoffQueue
import place.mize.app.features.WakeLockService
import place.mize.app.network.NativeNetworkService
import place.mize.app.scanner.DocumentScannerService
import place.mize.app.storage.MizeRepository
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Host activity contract for UI-bound native RPCs and WebView script evaluation.
 */
interface MizeBridgeHost {
    val activity: AppCompatActivity
    fun isTrustedAppOriginFast(): Boolean
    fun isTrustedAppOriginOnMainThread(): Boolean
    fun evaluateJs(script: String)
    fun clearWebViewCache()
    suspend fun launchDocumentScanner(maxPages: Int, includeImages: Boolean): JSONObject
    suspend fun launchAuthenticatedCapture(url: String): JSONObject
    suspend fun launchQrScanner(): JSONObject
    fun consumeInitialDeepLink(): String?
    fun openExternalUrl(url: String)
}

/**
 * Complete JSON-RPC bridge router exposed to the WebView as `window.MizeAndroidBridge`.
 *
 * Implements all 53 frozen RPC methods, 19 `NativeErrorCode` values, and 4 push events
 * defined in the Frozen Native Bridge Contract (v1).
 */
class MizeAndroidBridge(
    private val host: MizeBridgeHost,
    private val repository: MizeRepository,
    private val llmService: NativeLlmService,
    private val scannerService: DocumentScannerService,
    private val driveAuthService: GoogleDriveAuthService,
    private val networkService: NativeNetworkService,
    private val wakeLockService: WakeLockService,
    private val fileShareService: FileShareService,
    private val handoffQueue: HandoffQueue,
) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val pendingBackTokens = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()

    @JavascriptInterface
    fun postMessage(json: String) {
        // Fast-path origin gate before even scheduling coroutine work
        if (!host.isTrustedAppOriginFast()) return

        scope.launch {
            // Authoritative main-thread verification of live webView.url before dispatching any RPC
            val trustedOrigin = try {
                kotlinx.coroutines.withContext(Dispatchers.Main.immediate) {
                    host.isTrustedAppOriginOnMainThread()
                }
            } catch (_: Throwable) {
                false
            }
            if (!trustedOrigin) return@launch

            val request = try {
                JSONObject(json)
            } catch (_: Throwable) {
                return@launch
            }

            val id = request.optString("id", "")
            val method = request.optString("method", "")
            val params = request.optJSONObject("params") ?: JSONObject()

            if (id.isEmpty()) return@launch

            try {
                val result = dispatch(method, params)
                sendSuccess(id, result)
            } catch (e: NativeBridgeException) {
                sendError(id, e)
            } catch (e: Throwable) {
                sendError(
                    id,
                    NativeBridgeException(
                        NativeErrorCode.INTERNAL_ERROR,
                        "An unexpected internal error occurred.",
                        cause = e,
                    ),
                )
            }
        }
    }

    /**
     * Pushes a native event to `window.__mizeNativeEvent?.(eventName, payload)` on the UI thread.
     */
    fun emitEvent(eventName: String, payload: Any?) {
        val script = "window.__mizeNativeEvent?.(${BridgeJson.quoteJsString(eventName)}, ${BridgeJson.toJsLiteral(payload)})"
        host.evaluateJs(script)
    }

    /**
     * Pushes `app.backPressed` `{ token }` and waits up to 250 ms for `app.backHandled`.
     * Returns `true` if JS handled the back gesture, `false` if timed out or unhandled.
     */
    suspend fun dispatchBackPressed(): Boolean {
        val token = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<Boolean>()
        pendingBackTokens[token] = deferred

        emitEvent(NativeEventName.APP_BACK_PRESSED, JSONObject().put("token", token))

        val handled = try {
            withTimeoutOrNull(BACK_HANDLED_TIMEOUT_MS) {
                deferred.await()
            } ?: false
        } finally {
            pendingBackTokens.remove(token)
        }
        return handled
    }

    fun destroy() {
        for ((_, deferred) in pendingBackTokens) {
            deferred.complete(false)
        }
        pendingBackTokens.clear()
        scope.cancel()
    }

    private fun sendSuccess(id: String, result: Any?) {
        val script = "window.__mizeNativeCallback?.(${BridgeJson.quoteJsString(id)}, true, ${BridgeJson.toJsLiteral(result)})"
        host.evaluateJs(script)
    }

    private fun sendError(id: String, error: NativeBridgeException) {
        val script = "window.__mizeNativeCallback?.(${BridgeJson.quoteJsString(id)}, false, ${BridgeJson.toJsLiteral(error.toJson())})"
        host.evaluateJs(script)
    }

    private suspend fun dispatch(method: String, params: JSONObject): Any? = when (method) {
        // =====================================================================
        // db.* (32 methods)
        // =====================================================================
        NativeMethod.DB_ALL_RECIPES -> {
            val includeDeleted = BridgeJson.optionalBoolean(params, "includeDeleted", false)
            repository.allRecipes(includeDeleted)
        }

        NativeMethod.DB_GET_RECIPE -> {
            val id = BridgeJson.requireString(params, "id")
            repository.getRecipe(id)
        }

        NativeMethod.DB_PUT_RECIPE -> {
            val recipe = BridgeJson.requireObject(params, "recipe")
            repository.putRecipe(recipe)
            null
        }

        NativeMethod.DB_DELETE_RECIPE -> {
            val id = BridgeJson.requireString(params, "id")
            val now = BridgeJson.optionalLong(params, "now")
            repository.deleteRecipe(id, now)
            null
        }

        NativeMethod.DB_ALL_MEALS -> {
            val includeDeleted = BridgeJson.optionalBoolean(params, "includeDeleted", false)
            repository.allMeals(includeDeleted)
        }

        NativeMethod.DB_GET_MEAL -> {
            val id = BridgeJson.requireString(params, "id")
            repository.getMeal(id)
        }

        NativeMethod.DB_PUT_MEAL -> {
            val meal = BridgeJson.requireObject(params, "meal")
            repository.putMeal(meal)
            null
        }

        NativeMethod.DB_DELETE_MEAL -> {
            val id = BridgeJson.requireString(params, "id")
            val now = BridgeJson.optionalLong(params, "now")
            repository.deleteMeal(id, now)
            null
        }

        NativeMethod.DB_ALL_SESSIONS -> repository.allSessions()

        NativeMethod.DB_GET_SESSION -> {
            val key = BridgeJson.requireString(params, "key")
            repository.getSession(key)
        }

        NativeMethod.DB_PUT_SESSION -> {
            val session = BridgeJson.requireObject(params, "session")
            repository.putSession(session)
            null
        }

        NativeMethod.DB_DELETE_SESSION -> {
            val key = BridgeJson.requireString(params, "key")
            repository.deleteSession(key)
            null
        }

        NativeMethod.DB_GET_DRAFT -> {
            val key = BridgeJson.requireString(params, "key")
            repository.getDraft(key)
        }

        NativeMethod.DB_PUT_DRAFT -> {
            val draft = BridgeJson.requireObject(params, "draft")
            repository.putDraft(draft)
            null
        }

        NativeMethod.DB_DELETE_DRAFT -> {
            val key = BridgeJson.requireString(params, "key")
            repository.deleteDraft(key)
            null
        }

        NativeMethod.DB_ALL_DRAFT_KEYS -> repository.allDraftKeys()

        NativeMethod.DB_GET_IMAGE -> {
            val hash = BridgeJson.requireString(params, "hash")
            repository.getImage(hash)
        }

        NativeMethod.DB_PUT_IMAGE -> {
            val image = BridgeJson.requireObject(params, "image")
            repository.putImage(image)
            null
        }

        NativeMethod.DB_ALL_IMAGE_HASHES -> repository.allImageHashes()

        NativeMethod.DB_GET_IMAGES_BY_HASHES -> {
            val hashesArr = BridgeJson.requireArray(params, "hashes")
            val hashes = ArrayList<String>(hashesArr.length())
            for (i in 0 until hashesArr.length()) {
                val h = hashesArr.optString(i, "")
                if (h.isNotEmpty()) hashes.add(h)
            }
            repository.getImagesByHashes(hashes)
        }

        NativeMethod.DB_GET_GROCERY_LIST -> repository.getGroceryList()

        NativeMethod.DB_PUT_GROCERY_LIST -> {
            val grocery = BridgeJson.requireObject(params, "grocery")
            repository.putGroceryList(grocery)
            null
        }

        NativeMethod.DB_MERGE_ARCHIVE -> {
            val recipes = params.optJSONArray("recipes") ?: JSONArray()
            val meals = params.optJSONArray("meals") ?: JSONArray()
            val images = params.optJSONArray("images") ?: JSONArray()
            val grocery = if (params.isNull("grocery")) null else params.optJSONObject("grocery")
            val sessions = if (params.isNull("sessions")) null else params.optJSONArray("sessions")
            repository.mergeArchive(recipes, meals, images, grocery, sessions)
        }

        NativeMethod.DB_PRUNE_ORPHAN_IMAGES -> repository.pruneOrphanImages()

        NativeMethod.DB_HAS_SECRET -> {
            val name = BridgeJson.requireString(params, "name")
            repository.hasSecret(name)
        }

        NativeMethod.DB_PUT_SECRET -> {
            val name = BridgeJson.requireString(params, "name")
            val plaintext = BridgeJson.requireString(params, "plaintext")
            repository.putSecret(name, plaintext)
        }

        NativeMethod.DB_GET_SECRET -> {
            val name = BridgeJson.requireString(params, "name")
            repository.getSecret(name)
        }

        NativeMethod.DB_DELETE_SECRET -> {
            val name = BridgeJson.requireString(params, "name")
            repository.deleteSecret(name)
            null
        }

        NativeMethod.DB_GET_SYNC_META -> {
            val key = BridgeJson.requireString(params, "key")
            repository.getSyncMeta(key)
        }

        NativeMethod.DB_PUT_SYNC_META -> {
            val key = BridgeJson.requireString(params, "key")
            val valueJson = BridgeJson.requireString(params, "valueJson")
            repository.putSyncMeta(key, valueJson)
            null
        }

        NativeMethod.DB_DELETE_SYNC_META -> {
            val key = BridgeJson.requireString(params, "key")
            repository.deleteSyncMeta(key)
            null
        }

        NativeMethod.DB_GET_STORAGE_INFO -> repository.getStorageInfo()

        // =====================================================================
        // llm.* (4 methods)
        // =====================================================================
        NativeMethod.LLM_AVAILABILITY -> llmService.availability()

        NativeMethod.LLM_DOWNLOAD -> llmService.download { fraction ->
            emitEvent(
                NativeEventName.LLM_DOWNLOAD_PROGRESS,
                JSONObject().put("fraction", fraction),
            )
        }

        NativeMethod.LLM_PROMPT_TEXT -> {
            val systemPrompt = BridgeJson.optionalString(params, "systemPrompt").orEmpty()
            val prompt = BridgeJson.requireString(params, "prompt")
            val responseSchema = if (params.isNull("responseSchema")) {
                null
            } else {
                params.optJSONObject("responseSchema")
            }
            val requestId = BridgeJson.requireString(params, "requestId")
            val maxOutputChars = BridgeJson.optionalInt(
                params,
                "maxOutputChars",
                NativeLlmService.DEFAULT_MAX_OUTPUT_CHARS,
            )
            llmService.promptText(
                systemPrompt = systemPrompt,
                prompt = prompt,
                responseSchema = responseSchema,
                requestId = requestId,
                maxOutputChars = maxOutputChars,
            )
        }

        NativeMethod.LLM_CANCEL -> {
            val requestId = BridgeJson.requireString(params, "requestId")
            llmService.cancel(requestId)
            null
        }

        // =====================================================================
        // scanner.* (2 methods)
        // =====================================================================
        NativeMethod.SCANNER_SCAN_RECIPE_PAGES -> {
            val maxPages = BridgeJson.optionalInt(
                params,
                "maxPages",
                DocumentScannerService.DEFAULT_MAX_PAGES,
            )
            val includeImages = BridgeJson.optionalBoolean(params, "includeImages", false)
            host.launchDocumentScanner(maxPages, includeImages)
        }

        NativeMethod.SCANNER_OCR_IMAGES -> {
            val images = BridgeJson.requireArray(params, "images")
            scannerService.ocrImages(images)
        }

        // =====================================================================
        // auth.* (3 methods)
        // =====================================================================
        NativeMethod.AUTH_DRIVE_STATUS -> driveAuthService.driveStatus()

        NativeMethod.AUTH_DRIVE_SIGN_IN -> {
            val interactive = BridgeJson.requireBoolean(params, "interactive")
            val loginHint = BridgeJson.optionalString(params, "loginHint")
            val forceAccountPicker = BridgeJson.optionalBoolean(params, "forceAccountPicker", false)
            driveAuthService.driveSignIn(
                activity = host.activity,
                interactive = interactive,
                loginHint = loginHint,
                forceAccountPicker = forceAccountPicker,
            )
        }

        NativeMethod.AUTH_DRIVE_SIGN_OUT -> {
            val revoke = BridgeJson.optionalBoolean(params, "revoke", true)
            driveAuthService.driveSignOut(revoke)
            null
        }

        // =====================================================================
        // net.* (4 methods)
        // =====================================================================
        NativeMethod.NET_FETCH_URL -> {
            val url = BridgeJson.requireString(params, "url")
            val timeoutMs = if (params.has("timeoutMs") && !params.isNull("timeoutMs")) {
                BridgeJson.optionalInt(params, "timeoutMs", 20_000)
            } else {
                null
            }
            networkService.fetchUrl(url, timeoutMs)
        }

        NativeMethod.NET_FETCH_IMAGE -> {
            val url = BridgeJson.requireString(params, "url")
            val maxBytes = BridgeJson.optionalInt(
                params,
                "maxBytes",
                NativeNetworkService.DEFAULT_MAX_IMAGE_BYTES,
            )
            networkService.fetchImage(url, maxBytes)
        }

        NativeMethod.NET_CAPTURE_AUTHENTICATED_PAGE -> {
            val url = BridgeJson.requireString(params, "url")
            NativeNetworkService.validateHttpUrl(url)
            host.launchAuthenticatedCapture(url)
        }

        NativeMethod.NET_CLEAR_SITE_LOGINS -> {
            networkService.clearSiteLogins(host.activity) {
                host.clearWebViewCache()
            }
            null
        }

        // =====================================================================
        // share.* (1 method)
        // =====================================================================
        NativeMethod.SHARE_CONSUME_PENDING_HANDOFFS -> handoffQueue.consumeAllAsJson()

        // =====================================================================
        // wakelock.* (1 method)
        // =====================================================================
        NativeMethod.WAKELOCK_SET -> {
            val enabled = BridgeJson.requireBoolean(params, "enabled")
            wakeLockService.set(host.activity, enabled)
        }

        // =====================================================================
        // files.* (1 method)
        // =====================================================================
        NativeMethod.FILES_SHARE -> {
            val filename = BridgeJson.requireString(params, "filename")
            val content = BridgeJson.requireString(params, "content")
            val mimeType = BridgeJson.optionalString(params, "mimeType") ?: "application/json"
            fileShareService.shareFile(host.activity, filename, content, mimeType)
        }

        // =====================================================================
        // qr.* (1 method)
        // =====================================================================
        NativeMethod.QR_SCAN_SYNC_CODE -> host.launchQrScanner()

        // =====================================================================
        // app.* (4 methods)
        // =====================================================================
        NativeMethod.APP_GET_INITIAL_DEEP_LINK -> {
            val url = host.consumeInitialDeepLink()
            JSONObject().put("url", url ?: JSONObject.NULL)
        }

        NativeMethod.APP_BACK_HANDLED -> {
            val token = BridgeJson.requireString(params, "token")
            val handled = BridgeJson.requireBoolean(params, "handled")
            pendingBackTokens.remove(token)?.complete(handled)
            null
        }

        NativeMethod.APP_OPEN_EXTERNAL_URL -> {
            val url = BridgeJson.requireString(params, "url")
            NativeNetworkService.validateHttpUrl(url)
            host.openExternalUrl(url)
            null
        }

        NativeMethod.APP_GET_CAPABILITIES -> buildCapabilities()

        else -> throw NativeBridgeException(
            NativeErrorCode.UNKNOWN_METHOD,
            "Unknown native bridge method: '$method'",
        )
    }

    private suspend fun buildCapabilities(): JSONObject {
        val llmAvailability = llmService.availability()
        val llmProvider = if (llmAvailability == NativeLlmService.STATUS_UNAVAILABLE) {
            "none"
        } else {
            "mlkit-genai-nano"
        }
        val hasCamera = host.activity.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)

        return JSONObject().apply {
            put("platform", "android")
            put("osVersion", Build.VERSION.RELEASE ?: Build.VERSION.SDK_INT.toString())
            put("appVersion", BuildConfig.VERSION_NAME)
            put("buildNumber", BuildConfig.VERSION_CODE.toString())
            put("llmAvailability", llmAvailability)
            put("llmProvider", llmProvider)
            put("hasDocumentScanner", true)
            put("hasQrScanner", hasCamera)
            put("driveAuthConfigured", driveAuthService.isConfigured())
            parseFlagOverrides()?.let { put("flagOverrides", it) }
        }
    }

    private fun parseFlagOverrides(): JSONObject? {
        val raw = BuildConfig.MIZE_FLAG_OVERRIDES_JSON.trim()
        if (raw.isEmpty()) return null
        return try {
            val parsed = JSONObject(raw)
            if (parsed.length() > 0) parsed else null
        } catch (_: Throwable) {
            null
        }
    }

    companion object {
        const val JS_INTERFACE_NAME = "MizeAndroidBridge"
        private const val BACK_HANDLED_TIMEOUT_MS = 250L
    }
}
