package com.openjarvis.android.device.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidUpdateVerifierTest {

    private val validCert = "a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff"
    private val otherCert = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
    private val validSha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

    @Test
    fun acceptsVerifiedNewerRelease() {
        val candidate = ReleaseManifestCandidate(
            versionName = "1.1.0",
            versionCode = 5,
            downloadUrl = "https://releases.example.com/openjarvis-1.1.0.apk",
            sha256 = validSha256,
            minAndroidSdk = 26,
            signingCertSha256 = validCert,
            releaseNotes = "Stabilité et sécurité renforcées",
            isCritical = true
        )
        val res = AndroidUpdateVerifier.validateReleaseCandidate(
            candidate = candidate,
            installedVersionCode = 2,
            deviceSdkInt = 35,
            installedSigningCertSha256 = "A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF"
        )
        assertTrue(res.allowed)
        assertEquals(ManifestValidationOutcome.UPDATE_AVAILABLE, res.outcome)
    }

    @Test
    fun reportsUpToDateWhenVersionCodeMatches() {
        val candidate = ReleaseManifestCandidate(
            versionName = "1.0.1",
            versionCode = 2,
            downloadUrl = "https://releases.example.com/openjarvis-1.0.1.apk",
            sha256 = validSha256,
            minAndroidSdk = 26,
            signingCertSha256 = validCert
        )
        val res = AndroidUpdateVerifier.validateReleaseCandidate(
            candidate = candidate,
            installedVersionCode = 2,
            deviceSdkInt = 34,
            installedSigningCertSha256 = validCert
        )
        assertFalse(res.allowed)
        assertEquals(ManifestValidationOutcome.UP_TO_DATE, res.outcome)
    }

    @Test
    fun blocksDowngradeAttempt() {
        val candidate = ReleaseManifestCandidate(
            versionName = "1.0.0",
            versionCode = 1,
            downloadUrl = "https://releases.example.com/openjarvis-1.0.0.apk",
            sha256 = validSha256,
            minAndroidSdk = 26,
            signingCertSha256 = validCert
        )
        val res = AndroidUpdateVerifier.validateReleaseCandidate(
            candidate = candidate,
            installedVersionCode = 2,
            deviceSdkInt = 34,
            installedSigningCertSha256 = validCert
        )
        assertFalse(res.allowed)
        assertEquals(ManifestValidationOutcome.DOWNGRADE_BLOCKED, res.outcome)
    }

    @Test
    fun blocksSigningCertificateMismatch() {
        val candidate = ReleaseManifestCandidate(
            versionName = "1.2.0",
            versionCode = 4,
            downloadUrl = "https://releases.example.com/openjarvis-1.2.0.apk",
            sha256 = validSha256,
            minAndroidSdk = 26,
            signingCertSha256 = otherCert
        )
        val res = AndroidUpdateVerifier.validateReleaseCandidate(
            candidate = candidate,
            installedVersionCode = 2,
            deviceSdkInt = 35,
            installedSigningCertSha256 = validCert
        )
        assertFalse(res.allowed)
        assertEquals(ManifestValidationOutcome.SIGNATURE_MISMATCH, res.outcome)
    }

    @Test
    fun blocksInsecureOrPrivateDownloadUrls() {
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("http://releases.example.com/app.apk"))
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://192.168.1.20/app.apk"))
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://user:pass@releases.example.com/app.apk"))
        assertTrue(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://github.com/org/repo/releases/download/v1.1.0/app.apk"))
    }

    @Test
    fun verifiesApkSha256BytesStrictly() {
        val payload = "simulated-apk-binary-payload".toByteArray()
        val digest = AndroidUpdateVerifier.computeSha256(payload)
        assertTrue(AndroidUpdateVerifier.verifyArtifactChecksum(payload, digest))
        assertFalse(AndroidUpdateVerifier.verifyArtifactChecksum(payload, "0".repeat(64)))
        assertNull(AndroidUpdateVerifier.normalizeSha256("not-a-hash"))
    }

    @Test
    fun blocksIncompatibleAndroidSdk() {
        val candidate = ReleaseManifestCandidate(
            versionName = "2.0.0",
            versionCode = 10,
            downloadUrl = "https://releases.example.com/openjarvis-2.0.0.apk",
            sha256 = validSha256,
            minAndroidSdk = 35,
            signingCertSha256 = validCert
        )
        val res = AndroidUpdateVerifier.validateReleaseCandidate(
            candidate = candidate,
            installedVersionCode = 2,
            deviceSdkInt = 33,
            installedSigningCertSha256 = validCert
        )
        assertFalse(res.allowed)
        assertEquals(ManifestValidationOutcome.INCOMPATIBLE_SDK, res.outcome)
    }

    @Test
    fun systemUpdateSettingsFallbackSelectsFirstResolvableAndLaunchableAction() {
        val actions = AndroidUpdateVerifier.getSystemUpdateSettingsCandidateActions()
        assertEquals(
            listOf(
                AndroidUpdateVerifier.ACTION_SYSTEM_UPDATE_SETTINGS,
                "android.settings.DEVICE_INFO_SETTINGS",
                "android.settings.SETTINGS"
            ),
            actions
        )

        // When primary system update action is not exported or fails, falls back cleanly to device info or root settings
        val attempted = mutableListOf<String>()
        val selected = AndroidUpdateVerifier.selectFirstLaunchableAction(
            actions = actions,
            isAvailable = { action -> action != AndroidUpdateVerifier.ACTION_SYSTEM_UPDATE_SETTINGS },
            launch = { action ->
                attempted.add(action)
                if (action == "android.settings.DEVICE_INFO_SETTINGS") {
                    throw SecurityException("Permission denial")
                }
                true
            }
        )
        assertEquals("android.settings.SETTINGS", selected)
        assertEquals(listOf("android.settings.DEVICE_INFO_SETTINGS", "android.settings.SETTINGS"), attempted)
    }

    @Test
    fun blocksLinkLocalAndRfc1918ReleaseUrls() {
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://172.16.0.10/app.apk"))
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://169.254.169.254/app.apk"))
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://nas.local/app.apk"))
        assertFalse(AndroidUpdateVerifier.isSecureHttpsReleaseUrl("https://[::1]/app.apk"))
    }
}
