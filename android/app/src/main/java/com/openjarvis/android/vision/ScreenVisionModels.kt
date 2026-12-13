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

/**
 * Controlled lifecycle state machine for Android screen capture sessions:
 * IDLE -> STARTING -> ACTIVE <-> PAUSED -> STOPPING -> STOPPED
 * Rejects concurrent duplicate starts and prevents interrupted sessions from emitting frames.
 */
enum class CaptureLifecycleState(val wireValue: String) {
    IDLE("idle"),
    STARTING("starting"),
    ACTIVE("active"),
    PAUSED("paused"),
    STOPPING("stopping"),
    STOPPED("stopped")
}

class CaptureLifecycleMachine(
    initialState: CaptureLifecycleState = CaptureLifecycleState.IDLE
) {
    private val lock = Any()

    @Volatile
    private var state: CaptureLifecycleState = initialState

    @Volatile
    private var generation: Long = 0L

    @Volatile
    private var lastReason: String? = null

    val currentState: CaptureLifecycleState
        get() = state

    val sessionGeneration: Long
        get() = generation

    val transitionReason: String?
        get() = lastReason

    fun canCaptureFrames(): Boolean = state == CaptureLifecycleState.ACTIVE

    fun isSessionBusy(): Boolean = synchronized(lock) {
        state == CaptureLifecycleState.STARTING ||
            state == CaptureLifecycleState.ACTIVE ||
            state == CaptureLifecycleState.PAUSED ||
            state == CaptureLifecycleState.STOPPING
    }

    fun tryStart(reason: String? = null): Long? = synchronized(lock) {
        if (state != CaptureLifecycleState.IDLE && state != CaptureLifecycleState.STOPPED) {
            return null
        }
        state = CaptureLifecycleState.STARTING
        generation += 1L
        lastReason = reason
        generation
    }

    fun markActive(expectedGeneration: Long? = null): Boolean = synchronized(lock) {
        if (state != CaptureLifecycleState.STARTING) return false
        if (expectedGeneration != null && expectedGeneration != generation) return false
        state = CaptureLifecycleState.ACTIVE
        lastReason = null
        true
    }

    fun cancelStartupToIdle(reason: String? = null, expectedGeneration: Long? = null): Boolean = synchronized(lock) {
        if (state != CaptureLifecycleState.STARTING) return false
        if (expectedGeneration != null && expectedGeneration != generation) return false
        state = CaptureLifecycleState.IDLE
        lastReason = reason
        true
    }

    fun tryPause(): Boolean = synchronized(lock) {
        if (state != CaptureLifecycleState.ACTIVE) return false
        state = CaptureLifecycleState.PAUSED
        true
    }

    fun tryResume(): Boolean = synchronized(lock) {
        if (state != CaptureLifecycleState.PAUSED) return false
        state = CaptureLifecycleState.ACTIVE
        true
    }

    fun beginStop(reason: String? = null): Boolean = synchronized(lock) {
        if (state != CaptureLifecycleState.STARTING &&
            state != CaptureLifecycleState.ACTIVE &&
            state != CaptureLifecycleState.PAUSED
        ) {
            return false
        }
        state = CaptureLifecycleState.STOPPING
        lastReason = reason
        true
    }

    fun completeStop(reason: String? = null): Boolean = synchronized(lock) {
        when (state) {
            CaptureLifecycleState.STOPPING -> {
                state = CaptureLifecycleState.STOPPED
                if (!reason.isNullOrBlank()) lastReason = reason
                true
            }
            CaptureLifecycleState.STOPPED -> true
            CaptureLifecycleState.IDLE -> {
                state = CaptureLifecycleState.STOPPED
                if (!reason.isNullOrBlank()) lastReason = reason
                true
            }
            else -> false
        }
    }

    fun resetToIdle(): Boolean = synchronized(lock) {
        if (state != CaptureLifecycleState.STOPPED && state != CaptureLifecycleState.IDLE) {
            return false
        }
        state = CaptureLifecycleState.IDLE
        lastReason = null
        true
    }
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
    val showPreview: Boolean = true,
    /** Minimum cooldown between passive Continuous/Smart AI analyses. */
    val minAnalysisIntervalMs: Long = 5000L,
    /** Sliding 60s window limit for remote AI network calls. */
    val maxRemoteCallsPerMinute: Int = 8,
    /** Bounded frame queue capacity (older passive frames are dropped when full). */
    val maxQueueSize: Int = 2,
    /** Automatically downscales resolution when device RAM/heap is constrained. */
    val adaptiveResolution: Boolean = true
) {
    fun clamped(): ScreenVisionConfig = copy(
        intervalMs = intervalMs.coerceIn(2000L, 30_000L),
        maxWidthPx = maxWidthPx.coerceIn(480, 1280),
        jpegQuality = jpegQuality.coerceIn(40, 88),
        changeThreshold = changeThreshold.coerceIn(0.02f, 0.50f),
        minAnalysisIntervalMs = minAnalysisIntervalMs.coerceIn(2000L, 60_000L),
        maxRemoteCallsPerMinute = maxRemoteCallsPerMinute.coerceIn(1, 30),
        maxQueueSize = maxQueueSize.coerceIn(1, 4)
    )
}

