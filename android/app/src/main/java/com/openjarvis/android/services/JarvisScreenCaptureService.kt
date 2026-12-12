package com.openjarvis.android.services

import android.app.Activity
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
import com.openjarvis.android.vision.ScreenChangeDetector
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

/**
 * Android 14+ compliant foreground MediaProjection screen capture service.
 * - NEVER starts capturing without an explicit user-granted MediaProjection result Intent.
 * - Uses ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION inside onStartCommand().
 * - Decodes ImageReader frames off the main thread via a dedicated HandlerThread.
 * - Crops exact row-stride padding and downscales frames to limit CPU/RAM consumption.
 * - Reconfigures VirtualDisplay cleanly on orientation or resolution changes.
 * - Exposes Pause / Resume / Stop actions directly in the persistent notification.
 * - Holds frames strictly in volatile RAM and releases every buffer immediately on pause/stop/destroy.
 */
class JarvisScreenCaptureService : Service() {

    data class CapturedFrame(
        val bitmap: Bitmap,
        val width: Int,
        val height: Int,
        val orientation: String,
        val capturedAtMs: Long,
        val isFlagSecureSuspected: Boolean
    )

    data class ServiceState(
        val isRunning: Boolean = false,
        val isPaused: Boolean = false,
        val width: Int = 0,
        val height: Int = 0,
        val orientation: String = "portrait",
        val errorMessage: String? = null
    )

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var captureThread: HandlerThread? = null
    private var captureHandler: Handler? = null

    @Volatile
    private var isPaused: Boolean = false

    @Volatile
    private var maxWidthPx: Int = DEFAULT_MAX_WIDTH

    @Volatile
    private var minFrameIntervalMs: Long = DEFAULT_MIN_INTERVAL_MS

    @Volatile
    private var lastFrameAcceptedAtMs: Long = 0L

