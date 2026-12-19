package com.openjarvis.android.core.bridge

import android.content.Context
import com.openjarvis.android.JarvisApplication
import com.openjarvis.android.communication.JarvisCommunicationController
import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.config.ExecutionMode
import com.openjarvis.android.core.engine.ConversationalFallbackEngine
import com.openjarvis.android.core.engine.EngineMessage
import com.openjarvis.android.core.engine.InferenceEngine
import com.openjarvis.android.core.engine.cloud.GrokCloudEngine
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
import com.openjarvis.android.storage.database.dao.ConversationDao
import com.openjarvis.android.storage.database.entity.ConversationMessageEntity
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
 * Communication Center, Device Controller, Memory Core, and Inference Engines (xAI Grok via backend + optional OpenJarvis LAN).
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

    // Engines (xAI Grok via ASSISTANTE backend + optional private LAN)
    private val grokEngine = GrokCloudEngine(secureVault, configManager)
    private val lanEngine = LanOpenJarvisEngine(configManager, secureVault)
    private val fallbackOrchestrator = ConversationalFallbackEngine(
        grokEngine = grokEngine,
        lanEngine = lanEngine,
        localLlmEngine = null
    )

    // Persistent encrypted conversation history backed by Room DB
    private val conversationStore = ConversationHistoryStore(
        backend = RoomConversationBackend(database.conversationDao()),
        cipher = VaultConversationCipher(secureVault),
        sessionId = ConversationMessageEntity.DEFAULT_SESSION_ID,
        onWarning = { msg, err ->
            if (err != null) JarvisLogger.w("CoreBridge", "$msg: ${err.message}")
            else JarvisLogger.w("CoreBridge", msg)
        }
    )

    val conversationHistoryFlow: StateFlow<List<EngineMessage>> = conversationStore.historyFlow

    fun initialize() {
        JarvisLogger.i("CoreBridge", "OpenJarvis Android Real Core Bridge initialized with Memory Core, Communication Center, Device Controller & Persistent History.")
        scope.launch {
            try {
                val restored = conversationStore.ensureHydrated()
                JarvisLogger.i("CoreBridge", "Hydrated ${restored.size} persisted conversation messages.")
            } catch (e: Exception) {
                JarvisLogger.w("CoreBridge", "Failed initial conversation hydration: ${e.message}")
            }
        }
    }

    suspend fun clearConversationHistory() {
        conversationStore.clear()
        _lastResponse.value = ""
    }

    /**
     * Entry point for processing user requests from Voice HUD or Chat UI.
     * Implements full real flow:
     * User -> Memory Intent Check -> Communication Intent -> Device Control Intent -> Memory Context Retrieval -> AI Engine -> TTS/UI
     */
    fun processQuery(
        userPrompt: String,
        onStreamDelta: ((String) -> Unit)? = null,
        onStreamReset: ((String) -> Unit)? = null
    ) {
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

                // 6. Execute conversational query:
                //    xAI Grok (via ASSISTANTE backend) -> Optional LAN Server -> Explicit Offline Notice
                val config = configManager.config.value
                val executionMode = config.executionMode

                val promptHistory = try {
                    conversationStore.getPromptMessages(
                        nextUserPrompt = userPrompt,
                        maxMessages = ConversationHistoryStore.DEFAULT_PROMPT_WINDOW
                    )
                } catch (e: Exception) {
                    JarvisLogger.w("CoreBridge", "Unable to load persisted conversation history: ${e.message}")
                    listOf(EngineMessage(role = "user", content = userPrompt))
                }
                val responseBuilder = StringBuilder()

                updateState(AgentState.SPEAKING)

                val fallbackResult = fallbackOrchestrator.executeWithFallback(
                    executionMode = executionMode,
                    messages = promptHistory,
                    contextMemory = contextMemoryDocs,
                    tools = toolRegistry.getAllTools().map { it.name },
                    onStreamReset = { reason ->
                        responseBuilder.clear()
                        _lastResponse.value = ""
                        onStreamReset?.invoke(reason)
                    },
                    onStreamDelta = { delta ->
                        responseBuilder.append(delta)
                        _lastResponse.value = responseBuilder.toString()
                        onStreamDelta?.invoke(delta)
                        JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(delta))
                    }
                )

                if (fallbackResult.success && fallbackResult.text.isNotEmpty()) {
                    _lastResponse.value = fallbackResult.text
                    try {
                        conversationStore.appendTurnPair(
                            userPrompt = userPrompt,
                            assistantResponse = fallbackResult.text,
                            providerUsed = fallbackResult.providerUsedName,
                            modelUsed = fallbackResult.modelUsed
                        )
                    } catch (e: Exception) {
                        JarvisLogger.w("CoreBridge", "Unable to persist conversation turn: ${e.message}")
                    }
                    try {
                        memoryCore.recordTurn(query = userPrompt, response = fallbackResult.text)
                    } catch (e: Exception) {
                        JarvisLogger.w("CoreBridge", "Unable to record turn in memory core: ${e.message}")
                    }
                } else {
                    val notice = fallbackResult.text
                    _lastResponse.value = notice
                    onStreamDelta?.invoke(notice)
                    JarvisEventBus.emit(JarvisEvent.ContentStreamChunk(notice))
                }

                val durationMs = System.currentTimeMillis() - startTime
                try {
                    database.memoryDao().insertTrace(
                        TraceEntity(
                            sessionId = "session_${System.currentTimeMillis()}",
                            prompt = userPrompt,
                            modelUsed = fallbackResult.modelUsed,
                            engineType = "${executionMode.name}:${fallbackResult.providerUsedName}",
                            ttftMs = durationMs,
                            totalTimeMs = durationMs,
                            promptTokens = userPrompt.length / 4,
                            completionTokens = fallbackResult.totalTokens,
                            estimatedJoules = 0.0,
                            success = fallbackResult.success
                        )
                    )
                } catch (e: Exception) {
                    JarvisLogger.w("CoreBridge", "Unable to persist trace telemetry: ${e.message}")
                }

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

    private class RoomConversationBackend(
        private val dao: ConversationDao
    ) : ConversationBackend {
        override suspend fun getRecentAscending(
            sessionId: String,
            limit: Int
        ): List<PersistedConversationRecord> {
            return dao.getRecentMessagesDescending(sessionId, limit)
                .reversed()
                .map { entity ->
                    PersistedConversationRecord(
                        id = entity.id,
                        sessionId = entity.sessionId,
                        role = entity.role,
                        content = entity.content,
                        providerUsed = entity.providerUsed,
                        modelUsed = entity.modelUsed,
                        isEncrypted = entity.isEncrypted,
                        createdAt = entity.createdAt
                    )
                }
        }

        override suspend fun insertAll(records: List<PersistedConversationRecord>) {
            val entities = records.map { rec ->
                ConversationMessageEntity(
                    id = rec.id,
                    sessionId = rec.sessionId,
                    role = rec.role,
                    content = rec.content,
                    providerUsed = rec.providerUsed,
                    modelUsed = rec.modelUsed,
                    isEncrypted = rec.isEncrypted,
                    createdAt = rec.createdAt
                )
            }
            dao.insertMessages(entities)
        }

        override suspend fun trimOld(sessionId: String, keepCount: Int) {
            dao.trimOldMessages(sessionId, keepCount)
        }

        override suspend fun clearSession(sessionId: String) {
            dao.clearSession(sessionId)
        }
    }

    private class VaultConversationCipher(
        private val vault: SecureVault
    ) : ConversationCipher {
        override fun encrypt(plainText: String): String = vault.encrypt(plainText)
        override fun decrypt(cipherText: String): String = vault.decrypt(cipherText)
    }
}
