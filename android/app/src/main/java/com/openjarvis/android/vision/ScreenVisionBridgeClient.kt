package com.openjarvis.android.vision

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.services.JarvisAccessibilityService
import com.openjarvis.android.storage.SecureVault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Authenticated HTTP bridge connecting the native Android Screen Vision subsystem
 * with the OpenJarvis backend (/api/android/device/register, /api/screen-vision/frame,
 * /api/android/commands/pending, /api/android/commands/:id/ack).
 */
class ScreenVisionBridgeClient(
    private val context: Context,
    private val configManager: ConfigManager,
    private val secureVault: SecureVault,
    private val manager: ScreenVisionManager
) {
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private fun deviceId(): String {
        val raw = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        return "android_${raw?.take(16) ?: Build.MODEL.replace(" ", "_")}"
    }

    private fun authConfig(): Pair<String, String>? {
        val baseUrl = configManager.config.value.lanServerUrl.trim().trimEnd('/')
        val token = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        if (baseUrl.isEmpty() || token.isEmpty()) return null
        return baseUrl to token
    }

    suspend fun registerDevice(): Boolean = withContext(Dispatchers.IO) {
        val (baseUrl, token) = authConfig() ?: return@withContext false
        try {
            val payload = JSONObject().apply {
                put("deviceId", deviceId())
                put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
                put("androidVersion", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
                put("appVersion", "1.0.1")
                put("isAccessibilityActive", JarvisAccessibilityService.instance != null)
                put("capabilities", JSONArray(listOf(
                    "screen_vision",
                    "screen_click",
                    "screen_scroll",
                    "screen_back",
                    "screen_open_app",
                    "screen_fill_field",
                    "screen_select_option"
                )))
            }
            val req = Request.Builder()
                .url("$baseUrl/api/android/device/register")
                .addHeader("Authorization", "Bearer $token")
                .post(payload.toString().toRequestBody(JSON_TYPE))
                .build()
            httpClient.newCall(req).execute().use { it.isSuccessful }
        } catch (e: Exception) {
            JarvisLogger.w("ScreenVisionBridge", "registerDevice failed: ${e.message}")
            false
        }
    }

    suspend fun pollAndExecutePendingCommands(): Int = withContext(Dispatchers.IO) {
        val (baseUrl, token) = authConfig() ?: return@withContext 0
        var handled = 0
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/android/commands/pending?deviceId=${deviceId()}")
                .addHeader("Authorization", "Bearer $token")
                .get()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext 0
                val root = JSONObject(resp.body?.string().orEmpty())
                val commands = root.optJSONArray("commands") ?: return@withContext 0
                for (i in 0 until commands.length()) {
                    val cmd = commands.optJSONObject(i) ?: continue
                    val id = cmd.optString("id")
                    val actionType = cmd.optString("actionType")
                    val params = cmd.optJSONObject("params") ?: JSONObject()

                    val outcome = executeBridgeCommand(actionType, params)
                    acknowledgeCommand(baseUrl, token, id, outcome)
                    handled++
                }
            }
        } catch (e: Exception) {
            JarvisLogger.w("ScreenVisionBridge", "pollPendingCommands failed: ${e.message}")
        }
        handled
    }

    private fun executeBridgeCommand(actionType: String, params: JSONObject): ScreenInteractionResult {
        return when (actionType) {
            "stop_screen_vision" -> {
                manager.stopSession()
                ScreenInteractionResult("executed", "Session Screen Vision arrêtée.")
            }
            "pause_screen_vision" -> {
                manager.pauseSession()
                ScreenInteractionResult("executed", "Session Screen Vision suspendue.")
            }
            "resume_screen_vision" -> {
                manager.resumeSession()
                ScreenInteractionResult("executed", "Session Screen Vision reprise.")
            }
            "screen_interaction" -> {
                manager.performInteraction(
                    ScreenInteractionRequest(
                        actionType = params.optString("interactionType", "click"),
                        target = params.optString("target").ifBlank { null },
                        textValue = params.optString("textValue").ifBlank { null },
                        direction = params.optString("direction").ifBlank { null },
                        userConfirmedSensitive = params.optBoolean("userConfirmedSensitive", false)
                    )
                )
            }
            else -> ScreenInteractionResult("unsupported", "Commande non gérée par ScreenVisionBridge : $actionType")
        }
    }

    private fun acknowledgeCommand(
        baseUrl: String,
        token: String,
        commandId: String,
        outcome: ScreenInteractionResult
    ) {
        try {
            val mappedStatus = when (outcome.status) {
                "executed" -> "executed"
                "unsupported" -> "unsupported"
                else -> "failed"
            }
            val payload = JSONObject().apply {
                put("status", mappedStatus)
                if (mappedStatus != "executed") {
                    put("errorMessage", outcome.message)
                }
                put("resultPayload", JSONObject().apply {
                    put("message", outcome.message)
                })
            }
            val req = Request.Builder()
                .url("$baseUrl/api/android/commands/$commandId/ack")
                .addHeader("Authorization", "Bearer $token")
                .post(payload.toString().toRequestBody(JSON_TYPE))
                .build()
            httpClient.newCall(req).execute().close()
        } catch (e: Exception) {
            JarvisLogger.w("ScreenVisionBridge", "acknowledgeCommand($commandId) failed: ${e.message}")
        }
    }

    companion object {
        private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
