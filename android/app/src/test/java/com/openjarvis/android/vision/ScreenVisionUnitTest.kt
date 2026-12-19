package com.openjarvis.android.vision

import com.openjarvis.android.services.JarvisScreenCaptureService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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

    @Test
    fun privacyFilterEnforcesUnknownAppAndDisabledAccessibilityPolicy() {
        val disabledVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.reader",
            appTitle = "Lecteur",
            rawText = "Article du jour",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false,
            isAccessibilityEnabled = false
        )
        assertTrue(disabledVerdict.allowed)
        assertFalse(disabledVerdict.activeAppReliable)
        assertNotNull(disabledVerdict.transmissionAuth)
        assertFalse(disabledVerdict.transmissionAuth!!.allowedRemoteImage)
        assertFalse(disabledVerdict.transmissionAuth!!.allowedRemoteText)
        assertFalse(disabledVerdict.transmissionAuth!!.allowedPreview)

        val unlistedBankUnknownPkg = ScreenPrivacyFilter.audit(
            packageName = "",
            appTitle = "Mon espace",
            rawText = "Votre solde disponible et virement bancaire IBAN",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false,
            isAccessibilityEnabled = false
        )
        assertFalse(unlistedBankUnknownPkg.allowed)
        assertFalse(unlistedBankUnknownPkg.transmissionAuth!!.allowedRemoteImage)
    }

    @Test
    fun localizedPasswordOtpAndIbanAuthorizeOnlyRedactedTransmission() {
        val passwordBounds = UiBounds(left = 40, top = 120, right = 440, bottom = 200)
        val otpBounds = UiBounds(left = 40, top = 220, right = 420, bottom = 280)
        val ibanBounds = UiBounds(left = 40, top = 300, right = 680, bottom = 360)

        val verdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.portal",
            appTitle = "Portail client",
            rawText = "Code OTP: 839201\nIBAN FR7630006000011234567890189",
            elements = listOf(
                UiElementSnapshot(
                    id = "pwd",
                    className = "android.widget.EditText",
                    text = "Secret99!",
                    isPassword = true,
                    bounds = passwordBounds
                )
            ),
            isFlagSecure = false,
            containsPasswordField = true,
            ocrRegions = listOf(
                OcrTextRegion("Code OTP: 839201", otpBounds),
                OcrTextRegion("IBAN FR7630006000011234567890189", ibanBounds)
            ),
            isAccessibilityEnabled = true,
            bitmapWidth = 720,
            bitmapHeight = 1280,
            displayWidth = 720,
            displayHeight = 1280
        )

        assertTrue(verdict.allowed)
        assertTrue(verdict.activeAppReliable)
        assertFalse(verdict.unlocalizedSensitive)
        assertEquals(3, verdict.detectedRegions.size)
        assertFalse(verdict.sanitizedText.contains("839201"))
        assertFalse(verdict.sanitizedText.contains("FR7630006000011234567890189"))

        // Without bitmap redaction result, image transmission MUST be blocked when hasBitmap = true
        val blockedWithoutBitmapMask = ScreenPixelRedactor.authorizeTransmission(
            verdict = verdict,
            redaction = null,
            hasBitmap = true,
            ocrEngineUsed = "mlkit_on_device",
            allowRemoteAiRequested = true
        )
        assertFalse(blockedWithoutBitmapMask.allowedRemoteImage)
        assertFalse(blockedWithoutBitmapMask.allowedPreview)
    }

    @Test
    fun unlocalizedOtpBlocksRemoteImageAndPreview() {
        val verdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.messages",
            appTitle = "Messages",
            rawText = "Code de vérification SMS : 551920",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false,
            ocrRegions = emptyList(),
            isAccessibilityEnabled = true,
            bitmapWidth = 720,
            bitmapHeight = 1280,
            displayWidth = 720,
            displayHeight = 1280
        )

        assertTrue(verdict.allowed)
        assertTrue(verdict.unlocalizedSensitive)
        assertFalse(verdict.transmissionAuth!!.allowedRemoteImage)
        assertFalse(verdict.transmissionAuth!!.allowedRemoteText)
        assertFalse(verdict.transmissionAuth!!.allowedPreview)
    }

    @Test
    fun coordinateScalingRejectsOutOfBoundsWithoutDisplaySizeAndScalesProperlyWithDisplaySize() {
        val rejected = ScreenPixelRedactor.scaleBoundsToBitmap(
            bounds = UiBounds(100, 200, 900, 400),
            bitmapWidth = 720,
            bitmapHeight = 1280,
            displayWidth = 0,
            displayHeight = 0
        )
        assertEquals(null, rejected)

        val scaled = ScreenPixelRedactor.scaleBoundsToBitmap(
            bounds = UiBounds(108, 240, 972, 480),
            bitmapWidth = 720,
            bitmapHeight = 1600,
            displayWidth = 1080,
            displayHeight = 2400
        )
        assertNotNull(scaled)
        assertEquals(72, scaled!!.left)
        assertEquals(160, scaled.top)
        assertEquals(648, scaled.right)
        assertEquals(320, scaled.bottom)
    }

    @Test
    fun captureLifecycleEnforcesStartPauseResumeStopAndRestart() {
        val machine = CaptureLifecycleMachine()
        assertEquals(CaptureLifecycleState.IDLE, machine.currentState)
        assertFalse(machine.canCaptureFrames())
        assertFalse(machine.isSessionBusy())

        // Start session gen 1: IDLE -> STARTING -> ACTIVE
        val gen1 = machine.tryStart("start_1")
        assertEquals(1L, gen1)
        assertEquals(CaptureLifecycleState.STARTING, machine.currentState)
        assertTrue(machine.isSessionBusy())
        assertFalse(machine.canCaptureFrames())

        // Cannot start duplicate overlapping session while STARTING
        assertNull(machine.tryStart("duplicate_while_starting"))

        assertTrue(machine.markActive(gen1))
        assertEquals(CaptureLifecycleState.ACTIVE, machine.currentState)
        assertTrue(machine.canCaptureFrames())

        // Cannot start duplicate session while ACTIVE
        assertNull(machine.tryStart("duplicate_while_active"))

        // Pause & Resume: ACTIVE -> PAUSED -> ACTIVE
        assertTrue(machine.tryPause())
        assertEquals(CaptureLifecycleState.PAUSED, machine.currentState)
        assertFalse(machine.canCaptureFrames())
        assertNull(machine.tryStart("duplicate_while_paused"))

        assertTrue(machine.tryResume())
        assertEquals(CaptureLifecycleState.ACTIVE, machine.currentState)
        assertTrue(machine.canCaptureFrames())

        // Controlled stop: ACTIVE -> STOPPING -> STOPPED
        assertTrue(machine.beginStop("user_stop"))
        assertEquals(CaptureLifecycleState.STOPPING, machine.currentState)
        assertFalse(machine.canCaptureFrames())
        assertFalse(machine.tryPause())
        assertFalse(machine.tryResume())
        assertNull(machine.tryStart("duplicate_while_stopping"))

        assertTrue(machine.completeStop("user_stop"))
        assertEquals(CaptureLifecycleState.STOPPED, machine.currentState)
        assertFalse(machine.canCaptureFrames())
        assertFalse(machine.isSessionBusy())

        // Stopped session cannot silently markActive or resume without fresh start
        assertFalse(machine.markActive(gen1))
        assertFalse(machine.tryResume())

        // Restart cleanly increments generation: STOPPED -> STARTING -> ACTIVE
        val gen2 = machine.tryStart("restart_2")
        assertEquals(2L, gen2)
        assertFalse(machine.markActive(gen1)) // Stale generation token rejected
        assertTrue(machine.markActive(gen2))
        assertEquals(CaptureLifecycleState.ACTIVE, machine.currentState)
        assertTrue(machine.canCaptureFrames())
    }

    @Test
    fun captureLifecycleHandlesPermissionDenialAndSystemInterruption() {
        val machine = CaptureLifecycleMachine()
        val gen1 = machine.tryStart("awaiting_consent")
        assertNotNull(gen1)

        // Simulate MediaProjection permission refused -> STARTING -> IDLE
        assertTrue(machine.cancelStartupToIdle("permission_denied", gen1))
        assertEquals(CaptureLifecycleState.IDLE, machine.currentState)
        assertFalse(machine.canCaptureFrames())
        assertFalse(machine.isSessionBusy())

        // Start valid session then simulate abrupt system interruption while PAUSED
        val gen2 = machine.tryStart("valid_start")
        assertNotNull(gen2)
        assertTrue(machine.markActive(gen2))
        assertTrue(machine.tryPause())
        assertTrue(machine.beginStop("media_projection_revoked"))
        assertTrue(machine.completeStop("media_projection_revoked"))
        assertEquals(CaptureLifecycleState.STOPPED, machine.currentState)
        assertFalse(machine.canCaptureFrames())
        assertEquals("media_projection_revoked", machine.transitionReason)
    }

    @Test
    fun captureScaledSizePreservesOrientationAndEvenDimensions() {
        val (pw, ph) = JarvisScreenCaptureService.computeScaledSize(1080, 2400, 720)
        assertEquals(720, pw)
        assertEquals(1600, ph)
        assertEquals(0, pw % 2)
        assertEquals(0, ph % 2)

        // Landscape rotation
        val (lw, lh) = JarvisScreenCaptureService.computeScaledSize(2400, 1080, 720)
        assertEquals(720, lw)
        assertEquals(324, lh)
        assertTrue(lw > lh)
        assertEquals(0, lw % 2)
        assertEquals(0, lh % 2)

        // Odd smaller dimensions clamped to even values
        val (ow, oh) = JarvisScreenCaptureService.computeScaledSize(541, 963, 720)
        assertEquals(540, ow)
        assertEquals(962, oh)
    }

    @Test
    fun configClampsPerformanceQueueAndRateLimitBounds() {
        val clamped = ScreenVisionConfig(
            minAnalysisIntervalMs = 100L,
            maxRemoteCallsPerMinute = 500,
            maxQueueSize = 99
        ).clamped()

        assertEquals(2000L, clamped.minAnalysisIntervalMs)
        assertEquals(30, clamped.maxRemoteCallsPerMinute)
        assertEquals(4, clamped.maxQueueSize)
    }

    @Test
    fun boundedFrameQueueDropsOldestPassiveAndPreservesManualPriority() {
        val droppedIds = mutableListOf<String>()
        data class Item(val id: String, val manual: Boolean)

        val queue = BoundedFrameQueue<Item>(
            initialMaxCapacity = 2,
            isPriority = { it.manual },
            onDrop = { droppedIds.add(it.id) }
        )

        assertEquals(0, queue.enqueue(Item("p1", manual = false)))
        assertEquals(0, queue.enqueue(Item("p2", manual = false)))
        // Adding p3 evicts p1 (oldest passive) and keeps p2, p3
        assertEquals(1, queue.enqueue(Item("p3", manual = false)))
        assertEquals(listOf("p1"), droppedIds)
        assertEquals(2, queue.size())

        // Replace with manual priority item + passive item, then overflow
        queue.clear()
        droppedIds.clear()
        queue.enqueue(Item("m1", manual = true))
        queue.enqueue(Item("p4", manual = false))
        queue.enqueue(Item("p5", manual = false))

        // Should drop passive p4, NOT manual m1
        assertEquals(listOf("p4"), droppedIds)
        assertEquals("m1", queue.poll()?.id)
        assertEquals("p5", queue.poll()?.id)
        assertNull(queue.poll())
    }

    @Test
    fun remoteCallRateLimiterEnforcesCooldownAndSlidingWindow() {
        var fakeClockMs = 10_000L
        val limiter = RemoteCallRateLimiter(windowMs = 60_000L, nowProvider = { fakeClockMs })

        // First passive analysis succeeds, second within cooldown is throttled
        assertTrue(limiter.allowPassiveAnalysis(minIntervalMs = 5000L))
        fakeClockMs += 2000L
        assertFalse(limiter.allowPassiveAnalysis(minIntervalMs = 5000L))
        fakeClockMs += 3500L
        assertTrue(limiter.allowPassiveAnalysis(minIntervalMs = 5000L))

        // Sliding window: max 2 calls per 60s
        assertTrue(limiter.tryAcquireRemoteCall(maxCallsPerMinute = 2))
        fakeClockMs += 1000L
        assertTrue(limiter.tryAcquireRemoteCall(maxCallsPerMinute = 2))
        fakeClockMs += 1000L
        assertFalse(limiter.tryAcquireRemoteCall(maxCallsPerMinute = 2))

        // Advance past window expiry
        fakeClockMs += 60_000L
        assertTrue(limiter.tryAcquireRemoteCall(maxCallsPerMinute = 2))
    }

    @Test
    fun performanceTrackerRecordsDurationsCountersErrorsAndMemory() {
        val tracker = ScreenVisionPerformanceTracker(
            memoryReader = { (32L * 1024L * 1024L) to (128L * 1024L * 1024L) }
        )

        tracker.recordCapture(12L)
        tracker.recordCapture(18L)
        tracker.recordOcr(40L)
        tracker.recordAnalysis(120L, isRemote = true)
        tracker.recordAnalysis(20L, isRemote = false)
        tracker.recordSkippedUnchanged()
        tracker.recordDroppedQueueFull()
        tracker.recordThrottled()
        tracker.recordRemoteRateLimited()
        tracker.recordError("Timeout OCR")

        val snap = tracker.snapshot()
        assertEquals(2, snap.framesCaptured)
        assertEquals(18L, snap.lastCaptureTimeMs)
        assertEquals(15.0, snap.avgCaptureTimeMs, 0.01)
        assertEquals(40L, snap.lastOcrTimeMs)
        assertEquals(2, snap.analysesCount)
        assertEquals(1, snap.remoteAnalysesCount)
        assertEquals(1, snap.localAnalysesCount)
        assertEquals(70.0, snap.avgAnalysisTimeMs, 0.01)
        assertEquals(1, snap.framesSkippedUnchanged)
        assertEquals(1, snap.framesDroppedQueueFull)
        assertEquals(1, snap.framesThrottled)
        assertEquals(1, snap.remoteCallsSkippedRateLimit)
        assertEquals(25, snap.memoryUsagePercent)
        assertEquals(1, snap.processingErrorsCount)
        assertEquals("Timeout OCR", snap.lastProcessingError)
    }

    @Test
    fun changeDetectorReusesPrecomputedLumaGridToSkipIdenticalFrames() {
        val detector = ScreenChangeDetector()
        val gridA = IntArray(256) { 64 }
        val gridSame = IntArray(256) { 65 }
        val gridDifferent = IntArray(256) { 210 }

        val (firstChanged, _) = detector.evaluate(
            bitmap = null,
            width = 720,
            height = 1280,
            orientation = "portrait",
            packageName = "com.example.app",
            visibleText = "Accueil",
            threshold = 0.08f,
            precomputedLumaGrid = gridA
        )
        assertTrue(firstChanged)

        val (secondChanged, secondDiff) = detector.evaluate(
            bitmap = null,
            width = 720,
            height = 1280,
            orientation = "portrait",
            packageName = "com.example.app",
            visibleText = "Accueil",
            threshold = 0.08f,
            precomputedLumaGrid = gridSame
        )
        assertFalse(secondChanged)
        assertTrue(secondDiff < 0.02f)

        val (thirdChanged, thirdDiff) = detector.evaluate(
            bitmap = null,
            width = 720,
            height = 1280,
            orientation = "portrait",
            packageName = "com.example.app",
            visibleText = "Accueil",
            threshold = 0.08f,
            precomputedLumaGrid = gridDifferent
        )
        assertTrue(thirdChanged)
        assertTrue(thirdDiff > 0.5f)
    }

    @Test
    fun visualInterpreterUnderstandsSettingsBrowserMessagingAndForms() {
        // 1. Paramètres Android (with toggles ON/OFF)
        val settingsElements = listOf(
            UiElementSnapshot(id = "s1", className = "Switch", text = "Wi-Fi", isClickable = true, isCheckable = true, isChecked = true, bounds = UiBounds(580, 220, 680, 280)),
            UiElementSnapshot(id = "s2", className = "Switch", text = "Bluetooth", isClickable = true, isCheckable = true, isChecked = false, bounds = UiBounds(580, 340, 680, 400))
        )
        val settingsVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.android.settings",
            appTitle = "",
            rawText = "Réseau et Internet\nWi-Fi\nBluetooth",
            elements = settingsElements,
            isFlagSecure = false,
            containsPasswordField = false
        )
        val settingsRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_set",
            now = 1000L,
            query = "Quels paramètres sont affichés ?",
            mode = ScreenVisionMode.MANUAL,
            packageName = "com.android.settings",
            appTitle = "",
            verdict = settingsVerdict,
            ocrEngineUsed = "accessibility+mlkit",
            frameWidth = 720,
            frameHeight = 1280
        )
        assertEquals("Paramètres Android", settingsRes.appDisplay)
        assertEquals("settings", settingsRes.detectedCategory)
        assertEquals(ScreenQuestionIntent.SETTINGS_GUIDANCE, settingsRes.intent)
        assertTrue(settingsRes.record.explanation.contains("Wi-Fi"))
        assertTrue(settingsRes.record.explanation.contains("activé"))
        assertTrue(settingsRes.record.explanation.contains("désactivé"))

        // 2. Navigateur Web
        val browserVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.android.chrome",
            appTitle = "Google Chrome",
            rawText = "https://developer.android.com/guide\nDocumentation Android\nAccepter les cookies",
            elements = listOf(
                UiElementSnapshot(id = "b1", className = "Button", text = "Accepter", isClickable = true, bounds = UiBounds(480, 1080, 680, 1160))
            ),
            isFlagSecure = false,
            containsPasswordField = false
        )
        val browserRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_web",
            now = 2000L,
            query = "Qu'est-ce qui apparaît sur mon écran ?",
            mode = ScreenVisionMode.MANUAL,
            packageName = "com.android.chrome",
            appTitle = "Google Chrome",
            verdict = browserVerdict,
            ocrEngineUsed = "mlkit"
        )
        assertEquals("web", browserRes.detectedCategory)
        assertEquals(ScreenQuestionIntent.DESCRIBE_SCREEN, browserRes.intent)
        assertTrue(browserRes.record.observedFacts.any { it.contains("developer.android.com") })

        // 3. Messagerie (WhatsApp + sensitive "Envoyer" action)
        val chatVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.whatsapp",
            appTitle = "WhatsApp",
            rawText = "Alice : Tu arrives à quelle heure ?\nMoi : Dans 10 minutes",
            elements = listOf(
                UiElementSnapshot(id = "m1", className = "EditText", text = "Message", isEditable = true),
                UiElementSnapshot(id = "m2", className = "Button", text = "Envoyer", isClickable = true, bounds = UiBounds(580, 1140, 690, 1230))
            ),
            isFlagSecure = false,
            containsPasswordField = false
        )
        val chatRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_chat",
            now = 3000L,
            query = "Résume la conversation affichée",
            mode = ScreenVisionMode.MANUAL,
            packageName = "com.whatsapp",
            appTitle = "WhatsApp",
            verdict = chatVerdict,
            ocrEngineUsed = "accessibility",
            frameWidth = 720,
            frameHeight = 1280
        )
        assertEquals("conversation", chatRes.detectedCategory)
        assertEquals(ScreenQuestionIntent.CONVERSATION_SUMMARY, chatRes.intent)
        assertTrue(chatRes.record.suggestedActions.any { it.target == "Envoyer" && it.sensitive })

        // 4. Formulaire (with password masked)
        val formElements = listOf(
            UiElementSnapshot(id = "f1", className = "EditText", text = "user@example.com", isEditable = true),
            UiElementSnapshot(id = "f2", className = "EditText", text = "MonMotDePasse!", isEditable = true, isPassword = true),
            UiElementSnapshot(id = "f3", className = "Button", text = "Se connecter", isClickable = true, bounds = UiBounds(200, 700, 520, 780))
        )
        val formVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.account",
            appTitle = "Mon Compte",
            rawText = "Connexion\nEmail",
            elements = formElements,
            isFlagSecure = false,
            containsPasswordField = true
        )
        val formRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_form",
            now = 4000L,
            query = "Aide-moi à remplir ce formulaire",
            mode = ScreenVisionMode.MANUAL,
            packageName = "com.example.account",
            appTitle = "Mon Compte",
            verdict = formVerdict,
            ocrEngineUsed = "accessibility",
            frameWidth = 720,
            frameHeight = 1280
        )
        assertEquals("form", formRes.detectedCategory)
        assertEquals(ScreenQuestionIntent.FORM_HELP, formRes.intent)
        assertFalse(formRes.record.explanation.contains("MonMotDePasse!"))
        assertTrue(formRes.record.observedFacts.any { it.contains("[MASQUÉ]") })
    }

    @Test
    fun visualInterpreterHandlesErrorLowTextComplexUiAndMultiCaptureDelta() {
        // 5. Message d'erreur exact + diagnostic
        val errVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.cloud",
            appTitle = "Synchronisation",
            rawText = "Erreur réseau : HTTP 503 Service indisponible\nVeuillez réessayer",
            elements = listOf(
                UiElementSnapshot(id = "e1", className = "Button", text = "Réessayer", isClickable = true, bounds = UiBounds(240, 820, 480, 900))
            ),
            isFlagSecure = false,
            containsPasswordField = false
        )
        val errRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_err",
            now = 5000L,
            query = "Comment résoudre cette erreur ?",
            mode = ScreenVisionMode.SMART,
            packageName = "com.example.cloud",
            appTitle = "Synchronisation",
            verdict = errVerdict,
            ocrEngineUsed = "mlkit"
        )
        assertEquals("error", errRes.detectedCategory)
        assertEquals(ScreenQuestionIntent.ERROR_DIAGNOSIS, errRes.intent)
        assertTrue(errRes.record.explanation.contains("HTTP 503"))
        assertTrue(errRes.record.hypotheses.isNotEmpty())

        // 6. Écran peu textuel : ne doit jamais inventer de contenu
        val lowTextVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.gallery",
            appTitle = "Galerie",
            rawText = "",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false
        )
        val lowTextRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_low",
            now = 6000L,
            query = "Qu'est-ce qui apparaît sur mon écran ?",
            mode = ScreenVisionMode.MANUAL,
            packageName = "com.example.gallery",
            appTitle = "Galerie",
            verdict = lowTextVerdict,
            ocrEngineUsed = "mlkit"
        )
        assertTrue(lowTextRes.isLowText)
        assertTrue(lowTextRes.record.explanation.contains("insuffisantes"))
        assertTrue(lowTextRes.record.suggestedActions.isEmpty())

        // 7. Interface complexe (menus + boutons localisés) & comparaison multi-captures
        val ctx = ScreenContextManager()
        ctx.compareWithPrevious(
            packageName = "com.example.shop",
            appTitle = "Boutique",
            sanitizedText = "Catalogue\nPanier vide",
            elements = listOf(UiElementSnapshot(id = "nav1", className = "Tab", text = "Catalogue", isClickable = true)),
            diffRatio = 0.0f
        )
        val complexElements = listOf(
            UiElementSnapshot(id = "m1", className = "ToolbarMenuItem", resourceId = "menu_back", contentDescription = "Menu principal", isClickable = true, bounds = UiBounds(20, 40, 120, 120)),
            UiElementSnapshot(id = "b1", className = "Button", text = "Continuer", isClickable = true, bounds = UiBounds(520, 1120, 690, 1220))
        )
        val delta = ctx.compareWithPrevious(
            packageName = "com.example.checkout",
            appTitle = "Validation",
            sanitizedText = "Récapitulatif\nLivraison express\nContinuer",
            elements = complexElements,
            diffRatio = 0.42f
        )
        assertTrue(delta.hasPrevious)
        assertTrue(delta.appChanged)
        assertTrue(delta.addedLines.contains("Livraison express"))
        assertTrue(delta.newButtons.contains("Continuer"))

        val complexVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.checkout",
            appTitle = "Validation",
            rawText = "Récapitulatif\nLivraison express\nContinuer",
            elements = complexElements,
            isFlagSecure = false,
            containsPasswordField = false
        )
        val clickRes = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = "a_complex",
            now = 7000L,
            query = "Où dois-je cliquer pour continuer ?",
            mode = ScreenVisionMode.MANUAL,
            packageName = "com.example.checkout",
            appTitle = "Validation",
            verdict = complexVerdict,
            ocrEngineUsed = "accessibility",
            frameWidth = 720,
            frameHeight = 1280,
            delta = delta
        )
        assertEquals(ScreenQuestionIntent.WHERE_TO_CLICK, clickRes.intent)
        assertTrue(clickRes.record.explanation.contains("Continuer"))
        assertTrue(clickRes.record.explanation.contains("en bas à droite"))
        assertTrue(clickRes.record.observedFacts.any { it.contains("Menu principal") && it.contains("en haut à gauche") })
        assertTrue(clickRes.record.observedFacts.any { it.contains("Comparaison avec la capture précédente") })
    }

    // --- MISSION 5 : FIABILISATION DU CONTRÔLE ET DES INTERACTIONS ANDROID ---

    @Test
    fun actionGuardRequiresAccessibilityAndRejectsUnjustifiedCoordinates() {
        val snapshot = AccessibilitySnapshot(
            packageName = "com.example.shop",
            appTitle = "Boutique",
            combinedText = "Catalogue\nContinuer",
            elements = listOf(
                UiElementSnapshot(
                    id = "btn_next",
                    className = "Button",
                    text = "Continuer",
                    isClickable = true,
                    bounds = UiBounds(200, 1000, 520, 1100)
                )
            ),
            displayWidth = 720,
            displayHeight = 1280
        )

        // Accessibility inactive blocks UI click -> unsupported
        val accOff = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", target = "Continuer"),
            liveSnapshot = snapshot,
            isAccessibilityEnabled = false
        )
        assertNotNull(accOff)
        assertEquals("unsupported", accOff!!.status)
        assertEquals("ACCESSIBILITY_SERVICE_INACTIVE", accOff.errorCode)

        // open_app does NOT require AccessibilityService
        val openAppAccOff = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "open_app", target = "com.android.chrome"),
            liveSnapshot = snapshot,
            isAccessibilityEnabled = false
        )
        assertNull(openAppAccOff)

        // Unjustified coordinates outside any UI element rejected
        val bareCoords = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", x = 50f, y = 50f),
            liveSnapshot = snapshot,
            isAccessibilityEnabled = true
        )
        assertNotNull(bareCoords)
        assertEquals("failed", bareCoords!!.status)
        assertEquals("UNJUSTIFIED_COORDINATES", bareCoords.errorCode)

        // Target absent from observed Accessibility tree rejected
        val missingTarget = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", target = "Supprimer tout"),
            liveSnapshot = snapshot,
            isAccessibilityEnabled = true
        )
        assertNotNull(missingTarget)
        assertEquals("failed", missingTarget!!.status)
        assertEquals("TARGET_NOT_FOUND", missingTarget.errorCode)
    }

    @Test
    fun actionGuardBlocksSecurityScreensAndNeverBypassesProtections() {
        // FLAG_SECURE blocks automated click
        val flagSecureSnap = AccessibilitySnapshot(
            packageName = "com.example.secret",
            combinedText = "Confidentiel",
            isFlagSecureSuspected = true
        )
        val flagRes = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", target = "Suivant"),
            liveSnapshot = flagSecureSnap,
            isAccessibilityEnabled = true
        )
        assertEquals("SECURITY_SCREEN_PROTECTED", flagRes?.errorCode)

        // Android permission dialog non-bypass
        val permSnap = AccessibilitySnapshot(
            packageName = "com.google.android.permissioncontroller",
            appTitle = "Autorisations",
            combinedText = "Autoriser l'accès à la caméra ?",
            elements = listOf(UiElementSnapshot(id = "allow", className = "Button", text = "Autoriser", isClickable = true))
        )
        val permRes = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", target = "Autoriser"),
            liveSnapshot = permSnap,
            isAccessibilityEnabled = true
        )
        assertEquals("SECURITY_SCREEN_PROTECTED", permRes?.errorCode)

        // Banking app open_app and login validation button non-bypass
        val bankOpen = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "open_app", target = "com.revolut.revolut"),
            liveSnapshot = AccessibilitySnapshot(packageName = "com.android.launcher"),
            isAccessibilityEnabled = true
        )
        assertEquals("SECURITY_SCREEN_PROTECTED", bankOpen?.errorCode)

        val loginSnap = AccessibilitySnapshot(
            packageName = "com.example.auth",
            appTitle = "Connexion",
            combinedText = "Connexion\nMot de passe",
            containsPasswordField = true,
            elements = listOf(
                UiElementSnapshot(id = "pwd", className = "EditText", isPassword = true, isEditable = true),
                UiElementSnapshot(id = "btn_login", className = "Button", text = "Se connecter", isClickable = true)
            )
        )
        val pwdFill = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "fill_field", target = "pwd", textValue = "1234"),
            liveSnapshot = loginSnap,
            isAccessibilityEnabled = true
        )
        assertEquals("SECURITY_SCREEN_PROTECTED", pwdFill?.errorCode)

        val loginClick = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", target = "Se connecter"),
            liveSnapshot = loginSnap,
            isAccessibilityEnabled = true
        )
        assertEquals("SECURITY_SCREEN_PROTECTED", loginClick?.errorCode)
    }

    @Test
    fun actionGuardDetectsUiChangeExpirationDoubleClickAndPostActionOutcome() {
        val now = 100_000L
        val debouncer = ActionExecutionDebouncer(cooldownMs = 1_200L)
        val settingsSnap = AccessibilitySnapshot(
            packageName = "com.android.settings",
            appTitle = "Paramètres",
            combinedText = "Réseau et Internet\nWi-Fi\nRechercher",
            elements = listOf(
                UiElementSnapshot(id = "sw_wifi", className = "Switch", text = "Wi-Fi", isClickable = true, isCheckable = true, isChecked = false),
                UiElementSnapshot(id = "in_search", className = "EditText", text = "Rechercher", isEditable = true)
            )
        )

        // Expired deadline
        val expired = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(actionType = "click", target = "Wi-Fi", expiresAtMs = now - 500L),
            liveSnapshot = settingsSnap,
            isAccessibilityEnabled = true,
            nowMs = now
        )
        assertEquals("expired", expired?.status)
        assertEquals("COMMAND_EXPIRED", expired?.errorCode)

        // UI changed between analysis and execution
        val changedPkg = ScreenActionGuard.validatePreExecution(
            request = ScreenInteractionRequest(
                actionType = "click",
                target = "Wi-Fi",
                expectedPackage = "com.android.chrome"
            ),
            liveSnapshot = settingsSnap,
            isAccessibilityEnabled = true,
            nowMs = now
        )
        assertEquals("UI_CHANGED_BEFORE_ACTION", changedPkg?.errorCode)

        // Debouncer allows first valid click and blocks rapid double-click
        val reqClick = ScreenInteractionRequest(
            actionType = "select_option",
            target = "Wi-Fi",
            expectedPackage = "com.android.settings",
            capturedAtMs = now - 2_000L,
            expiresAtMs = now + 20_000L
        )
        assertNull(
            ScreenActionGuard.validatePreExecution(
                request = reqClick,
                liveSnapshot = settingsSnap,
                isAccessibilityEnabled = true,
                nowMs = now,
                debouncer = debouncer
            )
        )
        // Concurrent in-flight double-click blocked
        val concurrentDup = ScreenActionGuard.validatePreExecution(
            request = reqClick,
            liveSnapshot = settingsSnap,
            isAccessibilityEnabled = true,
            nowMs = now + 100L,
            debouncer = debouncer
        )
        assertEquals("DOUBLE_ACTION_PREVENTED", concurrentDup?.errorCode)

        // Finish execution then test cooldown (< 1200ms)
        val sig = ScreenActionGuard.normalizeActionSignature(reqClick, settingsSnap.packageName)
        debouncer.finish(sig, executed = true, nowMs = now + 200L)
        val rapidDup = ScreenActionGuard.validatePreExecution(
            request = reqClick,
            liveSnapshot = settingsSnap,
            isAccessibilityEnabled = true,
            nowMs = now + 500L,
            debouncer = debouncer
        )
        assertEquals("DOUBLE_ACTION_PREVENTED", rapidDup?.errorCode)

        // Post-action verification for select_option toggle, fill_field, and open_app
        val afterToggleSnap = settingsSnap.copy(
            elements = listOf(
                UiElementSnapshot(id = "sw_wifi", className = "Switch", text = "Wi-Fi", isClickable = true, isCheckable = true, isChecked = true),
                UiElementSnapshot(id = "in_search", className = "EditText", text = "batterie", isEditable = true)
            )
        )
        val (toggleOk, toggleSummary) = ScreenActionGuard.verifyPostActionOutcome(reqClick, settingsSnap, afterToggleSnap)
        assertTrue(toggleOk)
        assertTrue(toggleSummary.contains("activé"))

        val (fillOk, _) = ScreenActionGuard.verifyPostActionOutcome(
            request = ScreenInteractionRequest(actionType = "fill_field", target = "in_search", textValue = "batterie"),
            before = settingsSnap,
            after = afterToggleSnap
        )
        assertTrue(fillOk)

        val (openOk, _) = ScreenActionGuard.verifyPostActionOutcome(
            request = ScreenInteractionRequest(actionType = "open_app", target = "Chrome"),
            before = settingsSnap,
            after = AccessibilitySnapshot(packageName = "com.android.chrome"),
            launchedPackage = "com.android.chrome"
        )
        assertTrue(openOk)
    }

    @Test
    fun pixelRedactorMultiPointVerificationDetectsTamperedCornersAndOutOfBounds() {
        val width = 100
        val height = 100
        val opaqueBlack = 0xFF000000.toInt()
        val white = 0xFFFFFFFF.toInt()
        val translucentBlack = 0x80000000.toInt()

        val region = UiBounds(left = 10, top = 20, right = 60, bottom = 50)
        val samples = ScreenPixelRedactor.computeVerificationSamplePoints(region, width, height)
        assertTrue(samples.contains(10 to 20)) // top-left corner
        assertTrue(samples.contains(59 to 20)) // top-right corner
        assertTrue(samples.contains(10 to 49)) // bottom-left corner
        assertTrue(samples.contains(59 to 49)) // bottom-right corner
        assertTrue(samples.contains(34 to 34)) // interior center

        // 1. Fully opaque black box passes verification
        val validPixels = IntArray(width * height) { white }
        for (y in region.top until region.bottom) {
            for (x in region.left until region.right) {
                validPixels[y * width + x] = opaqueBlack
            }
        }
        assertTrue(ScreenPixelRedactor.verifyArgbBufferRegionsMasked(validPixels, width, height, listOf(region)))

        // 2. Corner left unmasked fails closed even when center is black
        val cornerTampered = validPixels.copyOf()
        cornerTampered[region.top * width + (region.right - 1)] = white
        assertFalse(ScreenPixelRedactor.verifyArgbBufferRegionsMasked(cornerTampered, width, height, listOf(region)))

        // 3. Semi-transparent mask fails closed
        val semiTransparent = validPixels.copyOf()
        semiTransparent[34 * width + 34] = translucentBlack
        assertFalse(ScreenPixelRedactor.verifyArgbBufferRegionsMasked(semiTransparent, width, height, listOf(region)))

        // 4. Completely out-of-bounds region fails closed
        assertFalse(
            ScreenPixelRedactor.verifyArgbBufferRegionsMasked(
                validPixels,
                width,
                height,
                listOf(UiBounds(120, 20, 180, 50))
            )
        )

        // 5. Interior 2px horizontal stripe inside masked region fails closed
        val stripeTampered = validPixels.copyOf()
        for (x in (region.left + 2) until (region.right - 2)) {
            stripeTampered[35 * width + x] = white
            stripeTampered[36 * width + x] = white
        }
        assertFalse(ScreenPixelRedactor.verifyArgbBufferRegionsMasked(stripeTampered, width, height, listOf(region)))
    }

    @Test
    fun mlKitFailureOnBitmapAndInlinePasswordFailClosed() {
        val cleanVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.docs",
            appTitle = "Documentation",
            rawText = "Page normale",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false,
            isAccessibilityEnabled = true,
            bitmapWidth = 720,
            bitmapHeight = 1280,
            displayWidth = 720,
            displayHeight = 1280
        )
        assertTrue(cleanVerdict.allowed)

        // ML Kit OCR failure on bitmap MUST fail closed on remote upload & preview
        val ocrFailedAuth = ScreenPixelRedactor.authorizeTransmission(
            verdict = cleanVerdict,
            redaction = null,
            hasBitmap = true,
            ocrEngineUsed = "mlkit_failed+accessibility",
            allowRemoteAiRequested = true
        )
        assertFalse(ocrFailedAuth.allowedRemoteImage)
        assertFalse(ocrFailedAuth.allowedRemoteText)
        assertFalse(ocrFailedAuth.allowedPreview)
        assertEquals("BLOCKED_OCR_FAILED", ocrFailedAuth.riskLevel)

        // Inline password secret in raw OCR text without bounding box MUST fail closed AND redact sanitizedText
        val inlinePwdVerdict = ScreenPrivacyFilter.audit(
            packageName = "com.example.notes",
            appTitle = "Notes",
            rawText = "Mot de passe: SuperSecretInline99",
            elements = emptyList(),
            isFlagSecure = false,
            containsPasswordField = false,
            isAccessibilityEnabled = true,
            bitmapWidth = 720,
            bitmapHeight = 1280,
            displayWidth = 720,
            displayHeight = 1280
        )
        assertTrue(inlinePwdVerdict.unlocalizedSensitive)
        assertFalse(inlinePwdVerdict.transmissionAuth!!.allowedRemoteImage)
        assertFalse(inlinePwdVerdict.transmissionAuth!!.allowedPreview)
        assertFalse(inlinePwdVerdict.sanitizedText.contains("SuperSecretInline99"))
        assertTrue(inlinePwdVerdict.sanitizedText.contains("[MOT_DE_PASSE_MASQUÉ]"))

        // Spaced IBAN must be redacted as 'iban' rather than misclassified as a credit card
        val (ibanSanitized, ibanCategories) = ScreenPrivacyFilter.sanitizeText("Virement vers FR76 3000 6000 0112 3456 7890 189")
        assertTrue(ibanSanitized.contains("[IBAN_MASQUÉ]"))
        assertFalse(ibanSanitized.contains("[CARTE_MASQUÉE]"))
        assertTrue(ibanCategories.contains("iban"))
        assertFalse(ibanCategories.contains("credit_card"))
    }

    @Test
    fun multiResolutionScalingPreservesSensitiveBoundsAcrossResolutionsAndOrientations() {
        // Portrait 1440x3200 -> 720x1600 (0.5x scale)
        val qhdScaled = ScreenPixelRedactor.scaleBoundsToBitmap(
            bounds = UiBounds(100, 400, 1200, 560),
            bitmapWidth = 720,
            bitmapHeight = 1600,
            displayWidth = 1440,
            displayHeight = 3200
        )
        assertNotNull(qhdScaled)
        assertEquals(UiBounds(50, 200, 600, 280), qhdScaled)

        // Landscape 2400x1080 -> 720x324 (0.3x scale)
        val landscapeScaled = ScreenPixelRedactor.scaleBoundsToBitmap(
            bounds = UiBounds(300, 150, 1900, 350),
            bitmapWidth = 720,
            bitmapHeight = 324,
            displayWidth = 2400,
            displayHeight = 1080
        )
        assertNotNull(landscapeScaled)
        assertEquals(UiBounds(90, 45, 570, 105), landscapeScaled)

        // Standard 720x1280 identity scaling
        val hdIdentity = ScreenPixelRedactor.scaleBoundsToBitmap(
            bounds = UiBounds(40, 120, 440, 200),
            bitmapWidth = 720,
            bitmapHeight = 1280,
            displayWidth = 720,
            displayHeight = 1280
        )
        assertEquals(UiBounds(40, 120, 440, 200), hdIdentity)
    }
}
