package com.openjarvis.android.vision

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure JVM unit tests for the Android Screen Vision domain logic.
 * Run with: ./gradlew :app:testDebugUnitTest
 */
class ScreenVisionUnitTest {

    @Test
    fun configClampedEnforcesSafeDefaultsAndLimits() {
        val def = ScreenVisionConfig()
        assertFalse(def.allowRemoteAi)
        assertEquals(ScreenVisionMode.MANUAL, def.mode)

        val clamped = ScreenVisionConfig(
            intervalMs = 200L,
            maxWidthPx = 4096,
            jpegQuality = 100,
            changeThreshold = 0.001f
        ).clamped()

        assertEquals(2000L, clamped.intervalMs)
        assertEquals(1280, clamped.maxWidthPx)
        assertEquals(88, clamped.jpegQuality)
        assertEquals(0.02f, clamped.changeThreshold, 0.0001f)
    }

    @Test
    fun privacyFilterBlocksFlagSecureBankingAndCreditCard() {
        val secureVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.app",
            appTitle = "App",
            rawText = "Bonjour",
            elements = emptyList(),
            isFlagSecure = true,
            containsPasswordField = false
        )
        assertFalse(secureVerdict.allowed)

        val bankVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.revolut.revolut",
            appTitle = "Revolut",
            rawText = "Solde",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false
        )
        assertFalse(bankVerdict.allowed)

        val cardVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.android.chrome",
            appTitle = "Checkout",
            rawText = "Numéro 4532 1234 5678 9012",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false
        )
        assertFalse(cardVerdict.allowed)
    }

    @Test
    fun privacyFilterMasksOtpIbanAndPasswordNode() {
        val elements = listOf(
            UiElementSnapshot(id = "n1", className = "EditText", text = "MySecret!", isPassword = true),
            UiElementSnapshot(id = "n2", className = "Button", text = "Valider", isClickable = true)
        )
        val verdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.login",
            appTitle = "Connexion",
            rawText = "Votre code de vérification SMS : 739104. IBAN FR7630006000011234567890189",
            elements = elements,
            isFlagSecure = false,
            containsPasswordField = true
        )
        assertTrue(verdict.allowed)
        assertFalse(verdict.sanitizedText.contains("739104"))
        assertFalse(verdict.sanitizedText.contains("FR7630006000011234567890189"))
        assertEquals("[MASQUÉ]", verdict.sanitizedElements[0].text)
        assertNotNull(
            ScreenPrivacyFilter.checkSensitiveAction(
                ScreenInteractionRequest(actionType = "click", target = "Payer 99 EUR")
            )
        )
    }

    @Test
    fun lumaDiffDistinguishesIdenticalAndChangedGrids() {
        val a = IntArray(256) { 30 }
        val same = IntArray(256) { 31 }
        val different = IntArray(256) { 200 }

        assertTrue(ScreenChangeDetector.computeLumaDiff(a, same) < 0.02f)
        assertTrue(ScreenChangeDetector.computeLumaDiff(a, different) > 0.5f)
    }

    @Test
    fun contextManagerDetectsSmartEventsAndClearsMemory() {
        val manager = ScreenContextManager(maxHistorySize = 3, maxEventsSize = 5)
        manager.detectSmartEvents("com.android.launcher", "Accueil", "Icônes", emptyList())

        val events = manager.detectSmartEvents(
            packageName = "com.android.settings",
            appTitle = "Paramètres",
            sanitizedText = "Erreur réseau détectée",
            elements = listOf(
                UiElementSnapshot(id = "1", className = "EditText", isEditable = true),
                UiElementSnapshot(id = "2", className = "EditText", isEditable = true)
            )
        )
        val types = events.map { it.type }
        assertTrue(types.contains(SmartVisionEventType.APP_CHANGED))
        assertTrue(types.contains(SmartVisionEventType.SETTINGS_OPENED))
        assertTrue(types.contains(SmartVisionEventType.ERROR_DETECTED))
        assertTrue(types.contains(SmartVisionEventType.FORM_OPENED))

        manager.clearSession()
        assertTrue(manager.getEvents().isEmpty())
        assertTrue(manager.getHistory().isEmpty())
    }
}
