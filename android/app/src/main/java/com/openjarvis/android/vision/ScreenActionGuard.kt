package com.openjarvis.android.vision

import kotlin.math.roundToInt

/**
 * Pure-JVM security, target-verification, anti-double-click, freshness,
 * and post-action verification engine for Android Screen Vision interactions.
 *
 * Enforces:
 * - Never bypassing login, banking, FLAG_SECURE, permission, or Android security confirmation dialogs.
 * - Requiring AccessibilityService for all UI tree / gesture interactions.
 * - Rejecting unjustified approximate coordinate taps.
 * - Detecting UI changes between screen analysis and action execution.
 * - Preventing unintended double-clicks and honoring command expiration deadlines.
 */
object ScreenActionGuard {

    const val DEFAULT_MAX_STALENESS_MS = 45_000L
    const val DEFAULT_DOUBLE_CLICK_COOLDOWN_MS = 1_200L

    private val ACCESSIBILITY_DEPENDENT_ACTIONS = setOf(
        "click", "scroll", "back", "home", "recents", "select_option", "fill_field", "navigate"
    )

    private val SAFE_NAVIGATION_EXIT_ACTIONS = setOf("home", "back", "recents")

    private val SECURITY_SYSTEM_PACKAGES = setOf(
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.google.android.permissioncontroller",
        "com.android.permissioncontroller",
        "com.android.settings.password",
        "com.android.vpndialogs",
        "com.android.keychain"
    )

    private val AUTH_VALIDATION_BUTTON_HINTS = listOf(
        "se connecter", "connexion", "sign in", "log in", "login",
        "valider", "autoriser", "confirmer", "installer", "allow"
    )

    fun requiresAccessibility(actionType: String): Boolean =
        ACCESSIBILITY_DEPENDENT_ACTIONS.contains(actionType.trim().lowercase())

    fun normalizeActionSignature(request: ScreenInteractionRequest, activePackage: String): String {
        val action = request.actionType.trim().lowercase()
        val target = request.target?.trim()?.lowercase().orEmpty()
        val coords = if (request.x != null && request.y != null) {
            "${request.x.roundToInt()},${request.y.roundToInt()}"
        } else ""
        return "$action:$target:$coords:${activePackage.lowercase()}"
    }

    fun isProtectedSecurityScreen(
        request: ScreenInteractionRequest,
        liveSnapshot: AccessibilitySnapshot
    ): String? {
        val action = request.actionType.trim().lowercase()
        val pkg = liveSnapshot.packageName.trim().lowercase()

        if (action == "open_app") {
            val targetPkg = request.target?.trim()?.lowercase().orEmpty()
            if (targetPkg.isNotEmpty() && ScreenPrivacyFilter.isPackageBlocked(targetPkg)) {
                return "Ouverture directe d'une application bancaire, crypto ou coffre-fort refusée par sécurité."
            }
            return null
        }

        if (SAFE_NAVIGATION_EXIT_ACTIONS.contains(action)) {
            return null
        }

        if (liveSnapshot.isFlagSecureSuspected) {
            return "Écran protégé (FLAG_SECURE) : toute interaction automatisée est bloquée."
        }

        if (pkg.isNotEmpty() && ScreenPrivacyFilter.isPackageBlocked(pkg)) {
            return "Application bancaire ou protégée active ($pkg) : contournement refusé."
        }

        val lowerText = "${liveSnapshot.appTitle} ${liveSnapshot.combinedText}".lowercase()
        val isSystemSecurityDialog = SECURITY_SYSTEM_PACKAGES.contains(pkg) ||
            (pkg == "com.android.systemui" && listOf(
                "verrouillage", "biométrie", "empreinte", "code pin", "mot de passe", "device admin"
            ).any { lowerText.contains(it) })

        if (isSystemSecurityDialog) {
            return "Confirmation de sécurité ou autorisation système Android protégée : action directe bloquée."
        }

        val hasPasswordNode = liveSnapshot.containsPasswordField ||
            liveSnapshot.elements.any { ScreenPrivacyFilter.isSensitivePasswordNode(it) }
        val isAuthScreen = hasPasswordNode || listOf(
            "3-d secure", "3d secure", "authentification forte", "mot de passe", "code pin", "connexion"
        ).any { lowerText.contains(it) }

        if (isAuthScreen) {
            if (action == "fill_field") {
                val targetLower = request.target?.trim()?.lowercase().orEmpty()
                val targetsSensitiveField = liveSnapshot.elements.any { el ->
                    ScreenPrivacyFilter.isSensitivePasswordNode(el) &&
                        (targetLower.isEmpty() || matchesElementOrId(el, targetLower))
                }
                if (targetsSensitiveField || listOf("password", "mot de passe", "passwd", "pin", "otp", "cvv").any { targetLower.contains(it) }) {
                    return "Saisie automatique refusée sur un champ mot de passe, PIN ou code de sécurité."
                }
            }
            if (action == "click" || action == "select_option") {
                val targetLower = request.target?.trim()?.lowercase().orEmpty()
                if (AUTH_VALIDATION_BUTTON_HINTS.any { targetLower.contains(it) }) {
                    return "Action de validation sur écran de connexion ou d'authentification bloquée par sécurité."
                }
            }
        }

        return null
    }

