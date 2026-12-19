package com.openjarvis.android.vision

/**
 * Privacy filter enforcing strict local safeguards before any preview, OCR storage, or AI call.
 * - Blocks banking, payment, crypto wallets, 2FA authenticators, and password managers
 *   (both explicit packages and heuristic package/title recognition).
 * - Blocks FLAG_SECURE surfaces immediately.
 * - Redacts password inputs, credit cards, IBANs, OTP codes, CVV/SSN PII, and API/JWT tokens.
 * - Enforces localized pixel bounding-box verification and a prudent policy whenever
 *   AccessibilityService is disabled or the active app cannot be reliably identified.
 */
object ScreenPrivacyFilter {

    val PROTECTED_PACKAGES: Set<String> = setOf(
        // French & European Banking
        "fr.banquepopulaire.cyberplus",
        "fr.caisseepargne.android.mobilebanking",
        "fr.creditagricole.androidapp",
        "com.bnpparibas.mescomptes",
        "mobi.societegenerale.mobile.lappli",
        "com.boursorama.android.clients",
        "fr.labanquepostale.account",
        "com.lcl.application.mobilecompte",
        "com.fortuneo.android",
        "fr.cic_prod.bad",
        "com.cm_prod.bad",
        "com.revolut.revolut",
        "de.number26.android",
        "com.lydia",
        "com.paypal.android.p2pmobile",
        "com.transferwise.android",
        // Password Managers
        "com.x8bit.bitwarden",
        "com.onepassword.android",
        "com.dashlane",
        "keepass2android.keepass2android",
        "com.lastpass.lpandroid",
        "com.nordpass.android.app.password.manager",
        // 2FA & Auth
        "com.google.android.apps.authenticator2",
        "com.authy.authy",
        "com.azure.authenticator",
        // Crypto Wallets
        "com.ledger.live",
        "io.metamask",
        "com.wallet.crypto.trustapp",
        // Private System Auth
        "com.android.settings.password",
        "com.google.android.gms.auth"
    )

    private val SENSITIVE_PACKAGE_HINTS = listOf(
        "bank", "banque", "mobilebanking", "cyberplus", "boursorama", "boursobank",
        "bnpparibas", "creditagricole", "societegenerale", "caisseepargne", "labanquepostale",
        "authenticator", "keepass", "bitwarden", "1password", "onepassword", "dashlane",
        "lastpass", "nordpass", "ledger", "metamask", "trustapp", "coinbase", "binance",
        "revolut", "paypal", "monzo", "wise"
    )

    private val CREDIT_CARD_REGEX = Regex("""\b(?:\d[ -]*?){13,19}\b""")
    private val IBAN_REGEX = Regex("""\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){3,7}(?:[ -]?[A-Z0-9]{1,4})?\b""")
    private val OTP_REGEX = Regex(
        """(?i)\b(code|otp|v[ée]rification|validation|2fa|mfa|confirmer|pin|sms)\b([^0-9\n]{0,20})\b(\d{4,8})\b"""
    )
    private val API_SECRET_REGEX = Regex(
        """\b((?:sk|xai)-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b"""
    )
    private val JWT_OR_BEARER_REGEX = Regex(
        """(?i)(bearer\s+[A-Za-z0-9._-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"""
    )
    private val CVV_REGEX = Regex(
        """(?i)\b(cvv|cvc|cryptogramme|code\s+de\s+s[ée]curit[ée])\b([^0-9\n]{0,16})\b(\d{3,4})\b"""
    )
    private val SSN_REGEX = Regex(
        """\b([12]\d{2}(?:0[1-9]|1[0-2])\d{2}\d{3}\d{3}(?:\s?\d{2})?|\d{3}-\d{2}-\d{4})\b"""
    )
    private val PASSWORD_LINE_REGEX = Regex(
        """(?i)\b(mot de passe|password|passwd|code pin|passcode|phrase de r[ée]cup[ée]ration|seed phrase)\b"""
    )
    private val INLINE_PASSWORD_SECRET_REGEX = Regex(
        """(?i)(?:mot de passe|password|passwd|code pin|passcode)\s*[:=]\s*(?!\[(?:MASQU|OTP_))([^\s,;]{2,})"""
    )

