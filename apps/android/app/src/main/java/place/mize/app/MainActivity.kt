package place.mize.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import place.mize.app.bridge.MizeAndroidBridge
import place.mize.app.bridge.MizeBridgeHost
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import place.mize.app.bridge.NativeEventName
import place.mize.app.features.DeepLinkParser
import place.mize.app.features.HandoffQueue
import place.mize.app.features.QrScannerActivity
import place.mize.app.features.ShareReceiverActivity
import place.mize.app.network.AuthenticatedCaptureActivity
import place.mize.app.network.NativeNetworkService
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Offline Bundled WebView Shell for Mize on Android.
 *
 * - Serves `assets/web/` via `WebViewAssetLoader` at `https://appassets.androidplatform.net/`
 *   with SPA fallback to `index.html` for non-asset client routes (`/recipe/...`, `/meals`,
 *   `/grocery`, `/meal/...`, `/sync/...`), strict CSP & security headers, and canonical path checks.
 * - Registers `@JavascriptInterface` as `MizeAndroidBridge` with strict origin verification on
 *   incoming RPCs and outgoing `evaluateJavascript` callbacks/events.
 * - Enforces fail-closed WebView navigation (`shouldOverrideUrlLoading`) and request interception
 *   (`shouldInterceptRequest`).
 * - Intercepts hardware/gesture back press -> pushes `app.backPressed` `{ token }` and waits up
 *   to 250 ms for `app.backHandled` before falling back to system back (`finish()`).
 * - Handles cold/warm App Links (`https://mize.place/...`, `https://mize.app/...`), custom scheme
 *   (`mize://...`), external `content://` `.mizerecipe`/`.recipebook` `ACTION_VIEW` file opens,
 *   and `mize://handoff` flushes.
 */
class MainActivity : AppCompatActivity(), MizeBridgeHost {

    override val activity: AppCompatActivity
        get() = this

    private lateinit var webView: WebView
    private lateinit var bridge: MizeAndroidBridge
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var backCallback: OnBackPressedCallback

    private val mainHandler = Handler(Looper.getMainLooper())
    private val pageLoaded = AtomicBoolean(false)
    private val verifiedAppOrigin = AtomicBoolean(false)
    private val initialDeepLink = AtomicReference<String?>(null)

    private var pendingScannerDeferred: CompletableDeferred<ActivityResult>? = null
    private var pendingCaptureDeferred: CompletableDeferred<ActivityResult>? = null
    private var pendingQrDeferred: CompletableDeferred<ActivityResult>? = null
    private var pendingCameraPermissionDeferred: CompletableDeferred<Boolean>? = null