    fun matchesElement(el: UiElementSnapshot, queryLower: String): Boolean {
        if (queryLower.isBlank() || el.isPassword) return false
        return matchesElementOrId(el, queryLower)
    }

    private fun matchesElementOrId(el: UiElementSnapshot, queryLower: String): Boolean {
        if (queryLower.isBlank()) return false
        val id = el.resourceId?.lowercase().orEmpty()
        val text = el.text?.lowercase().orEmpty()
        val desc = el.contentDescription?.lowercase().orEmpty()
        val elId = el.id.lowercase()
        return id == queryLower ||
            id.endsWith("/$queryLower") ||
            elId == queryLower ||
            text == queryLower ||
            desc == queryLower ||
            (queryLower.length >= 2 && (text.contains(queryLower) || desc.contains(queryLower)))
    }

    fun findElementAtCoordinates(elements: List<UiElementSnapshot>, x: Float, y: Float): UiElementSnapshot? {
        val px = x.roundToInt()
        val py = y.roundToInt()
        return elements.firstOrNull { el ->
            val b = el.bounds ?: return@firstOrNull false
            b.right > b.left && b.bottom > b.top &&
                px >= b.left && px <= b.right &&
                py >= b.top && py <= b.bottom &&
                (el.isClickable || el.isCheckable || !el.text.isNullOrBlank() || !el.contentDescription.isNullOrBlank())
        }
    }

    fun computeTextTokenOverlap(expectedText: String, liveText: String): Float {
        val expectedTokens = expectedText.lowercase().split(Regex("\\s+")).filter { it.length >= 3 }.toSet()
        if (expectedTokens.isEmpty()) return 1.0f
        val liveTokens = liveText.lowercase().split(Regex("\\s+")).filter { it.length >= 3 }.toSet()
        if (liveTokens.isEmpty()) return 0.0f
        val shared = expectedTokens.count { liveTokens.contains(it) }
        return shared.toFloat() / expectedTokens.size.toFloat()
    }

