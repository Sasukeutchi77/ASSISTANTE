package com.openjarvis.android.vision

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import androidx.core.content.ContextCompat
import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.services.JarvisAccessibilityService
import com.openjarvis.android.services.JarvisScreenCaptureService
import com.openjarvis.android.storage.SecureVault
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Central orchestrator for Android Real-Time Screen Vision across its 3 authorized modes:
 * - MANUAL: analyzes only when the user explicitly requests a capture or asks a question.
 * - CONTINUOUS: observes periodically while authorized, skipping unchanged screens via ScreenChangeDetector.
 * - SMART: listens for meaningful transitions (new app, errors, forms, settings, dialogs) and proposes
 *   read-only contextual help without ever sending messages, paying, or triggering sensitive actions.
 */
class ScreenVisionManager(
    private val context: Context,
    private val configManager: ConfigManager,
    private val secureVault: SecureVault
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val changeDetector = ScreenChangeDetector()
    private val ocrProcessor = ScreenOCRProcessor()
    private val contextManager = ScreenContextManager()
    private val analysisEngine = ScreenAnalysisEngine(configManager, secureVault)
    val bridgeClient = ScreenVisionBridgeClient(context, configManager, secureVault, this)

    private val _uiState = MutableStateFlow(ScreenVisionUiState())
    val uiState: StateFlow<ScreenVisionUiState> = _uiState.asStateFlow()

    private var loopJob: Job? = null

    init {
        JarvisScreenCaptureService.onFrameCaptured = { frame ->
            val current = _uiState.value
            if (current.status == ScreenVisionStatus.ACTIVE && current.config.mode != ScreenVisionMode.MANUAL) {
                scope.launch {
                    processSnapshot(
                        capturedFrame = frame,
                        query = null,
                        forceAnalyze = false
                    )
                }
            }
        }
        JarvisScreenCaptureService.onSessionStatusChanged = { paused, stopped ->
            when {
                stopped -> handleExternalStop()
                paused -> _uiState.update {
                    recycleBitmapSafely(it.previewBitmap)
                    it.copy(status = ScreenVisionStatus.PAUSED, previewBitmap = null)
                }
                else -> _uiState.update {
                    it.copy(status = ScreenVisionStatus.ACTIVE, lastError = null)
                }
            }
        }
        refreshPermissions()
    }

    fun refreshPermissions() {
        val accessibilityEnabled = JarvisAccessibilityService.instance != null
        val notificationsGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val projectionRunning = JarvisScreenCaptureService.state.value.isRunning

        _uiState.update { state ->
            state.copy(
                isOnline = checkNetworkOnline(),
                permissions = state.permissions.copy(
                    hasMediaProjectionConsent = projectionRunning,
                    isAccessibilityEnabled = accessibilityEnabled,
                    hasNotificationPermission = notificationsGranted
                )
            )
        }
    }

    fun markAwaitingPermission(mode: ScreenVisionMode) {
        updateConfig(_uiState.value.config.copy(mode = mode))
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.AWAITING_PERMISSION,
                lastError = null,
                permissions = it.permissions.copy(lastDenialMessage = null)
            )
        }
    }

    fun onMediaProjectionDenied() {
        JarvisLogger.w(TAG, "User denied MediaProjection screen capture consent.")
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.IDLE,
                permissions = it.permissions.copy(
                    hasMediaProjectionConsent = false,
                    lastDenialMessage = "Partage d'écran refusé par l'utilisateur. Aucune capture n'a été démarrée."
                ),
                lastError = "Autorisation de capture d'écran refusée."
            )
        }
    }

    fun startWithMediaProjection(resultCode: Int, resultData: Intent, mode: ScreenVisionMode? = null) {
        val cfg = (if (mode != null) _uiState.value.config.copy(mode = mode) else _uiState.value.config).clamped()
        changeDetector.reset()
        JarvisScreenCaptureService.start(
            context = context,
            resultCode = resultCode,
            data = resultData,
            maxWidthPx = cfg.maxWidthPx,
            minIntervalMs = cfg.intervalMs
        )
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.ACTIVE,
                config = cfg,
                isOnline = checkNetworkOnline(),
                lastError = null,
                lastPrivacyBlockReason = null,
                permissions = it.permissions.copy(
                    hasMediaProjectionConsent = true,
                    lastDenialMessage = null
                )
            )
        }
        startObserverLoop()
    }

    /**
     * Allows authorized Accessibility-only text inspection when MediaProjection is not started,
     * keeping the UI explicit about screenshot preview being unavailable.
     */
    fun startAccessibilityOnlySession(mode: ScreenVisionMode) {
        if (JarvisAccessibilityService.instance == null) {
            _uiState.update {
                it.copy(
                    status = ScreenVisionStatus.ERROR,
                    lastError = "Le service d'accessibilité ASSISTANTE doit être activé dans les paramètres Android."
                )
            }
            return
        }
        val cfg = _uiState.value.config.copy(mode = mode).clamped()
        changeDetector.reset()
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.ACTIVE,
                config = cfg,
                isOnline = checkNetworkOnline(),
                lastError = null,
                lastPrivacyBlockReason = null
            )
        }
        startObserverLoop()
    }

    fun pauseSession() {
        if (_uiState.value.status !in listOf(ScreenVisionStatus.ACTIVE, ScreenVisionStatus.ANALYZING, ScreenVisionStatus.BLOCKED_PRIVACY)) {
            return
        }
        if (JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_PAUSE)
        }
        _uiState.update {
            recycleBitmapSafely(it.previewBitmap)
            it.copy(status = ScreenVisionStatus.PAUSED, previewBitmap = null)
        }
    }

    fun resumeSession() {
        if (_uiState.value.status != ScreenVisionStatus.PAUSED) return
        if (JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_RESUME)
        }
        changeDetector.reset()
        _uiState.update { it.copy(status = ScreenVisionStatus.ACTIVE, lastError = null) }
    }

    fun stopSession() {
        loopJob?.cancel()
        loopJob = null
        if (JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_STOP)
        } else {
            JarvisScreenCaptureService.clearLatestFrame()
        }
        changeDetector.reset()
        _uiState.update {
            recycleBitmapSafely(it.previewBitmap)
            it.copy(
                status = ScreenVisionStatus.IDLE,
                previewBitmap = null,
                lastPrivacyBlockReason = null,
                permissions = it.permissions.copy(hasMediaProjectionConsent = false)
            )
        }
    }

    fun clearHistory() {
        contextManager.clearSession()
        _uiState.update {
            it.copy(
                latestAnalysis = null,
                smartEvents = emptyList(),
                history = emptyList()
            )
        }
    }

    fun updateConfig(newConfig: ScreenVisionConfig) {
        val clamped = newConfig.clamped()
        _uiState.update { state ->
            val preview = if (clamped.showPreview) state.previewBitmap else {
                recycleBitmapSafely(state.previewBitmap)
                null
            }
            state.copy(config = clamped, previewBitmap = preview)
        }
        if (JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.updateConfig(context, clamped.maxWidthPx, clamped.intervalMs)
        }
    }

    fun setMode(mode: ScreenVisionMode) {
        updateConfig(_uiState.value.config.copy(mode = mode))
    }

    fun analyzeCurrentScreen(query: String = "Décris et explique clairement ce qui est affiché sur mon écran.") {
        val currentStatus = _uiState.value.status
        if (currentStatus == ScreenVisionStatus.IDLE || currentStatus == ScreenVisionStatus.AWAITING_PERMISSION) {
            _uiState.update {
                it.copy(lastError = "Démarrez d'abord une session Screen Vision autorisée.")
            }
            return
        }
        scope.launch {
            if (JarvisScreenCaptureService.state.value.isRunning) {
                JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_CAPTURE_NOW)
            }
            val frameCopy = JarvisScreenCaptureService.copyLatestBitmap()
            processSnapshot(capturedFrame = frameCopy, query = query, forceAnalyze = true)
        }
    }

    /**
     * Executes a screen interaction only via official Android Accessibility / PackageManager APIs.
     * Sensitive actions require userConfirmedSensitive == true before execution.
     */
    fun performInteraction(request: ScreenInteractionRequest): ScreenInteractionResult {
        val sensitiveReason = ScreenPrivacyFilter.checkSensitiveAction(request)
        if (sensitiveReason != null && !request.userConfirmedSensitive) {
            return ScreenInteractionResult(
                status = "confirmation_required",
                message = sensitiveReason,
                requiresConfirmation = true,
                sensitiveReason = sensitiveReason
            )
        }

        val action = request.actionType.lowercase().trim()
        if (action == "open_app") {
            val target = request.target?.trim().orEmpty()
            if (target.isEmpty()) {
                return ScreenInteractionResult("failed", "Nom ou package d'application manquant.")
            }
            val launchIntent = context.packageManager.getLaunchIntentForPackage(target)
                ?: return ScreenInteractionResult("failed", "Application introuvable : $target")
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(launchIntent)
            return ScreenInteractionResult("executed", "Application ouverte : $target.")
        }

        val service = JarvisAccessibilityService.instance
            ?: return ScreenInteractionResult(
                status = "unsupported",
                message = "Service d'accessibilité inactif. Activez-le dans les paramètres Android."
            )

        return when (action) {
            "back" -> if (service.performBack()) {
                ScreenInteractionResult("executed", "Retour effectué.")
            } else ScreenInteractionResult("failed", "Action Retour refusée par Android.")

            "home" -> if (service.performHome()) {
                ScreenInteractionResult("executed", "Retour à l'écran d'accueil effectué.")
            } else ScreenInteractionResult("failed", "Action Accueil refusée.")

            "recents" -> if (service.performRecents()) {
                ScreenInteractionResult("executed", "Applications récentes affichées.")
            } else ScreenInteractionResult("failed", "Impossible d'ouvrir les applications récentes.")

            "scroll", "navigate" -> {
                val dir = request.direction ?: request.target ?: "down"
                if (service.scrollNodeOrScreen(dir)) {
                    ScreenInteractionResult("executed", "Défilement ($dir) exécuté.")
                } else ScreenInteractionResult("failed", "Aucune zone défilable détectée.")
            }

            "click" -> {
                val ok = when {
                    !request.target.isNullOrBlank() -> service.clickNodeByIdOrText(request.target)
                    request.x != null && request.y != null -> service.performTapGesture(request.x, request.y)
                    else -> false
                }
                if (ok) ScreenInteractionResult("executed", "Clic exécuté sur « ${request.target ?: "coordonnées"} ».")
                else ScreenInteractionResult("failed", "Élément introuvable ou non cliquable.")
            }

            "select_option" -> {
                val target = request.target.orEmpty()
                if (target.isNotBlank() && service.selectOptionByText(target)) {
                    ScreenInteractionResult("executed", "Option sélectionnée : $target.")
                } else ScreenInteractionResult("failed", "Option introuvable : $target.")
            }

            "fill_field" -> {
                val (ok, msg) = service.setNodeText(request.target, request.textValue.orEmpty())
                ScreenInteractionResult(if (ok) "executed" else "failed", msg)
            }

            else -> ScreenInteractionResult("unsupported", "Action d'écran non prise en charge : $action.")
        }
    }

    private fun startObserverLoop() {
        loopJob?.cancel()
        loopJob = scope.launch {
            while (isActive) {
                val state = _uiState.value
                if (state.status == ScreenVisionStatus.ACTIVE && state.config.mode != ScreenVisionMode.MANUAL) {
                    val frameCopy = JarvisScreenCaptureService.copyLatestBitmap()
                    processSnapshot(capturedFrame = frameCopy, query = null, forceAnalyze = false)
                }
                delay(_uiState.value.config.intervalMs.coerceIn(2000L, 30_000L))
            }
        }
    }

    private suspend fun processSnapshot(
        capturedFrame: JarvisScreenCaptureService.CapturedFrame?,
        query: String?,
        forceAnalyze: Boolean
    ) {
        val state = _uiState.value
        val cfg = state.config
        val accessSnapshot = JarvisAccessibilityService.instance?.refreshSnapshot() ?: AccessibilitySnapshot()
        val bitmap = capturedFrame?.bitmap
        val width = capturedFrame?.width ?: 0
        val height = capturedFrame?.height ?: 0
        val orientation = capturedFrame?.orientation ?: "portrait"

        val (changed, diffRatio) = changeDetector.evaluate(
            bitmap = bitmap,
            width = width,
            height = height,
            orientation = orientation,
            packageName = accessSnapshot.packageName,
            visibleText = accessSnapshot.combinedText,
            threshold = cfg.changeThreshold
        )

        if (!changed && !forceAnalyze) {
            recycleBitmapSafely(bitmap)
            _uiState.update { it.copy(framesSkippedUnchanged = it.framesSkippedUnchanged + 1) }
            return
        }

        val ocr = ocrProcessor.extractText(bitmap, accessSnapshot.combinedText)
        val verdict = ScreenPrivacyFilter.audit(
            packageName = accessSnapshot.packageName,
            appTitle = accessSnapshot.appTitle,
            rawText = ocr.text,
            elements = accessSnapshot.elements,
            isFlagSecure = (capturedFrame?.isFlagSecureSuspected == true) || accessSnapshot.isFlagSecureSuspected,
            containsPasswordField = accessSnapshot.containsPasswordField
        )

        if (!verdict.allowed) {
            recycleBitmapSafely(bitmap)
            JarvisScreenCaptureService.clearLatestFrame()
            _uiState.update {
                recycleBitmapSafely(it.previewBitmap)
                it.copy(
                    status = ScreenVisionStatus.BLOCKED_PRIVACY,
                    activePackage = accessSnapshot.packageName,
                    activeAppTitle = accessSnapshot.appTitle,
                    previewBitmap = null,
                    lastOcrText = "",
                    lastPrivacyBlockReason = verdict.reason,
                    frameMetadata = ScreenFrameMetadata(width, height, orientation, System.currentTimeMillis(), diffRatio, true)
                )
            }
            return
        }

        val smartEvents = contextManager.detectSmartEvents(
            packageName = accessSnapshot.packageName,
            appTitle = accessSnapshot.appTitle,
            sanitizedText = verdict.sanitizedText,
            elements = verdict.sanitizedElements
        )

        val shouldRunAnalysis = forceAnalyze ||
            cfg.mode == ScreenVisionMode.CONTINUOUS ||
            (cfg.mode == ScreenVisionMode.SMART && smartEvents.isNotEmpty())

        val previewCopy = if (cfg.showPreview && bitmap != null && !bitmap.isRecycled) {
            bitmap.copy(bitmap.config ?: Bitmap.Config.ARGB_8888, false)
        } else null

        val encodedJpeg = if (shouldRunAnalysis && cfg.allowRemoteAi && bitmap != null && !bitmap.isRecycled) {
            JarvisScreenCaptureService.encodeBitmapToJpegBase64(bitmap, cfg.jpegQuality)
        } else null

        recycleBitmapSafely(bitmap)

        val online = checkNetworkOnline()
        _uiState.update {
            recycleBitmapSafely(it.previewBitmap)
            it.copy(
                status = if (shouldRunAnalysis) ScreenVisionStatus.ANALYZING else ScreenVisionStatus.ACTIVE,
                activePackage = accessSnapshot.packageName,
                activeAppTitle = accessSnapshot.appTitle,
                previewBitmap = previewCopy,
                lastOcrText = verdict.sanitizedText,
                visibleElementsCount = verdict.sanitizedElements.size,
                framesProcessed = it.framesProcessed + 1,
                isOnline = online,
                lastPrivacyBlockReason = null,
                lastError = null,
                smartEvents = contextManager.getEvents(),
                frameMetadata = ScreenFrameMetadata(width, height, orientation, System.currentTimeMillis(), diffRatio, false)
            )
        }

        if (shouldRunAnalysis) {
            val effectiveQuery = query ?: when (cfg.mode) {
                ScreenVisionMode.SMART -> "Événement détecté (${smartEvents.firstOrNull()?.title ?: "changement"}). Résume ce qui est affiché et propose une aide prudente."
                else -> "Résume les éléments essentiels actuellement visibles sur l'écran."
            }
            val record = analysisEngine.analyze(
                query = effectiveQuery,
                mode = cfg.mode,
                packageName = accessSnapshot.packageName,
                appTitle = accessSnapshot.appTitle,
                verdict = verdict,
                ocrEngineUsed = ocr.ocrEngineUsed,
                imageBase64 = encodedJpeg,
                previousContext = contextManager.buildPreviousContextSummary(),
                allowRemoteAi = cfg.allowRemoteAi,
                isOnline = online
            )
            val updatedHistory = contextManager.recordAnalysis(record)
            _uiState.update { current ->
                current.copy(
                    status = if (current.status == ScreenVisionStatus.ANALYZING) ScreenVisionStatus.ACTIVE else current.status,
                    latestAnalysis = record,
                    history = updatedHistory
                )
            }
        }
    }

    private fun handleExternalStop() {
        loopJob?.cancel()
        loopJob = null
        changeDetector.reset()
        _uiState.update {
            recycleBitmapSafely(it.previewBitmap)
            it.copy(
                status = ScreenVisionStatus.IDLE,
                previewBitmap = null,
                permissions = it.permissions.copy(hasMediaProjectionConsent = false)
            )
        }
    }

    private fun checkNetworkOnline(): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } catch (_: Exception) {
            false
        }
    }

    private fun recycleBitmapSafely(bitmap: Bitmap?) {
        if (bitmap != null && !bitmap.isRecycled) {
            try {
                bitmap.recycle()
            } catch (_: Exception) {
            }
        }
    }

    companion object {
        private const val TAG = "ScreenVisionManager"
    }
}
