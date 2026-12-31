package place.mize.app.features

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * Atomic file-based queue for pending Share Sheet and file-open `NativeHandoffEnvelope`s
 * stored under `<filesDir>/mize/handoffs/<epochMs>-<uuid>.json` (spec §2.3 & §6.3).
 */
class HandoffQueue(storageRoot: File) {

    private val handoffsDir = File(storageRoot, "handoffs").apply { mkdirs() }
    private val lock = Any()

    fun enqueue(payload: JSONObject): JSONObject = synchronized(lock) {
        handoffsDir.mkdirs()
        val id = UUID.randomUUID().toString()
        val receivedAt = System.currentTimeMillis()
        val envelope = JSONObject().apply {
            put("id", id)
            put("receivedAt", receivedAt)
            put("payload", payload)
        }

        val baseName = "$receivedAt-$id"
        val tmpFile = File(handoffsDir, "$baseName.tmp")
        val finalFile = File(handoffsDir, "$baseName.json")

        FileOutputStream(tmpFile).use { fos ->
            fos.write(envelope.toString().toByteArray(Charsets.UTF_8))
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
        envelope
    }

    /**
     * Atomically reads and deletes all queued handoff envelopes, sorted oldest-first by `receivedAt`.
     */
    fun consumeAll(): List<JSONObject> = synchronized(lock) {
        if (!handoffsDir.isDirectory) return emptyList()
        val files = handoffsDir.listFiles { f -> f.isFile && f.name.endsWith(".json") }
            ?.sortedBy { it.name }
            ?: return emptyList()

        val envelopes = mutableListOf<JSONObject>()
        for (file in files) {
            try {
                val raw = file.readText(Charsets.UTF_8)
                val obj = JSONObject(raw)
                envelopes.add(obj)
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
}
