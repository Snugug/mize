package place.mize.app.features

import java.net.URI

/**
 * Validates and classifies incoming Mize deep links.
 * Accepts canonical `https://mize.place/...`, legacy `https://mize.app/...`, and `mize://...`.
 */
object DeepLinkParser {

    const val HANDOFF_URI = "mize://handoff"
    const val MAX_URL_LENGTH = 2048

    internal val ALLOWED_WEB_HOSTS = setOf("mize.place", "www.mize.place", "mize.app", "www.mize.app")
    private val ALLOWED_MIZE_HOSTS = setOf("sync", "recipe", "meals", "grocery", "meal")
    private val FORBIDDEN_PATH_TOKENS = listOf("..", "\\", "%2e", "%2f", "%5c", "%00")

    enum class Kind {
        HANDOFF,
        DEEP_LINK,
        UNSUPPORTED,
    }

    fun classify(rawUrl: String?): Kind {
        if (rawUrl.isNullOrBlank()) return Kind.UNSUPPORTED
        val trimmed = rawUrl.trim()
        if (trimmed.length > MAX_URL_LENGTH) return Kind.UNSUPPORTED
        if (trimmed.any { it <= ' ' || it == '\u007F' }) return Kind.UNSUPPORTED

        val uri = try {
            URI(trimmed)
        } catch (_: Throwable) {
            return Kind.UNSUPPORTED
        }

        // Reject userinfo (e.g. evil@mize.place) and custom ports
        if (uri.rawUserInfo != null || uri.userInfo != null) return Kind.UNSUPPORTED
        if (uri.port != -1) return Kind.UNSUPPORTED

        val rawPath = uri.rawPath.orEmpty()
        if (hasUnsafePathTraversal(rawPath)) return Kind.UNSUPPORTED

        val normalized = uri.normalize()
        val normalizedPath = normalized.path.orEmpty()
        if (hasUnsafePathTraversal(normalizedPath)) return Kind.UNSUPPORTED
        if (uri.path != null && normalizedPath != uri.path) return Kind.UNSUPPORTED

        val scheme = uri.scheme?.lowercase() ?: return Kind.UNSUPPORTED
        val host = uri.host?.lowercase().orEmpty()

        if (scheme == "mize") {
            if (host == "handoff") {
                return if (normalizedPath.isEmpty() || normalizedPath == "/") Kind.HANDOFF else Kind.UNSUPPORTED
            }
            return if (host in ALLOWED_MIZE_HOSTS) {
                Kind.DEEP_LINK
            } else {
                Kind.UNSUPPORTED
            }
        }

        if (scheme == "https" && host in ALLOWED_WEB_HOSTS) {
            return if (
                (normalizedPath.startsWith("/sync/") && normalizedPath.length > "/sync/".length) ||
                (normalizedPath.startsWith("/recipe/") && normalizedPath.length > "/recipe/".length) ||
                normalizedPath == "/meals" ||
                normalizedPath == "/grocery" ||
                (normalizedPath.startsWith("/meal/") && normalizedPath.length > "/meal/".length)
            ) {
                Kind.DEEP_LINK
            } else {
                Kind.UNSUPPORTED
            }
        }

        return Kind.UNSUPPORTED
    }

    internal fun hasUnsafePathTraversal(path: String): Boolean {
        if (path.isEmpty()) return false
        val lower = path.lowercase()
        if (FORBIDDEN_PATH_TOKENS.any { lower.contains(it) }) return true
        val segments = path.split('/')
        return segments.any { it == "." || it == ".." }
    }

    fun isRecipeArchiveFilename(filename: String?): Boolean {
        val lower = filename?.trim()?.lowercase() ?: return false
        return lower.endsWith(".mizerecipe") || lower.endsWith(".recipebook")
    }
}
