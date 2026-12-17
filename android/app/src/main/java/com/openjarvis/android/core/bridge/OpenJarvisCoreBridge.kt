package com.openjarvis.android.core.bridge

import android.content.Context
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.communication.JarvisCommunicationController
import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.core.engine.EngineMessage
import com.openjarvis.android.core.engine.InferenceEngine
import com.openjarvis.android.core.engine.StreamChunk
import com.openjarvis.android.core.engine.cloud.AnthropicCloudEngine
import com.openjarvis.android.core.engine.cloud.GeminiCloudEngine
import com.openjarvis.android.core.engine.cloud.GrokCloudEngine
import com.openjarvis.android.core.engine.cloud.OpenAICloudEngine
import com.openjarvis.android.core.engine.lan.LanOpenJarvisEngine
import com.openjarvis.android.core.events.AgentState
import com.openjarvis.android.core.events.JarvisEvent
import com.openjarvis.android.core.events.JarvisEventBus
import com.openjarvis.android.core.tools.ToolRegistry
import com.openjarvis.android.device.JarvisDeviceController
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.memory.JarvisMemoryCore
import com.openjarvis.android.storage.SecureVault
import com.openjarvis.android.storage.database.JarvisDatabase
import com.openjarvis.android.storage.database.entity.DocumentEntity
import com.openjarvis.android.storage.database.entity.TraceEntity
import com.openjarvis.android.storage.memory.PersonalMemoryManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Real Core Bridge coordinating Android OS, Voice/Chat UI, Room FTS5 Memory, Native Tools,
 * Communication Center, Device Controller, Memory Core, and Inference Engines (Gemini Cloud + OpenJarvis LAN/Local).
 */