data class ScreenVisionMetrics(
    val lastCaptureTimeMs: Long = 0L,
    val avgCaptureTimeMs: Double = 0.0,
    val lastOcrTimeMs: Long = 0L,
    val avgOcrTimeMs: Double = 0.0,
    val lastAnalysisTimeMs: Long = 0L,
    val avgAnalysisTimeMs: Double = 0.0,
    val framesCaptured: Int = 0,
    val framesSkippedUnchanged: Int = 0,
    val framesDroppedQueueFull: Int = 0,
    val framesThrottled: Int = 0,
    val analysesCount: Int = 0,
    val remoteAnalysesCount: Int = 0,
    val localAnalysesCount: Int = 0,
    val remoteCallsSkippedRateLimit: Int = 0,
    val usedMemoryMb: Double = 0.0,
    val maxMemoryMb: Double = 0.0,
    val memoryUsagePercent: Int = 0,
    val processingErrorsCount: Int = 0,
    val lastProcessingError: String? = null
)

/**
 * Pure-JVM, thread-safe performance telemetry collector for Screen Vision.
 * Tracks capture, OCR, AI analysis durations, skipped/dropped counts, errors, and JVM heap usage.
 */
class ScreenVisionPerformanceTracker(
    private val memoryReader: () -> Pair<Long, Long> = {
        val rt = Runtime.getRuntime()
        val used = (rt.totalMemory() - rt.freeMemory()).coerceAtLeast(0L)
        val max = rt.maxMemory().coerceAtLeast(1L)
        used to max
    }
) {
    private val lock = Any()
    private var captureSamples = 0L
    private var captureTotalMs = 0L
    private var ocrSamples = 0L
    private var ocrTotalMs = 0L
    private var analysisSamples = 0L
    private var analysisTotalMs = 0L
    private var current = ScreenVisionMetrics()

    fun recordCapture(durationMs: Long) = synchronized(lock) {
        val safe = durationMs.coerceAtLeast(0L)
        captureSamples++
        captureTotalMs += safe
        current = current.copy(
            lastCaptureTimeMs = safe,
            avgCaptureTimeMs = captureTotalMs.toDouble() / captureSamples.toDouble(),
            framesCaptured = current.framesCaptured + 1
        )
        refreshMemoryLocked()
    }

    fun recordOcr(durationMs: Long) = synchronized(lock) {
        val safe = durationMs.coerceAtLeast(0L)
        ocrSamples++
        ocrTotalMs += safe
        current = current.copy(
            lastOcrTimeMs = safe,
            avgOcrTimeMs = ocrTotalMs.toDouble() / ocrSamples.toDouble()
        )
        refreshMemoryLocked()
    }

    fun recordAnalysis(durationMs: Long, isRemote: Boolean) = synchronized(lock) {
        val safe = durationMs.coerceAtLeast(0L)
        analysisSamples++
        analysisTotalMs += safe
        current = current.copy(
            lastAnalysisTimeMs = safe,
            avgAnalysisTimeMs = analysisTotalMs.toDouble() / analysisSamples.toDouble(),
            analysesCount = current.analysesCount + 1,
            remoteAnalysesCount = current.remoteAnalysesCount + if (isRemote) 1 else 0,
            localAnalysesCount = current.localAnalysesCount + if (isRemote) 0 else 1
        )
        refreshMemoryLocked()
    }

    fun recordSkippedUnchanged() = synchronized(lock) {
        current = current.copy(framesSkippedUnchanged = current.framesSkippedUnchanged + 1)
    }

    fun recordDroppedQueueFull() = synchronized(lock) {
        current = current.copy(framesDroppedQueueFull = current.framesDroppedQueueFull + 1)
    }

    fun recordThrottled() = synchronized(lock) {
        current = current.copy(framesThrottled = current.framesThrottled + 1)
    }

    fun recordRemoteRateLimited() = synchronized(lock) {
        current = current.copy(remoteCallsSkippedRateLimit = current.remoteCallsSkippedRateLimit + 1)
    }

    fun recordError(message: String?) = synchronized(lock) {
        current = current.copy(
            processingErrorsCount = current.processingErrorsCount + 1,
            lastProcessingError = message?.take(180)
        )
        refreshMemoryLocked()
    }

    fun snapshot(): ScreenVisionMetrics = synchronized(lock) {
        refreshMemoryLocked()
        current
    }

    fun reset() = synchronized(lock) {
        captureSamples = 0L
        captureTotalMs = 0L
        ocrSamples = 0L
        ocrTotalMs = 0L
        analysisSamples = 0L
        analysisTotalMs = 0L
        current = ScreenVisionMetrics()
        refreshMemoryLocked()
    }

    private fun refreshMemoryLocked() {
        try {
            val (usedBytes, maxBytes) = memoryReader()
            val safeMax = maxBytes.coerceAtLeast(1L)
            val usedMb = usedBytes.toDouble() / (1024.0 * 1024.0)
            val maxMb = safeMax.toDouble() / (1024.0 * 1024.0)
            val pct = ((usedBytes.toDouble() / safeMax.toDouble()) * 100.0).toInt().coerceIn(0, 100)
            current = current.copy(
                usedMemoryMb = usedMb,
                maxMemoryMb = maxMb,
                memoryUsagePercent = pct
            )
        } catch (_: Exception) {
        }
    }
}

