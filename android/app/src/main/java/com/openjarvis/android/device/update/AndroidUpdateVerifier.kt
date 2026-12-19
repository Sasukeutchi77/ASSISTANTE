package com.openjarvis.android.device.update

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest

data class ReleaseManifestCandidate(
    val versionName: String,
    val versionCode: Int,
    val downloadUrl: String,
    val sha256: String,
    val minAndroidSdk: Int,
    val signingCertSha256: String,
    val releaseNotes: String = "",
    val isCritical: Boolean = false
)

enum class ManifestValidationOutcome {
    UPDATE_AVAILABLE,
    UP_TO_DATE,
    DOWNGRADE_BLOCKED,
    INCOMPATIBLE_SDK,
    INVALID_DOWNLOAD_URL,
    INVALID_SHA256,
    SIGNATURE_MISMATCH
}

data class ManifestValidationResult(
    val allowed: Boolean,
    val outcome: ManifestValidationOutcome,
    val reason: String
)

/**
 * Pure Kotlin + Android release verifier ensuring:
 * - Companion APK versionCode monotonicity (downgrades strictly blocked)
 * - HTTPS-only download URLs
 * - SHA-256 hex artifact verification before installation prompt
 * - Signing certificate SHA-256 fingerprint pinning against installed APK
 * - Clean separation between companion APK verification and Android OS Update Settings
 */
object AndroidUpdateVerifier {

    const val ACTION_SYSTEM_UPDATE_SETTINGS = "android.settings.SYSTEM_UPDATE_SETTINGS"

    private val SHA256_REGEX = Regex("^[a-f0-9]{64}$")
    private val RFC1918_172_REGEX = Regex("^172\\.(1[6-9]|2[0-9]|3[0-1])\\.")

    fun normalizeSha256(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val normalized = raw.replace(":", "").replace("-", "").replace(" ", "").trim().lowercase()
        return if (SHA256_REGEX.matches(normalized)) normalized else null
    }

    fun isSecureHttpsReleaseUrl(rawUrl: String): Boolean {
        return try {
            val uri = URI(rawUrl.trim())
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
            if (scheme != "https") return false
            if (!uri.userInfo.isNullOrBlank()) return false
            host.isNotBlank() &&
                host != "localhost" &&
                host != "127.0.0.1" &&
                host != "0.0.0.0" &&
                host != "::1" &&
                host != "[::1]" &&
                host != "10.0.2.2" &&
                !host.endsWith(".local") &&
                !host.startsWith("192.168.") &&
                !host.startsWith("169.254.") &&
                !host.startsWith("10.") &&
                !RFC1918_172_REGEX.containsMatchIn(host)
        } catch (_: Exception) {
            false
        }
    }

    fun getSystemUpdateSettingsCandidateActions(): List<String> = listOf(
        ACTION_SYSTEM_UPDATE_SETTINGS,
        Settings.ACTION_DEVICE_INFO_SETTINGS,
        Settings.ACTION_SETTINGS
    )

    internal fun selectFirstLaunchableAction(
        actions: List<String>,
        isAvailable: (String) -> Boolean,
        launch: (String) -> Boolean
    ): String? {
        for (action in actions) {
            val available = try {
                isAvailable(action)
            } catch (_: Exception) {
                false
            }
            if (!available) continue
            val launched = try {
                launch(action)
            } catch (_: Exception) {
                false
            }
            if (launched) return action
        }
        return null
    }

    fun validateReleaseCandidate(
        candidate: ReleaseManifestCandidate,
        installedVersionCode: Int,
        deviceSdkInt: Int,
        installedSigningCertSha256: String?
    ): ManifestValidationResult {
        if (!isSecureHttpsReleaseUrl(candidate.downloadUrl)) {
            return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.INVALID_DOWNLOAD_URL,
                reason = "URL de téléchargement refusée (HTTPS public sans identifiants requis)."
            )
        }

        if (normalizeSha256(candidate.sha256) == null) {
            return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.INVALID_SHA256,
                reason = "Empreinte SHA-256 absente ou invalide dans le manifest."
            )
        }

        val remoteCert = normalizeSha256(candidate.signingCertSha256)
            ?: return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.SIGNATURE_MISMATCH,
                reason = "Empreinte du certificat de signature manquante ou invalide."
            )

        val localCert = normalizeSha256(installedSigningCertSha256)
        if (localCert != null && localCert != remoteCert) {
            return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.SIGNATURE_MISMATCH,
                reason = "Le certificat de signature de la release ne correspond pas à l'application installée."
            )
        }

        if (candidate.versionCode < installedVersionCode) {
            return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.DOWNGRADE_BLOCKED,
                reason = "Rétrogradation bloquée (${candidate.versionCode} < $installedVersionCode)."
            )
        }

        if (candidate.versionCode == installedVersionCode) {
            return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.UP_TO_DATE,
                reason = "Version compagnon déjà à jour (build $installedVersionCode)."
            )
        }

        if (deviceSdkInt < candidate.minAndroidSdk) {
            return ManifestValidationResult(
                allowed = false,
                outcome = ManifestValidationOutcome.INCOMPATIBLE_SDK,
                reason = "SDK Android $deviceSdkInt inférieur au minimum requis (${candidate.minAndroidSdk})."
            )
        }

        return ManifestValidationResult(
            allowed = true,
            outcome = ManifestValidationOutcome.UPDATE_AVAILABLE,
            reason = "Release v${candidate.versionName} (build ${candidate.versionCode}) vérifiée et compatible."
        )
    }

    fun computeSha256(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun computeSha256(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(8192)
        while (true) {
            val read = input.read(buffer)
            if (read <= 0) break
            md.update(buffer, 0, read)
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun verifyArtifactChecksum(bytes: ByteArray, expectedSha256: String): Boolean {
        val expected = normalizeSha256(expectedSha256) ?: return false
        return computeSha256(bytes) == expected
    }

    @Suppress("DEPRECATION")
    fun getInstalledSigningCertSha256(context: Context): String? {
        return try {
            val pm = context.packageManager
            val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                val signingInfo = info.signingInfo ?: return null
                if (signingInfo.hasMultipleSigners()) {
                    signingInfo.apkContentsSigners
                } else {
                    signingInfo.signingCertificateHistory
                }
            } else {
                val info = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)
                info.signatures
            }
            val firstSig = signatures?.firstOrNull() ?: return null
            computeSha256(firstSig.toByteArray())
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Opens Android system settings so the user can check or install official OS updates.
     * Never claims that an OS update was installed by JARVIS itself.
     */
    fun openAndroidSystemUpdateSettings(context: Context): Boolean {
        val pm = context.packageManager
        val launchedAction = selectFirstLaunchableAction(
            actions = getSystemUpdateSettingsCandidateActions(),
            isAvailable = { action ->
                val probeIntent = Intent(action)
                probeIntent.resolveActivity(pm) != null
            },
            launch = { action ->
                val launchIntent = Intent(action).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(launchIntent)
                true
            }
        )
        return launchedAction != null
    }

    fun openVerifiedReleaseDownloadPage(context: Context, downloadUrl: String): Boolean {
        if (!isSecureHttpsReleaseUrl(downloadUrl)) return false
        return try {
            val viewIntent = Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (viewIntent.resolveActivity(context.packageManager) == null) {
                return false
            }
            context.startActivity(viewIntent)
            true
        } catch (_: Exception) {
            false
        }
    }
}