class OpenJarvisCoreBridge(
    private val context: Context,
    private val configManager: ConfigManager,
    private val secureVault: SecureVault,
    private val database: JarvisDatabase,
    private val memoryManager: PersonalMemoryManager
) {
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val _agentState = MutableStateFlow(AgentState.IDLE)
    val agentState: StateFlow<AgentState> = _agentState.asStateFlow()

    private val _lastResponse = MutableStateFlow("")
    val lastResponse: StateFlow<String> = _lastResponse.asStateFlow()

    // Native Tool Registry, Device Controller, Communication Controller & Memory Core
    private val toolRegistry = ToolRegistry(context)
    val deviceController = JarvisDeviceController(context)
    val communicationController = JarvisCommunicationController(context)
    val memoryCore = JarvisMemoryCore(context, secureVault)

    // Engines
    private val grokEngine = GrokCloudEngine(secureVault, configManager)
    private val geminiEngine = GeminiCloudEngine(secureVault)
    private val openAiEngine = OpenAICloudEngine(secureVault)
    private val anthropicEngine = AnthropicCloudEngine(secureVault)
    private val lanEngine = LanOpenJarvisEngine(configManager, secureVault)

    // Conversation history kept in memory for contextual turns
    private val conversationHistory = mutableListOf<EngineMessage>()

    fun initialize() {
        JarvisLogger.i("CoreBridge", "OpenJarvis Android Real Core Bridge initialized with Memory Core (Step 6), Communication Center & Device Controller.")
    }

    /**
     * Entry point for processing user requests from Voice HUD or Chat UI.
     * Implements full real flow:
     * User -> Memory Intent Check -> Communication Intent -> Device Control Intent -> Memory Context Retrieval -> AI Engine -> TTS/UI
     */
    fun processQuery(userPrompt: String, onStreamDelta: ((String) -> Unit)? = null) {
        if (userPrompt.isBlank()) return

        scope.launch {
            val startTime = System.currentTimeMillis()
            updateState(AgentState.THINKING)
            JarvisEventBus.emit(JarvisEvent.UserSpeechRecognized(userPrompt, true))

            try {
                // 1. Process explicit Memory Core Commands (Remember, Forget, Search Memory, Explain, Status, Clear)
                val memoryResult = memoryCore.processMemoryCommand(userPrompt)
                if (memoryResult != null) {
                    val durationMs = System.currentTimeMillis() - startTime
                    val responseText = memoryResult.spokenMessage

                    updateState(AgentState.SPEAKING)
                    _lastResponse.value = responseText
                    onStreamDelta?.invoke(responseText)
                    JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(responseText))

                    database.memoryDao().insertTrace(
                        TraceEntity(
                            sessionId = "memory_act_${System.currentTimeMillis()}",
                            prompt = userPrompt,
                            modelUsed = "JarvisMemoryCore-${memoryResult.actionType}",
                            engineType = "MEMORY_CORE",
                            ttftMs = durationMs,
                            totalTimeMs = durationMs,
                            promptTokens = 0,
                            completionTokens = 0,
                            estimatedJoules = 0.0,
                            success = memoryResult.isSuccess
                        )
                    )
                    updateState(AgentState.IDLE)
                    return@launch
                }

                // 2. Process deterministic Communication Intent (SMS, Notifications, Contacts, In-line Replies)
                val commResult = communicationController.processCommand(userPrompt)
                if (commResult != null) {
                    val durationMs = System.currentTimeMillis() - startTime
                    val responseText = commResult.spokenMessage

                    val contactName = (commResult.details["sender"]
                        ?: commResult.details["targetSender"]
                        ?: commResult.details["recipient"]
                        ?: commResult.details["name"]) as? String

                    memoryCore.recordTurn(
                        query = userPrompt,
                        response = responseText,
                        contact = contactName,
                        intent = commResult.actionType.name
                    )

                    updateState(AgentState.SPEAKING)
                    _lastResponse.value = responseText
                    onStreamDelta?.invoke(responseText)
                    JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(responseText))

                    database.memoryDao().insertTrace(
                        TraceEntity(
                            sessionId = "comm_act_${System.currentTimeMillis()}",
                            prompt = userPrompt,
                            modelUsed = "JarvisCommunicationController-${commResult.actionType}",
                            engineType = "COMMUNICATION_CENTER",
                            ttftMs = durationMs,
                            totalTimeMs = durationMs,
                            promptTokens = 0,
                            completionTokens = 0,
                            estimatedJoules = 0.0,
                            success = commResult.isSuccess
                        )
                    )
                    updateState(AgentState.IDLE)
                    return@launch
                }

                // 3. Process deterministic Android System / Device / Hardware Control
                val deviceResult = deviceController.processCommand(userPrompt)
                if (deviceResult != null) {
                    val durationMs = System.currentTimeMillis() - startTime
                    val responseText = deviceResult.spokenMessage

                    memoryCore.recordTurn(
                        query = userPrompt,
                        response = responseText,
                        app = deviceResult.details["packageName"] as? String,
                        intent = deviceResult.actionType.name
                    )

                    updateState(AgentState.SPEAKING)
                    _lastResponse.value = responseText
                    onStreamDelta?.invoke(responseText)
                    JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(responseText))

                    database.memoryDao().insertTrace(
                        TraceEntity(
                            sessionId = "device_act_${System.currentTimeMillis()}",
                            prompt = userPrompt,
                            modelUsed = "JarvisDeviceController-${deviceResult.actionType}",
                            engineType = "ON_DEVICE_CONTROL",
                            ttftMs = durationMs,
                            totalTimeMs = durationMs,
                            promptTokens = 0,
                            completionTokens = 0,
                            estimatedJoules = 0.0,
                            success = deviceResult.isSuccess
                        )
                    )
                    updateState(AgentState.IDLE)
                    return@launch
                }

                // 3.5. Process Automation Engine Commands (Reminders, Timers, Alarms, Routines, Automations)
                val autoRouter = JarvisApplication.instance.automationCommandRouter
                val autoResult = autoRouter.handleCommand(userPrompt)
                if (autoResult.handled) {
                    val durationMs = System.currentTimeMillis() - startTime
                    val responseText = autoResult.responseText ?: "Automatisation traitée."

                    memoryCore.recordTurn(
                        query = userPrompt,
                        response = responseText,
                        intent = "AUTOMATION_ENGINE"
                    )

                    updateState(AgentState.SPEAKING)
                    _lastResponse.value = responseText
                    onStreamDelta?.invoke(responseText)
                    JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(responseText))

                    database.memoryDao().insertTrace(
                        TraceEntity(
                            sessionId = "auto_act_${System.currentTimeMillis()}",
                            prompt = userPrompt,
                            modelUsed = "JarvisAutomationEngine",
                            engineType = "AUTOMATION_ENGINE",
                            ttftMs = durationMs,
                            totalTimeMs = durationMs,
                            promptTokens = 0,
                            completionTokens = 0,
                            estimatedJoules = 0.0,
                            success = true
                        )
                    )
                    updateState(AgentState.IDLE)
                    return@launch
                }

                val promptLower = userPrompt.lowercase().trim()

                // 4. Quick deterministic native tool triggers (e.g. system info, battery, time)
                if (promptLower.contains("batterie") || promptLower.contains("battery")) {
                    executeNativeToolDirect("get_battery_status", startTime, onStreamDelta)
                    return@launch
                } else if (promptLower.contains("système") || promptLower.contains("appareil") || promptLower.contains("hardware")) {
                    executeNativeToolDirect("get_system_info", startTime, onStreamDelta)
                    return@launch
                }

                // 5. Build dynamic Memory & User Profile Context block
                val memoryContextString = memoryCore.buildPromptContext(userPrompt)
                val contextMemoryDocs = if (memoryContextString.isNotBlank()) {
                    listOf(
                        DocumentEntity(
                            id = "ctx_mem_${System.currentTimeMillis()}",
                            source = "JARVIS_MEMORY_CORE",
                            content = memoryContextString,
                            importanceScore = 1.0f
                        )
                    )
                } else {
                    emptyList()
                }

                // 6. Select appropriate Engine based on ExecutionMode and real verified Provider Availability
                val config = configManager.config.value
                val executionMode = config.executionMode
                val grokReady = if (executionMode == ExecutionMode.CLOUD_ONLY || executionMode == ExecutionMode.HYBRID) {
                    grokEngine.isAvailable()
                } else false
                val lanReady = if (executionMode == ExecutionMode.LAN_ONLY || executionMode == ExecutionMode.HYBRID) {
                    lanEngine.isAvailable()
                } else false

                val secondaryCloudEngine: InferenceEngine? = when {
                    geminiEngine.isAvailable() -> geminiEngine
                    openAiEngine.isAvailable() -> openAiEngine
                    anthropicEngine.isAvailable() -> anthropicEngine
                    else -> null
                }

                val selectedEngine: InferenceEngine? = when (executionMode) {
                    ExecutionMode.LOCAL_ONLY -> null
                    ExecutionMode.LAN_ONLY -> if (lanReady) lanEngine else null
                    ExecutionMode.CLOUD_ONLY -> when {
                        grokReady -> grokEngine
                        else -> secondaryCloudEngine
                    }
                    ExecutionMode.HYBRID -> when {
                        grokReady -> grokEngine
                        lanReady -> lanEngine
                        secondaryCloudEngine != null -> secondaryCloudEngine
                        else -> null
                    }
                }

                if (selectedEngine == null) {
                    val offlineReply = when (executionMode) {
                        ExecutionMode.LOCAL_ONLY ->
                            "Le mode local uniquement est activé. Les commandes Android, rappels et souvenirs locaux fonctionnent hors ligne, mais le raisonnement conversationnel libre nécessite le mode Hybride, En ligne ou un serveur réseau local configuré."
                        ExecutionMode.LAN_ONLY ->
                            "Le serveur réseau local configuré est inaccessible ou non défini. Vérifiez l'adresse du serveur local dans les Paramètres."
                        ExecutionMode.CLOUD_ONLY ->
                            "Le serveur principal est actuellement hors ligne ou non configuré. Vérifiez votre connexion Internet, l'adresse du serveur principal et la clé d'accès dans les Paramètres."
                        ExecutionMode.HYBRID ->
                            "Connexion au serveur principal et au serveur réseau local impossible. Les commandes Android locales restent opérationnelles hors ligne ; vérifiez le réseau ou la configuration serveur pour les questions complexes."
                    }
                    updateState(AgentState.SPEAKING)
                    _lastResponse.value = offlineReply
                    onStreamDelta?.invoke(offlineReply)
                    JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(offlineReply))
                    val durationMs = System.currentTimeMillis() - startTime
                    database.memoryDao().insertTrace(
                        TraceEntity(
                            sessionId = "offline_${System.currentTimeMillis()}",
                            prompt = userPrompt,
                            modelUsed = "local_fallback_notice",
                            engineType = executionMode.name,
                            ttftMs = durationMs,
                            totalTimeMs = durationMs,
                            promptTokens = userPrompt.length / 4,
                            completionTokens = 0,
                            estimatedJoules = 0.0,
                            success = false
                        )
                    )
                    updateState(AgentState.IDLE)
                    return@launch
                }

                // Append user message to active conversation session
                conversationHistory.add(EngineMessage(role = "user", content = userPrompt))
                if (conversationHistory.size > 10) {
                    conversationHistory.removeAt(0)
                }

                val responseBuilder = StringBuilder()
                var hasError = false
                var totalTokensUsed = 0

                updateState(AgentState.SPEAKING)

                selectedEngine.generateStream(
                    messages = conversationHistory,
                    contextMemory = contextMemoryDocs,
                    tools = toolRegistry.getAllTools().map { it.name }
                ).collect { chunk ->
                    when (chunk) {
                        is StreamChunk.TextDelta -> {
                            responseBuilder.append(chunk.text)
                            _lastResponse.value = responseBuilder.toString()
                            onStreamDelta?.invoke(chunk.text)
                            JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(chunk.text))
                        }
                        is StreamChunk.Completed -> {
                            totalTokensUsed = chunk.totalTokens
                        }
                        is StreamChunk.Error -> {
                            hasError = true
                            JarvisLogger.w("CoreBridge", "Inference error: ${chunk.message}")
                            val fallback = "Désolé, le service distant est momentanément indisponible (${chunk.message}). Les commandes Android locales restent actives."
                            responseBuilder.append(fallback)
                            _lastResponse.value = fallback
                            onStreamDelta?.invoke(fallback)
                            JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(fallback))
                        }
                        else -> Unit
                    }
                }

                val finalResponse = responseBuilder.toString()
                if (!hasError && finalResponse.isNotEmpty()) {
                    conversationHistory.add(EngineMessage(role = "assistant", content = finalResponse))
                    // Record in Memory Core tiers
                    memoryCore.recordTurn(query = userPrompt, response = finalResponse)
                }

                val durationMs = System.currentTimeMillis() - startTime
                database.memoryDao().insertTrace(
                    TraceEntity(
                        sessionId = "session_${System.currentTimeMillis()}",
                        prompt = userPrompt,
                        modelUsed = selectedEngine.modelName,
                        engineType = executionMode.name,
                        ttftMs = durationMs,
                        totalTimeMs = durationMs,
                        promptTokens = userPrompt.length / 4,
                        completionTokens = totalTokensUsed,
                        estimatedJoules = 0.0,
                        success = !hasError
                    )
                )

            } catch (e: Exception) {
                JarvisLogger.e("CoreBridge", "Error in processQuery", e)
                val err = "Une erreur système inattendue est survenue : ${e.message}"
                _lastResponse.value = err
                onStreamDelta?.invoke(err)
            } finally {
                updateState(AgentState.IDLE)
            }
        }
    }

    private suspend fun executeNativeToolDirect(
        toolName: String,
        startTime: Long,
        onStreamDelta: ((String) -> Unit)?
    ) {
        updateState(AgentState.EXECUTING_TOOL)
        JarvisEventBus.emit(JarvisEvent.ToolExecutionEvent(toolName, "EXECUTING"))

        val result = toolRegistry.executeTool(toolName, "{}")
        val textResponse = if (result.success) {
            "Rapport d'exécution de l'outil matériel [$toolName] :\n${result.output}"
        } else {
            "Échec de l'outil $toolName : ${result.error}"
        }

        _lastResponse.value = textResponse
        onStreamDelta?.invoke(textResponse)
        JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(textResponse))

        val durationMs = System.currentTimeMillis() - startTime
        database.memoryDao().insertTrace(
            TraceEntity(
                sessionId = "tool_session_${System.currentTimeMillis()}",
                prompt = "Tool Direct: $toolName",
                modelUsed = "Android-Native-Tool",
                engineType = "ON_DEVICE_NATIVE",
                ttftMs = durationMs,
                totalTimeMs = durationMs,
                promptTokens = 0,
                completionTokens = 0,
                estimatedJoules = 0.0,
                success = result.success
            )
        )
        updateState(AgentState.IDLE)
    }

    private fun updateState(newState: AgentState) {
        _agentState.value = newState
        JarvisEventBus.emit(JarvisEvent.AgentStateChanged(newState))
    }
}
