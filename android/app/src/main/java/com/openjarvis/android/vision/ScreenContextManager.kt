package com.openjarvis.android.vision

import java.util.UUID

/**
 * Maintains a bounded, strictly volatile in-memory rolling context of the current vision session.
 * Tracks visual progression across consecutive captures (app transitions, added/removed texts,
 * new buttons/controls) without ever persisting screenshots or raw frame bytes to disk.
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

    private var lastSnapshotPackage: String = ""
    private var lastSnapshotAppLabel: String = ""
    private var lastSnapshotLines: List<String> = emptyList()
    private var lastSnapshotButtons: Set<String> = emptySet()
    private var lastDeltaSummary: ScreenDeltaSummary? = null

    private val errorKeywords = listOf(
        "erreur", "error", "échec", "echec", "failed", "impossible", "exception",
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
    fun getLatestDelta(): ScreenDeltaSummary? = lastDeltaSummary

    /**
     * Compares the current sanitized capture against the previous snapshot to identify
     * application transitions, newly appeared/removed texts, and new interactive buttons.
     */
    @Synchronized
    fun compareWithPrevious(
        packageName: String,
        appTitle: String,
        sanitizedText: String,
        elements: List<UiElementSnapshot>,
        diffRatio: Float
    ): ScreenDeltaSummary {
        val currentApp = appTitle.ifBlank { packageName.substringAfterLast('.').ifBlank { "Écran actif" } }
        val currentLines = sanitizedText
            .lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .take(40)
            .toList()
        val currentButtons = elements
            .filter { it.isClickable && !it.isPassword }
            .map { it.displayLabel().trim() }
            .filter { it.isNotEmpty() }
            .toSet()

        if (lastSnapshotLines.isEmpty() && lastSnapshotPackage.isBlank()) {
            lastSnapshotPackage = packageName
            lastSnapshotAppLabel = currentApp
            lastSnapshotLines = currentLines
            lastSnapshotButtons = currentButtons
            val initial = ScreenDeltaSummary(
                hasPrevious = false,
                currentApp = currentApp,
                diffRatio = diffRatio,
                summary = "Première capture de la session sur « $currentApp »."
            )
            lastDeltaSummary = initial
            return initial
        }

        val prevSet = lastSnapshotLines.toSet()
        val currSet = currentLines.toSet()
        val added = currentLines.filter { !prevSet.contains(it) }.take(5)
        val removed = lastSnapshotLines.filter { !currSet.contains(it) }.take(4)
        val newButtons = currentButtons.filter { !lastSnapshotButtons.contains(it) }.take(4)
        val appChanged = packageName.isNotBlank() && lastSnapshotPackage.isNotBlank() && packageName != lastSnapshotPackage

        val parts = mutableListOf<String>()
        if (appChanged) {
            parts.add("Changement d'application : « $lastSnapshotAppLabel » → « $currentApp ».")
        } else if (diffRatio >= 0.08f) {
            parts.add("Variation visuelle de ${(diffRatio * 100).toInt()}% sur « $currentApp ».")
        }
        if (added.isNotEmpty()) {
            parts.add("Nouveaux textes : ${added.take(3).joinToString(" · ").take(180)}.")
        }
        if (newButtons.isNotEmpty()) {
            parts.add("Nouveaux contrôles : ${newButtons.joinToString(", ")}.")
        }
        if (removed.isNotEmpty() && added.isEmpty() && !appChanged) {
            parts.add("Éléments disparus : ${removed.take(2).joinToString(" · ").take(120)}.")
        }

        val summary = if (parts.isNotEmpty()) {
            parts.joinToString(" ")
        } else {
            "Interface stable sur « $currentApp » (aucun changement textuel majeur)."
        }

        val delta = ScreenDeltaSummary(
            hasPrevious = true,
            appChanged = appChanged,
            previousApp = lastSnapshotAppLabel,
            currentApp = currentApp,
            addedLines = added,
            removedLines = removed,
            newButtons = newButtons,
            diffRatio = diffRatio,
            summary = summary
        )

        lastSnapshotPackage = packageName
        lastSnapshotAppLabel = currentApp
        lastSnapshotLines = currentLines
        lastSnapshotButtons = currentButtons
        lastDeltaSummary = delta
        return delta
    }

    @Synchronized
    fun buildPreviousContextSummary(): String {
        val parts = mutableListOf<String>()
        lastDeltaSummary?.takeIf { it.hasPrevious && it.summary.isNotBlank() }?.let {
            parts.add("Progression récente : ${it.summary}")
        }
        val recent = history.take(3)
        recent.forEach { rec ->
            parts.add("[${rec.appTitle.ifBlank { rec.packageName }}] ${rec.spokenSummary.take(180)}")
        }
        return parts.joinToString("\n")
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
                    suggestion = "Souhaitez-vous que je résume ce nouvel écran ?",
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
        lastSnapshotPackage = ""
        lastSnapshotAppLabel = ""
        lastSnapshotLines = emptyList()
        lastSnapshotButtons = emptySet()
        lastDeltaSummary = null
    }
}
