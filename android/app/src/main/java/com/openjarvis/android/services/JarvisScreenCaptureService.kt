package com.openjarvis.android.services

import android.app.Activity
import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import com.openjarvis.android.MainActivity
import com.openjarvis.android.R
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.vision.CaptureLifecycleMachine
import com.openjarvis.android.vision.CaptureLifecycleState
import com.openjarvis.android.vision.ScreenChangeDetector
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.roundToInt

/**
 * Android 8–15 (API 26–35) compliant foreground MediaProjection screen capture service.
 *
 * Stability & ownership guarantees:
 * - Controlled lifecycle state machine: IDLE -> STARTING -> ACTIVE <-> PAUSED -> STOPPING -> STOPPED.
 * - Rejects overlapping capture sessions and cleanly tears down stale sessions via generation tokens.
 * - Exclusive bitmap ownership: `latestFrame.bitmap` stays private to the service; external callers
 *   and frame callbacks receive independent immutable copies so concurrent recycling never happens.
 * - Safe ImageReader + row-stride extraction with strict `try/finally { image.close() }`.
 * - Reconfigures VirtualDisplay via `resize()` + `setSurface()` on rotation/resolution changes.
 * - Enforces foreground service start & callback registration before MediaProjection capture (API 34+).
 */
class JarvisScreenCaptureService : Service() {

    data class CapturedFrame(
        val bitmap: Bitmap,
        val width: Int,
        val height: Int,
        val orientation: String,
        val capturedAtMs: Long,
        val isFlagSecureSuspected: Boolean,
        val sessionGeneration: Long = 0L,
        val sequenceNumber: Long = 0L,
        val lumaGrid: IntArray? = null,
        val captureDurationMs: Long = 0L
    )

    data class ServiceState(
        val lifecycleState: CaptureLifecycleState = CaptureLifecycleState.IDLE,
        val isRunning: Boolean = false,
        val isPaused: Boolean = false,
        val width: Int = 0,
        val height: Int = 0,
        val orientation: String = "portrait",
        val sessionGeneration: Long = 0L,
        val errorMessage: String? = null
    )

    private val lifecycleLock = Any()

    @Volatile
    private var mediaProjection: MediaProjection? = null

    @Volatile
    private var virtualDisplay: VirtualDisplay? = null

    @Volatile
    private var imageReader: ImageReader? = null

    @Volatile
    private var captureThread: HandlerThread? = null

    @Volatile
    private var captureHandler: Handler? = null

    private val activeGeneration = AtomicLong(0L)
    private val frameSequence = AtomicLong(0L)

    @Volatile
    private var maxWidthPx: Int = DEFAULT_MAX_WIDTH

    @Volatile
    private var minFrameIntervalMs: Long = DEFAULT_MIN_INTERVAL_MS

    @Volatile
    private var lastFrameAcceptedAtMs: Long = 0L

    @Volatile
    private var currentWidth: Int = 0

    @Volatile
    private var currentHeight: Int = 0

    @Volatile
    private var currentDensity: Int = DisplayMetrics.DENSITY_DEFAULT

