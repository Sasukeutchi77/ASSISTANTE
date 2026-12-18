package com.openjarvis.android.core.engine

import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.storage.database.entity.DocumentEntity

data class FallbackExecutionResult(
    val success: Boolean,
    val text: String,
    val providerUsed: ProviderType?,
    val providerUsedName: String,
    val modelUsed: String,
    val fallbackOccurred: Boolean,
    val midStreamFallback: Boolean,
    val triedProviders: List<ProviderType>,
    val totalTokens: Int,
    val errorMessages: List<String> = emptyList()
)

/**
 * Coordinates deterministic multi-tier conversational fallback for Android:
 *   HYBRID:     Grok -> Secondary Cloud (Gemini/OpenAI/Anthropic) -> LAN -> Explicit Offline Notice
 *   CLOUD_ONLY: Grok -> Secondary Cloud -> Explicit Offline Notice
 *   LAN_ONLY:   LAN -> Explicit Offline Notice
 *   LOCAL_ONLY: Local embedded LLM (if present) -> Explicit Honest Local Notice
 *
 * Prevents fallback loops (max 1 attempt per provider), detects mid-stream failures,
 * and avoids text/history duplication.
 */
class ConversationalFallbackEngine(
    private val grokEngine: InferenceEngine?,
    private val secondaryCloudEngines: List<InferenceEngine>,
    private val lanEngine: InferenceEngine?,
    private val localLlmEngine: InferenceEngine? = null
) {
    fun buildCandidateChain(executionMode: ExecutionMode): List<InferenceEngine> {
        return when (executionMode) {
            ExecutionMode.LOCAL_ONLY -> listOfNotNull(localLlmEngine)
            ExecutionMode.LAN_ONLY -> listOfNotNull(lanEngine)
            ExecutionMode.CLOUD_ONLY -> buildList {
                if (grokEngine != null) add(grokEngine)
                addAll(secondaryCloudEngines)
            }
            ExecutionMode.HYBRID -> buildList {
                if (grokEngine != null) add(grokEngine)
                addAll(secondaryCloudEngines)
                if (lanEngine != null) add(lanEngine)
            }
        }
    }

    suspend fun executeWithFallback(
        executionMode: ExecutionMode,
        messages: List<EngineMessage>,
        contextMemory: List<DocumentEntity> = emptyList(),
        tools: List<String> = emptyList(),
        onStreamDelta: ((String) -> Unit)? = null,
        onStreamReset: ((String) -> Unit)? = null
    ): FallbackExecutionResult {
        val candidates = buildCandidateChain(executionMode)

        if (executionMode == ExecutionMode.LOCAL_ONLY && candidates.isEmpty()) {
            val msg = buildExplicitOfflineNotice(executionMode, emptyList())
            return FallbackExecutionResult(
                success = false,
                text = msg,
                providerUsed = null,
                providerUsedName = "LOCAL_ONLY",
                modelUsed = "none",
                fallbackOccurred = false,
                midStreamFallback = false,
                triedProviders = emptyList(),
                totalTokens = 0
            )
        }

        val triedProviders = mutableListOf<ProviderType>()
        val triedSet = mutableSetOf<ProviderType>()
        val errorMessages = mutableListOf<String>()
        var hadPriorPartialOutput = false

        for ((index, engine) in candidates.withIndex()) {
            // Loop guard: never try the same provider type twice
            if (!triedSet.add(engine.providerType)) continue
            triedProviders.add(engine.providerType)

            val available = try {
                engine.isAvailable()
            } catch (_: Exception) {
                false
            }
            if (!available) {
                errorMessages.add("${engine.providerType.name}: indisponible")
                continue
            }

            val attemptBuffer = StringBuilder()
            var attemptError: String? = null
            var attemptTokens = 0
            var resetInvokedForThisAttempt = false

            try {
                engine.generateStream(
                    messages = messages,
                    contextMemory = contextMemory,
                    tools = tools
                ).collect { chunk ->
                    if (attemptError != null) return@collect
                    when (chunk) {
                        is StreamChunk.Reset -> {
                            attemptBuffer.clear()
                            onStreamReset?.invoke(chunk.reason)
                        }
                        is StreamChunk.TextDelta -> {
                            if (chunk.text.isNotEmpty()) {
                                if (hadPriorPartialOutput && !resetInvokedForThisAttempt) {
                                    resetInvokedForThisAttempt = true
                                    onStreamReset?.invoke("Reprise sur ${engine.providerType.name}")
                                }
                                attemptBuffer.append(chunk.text)
                                onStreamDelta?.invoke(chunk.text)
                            }
                        }
                        is StreamChunk.Completed -> {
                            attemptTokens = chunk.totalTokens
                        }
                        is StreamChunk.Error -> {
                            attemptError = chunk.message
                        }
                        is StreamChunk.ToolCallDelta,
                        is StreamChunk.ThinkingStep -> Unit
                    }
                }
            } catch (e: Exception) {
                attemptError = e.message ?: "Erreur d'exécution inattendue"
            }

            if (attemptError == null && attemptBuffer.isNotEmpty()) {
                val finalText = attemptBuffer.toString().trim()
                val fallbackApplied = index > 0 || triedProviders.size > 1
                return FallbackExecutionResult(
                    success = true,
                    text = finalText,
                    providerUsed = engine.providerType,
                    providerUsedName = engine.providerType.name,
                    modelUsed = engine.modelName,
                    fallbackOccurred = fallbackApplied,
                    midStreamFallback = hadPriorPartialOutput,
                    triedProviders = triedProviders.toList(),
                    totalTokens = attemptTokens,
                    errorMessages = errorMessages.toList()
                )
            }

            if (attemptBuffer.isNotEmpty()) {
                hadPriorPartialOutput = true
            }
            errorMessages.add("${engine.providerType.name}: ${attemptError ?: "Réponse vide"}")
        }

        val offlineMsg = buildExplicitOfflineNotice(executionMode, errorMessages)
        return FallbackExecutionResult(
            success = false,
            text = offlineMsg,
            providerUsed = null,
            providerUsedName = "NONE",
            modelUsed = "local_fallback_notice",
            fallbackOccurred = triedProviders.size > 1,
            midStreamFallback = hadPriorPartialOutput,
            triedProviders = triedProviders.toList(),
            totalTokens = 0,
            errorMessages = errorMessages.toList()
        )
    }

    companion object {
        fun buildExplicitOfflineNotice(
            executionMode: ExecutionMode,
            errors: List<String>
        ): String {
            return when (executionMode) {
                ExecutionMode.LOCAL_ONLY ->
                    "Le mode local uniquement est activé. Les commandes Android, rappels et souvenirs locaux fonctionnent hors ligne, mais aucun modèle conversationnel embarqué n'est installé pour le raisonnement libre."
                ExecutionMode.LAN_ONLY ->
                    "Le serveur réseau local configuré est inaccessible ou non défini. Vérifiez l'adresse du serveur local dans les Paramètres."
                ExecutionMode.CLOUD_ONLY ->
                    "Aucun moteur cloud (principal ou secondaire) n'est actuellement opérationnel ou autorisé. Les commandes Android locales restent actives."
                ExecutionMode.HYBRID -> {
                    val hasErrors = errors.isNotEmpty()
                    if (hasErrors) {
                        "Connexion impossible aux moteurs conversationnels distants et au serveur réseau local. Les commandes Android locales restent opérationnelles hors ligne."
                    } else {
                        "Connexion au serveur principal et au serveur réseau local impossible. Les commandes Android locales restent opérationnelles hors ligne ; vérifiez le réseau ou la configuration serveur."
                    }
                }
            }
        }
    }
}
