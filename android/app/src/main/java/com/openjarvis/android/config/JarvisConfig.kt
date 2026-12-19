package com.openjarvis.android.config

enum class ExecutionMode {
    LOCAL_ONLY,     // Commandes Android, mémoire et outils locaux uniquement (sans LLM embarqué)
    HYBRID,         // Arbitrage intelligent (Local pour commandes directes, xAI Grok via backend pour le reste)
    CLOUD_ONLY,     // Moteur Cloud exclusif xAI Grok (grok-4.7 via backend sécurisé)
    LAN_ONLY        // Serveur Ollama / vLLM local optionnel sur le réseau Wi-Fi privé
}

data class JarvisConfig(
    val executionMode: ExecutionMode = ExecutionMode.HYBRID,
    val localModelPath: String = "",
    val assistanteBackendUrl: String = "",
    val lanLlmServerUrl: String = "",
    val lanServerUrl: String = "",
    val defaultCloudModel: String = "grok-4.7",
    val wakeWordEnabled: Boolean = true,
    val wakeWordPhrase: String = "Hey JARVIS",
    val wakeWordSensitivity: Float = 0.5f,
    val wakeWordThreshold: Float = 0.75f,
    val wakeWordCooldownSec: Float = 2.0f,
    val backgroundListening: Boolean = true,
    val commandTimeoutSec: Int = 7,
    val ttsVoiceProvider: String = "android_native", // "android_native", "deepgram", or "cartesia"
    val maxTurns: Int = 10,
    val ragTopK: Int = 5,
    val lowPowerModeThreshold: Int = 20,
    val hologramEnabled: Boolean = true,
    val overlayEnabled: Boolean = true,
    val hologramTheme: String = "CYBER_CYAN",
    val hologramQuality: String = "HIGH",
    val hologramAutoHide: Boolean = true,
    val hologramAutoHideDelaySec: Int = 4,
    val hapticFeedbackEnabled: Boolean = true,
    val activationSoundEnabled: Boolean = true,
    val memoryEnabled: Boolean = true,
    val themeMode: String = "dark", // "dark", "light", or "system"
    val autoVocalize: Boolean = true
)
