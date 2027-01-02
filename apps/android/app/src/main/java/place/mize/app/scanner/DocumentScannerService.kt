package place.mize.app.scanner

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native Document Scanner + ML Kit Text Recognition OCR service (spec §4).
 *
 * - `scanner.scanRecipePages`: launches ML Kit Document Scanner (`SCANNER_MODE_FULL`,
 *   `RESULT_FORMAT_JPEG`), runs reading-order ML Kit OCR per scanned page, and attaches
 *   a resized (`<= 1200px`) JPEG raw base64 whenever `includeImages == true` OR OCR text
 *   is shorter than 20 characters (e.g. a dish photo).
 * - `scanner.ocrImages`: runs ML Kit Text Recognition on incoming raw base64 images.
 */
class DocumentScannerService(private val context: Context) {

    private val appContext = context.applicationContext
    private val recognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    suspend fun prepareScannerIntentSender(activity: Activity, maxPages: Int): IntentSender {
        val clampedPages = maxPages.coerceIn(1, 50)
        val options = GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(true)
            .setPageLimit(clampedPages)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
        val scanner = GmsDocumentScanning.getClient(options)
        return try {
            scanner.getStartScanIntent(activity).await()
        } catch (e: SecurityException) {
            throw NativeBridgeException(
                NativeErrorCode.PERMISSION_DENIED,
                "Camera permission denied for document scanner.",
                cause = e,
            )
        } catch (e: Throwable) {
            throw NativeBridgeException(
                NativeErrorCode.INTERNAL_ERROR,
                "Failed to launch document scanner.",
                cause = e,
            )
        }
    }

    suspend fun processScanActivityResult(
        resultCode: Int,
        data: Intent?,
        includeImages: Boolean,
    ): JSONObject = withContext(Dispatchers.IO) {
        if (resultCode != Activity.RESULT_OK || data == null) {
            return@withContext JSONObject()
                .put("cancelled", true)
                .put("pages", JSONArray())
        }

        val scanResult = GmsDocumentScanningResult.fromActivityResultIntent(data)
        val scannedPages = scanResult?.pages.orEmpty()
        if (scannedPages.isEmpty()) {
            return@withContext JSONObject()
                .put("cancelled", true)
                .put("pages", JSONArray())
        }

        val outPages = JSONArray()
        for (page in scannedPages) {
            val uri = page.imageUri
            val text = recognizeFromUri(uri)
            val shouldAttachImage = includeImages || text.trim().length < DISH_PHOTO_OCR_THRESHOLD

            val pageObj = JSONObject().put("text", text)
            if (shouldAttachImage) {
                val jpegBase64 = encodeResizedJpegBase64(uri, MAX_IMAGE_DIMENSION)
                if (jpegBase64 != null) {
                    pageObj.put("imageBase64", jpegBase64)
                    pageObj.put("mimeType", "image/jpeg")
                }
            }
            outPages.put(pageObj)
        }

        JSONObject()
            .put("cancelled", false)
            .put("pages", outPages)
    }

