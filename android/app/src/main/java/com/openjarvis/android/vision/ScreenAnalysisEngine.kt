package com.openjarvis.android.vision

import com.openjarvis.android.config.ConfigManager
import com.openjarvis.android.logging.JarvisLogger
import com.openjarvis.android.storage.SecureVault
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Pure-JVM visual interpreter for structured screen understanding across:
 * - Android Settings (with toggle ON/OFF state)
 * - Web browsers
 * - Messaging conversations
 * - Forms (with password masking)
 * - Error dialogs & diagnostics
 * - Low-text / insufficient-info screens (never invents missing UI)
 * - Complex layouts (spatial button/menu locations & multi-capture visual diffs)
 */
object ScreenVisualInterpreter {

    private val KNOWN_APP_LABELS = mapOf(
        "com.android.settings" to "Paramètres Android",
        "com.android.chrome" to "Google Chrome",
        "org.mozilla.firefox" to "Firefox",
        "com.microsoft.emmx" to "Microsoft Edge",
        "com.whatsapp" to "WhatsApp",
        "org.telegram.messenger" to "Telegram",
        "com.google.android.apps.messaging" to "Google Messages",
        "com.samsung.android.messaging" to "Samsung Messages",
        "com.facebook.orca" to "Messenger",
        "com.google.android.gm" to "Gmail",
        "com.android.vending" to "Google Play Store",
        "com.google.android.youtube" to "YouTube",
        "com.android.systemui" to "Interface système Android"
    )

    private val ERROR_KEYWORDS = listOf(
        "erreur", "error", "échec", "echec", "failed", "impossible", "exception",
        "ne répond pas", "isn't responding", "crash", "refusé", "denied",
        "hors ligne", "no internet", "connexion perdue", "timeout", "invalide", "invalid",
        "http 4", "http 5", "401", "403", "404", "500", "502", "503"
    )

    data class InterpretedScreen(
        val appDisplay: String,
        val detectedCategory: String,
        val intent: ScreenQuestionIntent,
        val lines: List<String>,
        val errorLines: List<String>,
        val buttons: List<Pair<UiElementSnapshot, String?>>,
        val menus: List<Pair<UiElementSnapshot, String?>>,
        val toggles: List<Pair<UiElementSnapshot, String?>>,
        val editableFields: List<UiElementSnapshot>,
        val isLowText: Boolean,
        val isHighConfidenceLocal: Boolean,
        val record: ScreenAnalysisRecord
    )

    fun resolveAppDisplay(
        packageName: String,
        appTitle: String,
        activeAppReliable: Boolean
    ): String {
        if (!activeAppReliable && packageName.isBlank()) {
            return "Application non identifiée"
        }
        val trimmedTitle = appTitle.trim()
        val pkgNorm = packageName.trim().lowercase()
        val known = KNOWN_APP_LABELS[pkgNorm]
            ?: KNOWN_APP_LABELS.entries.firstOrNull { pkgNorm.startsWith(it.key + ".") }?.value
        return when {
            trimmedTitle.isNotBlank() && !trimmedTitle.equals(packageName, ignoreCase = true) -> trimmedTitle
            known != null -> known
            trimmedTitle.isNotBlank() -> trimmedTitle
            packageName.isNotBlank() -> packageName.substringAfterLast('.')
            else -> "Écran actif"
        }
    }

    fun classifyQuestionIntent(query: String): ScreenQuestionIntent {
        val q = query.trim().lowercase()
        return when {
            listOf("changé", "change", "différence", "difference", "avant", "précédent", "nouveau sur").any { q.contains(it) } ->
                ScreenQuestionIntent.COMPARE_CHANGES
            listOf("erreur", "résoudre", "resoudre", "pourquoi", "bloqué", "bloque", "échec", "echec", "crash", "bug", "problème", "impossible", "marche pas").any { q.contains(it) } ->
                ScreenQuestionIntent.ERROR_DIAGNOSIS
            listOf("où ", "ou ", "cliquer", "appuyer", "bouton", "menu", "continuer", "valider", "trouver").any { q.contains(it) } ->
                ScreenQuestionIntent.WHERE_TO_CLICK
            listOf("formulaire", "remplir", "champ", "saisir", "case à cocher").any { q.contains(it) } ->
                ScreenQuestionIntent.FORM_HELP
            listOf("paramètre", "parametre", "réglage", "reglage", "activer", "désactiver", "desactiver", "configurer", "wi-fi", "wifi", "bluetooth").any { q.contains(it) } ->
                ScreenQuestionIntent.SETTINGS_GUIDANCE
            listOf("message", "conversation", "chat", "écrit", "ecrit", "répondre", "repondre", "discussion").any { q.contains(it) } ->
                ScreenQuestionIntent.CONVERSATION_SUMMARY
            listOf("qu'est-ce", "que vois", "regarde", "décris", "decris", "explique", "apparaît", "apparait", "affiche", "écran", "ecran").any { q.contains(it) } ->
                ScreenQuestionIntent.DESCRIBE_SCREEN
            else -> ScreenQuestionIntent.GENERAL
        }
    }