    private var activeProjectionCallback: MediaProjection.Callback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> handleActionStart(intent)
            ACTION_PAUSE -> handleActionPause()
            ACTION_RESUME -> handleActionResume()
            ACTION_UPDATE_CONFIG -> handleActionUpdateConfig(intent)
            ACTION_CAPTURE_NOW -> handleActionCaptureNow()
            ACTION_STOP -> stopCaptureAndSelf(reason = null, stopService = true)
            null -> {
                // Unexpected restart by system with null intent without MediaProjection consent
                JarvisLogger.w(TAG, "Service restarted without MediaProjection intent; stopping cleanly.")
                stopCaptureAndSelf("Session interrompue par le système.", stopService = true)
            }
        }
        return START_NOT_STICKY
    }

    private fun handleActionStart(intent: Intent) {
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        val resultData = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_RESULT_DATA)
        }
        maxWidthPx = intent.getIntExtra(EXTRA_MAX_WIDTH, DEFAULT_MAX_WIDTH).coerceIn(480, 1280)
        minFrameIntervalMs = intent.getLongExtra(EXTRA_MIN_INTERVAL_MS, DEFAULT_MIN_INTERVAL_MS).coerceIn(1000L, 30_000L)

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            JarvisLogger.w(TAG, "Rejected screen capture start without valid MediaProjection consent.")
            synchronized(lifecycleLock) {
                if (!lifecycleMachine.isSessionBusy()) {
                    publishServiceState(
                        ServiceState(
                            lifecycleState = CaptureLifecycleState.IDLE,
                            isRunning = false,
                            errorMessage = "Autorisation MediaProjection absente ou refusée."
                        )
                    )
                }
            }
            if (!lifecycleMachine.isSessionBusy()) {
                stopForegroundCompat()
                stopSelf()
            }
            return
        }

        val newGen: Long = synchronized(lifecycleLock) {
            if (lifecycleMachine.isSessionBusy()) {
                JarvisLogger.i(TAG, "Existing capture session detected (${lifecycleMachine.currentState}); tearing down before restart.")
                teardownResourcesLocked(reason = "Remplacement par une nouvelle session.")
            }
            lifecycleMachine.tryStart("Démarrage MediaProjection") ?: return
        }

        activeGeneration.set(newGen)
        frameSequence.set(0L)
        lastFrameAcceptedAtMs = 0L

        publishServiceState(
            ServiceState(
                lifecycleState = CaptureLifecycleState.STARTING,
                isRunning = false,
                isPaused = false,
                sessionGeneration = newGen,
                errorMessage = null
            )
        )
        notifyLifecycleCallbacks(CaptureLifecycleState.STARTING, newGen, null)

        // Android 14+ (API 34+) strictly requires calling startForeground(..., MEDIA_PROJECTION)
        // BEFORE calling MediaProjectionManager.getMediaProjection().
        try {
            startMediaProjectionForeground(paused = false)
        } catch (e: Exception) {
            val msg = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && e is ForegroundServiceStartNotAllowedException) {
                "Service au premier plan refusé par Android (${e.javaClass.simpleName})."
            } else {
                "Impossible de démarrer le service de capture au premier plan : ${e.javaClass.simpleName}."
            }
            JarvisLogger.e(TAG, msg, e)
            failStartupAndStop(newGen, msg)
            return
        }

        initializeProjection(newGen, resultCode, resultData)
    }

    private fun handleActionPause() {
        val gen: Long
        synchronized(lifecycleLock) {
            if (!lifecycleMachine.tryPause()) return
            gen = lifecycleMachine.sessionGeneration
        }
        clearLatestFrame()
        updateNotificationSafe(paused = true)
        publishServiceState(
            _state.value.copy(
                lifecycleState = CaptureLifecycleState.PAUSED,
                isRunning = true,
                isPaused = true,
                sessionGeneration = gen
            )
        )
        onSessionStatusChanged?.invoke(true, false)
        notifyLifecycleCallbacks(CaptureLifecycleState.PAUSED, gen, null)
    }

    private fun handleActionResume() {
        val gen: Long
        synchronized(lifecycleLock) {
            if (mediaProjection == null || virtualDisplay == null) {
                JarvisLogger.w(TAG, "Cannot resume capture: MediaProjection no longer active.")
                return
            }
            if (!lifecycleMachine.tryResume()) return
            gen = lifecycleMachine.sessionGeneration
        }
        lastFrameAcceptedAtMs = 0L
        updateNotificationSafe(paused = false)
        publishServiceState(
            _state.value.copy(
                lifecycleState = CaptureLifecycleState.ACTIVE,
                isRunning = true,
                isPaused = false,
                sessionGeneration = gen,
                errorMessage = null
            )
        )
        onSessionStatusChanged?.invoke(false, false)
        notifyLifecycleCallbacks(CaptureLifecycleState.ACTIVE, gen, null)
    }

    private fun handleActionUpdateConfig(intent: Intent) {
        maxWidthPx = intent.getIntExtra(EXTRA_MAX_WIDTH, maxWidthPx).coerceIn(480, 1280)
        minFrameIntervalMs = intent.getLongExtra(EXTRA_MIN_INTERVAL_MS, minFrameIntervalMs).coerceIn(1000L, 30_000L)
        val gen = activeGeneration.get()
        if (mediaProjection != null && (lifecycleMachine.currentState == CaptureLifecycleState.ACTIVE || lifecycleMachine.currentState == CaptureLifecycleState.PAUSED)) {
            val (w, h, density) = readDisplaySize()
            currentDensity = density
            reconfigureVirtualDisplay(w, h, gen)
        }
    }

    private fun handleActionCaptureNow() {
        if (lifecycleMachine.canCaptureFrames() && mediaProjection != null) {
            lastFrameAcceptedAtMs = 0L
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val state = lifecycleMachine.currentState
        val gen = activeGeneration.get()
        if (mediaProjection != null && (state == CaptureLifecycleState.ACTIVE || state == CaptureLifecycleState.PAUSED)) {
            val (w, h, density) = readDisplaySize()
            currentDensity = density
            reconfigureVirtualDisplay(w, h, gen)
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        JarvisLogger.i(TAG, "App task removed; releasing screen capture session cleanly.")
        stopCaptureAndSelf("Capture arrêtée suite à la fermeture de l'application.", stopService = true)
        super.onTaskRemoved(rootIntent)
    }

    private fun startMediaProjectionForeground(paused: Boolean) {
        val notification = buildNotification(paused)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun initializeProjection(expectedGen: Long, resultCode: Int, resultData: Intent) {
        try {
            ensureCaptureThread()
            val handler = captureHandler
            if (handler == null) {
                failStartupAndStop(expectedGen, "Thread de capture indisponible.")
                return
            }

            if (lifecycleMachine.currentState != CaptureLifecycleState.STARTING || activeGeneration.get() != expectedGen) {
                failStartupAndStop(expectedGen, "Démarrage annulé avant initialisation MediaProjection.")
                return
            }

            val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val projection = manager.getMediaProjection(resultCode, resultData)
            if (projection == null) {
                failStartupAndStop(expectedGen, "Impossible d'obtenir la session MediaProjection.")
                return
            }

            val callback = object : MediaProjection.Callback() {
                override fun onStop() {
                    if (activeGeneration.get() != expectedGen) return
                    JarvisLogger.i(TAG, "MediaProjection revoked or stopped by system/user (gen=$expectedGen).")
                    stopCaptureAndSelf("Partage d'écran interrompu par l'utilisateur ou le système.", stopService = true)
                }

                override fun onCapturedContentResize(width: Int, height: Int) {
                    if (activeGeneration.get() != expectedGen) return
                    if (width > 0 && height > 0) {
                        JarvisLogger.i(TAG, "Captured content resized: ${width}x${height}")
                        reconfigureVirtualDisplay(width, height, expectedGen)
                    }
                }
            }

            // Mandatory on Android 14+ BEFORE createVirtualDisplay
            projection.registerCallback(callback, handler)

            val (rawW, rawH, density) = readDisplaySize()
            currentDensity = density

            synchronized(lifecycleLock) {
                if (lifecycleMachine.currentState != CaptureLifecycleState.STARTING || activeGeneration.get() != expectedGen) {
                    try {
                        projection.unregisterCallback(callback)
                        projection.stop()
                    } catch (_: Exception) {
                    }
                    return
                }
                mediaProjection = projection
                activeProjectionCallback = callback
                setupVirtualDisplayLocked(rawW, rawH, expectedGen)
                if (!lifecycleMachine.markActive(expectedGen)) {
                    teardownResourcesLocked("Transition vers ACTIVE invalide.")
                    return
                }
            }

            val orientation = if (currentWidth > currentHeight) "landscape" else "portrait"
            publishServiceState(
                ServiceState(
                    lifecycleState = CaptureLifecycleState.ACTIVE,
                    isRunning = true,
                    isPaused = false,
                    width = currentWidth,
                    height = currentHeight,
                    orientation = orientation,
                    sessionGeneration = expectedGen,
                    errorMessage = null
                )
            )
            onSessionStatusChanged?.invoke(false, false)
            notifyLifecycleCallbacks(CaptureLifecycleState.ACTIVE, expectedGen, null)
            JarvisLogger.i(TAG, "Screen capture active (${currentWidth}x${currentHeight}, density=$currentDensity, gen=$expectedGen).")
        } catch (e: SecurityException) {
            JarvisLogger.e(TAG, "MediaProjection security failure", e)
            failStartupAndStop(expectedGen, "Permission MediaProjection refusée ou expirée.")
        } catch (e: Exception) {
            JarvisLogger.e(TAG, "Failed to initialize MediaProjection", e)
            failStartupAndStop(expectedGen, "Erreur MediaProjection : ${e.javaClass.simpleName}")
        }
    }

    private fun failStartupAndStop(expectedGen: Long, message: String) {
        synchronized(lifecycleLock) {
            if (activeGeneration.get() == expectedGen) {
                teardownResourcesLocked(message)
            }
        }
        publishServiceState(
            ServiceState(
                lifecycleState = CaptureLifecycleState.STOPPED,
                isRunning = false,
                isPaused = false,
                sessionGeneration = expectedGen,
                errorMessage = message
            )
        )
        onSessionStatusChanged?.invoke(false, true)
        notifyLifecycleCallbacks(CaptureLifecycleState.STOPPED, expectedGen, message)
        stopForegroundCompat()
        stopSelf()
    }

    private fun reconfigureVirtualDisplay(rawWidth: Int, rawHeight: Int, expectedGen: Long) {
        val (targetW, targetH) = computeScaledSize(rawWidth, rawHeight, maxWidthPx)
        val handler = captureHandler ?: return
        handler.post {
            synchronized(lifecycleLock) {
                val state = lifecycleMachine.currentState
                if (activeGeneration.get() != expectedGen ||
                    (state != CaptureLifecycleState.ACTIVE && state != CaptureLifecycleState.PAUSED)
                ) {
                    return@post
                }
                if (targetW == currentWidth && targetH == currentHeight && virtualDisplay != null && imageReader != null) {
                    return@post
                }
                try {
                    clearLatestFrame()
                    val oldReader = imageReader
                    val newReader = createConfiguredImageReader(targetW, targetH, expectedGen, handler)
                    imageReader = newReader
                    currentWidth = targetW
                    currentHeight = targetH

                    val existingDisplay = virtualDisplay
                    if (existingDisplay != null) {
                        existingDisplay.resize(targetW, targetH, currentDensity)
                        existingDisplay.setSurface(newReader.surface)
                    } else {
                        val projection = mediaProjection ?: run {
                            newReader.close()
                            imageReader = oldReader
                            return@post
                        }
                        virtualDisplay = projection.createVirtualDisplay(
                            VIRTUAL_DISPLAY_NAME,
                            targetW,
                            targetH,
                            currentDensity,
                            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                            newReader.surface,
                            null,
                            handler
                        )
                    }

                    try {
                        oldReader?.setOnImageAvailableListener(null, null)
                        oldReader?.close()
                    } catch (_: Exception) {
                    }

                    val orientation = if (targetW > targetH) "landscape" else "portrait"
                    publishServiceState(
                        _state.value.copy(
                            width = targetW,
                            height = targetH,
                            orientation = orientation
                        )
                    )
                } catch (e: Exception) {
                    JarvisLogger.e(TAG, "Failed to resize VirtualDisplay", e)
                }
            }
        }
    }

    private fun setupVirtualDisplayLocked(rawWidth: Int, rawHeight: Int, expectedGen: Long) {
        val projection = mediaProjection ?: return
        val handler = captureHandler ?: return
        val (targetW, targetH) = computeScaledSize(rawWidth, rawHeight, maxWidthPx)
        currentWidth = targetW
        currentHeight = targetH

        val reader = createConfiguredImageReader(targetW, targetH, expectedGen, handler)
        imageReader = reader

        virtualDisplay = projection.createVirtualDisplay(
            VIRTUAL_DISPLAY_NAME,
            targetW,
            targetH,
            currentDensity,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            handler
        )
    }

    private fun createConfiguredImageReader(
        width: Int,
        height: Int,
        expectedGen: Long,
        handler: Handler
    ): ImageReader {
        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        reader.setOnImageAvailableListener({ r ->
            handleAvailableImage(r, expectedGen)
        }, handler)
        return reader
    }

    private fun handleAvailableImage(reader: ImageReader, expectedGen: Long) {
        val image: Image = try {
            reader.acquireLatestImage() ?: return
        } catch (_: IllegalStateException) {
            return
        } catch (_: Exception) {
            return
        }

        var localBitmap: Bitmap? = null
        val startNs = System.nanoTime()
        try {
            if (activeGeneration.get() != expectedGen ||
                !lifecycleMachine.canCaptureFrames() ||
                reader !== imageReader
            ) {
                return
            }

            val now = System.currentTimeMillis()
            if (now - lastFrameAcceptedAtMs < minFrameIntervalMs) {
                return
            }

            val plane = image.planes.firstOrNull() ?: return
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val imgWidth = image.width
            val imgHeight = image.height
            if (pixelStride <= 0 || imgWidth <= 0 || imgHeight <= 0) return

            buffer.rewind()
            val expectedMinBytes = rowStride * (imgHeight - 1) + imgWidth * pixelStride
            if (buffer.remaining() < expectedMinBytes) {
                return
            }

            localBitmap = extractCleanBitmapFromBuffer(buffer, imgWidth, imgHeight, pixelStride, rowStride)
                ?: return

            // Re-verify active session right before accepting/publishing the decoded bitmap
            if (activeGeneration.get() != expectedGen || !lifecycleMachine.canCaptureFrames()) {
                recycleQuietly(localBitmap)
                localBitmap = null
                return
            }

            lastFrameAcceptedAtMs = now
            val seq = frameSequence.incrementAndGet()
            val (lumaGrid, isBlack) = ScreenChangeDetector.computeLumaGridAndBlackCheck(localBitmap)
            val orientation = if (imgWidth > imgHeight) "landscape" else "portrait"
            val captureMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(0L)

            val serviceFrame = CapturedFrame(
                bitmap = localBitmap,
                width = imgWidth,
                height = imgHeight,
                orientation = orientation,
                capturedAtMs = now,
                isFlagSecureSuspected = isBlack,
                sessionGeneration = expectedGen,
                sequenceNumber = seq,
                lumaGrid = lumaGrid,
                captureDurationMs = captureMs
            )

            // Transfer ownership of `localBitmap` strictly into `latestFrame` inside `frameLock`
            // and clone a separate immutable copy for `onFrameCaptured` so external code NEVER recycles `latestFrame`.
            var listenerCopy: Bitmap? = null
            synchronized(frameLock) {
                if (activeGeneration.get() != expectedGen || !lifecycleMachine.canCaptureFrames()) {
                    recycleQuietly(localBitmap)
                    localBitmap = null
                    return
                }
                val old = latestFrame?.bitmap
                if (old != null && old !== localBitmap && !old.isRecycled) {
                    recycleQuietly(old)
                }
                latestFrame = serviceFrame
                localBitmap = null // Ownership transferred to latestFrame

                if (onFrameCaptured != null) {
                    listenerCopy = try {
                        serviceFrame.bitmap.copy(Bitmap.Config.ARGB_8888, false)
                    } catch (_: OutOfMemoryError) {
                        null
                    } catch (_: Exception) {
                        null
                    }
                }
            }

            val callback = onFrameCaptured
            val copyBmp = listenerCopy
            if (callback != null && copyBmp != null) {
                try {
                    callback.invoke(serviceFrame.copy(bitmap = copyBmp))
                } catch (e: Exception) {
                    recycleQuietly(copyBmp)
                    JarvisLogger.w(TAG, "Frame listener threw exception: ${e.javaClass.simpleName}")
                }
            } else {
                recycleQuietly(copyBmp)
            }
        } catch (oom: OutOfMemoryError) {
            recycleQuietly(localBitmap)
            clearLatestFrame()
            JarvisLogger.w(TAG, "OOM during screen frame extraction; frame dropped safely.")
        } catch (e: Exception) {
            recycleQuietly(localBitmap)
            JarvisLogger.w(TAG, "Frame capture skipped: ${e.javaClass.simpleName}")
        } finally {
            try {
                image.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun extractCleanBitmapFromBuffer(
        buffer: ByteBuffer,
        imgWidth: Int,
        imgHeight: Int,
        pixelStride: Int,
        rowStride: Int
    ): Bitmap? {
        val rowBytes = imgWidth * pixelStride
        val rowPadding = rowStride - rowBytes
        if (rowPadding == 0) {
            val clean = Bitmap.createBitmap(imgWidth, imgHeight, Bitmap.Config.ARGB_8888)
            clean.copyPixelsFromBuffer(buffer)
            return clean
        }

        if (rowPadding > 0 && rowPadding % pixelStride == 0) {
            val paddedWidth = imgWidth + rowPadding / pixelStride
            var paddedBitmap: Bitmap? = null
            return try {
                paddedBitmap = Bitmap.createBitmap(paddedWidth, imgHeight, Bitmap.Config.ARGB_8888)
                paddedBitmap.copyPixelsFromBuffer(buffer)
                Bitmap.createBitmap(paddedBitmap, 0, 0, imgWidth, imgHeight)
            } finally {
                recycleQuietly(paddedBitmap)
            }
        }

        // Unaligned rowStride fallback: compact row-by-row copy avoids BufferUnderflowException
        val compact = ByteBuffer.allocateDirect(rowBytes * imgHeight)
        val rowScratch = ByteArray(rowBytes)
        for (row in 0 until imgHeight) {
            buffer.position(row * rowStride)
            buffer.get(rowScratch, 0, rowBytes)
            compact.put(rowScratch)
        }
        compact.rewind()
        val clean = Bitmap.createBitmap(imgWidth, imgHeight, Bitmap.Config.ARGB_8888)
        clean.copyPixelsFromBuffer(compact)
        return clean
    }

    private fun readDisplaySize(): Triple<Int, Int, Int> {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = wm.maximumWindowMetrics.bounds
            val density = resources.displayMetrics.densityDpi
            Triple(bounds.width().coerceAtLeast(320), bounds.height().coerceAtLeast(480), density)
        } else {
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealMetrics(metrics)
            Triple(metrics.widthPixels.coerceAtLeast(320), metrics.heightPixels.coerceAtLeast(480), metrics.densityDpi)
        }
    }

    private fun ensureCaptureThread() {
        synchronized(lifecycleLock) {
            if (captureThread == null || captureThread?.isAlive == false) {
                val thread = HandlerThread("JarvisScreenCaptureThread").apply { start() }
                captureThread = thread
                captureHandler = Handler(thread.looper)
            }
        }
    }

    private fun teardownResourcesLocked(reason: String?) {
        val wasBusy = lifecycleMachine.isSessionBusy()
        if (wasBusy) {
            lifecycleMachine.beginStop(reason)
        }

        val genBefore = activeGeneration.get()
        // Invalidate current generation immediately so queued ImageReader/Handler runnables exit immediately
        activeGeneration.compareAndSet(genBefore, genBefore + 1L)
        lastFrameAcceptedAtMs = 0L
        currentWidth = 0
        currentHeight = 0

        try {
            imageReader?.setOnImageAvailableListener(null, null)
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null

        try {
            virtualDisplay?.setSurface(null)
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        virtualDisplay = null

        val proj = mediaProjection
        val cb = activeProjectionCallback
        mediaProjection = null
        activeProjectionCallback = null
        if (proj != null) {
            if (cb != null) {
                try {
                    proj.unregisterCallback(cb)
                } catch (_: Exception) {
                }
            }
            try {
                proj.stop()
            } catch (_: Exception) {
            }
        }

        clearLatestFrame()
        lifecycleMachine.completeStop(reason)

        val threadToQuit = captureThread
        captureThread = null
        captureHandler = null
        if (threadToQuit != null) {
            try {
                threadToQuit.quitSafely()
            } catch (_: Exception) {
            }
        }
    }

    private fun stopCaptureAndSelf(reason: String?, stopService: Boolean) {
        val genSnapshot: Long
        val shouldNotify: Boolean
        synchronized(lifecycleLock) {
            val prevState = lifecycleMachine.currentState
            shouldNotify = prevState != CaptureLifecycleState.STOPPED && prevState != CaptureLifecycleState.IDLE
            genSnapshot = lifecycleMachine.sessionGeneration
            teardownResourcesLocked(reason)
        }

        publishServiceState(
            ServiceState(
                lifecycleState = CaptureLifecycleState.STOPPED,
                isRunning = false,
                isPaused = false,
                width = 0,
                height = 0,
                sessionGeneration = genSnapshot,
                errorMessage = reason
            )
        )

        if (shouldNotify) {
            onSessionStatusChanged?.invoke(false, true)
            notifyLifecycleCallbacks(CaptureLifecycleState.STOPPED, genSnapshot, reason)
        }

        stopForegroundCompat()
        if (stopService) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        stopCaptureAndSelf("Service de capture arrêté.", stopService = false)
        super.onDestroy()
    }

    private fun stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "ASSISTANTE — Screen Vision",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Indique lorsqu'une session autorisée de lecture d'écran est active."
                setShowBadge(false)
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }
    }

    private fun updateNotificationSafe(paused: Boolean) {
        try {
            val manager = getSystemService(NotificationManager::class.java)
            manager?.notify(NOTIFICATION_ID, buildNotification(paused))
        } catch (_: Exception) {
        }
    }

    private fun buildNotification(paused: Boolean): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val toggleActionIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, JarvisScreenCaptureService::class.java).apply {
                action = if (paused) ACTION_RESUME else ACTION_PAUSE
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val stopActionIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, JarvisScreenCaptureService::class.java).apply {
                action = ACTION_STOP
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val contentText = if (paused) {
            "Observation d'écran suspendue (aucune image capturée)."
        } else {
            "Observation d'écran active avec votre autorisation."
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("ASSISTANTE · Screen Vision")
            .setContentText(contentText)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, if (paused) "Reprendre" else "Suspendre", toggleActionIntent)
            .addAction(0, "Arrêter", stopActionIntent)
            .build()
    }

    companion object {
        private const val TAG = "JarvisScreenCapture"
        private const val CHANNEL_ID = "jarvis_screen_vision_channel"
        private const val NOTIFICATION_ID = 4108
        private const val VIRTUAL_DISPLAY_NAME = "AssistanteScreenVision"
        private const val DEFAULT_MAX_WIDTH = 720
        private const val DEFAULT_MIN_INTERVAL_MS = 2500L

        const val ACTION_START = "com.openjarvis.android.vision.ACTION_START"
        const val ACTION_PAUSE = "com.openjarvis.android.vision.ACTION_PAUSE"
        const val ACTION_RESUME = "com.openjarvis.android.vision.ACTION_RESUME"
        const val ACTION_STOP = "com.openjarvis.android.vision.ACTION_STOP"
        const val ACTION_CAPTURE_NOW = "com.openjarvis.android.vision.ACTION_CAPTURE_NOW"
        const val ACTION_UPDATE_CONFIG = "com.openjarvis.android.vision.ACTION_UPDATE_CONFIG"

        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        const val EXTRA_MAX_WIDTH = "extra_max_width"
        const val EXTRA_MIN_INTERVAL_MS = "extra_min_interval_ms"

        private val frameLock = Any()
        private val lifecycleMachine = CaptureLifecycleMachine()

        @Volatile
        private var latestFrame: CapturedFrame? = null

        @Volatile
        var onFrameCaptured: ((CapturedFrame) -> Unit)? = null

        @Volatile
        var onSessionStatusChanged: ((paused: Boolean, stopped: Boolean) -> Unit)? = null

        @Volatile
        var onLifecycleChanged: ((CaptureLifecycleState, Long, String?) -> Unit)? = null

        private val _state = MutableStateFlow(ServiceState())
        val state: StateFlow<ServiceState> = _state.asStateFlow()

        private fun publishServiceState(newState: ServiceState) {
            _state.value = newState
        }

        private fun notifyLifecycleCallbacks(state: CaptureLifecycleState, gen: Long, reason: String?) {
            try {
                onLifecycleChanged?.invoke(state, gen, reason)
            } catch (_: Exception) {
            }
        }

        fun start(context: Context, resultCode: Int, data: Intent, maxWidthPx: Int, minIntervalMs: Long) {
            val intent = Intent(context, JarvisScreenCaptureService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_RESULT_CODE, resultCode)
                putExtra(EXTRA_RESULT_DATA, data)
                putExtra(EXTRA_MAX_WIDTH, maxWidthPx)
                putExtra(EXTRA_MIN_INTERVAL_MS, minIntervalMs)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun sendAction(context: Context, action: String) {
            if (!_state.value.isRunning && action != ACTION_START) {
                return
            }
            val intent = Intent(context, JarvisScreenCaptureService::class.java).apply {
                this.action = action
            }
            try {
                context.startService(intent)
            } catch (e: Exception) {
                JarvisLogger.w(TAG, "sendAction($action) ignored: ${e.javaClass.simpleName}")
            }
        }

        fun updateConfig(context: Context, maxWidthPx: Int, minIntervalMs: Long) {
            if (!_state.value.isRunning) return
            val intent = Intent(context, JarvisScreenCaptureService::class.java).apply {
                action = ACTION_UPDATE_CONFIG
                putExtra(EXTRA_MAX_WIDTH, maxWidthPx)
                putExtra(EXTRA_MIN_INTERVAL_MS, minIntervalMs)
            }
            try {
                context.startService(intent)
            } catch (e: Exception) {
                JarvisLogger.w(TAG, "updateConfig ignored: ${e.javaClass.simpleName}")
            }
        }

        /**
         * Returns an independent, non-recycled Bitmap copy exclusively owned by the caller.
         * Returns null when the service is paused, stopping, stopped, or holds no valid frame.
         */
        fun copyLatestBitmap(expectedGeneration: Long? = null): CapturedFrame? = synchronized(frameLock) {
            if (!lifecycleMachine.canCaptureFrames()) return null
            val frame = latestFrame ?: return null
            if (expectedGeneration != null && frame.sessionGeneration != expectedGeneration) return null
            if (frame.bitmap.isRecycled) return null
            val config = frame.bitmap.config ?: Bitmap.Config.ARGB_8888
            return try {
                val cloned = frame.bitmap.copy(config, false) ?: return null
                frame.copy(bitmap = cloned)
            } catch (_: OutOfMemoryError) {
                null
            } catch (_: Exception) {
                null
            }
        }

        fun clearLatestFrame() = synchronized(frameLock) {
            latestFrame?.bitmap?.let { bmp ->
                recycleQuietly(bmp)
            }
            latestFrame = null
        }

        private fun recycleQuietly(bitmap: Bitmap?) {
            if (bitmap != null && !bitmap.isRecycled) {
                try {
                    bitmap.recycle()
                } catch (_: Exception) {
                }
            }
        }

        fun latestFrameSequence(): Long = synchronized(frameLock) {
            latestFrame?.sequenceNumber ?: 0L
        }

        fun encodeBitmapToJpegBase64(bitmap: Bitmap, quality: Int = 68): String {
            if (bitmap.isRecycled) return ""
            val stream = ByteArrayOutputStream(32 * 1024)
            bitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(40, 88), stream)
            val bytes = stream.toByteArray()
            return android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
        }

        fun encodeBitmapToPngBase64(bitmap: Bitmap): String {
            if (bitmap.isRecycled) return ""
            val stream = ByteArrayOutputStream(48 * 1024)
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
            val bytes = stream.toByteArray()
            return android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
        }

        fun computeScaledSize(rawWidth: Int, rawHeight: Int, maxWidth: Int): Pair<Int, Int> {
            val safeW = rawWidth.coerceAtLeast(1)
            val safeH = rawHeight.coerceAtLeast(1)
            if (safeW <= maxWidth) return ensureEven(safeW) to ensureEven(safeH)
            val ratio = maxWidth.toFloat() / safeW.toFloat()
            val targetH = (safeH * ratio).roundToInt().coerceAtLeast(1)
            return ensureEven(maxWidth) to ensureEven(targetH)
        }

        private fun ensureEven(v: Int): Int = if (v % 2 == 0) v else (v - 1).coerceAtLeast(2)
    }
}