    suspend fun ocrImages(images: JSONArray): JSONObject = withContext(Dispatchers.IO) {
        if (images.length() > MAX_OCR_IMAGES) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Too many images for OCR (maximum $MAX_OCR_IMAGES)",
            )
        }

        val pages = JSONArray()
        for (i in 0 until images.length()) {
            val item = images.optJSONObject(i) ?: continue
            val base64 = item.optString("base64", "")
            if (base64.isEmpty()) {
                pages.put(JSONObject().put("text", ""))
                continue
            }
            if (base64.length.toLong() > MAX_OCR_BASE64_LENGTH) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Image at index $i exceeds maximum allowed size",
                )
            }
            val bytes = try {
                Base64.decode(base64, Base64.DEFAULT)
            } catch (e: IllegalArgumentException) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Invalid base64 image at index $i",
                    cause = e,
                )
            }
            if (bytes.size > MAX_OCR_IMAGE_BYTES) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Decoded image at index $i exceeds maximum allowed size",
                )
            }

            // Inspect image dimensions before full decode to prevent decompression-bomb OOM
            val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, boundsOpts)
            val srcW = boundsOpts.outWidth
            val srcH = boundsOpts.outHeight
            if (srcW <= 0 || srcH <= 0 || srcW > MAX_RAW_OCR_DIMENSION || srcH > MAX_RAW_OCR_DIMENSION) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Image dimensions at index $i are invalid or exceed limits",
                )
            }

            var sampleSize = 1
            while ((srcW / sampleSize) > MAX_OCR_DIMENSION || (srcH / sampleSize) > MAX_OCR_DIMENSION) {
                sampleSize *= 2
            }

            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
            val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
                ?: throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Could not decode image at index $i",
                )
            try {
                val inputImage = InputImage.fromBitmap(bitmap, 0)
                val visionText = recognizer.process(inputImage).await()
                pages.put(JSONObject().put("text", extractReadingOrderText(visionText)))
            } finally {
                bitmap.recycle()
            }
        }
        JSONObject().put("pages", pages)
    }

    private suspend fun recognizeFromUri(uri: Uri): String {
        val inputImage = InputImage.fromFilePath(appContext, uri)
        val visionText = recognizer.process(inputImage).await()
        return extractReadingOrderText(visionText)
    }

    private fun extractReadingOrderText(visionText: Text): String {
        val blocks = visionText.textBlocks
        if (blocks.isEmpty()) return visionText.text.trim()

        val orderedBlocks = sortInReadingOrder(
            items = blocks,
            boxOf = { block -> block.boundingBox?.let { ReadingBox(it.top, it.left, it.height()) } },
            minTolerance = 16,
            heightFactor = 0.5f,
        )

        return orderedBlocks.joinToString("\n\n") { block ->
            val orderedLines = sortInReadingOrder(
                items = block.lines,
                boxOf = { line -> line.boundingBox?.let { ReadingBox(it.top, it.left, it.height()) } },
                minTolerance = 10,
                heightFactor = 0.5f,
            )
            orderedLines.joinToString("\n") { it.text.trim() }
        }.trim()
    }

    private fun encodeResizedJpegBase64(uri: Uri, maxEdge: Int): String? {
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        appContext.contentResolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, boundsOpts)
        } ?: return null

        val srcW = boundsOpts.outWidth
        val srcH = boundsOpts.outHeight
        if (srcW <= 0 || srcH <= 0) return null

        var sampleSize = 1
        while ((srcW / sampleSize) > maxEdge * 2 || (srcH / sampleSize) > maxEdge * 2) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        val decoded = appContext.contentResolver.openInputStream(uri)?.use { stream ->
            BitmapFactory.decodeStream(stream, null, decodeOpts)
        } ?: return null

        val resized = resizeToMaxEdge(decoded, maxEdge)
        return try {
            val baos = ByteArrayOutputStream()
            resized.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos)
            Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        } finally {
            if (resized !== decoded) resized.recycle()
            decoded.recycle()
        }
    }

    private fun resizeToMaxEdge(bitmap: Bitmap, maxEdge: Int): Bitmap {
        val maxSide = max(bitmap.width, bitmap.height)
        if (maxSide <= maxEdge) return bitmap
        val scale = maxEdge.toFloat() / maxSide.toFloat()
        val dstW = (bitmap.width * scale).roundToInt().coerceAtLeast(1)
        val dstH = (bitmap.height * scale).roundToInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(bitmap, dstW, dstH, true)
    }

    data class ReadingBox(
        val top: Int,
        val left: Int,
        val height: Int,
    )

    companion object {
        const val DEFAULT_MAX_PAGES = 10
        const val MAX_IMAGE_DIMENSION = 1200
        const val DISH_PHOTO_OCR_THRESHOLD = 20
        const val MAX_OCR_IMAGES = 30
        const val MAX_OCR_IMAGE_BYTES = 15 * 1024 * 1024 // 15 MB
        private const val MAX_OCR_BASE64_LENGTH = ((MAX_OCR_IMAGE_BYTES.toLong() + 2L) / 3L) * 4L + 1024L
        const val MAX_OCR_DIMENSION = 2048
        const val MAX_RAW_OCR_DIMENSION = 30_000
        private const val JPEG_QUALITY = 85

        /**
         * Transitive reading-order sort: sorts strictly by `(top, left)`, clusters items into
         * horizontal rows within vertical tolerance, then sorts each row strictly by `left`.
         */
        fun <T> sortInReadingOrder(
            items: List<T>,
            boxOf: (T) -> ReadingBox?,
            minTolerance: Int = 16,
            heightFactor: Float = 0.5f,
        ): List<T> {
            if (items.size <= 1) return items
            val withBoxes = items.map { it to boxOf(it) }
            val boxed = withBoxes.filter { it.second != null }
                .sortedWith(compareBy<Pair<T, ReadingBox?>> { it.second!!.top }.thenBy { it.second!!.left })
            val unboxed = withBoxes.filter { it.second == null }.map { it.first }

            val rows = mutableListOf<MutableList<Pair<T, ReadingBox>>>()
            for ((item, box) in boxed) {
                val b = box!!
                val lastRow = rows.lastOrNull()
                if (lastRow == null) {
                    rows.add(mutableListOf(item to b))
                } else {
                    val anchorBox = lastRow.first().second
                    val tolerance = (minOf(anchorBox.height, b.height) * heightFactor)
                        .roundToInt()
                        .coerceAtLeast(minTolerance)
                    if (b.top - anchorBox.top <= tolerance) {
                        lastRow.add(item to b)
                    } else {
                        rows.add(mutableListOf(item to b))
                    }
                }
            }

            val ordered = ArrayList<T>(items.size)
            for (row in rows) {
                row.sortWith(compareBy<Pair<T, ReadingBox>> { it.second.left }.thenBy { it.second.top })
                for ((item, _) in row) {
                    ordered.add(item)
                }
            }
            ordered.addAll(unboxed)
            return ordered
        }
    }
}
