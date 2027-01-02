package place.mize.app.features

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import place.mize.app.MainActivity
import place.mize.app.MizeApplication
import place.mize.app.network.NativeNetworkService
import java.io.ByteArrayOutputStream
import java.io.InputStream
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
 * Security controls:
 * - Strictly requires `content://` URIs and rejects any authority owned by Mize's package
 *   (prevents confused-deputy reads of app-private sandbox files or own FileProvider).
 * - Enforces hard DoS budgets: <= 10 MB file, <= 6 images / <= 15 MB total, <= 256 KB text.
 * - Requires verified raster image magic bytes before falling back to raw image bytes.
 * - Cancels coroutine scope in `onDestroy()`.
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
                val enqueued = try {
                    app.handoffQueue.enqueue(payload)
                    true
                } catch (_: HandoffQueue.HandoffCapacityException) {
                    false
                } catch (_: Throwable) {
                    false
                }
                if (enqueued) {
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
            }
            finish()
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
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
            val rawText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
                .take(MAX_SUBJECT_CHARS)
            if (rawText.isNotEmpty()) {
                val sharedText = rawText.take(MAX_TEXT_CHARS)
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
            encodeImageUri(streamUri, MAX_TOTAL_IMAGES_BYTES)?.let { (imgObj, _) ->
                images.put(imgObj)
            }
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
            var remainingBudget = MAX_TOTAL_IMAGES_BYTES
            for (uri in uris.take(MAX_SHARED_IMAGES)) {
                if (remainingBudget <= 0) break
                val encoded = encodeImageUri(uri, remainingBudget) ?: continue
                images.put(encoded.first)
                remainingBudget -= encoded.second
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
        for (uri in uris.take(MAX_SHARED_IMAGES)) {
            val filePayload = readFilePayload(uri)
            if (filePayload != null) return filePayload
        }
        return null
    }

    private fun readFilePayload(uri: Uri): JSONObject? {
        if (!isSafeExternalContentUri(this, uri)) return null

        val filename = resolveDisplayName(uri) ?: "shared.mizerecipe"
        val content = try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val bytes = readExactOrNullIfExceeds(stream, MAX_FILE_BYTES) ?: return null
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

    private fun encodeImageUri(uri: Uri, remainingBudgetBytes: Int): Pair<JSONObject, Int>? {
        if (!isSafeExternalContentUri(this, uri)) return null
        if (remainingBudgetBytes <= 0) return null

        val filename = resolveDisplayName(uri)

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
            // Fallback ONLY when bytes match verified raster image magic bytes
            val rawCap = minOf(MAX_RAW_IMAGE_BYTES, remainingBudgetBytes)
            val rawBytes = try {
                contentResolver.openInputStream(uri)?.use { readExactOrNullIfExceeds(it, rawCap) }
            } catch (_: Throwable) {
                null
            } ?: return null
            if (rawBytes.isEmpty()) return null

            val sniffedMime = NativeNetworkService.sniffRasterImageMimeType(rawBytes) ?: return null
            val obj = JSONObject().apply {
                put("base64", Base64.encodeToString(rawBytes, Base64.NO_WRAP))
                put("mimeType", sniffedMime)
                if (!filename.isNullOrEmpty()) put("filename", filename)
            }
            return obj to rawBytes.size
        }

        if (boundsOpts.outWidth > MAX_RAW_DIMENSION || boundsOpts.outHeight > MAX_RAW_DIMENSION) {
            return null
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
            val jpegBytes = baos.toByteArray()
            if (jpegBytes.isEmpty() || jpegBytes.size > remainingBudgetBytes) return null

            val base64 = Base64.encodeToString(jpegBytes, Base64.NO_WRAP)
            val obj = JSONObject().apply {
                put("base64", base64)
                put("mimeType", "image/jpeg")
                if (!filename.isNullOrEmpty()) put("filename", filename)
            }
            obj to jpegBytes.size
        } finally {
            if (finalBitmap !== decoded) finalBitmap.recycle()
            decoded.recycle()
        }
    }

    private fun resolveDisplayName(uri: Uri): String? {
        if (!isSafeExternalContentUri(this, uri)) return null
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
        return uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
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
        const val MAX_SHARED_IMAGES = 6
        const val MAX_TOTAL_IMAGES_BYTES = 15 * 1024 * 1024 // 15 MB cumulative
        const val MAX_FILE_BYTES = 10 * 1024 * 1024 // 10 MB
        const val MAX_TEXT_CHARS = 256 * 1024 // 256 KB
        private const val MAX_SUBJECT_CHARS = 1024
        private const val MAX_IMAGE_EDGE = 1600
        private const val MAX_RAW_IMAGE_BYTES = 10 * 1024 * 1024
        private const val MAX_RAW_DIMENSION = 30_000

        private val URL_RE = Regex("""https?://[^\s<>"]+""", RegexOption.IGNORE_CASE)

        fun extractUrl(text: String): String? {
            val match = URL_RE.find(text.trim()) ?: return null
            return match.value.trimEnd('.', ',', ';', ')', ']')
        }

        /**
         * Validates that an incoming URI is a `content://` URI whose provider is NOT owned by Mize's
         * own package (blocks `file://`, own `FileProvider`, and any internal content provider).
         */
        @Suppress("DEPRECATION")
        fun isSafeExternalContentUri(context: Context, uri: Uri?): Boolean {
            if (uri == null) return false
            if (!uri.scheme.equals("content", ignoreCase = true)) return false

            val rawAuthority = uri.authority?.trim()?.takeIf { it.isNotEmpty() } ?: return false
            val authority = rawAuthority.substringAfterLast('@')
            if (authority.isEmpty()) return false

            val ownPkg = context.packageName
            if (authority.equals("$ownPkg.fileprovider", ignoreCase = true) ||
                authority.equals(ownPkg, ignoreCase = true)
            ) {
                return false
            }

            val providerInfo = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    context.packageManager.resolveContentProvider(
                        authority,
                        PackageManager.ComponentInfoFlags.of(0L),
                    )
                } else {
                    context.packageManager.resolveContentProvider(authority, 0)
                }
            } catch (_: Throwable) {
                null
            }
            if (providerInfo != null && providerInfo.packageName == ownPkg) {
                return false
            }

            return true
        }
    }
}
