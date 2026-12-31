package place.mize.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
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
import place.mize.app.features.QrScannerActivity
import place.mize.app.network.AuthenticatedCaptureActivity
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Offline Bundled WebView Shell for Mize on Android.
 *
 * - Serves `assets/web/` via `WebViewAssetLoader` at `https://appassets.androidplatform.net/`
 *   with SPA fallback to `index.html` for non-asset client routes (`/recipe/...`, `/meals`,
 *   `/grocery`, `/meal/...`, `/sync/...`).
 * - Registers `@JavascriptInterface` as `MizeAndroidBridge`.
 * - Intercepts hardware/gesture back press -> pushes `app.backPressed` `{ token }` and waits up
 *   to 250 ms for `app.backHandled` before falling back to system back (`finish()`).
 * - Handles cold/warm App Links (`https://mize.place/...`, `https://mize.app/...`), custom scheme
 *   (`mize://...`), `.mizerecipe`/`.recipebook` `ACTION_VIEW` file opens, and `mize://handoff` flushes.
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
            setAcceptThirdPartyCookies(webView, true)
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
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
                val uri = request?.url ?: return null
                if (uri.host == APP_ASSETS_DOMAIN) {
                    return assetLoader.shouldInterceptRequest(uri)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (uri.host == APP_ASSETS_DOMAIN) {
                    return false
                }
                if (scheme == "http" || scheme == "https") {
                    openExternalUrl(uri.toString())
                    return true
                }
                if (scheme == "mize") {
                    handleDeepLinkUrl(uri.toString(), isColdStart = false)
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                if (url != null && Uri.parse(url).host == APP_ASSETS_DOMAIN) {
                    pageLoaded.set(true)
                }
            }
        }

        setContentView(webView)

        backCallback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!pageLoaded.get()) {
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
        bridge.destroy()
        webView.removeJavascriptInterface(MizeAndroidBridge.JS_INTERFACE_NAME)
        webView.destroy()
        super.onDestroy()
    }

    // -------------------------------------------------------------------------
    // MizeBridgeHost implementation
    // -------------------------------------------------------------------------

    override fun evaluateJs(script: String) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            if (!isDestroyed) {
                webView.evaluateJavascript(script, null)
            }
        } else {
            mainHandler.post {
                if (!isDestroyed) {
                    webView.evaluateJavascript(script, null)
                }
            }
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

        val pageJson = result.data?.getStringExtra(AuthenticatedCaptureActivity.EXTRA_SCRAPED_PAGE_JSON)
            ?: return JSONObject().put("cancelled", true)

        return JSONObject()
            .put("cancelled", false)
            .put("page", JSONObject(pageJson))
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

        if (scheme == "content" || scheme == "file") {
            handleFileOpenUri(uri, isColdStart)
            return
        }

        handleDeepLinkUrl(uri.toString(), isColdStart)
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
        val app = application as MizeApplication
        lifecycleScope.launch(Dispatchers.IO) {
            val filename = resolveDisplayName(uri) ?: "imported.mizerecipe"
            val content = try {
                contentResolver.openInputStream(uri)?.use { stream ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(16 * 1024)
                    var total = 0
                    while (total < MAX_IMPORT_FILE_BYTES) {
                        val n = stream.read(buf, 0, minOf(buf.size, MAX_IMPORT_FILE_BYTES - total))
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        total += n
                    }
                    String(out.toByteArray(), Charsets.UTF_8)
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
            app.handoffQueue.enqueue(payload)
            if (!isColdStart && pageLoaded.get()) {
                flushPendingHandoffsToJs()
            }
        }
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
        if (uri.scheme == "content") {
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
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
    }

    /**
     * Serves bundled files from `assets/web/` with SPA fallback to `assets/web/index.html`
     * for non-asset client routes (`/recipe/...`, `/meals`, `/grocery`, `/meal/...`, `/sync/...`).
     */
    private class SpaAssetsPathHandler(
        private val activity: Activity,
        private val assetSubdir: String,
    ) : WebViewAssetLoader.PathHandler {

        override fun handle(path: String): WebResourceResponse? {
            val cleaned = path.trimStart('/')
            if (cleaned.contains("..")) return null

            val assetManager = activity.assets
            val candidate = if (cleaned.isEmpty()) "index.html" else cleaned

            // 1. Try exact bundled file under assets/web/<candidate>
            try {
                val stream = assetManager.open("$assetSubdir/$candidate")
                val mime = mimeTypeForPath(candidate)
                return WebResourceResponse(mime, encodingForMime(mime), stream)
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
                WebResourceResponse("text/html", "utf-8", indexStream)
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
        }
    }

    companion object {
        private const val APP_ASSETS_DOMAIN = "appassets.androidplatform.net"
        private const val WEB_ASSETS_SUBDIR = "web"
        private const val START_URL = "https://$APP_ASSETS_DOMAIN/"
        private const val MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024
    }
}