    private var currentWidth: Int = 0
    private var currentHeight: Int = 0
    private var currentDensity: Int = DisplayMetrics.DENSITY_DEFAULT

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            JarvisLogger.i(TAG, "MediaProjection revoked or stopped by system/user.")
            stopCaptureAndSelf("Partage d'écran arrêté par l'utilisateur ou le système.")
        }

        override fun onCapturedContentResize(width: Int, height: Int) {
            if (width > 0 && height > 0) {
                JarvisLogger.i(TAG, "Captured content resized: ${width}x${height}")
                reconfigureVirtualDisplay(width, height)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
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
                    _state.value = ServiceState(
                        isRunning = false,
                        errorMessage = "Autorisation MediaProjection absente ou refusée."
                    )
                    stopSelf()
                    return START_NOT_STICKY
                }

                startMediaProjectionForeground(paused = false)
                initializeProjection(resultCode, resultData)
            }

            ACTION_PAUSE -> {
                isPaused = true
                clearLatestFrame()
                updateNotification(paused = true)
                _state.value = _state.value.copy(isPaused = true)
                onSessionStatusChanged?.invoke(true, false)
            }

            ACTION_RESUME -> {
                if (mediaProjection != null) {
                    isPaused = false
                    lastFrameAcceptedAtMs = 0L
                    updateNotification(paused = false)
                    _state.value = _state.value.copy(isPaused = false)
                    onSessionStatusChanged?.invoke(false, false)
                }
            }

            ACTION_UPDATE_CONFIG -> {
                maxWidthPx = intent.getIntExtra(EXTRA_MAX_WIDTH, maxWidthPx).coerceIn(480, 1280)
                minFrameIntervalMs = intent.getLongExtra(EXTRA_MIN_INTERVAL_MS, minFrameIntervalMs).coerceIn(1000L, 30_000L)
                if (mediaProjection != null) {
                    val (w, h, _) = readDisplaySize()
                    reconfigureVirtualDisplay(w, h)
                }
            }

            ACTION_CAPTURE_NOW -> {
                if (mediaProjection != null && !isPaused) {
                    lastFrameAcceptedAtMs = 0L
                }
            }

            ACTION_STOP -> {
                stopCaptureAndSelf(null)
            }
        }
        return START_NOT_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (mediaProjection != null) {
            val (w, h, density) = readDisplaySize()
            currentDensity = density
            reconfigureVirtualDisplay(w, h)
        }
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

    private fun initializeProjection(resultCode: Int, resultData: Intent) {
        try {
            releaseProjectionResources()
            ensureCaptureThread()

            val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val projection = manager.getMediaProjection(resultCode, resultData)
            if (projection == null) {
                stopCaptureAndSelf("Impossible d'obtenir la session MediaProjection.")
                return
            }
            mediaProjection = projection
            projection.registerCallback(projectionCallback, captureHandler)

            val (rawW, rawH, density) = readDisplaySize()
            currentDensity = density
            isPaused = false
            setupVirtualDisplay(rawW, rawH)
            JarvisLogger.i(TAG, "Screen capture active (${currentWidth}x${currentHeight}, density=$currentDensity).")
        } catch (e: Exception) {
            JarvisLogger.e(TAG, "Failed to initialize MediaProjection", e)
            stopCaptureAndSelf("Erreur MediaProjection : ${e.message}")
        }
    }

    private fun reconfigureVirtualDisplay(rawWidth: Int, rawHeight: Int) {
        val (targetW, targetH) = computeScaledSize(rawWidth, rawHeight, maxWidthPx)
        if (targetW == currentWidth && targetH == currentHeight && virtualDisplay != null) {
            return
        }
        captureHandler?.post {
            try {
                virtualDisplay?.release()
                virtualDisplay = null
                imageReader?.setOnImageAvailableListener(null, null)
                imageReader?.close()
                imageReader = null
                setupVirtualDisplay(rawWidth, rawHeight)
            } catch (e: Exception) {
                JarvisLogger.e(TAG, "Failed to resize VirtualDisplay", e)
            }
        }
    }

    private fun setupVirtualDisplay(rawWidth: Int, rawHeight: Int) {
        val projection = mediaProjection ?: return
        val (targetW, targetH) = computeScaledSize(rawWidth, rawHeight, maxWidthPx)
        currentWidth = targetW
        currentHeight = targetH
        val orientation = if (targetW > targetH) "landscape" else "portrait"

        val reader = ImageReader.newInstance(targetW, targetH, PixelFormat.RGBA_8888, 2)
        reader.setOnImageAvailableListener({ r ->
            handleAvailableImage(r)
        }, captureHandler)
        imageReader = reader

        virtualDisplay = projection.createVirtualDisplay(
            VIRTUAL_DISPLAY_NAME,
            targetW,
            targetH,
            currentDensity,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            captureHandler
        )

        _state.value = ServiceState(
            isRunning = true,
            isPaused = isPaused,
            width = targetW,
            height = targetH,
            orientation = orientation,
            errorMessage = null
        )
    }

    private fun handleAvailableImage(reader: ImageReader) {
        val image: Image = try {
            reader.acquireLatestImage() ?: return
        } catch (_: Exception) {
            return
        }

        try {
            if (isPaused) return
            val now = System.currentTimeMillis()
            if (now - lastFrameAcceptedAtMs < minFrameIntervalMs) return
            lastFrameAcceptedAtMs = now

            val plane = image.planes.firstOrNull() ?: return
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val imgWidth = image.width
            val imgHeight = image.height
            if (pixelStride <= 0 || imgWidth <= 0 || imgHeight <= 0) return

            val rowPadding = rowStride - pixelStride * imgWidth
            val paddedWidth = imgWidth + rowPadding / pixelStride
            val paddedBitmap = Bitmap.createBitmap(paddedWidth, imgHeight, Bitmap.Config.ARGB_8888)
            paddedBitmap.copyPixelsFromBuffer(buffer)

            val cropped = if (paddedWidth != imgWidth) {
                val clean = Bitmap.createBitmap(paddedBitmap, 0, 0, imgWidth, imgHeight)
                paddedBitmap.recycle()
                clean
            } else {
                paddedBitmap
            }

            val isBlack = ScreenChangeDetector.isUniformlyBlack(cropped)
            val orientation = if (imgWidth > imgHeight) "landscape" else "portrait"
            val frame = CapturedFrame(
                bitmap = cropped,
                width = imgWidth,
                height = imgHeight,
                orientation = orientation,
                capturedAtMs = now,
                isFlagSecureSuspected = isBlack
            )

            synchronized(frameLock) {
                latestFrame?.bitmap?.let { old ->
                    if (!old.isRecycled && old !== cropped) {
                        old.recycle()
                    }
                }
                latestFrame = frame
            }
            onFrameCaptured?.invoke(frame)
        } catch (e: Exception) {
            JarvisLogger.w(TAG, "Frame capture skipped: ${e.message}")
        } finally {
            image.close()
        }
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
        if (captureThread == null || captureThread?.isAlive == false) {
            captureThread = HandlerThread("JarvisScreenCaptureThread").apply { start() }
            captureHandler = Handler(captureThread!!.looper)
        }
    }

    private fun releaseProjectionResources() {
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        virtualDisplay = null

        try {
            imageReader?.setOnImageAvailableListener(null, null)
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null

        try {
            mediaProjection?.unregisterCallback(projectionCallback)
            mediaProjection?.stop()
        } catch (_: Exception) {
        }
        mediaProjection = null

        clearLatestFrame()
    }

    private fun stopCaptureAndSelf(reason: String?) {
        releaseProjectionResources()
        captureThread?.quitSafely()
        captureThread = null
        captureHandler = null
        isPaused = false
        _state.value = ServiceState(isRunning = false, isPaused = false, errorMessage = reason)
        onSessionStatusChanged?.invoke(false, true)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        releaseProjectionResources()
        captureThread?.quitSafely()
        captureThread = null
        captureHandler = null
        _state.value = ServiceState(isRunning = false, isPaused = false)
        super.onDestroy()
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
            manager.createNotificationChannel(channel)
        }
    }

    private fun updateNotification(paused: Boolean) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(paused))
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

        @Volatile
        private var latestFrame: CapturedFrame? = null

        @Volatile
        var onFrameCaptured: ((CapturedFrame) -> Unit)? = null

        @Volatile
        var onSessionStatusChanged: ((paused: Boolean, stopped: Boolean) -> Unit)? = null

        private val _state = MutableStateFlow(ServiceState())
        val state: StateFlow<ServiceState> = _state.asStateFlow()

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
            val intent = Intent(context, JarvisScreenCaptureService::class.java).apply {
                this.action = action
            }
            context.startService(intent)
        }

        fun updateConfig(context: Context, maxWidthPx: Int, minIntervalMs: Long) {
            val intent = Intent(context, JarvisScreenCaptureService::class.java).apply {
                action = ACTION_UPDATE_CONFIG
                putExtra(EXTRA_MAX_WIDTH, maxWidthPx)
                putExtra(EXTRA_MIN_INTERVAL_MS, minIntervalMs)
            }
            context.startService(intent)
        }

        fun copyLatestBitmap(): CapturedFrame? = synchronized(frameLock) {
            val frame = latestFrame ?: return null
            if (frame.bitmap.isRecycled) return null
            val config = frame.bitmap.config ?: Bitmap.Config.ARGB_8888
            frame.copy(bitmap = frame.bitmap.copy(config, false))
        }

        fun clearLatestFrame() = synchronized(frameLock) {
            latestFrame?.bitmap?.let { bmp ->
                if (!bmp.isRecycled) bmp.recycle()
            }
            latestFrame = null
        }

        fun encodeBitmapToJpegBase64(bitmap: Bitmap, quality: Int = 68): String {
            val stream = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(40, 88), stream)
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