    private val SENSITIVE_TITLE_KEYWORDS = listOf(
        "saisir le code pin",
        "mot de passe bancaire",
        "authentification forte",
        "3-d secure",
        "3d secure",
        "phrase de récupération",
        "seed phrase",
        "navigation privée",
        "incognito"
    )

    private val SENSITIVE_APP_TITLE_BRANDS = listOf(
        "revolut", "boursobank", "boursorama", "bnp paribas", "crédit agricole",
        "credit agricole", "société générale", "societe generale", "paypal", "n26",
        "fortuneo", "caisse d'épargne", "caisse d'epargne", "banque postale",
        "google authenticator", "microsoft authenticator", "1password", "bitwarden",
        "dashlane", "lastpass", "keepass", "ledger live", "metamask", "binance", "coinbase"
    )

    private val SENSITIVE_BANKING_CONTEXT_WORDS = listOf(
        "banque", "bank", "solde", "virement", "iban", "carte bancaire",
        "numéro de carte", "card number", "cvv", "cvc", "compte courant"
    )

    private val SENSITIVE_ACTION_KEYWORDS = listOf(
        "payer", "pay", "acheter", "buy", "commander", "checkout", "confirmer le paiement",
        "virement", "transfer", "envoyer", "send", "supprimer", "delete", "effacer",
        "réinitialiser", "reset", "factory reset", "mot de passe", "password",
        "code pin", "otp", "valider la transaction", "désinstaller", "uninstall"
    )

    fun isPackageBlocked(packageName: String): Boolean {
        val normalized = packageName.trim().lowercase()
        if (normalized.isEmpty()) return false
        if (PROTECTED_PACKAGES.any { normalized == it || normalized.startsWith("$it.") }) return true
        return SENSITIVE_PACKAGE_HINTS.any { hint ->
            normalized.contains(".$hint") || normalized.contains("${hint}.") || normalized.endsWith(hint)
        }
    }

    fun isSensitivePasswordNode(node: UiElementSnapshot): Boolean {
        val cls = node.className.lowercase()
        val resId = node.resourceId.orEmpty().lowercase()
        return node.isPassword ||
            cls.contains("password") ||
            resId.contains("password") ||
            resId.contains("passwd") ||
            resId.contains("pin_input") ||
            resId.contains("otp_input") ||
            resId.contains("pwd") ||
            resId.contains("cvv") ||
            resId.contains("passcode") ||
            resId.contains("code_secret")
    }