    fun describeLocation(bounds: UiBounds?, frameWidth: Int, frameHeight: Int): String? {
        if (bounds == null || frameWidth <= 0 || frameHeight <= 0) return null
        val nx = (bounds.centerX.toFloat() / frameWidth.toFloat()).coerceIn(0f, 1f)
        val ny = (bounds.centerY.toFloat() / frameHeight.toFloat()).coerceIn(0f, 1f)
        val vertical = when {
            ny < 0.33f -> "en haut"
            ny > 0.67f -> "en bas"
            else -> "au milieu"
        }
        val horizontal = when {
            nx < 0.33f -> "à gauche"
            nx > 0.67f -> "à droite"
            else -> "au centre"
        }
        return if (vertical == "au milieu" && horizontal == "au centre") "au centre" else "$vertical $horizontal"
    }

    fun interpretAndBuildLocal(
        id: String,
        now: Long,
        query: String,
        mode: ScreenVisionMode,
        packageName: String,
        appTitle: String,
        verdict: ScreenPrivacyVerdict,
        ocrEngineUsed: String,
        frameWidth: Int = 0,
        frameHeight: Int = 0,
        delta: ScreenDeltaSummary? = null,
        remoteUnavailableReason: String? = null
    ): InterpretedScreen {
        val cleanTitle = resolveAppDisplay(packageName, appTitle, verdict.activeAppReliable)
        val intent = classifyQuestionIntent(query)
        val lines = verdict.sanitizedText
            .lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .toList()

        val errorLines = lines.filter { line ->
            val l = line.lowercase()
            ERROR_KEYWORDS.any { kw -> l.contains(kw) }
        }.take(4)

        val menus = verdict.sanitizedElements
            .filter { it.isMenuOrNavigation() && !it.isPassword }
            .distinctBy { it.displayLabel().lowercase() }
            .take(5)
            .map { it to describeLocation(it.bounds, frameWidth, frameHeight) }

        val toggles = verdict.sanitizedElements
            .filter { it.isCheckable && !it.isPassword }
            .distinctBy { it.displayLabel().lowercase() }
            .take(6)
            .map { it to describeLocation(it.bounds, frameWidth, frameHeight) }

        val buttons = verdict.sanitizedElements
            .filter { it.isActionButton() && !it.isMenuOrNavigation() }
            .distinctBy { it.displayLabel().lowercase() }
            .take(8)
            .map { it to describeLocation(it.bounds, frameWidth, frameHeight) }

        val editableFields = verdict.sanitizedElements
            .filter { it.isEditable }
            .take(6)

        val lowerAll = "${packageName.lowercase()} ${cleanTitle.lowercase()} ${verdict.sanitizedText.lowercase()}"
        val category = when {
            packageName.startsWith("com.android.settings") ||
                lowerAll.contains("paramètres") ||
                lowerAll.contains("parametre") ||
                toggles.size >= 2 -> "settings"
            errorLines.isNotEmpty() -> "error"
            listOf("whatsapp", "messaging", "telegram", "messages", "signal", "messenger", "discussion").any { lowerAll.contains(it) } -> "conversation"
            editableFields.size >= 2 || (editableFields.size == 1 && buttons.any { it.first.displayLabel().lowercase().let { l -> l.contains("valider") || l.contains("connecter") || l.contains("envoyer") } }) -> "form"
            listOf("http://", "https://", "www.", "chrome", "firefox", "edge", "browser").any { lowerAll.contains(it) } -> "web"
            else -> "general"
        }

        val isLowText = lines.isEmpty() && verdict.sanitizedElements.isEmpty()
        val isHighConfidenceLocal = !isLowText && lines.size >= 3 && verdict.sanitizedElements.isNotEmpty()

        val observedFacts = mutableListOf<String>()
        observedFacts.add("Application active : $cleanTitle${if (packageName.isNotBlank()) " ($packageName)" else ""}.")

        if (lines.isNotEmpty()) {
            observedFacts.add("Texte visible extrait (${lines.size} ligne(s) via $ocrEngineUsed) : ${lines.take(6).joinToString(" · ").take(380)}")
        } else {
            observedFacts.add("Aucun texte lisible n'a été détecté sur cette capture.")
        }

        if (errorLines.isNotEmpty()) {
            observedFacts.add("Message(s) d'erreur observé(s) : « ${errorLines.joinToString(" / ").take(260)} ».")
        }
        if (menus.isNotEmpty()) {
            observedFacts.add("Menus / onglets détectés : ${menus.joinToString(", ") { formatElemLoc(it.first.displayLabel(), it.second) }}.")
        }
        if (buttons.isNotEmpty()) {
            observedFacts.add("Boutons cliquables repérés : ${buttons.joinToString(", ") { formatElemLoc(it.first.displayLabel(), it.second) }}.")
        }
        if (toggles.isNotEmpty()) {
            observedFacts.add(
                "Interrupteurs / options : ${toggles.joinToString(", ") { (el, loc) ->
                    val state = if (el.isChecked) "activé" else "désactivé"
                    "${formatElemLoc(el.displayLabel(), loc)} [$state]"
                }}."
            )
        }
        if (editableFields.isNotEmpty()) {
            observedFacts.add("Champs de saisie repérés : ${editableFields.joinToString(", ") { it.displayLabel() }}.")
        }
        if (delta != null && delta.hasPrevious && delta.summary.isNotBlank()) {
            observedFacts.add("Comparaison avec la capture précédente : ${delta.summary}")
        }

        val hypotheses = mutableListOf<String>()
        if (isLowText) {
            hypotheses.add("L'écran contient surtout des éléments graphiques ou trop peu de texte/nœuds UI pour identifier son contenu avec certitude.")
        } else {
            when (category) {
                "error" -> hypotheses.addAll(diagnoseErrorHypotheses(errorLines))
                "form" -> hypotheses.add("Cette interface correspond probablement à un formulaire (${editableFields.size} champ(s) éditable(s)) ; aucune donnée ne sera soumise sans votre confirmation.")
                "settings" -> hypotheses.add("Vous consultez une page de réglages Android (${toggles.size} option(s) basculable(s) détectée(s)).")
                "conversation" -> hypotheses.add("Cette interface correspond à une conversation ou messagerie.")
                "web" -> hypotheses.add("Cette vue correspond à une page web ou un navigateur.")
            }
        }

        val suggestions = buildSuggestedActions(buttons, menus, toggles)
        val explanation = buildContextualExplanation(
            intent = intent,
            category = category,
            cleanTitle = cleanTitle,
            lines = lines,
            errorLines = errorLines,
            buttons = buttons,
            menus = menus,
            toggles = toggles,
            editableFields = editableFields,
            delta = delta,
            isLowText = isLowText,
            remoteUnavailableReason = remoteUnavailableReason
        )
        val spokenSummary = buildSpokenSummary(
            intent = intent,
            category = category,
            cleanTitle = cleanTitle,
            lines = lines,
            errorLines = errorLines,
            buttons = buttons,
            delta = delta,
            isLowText = isLowText
        )

        val record = ScreenAnalysisRecord(
            id = id,
            timestampMs = now,
            mode = mode,
            packageName = packageName,
            appTitle = cleanTitle,
            query = query,
            observedFacts = observedFacts,
            hypotheses = hypotheses,
            explanation = explanation,
            spokenSummary = spokenSummary,
            detectedCategory = category,
            analysisSource = AnalysisSource.LOCAL_OFFLINE,
            ocrEngineUsed = ocrEngineUsed,
            modelUsed = null,
            remoteAiUnavailableReason = remoteUnavailableReason,
            suggestedActions = suggestions,
            privacyMaskedCategories = verdict.maskedCategories
        )

        return InterpretedScreen(
            appDisplay = cleanTitle,
            detectedCategory = category,
            intent = intent,
            lines = lines,
            errorLines = errorLines,
            buttons = buttons,
            menus = menus,
            toggles = toggles,
            editableFields = editableFields,
            isLowText = isLowText,
            isHighConfidenceLocal = isHighConfidenceLocal,
            record = record
        )
    }

    private fun formatElemLoc(label: String, location: String?): String =
        if (!location.isNullOrBlank()) "« $label » ($location)" else "« $label »"

    private fun diagnoseErrorHypotheses(errorLines: List<String>): List<String> {
        val joined = errorLines.joinToString(" ").lowercase()
        val steps = mutableListOf<String>()
        when {
            listOf("réseau", "network", "internet", "hors ligne", "timeout", "connexion").any { joined.contains(it) } -> {
                steps.add("Le message évoque un problème réseau ou de délai : vérifiez le Wi-Fi/données mobiles puis utilisez le bouton de nouvelle tentative si affiché.")
            }
            listOf("permission", "refusé", "denied", "accès", "autorisation").any { joined.contains(it) } -> {
                steps.add("Le message indique un refus de permission : vérifiez les autorisations de l'application dans les paramètres Android.")
            }
            listOf("401", "403", "session", "expiré", "token", "authentification", "mot de passe").any { joined.contains(it) } -> {
                steps.add("Le message semble lié à l'authentification ou à une session expirée : une reconnexion manuelle peut être nécessaire.")
            }
            listOf("500", "502", "503", "serveur", "indisponible").any { joined.contains(it) } -> {
                steps.add("Le service distant semble temporairement indisponible : patientez quelques instants avant de réessayer.")
            }
            listOf("invalide", "obligatoire", "requis", "champ").any { joined.contains(it) } -> {
                steps.add("Un champ saisi semble manquant ou invalide : vérifiez les champs obligatoires avant de valider.")
            }
            else -> {
                steps.add("Un message d'erreur figure sur l'écran ; vérifiez son libellé exact ou activez l'IA distante multimodale pour une analyse visuelle complémentaire.")
            }
        }
        return steps
    }

    private fun buildSuggestedActions(
        buttons: List<Pair<UiElementSnapshot, String?>>,
        menus: List<Pair<UiElementSnapshot, String?>>,
        toggles: List<Pair<UiElementSnapshot, String?>>
    ): List<SuggestedScreenAction> {
        val candidates = (buttons + menus + toggles).take(4)
        return candidates.map { (el, loc) ->
            val label = el.displayLabel()
            val sensitive = ScreenPrivacyFilter.checkSensitiveAction(
                ScreenInteractionRequest(actionType = "click", target = label)
            ) != null
            val display = if (loc != null) "Appuyer sur « $label » ($loc)" else "Appuyer sur « $label »"
            SuggestedScreenAction(
                label = display,
                actionType = "click",
                target = label,
                sensitive = sensitive
            )
        }
    }

    private fun buildContextualExplanation(
        intent: ScreenQuestionIntent,
        category: String,
        cleanTitle: String,
        lines: List<String>,
        errorLines: List<String>,
        buttons: List<Pair<UiElementSnapshot, String?>>,
        menus: List<Pair<UiElementSnapshot, String?>>,
        toggles: List<Pair<UiElementSnapshot, String?>>,
        editableFields: List<UiElementSnapshot>,
        delta: ScreenDeltaSummary?,
        isLowText: Boolean,
        remoteUnavailableReason: String?
    ): String = buildString {
        if (isLowText) {
            append("Sur « $cleanTitle », les informations visibles (texte OCR et arbre d'accessibilité) sont insuffisantes pour décrire l'écran avec certitude sans inventer de contenu.")
            if (!remoteUnavailableReason.isNullOrBlank()) {
                append(" $remoteUnavailableReason")
            }
            return@buildString
        }

        when (intent) {
            ScreenQuestionIntent.ERROR_DIAGNOSIS -> {
                if (errorLines.isNotEmpty()) {
                    append("Erreur visible dans $cleanTitle : « ${errorLines.joinToString(" / ").take(240)} ». ")
                    append(diagnoseErrorHypotheses(errorLines).firstOrNull().orEmpty())
                } else {
                    append("Aucun message d'erreur explicite n'a été détecté dans le texte extrait de $cleanTitle.")
                }
            }

            ScreenQuestionIntent.WHERE_TO_CLICK -> {
                val clickTargets = (buttons + menus + toggles)
                if (clickTargets.isNotEmpty()) {
                    append("Éléments cliquables visibles dans $cleanTitle : ")
                    append(clickTargets.take(5).joinToString(", ") { formatElemLoc(it.first.displayLabel(), it.second) })
                    append(".")
                } else {
                    append("Aucun bouton avec coordonnées précises n'a été remonté par l'accessibilité sur $cleanTitle ; vérifiez que le service d'accessibilité est actif.")
                }
            }

            ScreenQuestionIntent.SETTINGS_GUIDANCE -> {
                append("Page de réglages dans $cleanTitle.")
                if (toggles.isNotEmpty()) {
                    append(" Options repérées : ${toggles.take(4).joinToString(", ") { (el, loc) -> "${formatElemLoc(el.displayLabel(), loc)} (${if (el.isChecked) "activé" else "désactivé"})" }}.")
                } else if (lines.isNotEmpty()) {
                    append(" Rubriques visibles : ${lines.take(4).joinToString(" · ").take(220)}.")
                }
            }

            ScreenQuestionIntent.FORM_HELP -> {
                if (editableFields.isNotEmpty()) {
                    append("Formulaire détecté dans $cleanTitle avec ${editableFields.size} champ(s) : ${editableFields.joinToString(", ") { it.displayLabel() }}.")
                    if (buttons.isNotEmpty()) {
                        append(" Bouton(s) associé(s) : ${buttons.take(3).joinToString(", ") { formatElemLoc(it.first.displayLabel(), it.second) }}.")
                    }
                } else {
                    append("Aucun champ de formulaire modifiable n'est détecté sur $cleanTitle.")
                }
            }

            ScreenQuestionIntent.CONVERSATION_SUMMARY -> {
                append("Interface de messagerie ($cleanTitle). ")
                if (lines.isNotEmpty()) {
                    append("Extraits visibles : « ${lines.take(4).joinToString(" / ").take(260)} ».")
                }
            }

            ScreenQuestionIntent.COMPARE_CHANGES -> {
                if (delta != null && delta.hasPrevious) {
                    append(delta.summary)
                } else {
                    append("Aucune capture précédente disponible dans cette session pour comparer les changements sur $cleanTitle.")
                }
            }

            ScreenQuestionIntent.DESCRIBE_SCREEN, ScreenQuestionIntent.GENERAL -> {
                append("Écran observé localement dans $cleanTitle ($category).")
                if (lines.isNotEmpty()) {
                    append(" Textes visibles : « ${lines.take(4).joinToString(" / ").take(240)} ».")
                }
                if (buttons.isNotEmpty()) {
                    append(" Contrôles : ${buttons.take(3).joinToString(", ") { formatElemLoc(it.first.displayLabel(), it.second) }}.")
                }
            }
        }

        if (!remoteUnavailableReason.isNullOrBlank()) {
            append(" $remoteUnavailableReason")
        }
    }

    private fun buildSpokenSummary(
        intent: ScreenQuestionIntent,
        category: String,
        cleanTitle: String,
        lines: List<String>,
        errorLines: List<String>,
        buttons: List<Pair<UiElementSnapshot, String?>>,
        delta: ScreenDeltaSummary?,
        isLowText: Boolean
    ): String {
        if (isLowText) {
            return "Je suis sur $cleanTitle, mais il n'y a pas assez de texte lisible pour identifier le contenu."
        }
        return when (intent) {
            ScreenQuestionIntent.ERROR_DIAGNOSIS ->
                if (errorLines.isNotEmpty()) "Erreur repérée sur $cleanTitle : ${errorLines.first().take(120)}."
                else "Je ne vois aucun message d'erreur explicite sur $cleanTitle."
            ScreenQuestionIntent.WHERE_TO_CLICK ->
                if (buttons.isNotEmpty()) {
                    val first = buttons.first()
                    "Sur $cleanTitle, vous pouvez notamment appuyer sur ${formatElemLoc(first.first.displayLabel(), first.second)}."
                } else "Aucun bouton cliquable n'est localisable sur $cleanTitle."
            ScreenQuestionIntent.COMPARE_CHANGES ->
                delta?.takeIf { it.hasPrevious }?.summary ?: "Pas de capture précédente à comparer sur $cleanTitle."
            else ->
                if (category == "error" && errorLines.isNotEmpty()) {
                    "Une erreur est affichée sur $cleanTitle : ${errorLines.first().take(100)}."
                } else {
                    "Je vois $cleanTitle avec ${lines.size} ligne(s) de texte visible en mode local."
                }
        }
    }
}

