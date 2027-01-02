package place.mize.app.storage

import android.os.StatFs
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Base64
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import place.mize.app.network.NativeNetworkService
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID

/**
 * Atomic filesystem store for recipe images under `<filesDir>/mize/images/<hash>.<ext>`.
 *
 * Security controls:
 * - Validates SHA-256 hex hashes against `/^[a-f0-9]{64}$/` to prevent path traversal.
 * - Verifies `SHA-256(bytes) == hash` on every write (prevents content-addressed hash poisoning).
 * - Enforces <= 15 MB decoded size cap and strict raster MIME + magic-byte validation.
 * - Constrains all reads/deletes canonically inside `<storageRoot>/images/`.
 */
class ImageFileStore(val storageRoot: File) {

    private val imagesDir: File = File(storageRoot, "images").apply { mkdirs() }

    data class WrittenImage(
        val relativePath: String,
        val file: File,
        val byteLength: Int,
    )

    data class StorageInfo(
        val usageBytes: Long,
        val availableBytes: Long,
        val persisted: Boolean,
    )

    fun writeBase64(hash: String, mimeType: String, base64: String): WrittenImage {
        validateHash(hash)
        if (base64.isEmpty()) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Image base64 payload must not be empty",
            )
        }
        if (base64.length.toLong() > MAX_BASE64_LENGTH) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Image payload exceeds maximum allowed size",
            )
        }
        val decoded = try {
            Base64.decode(base64, Base64.DEFAULT)
        } catch (e: IllegalArgumentException) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Invalid base64 image data",
                cause = e,
            )
        }
        return writeBytes(hash, mimeType, decoded)
    }

    fun writeBytes(hash: String, mimeType: String, bytes: ByteArray): WrittenImage {
        validateHash(hash)
        if (bytes.isEmpty() || bytes.size > MAX_IMAGE_BYTES) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Image size must be between 1 byte and $MAX_IMAGE_BYTES bytes",
            )
        }
        if (!isAllowedRasterMimeType(mimeType)) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Unsupported image MIME type",
            )
        }
        if (NativeNetworkService.sniffRasterImageMimeType(bytes) == null) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Image bytes do not match a valid raster image format",
            )
        }

        val computedHash = sha256Hex(bytes)
        if (!MessageDigest.isEqual(
                computedHash.toByteArray(Charsets.US_ASCII),
                hash.toByteArray(Charsets.US_ASCII),
            )
        ) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Image content SHA-256 does not match declared hash",
            )
        }

        imagesDir.mkdirs()

        val ext = extensionForMimeType(mimeType)
        val fileName = "$hash.$ext"
        val destFile = File(imagesDir, fileName)
        val tmpFile = File(imagesDir, "$fileName.${UUID.randomUUID()}.tmp")

        val imagesCanonical = try {
            imagesDir.canonicalPath
        } catch (e: IOException) {
            throw NativeBridgeException(
                NativeErrorCode.INTERNAL_ERROR,
                "Failed to resolve image storage directory.",
                cause = e,
            )
        }
        val destCanonical = try {
            destFile.canonicalPath
        } catch (e: IOException) {
            throw NativeBridgeException(
                NativeErrorCode.INTERNAL_ERROR,
                "Failed to resolve image destination path.",
                cause = e,
            )
        }
        if (!destCanonical.startsWith("$imagesCanonical${File.separator}")) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Invalid image destination path",
            )
        }

        try {
            FileOutputStream(tmpFile).use { fos ->
                fos.write(bytes)
                fos.flush()
                try {
                    fos.fd.sync()
                } catch (_: IOException) {
                    // Best-effort fsync
                }
            }
            if (!tmpFile.renameTo(destFile)) {
                if (destFile.exists()) {
                    destFile.delete()
                }
                if (!tmpFile.renameTo(destFile)) {
                    tmpFile.copyTo(destFile, overwrite = true)
                    tmpFile.delete()
                }
            }
            return WrittenImage(
                relativePath = "images/$fileName",
                file = destFile,
                byteLength = bytes.size,
            )
        } catch (e: Throwable) {
            tmpFile.delete()
            if (isNoSpaceError(e)) {
                throw NativeBridgeException(
                    NativeErrorCode.QUOTA_EXCEEDED,
                    "Device storage is full; could not save image.",
                    jsName = "QuotaExceededError",
                    cause = e,
                )
            }
            throw NativeBridgeException(
                NativeErrorCode.INTERNAL_ERROR,
                "Failed to write image file.",
                cause = e,
            )
        }
    }

    fun readBase64(relativePath: String): String? {
        val file = resolveSafePath(relativePath) ?: return null
        if (!file.isFile) return null
        val len = file.length()
        if (len <= 0L || len > MAX_IMAGE_BYTES) return null
        return try {
            val bytes = file.readBytes()
            Base64.encodeToString(bytes, Base64.NO_WRAP)
        } catch (_: IOException) {
            null
        }
    }

    fun deleteRelative(relativePath: String) {
        val file = resolveSafePath(relativePath) ?: return
        if (file.exists()) {
            file.delete()
        }
    }

    fun computeStorageInfo(): StorageInfo {
        storageRoot.mkdirs()
        val usage = directorySize(storageRoot)
        val available = try {
            StatFs(storageRoot.absolutePath).availableBytes
        } catch (_: Throwable) {
            0L
        }
        return StorageInfo(
            usageBytes = usage,
            availableBytes = available,
            persisted = true,
        )
    }

    private fun resolveSafePath(relativePath: String): File? {
        if (relativePath.isBlank() || relativePath.contains('\u0000') || relativePath.contains('\\')) {
            return null
        }
        val imagesCanonical = try {
            imagesDir.canonicalPath
        } catch (_: IOException) {
            return null
        }
        val target = File(storageRoot, relativePath)
        val targetCanonical = try {
            target.canonicalPath
        } catch (_: IOException) {
            return null
        }
        if (!targetCanonical.startsWith("$imagesCanonical${File.separator}")) {
            return null
        }
        return target
    }

    private fun directorySize(dir: File): Long {
        if (!dir.exists()) return 0L
        var total = 0L
        val stack = ArrayDeque<File>()
        stack.add(dir)
        while (stack.isNotEmpty()) {
            val current = stack.removeLast()
            val children = current.listFiles() ?: continue
            for (child in children) {
                if (child.isDirectory) {
                    stack.add(child)
                } else {
                    total += child.length()
                }
            }
        }
        return total
    }

    companion object {
        const val MAX_IMAGE_BYTES = 15 * 1024 * 1024 // 15 MB
        private const val MAX_BASE64_LENGTH = ((MAX_IMAGE_BYTES.toLong() + 2L) / 3L) * 4L + 1024L

        private val HASH_REGEX = Regex("^[a-f0-9]{64}$")
        private val ALLOWED_RASTER_MIMES = setOf(
            "image/webp",
            "image/jpeg",
            "image/jpg",
            "image/png",
            "image/avif",
            "image/heic",
            "image/heif",
            "image/gif",
        )

        fun isValidHash(hash: String): Boolean = HASH_REGEX.matches(hash)

        fun validateHash(hash: String) {
            if (!isValidHash(hash)) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Invalid image hash: must match /^[a-f0-9]{64}$/",
                )
            }
        }

        fun isAllowedRasterMimeType(mimeType: String): Boolean {
            val normalized = mimeType.substringBefore(';').trim().lowercase()
            return normalized in ALLOWED_RASTER_MIMES
        }

        fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            val sb = StringBuilder(digest.size * 2)
            for (b in digest) {
                sb.append(HEX_CHARS[(b.toInt() ushr 4) and 0x0F])
                sb.append(HEX_CHARS[b.toInt() and 0x0F])
            }
            return sb.toString()
        }

        private val HEX_CHARS = charArrayOf(
            '0', '1', '2', '3', '4', '5', '6', '7',
            '8', '9', 'a', 'b', 'c', 'd', 'e', 'f',
        )

        fun extensionForMimeType(mimeType: String): String {
            val normalized = mimeType.substringBefore(';').trim().lowercase()
            return when (normalized) {
                "image/webp" -> "webp"
                "image/jpeg", "image/jpg" -> "jpg"
                "image/png" -> "png"
                "image/avif" -> "avif"
                "image/heic", "image/heif" -> "heic"
                "image/gif" -> "gif"
                else -> "bin"
            }
        }

        fun isNoSpaceError(throwable: Throwable): Boolean {
            var cursor: Throwable? = throwable
            while (cursor != null) {
                if (cursor is ErrnoException && cursor.errno == OsConstants.ENOSPC) {
                    return true
                }
                val msg = cursor.message?.lowercase().orEmpty()
                if (msg.contains("enospc") || msg.contains("no space left")) {
                    return true
                }
                cursor = cursor.cause
            }
            return false
        }
    }
}
