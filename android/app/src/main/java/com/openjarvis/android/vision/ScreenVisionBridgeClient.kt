package com.openjarvis.android.vision

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.openjarvis.android.BuildConfig
import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.device.update.AndroidUpdateVerifier
import com.openjarvis.android.device.update.ReleaseManifestCandidate
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.services.JarvisAccessibilityService
import com.openjarvis.android.storage.SecureVault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.coroutineContext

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
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val pollMutex = Mutex()
    private val isShutDown = AtomicBoolean(false)

    private fun deviceId(): String {
        val raw = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        return "android_${raw?.take(16) ?: Build.MODEL.replace(" ", "_")}"
    }

    private fun isAllowedTransportUrl(rawUrl: String): Boolean {
        return try {
            val uri = URI(rawUrl)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme == "https") return true
            if (scheme != "http") return false
            host == "localhost" ||
                host == "127.0.0.1" ||
                host == "10.0.2.2" ||
                host.endsWith(".local") ||
                host.startsWith("192.168.") ||
                host.startsWith("10.") ||
                Regex("^172\\.(1[6-9]|2[0-9]|3[0-1])\\.").containsMatchIn(host)
        } catch (_: Exception) {
            false
        }
    }

    private fun authConfig(): Pair<String, String>? {
        val baseUrl = configManager.getAssistanteBackendUrl().trim().trimEnd('/')
        val token = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        if (baseUrl.isEmpty() || token.isEmpty()) return null
        if (!isAllowedTransportUrl(baseUrl)) {
            JarvisLogger.w("ScreenVisionBridge", "Refusing to transmit credentials over insecure public HTTP endpoint")
            return null
        }
        return baseUrl to token
    }

    suspend fun registerDevice(): Boolean = withContext(Dispatchers.IO) {
        if (isShutDown.get()) return@withContext false
        val (baseUrl, token) = authConfig() ?: return@withContext false
        try {
            val securityPatchLevel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Build.VERSION.SECURITY_PATCH
            } else {
                "unavailable"
            }
            val signingCert = AndroidUpdateVerifier.getInstalledSigningCertSha256(context)
            val payload = JSONObject().apply {
                put("deviceId", deviceId())
                put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
                put("androidVersion", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
                put("androidSdk", Build.VERSION.SDK_INT)
                put("securityPatch", securityPatchLevel)
                put("appVersion", BuildConfig.VERSION_NAME)
                put("appVersionCode", BuildConfig.VERSION_CODE)
                if (!signingCert.isNullOrBlank()) {
                    put("signingCertSha256", signingCert)
                }
                put("isAccessibilityActive", JarvisAccessibilityService.instance != null)
                put("capabilities", JSONArray(listOf(
                    "screen_vision",
                    "screen_click",
                    "screen_scroll",
                    "screen_back",
                    "screen_home",
                    "screen_recents",
                    "screen_open_app",
                    "screen_fill_field",
                    "screen_select_option",
                    "screen_navigate"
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
        if (isShutDown.get()) return@withContext 0
        pollMutex.withLock {
            if (isShutDown.get()) return@withLock 0
            val (baseUrl, token) = authConfig() ?: return@withLock 0
            var handled = 0
            try {
                val encodedDeviceId = URLEncoder.encode(deviceId(), "UTF-8")
                val req = Request.Builder()
                    .url("$baseUrl/api/android/commands/pending?deviceId=$encodedDeviceId")
                    .addHeader("Authorization", "Bearer $token")
                    .get()
                    .build()
                httpClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@withLock 0
                    val root = JSONObject(resp.body?.string().orEmpty())
                    val commands = root.optJSONArray("commands") ?: return@withLock 0
                    for (i in 0 until commands.length()) {
                        coroutineContext.ensureActive()
                        if (isShutDown.get()) break
                        val cmd = commands.optJSONObject(i) ?: continue
                        val id = cmd.optString("id")
                        if (id.isBlank()) continue
                        val actionType = cmd.optString("actionType")
                        val params = cmd.optJSONObject("params") ?: JSONObject()
                        val expiresAt = cmd.optLong("expiresAt", 0L).takeIf { it > 0L }

                        val outcome = executeBridgeCommand(actionType, params, expiresAt)
                        acknowledgeCommand(baseUrl, token, id, outcome)
                        handled++
                    }
                }
            } catch (e: Exception) {
                JarvisLogger.w("ScreenVisionBridge", "pollPendingCommands failed: ${e.message}")
            }
            handled
        }
    }

    private suspend fun executeBridgeCommand(
        actionType: String,
        params: JSONObject,
        expiresAtMs: Long?
    ): ScreenInteractionResult {
        return when (actionType) {
            "start_screen_vision" -> {
                ScreenInteractionResult(
                    status = "unsupported",
                    message = "Le consentement utilisateur MediaProjection est requis directement sur l'appareil."
                )
            }
            "stop_screen_vision" -> {
                manager.stopSession()
                ScreenInteractionResult("executed", "Session Screen Vision arrêtée.")
            }
            "pause_screen_vision" -> {
                if (manager.pauseSession()) {
                    ScreenInteractionResult("executed", "Session Screen Vision suspendue.")
                } else {
                    ScreenInteractionResult("failed", "Aucune session Screen Vision active à suspendre.")
                }
            }
            "resume_screen_vision" -> {
                if (manager.resumeSession()) {
                    ScreenInteractionResult("executed", "Session Screen Vision reprise.")
                } else {
                    ScreenInteractionResult("failed", "Impossible de reprendre la session (non suspendue ou consentement requis).")
                }
            }
            "analyze_screen" -> {
                val lifecycle = manager.uiState.value.lifecycleState
                if (lifecycle == CaptureLifecycleState.ACTIVE) {
                    val query = params.optString("query")
                        .ifBlank { "Décris et explique clairement ce qui est affiché sur mon écran." }
                    manager.analyzeCurrentScreen(query)
                    ScreenInteractionResult("executed", "Analyse Screen Vision déclenchée.")
                } else {
                    ScreenInteractionResult("failed", "Session Screen Vision inactive (état : ${lifecycle.wireValue}).")
                }
            }
            "screen_interaction" -> {
                val hasX = params.has("x") && !params.isNull("x")
                val hasY = params.has("y") && !params.isNull("y")
                val capturedAt = params.optLong("capturedAtMs", 0L).takeIf { it > 0L }
                manager.performInteractionAsync(
                    ScreenInteractionRequest(
                        actionType = params.optString("interactionType", "click"),
                        target = params.optString("target").ifBlank { null },
                        textValue = params.optString("textValue").ifBlank { null },
                        direction = params.optString("direction").ifBlank { null },
                        x = if (hasX) params.optDouble("x").toFloat() else null,
                        y = if (hasY) params.optDouble("y").toFloat() else null,
                        coordinateJustification = params.optString("coordinateJustification").ifBlank { null },
                        expectedPackage = params.optString("expectedPackage").ifBlank { null },
                        expectedTextDigest = params.optString("expectedTextDigest").ifBlank { null },
                        capturedAtMs = capturedAt,
                        timeoutMs = params.optLong("timeoutMs", 8000L).coerceIn(1500L, 30_000L),
                        expiresAtMs = expiresAtMs,
                        userConfirmedSensitive = params.optBoolean("userConfirmedSensitive", false)
                    )
                )
            }
            "open_system_update_settings" -> {
                val opened = AndroidUpdateVerifier.openAndroidSystemUpdateSettings(context)
                if (opened) {
                    ScreenInteractionResult("executed", "Paramètres système de mise à jour Android ouverts sur le terminal.")
                } else {
                    ScreenInteractionResult("failed", "Impossible d'ouvrir l'écran des mises à jour système Android.")
                }
            }
            "companion_app_update" -> {
                val candidate = ReleaseManifestCandidate(
                    versionName = params.optString("versionName"),
                    versionCode = params.optInt("versionCode", 0),
                    downloadUrl = params.optString("downloadUrl"),
                    sha256 = params.optString("sha256"),
                    minAndroidSdk = params.optInt("minAndroidSdk", 26),
                    signingCertSha256 = params.optString("signingCertSha256"),
                    isCritical = params.optBoolean("isCritical", false)
                )
                val check = AndroidUpdateVerifier.validateReleaseCandidate(
                    candidate = candidate,
                    installedVersionCode = BuildConfig.VERSION_CODE,
                    deviceSdkInt = Build.VERSION.SDK_INT,
                    installedSigningCertSha256 = AndroidUpdateVerifier.getInstalledSigningCertSha256(context)
                )
                if (!check.allowed) {
                    ScreenInteractionResult(
                        status = "failed",
                        message = check.reason,
                        errorCode = check.outcome.name
                    )
                } else {
                    val opened = AndroidUpdateVerifier.openVerifiedReleaseDownloadPage(context, candidate.downloadUrl)
                    if (opened) {
                        ScreenInteractionResult(
                            status = "executed",
                            message = "Page de téléchargement vérifiée v${candidate.versionName} ouverte (signature et SHA-256 validés)."
                        )
                    } else {
                        ScreenInteractionResult("failed", "Impossible d'ouvrir l'URL de release vérifiée sur le terminal.")
                    }
                }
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
        if (isShutDown.get()) return
        try {
            val mappedStatus = when (outcome.status) {
                "executed" -> "executed"
                "expired" -> "expired"
                "unsupported" -> "unsupported"
                else -> "failed"
            }
            val payload = JSONObject().apply {
                put("status", mappedStatus)
                if (mappedStatus != "executed") {
                    put("errorMessage", outcome.message)
                    if (!outcome.errorCode.isNullOrBlank()) {
                        put("errorCode", outcome.errorCode)
                    }
                }
                put("resultPayload", JSONObject().apply {
                    put("message", outcome.message)
                    put("postActionVerified", outcome.postActionVerified)
                    if (!outcome.postActionSummary.isNullOrBlank()) {
                        put("postActionSummary", outcome.postActionSummary)
                    }
                    if (!outcome.livePackage.isNullOrBlank()) {
                        put("livePackage", outcome.livePackage)
                    }
                })
            }
            val encodedCommandId = URLEncoder.encode(commandId, "UTF-8")
            val req = Request.Builder()
                .url("$baseUrl/api/android/commands/$encodedCommandId/ack")
                .addHeader("Authorization", "Bearer $token")
                .post(payload.toString().toRequestBody(JSON_TYPE))
                .build()
            httpClient.newCall(req).execute().close()
        } catch (e: Exception) {
            JarvisLogger.w("ScreenVisionBridge", "acknowledgeCommand($commandId) failed: ${e.message}")
        }
    }

    fun shutdown() {
        if (isShutDown.compareAndSet(false, true)) {
            try {
                httpClient.dispatcher.cancelAll()
                httpClient.connectionPool.evictAll()
                httpClient.dispatcher.executorService.shutdown()
            } catch (_: Exception) {
            }
        }
    }

    companion object {
        private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