/**
 * Local-first Screen Analysis Engine.
 * - Default mode analyzes real OCR text, Accessibility nodes, UI roles/positions, and multi-frame diffs on device.
 * - When online AND the user has explicitly enabled allowRemoteAi, forwards sanitized context to the
 *   OpenJarvis AI Router (/api/screen-vision/analyze), skipping unnecessary passive image uploads when
 *   local structured understanding is already sufficient.
 * - Always separates observed screen facts from hypotheses and never fabricates missing UI.
 */
class ScreenAnalysisEngine(
    private val configManager: ConfigManager,
    private val secureVault: SecureVault
) {
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val cacheLock = Any()
    private var lastRemoteSignature: String = ""
    private var lastRemoteAtMs: Long = 0L
    private var lastRemoteRecord: ScreenAnalysisRecord? = null

    fun shutdown() {
        try {
            httpClient.dispatcher.cancelAll()
            httpClient.connectionPool.evictAll()
            httpClient.dispatcher.executorService.shutdown()
        } catch (_: Exception) {
        }
        synchronized(cacheLock) {
            lastRemoteSignature = ""
            lastRemoteRecord = null
        }
    }

    suspend fun analyze(
        query: String,
        mode: ScreenVisionMode,
        packageName: String,
        appTitle: String,
        verdict: ScreenPrivacyVerdict,
        ocrEngineUsed: String,
        imageBase64: String?,
        imageMimeType: String = "image/jpeg",
        previousContext: String,
        allowRemoteAi: Boolean,
        isOnline: Boolean,
        isPassiveObservation: Boolean = false,
        frameWidth: Int = 0,
        frameHeight: Int = 0,
        delta: ScreenDeltaSummary? = null
    ): ScreenAnalysisRecord = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val id = "anl_${UUID.randomUUID().toString().take(8)}"

        val auth = verdict.transmissionAuth
        if (!verdict.allowed || (auth != null && !auth.allowedLocalAnalysis && !auth.allowedRemoteText && !auth.allowedRemoteImage)) {
            return@withContext ScreenAnalysisRecord(
                id = id,
                timestampMs = now,
                mode = mode,
                packageName = packageName,
                appTitle = appTitle,
                query = query,
                observedFacts = listOf(auth?.reason ?: verdict.reason ?: "Écran bloqué par la politique de confidentialité."),
                hypotheses = emptyList(),
                explanation = auth?.reason ?: verdict.reason ?: "Contenu protégé : aucune image ni donnée n'a été analysée.",
                spokenSummary = "Cet écran est protégé ou non identifiable, j'ai suspendu l'analyse.",
                detectedCategory = "protected",
                analysisSource = AnalysisSource.BLOCKED_PRIVACY,
                ocrEngineUsed = "blocked",
                privacyMaskedCategories = verdict.maskedCategories
            )
        }

        val interpreted = ScreenVisualInterpreter.interpretAndBuildLocal(
            id = id,
            now = now,
            query = query,
            mode = mode,
            packageName = packageName,
            appTitle = interpretedTitleFallback(packageName, appTitle),
            verdict = verdict,
            ocrEngineUsed = ocrEngineUsed,
            frameWidth = frameWidth,
            frameHeight = frameHeight,
            delta = delta
        )

        val canSendRemoteText = allowRemoteAi && (auth?.allowedRemoteText ?: (!verdict.unlocalizedSensitive && verdict.activeAppReliable))
        val canSendRemoteImage = allowRemoteAi && (auth?.allowedRemoteImage ?: false) && !imageBase64.isNullOrBlank()

        // Avoid unnecessary remote AI calls in passive observation when local structured extraction already suffices
        val localSufficientForPassive = isPassiveObservation &&
            interpreted.isHighConfidenceLocal &&
            interpreted.detectedCategory !in setOf("error", "general") &&
            interpreted.intent != ScreenQuestionIntent.ERROR_DIAGNOSIS

        if (localSufficientForPassive && (canSendRemoteText || canSendRemoteImage)) {
            return@withContext interpreted.record.copy(
                remoteAiUnavailableReason = "Traitement local suffisant (éléments UI et texte complets ; envoi distant évité)."
            )
        }

        // Send image only when text/UI alone is insufficient (low-text, browser, error visual check, or explicit ask)
        val shouldAttachImage = canSendRemoteImage && (
            interpreted.isLowText ||
                interpreted.detectedCategory == "web" ||
                interpreted.detectedCategory == "error" ||
                interpreted.buttons.isEmpty() ||
                !isPassiveObservation
            )

        val signature = "$packageName|${mode.wireValue}|$query|${verdict.sanitizedText.hashCode()}|$shouldAttachImage"
        if (isPassiveObservation && (canSendRemoteText || shouldAttachImage)) {
            val cached = synchronized(cacheLock) {
                if (signature == lastRemoteSignature && (now - lastRemoteAtMs) < PASSIVE_DEDUP_WINDOW_MS) {
                    lastRemoteRecord?.copy(id = id, timestampMs = now)
                } else null
            }
            if (cached != null) {
                return@withContext cached
            }
        }

        if ((canSendRemoteText || shouldAttachImage) && isOnline) {
            val remote = tryRemoteAnalysis(
                id = id,
                now = now,
                query = query,
                mode = mode,
                packageName = packageName,
                appTitle = interpreted.appDisplay,
                verdict = verdict,
                ocrEngineUsed = ocrEngineUsed,
                imageBase64 = if (shouldAttachImage) imageBase64 else null,
                imageMimeType = imageMimeType,
                previousContext = previousContext,
                frameWidth = frameWidth,
                frameHeight = frameHeight,
                delta = delta
            )
            val remoteRecord = remote.first
            if (remoteRecord != null) {
                synchronized(cacheLock) {
                    lastRemoteSignature = signature
                    lastRemoteAtMs = now
                    lastRemoteRecord = remoteRecord
                }
                return@withContext remoteRecord
            }
            return@withContext interpreted.record.copy(
                remoteAiUnavailableReason = remote.second ?: "Serveur IA distant inaccessible."
            )
        }

        val reason = when {
            allowRemoteAi && auth?.reason != null -> auth.reason
            !allowRemoteAi -> "Mode local uniquement activé (autorisez l'IA distante dans Screen Vision pour une analyse multimodale serveur)."
            !isOnline -> "Appareil hors ligne : analyse limitée aux textes OCR et éléments d'accessibilité détectés localement."
            else -> null
        }

        return@withContext interpreted.record.copy(remoteAiUnavailableReason = reason)
    }

    private fun interpretedTitleFallback(packageName: String, appTitle: String): String =
        appTitle.ifBlank { packageName }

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

    private fun tryRemoteAnalysis(
        id: String,
        now: Long,
        query: String,
        mode: ScreenVisionMode,
        packageName: String,
        appTitle: String,
        verdict: ScreenPrivacyVerdict,
        ocrEngineUsed: String,
        imageBase64: String?,
        imageMimeType: String,
        previousContext: String,
        frameWidth: Int,
        frameHeight: Int,
        delta: ScreenDeltaSummary?
    ): Pair<ScreenAnalysisRecord?, String?> {
        val baseUrl = configManager.getAssistanteBackendUrl().trim().trimEnd('/')
        val token = secureVault.getSecret(SecureVault.KEY_OPENJARVIS_SERVER).trim()
        if (baseUrl.isEmpty() || token.isEmpty()) {
            return null to "Serveur backend ou clé d'authentification non configuré dans les réglages sécurisés."
        }
        if (!isAllowedTransportUrl(baseUrl)) {
            return null to "URL backend non sécurisée : utilisez HTTPS (ou HTTP sur réseau local) pour la transmission."
        }

        return try {
            val nodesArray = JSONArray()
            verdict.sanitizedElements.take(40).forEach { el ->
                nodesArray.put(
                    JSONObject().apply {
                        put("id", el.id)
                        put("className", el.className)
                        put("text", el.text ?: "")
                        put("contentDescription", el.contentDescription ?: "")
                        put("resourceId", el.resourceId ?: "")
                        put("isClickable", el.isClickable)
                        put("isEditable", el.isEditable)
                        put("isScrollable", el.isScrollable)
                        put("isCheckable", el.isCheckable)
                        put("isChecked", el.isChecked)
                        put("isPassword", el.isPassword)
                        el.bounds?.let { b ->
                            put("bounds", JSONObject().apply {
                                put("left", b.left)
                                put("top", b.top)
                                put("right", b.right)
                                put("bottom", b.bottom)
                            })
                        }
                    }
                )
            }

            val regionsArray = JSONArray()
            verdict.detectedRegions.forEach { reg ->
                reg.bounds?.let { b ->
                    regionsArray.put(
                        JSONObject().apply {
                            put("text", when (reg.category) {
                                SensitiveCategory.OTP_CODE -> "[OTP_MASQUÉ]"
                                SensitiveCategory.IBAN -> "[IBAN_MASQUÉ]"
                                SensitiveCategory.CREDIT_CARD -> "[CARTE_MASQUÉE]"
                                SensitiveCategory.API_SECRET -> "[CLÉ_MASQUÉE]"
                                SensitiveCategory.PASSWORD_FIELD -> "mot de passe"
                                else -> "[IDENTIFIANT_MASQUÉ]"
                            })
                            put("source", reg.source)
                            put("bounds", JSONObject().apply {
                                put("left", b.left)
                                put("top", b.top)
                                put("right", b.right)
                                put("bottom", b.bottom)
                            })
                        }
                    )
                }
            }

            val enrichedContext = buildString {
                if (delta != null && delta.hasPrevious && delta.summary.isNotBlank()) {
                    append("Changements détectés : ").append(delta.summary)
                }
                if (previousContext.isNotBlank()) {
                    if (isNotEmpty()) append("\n")
                    append(previousContext)
                }
            }

            val payload = JSONObject().apply {
                put("query", query)
                put("mode", mode.wireValue)
                put("allowRemoteAi", true)
                put("previousContext", enrichedContext)
                put("frame", JSONObject().apply {
                    put("packageName", packageName)
                    put("appTitle", appTitle)
                    if (frameWidth > 0 && frameHeight > 0) {
                        put("width", frameWidth)
                        put("height", frameHeight)
                        put("orientation", if (frameWidth > frameHeight) "landscape" else "portrait")
                    }
                    put("ocrText", verdict.sanitizedText.take(4000))
                    put("ocrEngineUsed", ocrEngineUsed)
                    put("isAccessibilityEnabled", verdict.activeAppReliable)
                    put("ocrRegions", regionsArray)
                    put("uiHierarchy", nodesArray)
                    if (!imageBase64.isNullOrBlank()) {
                        put("imageBase64", imageBase64)
                        put("mimeType", imageMimeType)
                    }
                })
            }

            val request = Request.Builder()
                .url("$baseUrl/api/screen-vision/analyze")
                .addHeader("Authorization", "Bearer $token")
                .addHeader("Content-Type", "application/json")
                .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    return null to "Analyse distante refusée (HTTP ${response.code})."
                }
                val bodyStr = response.body?.string().orEmpty()
                val root = JSONObject(bodyStr)
                val analysis = root.optJSONObject("analysis") ?: return null to "Réponse serveur invalide."

                val facts = jsonArrayToStrings(analysis.optJSONArray("observedFacts"))
                val hypotheses = jsonArrayToStrings(analysis.optJSONArray("hypotheses"))
                val suggested = mutableListOf<SuggestedScreenAction>()
                val sugArr = analysis.optJSONArray("suggestedActions")
                if (sugArr != null) {
                    for (i in 0 until sugArr.length()) {
                        val item = sugArr.optJSONObject(i) ?: continue
                        suggested.add(
                            SuggestedScreenAction(
                                label = item.optString("label", "Action"),
                                actionType = item.optString("actionType", "click"),
                                target = item.optString("target").ifBlank { null },
                                sensitive = item.optBoolean("sensitive", false)
                            )
                        )
                    }
                }

                val source = when (analysis.optString("analysisSource")) {
                    "remote_ai" -> AnalysisSource.REMOTE_AI
                    "blocked_privacy" -> AnalysisSource.BLOCKED_PRIVACY
                    else -> AnalysisSource.LOCAL_OFFLINE
                }

                ScreenAnalysisRecord(
                    id = analysis.optString("id", id),
                    timestampMs = now,
                    mode = mode,
                    packageName = packageName,
                    appTitle = appTitle.ifBlank { packageName },
                    query = query,
                    observedFacts = facts,
                    hypotheses = hypotheses,
                    explanation = analysis.optString("explanation", ""),
                    spokenSummary = analysis.optString("spokenSummary", ""),
                    detectedCategory = analysis.optString("detectedCategory", "general"),
                    analysisSource = source,
                    ocrEngineUsed = ocrEngineUsed,
                    modelUsed = analysis.optString("modelUsed").ifBlank { null },
                    remoteAiUnavailableReason = analysis.optString("remoteAiError").ifBlank { null },
                    suggestedActions = suggested,
                    privacyMaskedCategories = verdict.maskedCategories
                ) to null
            }
        } catch (e: Exception) {
            JarvisLogger.w("ScreenAnalysisEngine", "Remote analysis failed: ${e.message}")
            null to "Connexion au serveur IA impossible : ${e.message}"
        }
    }

    private fun jsonArrayToStrings(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val list = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i).trim()
            if (s.isNotEmpty()) list.add(s)
        }
        return list
    }

    companion object {
        private const val PASSIVE_DEDUP_WINDOW_MS = 15_000L
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
