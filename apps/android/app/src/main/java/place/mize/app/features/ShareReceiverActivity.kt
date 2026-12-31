package place.mize.app.features

import android.content.Intent
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import place.mize.app.MainActivity
import place.mize.app.MizeApplication
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Transparent Share Target trampoline Activity (spec §6.3).
 *
 * Accepts `ACTION_SEND` and `ACTION_SEND_MULTIPLE` for:
 * - `text/plain` -> `kind: "url"` (when an HTTP(S) URL is present) or `kind: "text"`
 * - image MIME types -> `kind: "images"` (base64 encoded)
 * - `application/json`, `application/octet-stream`, `.mizerecipe`, `.recipebook` -> `kind: "file"`
 *
 * Writes an atomic `NativeHandoffEnvelope` via `HandoffQueue` and launches `MainActivity`
 * with `mize://handoff`.
 */
class ShareReceiverActivity : AppCompatActivity() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val incomingIntent = intent
        if (incomingIntent == null) {
            finish()
            return
        }

        val app = application as MizeApplication
        scope.launch {
            val payload = buildPayload(incomingIntent)
            if (payload != null) {
                app.handoffQueue.enqueue(payload)
                val launch = Intent(this@ShareReceiverActivity, MainActivity::class.java).apply {
                    action = Intent.ACTION_VIEW
                    data = Uri.parse(DeepLinkParser.HANDOFF_URI)
                    addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP or
                            Intent.FLAG_ACTIVITY_CLEAR_TOP,
                    )
                }
                startActivity(launch)
            }
            finish()
        }
    }

    private fun buildPayload(intent: Intent): JSONObject? {
        val action = intent.action ?: return null
        val type = intent.type?.lowercase().orEmpty()

        return when (action) {
            Intent.ACTION_SEND -> handleSingleSend(intent, type)
            Intent.ACTION_SEND_MULTIPLE -> handleMultipleSend(intent, type)
            else -> null
        }
    }

    private fun handleSingleSend(intent: Intent, mimeType: String): JSONObject? {
        if (mimeType.startsWith("text/")) {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
            if (sharedText.isNotEmpty()) {
                val url = extractUrl(sharedText)
                return if (url != null) {
                    JSONObject().apply {
                        put("kind", "url")
                        put("url", url)
                        if (subject.isNotEmpty()) put("title", subject)
                    }
                } else {
                    JSONObject().apply {
                        put("kind", "text")
                        put("text", sharedText)
                    }
                }
            }
            // Fallback if text/plain was sent as a stream (e.g. file share)
            val streamUri = getParcelableUri(intent, Intent.EXTRA_STREAM) ?: return null
            return readFilePayload(streamUri)
        }

        val streamUri = getParcelableUri(intent, Intent.EXTRA_STREAM) ?: return null
        if (mimeType.startsWith("image/")) {
            val images = JSONArray()
            encodeImageUri(streamUri)?.let { images.put(it) }
            return if (images.length() > 0) {
                JSONObject()
                    .put("kind", "images")
                    .put("images", images)
            } else {
                null
            }
        }

        return readFilePayload(streamUri)
    }

    private fun handleMultipleSend(intent: Intent, mimeType: String): JSONObject? {
        val uris = getParcelableUriList(intent, Intent.EXTRA_STREAM)
        if (uris.isEmpty()) return null

        if (mimeType.startsWith("image/")) {
            val images = JSONArray()
            for (uri in uris.take(MAX_SHARED_IMAGES)) {
                encodeImageUri(uri)?.let { images.put(it) }
            }
            return if (images.length() > 0) {
                JSONObject()
                    .put("kind", "images")
                    .put("images", images)
            } else {
                null
            }
        }

        // For file shares, take the first readable recipe/cookbook file
        for (uri in uris) {
            val filePayload = readFilePayload(uri)
            if (filePayload != null) return filePayload
        }
        return null
    }

    private fun readFilePayload(uri: Uri): JSONObject? {
        val filename = resolveDisplayName(uri) ?: "shared.mizerecipe"
        val content = try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val bytes = readCappedBytes(stream, MAX_FILE_BYTES)
                String(bytes, Charsets.UTF_8)
            }
        } catch (_: Throwable) {
            null
        } ?: return null

        if (content.isBlank()) return null

        return JSONObject().apply {
            put("kind", "file")
            put("filename", filename)
            put("content", content)
        }
    }

    private fun encodeImageUri(uri: Uri): JSONObject? {
        val filename = resolveDisplayName(uri)
        val rawMime = contentResolver.getType(uri)?.substringBefore(';')?.trim()?.lowercase()
            ?: "image/jpeg"

        // Decode & resize large images cleanly so JSON handoff stays fast and memory-safe
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        try {
            contentResolver.openInputStream(uri)?.use { stream ->
                BitmapFactory.decodeStream(stream, null, boundsOpts)
            }
        } catch (_: Throwable) {
            return null
        }

        if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) {
            // Fallback: read raw bytes if BitmapFactory couldn't inspect bounds
            val rawBytes = try {
                contentResolver.openInputStream(uri)?.use { readCappedBytes(it, MAX_RAW_IMAGE_BYTES) }
            } catch (_: Throwable) {
                null
            } ?: return null
            if (rawBytes.isEmpty()) return null
            return JSONObject().apply {
                put("base64", Base64.encodeToString(rawBytes, Base64.NO_WRAP))
                put("mimeType", rawMime)
                if (!filename.isNullOrEmpty()) put("filename", filename)
            }
        }

        var sampleSize = 1
        while ((boundsOpts.outWidth / sampleSize) > MAX_IMAGE_EDGE * 2 ||
            (boundsOpts.outHeight / sampleSize) > MAX_IMAGE_EDGE * 2
        ) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        val decoded = try {
            contentResolver.openInputStream(uri)?.use { stream ->
                BitmapFactory.decodeStream(stream, null, decodeOpts)
            }
        } catch (_: Throwable) {
            null
        } ?: return null

        val maxSide = max(decoded.width, decoded.height)
        val finalBitmap = if (maxSide > MAX_IMAGE_EDGE) {
            val scale = MAX_IMAGE_EDGE.toFloat() / maxSide.toFloat()
            Bitmap.createScaledBitmap(
                decoded,
                (decoded.width * scale).roundToInt().coerceAtLeast(1),
                (decoded.height * scale).roundToInt().coerceAtLeast(1),
                true,
            )
        } else {
            decoded
        }

        return try {
            val baos = ByteArrayOutputStream()
            finalBitmap.compress(Bitmap.CompressFormat.JPEG, 86, baos)
            val base64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
            JSONObject().apply {
                put("base64", base64)
                put("mimeType", "image/jpeg")
                if (!filename.isNullOrEmpty()) put("filename", filename)
            }
        } finally {
            if (finalBitmap !== decoded) finalBitmap.recycle()
            decoded.recycle()
        }
    }

    private fun resolveDisplayName(uri: Uri): String? {
        if (uri.scheme == "content") {
            var cursor: Cursor? = null
            try {
                cursor = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                if (cursor != null && cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        val name = cursor.getString(idx)
                        if (!name.isNullOrBlank()) return name
                    }
                }
            } catch (_: Throwable) {
                // Fall back to URI path segment
            } finally {
                cursor?.close()
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
    }

    private fun readCappedBytes(stream: java.io.InputStream, maxBytes: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (total < maxBytes) {
            val n = stream.read(buf, 0, minOf(buf.size, maxBytes - total))
            if (n <= 0) break
            out.write(buf, 0, n)
            total += n
        }
        return out.toByteArray()
    }

    @Suppress("DEPRECATION")
    private fun getParcelableUri(intent: Intent, key: String): Uri? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(key, Uri::class.java)
        } else {
            intent.getParcelableExtra(key)
        }
    }

    @Suppress("DEPRECATION")
    private fun getParcelableUriList(intent: Intent, key: String): List<Uri> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(key, Uri::class.java).orEmpty()
        } else {
            intent.getParcelableArrayListExtra<Uri>(key).orEmpty()
        }
    }

    companion object {
        private const val MAX_SHARED_IMAGES = 20
        private const val MAX_IMAGE_EDGE = 1600
        private const val MAX_RAW_IMAGE_BYTES = 12 * 1024 * 1024
        private const val MAX_FILE_BYTES = 50 * 1024 * 1024

        private val URL_RE = Regex("""https?://[^\s<>"]+""", RegexOption.IGNORE_CASE)

        fun extractUrl(text: String): String? {
            val match = URL_RE.find(text.trim()) ?: return null
            return match.value.trimEnd('.', ',', ';', ')', ']')
        }
    }
}
