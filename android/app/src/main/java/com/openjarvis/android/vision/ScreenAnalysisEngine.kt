package com.openjarvis.android.vision

import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.storage.SecureVault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Local-first Screen Analysis Engine.
 * - Default mode analyzes real OCR text and Accessibility nodes strictly on device.
 * - When online AND the user has explicitly enabled allowRemoteAi, forwards sanitized
 *   frame context to the authenticated OpenJarvis backend (/api/screen-vision/analyze).
 * - Always separates observed screen facts from hypotheses and never fabricates content.
 */
class ScreenAnalysisEngine(
    private val configManager: ConfigManager,
    private val secureVault: SecureVault
) {
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    suspend fun analyze(
        query: String,
        mode: ScreenVisionMode,
        packageName: String,
        appTitle: String,
        verdict: ScreenPrivacyVerdict,
        ocrEngineUsed: String,
        imageBase64: String?,
        previousContext: String,
        allowRemoteAi: Boolean,
        isOnline: Boolean
    ): ScreenAnalysisRecord = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val id = "anl_${UUID.randomUUID().toString().take(8)}"

        if (!verdict.allowed) {
            return@withContext ScreenAnalysisRecord(
                id = id,
                timestampMs = now,
                mode = mode,
                packageName = packageName,
                appTitle = appTitle,
                query = query,
                observedFacts = listOf(verdict.reason ?: "Écran bloqué par la politique de confidentialité."),
                hypotheses = emptyList(),
                explanation = verdict.reason ?: "Contenu protégé : aucune image ni donnée n'a été analysée.",
                spokenSummary = "Cet écran est protégé, j'ai suspendu l'analyse.",
                detectedCategory = "protected",
                analysisSource = AnalysisSource.BLOCKED_PRIVACY,
                ocrEngineUsed = "blocked",
                privacyMaskedCategories = verdict.maskedCategories
            )
        }

        if (allowRemoteAi && isOnline) {
            val remote = tryRemoteAnalysis(
                id = id,
                now = now,
                query = query,
                mode = mode,
                packageName = packageName,
                appTitle = appTitle,
                verdict = verdict,
                ocrEngineUsed = ocrEngineUsed,
                imageBase64 = imageBase64,
                previousContext = previousContext
            )
            if (remote.first != null) {
                return@withContext remote.first!!
            }
            return@withContext buildLocalRecord(
                id = id,
                now = now,
                query = query,
                mode = mode,
                packageName = packageName,
                appTitle = appTitle,
                verdict = verdict,
                ocrEngineUsed = ocrEngineUsed,
                remoteUnavailableReason = remote.second ?: "Serveur IA distant inaccessible."
            )
        }

        val reason = when {
            !allowRemoteAi -> "Mode local uniquement activé (autorisez l'IA distante dans Screen Vision pour une analyse multimodale serveur)."
            !isOnline -> "Appareil hors ligne : analyse limitée aux textes OCR et éléments d'accessibilité détectés localement."
            else -> null
        }

        buildLocalRecord(
            id = id,
            now = now,
            query = query,
            mode = mode,
            packageName = packageName,
            appTitle = appTitle,
            verdict = verdict,
            ocrEngineUsed = ocrEngineUsed,
            remoteUnavailableReason = reason
        )
    }

    private fun buildLocalRecord(
        id: String,
        now: Long,
        query: String,
        mode: ScreenVisionMode,
        packageName: String,
        appTitle: String,
        verdict: ScreenPrivacyVerdict,
        ocrEngineUsed: String,
        remoteUnavailableReason: String?
    ): ScreenAnalysisRecord {
        val cleanTitle = appTitle.ifBlank { packageName.ifBlank { "Écran non identifié" } }
        val lines = verdict.sanitizedText.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        val clickable = verdict.sanitizedElements.filter { it.isClickable }.map { it.displayLabel() }.distinct().take(6)
        val editable = verdict.sanitizedElements.filter { it.isEditable }.map { it.displayLabel() }.distinct().take(5)

        val facts = mutableListOf<String>()
        facts.add("Application active : $cleanTitle${if (packageName.isNotBlank()) " ($packageName)" else ""}.")
        if (lines.isNotEmpty()) {
            facts.add("Texte visible extrait (${lines.size} ligne(s) via $ocrEngineUsed) : ${lines.take(5).joinToString(" · ").take(320)}")
        } else {
            facts.add("Aucun texte lisible n'a été extrait sur cette capture.")
        }
        if (clickable.isNotEmpty()) {
            facts.add("Contrôles cliquables repérés : ${clickable.joinToString(", ")}.")
        }
        if (editable.isNotEmpty()) {
            facts.add("Champs modifiables repérés : ${editable.joinToString(", ")}.")
        }

        val lowerText = verdict.sanitizedText.lowercase()
        val category = when {
            packageName.startsWith("com.android.settings") -> "settings"
            listOf("erreur", "error", "échec", "failed", "impossible", "crash").any { lowerText.contains(it) } -> "error"
            editable.size >= 2 -> "form"
            listOf("http", "www.", "chrome", "firefox").any { lowerText.contains(it) || packageName.contains(it) } -> "web"
            listOf("whatsapp", "messaging", "telegram", "messages", "signal").any { packageName.contains(it) } -> "conversation"
            else -> "general"
        }

        val hypotheses = mutableListOf<String>()
        when (category) {
            "error" -> hypotheses.add("Un message d'erreur semble affiché ; vérifiez la ligne exacte extraite avant de relancer l'action.")
            "form" -> hypotheses.add("Cette vue ressemble à un formulaire contenant ${editable.size} champ(s) éditable(s).")
            "settings" -> hypotheses.add("Vous consultez les paramètres système Android.")
            "conversation" -> hypotheses.add("Cette interface correspond probablement à une messagerie.")
        }

        val suggestions = clickable.take(3).map { label ->
            val sensitive = ScreenPrivacyFilter.checkSensitiveAction(
                ScreenInteractionRequest(actionType = "click", target = label)
            ) != null
            SuggestedScreenAction(
                label = "Appuyer sur « $label »",
                actionType = "click",
                target = label,
                sensitive = sensitive
            )
        }

        val explanation = buildString {
            append("Écran observé localement dans $cleanTitle.")
            if (lines.isNotEmpty()) {
                append(" Extraits détectés : « ${lines.take(3).joinToString(" / ").take(240)} ».")
            } else {
                append(" Activez l'accessibilité ou capturez une zone contenant du texte pour plus de détails.")
            }
            if (!remoteUnavailableReason.isNullOrBlank()) {
                append(" $remoteUnavailableReason")
            }
        }

        return ScreenAnalysisRecord(
            id = id,
            timestampMs = now,
            mode = mode,
            packageName = packageName,
            appTitle = cleanTitle,
            query = query,
            observedFacts = facts,
            hypotheses = hypotheses,
            explanation = explanation,
            spokenSummary = "Je vois $cleanTitle avec ${lines.size} ligne(s) de texte visible en mode local.",
            detectedCategory = category,
            analysisSource = AnalysisSource.LOCAL_OFFLINE,
            ocrEngineUsed = ocrEngineUsed,
            modelUsed = null,
            remoteAiUnavailableReason = remoteUnavailableReason,
            suggestedActions = suggestions,
            privacyMaskedCategories = verdict.maskedCategories
        )
    }

    private fun tryRemoteAnalysis(
        id: String,
        now: Long,
        query: String,
        mode: ScreenVisionMode,
        packageName: String,
        appTitle: String,
        verdict: ScreenPrivacyVerdict,
        ocrEngineUsed: String,
        imageBase64: String?,
        previousContext: String
    ): Pair<ScreenAnalysisRecord?, String?> {
        val baseUrl = configManager.config.value.lanServerUrl.trim().trimEnd('/')
        val token = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        if (baseUrl.isEmpty() || token.isEmpty()) {
            return null to "Serveur OpenJarvis ou clé d'authentification non configuré dans les réglages sécurisés."
        }

        return try {
            val nodesArray = JSONArray()
            verdict.sanitizedElements.take(40).forEach { el ->
                nodesArray.put(
                    JSONObject().apply {
                        put("id", el.id)
                        put("className", el.className)
                        put("text", el.text ?: "")
                        put("contentDescription", el.contentDescription ?: "")
                        put("resourceId", el.resourceId ?: "")
                        put("isClickable", el.isClickable)
                        put("isEditable", el.isEditable)
                        put("isScrollable", el.isScrollable)
                        put("isPassword", el.isPassword)
                    }
                )
            }

            val payload = JSONObject().apply {
                put("query", query)
                put("mode", mode.wireValue)
                put("allowRemoteAi", true)
                put("previousContext", previousContext)
                put("frame", JSONObject().apply {
                    put("packageName", packageName)
                    put("appTitle", appTitle)
                    put("ocrText", verdict.sanitizedText.take(4000))
                    put("ocrEngineUsed", ocrEngineUsed)
                    put("uiHierarchy", nodesArray)
                    if (!imageBase64.isNullOrBlank()) {
                        put("imageBase64", imageBase64)
                    }
                })
            }

            val request = Request.Builder()
                .url("$baseUrl/api/screen-vision/analyze")
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    return null to "Analyse distante refusée (HTTP ${response.code})."
                }
                val bodyStr = response.body?.string().orEmpty()
                val root = JSONObject(bodyStr)
                val analysis = root.optJSONObject("analysis") ?: return null to "Réponse serveur invalide."

                val facts = jsonArrayToStrings(analysis.optJSONArray("observedFacts"))
                val hypotheses = jsonArrayToStrings(analysis.optJSONArray("hypotheses"))
                val suggested = mutableListOf<SuggestedScreenAction>()
                val sugArr = analysis.optJSONArray("suggestedActions")
                if (sugArr != null) {
                    for (i in 0 until sugArr.length()) {
                        val item = sugArr.optJSONObject(i) ?: continue
                        suggested.add(
                            SuggestedScreenAction(
                                label = item.optString("label", "Action"),
                                actionType = item.optString("actionType", "click"),
                                target = item.optString("target").ifBlank { null },
                                sensitive = item.optBoolean("sensitive", false)
                            )
                        )
                    }
                }

                val source = when (analysis.optString("analysisSource")) {
                    "remote_ai" -> AnalysisSource.REMOTE_AI
                    "blocked_privacy" -> AnalysisSource.BLOCKED_PRIVACY
                    else -> AnalysisSource.LOCAL_OFFLINE
                }

                ScreenAnalysisRecord(
                    id = analysis.optString("id", id),
                    timestampMs = now,
                    mode = mode,
                    packageName = packageName,
                    appTitle = appTitle.ifBlank { packageName },
                    query = query,
                    observedFacts = facts,
                    hypotheses = hypotheses,
                    explanation = analysis.optString("explanation", ""),
                    spokenSummary = analysis.optString("spokenSummary", ""),
                    detectedCategory = analysis.optString("detectedCategory", "general"),
                    analysisSource = source,
                    ocrEngineUsed = ocrEngineUsed,
                    modelUsed = analysis.optString("modelUsed").ifBlank { null },
                    remoteAiUnavailableReason = analysis.optString("remoteAiError").ifBlank { null },
                    suggestedActions = suggested,
                    privacyMaskedCategories = verdict.maskedCategories
                ) to null
            }
        } catch (e: Exception) {
            JarvisLogger.w("ScreenAnalysisEngine", "Remote analysis failed: ${e.message}")
            null to "Connexion au serveur IA impossible : ${e.message}"
        }
    }

    private fun jsonArrayToStrings(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val list = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i).trim()
            if (s.isNotEmpty()) list.add(s)
        }
        return list
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
