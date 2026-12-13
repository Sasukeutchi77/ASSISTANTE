package com.openjarvis.android.vision

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Central orchestrator for Android Real-Time Screen Vision across its 3 authorized modes:
 * - MANUAL: analyzes only when the user explicitly requests a capture or asks a question.
 * - CONTINUOUS: observes periodically while authorized, skipping unchanged screens via ScreenChangeDetector.
 * - SMART: listens for meaningful transitions (new app, errors, forms, settings, dialogs) and proposes
 *   read-only contextual help without ever sending messages, paying, or triggering sensitive actions.
 *
 * Performance & Stability Architecture:
 * - Unified single-consumer frame pipeline fed by a bounded queue (`BoundedFrameQueue`), eliminating
 *   redundant simultaneous processing between `onFrameCaptured` and `startObserverLoop`.
 * - Drops older passive frames when full (immediately recycling dropped bitmaps) so fresher frames win.
 * - Evaluates fast perceptual change detection (reusing precomputed 16x16 luma grid) BEFORE running
 *   OCR, pixel redaction, or AI analysis.
 * - Enforces configurable passive cooldown (`minAnalysisIntervalMs`) and remote call rate limits
 *   (`maxRemoteCallsPerMinute`), plus adaptive resolution on memory-constrained devices.
 * - Transfers ownership of safe/redacted bitmaps directly to preview without redundant full-frame copies,
 *   and skips Base64/JPEG encoding whenever remote transmission is disabled, offline, or rate-limited.
 * - Preserves mandatory privacy audit & pixel masking before any remote transmission; never caches
 *   unmasked sensitive frames.
 */
