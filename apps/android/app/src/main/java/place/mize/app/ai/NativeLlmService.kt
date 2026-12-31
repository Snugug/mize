package place.mize.app.ai

import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.GenerateContentRequest
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.SystemInstruction
import com.google.mlkit.genai.prompt.TextPart
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.collect
import org.json.JSONObject
import place.mize.app.bridge.NativeBridgeException
import place.mize.app.bridge.NativeErrorCode
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicReference

/**
 * On-device LLM service backed by ML Kit GenAI Prompt API (Gemini Nano via AICore).
 * Implements `llm.availability`, `llm.download`, `llm.promptText`, and `llm.cancel` (spec §3).
 */
class NativeLlmService {

    private val modelRef = AtomicReference<GenerativeModel?>(null)
    private val activeJobs = ConcurrentHashMap<String, Job>()

    private fun getModelOrNull(): GenerativeModel? {
        modelRef.get()?.let { return it }
        return try {
            val client = Generation.getClient()
            if (modelRef.compareAndSet(null, client)) client else modelRef.get()
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun availability(): String {
        val model = getModelOrNull() ?: return STATUS_UNAVAILABLE
        return try {
            mapFeatureStatus(model.checkStatus())
        } catch (_: Throwable) {
            STATUS_UNAVAILABLE
        }
    }

    suspend fun download(onProgress: (Double) -> Unit): JSONObject {
        val model = getModelOrNull()
            ?: return JSONObject().put("status", STATUS_UNAVAILABLE)

        val currentStatus = try {
            model.checkStatus()
        } catch (_: Throwable) {
            return JSONObject().put("status", STATUS_UNAVAILABLE)
        }

        if (currentStatus == FeatureStatus.UNAVAILABLE) {
            return JSONObject().put("status", STATUS_UNAVAILABLE)
        }
        if (currentStatus == FeatureStatus.AVAILABLE) {
            onProgress(1.0)
            return JSONObject().put("status", STATUS_AVAILABLE)
        }

        var totalBytes = 0L
        try {
            model.download().collect { status ->
                when (status) {
                    is DownloadStatus.DownloadStarted -> {
                        totalBytes = status.bytesToDownload
                        onProgress(0.0)
                    }
                    is DownloadStatus.DownloadProgress -> {
                        val fraction = if (totalBytes > 0L) {
                            (status.totalBytesDownloaded.toDouble() / totalBytes.toDouble())
                                .coerceIn(0.0, 0.99)
                        } else {
                            0.0
                        }
                        onProgress(fraction)
                    }
                    is DownloadStatus.DownloadCompleted -> {
                        onProgress(1.0)
                    }
                    is DownloadStatus.DownloadFailed -> {
                        throw mapGenAiException(status.e)
                    }
                }
            }
        } catch (e: NativeBridgeException) {
            throw e
        } catch (e: CancellationException) {
            throw NativeBridgeException(
                NativeErrorCode.LLM_CANCELLED,
                "Model download was cancelled.",
                jsName = "AbortError",
                cause = e,
            )
        } catch (e: GenAiException) {
            throw mapGenAiException(e)
        } catch (e: Throwable) {
            throw NativeBridgeException(
                NativeErrorCode.LLM_GENERATION_FAILED,
                e.message ?: "Model download failed",
                cause = e,
            )
        }

        return JSONObject().put("status", availability())
    }

    suspend fun promptText(
        systemPrompt: String,
        prompt: String,
        responseSchema: JSONObject?,
        requestId: String,
        maxOutputChars: Int,
    ): JSONObject {
        val model = getModelOrNull()
            ?: throw NativeBridgeException(
                NativeErrorCode.LLM_UNAVAILABLE,
                "On-device Gemini Nano model is unavailable on this device.",
                jsName = "PromptApiUnavailableError",
            )

        val status = try {
            model.checkStatus()
        } catch (e: Throwable) {
            throw NativeBridgeException(
                NativeErrorCode.LLM_UNAVAILABLE,
                "On-device Gemini Nano model is unavailable: ${e.message}",
                jsName = "PromptApiUnavailableError",
                cause = e,
            )
        }

        when (status) {
            FeatureStatus.UNAVAILABLE -> throw NativeBridgeException(
                NativeErrorCode.LLM_UNAVAILABLE,
                "On-device Gemini Nano model is unavailable on this device.",
                jsName = "PromptApiUnavailableError",
            )
            FeatureStatus.DOWNLOADABLE, FeatureStatus.DOWNLOADING -> throw NativeBridgeException(
                NativeErrorCode.LLM_NOT_READY,
                "On-device Gemini Nano model is not yet downloaded.",
                jsName = "PromptApiModelNotReadyError",
            )
        }

        val effectiveSystemPrompt = buildEffectiveSystemPrompt(systemPrompt, responseSchema)
        val supportsSystemPrompt = try {
            model.isSystemPromptAvailable()
        } catch (_: Throwable) {
            false
        }

        val request = if (supportsSystemPrompt && effectiveSystemPrompt.isNotBlank()) {
            GenerateContentRequest.Builder(
                SystemInstruction(effectiveSystemPrompt),
                TextPart(prompt),
            ).apply {
                temperature = 0.1f
                candidateCount = 1
            }.build()
        } else {
            val combined = if (effectiveSystemPrompt.isNotBlank()) {
                "$effectiveSystemPrompt\n\n$prompt"
            } else {
                prompt
            }
            GenerateContentRequest.Builder(TextPart(combined)).apply {
                temperature = 0.1f
                candidateCount = 1
            }.build()
        }

        val outputText = try {
            coroutineScope {
                val deferred = async {
                    val response = model.generateContent(request)
                    val raw = response.candidates.firstOrNull()?.text.orEmpty()
                    postProcessOutput(raw, responseSchema != null, maxOutputChars)
                }
                activeJobs[requestId] = deferred
                try {
                    deferred.await()
                } finally {
                    activeJobs.remove(requestId, deferred)
                }
            }
        } catch (e: NativeBridgeException) {
            throw e
        } catch (e: CancellationException) {
            throw NativeBridgeException(
                NativeErrorCode.LLM_CANCELLED,
                "Generation request was cancelled.",
                jsName = "AbortError",
                cause = e,
            )
        } catch (e: GenAiException) {
            throw mapGenAiException(e)
        } catch (e: Throwable) {
            throw NativeBridgeException(
                NativeErrorCode.LLM_GENERATION_FAILED,
                e.message ?: "On-device generation failed.",
                cause = e,
            )
        }

        if (outputText.isEmpty()) {
            throw NativeBridgeException(
                NativeErrorCode.LLM_GENERATION_FAILED,
                "On-device model returned an empty response.",
            )
        }

        return JSONObject().put("text", outputText)
    }

    fun cancel(requestId: String) {
        val job = activeJobs.remove(requestId)
        job?.cancel(CancellationException("Cancelled by client via llm.cancel"))
    }

    fun close() {
        for ((_, job) in activeJobs) {
            job.cancel()
        }
        activeJobs.clear()
        try {
            modelRef.getAndSet(null)?.close()
        } catch (_: Throwable) {
            // Ignore close errors
        }
    }

    private fun buildEffectiveSystemPrompt(systemPrompt: String, responseSchema: JSONObject?): String {
        if (responseSchema == null) return systemPrompt.trim()
        val schemaBlock = """
            |Respond with ONLY valid raw JSON (no markdown fences, no commentary, no trailing text) strictly conforming to this JSON Schema:
            |${responseSchema}
        """.trimMargin()
        return if (systemPrompt.isBlank()) {
            schemaBlock
        } else {
            "${systemPrompt.trim()}\n\n$schemaBlock"
        }
    }

    private fun postProcessOutput(raw: String, expectJson: Boolean, maxOutputChars: Int): String {
        var cleaned = raw.trim()
        if (expectJson) {
            cleaned = stripMarkdownJsonFence(cleaned)
        }
        val cap = maxOutputChars.coerceAtLeast(256)
        if (cleaned.length > cap) {
            cleaned = cleaned.substring(0, cap)
        }
        return cleaned
    }

    private fun stripMarkdownJsonFence(text: String): String {
        var s = text.trim()
        if (s.startsWith("```")) {
            val firstNewline = s.indexOf('\n')
            if (firstNewline > 0) {
                s = s.substring(firstNewline + 1)
            }
            if (s.endsWith("```")) {
                s = s.substring(0, s.length - 3)
            }
            s = s.trim()
        }
        return s
    }

    private fun mapFeatureStatus(status: Int): String = when (status) {
        FeatureStatus.AVAILABLE -> STATUS_AVAILABLE
        FeatureStatus.DOWNLOADABLE -> STATUS_DOWNLOADABLE
        FeatureStatus.DOWNLOADING -> STATUS_DOWNLOADING
        else -> STATUS_UNAVAILABLE
    }

    private fun mapGenAiException(e: GenAiException): NativeBridgeException = when (e.errorCode) {
        GenAiException.ErrorCode.NOT_AVAILABLE,
        GenAiException.ErrorCode.NOT_SUPPORTED,
        GenAiException.ErrorCode.FEATURE_NOT_FOUND,
        GenAiException.ErrorCode.AICORE_INCOMPATIBLE,
        GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE,
        -> NativeBridgeException(
            NativeErrorCode.LLM_UNAVAILABLE,
            e.message ?: "On-device model is unavailable.",
            jsName = "PromptApiUnavailableError",
            cause = e,
        )

        GenAiException.ErrorCode.REQUEST_TOO_LARGE,
        GenAiException.ErrorCode.MAX_TURNS_EXCEEDED,
        GenAiException.ErrorCode.STRUCTURED_OUTPUT_MAX_TOKENS_ERROR,
        -> NativeBridgeException(
            NativeErrorCode.LLM_CONTEXT_EXCEEDED,
            e.message ?: "Input exceeds on-device model context limit.",
            jsName = "PromptApiQuotaError",
            cause = e,
        )

        GenAiException.ErrorCode.CANCELLED -> NativeBridgeException(
            NativeErrorCode.LLM_CANCELLED,
            e.message ?: "Generation cancelled.",
            jsName = "AbortError",
            cause = e,
        )

        GenAiException.ErrorCode.NOT_ENOUGH_DISK_SPACE -> NativeBridgeException(
            NativeErrorCode.QUOTA_EXCEEDED,
            e.message ?: "Not enough disk space for on-device model.",
            jsName = "QuotaExceededError",
            cause = e,
        )

        else -> NativeBridgeException(
            NativeErrorCode.LLM_GENERATION_FAILED,
            e.message ?: "On-device generation failed (code ${e.errorCode}).",
            cause = e,
        )
    }

    companion object {
        const val STATUS_AVAILABLE = "available"
        const val STATUS_DOWNLOADABLE = "downloadable"
        const val STATUS_DOWNLOADING = "downloading"
        const val STATUS_UNAVAILABLE = "unavailable"
        const val DEFAULT_MAX_OUTPUT_CHARS = 16_000
    }
}