    fun audit(
        packageName: String,
        appTitle: String,
        rawText: String,
        elements: List<UiElementSnapshot>,
        isFlagSecure: Boolean,
        containsPasswordField: Boolean,
        ocrRegions: List<OcrTextRegion> = emptyList(),
        isAccessibilityEnabled: Boolean? = null,
        bitmapWidth: Int = 0,
        bitmapHeight: Int = 0,
        displayWidth: Int = 0,
        displayHeight: Int = 0
    ): ScreenPrivacyVerdict {
        if (isFlagSecure) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Écran protégé par Android (FLAG_SECURE). La capture a été immédiatement ignorée.",
                blockedPackage = packageName,
                maskedCategories = listOf(SensitiveCategory.FLAG_SECURE.wireValue),
                activeAppReliable = isAccessibilityEnabled != false && !ScreenPixelRedactor.isUnknownPackage(packageName),
                transmissionAuth = TransmissionAuthorization(
                    allowedRemoteImage = false,
                    allowedRemoteText = false,
                    allowedPreview = false,
                    allowedLocalAnalysis = false,
                    riskLevel = "BLOCKED",
                    reason = "Écran protégé (FLAG_SECURE)."
                )
            )
        }

        if (isPackageBlocked(packageName)) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Application sensible protégée ($packageName). Lecture d'écran suspendue automatiquement.",
                blockedPackage = packageName,
                maskedCategories = listOf(SensitiveCategory.BANKING_APP.wireValue),
                activeAppReliable = isAccessibilityEnabled != false,
                transmissionAuth = TransmissionAuthorization(
                    allowedRemoteImage = false,
                    allowedRemoteText = false,
                    allowedPreview = false,
                    allowedLocalAnalysis = false,
                    riskLevel = "BLOCKED",
                    reason = "Application bancaire ou sensible bloquée ($packageName)."
                )
            )
        }

        val lowerTitle = appTitle.lowercase()
        val matchedTitleKeyword = SENSITIVE_TITLE_KEYWORDS.firstOrNull { lowerTitle.contains(it) }
            ?: SENSITIVE_APP_TITLE_BRANDS.firstOrNull { lowerTitle.contains(it) }
        if (matchedTitleKeyword != null) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Écran confidentiel détecté ($appTitle). Capture et analyse bloquées.",
                blockedPackage = packageName,
                maskedCategories = listOf(SensitiveCategory.BANKING_APP.wireValue),
                activeAppReliable = isAccessibilityEnabled != false && !ScreenPixelRedactor.isUnknownPackage(packageName),
                transmissionAuth = TransmissionAuthorization(
                    allowedRemoteImage = false,
                    allowedRemoteText = false,
                    allowedPreview = false,
                    allowedLocalAnalysis = false,
                    riskLevel = "BLOCKED",
                    reason = "Titre d'application sensible détecté ($matchedTitleKeyword)."
                )
            )
        }

        val combinedNodeText = elements.joinToString("\n") { "${it.text.orEmpty()} ${it.contentDescription.orEmpty()}" }
        val fullInspectionText = listOf(rawText, combinedNodeText).filter { it.isNotBlank() }.joinToString("\n")
        val inspectionWithoutIbans = IBAN_REGEX.replace(fullInspectionText, "[IBAN_MASQUÉ]")

        if (CREDIT_CARD_REGEX.containsMatchIn(inspectionWithoutIbans)) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Numéro de carte bancaire détecté. Image et texte écartés.",
                blockedPackage = packageName,
                maskedCategories = listOf("credit_card"),
                activeAppReliable = isAccessibilityEnabled != false && !ScreenPixelRedactor.isUnknownPackage(packageName),
                transmissionAuth = TransmissionAuthorization(
                    allowedRemoteImage = false,
                    allowedRemoteText = false,
                    allowedPreview = false,
                    allowedLocalAnalysis = false,
                    riskLevel = "BLOCKED",
                    reason = "Numéro de carte bancaire détecté."
                )
            )
        }

        val activeAppReliable = (isAccessibilityEnabled != false) && !ScreenPixelRedactor.isUnknownPackage(packageName)

        // Unknown / unidentifiable app with banking keywords -> hard block
        val lowerInspection = fullInspectionText.lowercase()
        val bankingHits = SENSITIVE_BANKING_CONTEXT_WORDS.count { lowerInspection.contains(it) }
        if ((!activeAppReliable && bankingHits >= 2) || bankingHits >= 3) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Application bancaire potentielle ou non identifiable détectée. Capture bloquée par prudence.",
                blockedPackage = packageName.ifBlank { "unknown" },
                maskedCategories = listOf(SensitiveCategory.BANKING_APP.wireValue),
                activeAppReliable = activeAppReliable,
                transmissionAuth = TransmissionAuthorization(
                    allowedRemoteImage = false,
                    allowedRemoteText = false,
                    allowedPreview = false,
                    allowedLocalAnalysis = false,
                    riskLevel = "BLOCKED",
                    reason = "Contexte bancaire sur application inconnue ou non vérifiée."
                )
            )
        }

        val (sanitizedText, maskedCategories) = sanitizeText(rawText)
        val categories = maskedCategories.toMutableSet()

        val sanitizedElements = elements.map { node ->
            if (isSensitivePasswordNode(node)) {
                categories.add("password_field")
                node.copy(isPassword = true, text = "[MASQUÉ]", contentDescription = "[CHAMP MOT DE PASSE]")
            } else {
                val (cleanText, textCats) = sanitizeText(node.text.orEmpty())
                val (cleanDesc, descCats) = sanitizeText(node.contentDescription.orEmpty())
                categories.addAll(textCats)
                categories.addAll(descCats)
                node.copy(
                    text = if (node.text != null) cleanText else null,
                    contentDescription = if (node.contentDescription != null) cleanDesc else null
                )
            }
        }

        if (containsPasswordField) {
            categories.add("password_field")
        }
        if (!activeAppReliable) {
            categories.add(SensitiveCategory.UNKNOWN_ACTIVE_APP.wireValue)
        }

        // Stage 2: Localize every sensitive element & check whether coordinates are confident
        val (localizedMatches, unlocalized) = localizeSensitiveRegions(
            rawText = fullInspectionText,
            elements = elements,
            ocrRegions = ocrRegions,
            containsPasswordField = containsPasswordField,
            bitmapWidth = bitmapWidth,
            bitmapHeight = bitmapHeight,
            displayWidth = displayWidth,
            displayHeight = displayHeight
        )
        val unlocalizedSensitive = unlocalized.isNotEmpty()
        if (unlocalizedSensitive) {
            categories.add(SensitiveCategory.UNLOCALIZED_SENSITIVE.wireValue)
        }

        val partialVerdict = ScreenPrivacyVerdict(
            allowed = true,
            riskLevel = when {
                !activeAppReliable -> "HIGH_UNKNOWN_APP"
                unlocalizedSensitive -> "HIGH_UNLOCALIZED_SENSITIVE"
                categories.isNotEmpty() -> "MEDIUM"
                else -> "LOW"
            },
            reason = if (!activeAppReliable) {
                "Application active non identifiable de manière fiable (service d'accessibilité désactivé ou package inconnu)."
            } else if (unlocalizedSensitive) {
                "Donnée sensible détectée sans localisation visuelle exacte."
            } else null,
            maskedCategories = categories.toList(),
            sanitizedText = sanitizedText,
            sanitizedElements = sanitizedElements,
            detectedRegions = localizedMatches,
            unlocalizedSensitive = unlocalizedSensitive,
            activeAppReliable = activeAppReliable
        )

        val defaultAuth = ScreenPixelRedactor.authorizeTransmission(
            verdict = partialVerdict,
            redaction = null,
            hasBitmap = bitmapWidth > 0 && bitmapHeight > 0,
            ocrEngineUsed = if (ocrRegions.isNotEmpty()) "mlkit_on_device" else "accessibility_text_only",
            allowRemoteAiRequested = false
        )

        return partialVerdict.copy(transmissionAuth = defaultAuth)
    }

    /**
     * Stage 2: Maps sensitive UI nodes and ML Kit OCR text blocks into bitmap coordinates,
     * verifying that every sensitive occurrence found in text/nodes has a valid bounding box.
     */
    fun localizeSensitiveRegions(
        rawText: String,
        elements: List<UiElementSnapshot>,
        ocrRegions: List<OcrTextRegion>,
        containsPasswordField: Boolean,
        bitmapWidth: Int,
        bitmapHeight: Int,
        displayWidth: Int,
        displayHeight: Int
    ): Pair<List<SensitiveRegionMatch>, List<SensitiveCategory>> {
        val localized = mutableListOf<SensitiveRegionMatch>()
        val unlocalizedCategories = mutableSetOf<SensitiveCategory>()
        val coveredTokens = mutableListOf<Pair<SensitiveCategory, String>>()

        // 1. Sensitive UI nodes (scaled from display resolution to captured bitmap resolution)
        for (node in elements) {
            val nodeStr = listOfNotNull(node.text, node.contentDescription).joinToString(" ")
            val isPwd = isSensitivePasswordNode(node)
            val nodeCats = detectCategoriesInText(nodeStr)
            if (!isPwd && nodeCats.isEmpty()) continue

            val scaled = ScreenPixelRedactor.scaleBoundsToBitmap(
                bounds = node.bounds,
                bitmapWidth = bitmapWidth,
                bitmapHeight = bitmapHeight,
                displayWidth = displayWidth,
                displayHeight = displayHeight
            )

            val primaryCat = if (isPwd) SensitiveCategory.PASSWORD_FIELD else nodeCats.first()
            if (scaled != null) {
                localized.add(
                    SensitiveRegionMatch(
                        category = primaryCat,
                        label = node.resourceId ?: node.id,
                        bounds = scaled,
                        confidence = 0.95f,
                        source = "accessibility_node"
                    )
                )
                if (nodeStr.isNotBlank()) {
                    for (cat in nodeCats) coveredTokens.add(cat to nodeStr)
                    if (isPwd) coveredTokens.add(SensitiveCategory.PASSWORD_FIELD to nodeStr)
                }
            } else {
                unlocalizedCategories.add(primaryCat)
            }
        }

        // 2. ML Kit OCR bounding boxes (already in bitmap pixel coordinates)
        for (region in ocrRegions) {
            val cats = detectCategoriesInText(region.text)
            if (cats.isEmpty()) continue

            val clamped = ScreenPixelRedactor.scaleBoundsToBitmap(
                bounds = region.bounds,
                bitmapWidth = bitmapWidth,
                bitmapHeight = bitmapHeight,
                displayWidth = if (bitmapWidth > 0) bitmapWidth else 0,
                displayHeight = if (bitmapHeight > 0) bitmapHeight else 0
            )
            for (cat in cats) {
                if (clamped != null) {
                    localized.add(
                        SensitiveRegionMatch(
                            category = cat,
                            label = cat.wireValue,
                            bounds = clamped,
                            confidence = 0.9f,
                            source = region.source
                        )
                    )
                    coveredTokens.add(cat to region.text)
                } else {
                    unlocalizedCategories.add(cat)
                }
            }
        }

        // 3. Confidence coverage check: every sensitive token detected in rawText must be covered by a localized region
        if (containsPasswordField && localized.none { it.category == SensitiveCategory.PASSWORD_FIELD && it.bounds != null }) {
            unlocalizedCategories.add(SensitiveCategory.PASSWORD_FIELD)
        }

        for (match in OTP_REGEX.findAll(rawText)) {
            val digits = match.groupValues.getOrNull(3).orEmpty()
            val covered = coveredTokens.any { (cat, txt) ->
                (cat == SensitiveCategory.OTP_CODE || cat == SensitiveCategory.PASSWORD_FIELD) &&
                    (digits.isEmpty() || txt.contains(digits))
            }
            if (!covered) unlocalizedCategories.add(SensitiveCategory.OTP_CODE)
        }

        for (match in IBAN_REGEX.findAll(rawText)) {
            val valNorm = match.value.replace(" ", "").replace("-", "")
            val covered = coveredTokens.any { (cat, txt) ->
                cat == SensitiveCategory.IBAN && txt.replace(" ", "").replace("-", "").contains(valNorm)
            }
            if (!covered) unlocalizedCategories.add(SensitiveCategory.IBAN)
        }

        for (match in API_SECRET_REGEX.findAll(rawText)) {
            val token = match.value
            val covered = coveredTokens.any { (cat, txt) ->
                cat == SensitiveCategory.API_SECRET && txt.contains(token)
            }
            if (!covered) unlocalizedCategories.add(SensitiveCategory.API_SECRET)
        }

        for (match in JWT_OR_BEARER_REGEX.findAll(rawText)) {
            val token = match.value
            val covered = coveredTokens.any { (cat, txt) ->
                cat == SensitiveCategory.API_SECRET && txt.contains(token)
            }
            if (!covered) unlocalizedCategories.add(SensitiveCategory.API_SECRET)
        }

        for (match in CVV_REGEX.findAll(rawText)) {
            val digits = match.groupValues.getOrNull(3).orEmpty()
            val covered = coveredTokens.any { (cat, txt) ->
                cat == SensitiveCategory.PII_SENSITIVE && (digits.isEmpty() || txt.contains(digits))
            }
            if (!covered) unlocalizedCategories.add(SensitiveCategory.PII_SENSITIVE)
        }

        for (match in SSN_REGEX.findAll(rawText)) {
            val token = match.value
            val covered = coveredTokens.any { (cat, txt) ->
                cat == SensitiveCategory.PII_SENSITIVE && txt.contains(token)
            }
            if (!covered) unlocalizedCategories.add(SensitiveCategory.PII_SENSITIVE)
        }

        for (match in INLINE_PASSWORD_SECRET_REGEX.findAll(rawText)) {
            val secretVal = match.groupValues.getOrNull(1)?.trim().orEmpty()
            if (secretVal.isNotEmpty()) {
                val covered = coveredTokens.any { (cat, txt) ->
                    (cat == SensitiveCategory.PASSWORD_FIELD || cat == SensitiveCategory.OTP_CODE) &&
                        txt.contains(secretVal)
                }
                if (!covered) unlocalizedCategories.add(SensitiveCategory.PASSWORD_FIELD)
            }
        }

        return localized to unlocalizedCategories.toList()
    }

    private fun detectCategoriesInText(input: String): List<SensitiveCategory> {
        if (input.isBlank()) return emptyList()
        val cats = mutableListOf<SensitiveCategory>()
        val inputWithoutIbans = IBAN_REGEX.replace(input, "[IBAN_MASQUÉ]")
        if (CREDIT_CARD_REGEX.containsMatchIn(inputWithoutIbans)) cats.add(SensitiveCategory.CREDIT_CARD)
        if (IBAN_REGEX.containsMatchIn(input)) cats.add(SensitiveCategory.IBAN)
        if (OTP_REGEX.containsMatchIn(input)) cats.add(SensitiveCategory.OTP_CODE)
        if (API_SECRET_REGEX.containsMatchIn(input) || JWT_OR_BEARER_REGEX.containsMatchIn(input)) {
            cats.add(SensitiveCategory.API_SECRET)
        }
        if (CVV_REGEX.containsMatchIn(input) || SSN_REGEX.containsMatchIn(input)) {
            cats.add(SensitiveCategory.PII_SENSITIVE)
        }
        if (PASSWORD_LINE_REGEX.containsMatchIn(input)) {
            cats.add(SensitiveCategory.PASSWORD_FIELD)
        }
        return cats.distinct()
    }

    fun sanitizeText(input: String): Pair<String, List<String>> {
        if (input.isBlank()) return "" to emptyList()
        var output = input
        val masked = mutableListOf<String>()

        // Mask IBANs before credit cards so spaced IBANs are not misclassified as card numbers
        if (IBAN_REGEX.containsMatchIn(output)) {
            output = IBAN_REGEX.replace(output, "[IBAN_MASQUÉ]")
            masked.add("iban")
        }
        if (CREDIT_CARD_REGEX.containsMatchIn(output)) {
            output = CREDIT_CARD_REGEX.replace(output, "[CARTE_MASQUÉE]")
            masked.add("credit_card")
        }
        if (OTP_REGEX.containsMatchIn(output)) {
            output = OTP_REGEX.replace(output) { match ->
                "${match.groupValues[1]}${match.groupValues[2]}[OTP_MASQUÉ]"
            }
            masked.add("otp_code")
        }
        if (INLINE_PASSWORD_SECRET_REGEX.containsMatchIn(output)) {
            output = INLINE_PASSWORD_SECRET_REGEX.replace(output) { match ->
                val secretGroup = match.groups[1]
                val prefixLen = if (secretGroup != null) {
                    (secretGroup.range.first - match.range.first).coerceAtLeast(0)
                } else {
                    match.value.length
                }
                "${match.value.substring(0, prefixLen)}[MOT_DE_PASSE_MASQUÉ]"
            }
            masked.add("password_field")
        }
        if (API_SECRET_REGEX.containsMatchIn(output)) {
            output = API_SECRET_REGEX.replace(output, "[CLÉ_MASQUÉE]")
            masked.add("api_secret")
        }
        if (JWT_OR_BEARER_REGEX.containsMatchIn(output)) {
            output = JWT_OR_BEARER_REGEX.replace(output, "[JETON_MASQUÉ]")
            masked.add("api_secret")
        }
        if (CVV_REGEX.containsMatchIn(output)) {
            output = CVV_REGEX.replace(output) { match ->
                "${match.groupValues[1]}${match.groupValues[2]}[CVV_MASQUÉ]"
            }
            masked.add("pii_sensitive")
        }
        if (SSN_REGEX.containsMatchIn(output)) {
            output = SSN_REGEX.replace(output, "[IDENTIFIANT_MASQUÉ]")
            masked.add("pii_sensitive")
        }
        return output to masked.distinct()
    }

    fun checkSensitiveAction(request: ScreenInteractionRequest): String? {
        val combined = listOfNotNull(request.actionType, request.target, request.textValue)
            .joinToString(" ")
            .lowercase()
        val matched = SENSITIVE_ACTION_KEYWORDS.firstOrNull { combined.contains(it) }
        return matched?.let { "Action sensible détectée (« $it »). Confirmation explicite requise." }
    }
}