/**
 * Configurable sliding-window & cooldown rate limiter to avoid spamming AI analysis or network calls.
 */
class RemoteCallRateLimiter(
    private val windowMs: Long = 60_000L,
    private val nowProvider: () -> Long = { System.currentTimeMillis() }
) {
    private val lock = Any()
    private val callTimestamps = ArrayDeque<Long>()
    private var lastPassiveAnalysisAtMs: Long = 0L

    fun allowPassiveAnalysis(minIntervalMs: Long): Boolean = synchronized(lock) {
        val now = nowProvider()
        if (lastPassiveAnalysisAtMs > 0L && (now - lastPassiveAnalysisAtMs) < minIntervalMs) {
            return false
        }
        lastPassiveAnalysisAtMs = now
        true
    }

    fun tryAcquireRemoteCall(maxCallsPerMinute: Int): Boolean = synchronized(lock) {
        val now = nowProvider()
        val limit = maxCallsPerMinute.coerceIn(1, 30)
        while (callTimestamps.isNotEmpty() && (now - callTimestamps.first()) >= windowMs) {
            callTimestamps.removeFirst()
        }
        if (callTimestamps.size >= limit) {
            return false
        }
        callTimestamps.addLast(now)
        true
    }

    fun reset() = synchronized(lock) {
        callTimestamps.clear()
        lastPassiveAnalysisAtMs = 0L
    }
}

