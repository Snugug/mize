package place.mize.app.features

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Atomic file-based queue for pending Share Sheet and file-open `NativeHandoffEnvelope`s
 * stored under `<filesDir>/mize/handoffs/<epochMs>-<uuid>.json` (spec §2.3 & §6.3).
 *
 * Enforces hard item count (<= 20) and total byte (<= 25 MB) quotas so external share intents
 * cannot exhaust device storage.
 */
class HandoffQueue(storageRoot: File) {

    class HandoffCapacityException(message: String) : IllegalStateException(message)

    private val handoffsDir = File(storageRoot, "handoffs").apply { mkdirs() }
    private val lock = Any()

    fun enqueue(payload: JSONObject): JSONObject = synchronized(lock) {
        handoffsDir.mkdirs()
        cleanupStaleTmpFiles()

        val id = UUID.randomUUID().toString()
        val receivedAt = System.currentTimeMillis()
        val envelope = JSONObject().apply {
            put("id", id)
            put("receivedAt", receivedAt)
            put("payload", payload)
        }

        val serialized = envelope.toString().toByteArray(Charsets.UTF_8)
        if (serialized.size.toLong() > MAX_SINGLE_ITEM_BYTES) {
            throw HandoffCapacityException("Handoff payload exceeds single-item size limit")
        }

        val existing = handoffsDir.listFiles { f -> f.isFile && f.name.endsWith(".json") }.orEmpty()
        val existingBytes = existing.sumOf { it.length().coerceAtLeast(0L) }
        if (existing.size >= MAX_ITEMS || existingBytes + serialized.size.toLong() > MAX_TOTAL_BYTES) {
            throw HandoffCapacityException("Pending handoff queue quota exceeded")
        }

        val baseName = "$receivedAt-$id"
        val tmpFile = File(handoffsDir, "$baseName.tmp")
        val finalFile = File(handoffsDir, "$baseName.json")

        try {
            FileOutputStream(tmpFile).use { fos ->
                fos.write(serialized)
                fos.flush()
                try {
                    fos.fd.sync()
                } catch (_: Throwable) {
                    // Best-effort fsync
                }
            }
            if (!tmpFile.renameTo(finalFile)) {
                tmpFile.copyTo(finalFile, overwrite = true)
                tmpFile.delete()
            }
        } catch (e: Throwable) {
            tmpFile.delete()
            throw e
        }
        envelope
    }

    /**
     * Atomically reads and deletes all queued handoff envelopes, sorted oldest-first by `receivedAt`.
     */
    fun consumeAll(): List<JSONObject> = synchronized(lock) {
        if (!handoffsDir.isDirectory) return emptyList()
        cleanupStaleTmpFiles()
        val files = handoffsDir.listFiles { f -> f.isFile && f.name.endsWith(".json") }
            ?.sortedBy { it.name }
            ?: return emptyList()

        val envelopes = mutableListOf<JSONObject>()
        for (file in files) {
            try {
                if (file.length() <= MAX_SINGLE_ITEM_BYTES) {
                    val raw = file.readText(Charsets.UTF_8)
                    val obj = JSONObject(raw)
                    envelopes.add(obj)
                }
            } catch (_: Throwable) {
                // Skip corrupted handoff file and clean it up
            } finally {
                file.delete()
            }
        }
        envelopes.sortBy { it.optLong("receivedAt", 0L) }
        envelopes
    }

    fun consumeAllAsJson(): JSONObject {
        val items = JSONArray()
        for (env in consumeAll()) {
            items.put(env)
        }
        return JSONObject().put("items", items)
    }

    private fun cleanupStaleTmpFiles() {
        val cutoff = System.currentTimeMillis() - 5 * 60 * 1000L
        handoffsDir.listFiles { f -> f.isFile && f.name.endsWith(".tmp") }?.forEach { tmp ->
            if (tmp.lastModified() < cutoff) {
                tmp.delete()
            }
        }
    }

    companion object {
        const val MAX_ITEMS = 20
        const val MAX_TOTAL_BYTES = 25L * 1024 * 1024 // 25 MB
        const val MAX_SINGLE_ITEM_BYTES = 20L * 1024 * 1024 // 20 MB
    }
}
