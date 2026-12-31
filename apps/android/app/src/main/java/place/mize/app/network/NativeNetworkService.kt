package place.mize.app.network

import android.net.Uri
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.WebStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

/**
 * CORS-free native HTTP client (OkHttp) + WebView cookie/storage reset for `net.*` RPCs (spec §6.1).
 */
class NativeNetworkService {

    private val baseClient = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    suspend fun fetchUrl(url: String, timeoutMs: Int?): JSONObject = withContext(Dispatchers.IO) {
        validateHttpUrl(url)

        val client = if (timeoutMs != null && timeoutMs > 0) {
            val clamped = timeoutMs.coerceIn(1_000, 60_000).toLong()
            baseClient.newBuilder()
                .connectTimeout(clamped, TimeUnit.MILLISECONDS)
                .readTimeout(clamped, TimeUnit.MILLISECONDS)
                .callTimeout(clamped, TimeUnit.MILLISECONDS)
                .build()
        } else {
            baseClient
        }

        val reqBuilder = Request.Builder()
            .url(url)
            .header("User-Agent", MOBILE_USER_AGENT)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")

        getCookiesSafely(url)?.let { cookieHeader ->
            reqBuilder.header("Cookie", cookieHeader)
        }

        try {
            client.newCall(reqBuilder.build()).execute().use { res ->
                val status = res.code
                val finalUrl = res.request.url.toString()
                val contentType = res.header("Content-Type").orEmpty()
                val isTextual = isTextContentType(contentType)

                val html = if (isTextual) {
                    res.body?.byteStream()?.use { stream ->
                        val bytes = readCappedBytes(stream, MAX_HTML_BYTES)
                        String(bytes, Charsets.UTF_8)
                    }.orEmpty()
                } else {
                    ""
                }

                val needsAuth = detectNeedsAuth(
                    status = status,
                    initialUrl = url,
                    finalUrl = finalUrl,
                    html = html,
                )

                JSONObject().apply {
                    put("ok", res.isSuccessful && isTextual)
                    put("status", status)
                    put("finalUrl", finalUrl)
                    put("contentType", contentType)
                    put("html", html)
                    if (needsAuth) {
                        put("needsAuth", true)
                    }
                }
            }
        } catch (e: IOException) {
            throw NativeBridgeException(
                NativeErrorCode.NET_FAILED,
                "Failed to fetch URL: ${e.message}",
                cause = e,
            )
        }
    }

    suspend fun fetchImage(url: String, maxBytes: Int = DEFAULT_MAX_IMAGE_BYTES): JSONObject =
        withContext(Dispatchers.IO) {
            validateHttpUrl(url)
            val cap = maxBytes.coerceIn(1024, HARD_MAX_IMAGE_BYTES)

            val reqBuilder = Request.Builder()
                .url(url)
                .header("User-Agent", MOBILE_USER_AGENT)
                .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")

            getCookiesSafely(url)?.let { cookieHeader ->
                reqBuilder.header("Cookie", cookieHeader)
            }

            try {
                baseClient.newCall(reqBuilder.build()).execute().use { res ->
                    if (!res.isSuccessful) {
                        return@withContext JSONObject().put("ok", false)
                    }
                    val contentLength = res.body?.contentLength() ?: -1L
                    if (contentLength > cap) {
                        return@withContext JSONObject().put("ok", false)
                    }

                    val bytes = res.body?.byteStream()?.use { stream ->
                        readExactOrNullIfExceeds(stream, cap)
                    } ?: return@withContext JSONObject().put("ok", false)

                    if (bytes.isEmpty()) {
                        return@withContext JSONObject().put("ok", false)
                    }

                    val mimeType = res.header("Content-Type")
                        ?.substringBefore(';')
                        ?.trim()
                        ?.ifEmpty { null }
                        ?: sniffImageMimeType(bytes)

                    val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    JSONObject().apply {
                        put("ok", true)
                        put("base64", base64)
                        put("mimeType", mimeType)
                        put("byteLength", bytes.size)
                    }
                }
            } catch (_: IOException) {
                JSONObject().put("ok", false)
            }
        }

