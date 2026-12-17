package com.openjarvis.android.core.engine.lan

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
 * Inference Engine that connects to an OpenJarvis or Ollama server running locally or over the LAN.
 * Follows the standard OpenAI /v1/chat/completions SSE streaming protocol.
 */
class LanOpenJarvisEngine(
    private val configManager: ConfigManager,
    private val secureVault: SecureVault? = null,
    override val modelName: String = "qwen2.5:7b",
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .build(),
    private val lanUrlOverride: (() -> String)? = null
) : InferenceEngine {

    override val providerType: ProviderType = ProviderType.LAN_OLLAMA

    private val probeClient = client.newBuilder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .build()

    private fun isAllowedTransportUrl(rawUrl: String): Boolean {
        return try {
            val uri = URI(rawUrl)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme == "https") return true
            if (scheme != "http") return false
            host == "localhost" ||
                host == "127.0.0.1" ||
                host == "10.0.2.2" ||
                host.endsWith(".local") ||
                host.startsWith("192.168.") ||
                host.startsWith("10.") ||
                Regex("^172\\.(1[6-9]|2[0-9]|3[0-1])\\.").containsMatchIn(host)
        } catch (_: Exception) {
            false
        }
    }

    override suspend fun isAvailable(): Boolean = kotlinx.coroutines.withContext(Dispatchers.IO) {
        val baseUrl = (lanUrlOverride?.invoke() ?: configManager.getLanLlmServerUrl()).trim().trimEnd('/')
        if (baseUrl.isBlank() || !isAllowedTransportUrl(baseUrl)) return@withContext false
        return@withContext try {
            val req = Request.Builder().url("$baseUrl/health").get().build()
            probeClient.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) return@withContext true
                if (resp.code == 404) {
                    val tagsReq = Request.Builder().url("$baseUrl/api/tags").get().build()
                    probeClient.newCall(tagsReq).execute().use { it.isSuccessful }
                } else {
                    false
                }
            }
        } catch (_: Exception) {
            false
        }
    }

    override fun generateStream(
        messages: List<EngineMessage>,
        contextMemory: List<DocumentEntity>,
        tools: List<String>
    ): Flow<StreamChunk> = flow {
        val baseUrl = (lanUrlOverride?.invoke() ?: configManager.getLanLlmServerUrl()).trim().trimEnd('/')
        if (baseUrl.isBlank()) {
            emit(StreamChunk.Error("Adresse du serveur LLM local (LAN) non configurée."))
            return@flow
        }
        if (!isAllowedTransportUrl(baseUrl)) {
            emit(StreamChunk.Error("Connexion refusée : HTTPS requis pour un serveur distant."))
            return@flow
        }

        val url = "$baseUrl/v1/chat/completions"

        // Build messages array
        val msgsArray = JSONArray()

        // System prompt with memory injection
        val systemPrompt = buildString {
            append("Tu es JARVIS, le moteur IA OpenJarvis orchestré sur mobile Android.\n")
            if (contextMemory.isNotEmpty()) {
                append("\n[MÉMOIRE LOCALE / CONTEXTE FTS5] :\n")
                contextMemory.forEach { doc ->
                    append("- [${doc.source}] ${doc.content}\n")
                }
            }
        }
        msgsArray.put(JSONObject().apply {
            put("role", "system")
            put("content", systemPrompt)
        })

        messages.forEach { m ->
            msgsArray.put(JSONObject().apply {
                put("role", m.role)
                put("content", m.content)
            })
        }

        val requestJson = JSONObject().apply {
            put("model", modelName)
            put("messages", msgsArray)
            put("stream", true)
            put("temperature", 0.7)
        }

        val body = requestJson.toString().toRequestBody("application/json".toMediaType())
        val reqBuilder = Request.Builder()
            .url(url)
            .post(body)
        val serverApiKey = secureVault?.getSecret(SecureVault.KEY_OPENJARVIS_SERVER)?.trim().orEmpty()
        if (serverApiKey.isNotEmpty()) {
            reqBuilder.addHeader("Authorization", "Bearer $serverApiKey")
        }
        val request = reqBuilder.build()

        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    emit(StreamChunk.Error("Erreur serveur LAN: HTTP ${response.code}"))
                    return@flow
                }

                val resBody = response.body
                if (resBody == null) {
                    emit(StreamChunk.Error("Réponse vide du serveur LAN."))
                    return@flow
                }

                val reader = BufferedReader(InputStreamReader(resBody.byteStream()))
                var line: String?
                var totalTokens = 0

                while (reader.readLine().also { line = it } != null) {
                    val currentLine = line ?: continue
                    if (currentLine.startsWith("data: ")) {
                        val data = currentLine.removePrefix("data: ").trim()
                        if (data == "[DONE]") break
                        if (data.isEmpty()) continue

                        try {
                            val json = JSONObject(data)
                            val choices = json.optJSONArray("choices")
                            if (choices != null && choices.length() > 0) {
                                val delta = choices.getJSONObject(0).optJSONObject("delta")
                                val text = delta?.optString("content", "") ?: ""
                                if (text.isNotEmpty()) {
                                    totalTokens += Math.max(1, text.length / 4)
                                    emit(StreamChunk.TextDelta(text))
                                }
                            }
                        } catch (e: Exception) {
                            JarvisLogger.w("LanEngine", "Error parsing chunk: $currentLine", e)
                        }
                    }
                }
                reader.close()
                emit(StreamChunk.Completed(totalTokens = totalTokens, promptTokens = 0, completionTokens = totalTokens))
            }
        } catch (e: Exception) {
            JarvisLogger.e("LanEngine", "Communication failed with LAN OpenJarvis", e)
            emit(StreamChunk.Error("Impossible de joindre le Core OpenJarvis LAN ($baseUrl): ${e.message}", e))
        }
    }.flowOn(Dispatchers.IO)
}
