package com.openjarvis.android.vision

import android.graphics.Bitmap

/**
 * Operating modes for the Real-Time Screen Vision subsystem.
 * Capture always requires explicit user consent via MediaProjection or Accessibility.
 */
enum class ScreenVisionMode(val wireValue: String, val label: String) {
    MANUAL("manual", "Manual Vision"),
    CONTINUOUS("continuous", "Continuous Vision"),
    SMART("smart", "Smart Vision");

    companion object {
        fun fromWire(value: String?): ScreenVisionMode =
            entries.firstOrNull { it.wireValue.equals(value, ignoreCase = true) } ?: MANUAL
    }
}

enum class ScreenVisionStatus(val wireValue: String) {
    IDLE("idle"),
    AWAITING_PERMISSION("awaiting_permission"),
    ACTIVE("active"),
    PAUSED("paused"),
    ANALYZING("analyzing"),
    BLOCKED_PRIVACY("blocked_privacy"),
    ERROR("error")
}

enum class SmartVisionEventType(val wireValue: String, val label: String) {
    APP_CHANGED("app_changed", "Changement d'application"),
    ERROR_DETECTED("error_detected", "Message d'erreur détecté"),
    PAGE_CHANGED("page_changed", "Nouvelle page affichée"),
    FORM_OPENED("form_opened", "Formulaire détecté"),
    SETTINGS_OPENED("settings_opened", "Paramètres Android ouverts"),
    UI_DIFFICULTY("ui_difficulty", "Blocage ou dialogue détecté")
}

enum class AnalysisSource(val wireValue: String) {
    LOCAL_OFFLINE("local_only"),
    REMOTE_AI("remote_ai"),
    BLOCKED_PRIVACY("blocked_privacy")
}

data class ScreenVisionConfig(
    val mode: ScreenVisionMode = ScreenVisionMode.MANUAL,
    val intervalMs: Long = 4000L,
    val maxWidthPx: Int = 720,
    val jpegQuality: Int = 68,
    val changeThreshold: Float = 0.08f,
    /** Local-first default: never send screen data to remote AI without explicit opt-in. */
    val allowRemoteAi: Boolean = false,
    val showPreview: Boolean = true
) {
    fun clamped(): ScreenVisionConfig = copy(
        intervalMs = intervalMs.coerceIn(2000L, 30_000L),
        maxWidthPx = maxWidthPx.coerceIn(480, 1280),
        jpegQuality = jpegQuality.coerceIn(40, 88),
        changeThreshold = changeThreshold.coerceIn(0.02f, 0.50f)
    )
}

data class UiBounds(
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int
) {
    val centerX: Int get() = (left + right) / 2
    val centerY: Int get() = (top + bottom) / 2
}

data class UiElementSnapshot(
    val id: String,
    val className: String,
    val resourceId: String? = null,
    val text: String? = null,
    val contentDescription: String? = null,
    val isClickable: Boolean = false,
    val isEditable: Boolean = false,
    val isScrollable: Boolean = false,
    val isCheckable: Boolean = false,
    val isChecked: Boolean = false,
    val isPassword: Boolean = false,
    val bounds: UiBounds? = null
) {
    fun displayLabel(): String =
        when {
            isPassword -> "[MASQUÉ]"
            !text.isNullOrBlank() -> text
            !contentDescription.isNullOrBlank() -> contentDescription
            else -> resourceId?.substringAfterLast('/') ?: className.substringAfterLast('.')
        }
}

data class AccessibilitySnapshot(
    val packageName: String = "",
    val appTitle: String = "",
    val combinedText: String = "",
    val elements: List<UiElementSnapshot> = emptyList(),
    val containsPasswordField: Boolean = false,
    val isFlagSecureSuspected: Boolean = false,
    val timestampMs: Long = System.currentTimeMillis()
)

data class OcrExtractionResult(
    val text: String,
    val ocrEngineUsed: String,
    val linesCount: Int
)

data class ScreenPrivacyVerdict(
    val allowed: Boolean,
    val riskLevel: String,
    val reason: String? = null,
    val blockedPackage: String? = null,
    val maskedCategories: List<String> = emptyList(),
    val sanitizedText: String = "",
    val sanitizedElements: List<UiElementSnapshot> = emptyList()
)

data class SmartVisionEvent(
    val id: String,
    val type: SmartVisionEventType,
    val packageName: String,
    val appTitle: String,
    val title: String,
    val suggestion: String,
    val timestampMs: Long = System.currentTimeMillis()
)

data class SuggestedScreenAction(
    val label: String,
    val actionType: String,
    val target: String? = null,
    val sensitive: Boolean = false
)

data class ScreenAnalysisRecord(
    val id: String,
    val timestampMs: Long,
    val mode: ScreenVisionMode,
    val packageName: String,
    val appTitle: String,
    val query: String,
    val observedFacts: List<String>,
    val hypotheses: List<String>,
    val explanation: String,
    val spokenSummary: String,
    val detectedCategory: String,
    val analysisSource: AnalysisSource,
    val ocrEngineUsed: String,
    val modelUsed: String? = null,
    val remoteAiUnavailableReason: String? = null,
    val suggestedActions: List<SuggestedScreenAction> = emptyList(),
    val privacyMaskedCategories: List<String> = emptyList()
)

data class ScreenFrameMetadata(
    val width: Int = 0,
    val height: Int = 0,
    val orientation: String = "portrait",
    val capturedAtMs: Long = 0L,
    val diffRatio: Float = 0f,
    val isFlagSecure: Boolean = false
)

data class ScreenInteractionRequest(
    val actionType: String, // click, scroll, back, home, recents, open_app, select_option, fill_field, navigate
    val target: String? = null,
    val textValue: String? = null,
    val direction: String? = null,
    val x: Float? = null,
    val y: Float? = null,
    val userConfirmedSensitive: Boolean = false
)

data class ScreenInteractionResult(
    val status: String, // executed | failed | unsupported | confirmation_required
    val message: String,
    val requiresConfirmation: Boolean = false,
    val sensitiveReason: String? = null
)

data class ScreenPermissionSnapshot(
    val hasMediaProjectionConsent: Boolean = false,
    val isAccessibilityEnabled: Boolean = false,
    val hasNotificationPermission: Boolean = true,
    val lastDenialMessage: String? = null
)

data class ScreenVisionUiState(
    val status: ScreenVisionStatus = ScreenVisionStatus.IDLE,
    val config: ScreenVisionConfig = ScreenVisionConfig(),
    val permissions: ScreenPermissionSnapshot = ScreenPermissionSnapshot(),
    val activePackage: String = "",
    val activeAppTitle: String = "",
    val frameMetadata: ScreenFrameMetadata = ScreenFrameMetadata(),
    /** Held strictly in volatile RAM while session is authorized and showPreview == true. */
    val previewBitmap: Bitmap? = null,
    val lastOcrText: String = "",
    val visibleElementsCount: Int = 0,
    val framesProcessed: Int = 0,
    val framesSkippedUnchanged: Int = 0,
    val isOnline: Boolean = true,
    val lastPrivacyBlockReason: String? = null,
    val lastError: String? = null,
    val latestAnalysis: ScreenAnalysisRecord? = null,
    val smartEvents: List<SmartVisionEvent> = emptyList(),
    val history: List<ScreenAnalysisRecord> = emptyList()
)
