package place.mize.app.network

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebViewDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

/**
 * CORS-free native HTTP client (OkHttp) + WebView cookie/storage/cache reset for `net.*` RPCs (spec §6.1).
 *
 * Security controls:
 * - Custom `SafePublicDns` resolver rejects loopback, RFC 1918, link-local, CGNAT, ULA, multicast,
 *   reserved, and IPv4-mapped IPv6 private ranges before socket connect (prevents direct & DNS-rebinding SSRF).
 * - Automatic redirects disabled; bounded manual redirect loop (max 8 hops) re-validates every hop
 *   against SSRF rules, blocks HTTPS->HTTP downgrades when cookies were sent, and never leaks cookies
 *   across origins/sites.
 * - `fetchImage` rejects non-image / SVG `Content-Type` and strictly validates raster image magic bytes.
 */
class NativeNetworkService {

    /**
     * Custom OkHttp `Dns` resolver that blocks resolution to any non-public / private / special-use IP.
     */
    class SafePublicDns(
        private val delegate: Dns = Dns.SYSTEM,
    ) : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            if (isBlockedHostName(hostname)) {
                throw UnknownHostException("Blocked non-public host: $hostname")
            }
            val addresses = delegate.lookup(hostname)
            if (addresses.isEmpty()) {
                throw UnknownHostException("No addresses resolved for host: $hostname")
            }
            for (addr in addresses) {
                if (isBlockedIpAddress(addr)) {
                    throw UnknownHostException("Blocked non-public IP address for host: $hostname")
                }
            }
            return addresses
        }
    }

    private val baseClient = OkHttpClient.Builder()
        .dns(SafePublicDns())
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    suspend fun fetchUrl(url: String, timeoutMs: Int?): JSONObject = withContext(Dispatchers.IO) {
        val initialHttpUrl = validatePublicHttpUrl(url)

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

        val headers = mapOf(
            "User-Agent" to MOBILE_USER_AGENT,
            "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language" to "en-US,en;q=0.9",
        )

        try {
            executeWithSafeRedirects(client, initialHttpUrl, headers).use { res ->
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
        } catch (e: NativeBridgeException) {
            throw e
        } catch (e: IOException) {
            throw NativeBridgeException(
                NativeErrorCode.NET_FAILED,
                "Failed to fetch URL",
                cause = e,
            )
        }
    }

    suspend fun fetchImage(url: String, maxBytes: Int = DEFAULT_MAX_IMAGE_BYTES): JSONObject =
        withContext(Dispatchers.IO) {
            val initialHttpUrl = validatePublicHttpUrl(url)
            val cap = maxBytes.coerceIn(1024, HARD_MAX_IMAGE_BYTES)

            val headers = mapOf(
                "User-Agent" to MOBILE_USER_AGENT,
                "Accept" to "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            )

            try {
                executeWithSafeRedirects(baseClient, initialHttpUrl, headers).use { res ->
                    if (!res.isSuccessful) {
                        return@withContext JSONObject().put("ok", false)
                    }

                    val headerMime = res.header("Content-Type")
                        ?.substringBefore(';')
                        ?.trim()
                        ?.lowercase()
                        .orEmpty()
                    if (!isAllowedImageResponseHeader(headerMime)) {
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

                    // Strictly require verified raster image magic bytes (JPEG, PNG, WebP, GIF, AVIF, HEIC)
                    val sniffedMime = sniffRasterImageMimeType(bytes)
                        ?: return@withContext JSONObject().put("ok", false)

                    val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    JSONObject().apply {
                        put("ok", true)
                        put("base64", base64)
                        put("mimeType", sniffedMime)
                        put("byteLength", bytes.size)
                    }
                }
            } catch (_: Throwable) {
                JSONObject().put("ok", false)
            }
        }

    /**
     * Executes an HTTP GET request with a bounded manual redirect loop (<= 8 hops):
     * - Validates every redirect `Location` against `validatePublicHttpUrl`.
     * - Blocks `https -> http` downgrades when cookies were sent.
     * - Strips prior `Cookie` headers on every hop and only attaches cookies matching the hop URL
     *   when the hop is same-site/same-origin with the initial URL and not scheme-downgraded.
     */
    private fun executeWithSafeRedirects(
        client: OkHttpClient,
        initialUrl: HttpUrl,
        baseHeaders: Map<String, String>,
    ): Response {
        var currentUrl = initialUrl
        var cookiesWereSent = false

        for (hop in 0..MAX_REDIRECTS) {
            val reqBuilder = Request.Builder().url(currentUrl)
            for ((k, v) in baseHeaders) {
                reqBuilder.header(k, v)
            }

            // Never carry prior Cookie header across hops; attach only if hop is allowed to receive cookies
            if (shouldAttachCookiesForHop(initialUrl, currentUrl)) {
                getCookiesSafely(currentUrl.toString())?.let { cookieHeader ->
                    reqBuilder.header("Cookie", cookieHeader)
                    cookiesWereSent = true
                }
            }

            val response = client.newCall(reqBuilder.build()).execute()
            val code = response.code
            val location = response.header("Location")

            if (code in REDIRECT_STATUS_CODES && !location.isNullOrBlank()) {
                response.close()
                if (hop >= MAX_REDIRECTS) {
                    throw IOException("Exceeded maximum redirect limit ($MAX_REDIRECTS)")
                }

                val resolved = currentUrl.resolve(location)
                    ?: throw IOException("Invalid or disallowed redirect target")

                val nextUrl = try {
                    validatePublicHttpUrl(resolved.toString())
                } catch (e: NativeBridgeException) {
                    throw IOException("Blocked redirect target", e)
                }

                // Block HTTPS -> HTTP downgrade when cookies were attached
                if (currentUrl.scheme == "https" && nextUrl.scheme == "http" && cookiesWereSent) {
                    throw IOException("Blocked HTTPS-to-HTTP redirect downgrade after sending cookies")
                }

                currentUrl = nextUrl
                continue
            }

            return response
        }

        throw IOException("Exceeded maximum redirect limit ($MAX_REDIRECTS)")
    }

    /**
     * Clears cookies, third-party WebStorage, WebView HTTP auth credentials, and Chromium HTTP cache
     * used by the persistent-cookie capture WebView without touching Mize's own
     * `appassets.androidplatform.net` origin, native SQLite database, filesystem image store, or
     * Keystore secrets.
     */
    suspend fun clearSiteLogins(
        context: Context,
        clearHttpCache: (() -> Unit)? = null,
    ) = withContext(Dispatchers.Main) {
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
        try {
            @Suppress("DEPRECATION")
            WebViewDatabase.getInstance(context.applicationContext).clearHttpAuthUsernamePassword()
        } catch (_: Throwable) {
            // Best-effort cleanup
        }
        try {
            clearHttpCache?.invoke()
        } catch (_: Throwable) {
            // Best-effort cleanup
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

        val initialPath = initialUrl.toHttpUrlOrNull()?.encodedPath.orEmpty().lowercase()
        val finalPath = finalUrl.toHttpUrlOrNull()?.encodedPath.orEmpty().lowercase()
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

    companion object {
        const val APP_ASSETS_HOST = "appassets.androidplatform.net"
        const val MAX_HTML_BYTES = 5 * 1024 * 1024 // 5 MB
        const val DEFAULT_MAX_IMAGE_BYTES = 15_728_640 // 15 MB
        private const val HARD_MAX_IMAGE_BYTES = 15_728_640 // 15 MB hard cap
        private const val MAX_REDIRECTS = 8
        private const val MAX_URL_LENGTH = 8192

        private val REDIRECT_STATUS_CODES = setOf(301, 302, 303, 307, 308)

        private const val MOBILE_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

        private val AUTH_REDIRECT_PATH_RE =
            Regex("""/(?:login|log-in|signin|sign-in|account|auth|oauth|subscribe|paywall|membership)(?:/|$)""")

        private val PAYWALL_MARKER_RE =
            Regex("""(?:subscribe to continue reading|subscribers only|log in to view this recipe|sign in to continue|already a subscriber\?|\"isaccessibleforfree\"\s*:\s*false)""")

        private val TWO_LABEL_PUBLIC_SUFFIXES = setOf(
            "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk",
            "com.au", "net.au", "org.au", "edu.au",
            "co.jp", "ne.jp", "or.jp", "ac.jp",
            "com.br", "com.mx", "com.cn", "com.hk", "com.tw", "com.sg",
            "co.nz", "co.in", "co.za", "co.kr", "com.ar",
        )

        private val AVIF_BRANDS = setOf("avif", "avis")
        private val HEIC_BRANDS = setOf("heic", "heix", "hevc", "hevx", "mif1", "msf1")

        fun validateHttpUrl(url: String) {
            validatePublicHttpUrl(url)
        }

        fun isPublicHttpUrl(url: String?): Boolean {
            if (url.isNullOrBlank()) return false
            return try {
                validatePublicHttpUrl(url)
                true
            } catch (_: Throwable) {
                false
            }
        }

        /**
         * Validates that [url] is a well-formed public `http://` or `https://` URL without userinfo,
         * localhost / private domain suffixes, or non-public IP literals.
         */
        fun validatePublicHttpUrl(url: String): HttpUrl {
            val trimmed = url.trim()
            if (trimmed.isEmpty() || trimmed.length > MAX_URL_LENGTH) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL is empty or exceeds maximum length",
                )
            }
            if (trimmed.any { it <= ' ' || it == '\u007F' }) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL contains invalid whitespace or control characters",
                )
            }

            // Reject userinfo even when empty (e.g. https://@example.com or https://user@example.com)
            val rawUri = try {
                URI(trimmed)
            } catch (_: Throwable) {
                null
            }
            if (rawUri != null && (rawUri.rawUserInfo != null || rawUri.userInfo != null)) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL must not contain userinfo credentials",
                )
            }

            val parsed = trimmed.toHttpUrlOrNull()
                ?: throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL must use http:// or https:// scheme with a valid host",
                )

            if (parsed.scheme != "http" && parsed.scheme != "https") {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL must use http:// or https:// scheme",
                )
            }
            if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL must not contain userinfo credentials",
                )
            }

            val host = parsed.host
            if (isBlockedHostName(host)) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "URL host is not a permitted public address",
                )
            }

            return parsed
        }

        /**
         * Returns true if [rawHost] is localhost, a local/internal domain, a dotless internal name,
         * or an IP literal falling into any non-public / private / special-use range.
         */
        fun isBlockedHostName(rawHost: String): Boolean {
            val host = rawHost.trim().lowercase().trimEnd('.').removeSurrounding("[", "]")
            if (host.isEmpty()) return true
            if (host.any { it <= ' ' || it == '\u007F' || it == '@' || it == '/' || it == '\\' }) {
                return true
            }

            if (host == "localhost" ||
                host.endsWith(".localhost") ||
                host.endsWith(".local") ||
                host.endsWith(".internal") ||
                host.endsWith(".localdomain") ||
                host.endsWith(".home.arpa") ||
                host == "metadata" ||
                host == "metadata.google.internal" ||
                host == APP_ASSETS_HOST
            ) {
                return true
            }

            // Check IPv4/IPv6 literals purely in-memory (no network DNS lookup)
            val literalAddr = parseIpLiteralOrNull(host)
            if (literalAddr != null) {
                return isBlockedIpAddress(literalAddr)
            }

            // Reject single-label hostnames (e.g. "intranet", "router") that can only resolve locally
            if (!host.contains('.')) {
                return true
            }

            return false
        }

        /**
         * Returns true if [address] is in any loopback, unspecified, RFC 1918, link-local, CGNAT,
         * IPv6 ULA, multicast, reserved, documentation, or IPv4-mapped/embedded private range.
         */
        fun isBlockedIpAddress(address: InetAddress): Boolean {
            if (address.isAnyLocalAddress ||
                address.isLoopbackAddress ||
                address.isLinkLocalAddress ||
                address.isSiteLocalAddress ||
                address.isMulticastAddress
            ) {
                return true
            }

            val bytes = address.address
            return when (bytes.size) {
                4 -> isBlockedIpv4Bytes(bytes)
                16 -> isBlockedIpv6Bytes(bytes)
                else -> true
            }
        }

        private fun isBlockedIpv4Bytes(bytes: ByteArray): Boolean {
            if (bytes.size != 4) return true
            val b0 = bytes[0].toInt() and 0xFF
            val b1 = bytes[1].toInt() and 0xFF
            val b2 = bytes[2].toInt() and 0xFF

            // 0.0.0.0/8 ("this network" / unspecified)
            if (b0 == 0) return true
            // 10.0.0.0/8 (RFC 1918)
            if (b0 == 10) return true
            // 100.64.0.0/10 (CGNAT RFC 6598)
            if (b0 == 100 && (b1 and 0xC0) == 64) return true
            // 127.0.0.0/8 (loopback)
            if (b0 == 127) return true
            // 169.254.0.0/16 (link-local / cloud metadata)
            if (b0 == 169 && b1 == 254) return true
            // 172.16.0.0/12 (RFC 1918)
            if (b0 == 172 && (b1 and 0xF0) == 16) return true
            // 192.0.0.0/24 (IETF protocol assignments)
            if (b0 == 192 && b1 == 0 && b2 == 0) return true
            // 192.0.2.0/24 (TEST-NET-1)
            if (b0 == 192 && b1 == 0 && b2 == 2) return true
            // 192.88.99.0/24 (6to4 relay anycast)
            if (b0 == 192 && b1 == 88 && b2 == 99) return true
            // 192.168.0.0/16 (RFC 1918)
            if (b0 == 192 && b1 == 168) return true
            // 198.18.0.0/15 (benchmarking)
            if (b0 == 198 && (b1 and 0xFE) == 18) return true
            // 198.51.100.0/24 (TEST-NET-2)
            if (b0 == 198 && b1 == 51 && b2 == 100) return true
            // 203.0.113.0/24 (TEST-NET-3)
            if (b0 == 203 && b1 == 0 && b2 == 113) return true
            // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast)
            if (b0 >= 224) return true

            return false
        }

        private fun isBlockedIpv6Bytes(bytes: ByteArray): Boolean {
            if (bytes.size != 16) return true
            val b0 = bytes[0].toInt() and 0xFF
            val b1 = bytes[1].toInt() and 0xFF
            val b2 = bytes[2].toInt() and 0xFF
            val b3 = bytes[3].toInt() and 0xFF

            // Unspecified ::/128 or Loopback ::1/128
            val first15Zero = (0 until 15).all { bytes[it].toInt() == 0 }
            if (first15Zero && (bytes[15].toInt() == 0 || bytes[15].toInt() == 1)) return true

            // IPv4-mapped IPv6 ::ffff:0:0/96
            val isIpv4Mapped = (0 until 10).all { bytes[it].toInt() == 0 } &&
                (bytes[10].toInt() and 0xFF) == 0xFF &&
                (bytes[11].toInt() and 0xFF) == 0xFF
            if (isIpv4Mapped) {
                return isBlockedIpv4Bytes(bytes.copyOfRange(12, 16))
            }

            // IPv4-compatible IPv6 ::/96 (deprecated)
            val isIpv4Compat = (0 until 12).all { bytes[it].toInt() == 0 }
            if (isIpv4Compat) {
                return true
            }

            // NAT64 well-known prefix 64:ff9b::/96 -> inspect embedded IPv4
            val isNat64WellKnown = b0 == 0x00 && b1 == 0x64 && b2 == 0xFF && b3 == 0x9B &&
                (4 until 12).all { bytes[it].toInt() == 0 }
            if (isNat64WellKnown) {
                return isBlockedIpv4Bytes(bytes.copyOfRange(12, 16))
            }

            // NAT64 local-use prefix 64:ff9b:1::/48
            if (b0 == 0x00 && b1 == 0x64 && b2 == 0xFF && b3 == 0x9B &&
                (bytes[4].toInt() and 0xFF) == 0x00 && (bytes[5].toInt() and 0xFF) == 0x01
            ) {
                return true
            }

            // 6to4 2002::/16 -> inspect embedded IPv4 in bytes[2..5]
            if (b0 == 0x20 && b1 == 0x02) {
                return isBlockedIpv4Bytes(bytes.copyOfRange(2, 6))
            }

            // Teredo 2001:0000::/32
            if (b0 == 0x20 && b1 == 0x01 && b2 == 0x00 && b3 == 0x00) {
                return true
            }

            // Discard-only 100::/64
            if (b0 == 0x01 && b1 == 0x00 && (2 until 8).all { bytes[it].toInt() == 0 }) {
                return true
            }

            // Documentation 2001:db8::/32
            if (b0 == 0x20 && b1 == 0x01 && b2 == 0x0D && b3 == 0xB8) {
                return true
            }

            // ULA fc00::/7
            if ((b0 and 0xFE) == 0xFC) return true

            // Link-local fe80::/10
            if (b0 == 0xFE && (b1 and 0xC0) == 0x80) return true

            // Deprecated site-local fec0::/10
            if (b0 == 0xFE && (b1 and 0xC0) == 0xC0) return true

            // Multicast ff00::/8
            if (b0 == 0xFF) return true

            return false
        }

        /**
         * Parses an IPv4 or IPv6 literal string into an [InetAddress] without performing DNS lookups.
         * Returns null if [host] is a domain name rather than an IP literal.
         */
        internal fun parseIpLiteralOrNull(host: String): InetAddress? {
            val cleaned = host.removeSurrounding("[", "]")
            // Strip IPv6 zone index (e.g. fe80::1%eth0) before parsing
            val noZone = cleaned.substringBefore('%')

            // IPv4 dotted-quad check
            parseIpv4LiteralBytes(noZone)?.let { bytes ->
                return InetAddress.getByAddress(bytes)
            }

            // IPv6 check (contains ':')
            if (noZone.contains(':')) {
                parseIpv6LiteralBytes(noZone)?.let { bytes ->
                    return InetAddress.getByAddress(bytes)
                }
            }

            return null
        }

        private fun parseIpv4LiteralBytes(text: String): ByteArray? {
            val parts = text.split('.')
            if (parts.size != 4) return null
            val out = ByteArray(4)
            for (i in 0 until 4) {
                val part = parts[i]
                if (part.isEmpty() || part.length > 3 || !part.all { it in '0'..'9' }) return null
                val v = part.toIntOrNull() ?: return null
                if (v !in 0..255) return null
                out[i] = v.toByte()
            }
            return out
        }

        private fun parseIpv6LiteralBytes(text: String): ByteArray? {
            if (text.isEmpty()) return null
            var work = text

            // Handle trailing embedded IPv4 (e.g. ::ffff:127.0.0.1)
            var ipv4Tail: ByteArray? = null
            if (work.contains('.')) {
                val lastColon = work.lastIndexOf(':')
                if (lastColon < 0) return null
                ipv4Tail = parseIpv4LiteralBytes(work.substring(lastColon + 1)) ?: return null
                work = work.substring(0, lastColon)
                if (work.endsWith(':')) {
                    work += ":"
                }
            }

            val targetGroups = if (ipv4Tail != null) 6 else 8
            val doubleColonIdx = work.indexOf("::")
            val groups: List<Int> = if (doubleColonIdx >= 0) {
                if (work.indexOf("::", doubleColonIdx + 2) >= 0) return null
                val leftStr = work.substring(0, doubleColonIdx)
                val rightStr = work.substring(doubleColonIdx + 2)
                val left = if (leftStr.isEmpty()) emptyList() else parseHexGroups(leftStr) ?: return null
                val right = if (rightStr.isEmpty()) emptyList() else parseHexGroups(rightStr) ?: return null
                val fill = targetGroups - left.size - right.size
                if (fill < 0) return null
                left + List(fill) { 0 } + right
            } else {
                val parsed = parseHexGroups(work) ?: return null
                if (parsed.size != targetGroups) return null
                parsed
            }

            val out = ByteArray(16)
            var offset = 0
            for (g in groups) {
                out[offset++] = ((g ushr 8) and 0xFF).toByte()
                out[offset++] = (g and 0xFF).toByte()
            }
            if (ipv4Tail != null) {
                for (b in ipv4Tail) {
                    out[offset++] = b
                }
            }
            return out
        }

        private fun parseHexGroups(segment: String): List<Int>? {
            val parts = segment.split(':')
            val out = ArrayList<Int>(parts.size)
            for (p in parts) {
                if (p.isEmpty() || p.length > 4) return null
                val v = p.toIntOrNull(16) ?: return null
                if (v !in 0..0xFFFF) return null
                out.add(v)
            }
            return out
        }

        /**
         * Determines whether cookies from `CookieManager` may be attached to [hopUrl] when the
         * request originated at [initialUrl]:
         * - Disallows `https -> http` scheme downgrade.
         * - Requires same-origin or same registrable site (prevents cross-site cookie leakage).
         */
        fun shouldAttachCookiesForHop(initialUrl: HttpUrl, hopUrl: HttpUrl): Boolean {
            if (initialUrl.scheme == "https" && hopUrl.scheme == "http") {
                return false
            }
            if (initialUrl.host.equals(hopUrl.host, ignoreCase = true) && initialUrl.port == hopUrl.port) {
                return true
            }
            return isSameRegistrableSite(initialUrl.host, hopUrl.host)
        }

        internal fun isSameRegistrableSite(hostA: String, hostB: String): Boolean {
            val a = hostA.lowercase().trimEnd('.')
            val b = hostB.lowercase().trimEnd('.')
            if (a == b) return true
            if (parseIpLiteralOrNull(a) != null || parseIpLiteralOrNull(b) != null) {
                return false
            }
            val siteA = registrableSite(a) ?: return false
            val siteB = registrableSite(b) ?: return false
            return siteA == siteB
        }

        private fun registrableSite(host: String): String? {
            val labels = host.split('.').filter { it.isNotEmpty() }
            if (labels.size < 2) return null
            val lastTwo = "${labels[labels.size - 2]}.${labels[labels.size - 1]}"
            if (lastTwo in TWO_LABEL_PUBLIC_SUFFIXES) {
                if (labels.size < 3) return null
                return "${labels[labels.size - 3]}.$lastTwo"
            }
            return lastTwo
        }

        fun isAllowedImageResponseHeader(normalizedMime: String): Boolean {
            if (normalizedMime.isEmpty()) return true // Rely strictly on magic-byte sniffing
            if (normalizedMime == "image/svg+xml" || normalizedMime == "image/svg") return false
            return normalizedMime.startsWith("image/")
        }

        /**
         * Sniffs raster image magic bytes for JPEG, PNG, WebP, GIF, AVIF, and HEIC/HEIF.
         * Returns `null` for non-raster, SVG, HTML, JSON, or unknown payloads.
         */
        fun sniffRasterImageMimeType(bytes: ByteArray): String? {
            // PNG: 89 50 4E 47 0D 0A 1A 0A
            if (bytes.size >= 8 &&
                bytes[0] == 0x89.toByte() &&
                bytes[1] == 0x50.toByte() &&
                bytes[2] == 0x4E.toByte() &&
                bytes[3] == 0x47.toByte() &&
                bytes[4] == 0x0D.toByte() &&
                bytes[5] == 0x0A.toByte() &&
                bytes[6] == 0x1A.toByte() &&
                bytes[7] == 0x0A.toByte()
            ) {
                return "image/png"
            }

            // JPEG: FF D8 FF
            if (bytes.size >= 3 &&
                bytes[0] == 0xFF.toByte() &&
                bytes[1] == 0xD8.toByte() &&
                bytes[2] == 0xFF.toByte()
            ) {
                return "image/jpeg"
            }

            // GIF: GIF87a or GIF89a
            if (bytes.size >= 6 &&
                bytes[0] == 'G'.code.toByte() &&
                bytes[1] == 'I'.code.toByte() &&
                bytes[2] == 'F'.code.toByte() &&
                bytes[3] == '8'.code.toByte() &&
                (bytes[4] == '7'.code.toByte() || bytes[4] == '9'.code.toByte()) &&
                bytes[5] == 'a'.code.toByte()
            ) {
                return "image/gif"
            }

            // WebP: RIFF....WEBP
            if (bytes.size >= 12 &&
                bytes[0] == 'R'.code.toByte() &&
                bytes[1] == 'I'.code.toByte() &&
                bytes[2] == 'F'.code.toByte() &&
                bytes[3] == 'F'.code.toByte() &&
                bytes[8] == 'W'.code.toByte() &&
                bytes[9] == 'E'.code.toByte() &&
                bytes[10] == 'B'.code.toByte() &&
                bytes[11] == 'P'.code.toByte()
            ) {
                return "image/webp"
            }

            // ISO BMFF (AVIF / HEIC / HEIF): ....ftyp<brand>
            if (bytes.size >= 12 &&
                bytes[4] == 'f'.code.toByte() &&
                bytes[5] == 't'.code.toByte() &&
                bytes[6] == 'y'.code.toByte() &&
                bytes[7] == 'p'.code.toByte()
            ) {
                val majorBrand = String(bytes, 8, 4, Charsets.US_ASCII).lowercase()
                if (majorBrand in AVIF_BRANDS) return "image/avif"
                if (majorBrand in HEIC_BRANDS) return "image/heic"

                // Check compatible brands inside the ftyp box (capped at 64 bytes)
                val boxSize = (
                    ((bytes[0].toInt() and 0xFF) shl 24) or
                        ((bytes[1].toInt() and 0xFF) shl 16) or
                        ((bytes[2].toInt() and 0xFF) shl 8) or
                        (bytes[3].toInt() and 0xFF)
                    ).coerceIn(16, minOf(bytes.size, 64))
                var offset = 16
                while (offset + 4 <= boxSize) {
                    val compat = String(bytes, offset, 4, Charsets.US_ASCII).lowercase()
                    if (compat in AVIF_BRANDS) return "image/avif"
                    if (compat in HEIC_BRANDS) return "image/heic"
                    offset += 4
                }
            }

            return null
        }
    }
}