/**
 * Bounded frame queue that drops older passive items when full so newer captures win
 * without unbounded memory growth, invoking `onDrop` immediately to dispose bitmaps.
 */
class BoundedFrameQueue<T>(
    initialMaxCapacity: Int = 2,
    private val isPriority: (T) -> Boolean = { false },
    private val onDrop: (T) -> Unit = {}
) {
    private val lock = Any()
    private val items = ArrayDeque<T>()
    private var maxCapacity = initialMaxCapacity.coerceIn(1, 4)

    fun setMaxCapacity(capacity: Int) = synchronized(lock) {
        maxCapacity = capacity.coerceIn(1, 4)
        trimPassiveOverflowLocked()
    }

    fun enqueue(item: T): Int = synchronized(lock) {
        var dropped = 0
        if (items.size >= maxCapacity) {
            dropped += dropOnePassiveLocked()
            if (items.size >= maxCapacity) {
                val evicted = items.removeFirstOrNull()
                if (evicted != null) {
                    onDrop(evicted)
                    dropped++
                }
            }
        }
        items.addLast(item)
        dropped
    }

    fun poll(): T? = synchronized(lock) {
        items.removeFirstOrNull()
    }

    fun clear() = synchronized(lock) {
        while (items.isNotEmpty()) {
            onDrop(items.removeFirst())
        }
    }

    fun size(): Int = synchronized(lock) { items.size }

    private fun dropOnePassiveLocked(): Int {
        val idx = items.indexOfFirst { !isPriority(it) }
        if (idx >= 0) {
            val removed = items.removeAt(idx)
            onDrop(removed)
            return 1
        }
        return 0
    }

    private fun trimPassiveOverflowLocked() {
        while (items.size > maxCapacity) {
            if (dropOnePassiveLocked() == 0) break
        }
    }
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

enum class ScreenQuestionIntent {
    DESCRIBE_SCREEN,
    ERROR_DIAGNOSIS,
    WHERE_TO_CLICK,
    FORM_HELP,
    SETTINGS_GUIDANCE,
    CONVERSATION_SUMMARY,
    COMPARE_CHANGES,
    GENERAL
}

data class ScreenDeltaSummary(
    val hasPrevious: Boolean = false,
    val appChanged: Boolean = false,
    val previousApp: String = "",
    val currentApp: String = "",
    val addedLines: List<String> = emptyList(),
    val removedLines: List<String> = emptyList(),
    val newButtons: List<String> = emptyList(),
    val diffRatio: Float = 0f,
    val summary: String = ""
)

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

    fun isMenuOrNavigation(): Boolean {
        val hint = "${className.lowercase()} ${resourceId?.lowercase().orEmpty()} ${contentDescription?.lowercase().orEmpty()}"
        return listOf("menu", "tab", "navigation", "toolbar", "drawer", "bottomnav", "actionbar", "overflow")
            .any { hint.contains(it) }
    }

    fun isActionButton(): Boolean {
        val cls = className.lowercase()
        val id = resourceId?.lowercase().orEmpty()
        return isClickable && !isEditable && !isCheckable && (
            cls.contains("button") ||
                cls.contains("fab") ||
                id.contains("btn") ||
                id.contains("button") ||
                id.contains("send") ||
                id.contains("submit") ||
                !text.isNullOrBlank() ||
                !contentDescription.isNullOrBlank()
            )
    }
}

enum class SensitiveCategory(val wireValue: String) {
    FLAG_SECURE("flag_secure"),
    BANKING_APP("banking_app"),
    UNKNOWN_ACTIVE_APP("unknown_active_app"),
    PASSWORD_FIELD("password_field"),
    OTP_CODE("otp_code"),
    CREDIT_CARD("credit_card"),
    IBAN("iban"),
    API_SECRET("api_secret"),
    PII_SENSITIVE("pii_sensitive"),
    UNLOCALIZED_SENSITIVE("unlocalized_sensitive")
}