    fun validatePreExecution(
        request: ScreenInteractionRequest,
        liveSnapshot: AccessibilitySnapshot,
        isAccessibilityEnabled: Boolean,
        nowMs: Long = System.currentTimeMillis(),
        debouncer: ActionExecutionDebouncer? = null
    ): ScreenInteractionResult? {
        // 1. Deadline / expiration check
        val expiresAt = request.expiresAtMs
        if (expiresAt != null && nowMs > expiresAt) {
            return ScreenInteractionResult(
                status = "expired",
                message = "La commande a expiré avant son exécution sur Android.",
                errorCode = "COMMAND_EXPIRED",
                livePackage = liveSnapshot.packageName.ifBlank { null }
            )
        }

        val action = request.actionType.trim().lowercase()
        val target = request.target?.trim().orEmpty()

        // 2. Parameter integrity & no unjustified approximate clicks
        when (action) {
            "click" -> {
                val hasCoords = request.x != null && request.y != null
                if (target.isEmpty() && !hasCoords) {
                    return ScreenInteractionResult(
                        status = "failed",
                        message = "Clic impossible : aucune cible ou élément identifié.",
                        errorCode = "MISSING_TARGET"
                    )
                }
                if (hasCoords) {
                    val x = request.x!!
                    val y = request.y!!
                    if (!x.isFinite() || !y.isFinite() || x < 0f || y < 0f ||
                        (liveSnapshot.displayWidth > 0 && x > liveSnapshot.displayWidth) ||
                        (liveSnapshot.displayHeight > 0 && y > liveSnapshot.displayHeight)
                    ) {
                        return ScreenInteractionResult(
                            status = "failed",
                            message = "Coordonnées tactiles hors limites de l'écran.",
                            errorCode = "INVALID_COORDINATES"
                        )
                    }
                    val nodeAtCoords = findElementAtCoordinates(liveSnapshot.elements, x, y)
                    if (target.isEmpty() && request.coordinateJustification.isNullOrBlank() && nodeAtCoords == null) {
                        return ScreenInteractionResult(
                            status = "failed",
                            message = "Clic sur position approximative refusé sans justification ni élément cliquable vérifié à ces coordonnées.",
                            errorCode = "UNJUSTIFIED_COORDINATES"
                        )
                    }
                }
            }
            "open_app", "select_option" -> {
                if (target.isEmpty()) {
                    return ScreenInteractionResult(
                        status = "failed",
                        message = "Cible manquante pour l'action $action.",
                        errorCode = "MISSING_TARGET"
                    )
                }
            }
            "fill_field" -> {
                if (request.textValue.isNullOrBlank()) {
                    return ScreenInteractionResult(
                        status = "failed",
                        message = "Aucun texte à saisir fourni pour le champ.",
                        errorCode = "MISSING_TEXT_VALUE"
                    )
                }
            }
        }

        // 3. AccessibilityService active check BEFORE actions that depend on it
        if (requiresAccessibility(action) && !isAccessibilityEnabled) {
            return ScreenInteractionResult(
                status = "unsupported",
                message = "Service d'accessibilité inactif. Activez JarvisAccessibilityService dans les paramètres Android.",
                errorCode = "ACCESSIBILITY_SERVICE_INACTIVE"
            )
        }

        // 4. Security non-bypass check
        val securityBlock = isProtectedSecurityScreen(request, liveSnapshot)
        if (securityBlock != null) {
            return ScreenInteractionResult(
                status = "failed",
                message = securityBlock,
                errorCode = "SECURITY_SCREEN_PROTECTED",
                livePackage = liveSnapshot.packageName.ifBlank { null }
            )
        }

        // 5. UI freshness & change verification between analysis and action
        if (request.capturedAtMs != null && request.capturedAtMs > 0L && (nowMs - request.capturedAtMs) > DEFAULT_MAX_STALENESS_MS) {
            return ScreenInteractionResult(
                status = "failed",
                message = "Capture d'analyse trop ancienne (> 45 s) : veuillez réanalyser l'écran avant d'agir.",
                errorCode = "STALE_SCREEN_CONTEXT",
                livePackage = liveSnapshot.packageName.ifBlank { null }
            )
        }

        val expectedPkg = request.expectedPackage?.trim().orEmpty()
        if (expectedPkg.isNotEmpty() && liveSnapshot.packageName.isNotBlank() &&
            !expectedPkg.equals(liveSnapshot.packageName, ignoreCase = true)
        ) {
            return ScreenInteractionResult(
                status = "failed",
                message = "L'interface a changé d'application ($expectedPkg → ${liveSnapshot.packageName}) entre l'analyse et l'action.",
                errorCode = "UI_CHANGED_BEFORE_ACTION",
                livePackage = liveSnapshot.packageName
            )
        }

        val expectedDigest = request.expectedTextDigest?.trim().orEmpty()
        if (expectedDigest.isNotEmpty() && liveSnapshot.combinedText.isNotBlank()) {
            val liveDigest = liveSnapshot.combinedText.trim().take(240)
            val overlap = computeTextTokenOverlap(expectedDigest, liveDigest)
            val targetStillPresent = target.isNotEmpty() &&
                (liveSnapshot.elements.any { matchesElement(it, target.lowercase()) } ||
                    liveSnapshot.combinedText.lowercase().contains(target.lowercase()))
            if (overlap < 0.35f && !targetStillPresent) {
                return ScreenInteractionResult(
                    status = "failed",
                    message = "Le contenu de l'écran a changé entre l'analyse et l'action ; opération annulée par sécurité.",
                    errorCode = "UI_CHANGED_BEFORE_ACTION",
                    livePackage = liveSnapshot.packageName.ifBlank { null }
                )
            }
        }

        // 6. Verify target node actually exists in Accessibility tree (when elements are populated)
        if (liveSnapshot.elements.isNotEmpty() && requiresAccessibility(action)) {
            when (action) {
                "click", "select_option" -> {
                    if (target.isNotEmpty()) {
                        val matched = liveSnapshot.elements.firstOrNull { matchesElement(it, target.lowercase()) }
                        if (matched == null) {
                            return ScreenInteractionResult(
                                status = "failed",
                                message = "Cible « $target » introuvable dans l'interface actuelle.",
                                errorCode = "TARGET_NOT_FOUND",
                                livePackage = liveSnapshot.packageName.ifBlank { null }
                            )
                        }
                    } else if (request.x != null && request.y != null) {
                        val atCoords = findElementAtCoordinates(liveSnapshot.elements, request.x, request.y)
                        if (atCoords == null && request.coordinateJustification != "user_explicit_coordinates") {
                            return ScreenInteractionResult(
                                status = "failed",
                                message = "Aucun élément UI interactif vérifié aux coordonnées (${request.x.roundToInt()}, ${request.y.roundToInt()}).",
                                errorCode = "TARGET_NOT_FOUND",
                                livePackage = liveSnapshot.packageName.ifBlank { null }
                            )
                        }
                    }
                }
                "fill_field" -> {
                    val editableMatch = if (target.isNotEmpty()) {
                        liveSnapshot.elements.firstOrNull { matchesElement(it, target.lowercase()) }
                    } else {
                        liveSnapshot.elements.firstOrNull { it.isEditable && !it.isPassword }
                    }
                    if (editableMatch == null) {
                        return ScreenInteractionResult(
                            status = "failed",
                            message = "Aucun champ de saisie correspondant trouvé sur l'écran actuel.",
                            errorCode = "TARGET_NOT_FOUND",
                            livePackage = liveSnapshot.packageName.ifBlank { null }
                        )
                    }
                    if (ScreenPrivacyFilter.isSensitivePasswordNode(editableMatch)) {
                        return ScreenInteractionResult(
                            status = "failed",
                            message = "Saisie refusée sur un champ mot de passe ou confidentiel.",
                            errorCode = "SECURITY_SCREEN_PROTECTED",
                            livePackage = liveSnapshot.packageName.ifBlank { null }
                        )
                    }
                }
            }
        }

        // 7. Sensitive action confirmation gate (only after confirming target exists)
        val sensitiveReason = ScreenPrivacyFilter.checkSensitiveAction(request)
        if (sensitiveReason != null && !request.userConfirmedSensitive) {
            return ScreenInteractionResult(
                status = "confirmation_required",
                message = sensitiveReason,
                requiresConfirmation = true,
                sensitiveReason = sensitiveReason,
                errorCode = "CONFIRMATION_REQUIRED",
                livePackage = liveSnapshot.packageName.ifBlank { null }
            )
        }

        // 8. Double-click / duplicate in-flight check
        if (debouncer != null && action != "scroll" && action != "navigate") {
            val sig = normalizeActionSignature(request, liveSnapshot.packageName)
            val rejection = debouncer.tryBegin(sig, nowMs)
            if (rejection != null) {
                return ScreenInteractionResult(
                    status = "failed",
                    message = rejection,
                    errorCode = "DOUBLE_ACTION_PREVENTED",
                    livePackage = liveSnapshot.packageName.ifBlank { null }
                )
            }
        }

        return null
    }

