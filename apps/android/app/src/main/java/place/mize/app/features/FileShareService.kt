package place.mize.app.features

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import place.mize.app.R
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * Exports `.mizerecipe` / `.recipebook` / `.json` UTF-8 text files via `FileProvider` +
 * `Intent.ACTION_SEND` chooser (spec §7).
 *
 * Security controls:
 * - Caps filename length (<= 120 chars), strips BiDi/control chars, and allowlists extensions.
 * - Allowlists MIME types and caps content size (<= 25 MB).
 * - Writes each export into a unique per-share subdirectory under `cache/shared/` with canonical
 *   path verification, attaches `ClipData` for URI read grant, and prunes stale files.
 */
class FileShareService {

    suspend fun shareFile(
        activity: Activity,
        filename: String,
        content: String,
        mimeType: String,
    ): JSONObject {
        val safeName = sanitizeFilename(filename)
        val resolvedMime = validateMimeType(mimeType)
        val contentBytes = content.toByteArray(Charsets.UTF_8)
        if (contentBytes.size > MAX_SHARE_CONTENT_BYTES) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Shared file exceeds maximum allowed size",
            )
        }

        val file = withContext(Dispatchers.IO) {
            val sharedDir = File(activity.cacheDir, SHARED_SUBDIR).apply { mkdirs() }
            cleanupStaleSharedFiles(activity.cacheDir, STALE_SHARE_MAX_AGE_MS)

            val perShareDir = File(sharedDir, UUID.randomUUID().toString()).apply { mkdirs() }
            val target = File(perShareDir, safeName)

            val sharedCanonical = try {
                sharedDir.canonicalPath
            } catch (e: IOException) {
                throw NativeBridgeException(
                    NativeErrorCode.INTERNAL_ERROR,
                    "Failed to resolve share cache directory.",
                    cause = e,
                )
            }
            val targetCanonical = try {
                target.canonicalPath
            } catch (e: IOException) {
                throw NativeBridgeException(
                    NativeErrorCode.INTERNAL_ERROR,
                    "Failed to resolve share file path.",
                    cause = e,
                )
            }
            if (!targetCanonical.startsWith("$sharedCanonical${File.separator}")) {
                perShareDir.deleteRecursively()
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Invalid share filename",
                )
            }

            try {
                target.writeBytes(contentBytes)
                target
            } catch (e: IOException) {
                perShareDir.deleteRecursively()
                throw NativeBridgeException(
                    NativeErrorCode.INTERNAL_ERROR,
                    "Failed to write temporary share file.",
                    cause = e,
                )
            }
        }

        return withContext(Dispatchers.Main) {
            try {
                val authority = "${activity.packageName}.fileprovider"
                val contentUri = FileProvider.getUriForFile(activity, authority, file)
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = resolvedMime
                    putExtra(Intent.EXTRA_STREAM, contentUri)
                    clipData = ClipData.newRawUri(safeName, contentUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(
                    sendIntent,
                    activity.getString(R.string.share_file_chooser_title),
                )
                activity.startActivity(chooser)
                JSONObject().put("outcome", "shared")
            } catch (_: Throwable) {
                JSONObject().put("outcome", "cancelled")
            }
        }
    }

    companion object {
        const val SHARED_SUBDIR = "shared"
        const val MAX_FILENAME_LENGTH = 120
        const val MAX_SHARE_CONTENT_BYTES = 25 * 1024 * 1024 // 25 MB
        const val STALE_SHARE_MAX_AGE_MS = 60 * 60 * 1000L // 1 hour
        const val STARTUP_CLEANUP_MAX_AGE_MS = 15 * 60 * 1000L // 15 minutes

        private val ALLOWED_EXTENSIONS = listOf(".mizerecipe", ".recipebook", ".json")
        private val ALLOWED_MIME_TYPES = setOf(
            "application/json",
            "application/octet-stream",
            "text/plain",
            "application/vnd.mize.recipe+json",
            "application/vnd.mize.recipebook+json",
        )

        // Strip ASCII/C1 control chars plus Unicode BiDi override/embedding/isolate/mark chars
        private val CONTROL_AND_BIDI_RE =
            Regex("""[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]""")
        private val ILLEGAL_FS_CHARS_RE = Regex("""[<>:"|?*]""")

        fun sanitizeFilename(raw: String): String {
            var cleaned = CONTROL_AND_BIDI_RE.replace(raw, "")
                .trim()
                .replace('\\', '/')
                .substringAfterLast('/')
            cleaned = ILLEGAL_FS_CHARS_RE.replace(cleaned, "_")
                .replace("..", "_")
                .trim('.')
                .trim()

            if (cleaned.isEmpty()) return "recipe.mizerecipe"

            val lower = cleaned.lowercase()
            val matchedExt = ALLOWED_EXTENSIONS.firstOrNull { lower.endsWith(it) }
            val ext = matchedExt ?: ".mizerecipe"
            var stem = if (matchedExt != null) {
                cleaned.substring(0, cleaned.length - matchedExt.length)
            } else {
                cleaned
            }.trim('.', ' ', '_')

            if (stem.isEmpty()) {
                stem = "recipe"
            }

            val maxStemLen = (MAX_FILENAME_LENGTH - ext.length).coerceAtLeast(1)
            if (stem.length > maxStemLen) {
                stem = stem.substring(0, maxStemLen).trimEnd('.', ' ')
                if (stem.isEmpty()) stem = "recipe"
            }

            return "$stem$ext"
        }

        fun validateMimeType(rawMime: String): String {
            val normalized = rawMime.substringBefore(';').trim().lowercase()
            if (normalized.isEmpty()) return "application/json"
            if (normalized !in ALLOWED_MIME_TYPES) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Unsupported MIME type for file export",
                )
            }
            return normalized
        }

        fun cleanupStaleSharedFiles(
            cacheDir: File,
            maxAgeMs: Long = STARTUP_CLEANUP_MAX_AGE_MS,
        ) {
            val sharedDir = File(cacheDir, SHARED_SUBDIR)
            if (!sharedDir.isDirectory) return
            val cutoff = System.currentTimeMillis() - maxAgeMs
            sharedDir.listFiles()?.forEach { entry ->
                try {
                    if (entry.isDirectory) {
                        val children = entry.listFiles().orEmpty()
                        for (child in children) {
                            if (child.lastModified() <= cutoff) {
                                child.delete()
                            }
                        }
                        if (entry.listFiles().isNullOrEmpty() && entry.lastModified() <= cutoff) {
                            entry.delete()
                        }
                    } else if (entry.isFile && entry.lastModified() <= cutoff) {
                        entry.delete()
                    }
                } catch (_: Throwable) {
                    // Best-effort cleanup
                }
            }
        }
    }
}