data class OcrTextRegion(
    val text: String,
    val bounds: UiBounds? = null,
    val source: String = "mlkit"
)

data class SensitiveRegionMatch(
    val category: SensitiveCategory,
    val label: String,
    val bounds: UiBounds? = null,
    val confidence: Float = 0f,
    val source: String = "unknown"
)

data class PixelRedactionResult(
    val sanitizedBitmap: Bitmap? = null,
    val maskedCount: Int = 0,
    val maskedRegions: List<UiBounds> = emptyList(),
    val unlocalizedCategories: List<SensitiveCategory> = emptyList(),
    val allSensitivePixelsMasked: Boolean = false,
    val failureReason: String? = null
)

data class TransmissionAuthorization(
    val allowedRemoteImage: Boolean,
    val allowedRemoteText: Boolean,
    val allowedPreview: Boolean,
    val allowedLocalAnalysis: Boolean,
    val riskLevel: String,
    val reason: String? = null
)

data class AccessibilitySnapshot(
    val packageName: String = "",
    val appTitle: String = "",
    val combinedText: String = "",
    val elements: List<UiElementSnapshot> = emptyList(),
    val containsPasswordField: Boolean = false,
    val isFlagSecureSuspected: Boolean = false,
    val isAccessibilityReliable: Boolean = false,
    val displayWidth: Int = 0,
    val displayHeight: Int = 0,
    val timestampMs: Long = System.currentTimeMillis()
)

data class OcrExtractionResult(
    val text: String,
    val ocrEngineUsed: String,
    val linesCount: Int,
    val regions: List<OcrTextRegion> = emptyList()
)

data class ScreenPrivacyVerdict(
    val allowed: Boolean,
    val riskLevel: String,
    val reason: String? = null,
    val blockedPackage: String? = null,
    val maskedCategories: List<String> = emptyList(),
    val sanitizedText: String = "",
    val sanitizedElements: List<UiElementSnapshot> = emptyList(),
    val detectedRegions: List<SensitiveRegionMatch> = emptyList(),
    val unlocalizedSensitive: Boolean = false,
    val activeAppReliable: Boolean = true,
    val transmissionAuth: TransmissionAuthorization? = null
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
    val coordinateJustification: String? = null,
    val expectedPackage: String? = null,
    val expectedTextDigest: String? = null,
    val capturedAtMs: Long? = null,
    val timeoutMs: Long = 8000L,
    val expiresAtMs: Long? = null,
    val userConfirmedSensitive: Boolean = false
)

data class ScreenInteractionResult(
    val status: String, // requested | dispatched | executed | failed | expired | unsupported | confirmation_required
    val message: String,
    val requiresConfirmation: Boolean = false,
    val sensitiveReason: String? = null,
    val errorCode: String? = null,
    val postActionVerified: Boolean = false,
    val postActionSummary: String? = null,
    val livePackage: String? = null
)

data class ScreenPermissionSnapshot(
    val hasMediaProjectionConsent: Boolean = false,
    val isAccessibilityEnabled: Boolean = false,
    val hasNotificationPermission: Boolean = true,
    val lastDenialMessage: String? = null
)

data class ScreenVisionUiState(
    val status: ScreenVisionStatus = ScreenVisionStatus.IDLE,
    val lifecycleState: CaptureLifecycleState = CaptureLifecycleState.IDLE,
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
    val metrics: ScreenVisionMetrics = ScreenVisionMetrics(),
    val isOnline: Boolean = true,
    val lastPrivacyBlockReason: String? = null,
    val lastError: String? = null,
    val latestAnalysis: ScreenAnalysisRecord? = null,
    val smartEvents: List<SmartVisionEvent> = emptyList(),
    val history: List<ScreenAnalysisRecord> = emptyList()
)