    fun verifyPostActionOutcome(
        request: ScreenInteractionRequest,
        before: AccessibilitySnapshot,
        after: AccessibilitySnapshot,
        launchedPackage: String? = null
    ): Pair<Boolean, String> {
        val action = request.actionType.trim().lowercase()
        val target = request.target?.trim().orEmpty()
        val pkgChanged = before.packageName.isNotBlank() &&
            after.packageName.isNotBlank() &&
            !before.packageName.equals(after.packageName, ignoreCase = true)
        val textChanged = before.combinedText.trim() != after.combinedText.trim()
        val elementsChanged = before.elements.size != after.elements.size

        return when (action) {
            "open_app" -> {
                val expected = launchedPackage ?: target
                when {
                    after.packageName.isBlank() -> false to "Fenêtre de premier plan indisponible pour confirmer l'ouverture."
                    expected.isNotBlank() && after.packageName.equals(expected, ignoreCase = true) ->
                        true to "Application confirmée au premier plan (${after.packageName})."
                    pkgChanged -> true to "Changement d'application constaté vers ${after.packageName}."
                    else -> false to "L'application active est restée sur ${after.packageName} après la tentative de lancement."
                }
            }
            "fill_field" -> {
                val wanted = request.textValue?.trim().orEmpty()
                val matchingAfter = if (target.isNotEmpty()) {
                    after.elements.firstOrNull { matchesElement(it, target.lowercase()) }
                } else {
                    after.elements.firstOrNull { it.isEditable && !it.isPassword && it.text?.contains(wanted, ignoreCase = true) == true }
                }
                val textConfirmed = matchingAfter?.text?.contains(wanted, ignoreCase = true) == true ||
                    (wanted.isNotEmpty() && after.combinedText.contains(wanted, ignoreCase = true))
                if (textConfirmed) {
                    true to "Texte vérifié dans le champ après saisie."
                } else if (textChanged) {
                    true to "Interface mise à jour après saisie."
                } else {
                    false to "La modification du champ n'a pas été reflétée à l'écran."
                }
            }
            "select_option" -> {
                val beforeEl = before.elements.firstOrNull { matchesElement(it, target.lowercase()) }
                val afterEl = after.elements.firstOrNull { matchesElement(it, target.lowercase()) }
                val toggleChanged = beforeEl != null && afterEl != null && beforeEl.isChecked != afterEl.isChecked
                when {
                    toggleChanged -> true to "État de l'option « $target » modifié (${if (afterEl!!.isChecked) "activé" else "désactivé"})."
                    pkgChanged || textChanged || elementsChanged -> true to "Interface mise à jour après sélection de « $target »."
                    else -> false to "Aucun changement d'état détecté après la sélection de « $target »."
                }
            }
            "back", "home", "recents" -> {
                if (pkgChanged || textChanged || elementsChanged) {
                    true to "Navigation système confirmée (${after.packageName.ifBlank { "écran mis à jour" }})."
                } else {
                    true to "Commande système acquittée par Android (vérifiez la stabilité visuelle)."
                }
            }
            "click", "scroll", "navigate" -> {
                if (pkgChanged || textChanged || elementsChanged) {
                    true to "Changement d'interface constaté après $action (${after.packageName.ifBlank { "écran actif" }})."
                } else {
                    true to "Action $action exécutée (contenu textuel inchangé)."
                }
            }
            else -> true to "Vérification post-action effectuée."
        }
    }
}

