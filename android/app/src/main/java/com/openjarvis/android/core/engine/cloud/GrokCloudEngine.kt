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
import java.util.concurrent.TimeUnit

/**
 * Cloud Engine implementation for xAI Grok Chat Completions API with SSE streaming.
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
            ?: "grok-3"

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    override suspend fun isAvailable(): Boolean {
        return secureVault.getSecret(SecureVault.KEY_GROK).trim().isNotBlank()
    }

    override fun generateStream(
        messages: List<EngineMessage>,
        contextMemory: List<DocumentEntity>,
        tools: List<String>
    ): Flow<StreamChunk> = flow {
        val apiKey = secureVault.getSecret(SecureVault.KEY_GROK).trim()
        if (apiKey.isBlank()) {
            emit(StreamChunk.Error("Clé API xAI Grok manquante dans le coffre sécurisé."))
            return@flow
        }

        val activeModel = modelName
        val url = "https://api.x.ai/v1/chat/completions"

        val msgsArray = JSONArray()

        val systemPrompt = buildString {
            append("Tu es JARVIS, l'intelligence artificielle personnelle et bienveillante de l'utilisateur sur Android. ")
            append("Réponds toujours en t'identifiant comme JARVIS, avec élégance, concision et précision.\n")
            if (contextMemory.isNotEmpty()) {
                append("\n[CONTEXTE MÉMOIRE RÉCUPÉRÉ] :\n")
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
            put("model", activeModel)
            put("messages", msgsArray)
            put("stream", true)
            put("temperature", 0.7)
        }

        val body = requestJson.toString().toRequestBody("application/json".toMediaType())
        val request = Request.Builder()
            .url(url)
            .addHeader("Authorization", "Bearer $apiKey")
            .addHeader("Content-Type", "application/json")
            .post(body)
            .build()

        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    JarvisLogger.e("GrokEngine", "xAI Grok HTTP Error ${response.code}")
                    val errDetail = when (response.code) {
                        401, 403 -> "Clé API xAI Grok invalide ou refusée (HTTP ${response.code})"
                        429 -> "Limite de requêtes ou quota xAI Grok atteint (HTTP 429)"
                        else -> "Erreur xAI Grok: HTTP ${response.code}"
                    }
                    emit(StreamChunk.Error(errDetail))
                    return@flow
                }

                val responseBody = response.body
                if (responseBody == null) {
                    emit(StreamChunk.Error("Réponse vide de l'API xAI Grok."))
                    return@flow
                }

                val reader = BufferedReader(InputStreamReader(responseBody.byteStream()))
                var line: String?
                var totalTokens = 0

                while (reader.readLine().also { line = it } != null) {
                    val currentLine = line ?: continue
                    if (currentLine.startsWith("data: ")) {
                        val dataJson = currentLine.removePrefix("data: ").trim()
                        if (dataJson == "[DONE]" || dataJson.isEmpty()) continue

                        try {
                            val json = JSONObject(dataJson)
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
                emit(StreamChunk.Completed(totalTokens = totalTokens, promptTokens = 0, completionTokens = totalTokens))
            }
        } catch (e: Exception) {
            JarvisLogger.e("GrokEngine", "Connection error to xAI Grok", e)
            emit(StreamChunk.Error("Impossible de contacter xAI Grok: ${e.message}", e))
        }
    }.flowOn(Dispatchers.IO)
}
