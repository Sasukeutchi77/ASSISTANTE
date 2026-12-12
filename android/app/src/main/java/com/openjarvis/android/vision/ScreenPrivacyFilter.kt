package com.openjarvis.android.vision

/**
 * Privacy filter enforcing strict local safeguards before any preview, OCR storage, or AI call.
 * - Blocks banking, payment, crypto wallets, 2FA authenticators, and password managers.
 * - Blocks FLAG_SECURE surfaces immediately.
 * - Redacts password inputs, credit cards, IBANs, OTP codes, and API tokens/keys.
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

    private val CREDIT_CARD_REGEX = Regex("""\b(?:\d[ -]*?){13,19}\b""")
    private val IBAN_REGEX = Regex("""\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){3,7}(?:[ -]?[A-Z0-9]{1,4})?\b""")
    private val OTP_REGEX = Regex(
        """(?i)\b(code|otp|v[ée]rification|validation|2fa|mfa|confirmer|pin|sms)\b([^0-9\n]{0,20})\b(\d{4,8})\b"""
    )
    private val API_SECRET_REGEX = Regex(
        """\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b"""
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
    private val SENSITIVE_ACTION_KEYWORDS = listOf(
        "payer", "pay", "acheter", "buy", "commander", "checkout", "confirmer le paiement",
        "virement", "transfer", "envoyer", "send", "supprimer", "delete", "effacer",
        "réinitialiser", "reset", "factory reset", "mot de passe", "password",
        "code pin", "otp", "valider la transaction", "désinstaller", "uninstall"
    )

    fun isPackageBlocked(packageName: String): Boolean {
        val normalized = packageName.trim().lowercase()
        if (normalized.isEmpty()) return false
        return PROTECTED_PACKAGES.any { normalized == it || normalized.startsWith("$it.") }
    }

    fun audit(
        packageName: String,
        appTitle: String,
        rawText: String,
        elements: List<UiElementSnapshot>,
        isFlagSecure: Boolean,
        containsPasswordField: Boolean
    ): ScreenPrivacyVerdict {
        if (isFlagSecure) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Écran protégé par Android (FLAG_SECURE). La capture a été immédiatement ignorée.",
                blockedPackage = packageName
            )
        }

        if (isPackageBlocked(packageName)) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Application sensible protégée ($packageName). Lecture d'écran suspendue automatiquement.",
                blockedPackage = packageName
            )
        }

        val lowerTitle = appTitle.lowercase()
        if (SENSITIVE_TITLE_KEYWORDS.any { lowerTitle.contains(it) }) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Écran confidentiel détecté ($appTitle). Capture et analyse bloquées.",
                blockedPackage = packageName
            )
        }

        val (sanitizedText, maskedCategories) = sanitizeText(rawText)
        val categories = maskedCategories.toMutableSet()

        if (CREDIT_CARD_REGEX.containsMatchIn(rawText)) {
            return ScreenPrivacyVerdict(
                allowed = false,
                riskLevel = "BLOCKED",
                reason = "Numéro de carte bancaire détecté. Image et texte écartés.",
                blockedPackage = packageName,
                maskedCategories = listOf("credit_card")
            )
        }

        val sanitizedElements = elements.map { node ->
            if (node.isPassword) {
                categories.add("password_field")
                node.copy(text = "[MASQUÉ]", contentDescription = "[CHAMP MOT DE PASSE]")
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

        return ScreenPrivacyVerdict(
            allowed = true,
            riskLevel = if (categories.isEmpty()) "LOW" else "MEDIUM",
            maskedCategories = categories.toList(),
            sanitizedText = sanitizedText,
            sanitizedElements = sanitizedElements
        )
    }

    fun sanitizeText(input: String): Pair<String, List<String>> {
        if (input.isBlank()) return "" to emptyList()
        var output = input
        val masked = mutableListOf<String>()

        if (CREDIT_CARD_REGEX.containsMatchIn(output)) {
            output = CREDIT_CARD_REGEX.replace(output, "[CARTE_MASQUÉE]")
            masked.add("credit_card")
        }
        if (IBAN_REGEX.containsMatchIn(output)) {
            output = IBAN_REGEX.replace(output, "[IBAN_MASQUÉ]")
            masked.add("iban")
        }
        if (OTP_REGEX.containsMatchIn(output)) {
            output = OTP_REGEX.replace(output) { match ->
                "${match.groupValues[1]}${match.groupValues[2]}[OTP_MASQUÉ]"
            }
            masked.add("otp_code")
        }
        if (API_SECRET_REGEX.containsMatchIn(output)) {
            output = API_SECRET_REGEX.replace(output, "[CLÉ_MASQUÉE]")
            masked.add("api_secret")
        }
        return output to masked
    }

    fun checkSensitiveAction(request: ScreenInteractionRequest): String? {
        val combined = listOfNotNull(request.actionType, request.target, request.textValue)
            .joinToString(" ")
            .lowercase()
        val matched = SENSITIVE_ACTION_KEYWORDS.firstOrNull { combined.contains(it) }
        return matched?.let { "Action sensible détectée (« $it »). Confirmation explicite requise." }
    }
}
