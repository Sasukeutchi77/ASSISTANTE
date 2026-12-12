package com.openjarvis.android

import android.app.Activity
import android.content.Context
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.permissions.PermissionManager
import com.openjarvis.android.services.VoiceAssistantForegroundService
import com.openjarvis.android.ui.screens.main.MainScreen
import com.openjarvis.android.ui.theme.OpenJarvisTheme
import com.openjarvis.android.vision.ScreenVisionMode

class MainActivity : ComponentActivity() {

    private var pendingVisionMode: ScreenVisionMode = ScreenVisionMode.MANUAL

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val audioGranted = permissions[android.Manifest.permission.RECORD_AUDIO] ?: false
        JarvisLogger.i("MainActivity", "Core permissions updated: audioGranted=$audioGranted")
        if (audioGranted && JarvisApplication.instance.configManager.config.value.wakeWordEnabled) {
            VoiceAssistantForegroundService.start(this)
        }
        JarvisApplication.instance.screenVisionManager.refreshPermissions()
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

        JarvisLogger.i("MainActivity", "MainActivity initialized.")

        // Request core permissions on startup
        permissionLauncher.launch(PermissionManager.REQUIRED_CORE_PERMISSIONS)

        setContent {
            OpenJarvisTheme {
                MainScreen()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        JarvisApplication.instance.screenVisionManager.refreshPermissions()
        if (PermissionManager.checkStatus(this).hasAudioPermission &&
            JarvisApplication.instance.configManager.config.value.wakeWordEnabled
        ) {
            VoiceAssistantForegroundService.start(this)
        }
    }
}