    /**
     * Clears cookies and third-party WebStorage used by the persistent-cookie capture WebView
     * without touching Mize's own `appassets.androidplatform.net` origin, native SQLite database,
     * filesystem image store, or Keystore secrets.
     */
    suspend fun clearSiteLogins() = withContext(Dispatchers.Main) {
        val cookieManager = CookieManager.getInstance()
        suspendCancellableCoroutine<Unit> { cont ->
            cookieManager.removeAllCookies {
                cookieManager.flush()
                if (cont.isActive) cont.resume(Unit)
            }
        }
        val webStorage = WebStorage.getInstance()
        suspendCancellableCoroutine<Unit> { cont ->
            webStorage.getOrigins { origins ->
                origins?.keys?.forEach { key ->
                    val origin = key as? String ?: return@forEach
                    val host = try {
                        Uri.parse(origin).host
                    } catch (_: Throwable) {
                        null
                    }
                    if (!host.equals(APP_ASSETS_HOST, ignoreCase = true)) {
                        webStorage.deleteOrigin(origin)
                    }
                }
                if (cont.isActive) cont.resume(Unit)
            }
        }
    }

    private fun getCookiesSafely(url: String): String? = try {
        CookieManager.getInstance().getCookie(url)?.takeIf { it.isNotBlank() }
    } catch (_: Throwable) {
        null
    }

    private fun readCappedBytes(stream: InputStream, maxBytes: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (total < maxBytes) {
            val toRead = minOf(buf.size, maxBytes - total)
            val n = stream.read(buf, 0, toRead)
            if (n <= 0) break
            out.write(buf, 0, n)
            total += n
        }
        return out.toByteArray()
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

    private fun isTextContentType(contentType: String): Boolean {
        val mime = contentType.substringBefore(';').trim().lowercase()
        if (mime.isEmpty()) return true
        return mime.startsWith("text/") ||
            mime.contains("html") ||
            mime.contains("xml") ||
            mime.contains("json")
    }

    private fun detectNeedsAuth(
        status: Int,
        initialUrl: String,
        finalUrl: String,
        html: String,
    ): Boolean {
        if (status == 401 || status == 403 || status == 402) return true

        val initialPath = Uri.parse(initialUrl).path.orEmpty().lowercase()
        val finalPath = Uri.parse(finalUrl).path.orEmpty().lowercase()
        if (finalPath != initialPath && AUTH_REDIRECT_PATH_RE.containsMatchIn(finalPath)) {
            return true
        }

        if (html.isNotEmpty()) {
            val sample = if (html.length > 16_000) html.substring(0, 16_000).lowercase() else html.lowercase()
            if (PAYWALL_MARKER_RE.containsMatchIn(sample) && !sample.contains("\"@type\":\"recipe\"") && !sample.contains("\"@type\": \"recipe\"")) {
                return true
            }
        }
        return false
    }

    private fun sniffImageMimeType(bytes: ByteArray): String {
        if (bytes.size >= 4) {
            if (bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() && bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte()) {
                return "image/png"
            }
            if (bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte()) {
                return "image/jpeg"
            }
            if (bytes.size >= 12 &&
                bytes[0] == 'R'.code.toByte() && bytes[1] == 'I'.code.toByte() &&
                bytes[8] == 'W'.code.toByte() && bytes[9] == 'E'.code.toByte()
            ) {
                return "image/webp"
            }
        }
        return "application/octet-stream"
    }

    companion object {
        const val APP_ASSETS_HOST = "appassets.androidplatform.net"
        const val MAX_HTML_BYTES = 5 * 1024 * 1024 // 5 MB
        const val DEFAULT_MAX_IMAGE_BYTES = 15_728_640 // 15 MB
        private const val HARD_MAX_IMAGE_BYTES = 25 * 1024 * 1024

        private const val MOBILE_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

        private val AUTH_REDIRECT_PATH_RE =
            Regex("""/(?:login|log-in|signin|sign-in|account|auth|oauth|subscribe|paywall|membership)(?:/|$)""")

        private val PAYWALL_MARKER_RE =
            Regex("""(?:subscribe to continue reading|subscribers only|log in to view this recipe|sign in to continue|already a subscriber\?|\"isaccessibleforfree\"\s*:\s*false)""")

        fun validateHttpUrl(url: String) {
            val parsed = try {
                Uri.parse(url)
            } catch (_: Throwable) {
                null
            }
            val scheme = parsed?.scheme?.lowercase()
            if (scheme != "http" && scheme != "https" || parsed.host.isNullOrBlank()) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL must use http:// or https:// scheme with a valid host",
                )
            }
        }
    }
}
