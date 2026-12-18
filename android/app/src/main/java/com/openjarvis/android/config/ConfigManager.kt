package com.openjarvis.android.config

import android.content.Context
import android.content.SharedPreferences
import com.openjarvis.android.logging.JarvisLogger
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class ConfigManager(context: Context) {

    private val prefs: SharedPreferences = context.getSharedPreferences("openjarvis_config", Context.MODE_PRIVATE)

    private val _config = MutableStateFlow(loadConfig())
    val config: StateFlow<JarvisConfig> = _config.asStateFlow()

    private fun loadConfig(): JarvisConfig {
        val modeStr = prefs.getString("execution_mode", ExecutionMode.HYBRID.name) ?: ExecutionMode.HYBRID.name
        val mode = try { ExecutionMode.valueOf(modeStr) } catch (e: Exception) { ExecutionMode.HYBRID }

        val legacyLan = if (prefs.contains("lan_server_url")) {
            (prefs.getString("lan_server_url", "") ?: "").trim()
        } else {
            ""
        }

        val storedBackend = prefs.getString("assistante_backend_url", null)?.trim()
        val assistanteBackendUrl = when {
            storedBackend != null -> storedBackend
            legacyLan.isNotBlank() && !legacyLan.contains(":11434") -> legacyLan
            else -> ""
        }

        val storedLanLlm = prefs.getString("lan_llm_server_url", null)?.trim()
        val lanLlmServerUrl = when {
            storedLanLlm != null -> storedLanLlm
            legacyLan.isNotBlank() && (legacyLan.contains(":11434") || legacyLan != assistanteBackendUrl) -> legacyLan
            else -> ""
        }

        return JarvisConfig(
            executionMode = mode,
            localModelPath = prefs.getString("local_model_path", "") ?: "",
            assistanteBackendUrl = assistanteBackendUrl,
            lanLlmServerUrl = lanLlmServerUrl,
            lanServerUrl = lanLlmServerUrl,
            defaultCloudModel = prefs.getString("default_cloud_model", "grok-4.7") ?: "grok-4.7",
            wakeWordEnabled = prefs.getBoolean("wake_word_enabled", true),
            wakeWordPhrase = prefs.getString("wake_word_phrase", "Hey JARVIS") ?: "Hey JARVIS",
            wakeWordSensitivity = prefs.getFloat("wake_word_sensitivity", 0.5f),
            wakeWordThreshold = prefs.getFloat("wake_word_threshold", 0.75f),
            wakeWordCooldownSec = prefs.getFloat("wake_word_cooldown_sec", 2.0f),
            backgroundListening = prefs.getBoolean("background_listening", true),
            commandTimeoutSec = prefs.getInt("command_timeout_sec", 7),
            ttsVoiceProvider = prefs.getString("tts_voice_provider", "android_native") ?: "android_native",
            maxTurns = prefs.getInt("max_turns", 10),
            ragTopK = prefs.getInt("rag_top_k", 5),
            memoryEnabled = prefs.getBoolean("memory_enabled", true),
            themeMode = prefs.getString("theme_mode", "dark") ?: "dark",
            autoVocalize = prefs.getBoolean("auto_vocalize", true)
        )
    }

    fun updateConfig(newConfig: JarvisConfig) {
        val cleanBackend = newConfig.assistanteBackendUrl.trim().trimEnd('/')
        val cleanLanLlm = newConfig.lanLlmServerUrl.ifBlank { newConfig.lanServerUrl }.trim().trimEnd('/')
        val normalizedConfig = newConfig.copy(
            assistanteBackendUrl = cleanBackend,
            lanLlmServerUrl = cleanLanLlm,
            lanServerUrl = cleanLanLlm
        )

        prefs.edit()
            .putString("execution_mode", normalizedConfig.executionMode.name)
            .putString("local_model_path", normalizedConfig.localModelPath)
            .putString("assistante_backend_url", normalizedConfig.assistanteBackendUrl)
            .putString("lan_llm_server_url", normalizedConfig.lanLlmServerUrl)
            .putString("lan_server_url", normalizedConfig.lanLlmServerUrl)
            .putString("default_cloud_model", normalizedConfig.defaultCloudModel)
            .putBoolean("wake_word_enabled", normalizedConfig.wakeWordEnabled)
            .putString("wake_word_phrase", normalizedConfig.wakeWordPhrase)
            .putFloat("wake_word_sensitivity", normalizedConfig.wakeWordSensitivity)
            .putFloat("wake_word_threshold", normalizedConfig.wakeWordThreshold)
            .putFloat("wake_word_cooldown_sec", normalizedConfig.wakeWordCooldownSec)
            .putBoolean("background_listening", normalizedConfig.backgroundListening)
            .putInt("command_timeout_sec", normalizedConfig.commandTimeoutSec)
            .putString("tts_voice_provider", normalizedConfig.ttsVoiceProvider)
            .putInt("max_turns", normalizedConfig.maxTurns)
            .putInt("rag_top_k", normalizedConfig.ragTopK)
            .putBoolean("memory_enabled", normalizedConfig.memoryEnabled)
            .putString("theme_mode", normalizedConfig.themeMode)
            .putBoolean("auto_vocalize", normalizedConfig.autoVocalize)
            .apply()

        _config.value = normalizedConfig
        JarvisLogger.i("ConfigManager", "Configuration updated: mode=${normalizedConfig.executionMode}")
    }

    fun getAssistanteBackendUrl(): String {
        return _config.value.assistanteBackendUrl
    }

    fun getLanLlmServerUrl(): String {
        return _config.value.lanLlmServerUrl
    }

    fun getLanServerUrl(): String {
        return _config.value.lanLlmServerUrl
    }
}
