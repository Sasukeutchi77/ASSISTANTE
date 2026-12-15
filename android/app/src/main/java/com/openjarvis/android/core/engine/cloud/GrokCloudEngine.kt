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
    private val configManager: ConfigManager? = null
) : InferenceEngine {

    override val providerType: ProviderType = ProviderType.CLOUD_GROK

    override val modelName: String
        get() = configManager?.config?.value?.defaultCloudModel
            ?.trim()
            ?.takeIf { it.startsWith("grok", ignoreCase = true) }
            ?: "grok-4.7"

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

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

    private fun resolveValidatedBackendBaseUrl(): Pair<String?, String?> {
        val raw = configManager?.getLanServerUrl()?.trim()?.trimEnd('/') ?: ""
        if (raw.isBlank()) {
            return null to "URL du backend ASSISTANTE non configurée dans les Paramètres."
        }
        return try {
            val uri = URI(raw)
            val scheme = uri.scheme?.lowercase() ?: ""
            val host = uri.host ?: ""
            if (host.isBlank() || (scheme != "https" && scheme != "http")) {
                null to "URL backend invalide. Utilisez https:// (ou http:// sur réseau local)."
            } else if (scheme == "http" && !isPrivateOrLocalHost(host)) {
                null to "Connexion HTTPS obligatoire pour un backend distant."
            } else {
                raw to null
            }
        } catch (_: Exception) {
            null to "URL backend malformée."
        }
    }

    override suspend fun isAvailable(): Boolean {
        val (baseUrl, _) = resolveValidatedBackendBaseUrl()
        val serverKey = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        return baseUrl != null && serverKey.isNotBlank()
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

        if (contextMemory.isNotEmpty()) {
            val memPrompt = buildString {
                append("[MÉMOIRE LOCALE PERTINENTE] :\n")
                contextMemory.take(3).forEach { doc ->
                    append("- [${doc.source}] ${doc.content.take(280)}\n")
                }
            }
            msgsArray.put(JSONObject().apply {
                put("role", "system")
                put("content", memPrompt)
            })
        }

        messages.forEach { m ->
            msgsArray.put(JSONObject().apply {
                put("role", m.role)
                put("content", m.content)
            })
        }

        val requestJson = JSONObject().apply {
            put("model", activeModel)
            put("messages", msgsArray)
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
                    JarvisLogger.e("GrokEngine", "Backend Grok proxy HTTP Error ${response.code}")
                    val rawErr = try {
                        response.body?.string().orEmpty()
                    } catch (_: Exception) {
                        ""
                    }
                    val serverMsg = try {
                        JSONObject(rawErr).optJSONObject("error")?.optString("message")?.takeIf { it.isNotBlank() }
                    } catch (_: Exception) {
                        null
                    }
                    val errDetail = serverMsg ?: when (response.code) {
                        401, 403 -> "Authentification refusée par le backend ou clé xAI invalide (HTTP ${response.code})."
                        402 -> "Crédits API xAI Grok insuffisants (HTTP 402)."
                        429 -> "Limite de requêtes ou quota atteint (HTTP 429)."
                        503 -> "Service xAI Grok inaccessible ou hors-ligne (HTTP 503)."
                        504 -> "Délai d'attente dépassé vers xAI Grok (HTTP 504)."
                        else -> "Erreur backend Grok: HTTP ${response.code}"
                    }
                    emit(StreamChunk.Error(errDetail))
                    return@flow
                }

                val responseBody = response.body
                if (responseBody == null) {
                    emit(StreamChunk.Error("Réponse vide du backend ASSISTANTE."))
                    return@flow
                }

                val reader = BufferedReader(InputStreamReader(responseBody.byteStream()))
                var line: String?
                var totalTokens = 0
                var pendingEvent = ""
                var emittedError = false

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
                        if (dataJson == "[DONE]" || dataJson.isEmpty()) continue

                        try {
                            val json = JSONObject(dataJson)
                            if (pendingEvent == "ai_error" || json.has("error")) {
                                val errObj = json.optJSONObject("error")
                                val errMsg = errObj?.optString("message")
                                    ?: json.optString("message", "Erreur Grok distante.")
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
                    emit(StreamChunk.Completed(totalTokens = totalTokens, promptTokens = 0, completionTokens = totalTokens))
                }
            }
        } catch (e: Exception) {
            JarvisLogger.e("GrokEngine", "Connection error to ASSISTANTE backend", e)
            emit(StreamChunk.Error("Impossible de contacter le backend ASSISTANTE: ${e.message}", e))
        }
    }.flowOn(Dispatchers.IO)
}
