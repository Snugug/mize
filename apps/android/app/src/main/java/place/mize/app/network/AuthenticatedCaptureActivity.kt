package place.mize.app.network

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import org.json.JSONTokener
import place.mize.app.R
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * Modal Activity hosting a persistent-cookie WebView so the user can sign in to subscription /
 * paywalled recipe sites (e.g. NYT Cooking) and tap "Import Recipe" to run the bundled
 * `assets/extractors/share-extractor.js` inside the authenticated DOM (spec §6.1).
 *
 * Security controls:
 * - Hardened WebSettings: no file/content access, no universal/file URL access, no popups/multi-window,
 *   `MIXED_CONTENT_NEVER_ALLOW`.
 * - Validates `initialUrl` and all navigations/subresources against public `http(s)` + SSRF DNS rules.
 * - Updates `hostLabel` on `onPageStarted`, `doUpdateVisitedHistory`, and `onPageFinished`.
 * - Runs extraction in a single self-contained IIFE returning JSON directly (no mutable `window` hook),
 *   caps output at 512 KB, and transfers the payload via a private cache temp file to avoid Binder
 *   `TransactionTooLargeException`.
 */
class AuthenticatedCaptureActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var hostLabel: TextView
    private lateinit var backButton: Button
    private lateinit var forwardButton: Button
    private lateinit var importButton: Button
    private lateinit var progressBar: ProgressBar

    private val safeDns = NativeNetworkService.SafePublicDns()
    private var extractorJsCache: String? = null
    private var isExtracting = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val initialUrl = intent.getStringExtra(EXTRA_URL).orEmpty()
        val validatedInitial = try {
            NativeNetworkService.validatePublicHttpUrl(initialUrl)
        } catch (_: Throwable) {
            setResult(Activity.RESULT_CANCELED)
            finish()
            return
        }

        val bgColor = ContextCompat.getColor(this, R.color.mize_bg)
        val surfaceColor = ContextCompat.getColor(this, R.color.mize_surface)
        val accentColor = ContextCompat.getColor(this, R.color.mize_accent)
        val creamColor = ContextCompat.getColor(this, R.color.mize_cream)
        val mutedColor = ContextCompat.getColor(this, R.color.mize_muted)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bgColor)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        // Top Toolbar: Cancel | Back | Forward | Host label | Import Recipe
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(surfaceColor)
            setPadding(dp(8), dp(8), dp(8), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        val cancelButton = makeToolbarTextButton(getString(R.string.capture_cancel), mutedColor) {
            CookieManager.getInstance().flush()
            setResult(Activity.RESULT_CANCELED)
            finish()
        }

        backButton = makeToolbarTextButton("‹", creamColor) {
            if (webView.canGoBack()) webView.goBack()
        }.apply {
            contentDescription = getString(R.string.capture_back)
            isEnabled = false
            alpha = 0.4f
        }

        forwardButton = makeToolbarTextButton("›", creamColor) {
            if (webView.canGoForward()) webView.goForward()
        }.apply {
            contentDescription = getString(R.string.capture_forward)
            isEnabled = false
            alpha = 0.4f
        }

        hostLabel = TextView(this).apply {
            text = validatedInitial.host
            setTextColor(creamColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), 0, dp(6), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        importButton = Button(this).apply {
            text = getString(R.string.capture_import)
            isAllCaps = false
            setTextColor(creamColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(12), dp(6), dp(12), dp(6))
            minHeight = dp(36)
            minimumHeight = dp(36)
            background = GradientDrawable().apply {
                setColor(accentColor)
                cornerRadius = dp(8).toFloat()
            }
            setOnClickListener { extractAndFinish() }
        }

        toolbar.addView(cancelButton)
        toolbar.addView(backButton)
        toolbar.addView(forwardButton)
        toolbar.addView(hostLabel)
        toolbar.addView(importButton)

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            visibility = View.VISIBLE
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(3),
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        @Suppress("DEPRECATION")
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.progress = newProgress
                progressBar.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val urlStr = request?.url?.toString() ?: return true
                // Fail-closed: allow only public http(s) URLs passing SSRF validation
                return !NativeNetworkService.isPublicHttpUrl(urlStr)
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse? {
                val uri = request?.url ?: return blockedResponse()
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (!request.isForMainFrame && (scheme == "data" || scheme == "blob")) {
                    return null
                }
                val parsed = try {
                    NativeNetworkService.validatePublicHttpUrl(uri.toString())
                } catch (_: Throwable) {
                    return blockedResponse()
                }
                // Block DNS resolution to private/loopback/link-local/CGNAT/ULA addresses
                try {
                    safeDns.lookup(parsed.host)
                } catch (_: Throwable) {
                    return blockedResponse()
                }
                return null
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                updateNavControls(url)
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                updateNavControls(url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                CookieManager.getInstance().flush()
                updateNavControls(url)
            }
        }

        root.addView(toolbar)
        root.addView(progressBar)
        root.addView(webView)
        setContentView(root)

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        CookieManager.getInstance().flush()
                        setResult(Activity.RESULT_CANCELED)
                        finish()
                    }
                }
            },
        )

        webView.loadUrl(validatedInitial.toString())
    }

    private fun blockedResponse(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "utf-8",
        403,
        "Forbidden",
        mapOf("X-Content-Type-Options" to "nosniff"),
        ByteArrayInputStream(ByteArray(0)),
    )

    private fun updateNavControls(url: String?) {
        val host = url?.let {
            try {
                Uri.parse(it).host
            } catch (_: Throwable) {
                null
            }
        }
        if (!host.isNullOrBlank()) {
            hostLabel.text = host
        }
        val canBack = webView.canGoBack()
        backButton.isEnabled = canBack
        backButton.alpha = if (canBack) 1f else 0.4f

        val canForward = webView.canGoForward()
        forwardButton.isEnabled = canForward
        forwardButton.alpha = if (canForward) 1f else 0.4f
    }

    private fun extractAndFinish() {
        if (isExtracting) return
        val currentUrl = webView.url
        if (!NativeNetworkService.isPublicHttpUrl(currentUrl)) {
            Toast.makeText(this, "Cannot extract recipe from this page", Toast.LENGTH_SHORT).show()
            return
        }

        isExtracting = true
        importButton.isEnabled = false

        val extractorJs = loadShareExtractorJs()
        if (extractorJs == null) {
            isExtracting = false
            importButton.isEnabled = true
            Toast.makeText(this, "Recipe extractor asset missing", Toast.LENGTH_SHORT).show()
            return
        }

        CookieManager.getInstance().flush()

        // Run extraction inside a single self-contained IIFE returning JSON directly without relying
        // on any persistent mutable window hook, capped at 512 KB.
        val iifeScript = """
            (function() {
              try {
                var _stringify = JSON.stringify;
                var globalThis = {};
                var ExtensionPreprocessingJS;
                $extractorJs
                var scraped = __mizeShareExtractor.runShareExtractor(document, location.href);
                var json = _stringify(scraped);
                if (typeof json !== 'string' || json.length > $MAX_EXTRACTED_JSON_BYTES) {
                  return null;
                }
                return json;
              } catch (_err) {
                return null;
              }
            })();
        """.trimIndent()

        webView.evaluateJavascript(iifeScript) { rawResult ->
            isExtracting = false
            importButton.isEnabled = true

            val pageJson = unquoteEvaluateJsString(rawResult)
            if (pageJson == null) {
                Toast.makeText(this, "Could not extract recipe from page", Toast.LENGTH_SHORT).show()
                return@evaluateJavascript
            }

            val jsonBytes = pageJson.toByteArray(Charsets.UTF_8)
            if (jsonBytes.size > MAX_EXTRACTED_JSON_BYTES) {
                Toast.makeText(this, "Extracted page exceeds size limit", Toast.LENGTH_SHORT).show()
                return@evaluateJavascript
            }

            // Validate valid JSON object before returning
            val valid = try {
                JSONObject(pageJson)
                true
            } catch (_: Throwable) {
                false
            }
            if (!valid) {
                Toast.makeText(this, "Invalid recipe payload extracted", Toast.LENGTH_SHORT).show()
                return@evaluateJavascript
            }

            val fileName = writeCaptureResultTempFile(jsonBytes)
            if (fileName == null) {
                Toast.makeText(this, "Could not store extracted recipe", Toast.LENGTH_SHORT).show()
                return@evaluateJavascript
            }

            val data = Intent().putExtra(EXTRA_SCRAPED_PAGE_FILE, fileName)
            setResult(Activity.RESULT_OK, data)
            finish()
        }
    }

    private fun writeCaptureResultTempFile(bytes: ByteArray): String? {
        return try {
            cleanupStaleCaptureFiles(cacheDir)
            val dir = File(cacheDir, CAPTURE_CACHE_SUBDIR).apply { mkdirs() }
            val fileName = "capture-${UUID.randomUUID()}.json"
            val target = File(dir, fileName)
            val dirCanonical = dir.canonicalPath
            if (!target.canonicalPath.startsWith("$dirCanonical${File.separator}")) {
                return null
            }
            target.writeBytes(bytes)
            fileName
        } catch (_: IOException) {
            null
        }
    }

    private fun loadShareExtractorJs(): String? {
        extractorJsCache?.let { return it }
        return try {
            assets.open(EXTRACTOR_ASSET_PATH).bufferedReader(Charsets.UTF_8).use { it.readText() }
                .also { extractorJsCache = it }
        } catch (_: Throwable) {
            null
        }
    }

    private fun unquoteEvaluateJsString(raw: String?): String? {
        if (raw == null || raw == "null" || raw == "undefined") return null
        return try {
            val parsed = JSONTokener(raw).nextValue()
            when (parsed) {
                is String -> parsed
                is JSONObject -> parsed.toString()
                else -> null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun makeToolbarTextButton(label: String, textColor: Int, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(textColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setBackgroundColor(Color.TRANSPARENT)
            minWidth = dp(36)
            minimumWidth = dp(36)
            minHeight = dp(36)
            minimumHeight = dp(36)
            setPadding(dp(8), dp(4), dp(8), dp(4))
            setOnClickListener { onClick() }
        }
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()

    override fun onDestroy() {
        CookieManager.getInstance().flush()
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_URL = "place.mize.app.extra.CAPTURE_URL"
        const val EXTRA_SCRAPED_PAGE_FILE = "place.mize.app.extra.SCRAPED_PAGE_FILE"
        const val CAPTURE_CACHE_SUBDIR = "capture"
        const val MAX_EXTRACTED_JSON_BYTES = 512 * 1024 // 512 KB
        private const val EXTRACTOR_ASSET_PATH = "extractors/share-extractor.js"
        private const val STALE_CAPTURE_MAX_AGE_MS = 10 * 60 * 1000L

        fun cleanupStaleCaptureFiles(cacheDir: File, maxAgeMs: Long = STALE_CAPTURE_MAX_AGE_MS) {
            val dir = File(cacheDir, CAPTURE_CACHE_SUBDIR)
            if (!dir.isDirectory) return
            val cutoff = System.currentTimeMillis() - maxAgeMs
            dir.listFiles()?.forEach { f ->
                try {
                    if (f.isFile && f.lastModified() <= cutoff) {
                        f.delete()
                    }
                } catch (_: Throwable) {
                    // Best-effort cleanup
                }
            }
        }
    }
}