/**
 * Thread-safe pure-JVM debouncer blocking concurrent duplicate executions and rapid unintended double-clicks.
 */
class ActionExecutionDebouncer(
    private val cooldownMs: Long = ScreenActionGuard.DEFAULT_DOUBLE_CLICK_COOLDOWN_MS
) {
    private val lock = Any()
    private val inFlight = HashSet<String>()
    private val lastCompletedAtMs = HashMap<String, Long>()

    fun tryBegin(signature: String, nowMs: Long = System.currentTimeMillis()): String? = synchronized(lock) {
        if (inFlight.contains(signature)) {
            return "Action identique déjà en cours d'exécution (double-clic évité)."
        }
        val prev = lastCompletedAtMs[signature]
        if (prev != null && (nowMs - prev) < cooldownMs) {
            return "Action identique exécutée il y a moins de ${cooldownMs} ms (double-clic évité)."
        }
        inFlight.add(signature)
        null
    }

    fun finish(signature: String, executed: Boolean, nowMs: Long = System.currentTimeMillis()) = synchronized(lock) {
        inFlight.remove(signature)
        if (executed) {
            lastCompletedAtMs[signature] = nowMs
        }
    }

    fun reset() = synchronized(lock) {
        inFlight.clear()
        lastCompletedAtMs.clear()
    }
}
