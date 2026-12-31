package place.mize.app.features

import java.net.URI

/**
 * Validates and classifies incoming Mize deep links.
 * Accepts canonical `https://mize.place/...`, legacy `https://mize.app/...`, and `mize://...`.
 */
object DeepLinkParser {

    const val HANDOFF_URI = "mize://handoff"

    private val ALLOWED_WEB_HOSTS = setOf("mize.place", "www.mize.place", "mize.app", "www.mize.app")

    enum class Kind {
        HANDOFF,
        DEEP_LINK,
        UNSUPPORTED,
    }

    fun classify(rawUrl: String?): Kind {
        if (rawUrl.isNullOrBlank()) return Kind.UNSUPPORTED
        val trimmed = rawUrl.trim()
        val uri = try {
            URI(trimmed)
        } catch (_: Throwable) {
            return Kind.UNSUPPORTED
        }

        val scheme = uri.scheme?.lowercase() ?: return Kind.UNSUPPORTED
        val host = uri.host?.lowercase().orEmpty()

        if (scheme == "mize") {
            if (host == "handoff") return Kind.HANDOFF
            return if (host in setOf("sync", "recipe", "meals", "grocery", "meal")) {
                Kind.DEEP_LINK
            } else {
                Kind.UNSUPPORTED
            }
        }

        if (scheme == "https" && host in ALLOWED_WEB_HOSTS) {
            val path = uri.path.orEmpty()
            return if (path.startsWith("/sync/") || path.startsWith("/recipe/") ||
                path == "/meals" || path == "/grocery" || path.startsWith("/meal/")
            ) {
                Kind.DEEP_LINK
            } else {
                Kind.UNSUPPORTED
            }
        }

        return Kind.UNSUPPORTED
    }

    fun isRecipeArchiveFilename(filename: String?): Boolean {
        val lower = filename?.trim()?.lowercase() ?: return false
        return lower.endsWith(".mizerecipe") || lower.endsWith(".recipebook")
    }
}
