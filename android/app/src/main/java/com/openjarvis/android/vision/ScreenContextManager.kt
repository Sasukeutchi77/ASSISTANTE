package com.openjarvis.android.vision

import java.util.UUID

/**
 * Maintains a bounded, strictly volatile in-memory rolling context of the current vision session.
 * Never persists screenshots or raw frame bytes to disk.
 */
class ScreenContextManager(
    private val maxHistorySize: Int = 15,
    private val maxEventsSize: Int = 20
) {
    private val history = ArrayDeque<ScreenAnalysisRecord>(maxHistorySize + 1)
    private val events = ArrayDeque<SmartVisionEvent>(maxEventsSize + 1)
    private var previousPackage: String = ""
    private var previousTitle: String = ""
    private var previousTextDigest: String = ""

    private val errorKeywords = listOf(
        "erreur", "error", "échec", "failed", "impossible", "exception",
        "ne répond pas", "isn't responding", "crash", "refusé", "denied",
        "hors ligne", "no internet", "connexion perdue", "timeout"
    )

    @Synchronized
    fun recordAnalysis(record: ScreenAnalysisRecord): List<ScreenAnalysisRecord> {
        history.addFirst(record)
        while (history.size > maxHistorySize) {
            history.removeLast()
        }
        return history.toList()
    }

    @Synchronized
    fun getHistory(): List<ScreenAnalysisRecord> = history.toList()

    @Synchronized
    fun getEvents(): List<SmartVisionEvent> = events.toList()

    @Synchronized
    fun buildPreviousContextSummary(): String {
        val recent = history.take(3)
        if (recent.isEmpty()) return ""
        return recent.joinToString("\n") { rec ->
            "[${rec.appTitle.ifBlank { rec.packageName }}] ${rec.spokenSummary.take(180)}"
        }
    }

    /**
     * Detects meaningful UI transitions for Smart Vision mode (advisory suggestions only;
     * never auto-executes messages, purchases, or sensitive interactions).
     */
    @Synchronized
    fun detectSmartEvents(
        packageName: String,
        appTitle: String,
        sanitizedText: String,
        elements: List<UiElementSnapshot>
    ): List<SmartVisionEvent> {
        val detected = mutableListOf<SmartVisionEvent>()
        val lowerText = sanitizedText.lowercase()
        val cleanTitle = appTitle.ifBlank { packageName.substringAfterLast('.') }
        val digest = sanitizedText.take(240)

        if (packageName.isNotBlank() && previousPackage.isNotBlank() && packageName != previousPackage) {
            detected.add(
                SmartVisionEvent(
                    id = "evt_${UUID.randomUUID().toString().take(8)}",
                    type = SmartVisionEventType.APP_CHANGED,
                    packageName = packageName,
                    appTitle = cleanTitle,
                    title = "Application ouverte : $cleanTitle",
                    suggestion = "Souhaitez-vous que je résume ce nouvel écran ?"
                )
            )
        } else if (previousTitle.isNotBlank() && cleanTitle != previousTitle && digest != previousTextDigest) {
            detected.add(
                SmartVisionEvent(
                    id = "evt_${UUID.randomUUID().toString().take(8)}",
                    type = SmartVisionEventType.PAGE_CHANGED,
                    packageName = packageName,
                    appTitle = cleanTitle,
                    title = "Nouvelle page : $cleanTitle",
                    suggestion = "Je peux expliquer le contenu de cette nouvelle page."
                )
            )
        }

        val matchedError = errorKeywords.firstOrNull { lowerText.contains(it) }
        if (matchedError != null && digest != previousTextDigest) {
            detected.add(
                SmartVisionEvent(
                    id = "evt_${UUID.randomUUID().toString().take(8)}",
                    type = SmartVisionEventType.ERROR_DETECTED,
                    packageName = packageName,
                    appTitle = cleanTitle,
                    title = "Erreur potentielle détectée (« $matchedError »)",
                    suggestion = "Voulez-vous une explication basée sur le message affiché ?"
                )
            )
        }

        val editableCount = elements.count { it.isEditable }
        if (editableCount >= 2 && digest != previousTextDigest) {
            detected.add(
                SmartVisionEvent(
                    id = "evt_${UUID.randomUUID().toString().take(8)}",
                    type = SmartVisionEventType.FORM_OPENED,
                    packageName = packageName,
                    appTitle = cleanTitle,
                    title = "Formulaire ouvert ($editableCount champs détectés)",
                    suggestion = "Je peux vous guider champ par champ sans soumettre automatiquement."
                )
            )
        }

        if ((packageName == "com.android.settings" || packageName.startsWith("com.android.settings.")) &&
            packageName != previousPackage
        ) {
            detected.add(
                SmartVisionEvent(
                    id = "evt_${UUID.randomUUID().toString().take(8)}",
                    type = SmartVisionEventType.SETTINGS_OPENED,
                    packageName = packageName,
                    appTitle = cleanTitle,
                    title = "Paramètres Android affichés",
                    suggestion = "Dites-moi quel réglage vous recherchez pour être guidé."
                )
            )
        }

        if ((lowerText.contains("réessayer") || lowerText.contains("retry") || lowerText.contains("autoriser")) &&
            digest != previousTextDigest && matchedError == null
        ) {
            detected.add(
                SmartVisionEvent(
                    id = "evt_${UUID.randomUUID().toString().take(8)}",
                    type = SmartVisionEventType.UI_DIFFICULTY,
                    packageName = packageName,
                    appTitle = cleanTitle,
                    title = "Boîte de dialogue ou action attendue",
                    suggestion = "Demandez-moi avant de confirmer si vous souhaitez une explication."
                )
            )
        }

        previousPackage = packageName
        previousTitle = cleanTitle
        previousTextDigest = digest

        for (evt in detected) {
            events.addFirst(evt)
        }
        while (events.size > maxEventsSize) {
            events.removeLast()
        }
        return detected
    }

    @Synchronized
    fun clearSession() {
        history.clear()
        events.clear()
        previousPackage = ""
        previousTitle = ""
        previousTextDigest = ""
    }
}