    private val scannerLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult(),
    ) { result ->
        pendingScannerDeferred?.complete(result)
        pendingScannerDeferred = null
    }

    private val captureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        pendingCaptureDeferred?.complete(result)
        pendingCaptureDeferred = null
    }

    private val qrLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        pendingQrDeferred?.complete(result)
        pendingQrDeferred = null
    }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        pendingCameraPermissionDeferred?.complete(granted)
        pendingCameraPermissionDeferred = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val app = application as MizeApplication
        val mizeBg = ContextCompat.getColor(this, R.color.mize_bg)

        val spaHandler = SpaAssetsPathHandler(this, WEB_ASSETS_SUBDIR)
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_ASSETS_DOMAIN)
            .addPathHandler("/assets/web/", spaHandler)
            .addPathHandler("/", spaHandler)
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(mizeBg)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            overScrollMode = WebView.OVER_SCROLL_NEVER
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime(),
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            // Disable third-party cookies on the main app shell so capture cookies are never leaked
            setAcceptThirdPartyCookies(webView, false)
        }

        @Suppress("DEPRECATION")
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        bridge = MizeAndroidBridge(
            host = this,
            repository = app.repository,
            llmService = app.llmService,
            scannerService = app.scannerService,
            driveAuthService = app.driveAuthService,
            networkService = app.networkService,
            wakeLockService = app.wakeLockService,
            fileShareService = app.fileShareService,
            handoffQueue = app.handoffQueue,
        )

        webView.addJavascriptInterface(bridge, MizeAndroidBridge.JS_INTERFACE_NAME)
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse? {
                val uri = request?.url ?: return blockedResponse(403, "Forbidden")

                // 1. App origin: always served exclusively by assetLoader; never fall through to network
                if (isAppAssetsUri(uri)) {
                    return assetLoader.shouldInterceptRequest(uri)
                        ?: blockedResponse(404, "Not Found")
                }

                // 2. Never allow non-app-origin main frame loads
                if (request.isForMainFrame) {
                    return blockedResponse(403, "Forbidden")
                }

                // 3. Block any non-app-origin subframes, documents, objects, or external scripts
                val fetchDest = request.requestHeaders
                    ?.entries
                    ?.firstOrNull { it.key.equals("Sec-Fetch-Dest", ignoreCase = true) }
                    ?.value
                    ?.lowercase()
                    .orEmpty()
                if (fetchDest in BLOCKED_SUBRESOURCE_DESTS) {
                    return blockedResponse(403, "Forbidden")
                }

                // 4. Allow only explicitly permitted HTTPS subresources (Typekit, Google Drive API,
                //    Metered signaling/TURN, or public HTTPS images) without userInfo or custom ports
                if (isAllowedExternalSubresource(uri, fetchDest)) {
                    return null
                }

                return blockedResponse(403, "Forbidden")
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                // Fail-closed: only allow in-WebView navigation for the exact app assets origin
                val uri = request?.url ?: return true
                if (isAppAssetsUri(uri)) {
                    return false
                }

                val scheme = uri.scheme?.lowercase().orEmpty()
                if (scheme == "http" || scheme == "https") {
                    if (NativeNetworkService.isPublicHttpUrl(uri.toString())) {
                        openExternalUrl(uri.toString())
                    }
                    return true
                }
                if (scheme == "mize") {
                    handleDeepLinkUrl(uri.toString(), isColdStart = false)
                    return true
                }

                // Block all other schemes (javascript:, data:, file:, content:, blob:, intent:, etc.)
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val trusted = isAppAssetsUriString(url)
                verifiedAppOrigin.set(trusted)
                if (!trusted) {
                    pageLoaded.set(false)
                }
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                val trusted = isAppAssetsUriString(url)
                verifiedAppOrigin.set(trusted)
                if (!trusted) {
                    pageLoaded.set(false)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                val trusted = isAppAssetsUriString(url)
                verifiedAppOrigin.set(trusted)
                pageLoaded.set(trusted)
            }
        }

        setContentView(webView)

        backCallback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!pageLoaded.get() || !verifiedAppOrigin.get()) {
                    finish()
                    return
                }
                lifecycleScope.launch {
                    val handled = bridge.dispatchBackPressed()
                    if (!handled) {
                        finish()
                    }
                }
            }
        }
        onBackPressedDispatcher.addCallback(this, backCallback)

        // Process cold-start intent before loading the WebView so initialDeepLink / handoffs are ready
        handleIncomingIntent(intent, isColdStart = true)
        webView.loadUrl(START_URL)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent, isColdStart = !pageLoaded.get())
    }

    override fun onResume() {
        super.onResume()
        val driveAuth = (application as MizeApplication).driveAuthService
        if (driveAuth.hasPendingInteractiveFlow()) {
            // Brief grace window so OAuthRedirectActivity finishes delivering redirect if active
            mainHandler.postDelayed({
                if (driveAuth.hasPendingInteractiveFlow()) {
                    driveAuth.onHostActivityResumedWithoutRedirect()
                }
            }, 200L)
        }
    }

    override fun onDestroy() {
        verifiedAppOrigin.set(false)
        pageLoaded.set(false)
        bridge.destroy()
        webView.removeJavascriptInterface(MizeAndroidBridge.JS_INTERFACE_NAME)
        webView.destroy()
        super.onDestroy()
    }

    // -------------------------------------------------------------------------
    // MizeBridgeHost implementation
    // -------------------------------------------------------------------------

    override fun isTrustedAppOriginFast(): Boolean = !isDestroyed && verifiedAppOrigin.get()

    override fun isTrustedAppOriginOnMainThread(): Boolean {
        if (isDestroyed || !verifiedAppOrigin.get()) return false
        return isAppAssetsUriString(webView.url)
    }

    override fun evaluateJs(script: String) {
        val runIfTrusted = {
            if (isTrustedAppOriginOnMainThread()) {
                webView.evaluateJavascript(script, null)
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runIfTrusted()
        } else {
            mainHandler.post(runIfTrusted)
        }
    }

    override fun clearWebViewCache() {
        val clear = {
            if (!isDestroyed) {
                webView.clearCache(true)
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            clear()
        } else {
            mainHandler.post(clear)
        }
    }

    override suspend fun launchDocumentScanner(maxPages: Int, includeImages: Boolean): JSONObject {
        val scannerService = (application as MizeApplication).scannerService
        val intentSender = scannerService.prepareScannerIntentSender(this, maxPages)

        val deferred = CompletableDeferred<ActivityResult>()
        withContext(Dispatchers.Main) {
            pendingScannerDeferred?.cancel()
            pendingScannerDeferred = deferred
            scannerLauncher.launch(IntentSenderRequest.Builder(intentSender).build())
        }

        val result = deferred.await()
        return scannerService.processScanActivityResult(result.resultCode, result.data, includeImages)
    }

    override suspend fun launchAuthenticatedCapture(url: String): JSONObject {
        val deferred = CompletableDeferred<ActivityResult>()
        withContext(Dispatchers.Main) {
            pendingCaptureDeferred?.cancel()
            pendingCaptureDeferred = deferred
            val intent = Intent(this@MainActivity, AuthenticatedCaptureActivity::class.java).apply {
                putExtra(AuthenticatedCaptureActivity.EXTRA_URL, url)
            }
            captureLauncher.launch(intent)
        }

        val result = deferred.await()
        if (result.resultCode != Activity.RESULT_OK) {
            return JSONObject().put("cancelled", true)
        }

        val fileName = result.data?.getStringExtra(AuthenticatedCaptureActivity.EXTRA_SCRAPED_PAGE_FILE)
            ?: return JSONObject().put("cancelled", true)

        val pageJson = withContext(Dispatchers.IO) {
            readAndDeleteCaptureTempFile(fileName)
        } ?: return JSONObject().put("cancelled", true)

        val pageObj = try {
            JSONObject(pageJson)
        } catch (_: Throwable) {
            return JSONObject().put("cancelled", true)
        }

        return JSONObject()
            .put("cancelled", false)
            .put("page", pageObj)
    }

    private fun readAndDeleteCaptureTempFile(fileName: String): String? {
        if (fileName.isBlank() || fileName.contains('/') || fileName.contains('\\') || fileName.contains("..")) {
            return null
        }
        val captureDir = File(cacheDir, AuthenticatedCaptureActivity.CAPTURE_CACHE_SUBDIR)
        val target = File(captureDir, fileName)
        return try {
            val dirCanonical = captureDir.canonicalPath
            val targetCanonical = target.canonicalPath
            if (!targetCanonical.startsWith("$dirCanonical${File.separator}")) {
                return null
            }
            if (!target.isFile) return null
            val len = target.length()
            if (len <= 0L || len > AuthenticatedCaptureActivity.MAX_EXTRACTED_JSON_BYTES) {
                return null
            }
            target.readText(Charsets.UTF_8)
        } catch (_: Throwable) {
            null
        } finally {
            try {
                target.delete()
            } catch (_: Throwable) {
                // Best-effort cleanup
            }
        }
    }

    override suspend fun launchQrScanner(): JSONObject {
        val granted = ensureCameraPermission()
        if (!granted) {
            throw NativeBridgeException(
                NativeErrorCode.PERMISSION_DENIED,
                "Camera permission is required to scan sync QR codes.",
            )
        }

        val deferred = CompletableDeferred<ActivityResult>()
        withContext(Dispatchers.Main) {
            pendingQrDeferred?.cancel()
            pendingQrDeferred = deferred
            qrLauncher.launch(Intent(this@MainActivity, QrScannerActivity::class.java))
        }

        val result = deferred.await()
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            return JSONObject().put("cancelled", true)
        }

        val code = result.data?.getStringExtra(QrScannerActivity.EXTRA_CODE)
        val url = result.data?.getStringExtra(QrScannerActivity.EXTRA_URL)
        return JSONObject().apply {
            if (!code.isNullOrEmpty()) put("code", code)
            if (!url.isNullOrEmpty()) put("url", url)
        }
    }

    override fun consumeInitialDeepLink(): String? = initialDeepLink.getAndSet(null)

    override fun openExternalUrl(url: String) {
        if (!NativeNetworkService.isPublicHttpUrl(url)) return
        mainHandler.post {
            try {
                val customTabs = CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .build()
                customTabs.launchUrl(this, Uri.parse(url))
            } catch (_: Throwable) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Throwable) {
                    // No browser available
                }
            }
        }
    }

    private suspend fun ensureCameraPermission(): Boolean {
        val status = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
        if (status == PackageManager.PERMISSION_GRANTED) return true

        val deferred = CompletableDeferred<Boolean>()
        withContext(Dispatchers.Main) {
            pendingCameraPermissionDeferred?.cancel()
            pendingCameraPermissionDeferred = deferred
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
        return deferred.await()
    }

    // -------------------------------------------------------------------------
    // Incoming Intents (Deep Links, File Opens, Handoff Flushes)
    // -------------------------------------------------------------------------

    private fun handleIncomingIntent(intent: Intent?, isColdStart: Boolean) {
        if (intent == null || intent.action != Intent.ACTION_VIEW) return
        val uri = intent.data ?: return
        val scheme = uri.scheme?.lowercase().orEmpty()

        // Strictly accept content:// only (never file://) for file opens
        if (scheme == "content") {
            handleFileOpenUri(uri, isColdStart)
            return
        }

        if (scheme == "https" || scheme == "mize") {
            handleDeepLinkUrl(uri.toString(), isColdStart)
        }
    }

    private fun handleDeepLinkUrl(url: String, isColdStart: Boolean) {
        when (DeepLinkParser.classify(url)) {
            DeepLinkParser.Kind.HANDOFF -> {
                if (!isColdStart && pageLoaded.get()) {
                    flushPendingHandoffsToJs()
                }
                // On cold start, items stay in HandoffQueue for JS boot pull via share.consumePendingHandoffs
            }

            DeepLinkParser.Kind.DEEP_LINK -> {
                if (isColdStart || !pageLoaded.get()) {
                    initialDeepLink.set(url)
                } else {
                    bridge.emitEvent(
                        NativeEventName.APP_DEEP_LINK,
                        JSONObject().put("url", url),
                    )
                }
            }

            DeepLinkParser.Kind.UNSUPPORTED -> Unit
        }
    }

    private fun handleFileOpenUri(uri: Uri, isColdStart: Boolean) {
        if (!ShareReceiverActivity.isSafeExternalContentUri(this, uri)) return

        val app = application as MizeApplication
        lifecycleScope.launch(Dispatchers.IO) {
            val filename = resolveDisplayName(uri) ?: "imported.mizerecipe"
            val content = try {
                contentResolver.openInputStream(uri)?.use { stream ->
                    val bytes = readExactOrNullIfExceeds(stream, MAX_IMPORT_FILE_BYTES) ?: return@launch
                    String(bytes, Charsets.UTF_8)
                }
            } catch (_: Throwable) {
                null
            } ?: return@launch

            if (content.isBlank()) return@launch

            val payload = JSONObject().apply {
                put("kind", "file")
                put("filename", filename)
                put("content", content)
            }
            try {
                app.handoffQueue.enqueue(payload)
            } catch (_: HandoffQueue.HandoffCapacityException) {
                return@launch
            } catch (_: Throwable) {
                return@launch
            }
            if (!isColdStart && pageLoaded.get()) {
                flushPendingHandoffsToJs()
            }
        }
    }

    private fun readExactOrNullIfExceeds(stream: InputStream, maxBytes: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val n = stream.read(buf)
            if (n <= 0) break
            total += n
            if (total > maxBytes) return null
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun flushPendingHandoffsToJs() {
        val app = application as MizeApplication
        lifecycleScope.launch(Dispatchers.IO) {
            val envelopes = app.handoffQueue.consumeAll()
            for (envelope in envelopes) {
                bridge.emitEvent(NativeEventName.NATIVE_HANDOFF, envelope)
            }
        }
    }

    private fun resolveDisplayName(uri: Uri): String? {
        if (!ShareReceiverActivity.isSafeExternalContentUri(this, uri)) return null
        var cursor: Cursor? = null
        try {
            cursor = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            if (cursor != null && cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) {
                    val name = cursor.getString(idx)
                    if (!name.isNullOrBlank()) return name
                }
            }
        } catch (_: Throwable) {
            // Fall back to path segment
        } finally {
            cursor?.close()
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
    }

    private fun blockedResponse(statusCode: Int, reason: String): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "utf-8",
            statusCode,
            reason,
            SECURITY_HEADERS,
            ByteArrayInputStream(ByteArray(0)),
        )
    }

    /**
     * Serves bundled files from `assets/web/` with SPA fallback to `assets/web/index.html`
     * for non-asset client routes (`/recipe/...`, `/meals`, `/grocery`, `/meal/...`, `/sync/...`),
     * attaching strict CSP and security headers to every response.
     */
    internal class SpaAssetsPathHandler(
        private val activity: Activity,
        private val assetSubdir: String,
    ) : WebViewAssetLoader.PathHandler {

        override fun handle(path: String): WebResourceResponse? {
            val cleaned = sanitizeAssetPath(path) ?: return null
            val assetManager = activity.assets
            val candidate = if (cleaned.isEmpty()) "index.html" else cleaned

            // 1. Try exact bundled file under assets/web/<candidate>
            try {
                val stream = assetManager.open("$assetSubdir/$candidate")
                val mime = mimeTypeForPath(candidate)
                return WebResourceResponse(
                    mime,
                    encodingForMime(mime),
                    200,
                    "OK",
                    SECURITY_HEADERS,
                    stream,
                )
            } catch (_: IOException) {
                // Fall through to SPA route fallback check
            }

            // 2. If this looks like a missing static asset (e.g. .js/.css/.png), return 404
            if (hasStaticAssetExtension(candidate)) {
                return null
            }

            // 3. SPA client route fallback -> assets/web/index.html
            return try {
                val indexStream = assetManager.open("$assetSubdir/index.html")
                WebResourceResponse(
                    "text/html",
                    "utf-8",
                    200,
                    "OK",
                    SECURITY_HEADERS,
                    indexStream,
                )
            } catch (_: IOException) {
                null
            }
        }

        private fun hasStaticAssetExtension(path: String): Boolean {
            val file = path.substringAfterLast('/')
            val ext = file.substringAfterLast('.', "").lowercase()
            if (ext.isEmpty() || ext == file.lowercase()) return false
            return ext in STATIC_EXTENSIONS
        }

        private fun mimeTypeForPath(path: String): String {
            return when (path.substringAfterLast('.', "").lowercase()) {
                "html", "htm" -> "text/html"
                "js", "mjs" -> "application/javascript"
                "css" -> "text/css"
                "json" -> "application/json"
                "svg" -> "image/svg+xml"
                "png" -> "image/png"
                "jpg", "jpeg" -> "image/jpeg"
                "webp" -> "image/webp"
                "avif" -> "image/avif"
                "ico" -> "image/x-icon"
                "woff2" -> "font/woff2"
                "woff" -> "font/woff"
                "ttf" -> "font/ttf"
                "txt" -> "text/plain"
                "wasm" -> "application/wasm"
                else -> "application/octet-stream"
            }
        }

        private fun encodingForMime(mime: String): String? {
            return if (mime.startsWith("text/") ||
                mime == "application/javascript" ||
                mime == "application/json" ||
                mime == "image/svg+xml"
            ) {
                "utf-8"
            } else {
                null
            }
        }

        companion object {
            private val STATIC_EXTENSIONS = setOf(
                "js", "mjs", "css", "map", "png", "jpg", "jpeg", "webp",
                "avif", "svg", "ico", "woff", "woff2", "ttf", "json", "wasm",
            )
            private val FORBIDDEN_ENCODINGS = listOf("%2e", "%2f", "%5c", "%00")

            /**
             * Validates and canonicalizes an incoming asset path, rejecting backslashes, null/control
             * chars, percent-encoded traversal, `.` / `..`, dotfiles (e.g. `.gitkeep`), and
             * non-canonical empty segments.
             */
            fun sanitizeAssetPath(rawPath: String): String? {
                if (rawPath.contains('\\') || rawPath.any { it < ' ' || it == '\u007F' }) {
                    return null
                }
                val lower = rawPath.lowercase()
                if (FORBIDDEN_ENCODINGS.any { lower.contains(it) }) {
                    return null
                }
                val trimmed = rawPath.trim('/')
                if (trimmed.isEmpty()) return ""

                val segments = trimmed.split('/')
                for (seg in segments) {
                    if (seg.isEmpty() || seg == "." || seg == ".." || seg.startsWith('.')) {
                        return null
                    }
                }
                return segments.joinToString("/")
            }
        }
    }

    companion object {
        const val APP_ASSETS_DOMAIN = "appassets.androidplatform.net"
        private const val WEB_ASSETS_SUBDIR = "web"
        private const val START_URL = "https://$APP_ASSETS_DOMAIN/"
        private const val MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024 // 10 MB

        private const val APP_CSP =
            "default-src 'self'; " +
                "script-src 'self'; " +
                "style-src 'self' 'unsafe-inline' https://use.typekit.net https://p.typekit.net; " +
                "font-src 'self' https://use.typekit.net https://p.typekit.net; " +
                "img-src 'self' data: blob: https:; " +
                "connect-src 'self' https://www.googleapis.com https://*.metered.ca wss://*.metered.ca https://*.metered.live; " +
                "object-src 'none'; " +
                "frame-src 'none'; " +
                "frame-ancestors 'none'; " +
                "base-uri 'self'"

        internal val SECURITY_HEADERS: Map<String, String> = mapOf(
            "Content-Security-Policy" to APP_CSP,
            "X-Content-Type-Options" to "nosniff",
            "X-Frame-Options" to "DENY",
            "Referrer-Policy" to "no-referrer",
        )

        private val BLOCKED_SUBRESOURCE_DESTS = setOf(
            "iframe", "frame", "document", "object", "embed", "script",
        )

        private val ALLOWED_EXACT_EXTERNAL_HOSTS = setOf(
            "use.typekit.net",
            "p.typekit.net",
            "www.googleapis.com",
        )

        fun isAppAssetsUri(uri: Uri?): Boolean {
            if (uri == null) return false
            val scheme = uri.scheme ?: return false
            val host = uri.host ?: return false
            val encodedAuthority = uri.encodedAuthority ?: return false
            return scheme.equals("https", ignoreCase = true) &&
                host.equals(APP_ASSETS_DOMAIN, ignoreCase = true) &&
                uri.port == -1 &&
                uri.userInfo == null &&
                encodedAuthority.equals(APP_ASSETS_DOMAIN, ignoreCase = true)
        }

        fun isAppAssetsUriString(url: String?): Boolean {
            if (url.isNullOrBlank()) return false
            val parsed = try {
                Uri.parse(url)
            } catch (_: Throwable) {
                return false
            }
            return isAppAssetsUri(parsed)
        }

        internal fun isAllowedExternalSubresource(uri: Uri, fetchDest: String): Boolean {
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme != "https") return false
            if (uri.userInfo != null) return false
            if (uri.port != -1 && uri.port != 443) return false

            val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
            if (host in ALLOWED_EXACT_EXTERNAL_HOSTS ||
                host.endsWith(".metered.ca") ||
                host.endsWith(".metered.live")
            ) {
                return true
            }

            // Allow external HTTPS images for recipe previews, subject to SSRF public-host check
            if (fetchDest == "image" && !NativeNetworkService.isBlockedHostName(host)) {
                return true
            }

            return false
        }
    }
}
