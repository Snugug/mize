package place.mize.app.features

import android.app.Activity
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

/**
 * Exports `.mizerecipe` / `.recipebook` UTF-8 text files via `FileProvider` + `Intent.ACTION_SEND` chooser (spec §7).
 */
class FileShareService {

    suspend fun shareFile(
        activity: Activity,
        filename: String,
        content: String,
        mimeType: String,
    ): JSONObject {
        val safeName = sanitizeFilename(filename)
        val file = withContext(Dispatchers.IO) {
            val sharedDir = File(activity.cacheDir, "shared").apply { mkdirs() }
            cleanupOldSharedFiles(sharedDir)
            val target = File(sharedDir, safeName)
            try {
                target.writeText(content, Charsets.UTF_8)
                target
            } catch (e: IOException) {
                throw NativeBridgeException(
                    NativeErrorCode.INTERNAL_ERROR,
                    "Failed to write temporary share file: ${e.message}",
                    cause = e,
                )
            }
        }

        val resolvedMime = mimeType.trim().ifEmpty { "application/json" }
        return withContext(Dispatchers.Main) {
            try {
                val authority = "${activity.packageName}.fileprovider"
                val contentUri = FileProvider.getUriForFile(activity, authority, file)
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = resolvedMime
                    putExtra(Intent.EXTRA_STREAM, contentUri)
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

    private fun cleanupOldSharedFiles(dir: File) {
        val cutoff = System.currentTimeMillis() - 60 * 60 * 1000L
        dir.listFiles()?.forEach { f ->
            if (f.isFile && f.lastModified() < cutoff) {
                f.delete()
            }
        }
    }

    companion object {
        fun sanitizeFilename(raw: String): String {
            val trimmed = raw.trim()
                .replace('\\', '/')
                .substringAfterLast('/')
                .replace(Regex("""[<>:"|?*\u0000-\u001F]"""), "_")
                .replace("..", "_")
                .trim('.')
                .trim()
            return if (trimmed.isEmpty()) "recipe.mizerecipe" else trimmed
        }
    }
}
