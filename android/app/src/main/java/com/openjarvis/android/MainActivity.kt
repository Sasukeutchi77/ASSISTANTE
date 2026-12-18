package com.openjarvis.android

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.permissions.PermissionManager
import com.openjarvis.android.services.VoiceAssistantForegroundService
import com.openjarvis.android.ui.screens.main.MainScreen
import com.openjarvis.android.ui.theme.OpenJarvisTheme
import com.openjarvis.android.vision.ScreenVisionMode

class MainActivity : ComponentActivity() {

    private var pendingVisionMode: ScreenVisionMode = ScreenVisionMode.MANUAL
    private var pendingPermissionCallback: ((Map<String, Boolean>) -> Unit)? = null

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val audioGranted = permissions[android.Manifest.permission.RECORD_AUDIO]
            ?: (ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        JarvisLogger.i("MainActivity", "Runtime permissions updated: audioGranted=$audioGranted")
        if (audioGranted &&
            JarvisApplication.instance.configManager.config.value.wakeWordEnabled &&
            JarvisApplication.instance.configManager.config.value.backgroundListening
        ) {
            VoiceAssistantForegroundService.start(this)
        }
        JarvisApplication.instance.screenVisionManager.refreshPermissions()
        val cb = pendingPermissionCallback
        pendingPermissionCallback = null
        cb?.invoke(permissions)
    }

    private val mediaProjectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        if (result.resultCode == Activity.RESULT_OK && data != null) {
            JarvisLogger.i("MainActivity", "MediaProjection consent granted for mode=${pendingVisionMode.wireValue}")
            JarvisApplication.instance.screenVisionManager.startWithMediaProjection(
                resultCode = result.resultCode,
                resultData = data,
                mode = pendingVisionMode
            )
        } else {
            JarvisLogger.w("MainActivity", "MediaProjection consent declined by user.")
            JarvisApplication.instance.screenVisionManager.onMediaProjectionDenied()
        }
    }

    /**
     * Just-in-time runtime permission prompt: asks only when a specific feature
     * is triggered by the user and returns current grant state for all requested permissions.
     */
    fun requestRuntimePermissions(
        permissions: Array<String>,
        onResult: (Map<String, Boolean>) -> Unit
    ) {
        val currentStatus = permissions.associateWith { perm ->
            ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED
        }
        val missing = permissions.filter { perm -> currentStatus[perm] != true }
        if (missing.isEmpty()) {
            onResult(currentStatus)
            return
        }
        missing.forEach { perm -> PermissionManager.markPermissionRequested(this, perm) }
        pendingPermissionCallback = { grantedMap ->
            val merged = permissions.associateWith { perm ->
                grantedMap[perm]
                    ?: (ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED)
            }
            onResult(merged)
        }
        permissionLauncher.launch(missing.toTypedArray())
    }

    /**
     * Prompts the Android system MediaProjection consent dialog for Real-Time Screen Vision.
     * Never activates screen capture silently.
     */
    fun requestScreenCapturePermission(mode: ScreenVisionMode) {
        pendingVisionMode = mode
        JarvisApplication.instance.screenVisionManager.markAwaitingPermission(mode)
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjectionLauncher.launch(manager.createScreenCaptureIntent())
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        JarvisLogger.i("MainActivity", "MainActivity initialized (lazy permission mode).")

        setContent {
            val config by JarvisApplication.instance.configManager.config.collectAsState()
            OpenJarvisTheme(themeMode = config.themeMode) {
                MainScreen()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        JarvisApplication.instance.screenVisionManager.refreshPermissions()
        if (PermissionManager.checkStatus(this).hasAudioPermission &&
            JarvisApplication.instance.configManager.config.value.wakeWordEnabled &&
            JarvisApplication.instance.configManager.config.value.backgroundListening
        ) {
            VoiceAssistantForegroundService.start(this)
        }
    }
}
