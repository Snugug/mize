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
    private val SYNC_PATH_RE = Regex("""/sync/([0-9A-Za-z-]{8,9})(?:[/?#]|$)""", RegexOption.IGNORE_CASE)

    fun parse(rawValue: String): ParsedQr? {
        val trimmed = rawValue.trim()
        if (trimmed.isEmpty()) return null

        val isUrl = trimmed.startsWith("https://", ignoreCase = true) ||
            trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("mize://", ignoreCase = true)

        if (isUrl) {
            val codeFromUrl = extractCodeFromUrl(trimmed)
            return ParsedQr(code = codeFromUrl, url = trimmed)
        }

        if (RAW_CODE_RE.matches(trimmed)) {
            val normalized = normalizeCrockford(trimmed)
            if (normalized.length == 8) {
                return ParsedQr(code = formatCrockford(normalized), url = null)
            }
        }

        return null
    }

    private fun extractCodeFromUrl(url: String): String? {
        // Handle mize://sync/<CODE>
        if (url.startsWith("mize://", ignoreCase = true)) {
            try {
                val uri = URI(url)
                if (uri.host?.equals("sync", ignoreCase = true) == true) {
                    val seg = uri.path?.trim('/')?.substringBefore('/') ?: return null
                    val norm = normalizeCrockford(seg)
                    if (norm.length == 8) return formatCrockford(norm)
                }
            } catch (_: Throwable) {
                // Fall through to regex
            }
        }

        val match = SYNC_PATH_RE.find(url) ?: return null
        val candidate = match.groupValues[1]
        val norm = normalizeCrockford(candidate)
        return if (norm.length == 8) formatCrockford(norm) else null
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
