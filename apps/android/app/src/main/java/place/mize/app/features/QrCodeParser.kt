package place.mize.app.features

import java.net.URI

/**
 * Pure QR payload parser for `qr.scanSyncCode` (spec §7).
 * Extracts a normalized Crockford Base32 pairing code (`XXXX-XXXX` / `XXXXXXXX`) from:
 * - `https://mize.place/sync/<CODE>` or `https://mize.app/sync/<CODE>` or any `.../sync/<CODE>` URL
 * - `mize://sync/<CODE>`
 * - Raw Crockford code (`XXXX-XXXX` or `XXXXXXXX`)
 */
object QrCodeParser {

    data class ParsedQr(
        val code: String?,
        val url: String?,
    )

    private val RAW_CODE_RE = Regex("^[0-9A-Za-z]{4}-?[0-9A-Za-z]{4}$")
    private val STRICT_SYNC_PATH_RE = Regex("""^/sync/([0-9A-Za-z]{4}-?[0-9A-Za-z]{4})/?$""")

    fun parse(rawValue: String): ParsedQr? {
        val trimmed = rawValue.trim()
        if (trimmed.isEmpty() || trimmed.length > DeepLinkParser.MAX_URL_LENGTH) return null
        if (trimmed.any { it <= ' ' || it == '\u007F' }) return null

        if (RAW_CODE_RE.matches(trimmed)) {
            val normalized = normalizeCrockford(trimmed)
            if (normalized.length == 8) {
                return ParsedQr(code = formatCrockford(normalized), url = null)
            }
        }

        val uri = try {
            URI(trimmed)
        } catch (_: Throwable) {
            return null
        }

        // Reject userinfo and custom ports
        if (uri.rawUserInfo != null || uri.userInfo != null) return null
        if (uri.port != -1) return null

        val rawPath = uri.rawPath.orEmpty()
        if (DeepLinkParser.hasUnsafePathTraversal(rawPath)) return null

        val normalizedUri = uri.normalize()
        val normalizedPath = normalizedUri.path.orEmpty()
        if (DeepLinkParser.hasUnsafePathTraversal(normalizedPath)) return null
        if (uri.path != null && normalizedPath != uri.path) return null

        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase().orEmpty()

        if (scheme == "mize") {
            if (host != "sync") return null
            val seg = normalizedPath.trim('/')
            if (seg.contains('/') || !RAW_CODE_RE.matches(seg)) return null
            val norm = normalizeCrockford(seg)
            if (norm.length != 8) return null
            return ParsedQr(code = formatCrockford(norm), url = trimmed)
        }

        if (scheme == "https" && host in DeepLinkParser.ALLOWED_WEB_HOSTS) {
            val match = STRICT_SYNC_PATH_RE.matchEntire(normalizedPath) ?: return null
            val norm = normalizeCrockford(match.groupValues[1])
            if (norm.length != 8) return null
            return ParsedQr(code = formatCrockford(norm), url = trimmed)
        }

        return null
    }

    fun normalizeCrockford(raw: String): String {
        return raw.uppercase()
            .replace('I', '1')
            .replace('L', '1')
            .replace('O', '0')
            .replace(Regex("[^0-9A-Z]"), "")
    }

    fun formatCrockford(normalized: String): String {
        val clean = normalizeCrockford(normalized)
        return if (clean.length > 4) "${clean.substring(0, 4)}-${clean.substring(4)}" else clean
    }
}
