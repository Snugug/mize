package place.mize.app.storage

import android.os.StatFs
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Base64
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID

/**
 * Atomic filesystem store for recipe images under `<filesDir>/mize/images/<hash>.<ext>`.
 * Validates SHA-256 hex hashes against `/^[a-f0-9]{64}$/` to prevent path traversal.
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
        val decoded = try {
            Base64.decode(base64, Base64.DEFAULT)
        } catch (e: IllegalArgumentException) {
            throw NativeBridgeException(
                NativeErrorCode.INVALID_PARAMS,
                "Invalid base64 image data for hash $hash",
                cause = e,
            )
        }
        return writeBytes(hash, mimeType, decoded)
    }

    fun writeBytes(hash: String, mimeType: String, bytes: ByteArray): WrittenImage {
        validateHash(hash)
        imagesDir.mkdirs()

        val ext = extensionForMimeType(mimeType)
        val fileName = "$hash.$ext"
        val destFile = File(imagesDir, fileName)
        val tmpFile = File(imagesDir, "$fileName.${UUID.randomUUID()}.tmp")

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
                "Failed to write image file: ${e.message}",
                cause = e,
            )
        }
    }

    fun readBase64(relativePath: String): String? {
        val file = resolveSafePath(relativePath) ?: return null
        if (!file.isFile) return null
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
        val rootCanonical = try {
            storageRoot.canonicalPath
        } catch (_: IOException) {
            return null
        }
        val target = File(storageRoot, relativePath)
        val targetCanonical = try {
            target.canonicalPath
        } catch (_: IOException) {
            return null
        }
        if (!targetCanonical.startsWith("$rootCanonical${File.separator}")) {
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
        private val HASH_REGEX = Regex("^[a-f0-9]{64}$")

        fun isValidHash(hash: String): Boolean = HASH_REGEX.matches(hash)

        fun validateHash(hash: String) {
            if (!isValidHash(hash)) {
                throw NativeBridgeException(
                    NativeErrorCode.INVALID_PARAMS,
                    "Invalid image hash: must match /^[a-f0-9]{64}$/",
                )
            }
        }

        fun extensionForMimeType(mimeType: String): String {
            val normalized = mimeType.substringBefore(';').trim().lowercase()
            return when (normalized) {
                "image/webp" -> "webp"
                "image/jpeg", "image/jpg" -> "jpg"
                "image/png" -> "png"
                "image/avif" -> "avif"
                "image/heic", "image/heif" -> "heic"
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
