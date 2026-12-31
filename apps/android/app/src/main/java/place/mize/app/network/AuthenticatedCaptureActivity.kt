package place.mize.app.network

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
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

/**
 * Modal Activity hosting a persistent-cookie WebView so the user can sign in to subscription /
 * paywalled recipe sites (e.g. NYT Cooking) and tap "Import Recipe" to run the bundled
 * `assets/extractors/share-extractor.js` inside the authenticated DOM (spec §6.1).
 */
class AuthenticatedCaptureActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var hostLabel: TextView
    private lateinit var backButton: Button
    private lateinit var forwardButton: Button
    private lateinit var importButton: Button
    private lateinit var progressBar: ProgressBar

    private var extractorJsCache: String? = null
    private var isExtracting = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val initialUrl = intent.getStringExtra(EXTRA_URL).orEmpty()
        if (initialUrl.isEmpty()) {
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

        // Top Toolbar: Cancel | Host label | Back | Forward | Import Recipe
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
            text = Uri.parse(initialUrl).host ?: initialUrl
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

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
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
                val scheme = request?.url?.scheme?.lowercase()
                return scheme != "http" && scheme != "https"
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

        webView.loadUrl(initialUrl)
    }

    private fun updateNavControls(url: String?) {
        val host = url?.let { Uri.parse(it).host }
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

        // Inject bundled share-extractor.js, then invoke window.__mizeExtractRecipeJson()
        webView.evaluateJavascript(extractorJs) {
            webView.evaluateJavascript("window.__mizeExtractRecipeJson?.()") { rawResult ->
                isExtracting = false
                importButton.isEnabled = true

                val pageJson = unquoteEvaluateJsString(rawResult)
                if (pageJson == null) {
                    Toast.makeText(this, "Could not extract recipe from page", Toast.LENGTH_SHORT).show()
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

                val data = Intent().putExtra(EXTRA_SCRAPED_PAGE_JSON, pageJson)
                setResult(Activity.RESULT_OK, data)
                finish()
            }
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
        const val EXTRA_SCRAPED_PAGE_JSON = "place.mize.app.extra.SCRAPED_PAGE_JSON"
        private const val EXTRACTOR_ASSET_PATH = "extractors/share-extractor.js"
    }
}
