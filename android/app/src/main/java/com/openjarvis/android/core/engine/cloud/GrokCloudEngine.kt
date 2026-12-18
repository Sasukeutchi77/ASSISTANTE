package com.openjarvis.android.core.engine.cloud

import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.core.engine.EngineMessage
import com.openjarvis.android.core.engine.InferenceEngine
import com.openjarvis.android.core.engine.ProviderType
import com.openjarvis.android.core.engine.StreamChunk
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.storage.SecureVault
import com.openjarvis.android.storage.database.entity.DocumentEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.URI
import java.util.concurrent.TimeUnit

/**
 * Cloud Engine implementation proxying xAI Grok requests through the
 * ASSISTANTE backend (/v1/chat/completions) so XAI_API_KEY remains strictly server-side.
 */
class GrokCloudEngine(
    private val secureVault: SecureVault,
    private val configManager: ConfigManager? = null,
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build(),
    private val probeClient: OkHttpClient = client.newBuilder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .build(),
    private val backendUrlOverride: (() -> String)? = null
) : InferenceEngine {

    override val providerType: ProviderType = ProviderType.CLOUD_GROK

    override val modelName: String
        get() = configManager?.config?.value?.defaultCloudModel
            ?.trim()
            ?.takeIf { it.startsWith("grok", ignoreCase = true) }
            ?: "grok-4.7"

    @Volatile
    private var cachedProbeKey: String? = null
    @Volatile
    private var cachedProbeAtMs: Long = 0L
    @Volatile
    private var cachedProbeAvailable: Boolean = false
    @Volatile
    private var runtimeFailureAtMs: Long = 0L
    @Volatile
    private var runtimeFailureStickyMs: Long = 0L

    fun invalidateAvailabilityCache() {
        cachedProbeKey = null
        cachedProbeAtMs = 0L
        cachedProbeAvailable = false
        runtimeFailureAtMs = 0L
        runtimeFailureStickyMs = 0L
    }

    private fun markRuntimeFailure(httpCode: Int?) {
        runtimeFailureAtMs = System.currentTimeMillis()
        runtimeFailureStickyMs = when (httpCode) {
            401, 402, 403 -> 300_000L
            else -> 30_000L
        }
        cachedProbeAvailable = false
        cachedProbeAtMs = runtimeFailureAtMs
    }

    private fun clearRuntimeFailure() {
        runtimeFailureAtMs = 0L
        runtimeFailureStickyMs = 0L
    }

    private fun isPrivateOrLocalHost(host: String): Boolean {
        val h = host.lowercase()
        if (h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "10.0.2.2") return true
        if (h.startsWith("10.") || h.startsWith("192.168.")) return true
        val match = Regex("^172\\.(\\d{1,3})\\.").find(h)
        if (match != null) {
            val octet = match.groupValues[1].toIntOrNull() ?: return false
            if (octet in 16..31) return true
        }
        return false
    }

    internal fun resolveValidatedBackendBaseUrl(): Pair<String?, String?> {
        val raw = (backendUrlOverride?.invoke() ?: configManager?.getAssistanteBackendUrl() ?: "")
            .trim()
            .trimEnd('/')
        return validateBackendUrl(raw)
    }

    override suspend fun isAvailable(): Boolean = kotlinx.coroutines.withContext(Dispatchers.IO) {
        val (baseUrl, _) = resolveValidatedBackendBaseUrl()
        val serverKey = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        if (baseUrl == null || serverKey.isBlank()) {
            return@withContext false
        }

        val now = System.currentTimeMillis()
        if (runtimeFailureAtMs > 0L && (now - runtimeFailureAtMs) < runtimeFailureStickyMs) {
            return@withContext false
        }

        val probeCacheKey = "$baseUrl|${serverKey.hashCode()}"
        if (cachedProbeKey == probeCacheKey && (now - cachedProbeAtMs) < AVAILABILITY_CACHE_TTL_MS) {
            return@withContext cachedProbeAvailable
        }

        val reachable = probeBackendStatus(baseUrl, serverKey)
        cachedProbeKey = probeCacheKey
        cachedProbeAtMs = now
        cachedProbeAvailable = reachable
        reachable
    }

    internal fun probeBackendStatus(baseUrl: String, serverKey: String): Boolean {
        return probeBackendStatusEndpoint(probeClient, baseUrl, serverKey)
    }

    override fun generateStream(
        messages: List<EngineMessage>,
        contextMemory: List<DocumentEntity>,
        tools: List<String>
    ): Flow<StreamChunk> = flow {
        val (baseUrl, urlError) = resolveValidatedBackendBaseUrl()
        if (baseUrl == null) {
            emit(StreamChunk.Error(urlError ?: "Backend ASSISTANTE indisponible."))
            return@flow
        }

        val serverKey = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        if (serverKey.isBlank()) {
            emit(StreamChunk.Error("Clé d'appairage backend manquante dans les Paramètres (OPENJARVIS_API_KEY)."))
            return@flow
        }

        val activeModel = modelName
        val url = "$baseUrl/v1/chat/completions"

        val msgsArray = JSONArray()
        messages.forEach { m ->
            val cleanRole = when (m.role.lowercase()) {
                "user", "assistant", "tool" -> m.role.lowercase()
                else -> return@forEach
            }
            msgsArray.put(JSONObject().apply {
                put("role", cleanRole)
                put("content", m.content)
                if (!m.name.isNullOrBlank()) put("name", m.name)
                if (!m.toolCallId.isNullOrBlank()) put("tool_call_id", m.toolCallId)
            })
        }

        val memoryArray = JSONArray()
        contextMemory.take(3).forEach { doc ->
            memoryArray.put(JSONObject().apply {
                put("source", doc.source)
                put("content", doc.content.take(280))
            })
        }

        val requestJson = JSONObject().apply {
            put("model", activeModel)
            put("messages", msgsArray)
            if (memoryArray.length() > 0) {
                put("context_memory", memoryArray)
            }
            put("stream", true)
            put("temperature", 0.7)
        }

        val body = requestJson.toString().toRequestBody("application/json".toMediaType())
        val request = Request.Builder()
            .url(url)
            .addHeader("Authorization", "Bearer $serverKey")
            .addHeader("Content-Type", "application/json")
            .post(body)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    JarvisLogger.e("GrokEngine", "Remote backend proxy HTTP Error ${response.code}")
                    markRuntimeFailure(response.code)
                    val rawErr = try {
                        response.body?.string().orEmpty()
                    } catch (_: Exception) {
                        ""
                    }
                    val serverMsg = try {
                        JSONObject(rawErr).optJSONObject("error")?.optString("message")?.takeIf { it.isNotBlank() }
                            ?: JSONObject(rawErr).optString("errorMessage").takeIf { it.isNotBlank() }
                    } catch (_: Exception) {
                        null
                    }
                    val errDetail = serverMsg ?: when (response.code) {
                        401, 403 -> "Authentification refusée par le serveur principal (HTTP ${response.code})."
                        402 -> "Quota du service distant insuffisant (HTTP 402)."
                        429 -> "Limite de requêtes ou quota atteint (HTTP 429)."
                        503 -> "Service d'intelligence distante inaccessible ou hors-ligne (HTTP 503)."
                        504 -> "Délai d'attente dépassé vers le service distant (HTTP 504)."
                        else -> "Erreur du serveur distant: HTTP ${response.code}"
                    }
                    emit(StreamChunk.Error(errDetail))
                    return@flow
                }

                val responseBody = response.body
                if (responseBody == null) {
                    markRuntimeFailure(502)
                    emit(StreamChunk.Error("Réponse vide du backend ASSISTANTE."))
                    return@flow
                }

                val reader = BufferedReader(InputStreamReader(responseBody.byteStream()))
                var line: String?
                var totalTokens = 0
                var pendingEvent = ""
                var emittedError = false
                var sawDoneMarker = false

                while (reader.readLine().also { line = it } != null) {
                    val currentLine = line ?: continue
                    if (currentLine.isBlank()) {
                        pendingEvent = ""
                        continue
                    }
                    if (currentLine.startsWith("event:")) {
                        pendingEvent = currentLine.removePrefix("event:").trim()
                        continue
                    }
                    if (currentLine.startsWith("data:")) {
                        val dataJson = currentLine.removePrefix("data:").trim()
                        if (dataJson == "[DONE]") {
                            sawDoneMarker = true
                            continue
                        }
                        if (dataJson.isEmpty()) continue

                        try {
                            val json = JSONObject(dataJson)
                            if (pendingEvent == "stream_fallback_reset") {
                                val reason = json.optString("reason", "Reprise sur moteur de secours")
                                totalTokens = 0
                                emit(StreamChunk.Reset(reason))
                                continue
                            }
                            if (pendingEvent == "ai_error" || json.has("error")) {
                                val errObj = json.optJSONObject("error")
                                val errMsg = errObj?.optString("message")?.takeIf { it.isNotBlank() }
                                    ?: json.optString("error").takeIf { it.isNotBlank() }
                                    ?: json.optString("message", "Erreur de réponse distante.")
                                val errStatus = json.optInt("statusCode", 502)
                                markRuntimeFailure(errStatus)
                                emittedError = true
                                emit(StreamChunk.Error(errMsg))
                                break
                            }

                            val choices = json.optJSONArray("choices")
                            if (choices != null && choices.length() > 0) {
                                val choice = choices.getJSONObject(0)
                                val delta = choice.optJSONObject("delta")
                                val text = delta?.optString("content", "") ?: ""
                                if (text.isNotEmpty()) {
                                    totalTokens += Math.max(1, text.length / 4)
                                    emit(StreamChunk.TextDelta(text))
                                }
                            }
                        } catch (e: Exception) {
                            JarvisLogger.w("GrokEngine", "Failed to parse SSE line", e)
                        }
                    }
                }
                reader.close()
                if (!emittedError) {
                    if (!sawDoneMarker) {
                        markRuntimeFailure(502)
                        emit(StreamChunk.Error("Flux SSE interrompu avant complétion."))
                    } else {
                        clearRuntimeFailure()
                        emit(StreamChunk.Completed(totalTokens = totalTokens, promptTokens = 0, completionTokens = totalTokens))
                    }
                }
            }
        } catch (e: Exception) {
            JarvisLogger.e("GrokEngine", "Connection error to ASSISTANTE backend", e)
            markRuntimeFailure(503)
            emit(StreamChunk.Error("Impossible de contacter le backend ASSISTANTE: ${e.message}", e))
        }
    }.flowOn(Dispatchers.IO)

    companion object {
        private const val AVAILABILITY_CACHE_TTL_MS = 20_000L

        internal fun isPrivateOrLocalHostStatic(host: String): Boolean {
            val h = host.lowercase()
            if (h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "10.0.2.2") return true
            if (h.startsWith("10.") || h.startsWith("192.168.")) return true
            val match = Regex("^172\\.(\\d{1,3})\\.").find(h)
            if (match != null) {
                val octet = match.groupValues[1].toIntOrNull() ?: return false
                if (octet in 16..31) return true
            }
            return false
        }

        internal fun validateBackendUrl(rawUrl: String): Pair<String?, String?> {
            val raw = rawUrl.trim().trimEnd('/')
            if (raw.isBlank()) {
                return null to "URL du backend ASSISTANTE non configurée dans les Paramètres."
            }
            return try {
                val uri = URI(raw)
                val scheme = uri.scheme?.lowercase() ?: ""
                val host = uri.host ?: ""
                if (host.isBlank() || (scheme != "https" && scheme != "http")) {
                    null to "URL backend invalide. Utilisez https:// (ou http:// sur réseau local)."
                } else if (scheme == "http" && !isPrivateOrLocalHostStatic(host)) {
                    null to "Connexion HTTPS obligatoire pour un backend distant."
                } else {
                    raw to null
                }
            } catch (_: Exception) {
                null to "URL backend malformée."
            }
        }

        internal fun probeBackendStatusEndpoint(
            httpClient: OkHttpClient,
            baseUrl: String,
            serverKey: String
        ): Boolean {
            if (serverKey.isBlank()) return false
            return try {
                val statusReq = Request.Builder()
                    .url("$baseUrl/api/grok/status?verify=true")
                    .addHeader("Authorization", "Bearer $serverKey")
                    .get()
                    .build()
                httpClient.newCall(statusReq).execute().use { resp ->
                    if (resp.code == 401 || resp.code == 403 || resp.code >= 500) {
                        return false
                    }
                    if (resp.isSuccessful) {
                        val bodyStr = resp.body?.string().orEmpty()
                        if (bodyStr.isBlank()) return true
                        return try {
                            val json = JSONObject(bodyStr)
                            val configured = json.optBoolean("configured", true)
                            val apiKeyConfigured = if (json.has("apiKeyConfigured")) {
                                json.optBoolean("apiKeyConfigured", configured)
                            } else {
                                configured
                            }
                            val apiKeyAuthenticated = if (json.has("apiKeyAuthenticated") && !json.isNull("apiKeyAuthenticated")) {
                                json.optBoolean("apiKeyAuthenticated")
                            } else {
                                true
                            }
                            val creditsAvailable = if (json.has("creditsAvailable") && !json.isNull("creditsAvailable")) {
                                json.optBoolean("creditsAvailable")
                            } else {
                                true
                            }
                            val modelAvailable = if (json.has("modelAvailable") && !json.isNull("modelAvailable")) {
                                json.optBoolean("modelAvailable")
                            } else {
                                true
                            }
                            val generationHealthy = if (json.has("generationHealthy") && !json.isNull("generationHealthy")) {
                                json.optBoolean("generationHealthy")
                            } else {
                                true
                            }
                            val errorCode = json.optString("errorCode", "")
                            val blockingError = errorCode in setOf(
                                "MISSING_API_KEY",
                                "AUTH_INVALID_KEY",
                                "INSUFFICIENT_CREDITS",
                                "MODEL_UNAVAILABLE",
                                "NETWORK_OFFLINE",
                                "TIMEOUT",
                                "UPSTREAM_SERVER_ERROR"
                            )
                            val operationalFlag = if (json.has("operational") && !json.isNull("operational")) {
                                json.optBoolean("operational")
                            } else {
                                true
                            }

                            configured &&
                                apiKeyConfigured &&
                                apiKeyAuthenticated &&
                                creditsAvailable &&
                                modelAvailable &&
                                generationHealthy &&
                                operationalFlag &&
                                !blockingError
                        } catch (_: Exception) {
                            true
                        }
                    }
                    if (resp.code == 404) {
                        val healthReq = Request.Builder()
                            .url("$baseUrl/health")
                            .addHeader("Authorization", "Bearer $serverKey")
                            .get()
                            .build()
                        httpClient.newCall(healthReq).execute().use { it.isSuccessful }
                    } else {
                        false
                    }
                }
            } catch (e: Exception) {
                JarvisLogger.w("GrokEngine", "Backend availability probe failed: ${e.message}")
                false
            }
        }
    }
}