class ScreenVisionManager(
    private val context: Context,
    private val configManager: ConfigManager,
    private val secureVault: SecureVault
) {
    private data class PendingFrameWork(
        val capturedFrame: JarvisScreenCaptureService.CapturedFrame?,
        val expectedManagerGen: Long,
        val query: String?,
        val forceAnalyze: Boolean,
        val isManual: Boolean,
        val enqueuedAtMs: Long = System.currentTimeMillis()
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val sessionLock = Any()
    private val snapshotMutex = Mutex()
    private val actionMutex = Mutex()
    private val actionDebouncer = ActionExecutionDebouncer()
    private val lifecycleMachine = CaptureLifecycleMachine()

    private val changeDetector = ScreenChangeDetector()
    private val ocrProcessor = ScreenOCRProcessor()
    private val contextManager = ScreenContextManager()
    private val analysisEngine = ScreenAnalysisEngine(configManager, secureVault)
    private val perfTracker = ScreenVisionPerformanceTracker()
    private val rateLimiter = RemoteCallRateLimiter()
    private val appResolver by lazy { com.openjarvis.android.device.apps.ApplicationResolver(context) }
    val bridgeClient = ScreenVisionBridgeClient(context, configManager, secureVault, this)

    private val frameQueue = BoundedFrameQueue<PendingFrameWork>(
        initialMaxCapacity = ScreenVisionConfig().maxQueueSize,
        isPriority = { it.isManual },
        onDrop = { dropped -> recycleBitmapSafely(dropped.capturedFrame?.bitmap) }
    )
    private val workSignal = Channel<Unit>(Channel.CONFLATED)

    private val _uiState = MutableStateFlow(ScreenVisionUiState())
    val uiState: StateFlow<ScreenVisionUiState> = _uiState.asStateFlow()

    @Volatile
    private var loopJob: Job? = null

    @Volatile
    private var workerJob: Job? = null

    @Volatile
    private var activeMediaProjectionSession: Boolean = false

    @Volatile
    private var expectedServiceMinGeneration: Long = 0L

    @Volatile
    private var boundServiceGeneration: Long = 0L

    @Volatile
    private var lastEnqueuedSequence: Long = 0L

    @Volatile
    private var lastProcessedSequence: Long = 0L

    init {
        JarvisScreenCaptureService.onFrameCaptured = { frame ->
            handleServiceFrame(frame)
        }
        JarvisScreenCaptureService.onLifecycleChanged = { serviceState, serviceGen, reason ->
            handleServiceLifecycleChanged(serviceState, serviceGen, reason)
        }
        JarvisScreenCaptureService.onSessionStatusChanged = { paused, stopped ->
            if (stopped && lifecycleMachine.isSessionBusy() && activeMediaProjectionSession) {
                stopSessionInternal(reason = null, fromServiceCallback = true)
            } else if (paused && lifecycleMachine.currentState == CaptureLifecycleState.ACTIVE && activeMediaProjectionSession) {
                pauseFromServiceCallback()
            }
        }
        refreshPermissions()
    }

    fun getPerformanceMetrics(): ScreenVisionMetrics = perfTracker.snapshot()

    fun refreshPermissions() {
        val accessibilityEnabled = JarvisAccessibilityService.instance != null
        val notificationsGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val serviceState = JarvisScreenCaptureService.state.value
        val projectionRunning = serviceState.isRunning &&
            (serviceState.lifecycleState == CaptureLifecycleState.ACTIVE ||
                serviceState.lifecycleState == CaptureLifecycleState.PAUSED)

        _uiState.update { state ->
            state.copy(
                isOnline = checkNetworkOnline(),
                metrics = perfTracker.snapshot(),
                permissions = state.permissions.copy(
                    hasMediaProjectionConsent = projectionRunning,
                    isAccessibilityEnabled = accessibilityEnabled,
                    hasNotificationPermission = notificationsGranted
                )
            )
        }
    }

    fun markAwaitingPermission(mode: ScreenVisionMode) {
        if (lifecycleMachine.isSessionBusy()) {
            stopSessionInternal(reason = "Réinitialisation avant nouvelle autorisation.", fromServiceCallback = false)
        }
        updateConfig(_uiState.value.config.copy(mode = mode))
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.AWAITING_PERMISSION,
                lifecycleState = CaptureLifecycleState.IDLE,
                lastError = null,
                permissions = it.permissions.copy(lastDenialMessage = null)
            )
        }
    }

    fun onMediaProjectionDenied() {
        JarvisLogger.w(TAG, "User denied MediaProjection screen capture consent.")
        synchronized(sessionLock) {
            if (lifecycleMachine.currentState == CaptureLifecycleState.STARTING) {
                lifecycleMachine.cancelStartupToIdle("Autorisation MediaProjection refusée.")
            } else {
                lifecycleMachine.resetToIdle()
            }
            activeMediaProjectionSession = false
        }
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.IDLE,
                lifecycleState = CaptureLifecycleState.IDLE,
                previewBitmap = null,
                permissions = it.permissions.copy(
                    hasMediaProjectionConsent = false,
                    lastDenialMessage = "Partage d'écran refusé par l'utilisateur. Aucune capture n'a été démarrée."
                ),
                lastError = "Autorisation de capture d'écran refusée."
            )
        }
    }

    fun startWithMediaProjection(resultCode: Int, resultData: Intent?, mode: ScreenVisionMode? = null) {
        if (resultCode != Activity.RESULT_OK || resultData == null) {
            onMediaProjectionDenied()
            return
        }

        val cfg: ScreenVisionConfig
        val managerGen: Long
        val effectiveMaxWidth: Int
        synchronized(sessionLock) {
            if (lifecycleMachine.isSessionBusy()) {
                JarvisLogger.i(TAG, "Replacing existing capture session (${lifecycleMachine.currentState}).")
                stopSessionLocked(reason = "Remplacement par une nouvelle session.", fromServiceCallback = false)
            }
            managerGen = lifecycleMachine.tryStart("Démarrage MediaProjection") ?: return
            activeMediaProjectionSession = true
            expectedServiceMinGeneration = JarvisScreenCaptureService.state.value.sessionGeneration + 1L
            boundServiceGeneration = 0L
            lastEnqueuedSequence = 0L
            lastProcessedSequence = 0L
            cfg = (if (mode != null) _uiState.value.config.copy(mode = mode) else _uiState.value.config).clamped()
            frameQueue.setMaxCapacity(cfg.maxQueueSize)
            effectiveMaxWidth = resolveEffectiveMaxWidth(cfg)
            changeDetector.reset()
            rateLimiter.reset()
            perfTracker.reset()
            ensurePipelineWorkerLocked()
        }

        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.ACTIVE,
                lifecycleState = CaptureLifecycleState.STARTING,
                config = cfg,
                previewBitmap = null,
                metrics = perfTracker.snapshot(),
                isOnline = checkNetworkOnline(),
                lastError = null,
                lastPrivacyBlockReason = null,
                permissions = it.permissions.copy(
                    hasMediaProjectionConsent = true,
                    lastDenialMessage = null
                )
            )
        }

        JarvisScreenCaptureService.start(
            context = context,
            resultCode = resultCode,
            data = resultData,
            maxWidthPx = effectiveMaxWidth,
            minIntervalMs = cfg.intervalMs
        )

        if (cfg.mode != ScreenVisionMode.MANUAL) {
            startObserverLoop(managerGen)
        }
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

        val cfg: ScreenVisionConfig
        val managerGen: Long
        synchronized(sessionLock) {
            if (lifecycleMachine.isSessionBusy()) {
                stopSessionLocked(reason = "Basculement vers le mode accessibilité seule.", fromServiceCallback = false)
            }
            managerGen = lifecycleMachine.tryStart("Démarrage Accessibilité") ?: return
            if (!lifecycleMachine.markActive(managerGen)) return
            activeMediaProjectionSession = false
            boundServiceGeneration = 0L
            lastEnqueuedSequence = 0L
            lastProcessedSequence = 0L
            cfg = _uiState.value.config.copy(mode = mode).clamped()
            frameQueue.setMaxCapacity(cfg.maxQueueSize)
            changeDetector.reset()
            rateLimiter.reset()
            perfTracker.reset()
            ensurePipelineWorkerLocked()
        }

        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.ACTIVE,
                lifecycleState = CaptureLifecycleState.ACTIVE,
                config = cfg,
                previewBitmap = null,
                metrics = perfTracker.snapshot(),
                isOnline = checkNetworkOnline(),
                lastError = null,
                lastPrivacyBlockReason = null,
                permissions = it.permissions.copy(hasMediaProjectionConsent = false)
            )
        }
        if (cfg.mode != ScreenVisionMode.MANUAL) {
            startObserverLoop(managerGen)
        }
    }

    fun pauseSession(): Boolean {
        val pausedMediaProjection: Boolean
        synchronized(sessionLock) {
            if (!lifecycleMachine.tryPause()) {
                return false
            }
            pausedMediaProjection = activeMediaProjectionSession
            cancelPassiveJobsLocked()
            frameQueue.clear()
        }

        if (pausedMediaProjection && JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_PAUSE)
        } else {
            JarvisScreenCaptureService.clearLatestFrame()
        }

        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.PAUSED,
                lifecycleState = CaptureLifecycleState.PAUSED,
                previewBitmap = null,
                metrics = perfTracker.snapshot()
            )
        }
        return true
    }

    fun resumeSession(): Boolean {
        val resumeMediaProjection: Boolean
        val currentGen: Long
        val mode: ScreenVisionMode
        synchronized(sessionLock) {
            if (!lifecycleMachine.tryResume()) {
                return false
            }
            resumeMediaProjection = activeMediaProjectionSession
            currentGen = lifecycleMachine.sessionGeneration
            mode = _uiState.value.config.mode
            ensurePipelineWorkerLocked()
        }

        if (resumeMediaProjection && !JarvisScreenCaptureService.state.value.isRunning) {
            stopSessionInternal(
                reason = "La capture MediaProjection a expiré ; veuillez réautoriser le partage d'écran.",
                fromServiceCallback = true
            )
            return false
        }

        if (resumeMediaProjection) {
            JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_RESUME)
        }

        changeDetector.reset()
        lastEnqueuedSequence = 0L
        lastProcessedSequence = 0L
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.ACTIVE,
                lifecycleState = CaptureLifecycleState.ACTIVE,
                lastError = null,
                metrics = perfTracker.snapshot()
            )
        }

        if (mode != ScreenVisionMode.MANUAL) {
            startObserverLoop(currentGen)
        }
        return true
    }

    fun stopSession(): Boolean {
        return stopSessionInternal(reason = null, fromServiceCallback = false)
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
        frameQueue.setMaxCapacity(clamped.maxQueueSize)
        _uiState.update { state ->
            val preview = if (clamped.showPreview) state.previewBitmap else null
            state.copy(config = clamped, previewBitmap = preview)
        }
        if (JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.updateConfig(
                context,
                resolveEffectiveMaxWidth(clamped),
                clamped.intervalMs
            )
        }
        synchronized(sessionLock) {
            if (lifecycleMachine.canCaptureFrames()) {
                val gen = lifecycleMachine.sessionGeneration
                if (clamped.mode == ScreenVisionMode.MANUAL) {
                    loopJob?.cancel()
                    loopJob = null
                } else if (loopJob?.isActive != true) {
                    startObserverLoop(gen)
                }
            }
        }
    }

    fun setMode(mode: ScreenVisionMode) {
        updateConfig(_uiState.value.config.copy(mode = mode))
    }

    fun analyzeCurrentScreen(query: String = "Décris et explique clairement ce qui est affiché sur mon écran.") {
        val (canAnalyze, expectedGen, useMediaProjection) = synchronized(sessionLock) {
            Triple(
                lifecycleMachine.canCaptureFrames(),
                lifecycleMachine.sessionGeneration,
                activeMediaProjectionSession
            )
        }
        if (!canAnalyze) {
            _uiState.update {
                it.copy(lastError = "Démarrez d'abord une session Screen Vision active.")
            }
            return
        }

        scope.launch {
            var frameCopy: JarvisScreenCaptureService.CapturedFrame? = null
            if (useMediaProjection) {
                val pullStartNs = System.nanoTime()
                if (JarvisScreenCaptureService.state.value.isRunning) {
                    JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_CAPTURE_NOW)
                }
                val serviceGen = boundServiceGeneration.takeIf { it > 0L }
                frameCopy = JarvisScreenCaptureService.copyLatestBitmap(serviceGen)
                if (frameCopy == null) {
                    for (attempt in 0 until 4) {
                        delay(100L)
                        if (!isGenerationActive(expectedGen)) return@launch
                        frameCopy = JarvisScreenCaptureService.copyLatestBitmap(boundServiceGeneration.takeIf { it > 0L })
                        if (frameCopy != null) break
                    }
                }
                if (frameCopy != null) {
                    val pullMs = ((System.nanoTime() - pullStartNs) / 1_000_000L).coerceAtLeast(0L)
                    perfTracker.recordCapture(maxOf(frameCopy.captureDurationMs, pullMs))
                }
            }

            if (!isGenerationActive(expectedGen)) {
                recycleBitmapSafely(frameCopy?.bitmap)
                return@launch
            }

            enqueueFrameWork(
                PendingFrameWork(
                    capturedFrame = frameCopy,
                    expectedManagerGen = expectedGen,
                    query = query,
                    forceAnalyze = true,
                    isManual = true
                )
            )
        }
    }

    /**
     * Executes a screen interaction only via official Android Accessibility / PackageManager APIs
     * with pre-execution security/target/UI-change/double-click checks, bounded timeout, and
     * post-action verification. Sensitive actions require userConfirmedSensitive == true.
     */
    fun performInteraction(request: ScreenInteractionRequest): ScreenInteractionResult = runBlocking {
        performInteractionAsync(request)
    }

    suspend fun performInteractionAsync(request: ScreenInteractionRequest): ScreenInteractionResult = actionMutex.withLock {
        val action = request.actionType.lowercase().trim()
        val boundedTimeoutMs = request.timeoutMs.coerceIn(1500L, 30_000L)
        val service = JarvisAccessibilityService.instance
        val beforeSnapshot = try {
            service?.refreshSnapshot()
        } catch (_: Exception) {
            null
        } ?: AccessibilitySnapshot(isAccessibilityReliable = false)
        val isAccessibilityActive = (service != null) && beforeSnapshot.isAccessibilityReliable

        // 1. Pre-execution validation (expiration, params, accessibility, security, UI freshness, target, double-click)
        val preBlocked = ScreenActionGuard.validatePreExecution(
            request = request,
            liveSnapshot = beforeSnapshot,
            isAccessibilityEnabled = isAccessibilityActive,
            debouncer = actionDebouncer
        )
        if (preBlocked != null) {
            return@withLock preBlocked
        }

        val signature = ScreenActionGuard.normalizeActionSignature(request, beforeSnapshot.packageName)
        var executedSuccessfully = false
        var launchedPackage: String? = null

        try {
            val execOutcome = withTimeoutOrNull(boundedTimeoutMs) {
                if (action == "open_app") {
                    val target = request.target?.trim().orEmpty()
                    val directIntent = context.packageManager.getLaunchIntentForPackage(target)
                    if (directIntent != null) {
                        if (ScreenPrivacyFilter.isPackageBlocked(target)) {
                            return@withTimeoutOrNull ScreenInteractionResult(
                                status = "failed",
                                message = "Ouverture directe d'une application bancaire ou protégée bloquée par sécurité.",
                                errorCode = "SECURITY_SCREEN_PROTECTED"
                            )
                        }
                        directIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                        context.startActivity(directIntent)
                        launchedPackage = target
                        return@withTimeoutOrNull ScreenInteractionResult("executed", "Application ouverte : $target.")
                    }

                    val candidates = appResolver.findApp(target)
                    if (candidates.isEmpty()) {
                        return@withTimeoutOrNull ScreenInteractionResult(
                            status = "failed",
                            message = "Application introuvable : $target",
                            errorCode = "TARGET_NOT_FOUND"
                        )
                    }
                    if (candidates.size > 1) {
                        val names = candidates.take(3).joinToString(", ") { it.label }
                        return@withTimeoutOrNull ScreenInteractionResult(
                            status = "failed",
                            message = "Cible ambiguë ($names) ; précisez le nom exact ou le package.",
                            errorCode = "AMBIGUOUS_TARGET"
                        )
                    }
                    val chosen = candidates.first()
                    if (ScreenPrivacyFilter.isPackageBlocked(chosen.packageName)) {
                        return@withTimeoutOrNull ScreenInteractionResult(
                            status = "failed",
                            message = "Ouverture directe de ${chosen.label} bloquée par politique de confidentialité.",
                            errorCode = "SECURITY_SCREEN_PROTECTED"
                        )
                    }
                    val resolvedIntent = context.packageManager.getLaunchIntentForPackage(chosen.packageName)
                        ?: return@withTimeoutOrNull ScreenInteractionResult(
                            status = "failed",
                            message = "Impossible de lancer ${chosen.label} (${chosen.packageName}).",
                            errorCode = "LAUNCH_FAILED"
                        )
                    resolvedIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                    context.startActivity(resolvedIntent)
                    launchedPackage = chosen.packageName
                    return@withTimeoutOrNull ScreenInteractionResult("executed", "Application ouverte : ${chosen.label}.")
                }

                val activeService = JarvisAccessibilityService.instance
                    ?: return@withTimeoutOrNull ScreenInteractionResult(
                        status = "unsupported",
                        message = "Service d'accessibilité interrompu ou inactif.",
                        errorCode = "ACCESSIBILITY_SERVICE_INACTIVE"
                    )

                when (action) {
                    "back" -> if (activeService.performBack()) {
                        ScreenInteractionResult("executed", "Retour effectué.")
                    } else ScreenInteractionResult("failed", "Action Retour refusée par Android.", errorCode = "SYSTEM_ACTION_REFUSED")

                    "home" -> if (activeService.performHome()) {
                        ScreenInteractionResult("executed", "Retour à l'écran d'accueil effectué.")
                    } else ScreenInteractionResult("failed", "Action Accueil refusée.", errorCode = "SYSTEM_ACTION_REFUSED")

                    "recents" -> if (activeService.performRecents()) {
                        ScreenInteractionResult("executed", "Applications récentes affichées.")
                    } else ScreenInteractionResult("failed", "Impossible d'ouvrir les applications récentes.", errorCode = "SYSTEM_ACTION_REFUSED")

                    "scroll" -> {
                        val dir = request.direction ?: request.target ?: "down"
                        val (ok, msg) = activeService.scrollNodeOrScreenAsync(dir, boundedTimeoutMs)
                        ScreenInteractionResult(if (ok) "executed" else "failed", msg, errorCode = if (ok) null else "SCROLL_FAILED")
                    }

                    "navigate" -> {
                        val targetLabel = request.target?.trim().orEmpty()
                        if (targetLabel.isNotEmpty()) {
                            val (ok, msg) = activeService.clickNodeByIdOrTextAsync(targetLabel, boundedTimeoutMs)
                            ScreenInteractionResult(if (ok) "executed" else "failed", msg, errorCode = if (ok) null else "NAVIGATION_FAILED")
                        } else {
                            val dir = request.direction ?: "down"
                            val (ok, msg) = activeService.scrollNodeOrScreenAsync(dir, boundedTimeoutMs)
                            ScreenInteractionResult(if (ok) "executed" else "failed", msg, errorCode = if (ok) null else "NAVIGATION_FAILED")
                        }
                    }

                    "click" -> {
                        if (!request.target.isNullOrBlank()) {
                            val (ok, msg) = activeService.clickNodeByIdOrTextAsync(request.target, boundedTimeoutMs)
                            ScreenInteractionResult(if (ok) "executed" else "failed", msg, errorCode = if (ok) null else "CLICK_FAILED")
                        } else if (request.x != null && request.y != null) {
                            val tapped = activeService.performTapGestureAsync(request.x, request.y, timeoutMs = boundedTimeoutMs)
                            if (tapped) {
                                ScreenInteractionResult("executed", "Clic confirmé sur élément vérifié.")
                            } else {
                                ScreenInteractionResult("failed", "Geste tactile annulé ou expiré.", errorCode = "GESTURE_CANCELLED")
                            }
                        } else {
                            ScreenInteractionResult("failed", "Cible de clic manquante.", errorCode = "MISSING_TARGET")
                        }
                    }

                    "select_option" -> {
                        val target = request.target.orEmpty()
                        val (ok, msg) = activeService.selectOptionByTextAsync(target, boundedTimeoutMs)
                        ScreenInteractionResult(if (ok) "executed" else "failed", msg, errorCode = if (ok) null else "OPTION_NOT_FOUND")
                    }

                    "fill_field" -> {
                        val (ok, msg) = activeService.setNodeText(request.target, request.textValue.orEmpty())
                        ScreenInteractionResult(if (ok) "executed" else "failed", msg, errorCode = if (ok) null else "FILL_FIELD_FAILED")
                    }

                    else -> ScreenInteractionResult("unsupported", "Action d'écran non prise en charge : $action.", errorCode = "UNSUPPORTED_ACTION")
                }
            }

            if (execOutcome == null) {
                return@withLock ScreenInteractionResult(
                    status = "expired",
                    message = "Délai d'exécution dépassé (${boundedTimeoutMs} ms) pour l'action $action.",
                    errorCode = "ACTION_TIMEOUT",
                    livePackage = beforeSnapshot.packageName.ifBlank { null }
                )
            }

            if (execOutcome.status != "executed") {
                return@withLock execOutcome.copy(livePackage = beforeSnapshot.packageName.ifBlank { null })
            }

            // 2. Mandatory post-action verification
            delay(280L)
            val afterSnapshot = try {
                JarvisAccessibilityService.instance?.refreshSnapshot()
            } catch (_: Exception) {
                null
            } ?: beforeSnapshot

            val (verified, postSummary) = ScreenActionGuard.verifyPostActionOutcome(
                request = request,
                before = beforeSnapshot,
                after = afterSnapshot,
                launchedPackage = launchedPackage
            )
            executedSuccessfully = verified

            if (!verified) {
                return@withLock ScreenInteractionResult(
                    status = "failed",
                    message = "Vérification post-action non concluante : $postSummary",
                    errorCode = "POST_ACTION_VERIFICATION_FAILED",
                    postActionVerified = false,
                    postActionSummary = postSummary,
                    livePackage = afterSnapshot.packageName.ifBlank { null }
                )
            }

            return@withLock execOutcome.copy(
                postActionVerified = true,
                postActionSummary = postSummary,
                livePackage = afterSnapshot.packageName.ifBlank { null }
            )
        } catch (ce: CancellationException) {
            throw ce
        } catch (e: Exception) {
            JarvisLogger.e(TAG, "Interaction $action failed", e)
            return@withLock ScreenInteractionResult(
                status = "failed",
                message = "Échec d'exécution Android : ${e.message ?: e.javaClass.simpleName}",
                errorCode = "EXECUTION_EXCEPTION",
                livePackage = beforeSnapshot.packageName.ifBlank { null }
            )
        } finally {
            if (action != "scroll" && action != "navigate") {
                actionDebouncer.finish(signature, executed = executedSuccessfully)
            }
        }
    }

    fun shutdown() {
        stopSessionInternal(reason = "Arrêt de l'application.", fromServiceCallback = false)
        JarvisScreenCaptureService.onFrameCaptured = null
        JarvisScreenCaptureService.onLifecycleChanged = null
        JarvisScreenCaptureService.onSessionStatusChanged = null
        ocrProcessor.release()
        analysisEngine.shutdown()
        bridgeClient.shutdown()
        workSignal.close()
        scope.cancel()
    }

    private fun handleServiceFrame(frame: JarvisScreenCaptureService.CapturedFrame) {
        val cfg = _uiState.value.config
        val (shouldAccept, managerGen) = synchronized(sessionLock) {
            val active = lifecycleMachine.canCaptureFrames() &&
                activeMediaProjectionSession &&
                cfg.mode != ScreenVisionMode.MANUAL &&
                (boundServiceGeneration == 0L || frame.sessionGeneration == boundServiceGeneration) &&
                (frame.sequenceNumber == 0L || frame.sequenceNumber > lastEnqueuedSequence)
            if (active && frame.sequenceNumber > 0L) {
                lastEnqueuedSequence = frame.sequenceNumber
            }
            active to lifecycleMachine.sessionGeneration
        }

        if (!shouldAccept) {
            recycleBitmapSafely(frame.bitmap)
            return
        }

        perfTracker.recordCapture(frame.captureDurationMs)
        enqueueFrameWork(
            PendingFrameWork(
                capturedFrame = frame,
                expectedManagerGen = managerGen,
                query = null,
                forceAnalyze = false,
                isManual = false
            )
        )
    }

    private fun enqueueFrameWork(work: PendingFrameWork) {
        synchronized(sessionLock) {
            if (!isGenerationActive(work.expectedManagerGen)) {
                recycleBitmapSafely(work.capturedFrame?.bitmap)
                return
            }
            ensurePipelineWorkerLocked()
        }
        val droppedCount = frameQueue.enqueue(work)
        if (droppedCount > 0) {
            repeat(droppedCount) { perfTracker.recordDroppedQueueFull() }
        }
        workSignal.trySend(Unit)
    }

    private fun ensurePipelineWorkerLocked() {
        if (workerJob?.isActive == true) return
        workerJob = scope.launch {
            while (isActive) {
                val nextWork = frameQueue.poll()
                if (nextWork == null) {
                    val received = workSignal.receiveCatching()
                    if (received.isClosed) break
                    continue
                }
                snapshotMutex.withLock {
                    processWorkItemSafe(nextWork)
                }
            }
        }
    }

    private fun handleServiceLifecycleChanged(
        serviceState: CaptureLifecycleState,
        serviceGen: Long,
        reason: String?
    ) {
        if (!activeMediaProjectionSession) return
        if (serviceGen > 0L && serviceGen < expectedServiceMinGeneration) return

        when (serviceState) {
            CaptureLifecycleState.STARTING -> {
                synchronized(sessionLock) {
                    boundServiceGeneration = serviceGen
                }
                _uiState.update { it.copy(lifecycleState = CaptureLifecycleState.STARTING) }
            }

            CaptureLifecycleState.ACTIVE -> {
                synchronized(sessionLock) {
                    boundServiceGeneration = serviceGen
                    val mgrGen = lifecycleMachine.sessionGeneration
                    when (lifecycleMachine.currentState) {
                        CaptureLifecycleState.STARTING -> lifecycleMachine.markActive(mgrGen)
                        CaptureLifecycleState.PAUSED -> lifecycleMachine.tryResume()
                        else -> Unit
                    }
                    ensurePipelineWorkerLocked()
                }
                _uiState.update {
                    it.copy(
                        status = ScreenVisionStatus.ACTIVE,
                        lifecycleState = CaptureLifecycleState.ACTIVE,
                        lastError = null
                    )
                }
                val cfg = _uiState.value.config
                if (cfg.mode != ScreenVisionMode.MANUAL && loopJob?.isActive != true) {
                    startObserverLoop(lifecycleMachine.sessionGeneration)
                }
            }

            CaptureLifecycleState.PAUSED -> {
                pauseFromServiceCallback()
            }

            CaptureLifecycleState.STOPPING -> {
                synchronized(sessionLock) {
                    if (lifecycleMachine.isSessionBusy()) {
                        lifecycleMachine.beginStop(reason)
                    }
                }
                _uiState.update { it.copy(lifecycleState = CaptureLifecycleState.STOPPING) }
            }

            CaptureLifecycleState.STOPPED -> {
                if (lifecycleMachine.isSessionBusy() || _uiState.value.status != ScreenVisionStatus.IDLE) {
                    stopSessionInternal(reason = reason, fromServiceCallback = true)
                }
            }

            CaptureLifecycleState.IDLE -> Unit
        }
    }

    private fun pauseFromServiceCallback() {
        synchronized(sessionLock) {
            if (lifecycleMachine.currentState == CaptureLifecycleState.ACTIVE) {
                lifecycleMachine.tryPause()
            }
            cancelPassiveJobsLocked()
            frameQueue.clear()
        }
        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.PAUSED,
                lifecycleState = CaptureLifecycleState.PAUSED,
                previewBitmap = null,
                metrics = perfTracker.snapshot()
            )
        }
    }

    /**
     * Single observer timer synchronized with `onFrameCaptured`:
     * - In MediaProjection mode, avoids copying `latestFrame` when `sequenceNumber` was already delivered
     *   by `onFrameCaptured`, eliminating redundant bitmap clones and duplicate evaluations.
     * - In Accessibility-only mode, triggers lightweight UI tree snapshots at `intervalMs`.
     */
    private fun startObserverLoop(expectedGen: Long) {
        loopJob?.cancel()
        loopJob = scope.launch {
            while (isActive && isGenerationActive(expectedGen)) {
                val cfg = _uiState.value.config
                if (cfg.mode != ScreenVisionMode.MANUAL) {
                    if (activeMediaProjectionSession) {
                        val latestSeq = JarvisScreenCaptureService.latestFrameSequence()
                        if (latestSeq > 0L && latestSeq > lastEnqueuedSequence && latestSeq > lastProcessedSequence) {
                            val pullStartNs = System.nanoTime()
                            val frameCopy = JarvisScreenCaptureService.copyLatestBitmap(boundServiceGeneration.takeIf { it > 0L })
                            if (frameCopy != null) {
                                val pullMs = ((System.nanoTime() - pullStartNs) / 1_000_000L).coerceAtLeast(0L)
                                perfTracker.recordCapture(maxOf(frameCopy.captureDurationMs, pullMs))
                                synchronized(sessionLock) {
                                    lastEnqueuedSequence = maxOf(lastEnqueuedSequence, frameCopy.sequenceNumber)
                                }
                                enqueueFrameWork(
                                    PendingFrameWork(
                                        capturedFrame = frameCopy,
                                        expectedManagerGen = expectedGen,
                                        query = null,
                                        forceAnalyze = false,
                                        isManual = false
                                    )
                                )
                            }
                        }
                    } else if (frameQueue.size() == 0) {
                        enqueueFrameWork(
                            PendingFrameWork(
                                capturedFrame = null,
                                expectedManagerGen = expectedGen,
                                query = null,
                                forceAnalyze = false,
                                isManual = false
                            )
                        )
                    }
                }
                delay(_uiState.value.config.intervalMs.coerceIn(2000L, 30_000L))
            }
        }
    }

    private suspend fun processWorkItemSafe(work: PendingFrameWork) {
        try {
            processSnapshotLocked(work)
        } catch (ce: CancellationException) {
            recycleBitmapSafely(work.capturedFrame?.bitmap)
            throw ce
        } catch (oom: OutOfMemoryError) {
            recycleBitmapSafely(work.capturedFrame?.bitmap)
            JarvisScreenCaptureService.clearLatestFrame()
            perfTracker.recordError("Mémoire insuffisante pendant le traitement de la capture.")
            JarvisLogger.w(TAG, "OOM during ScreenVision pipeline: ${oom.message}")
            _uiState.update {
                it.copy(
                    previewBitmap = null,
                    metrics = perfTracker.snapshot(),
                    lastError = "Mémoire limitée : image ignorée sans interrompre la session."
                )
            }
        } catch (e: Exception) {
            recycleBitmapSafely(work.capturedFrame?.bitmap)
            val errMsg = "Erreur de traitement (${e.javaClass.simpleName}) : capture ignorée."
            perfTracker.recordError(errMsg)
            JarvisLogger.w(TAG, "Non-fatal pipeline error: ${e.message}")
            _uiState.update { state ->
                val recoveredStatus = if (state.status == ScreenVisionStatus.ANALYZING) ScreenVisionStatus.ACTIVE else state.status
                state.copy(
                    status = recoveredStatus,
                    metrics = perfTracker.snapshot(),
                    lastError = errMsg
                )
            }
        }
    }

    private suspend fun processSnapshotLocked(work: PendingFrameWork) {
        val capturedFrame = work.capturedFrame
        var rawBitmap = capturedFrame?.bitmap
        var redactionBitmap: Bitmap? = null

        try {
            if (!isGenerationActive(work.expectedManagerGen)) {
                return
            }
            if (rawBitmap != null && rawBitmap.isRecycled) {
                return
            }

            // Skip redundant processing of an already processed frame sequence unless forced manually
            val seq = capturedFrame?.sequenceNumber ?: 0L
            if (!work.forceAnalyze && seq > 0L && seq <= lastProcessedSequence) {
                perfTracker.recordSkippedUnchanged()
                _uiState.update {
                    it.copy(
                        framesSkippedUnchanged = it.framesSkippedUnchanged + 1,
                        metrics = perfTracker.snapshot()
                    )
                }
                return
            }

            val state = _uiState.value
            val cfg = state.config
            val accessibilityService = JarvisAccessibilityService.instance
            val accessSnapshot = accessibilityService?.refreshSnapshot()
                ?: AccessibilitySnapshot(isAccessibilityReliable = false)
            val isAccessibilityEnabled = (accessibilityService != null) && accessSnapshot.isAccessibilityReliable

            val width = capturedFrame?.width ?: 0
            val height = capturedFrame?.height ?: 0
            val orientation = capturedFrame?.orientation ?: "portrait"

            // 1. Cheap perceptual change detection BEFORE OCR, pixel masking, or AI
            val (changed, diffRatio) = changeDetector.evaluate(
                bitmap = rawBitmap,
                width = width,
                height = height,
                orientation = orientation,
                packageName = accessSnapshot.packageName,
                visibleText = accessSnapshot.combinedText,
                threshold = cfg.changeThreshold,
                precomputedLumaGrid = capturedFrame?.lumaGrid
            )

            if (seq > 0L) {
                lastProcessedSequence = maxOf(lastProcessedSequence, seq)
            }

            if (!changed && !work.forceAnalyze) {
                perfTracker.recordSkippedUnchanged()
                _uiState.update {
                    it.copy(
                        framesSkippedUnchanged = it.framesSkippedUnchanged + 1,
                        metrics = perfTracker.snapshot()
                    )
                }
                return
            }

            // 2. Stage 1 OCR (reusing persistent ML Kit client off the main thread)
            val ocrStartNs = System.nanoTime()
            val ocr = ocrProcessor.extractText(rawBitmap, accessSnapshot.combinedText)
            val ocrMs = ((System.nanoTime() - ocrStartNs) / 1_000_000L).coerceAtLeast(0L)
            perfTracker.recordOcr(ocrMs)

            if (!isGenerationActive(work.expectedManagerGen)) return

            // 3. Mandatory Privacy Audit & Sensitive Localization BEFORE any preview or remote upload
            val initialVerdict = ScreenPrivacyFilter.audit(
                packageName = accessSnapshot.packageName,
                appTitle = accessSnapshot.appTitle,
                rawText = ocr.text,
                elements = accessSnapshot.elements,
                isFlagSecure = (capturedFrame?.isFlagSecureSuspected == true) || accessSnapshot.isFlagSecureSuspected,
                containsPasswordField = accessSnapshot.containsPasswordField,
                ocrRegions = ocr.regions,
                isAccessibilityEnabled = isAccessibilityEnabled,
                bitmapWidth = width,
                bitmapHeight = height,
                displayWidth = accessSnapshot.displayWidth,
                displayHeight = accessSnapshot.displayHeight
            )

            if (!initialVerdict.allowed) {
                JarvisScreenCaptureService.clearLatestFrame()
                if (!isGenerationActive(work.expectedManagerGen)) return
                _uiState.update {
                    it.copy(
                        status = ScreenVisionStatus.BLOCKED_PRIVACY,
                        activePackage = accessSnapshot.packageName,
                        activeAppTitle = accessSnapshot.appTitle,
                        previewBitmap = null,
                        lastOcrText = "",
                        lastPrivacyBlockReason = initialVerdict.reason,
                        metrics = perfTracker.snapshot(),
                        frameMetadata = ScreenFrameMetadata(width, height, orientation, System.currentTimeMillis(), diffRatio, true)
                    )
                }
                return
            }

            // 4. Stage 3 Pixel Masking on localized sensitive regions
            val redactionResult = if (
                rawBitmap != null &&
                !rawBitmap.isRecycled &&
                initialVerdict.detectedRegions.isNotEmpty() &&
                !initialVerdict.unlocalizedSensitive
            ) {
                ScreenPixelRedactor.redactBitmapRegions(rawBitmap, initialVerdict.detectedRegions)
            } else null
            redactionBitmap = redactionResult?.sanitizedBitmap

            // 5. Stage 4 & 5 Transmission Authorization
            val auth = ScreenPixelRedactor.authorizeTransmission(
                verdict = initialVerdict,
                redaction = redactionResult,
                hasBitmap = rawBitmap != null && !rawBitmap.isRecycled,
                ocrEngineUsed = ocr.ocrEngineUsed,
                allowRemoteAiRequested = cfg.allowRemoteAi
            )
            val verdict = initialVerdict.copy(transmissionAuth = auth)

            // Never cache unmasked sensitive or unknown-app frames inside JarvisScreenCaptureService.latestFrame
            if (!auth.allowedPreview || !verdict.activeAppReliable || verdict.detectedRegions.isNotEmpty() || verdict.unlocalizedSensitive) {
                JarvisScreenCaptureService.clearLatestFrame()
            }

            if (!isGenerationActive(work.expectedManagerGen)) return

            val smartEvents = contextManager.detectSmartEvents(
                packageName = accessSnapshot.packageName,
                appTitle = accessSnapshot.appTitle,
                sanitizedText = verdict.sanitizedText,
                elements = verdict.sanitizedElements
            )
            val effectiveDimW = if (width > 0) width else accessSnapshot.displayWidth
            val effectiveDimH = if (height > 0) height else accessSnapshot.displayHeight
            val visualDelta = contextManager.compareWithPrevious(
                packageName = accessSnapshot.packageName,
                appTitle = accessSnapshot.appTitle,
                sanitizedText = verdict.sanitizedText,
                elements = verdict.sanitizedElements,
                diffRatio = diffRatio
            )

            // 6. Mode & Frequency-limit gating
            val modeWantsAnalysis = work.forceAnalyze ||
                cfg.mode == ScreenVisionMode.CONTINUOUS ||
                (cfg.mode == ScreenVisionMode.SMART && smartEvents.isNotEmpty())

            val shouldRunAnalysis = if (modeWantsAnalysis && !work.isManual) {
                val allowedByCooldown = rateLimiter.allowPassiveAnalysis(cfg.minAnalysisIntervalMs)
                if (!allowedByCooldown) {
                    perfTracker.recordThrottled()
                }
                allowedByCooldown
            } else {
                modeWantsAnalysis
            }

            val online = checkNetworkOnline()
            val remotePermittedByPolicy = shouldRunAnalysis &&
                online &&
                (auth.allowedRemoteText || auth.allowedRemoteImage)

            var remoteRateLimited = false
            val allowRemoteForThisCall = if (remotePermittedByPolicy) {
                val acquired = rateLimiter.tryAcquireRemoteCall(cfg.maxRemoteCallsPerMinute)
                if (!acquired) {
                    remoteRateLimited = true
                    perfTracker.recordRemoteRateLimited()
                }
                acquired
            } else {
                false
            }

            val sourceBitmapForSafeUse: Bitmap? = redactionBitmap ?: rawBitmap

            // Encode JPEG/PNG Base64 ONLY if remote image transmission is genuinely authorized and within rate limit
            val hasMaskedVisualRegions = verdict.detectedRegions.isNotEmpty()
            val encodedImage = if (
                allowRemoteForThisCall &&
                auth.allowedRemoteImage &&
                sourceBitmapForSafeUse != null &&
                !sourceBitmapForSafeUse.isRecycled
            ) {
                if (hasMaskedVisualRegions) {
                    JarvisScreenCaptureService.encodeBitmapToPngBase64(sourceBitmapForSafeUse)
                } else {
                    val effectiveQuality = if (perfTracker.snapshot().memoryUsagePercent >= 72) {
                        cfg.jpegQuality.coerceAtMost(56)
                    } else {
                        cfg.jpegQuality
                    }
                    JarvisScreenCaptureService.encodeBitmapToJpegBase64(sourceBitmapForSafeUse, effectiveQuality)
                }
            } else null
            val encodedMimeType = if (hasMaskedVisualRegions) "image/png" else "image/jpeg"

            // Transfer ownership directly to previewBitmap (eliminating an extra full ARGB_8888 bitmap copy)
            val previewCopy: Bitmap? = if (
                cfg.showPreview &&
                auth.allowedPreview &&
                sourceBitmapForSafeUse != null &&
                !sourceBitmapForSafeUse.isRecycled
            ) {
                if (sourceBitmapForSafeUse === redactionBitmap) {
                    val handed = redactionBitmap
                    redactionBitmap = null
                    handed
                } else {
                    val handed = rawBitmap
                    rawBitmap = null
                    handed
                }
            } else null

            // Recycle any remaining unused bitmap right now before AI call
            recycleBitmapSafely(redactionBitmap)
            redactionBitmap = null
            recycleBitmapSafely(rawBitmap)
            rawBitmap = null

            if (!isGenerationActive(work.expectedManagerGen)) return

            val displayTitle = if (verdict.activeAppReliable) accessSnapshot.appTitle else "Application non identifiée"
            _uiState.update {
                it.copy(
                    status = if (shouldRunAnalysis) ScreenVisionStatus.ANALYZING else ScreenVisionStatus.ACTIVE,
                    lifecycleState = lifecycleMachine.currentState,
                    activePackage = accessSnapshot.packageName,
                    activeAppTitle = displayTitle,
                    previewBitmap = previewCopy,
                    lastOcrText = if (auth.allowedLocalAnalysis) verdict.sanitizedText else "",
                    visibleElementsCount = verdict.sanitizedElements.size,
                    framesProcessed = it.framesProcessed + 1,
                    metrics = perfTracker.snapshot(),
                    isOnline = online,
                    lastPrivacyBlockReason = auth.reason,
                    lastError = null,
                    smartEvents = contextManager.getEvents(),
                    frameMetadata = ScreenFrameMetadata(width, height, orientation, System.currentTimeMillis(), diffRatio, false)
                )
            }

            if (shouldRunAnalysis && isGenerationActive(work.expectedManagerGen)) {
                val effectiveQuery = work.query ?: when (cfg.mode) {
                    ScreenVisionMode.SMART -> "Événement détecté (${smartEvents.firstOrNull()?.title ?: "changement"}). Résume ce qui est affiché et propose une aide prudente."
                    else -> "Résume les éléments essentiels actuellement visibles sur l'écran."
                }
                val analysisStartNs = System.nanoTime()
                val record = analysisEngine.analyze(
                    query = effectiveQuery,
                    mode = cfg.mode,
                    packageName = accessSnapshot.packageName,
                    appTitle = displayTitle,
                    verdict = verdict,
                    ocrEngineUsed = ocr.ocrEngineUsed,
                    imageBase64 = encodedImage,
                    imageMimeType = encodedMimeType,
                    previousContext = contextManager.buildPreviousContextSummary(),
                    allowRemoteAi = allowRemoteForThisCall,
                    isOnline = online,
                    isPassiveObservation = !work.isManual,
                    frameWidth = effectiveDimW,
                    frameHeight = effectiveDimH,
                    delta = visualDelta
                )
                val analysisMs = ((System.nanoTime() - analysisStartNs) / 1_000_000L).coerceAtLeast(0L)
                perfTracker.recordAnalysis(
                    durationMs = analysisMs,
                    isRemote = record.analysisSource == AnalysisSource.REMOTE_AI
                )

                if (!isGenerationActive(work.expectedManagerGen)) return
                val finalRecord = if (remoteRateLimited && record.remoteAiUnavailableReason.isNullOrBlank()) {
                    record.copy(
                        remoteAiUnavailableReason = "Limite de fréquence réseau atteinte (${cfg.maxRemoteCallsPerMinute}/min) : analyse effectuée localement."
                    )
                } else {
                    record
                }

                val updatedHistory = contextManager.recordAnalysis(finalRecord)
                _uiState.update { current ->
                    current.copy(
                        status = if (current.status == ScreenVisionStatus.ANALYZING) ScreenVisionStatus.ACTIVE else current.status,
                        latestAnalysis = finalRecord,
                        history = updatedHistory,
                        metrics = perfTracker.snapshot()
                    )
                }
            }
        } finally {
            recycleBitmapSafely(redactionBitmap)
            recycleBitmapSafely(rawBitmap)
        }
    }

    private fun stopSessionInternal(reason: String?, fromServiceCallback: Boolean): Boolean {
        val stoppedMediaProjection: Boolean
        synchronized(sessionLock) {
            stoppedMediaProjection = stopSessionLocked(reason, fromServiceCallback)
        }

        if (!fromServiceCallback && stoppedMediaProjection && JarvisScreenCaptureService.state.value.isRunning) {
            JarvisScreenCaptureService.sendAction(context, JarvisScreenCaptureService.ACTION_STOP)
        } else {
            JarvisScreenCaptureService.clearLatestFrame()
        }

        _uiState.update {
            it.copy(
                status = ScreenVisionStatus.IDLE,
                lifecycleState = CaptureLifecycleState.STOPPED,
                previewBitmap = null,
                lastPrivacyBlockReason = null,
                lastError = reason ?: it.lastError,
                metrics = perfTracker.snapshot(),
                permissions = it.permissions.copy(hasMediaProjectionConsent = false)
            )
        }
        return true
    }

    private fun stopSessionLocked(reason: String?, fromServiceCallback: Boolean): Boolean {
        val wasMediaProjection = activeMediaProjectionSession
        if (lifecycleMachine.isSessionBusy()) {
            lifecycleMachine.beginStop(reason)
        }
        cancelPassiveJobsLocked()
        frameQueue.clear()
        changeDetector.reset()
        rateLimiter.reset()
        activeMediaProjectionSession = false
        boundServiceGeneration = 0L
        lastEnqueuedSequence = 0L
        lastProcessedSequence = 0L
        lifecycleMachine.completeStop(reason)
        if (!fromServiceCallback && !wasMediaProjection) {
            JarvisScreenCaptureService.clearLatestFrame()
        }
        return wasMediaProjection
    }

    private fun cancelPassiveJobsLocked() {
        loopJob?.cancel()
        loopJob = null
    }

    private fun resolveEffectiveMaxWidth(cfg: ScreenVisionConfig): Int {
        if (!cfg.adaptiveResolution) return cfg.maxWidthPx
        val isLowRam = try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            am?.isLowRamDevice == true
        } catch (_: Exception) {
            false
        }
        val highMemUsage = perfTracker.snapshot().memoryUsagePercent >= 72
        return if (isLowRam || highMemUsage) {
            cfg.maxWidthPx.coerceAtMost(LOW_MEMORY_MAX_WIDTH_PX)
        } else {
            cfg.maxWidthPx
        }
    }

    private fun isGenerationActive(expectedManagerGen: Long): Boolean =
        lifecycleMachine.canCaptureFrames() && lifecycleMachine.sessionGeneration == expectedManagerGen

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
        private const val LOW_MEMORY_MAX_WIDTH_PX = 540
    }
}
