package com.openjarvis.android.device

import com.openjarvis.android.device.model.ActionSecurityLevel
import com.openjarvis.android.device.model.DeviceActionType
import java.text.Normalizer
import java.util.Locale

data class ParsedCommandIntent(
    val actionType: DeviceActionType,
    val securityLevel: ActionSecurityLevel,
    val primaryParam: String = "",
    val secondaryParam: String = "",
    val numericValue: Int? = null,
    val booleanFlag: Boolean? = null,
    val isConfirmationResponse: Boolean = false,
    val isCancellationResponse: Boolean = false
)

/**
 * Intelligent Natural Language & Semantic Intent Router for Android Device Operations.
 * Parses user utterances in French/English into deterministic device control commands.
 */
class JarvisCommandRouter {

    fun parse(userUtterance: String): ParsedCommandIntent {
        val raw = userUtterance.trim()
        val normalized = normalize(raw)

        // 1. Check for quick confirmation / cancellation replies to pending sensitive actions
        if (isConfirmationPhrase(normalized)) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.UNKNOWN,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                isConfirmationResponse = true
            )
        }

        if (isCancellationPhrase(normalized)) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.UNKNOWN,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                isCancellationResponse = true
            )
        }

        // 2. Battery / Charging status
        if (normalized.contains("combien de batterie") || 
            normalized.contains("niveau de batterie") || 
            normalized.contains("pourcentage batterie") || 
            normalized.contains("etat de la batterie") || 
            normalized.contains("batterie restante") || 
            normalized.contains("en train de charger") || 
            normalized.contains("charge de la batterie") ||
            normalized.contains("combien me reste t il de batterie") ||
            normalized.contains("combien me reste-t-il de batterie") ||
            (normalized.contains("batterie") && (normalized.contains("reste") || normalized.contains("niveau") || normalized.contains("etat")))
        ) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.BATTERY,
                securityLevel = ActionSecurityLevel.SAFE_ACTION
            )
        }

        // 3. Flashlight / Torch
        if (normalized.contains("lampe") || normalized.contains("torche") || (normalized.contains("flash") && !normalized.contains("flash info"))) {
            val isOff = normalized.contains("eteins") || normalized.contains("desactive") || normalized.contains("coupe") || normalized.contains("arret") || normalized.contains("stop")
            val isOn = normalized.contains("allume") || normalized.contains("active") || normalized.contains("mets") || normalized.contains("start")
            val flag = if (isOff) false else if (isOn) true else null

            return ParsedCommandIntent(
                actionType = DeviceActionType.FLASHLIGHT,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                booleanFlag = flag
            )
        }

        // 4. Volume / Sound
        if (normalized.contains("volume") ||
            normalized.contains("sonore") ||
            normalized.contains("silencieux") ||
            normalized.contains("coupe le son") ||
            normalized.contains("remets le son") ||
            normalized.contains("monte le son") ||
            normalized.contains("baisse le son") ||
            normalized.contains("augmente le son") ||
            normalized.contains("diminue le son") ||
            normalized.contains("plus fort") ||
            normalized.contains("moins fort")
        ) {
            val percentMatch = Regex("(\\d{1,3})\\s*%").find(normalized)
            val percent = percentMatch?.groupValues?.get(1)?.toIntOrNull()

            val isIncrease = normalized.contains("augmente") || normalized.contains("monte") || normalized.contains("plus fort")
            val isDecrease = normalized.contains("baisse") || normalized.contains("diminue") || normalized.contains("moins fort")
            val isMute = normalized.contains("coupe le son") || normalized.contains("muet") || normalized.contains("silencieux") || normalized.contains("mode silencieux")
            val isUnmute = normalized.contains("remets le son") || normalized.contains("reactive le son")

            return ParsedCommandIntent(
                actionType = DeviceActionType.VOLUME,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = when {
                    isMute -> "mute"
                    isUnmute -> "unmute"
                    isIncrease -> "increase"
                    isDecrease -> "decrease"
                    percent != null -> "set"
                    else -> "info"
                },
                numericValue = percent
            )
        }

        // 5. Brightness / Display
        if (normalized.contains("luminosite") || normalized.contains("eclairage de l'ecran") || normalized.contains("lumiere de l'ecran")) {
            val percentMatch = Regex("(\\d{1,3})\\s*%").find(normalized)
            val percent = percentMatch?.groupValues?.get(1)?.toIntOrNull()

            val isIncrease = normalized.contains("augmente") || normalized.contains("monte") || normalized.contains("plus claire") || normalized.contains("plus lumineuse")
            val isDecrease = normalized.contains("baisse") || normalized.contains("diminue") || normalized.contains("plus sombre")

            return ParsedCommandIntent(
                actionType = DeviceActionType.BRIGHTNESS,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = when {
                    isIncrease -> "increase"
                    isDecrease -> "decrease"
                    percent != null -> "set"
                    else -> "info"
                },
                numericValue = percent
            )
        }

        // 6. Camera / Photo
        if ((normalized.contains("camera") || normalized.contains("appareil photo") || normalized.contains("photo") || normalized.contains("selfie") || normalized.contains("enregistreur video")) &&
            (normalized.contains("ouvre") || normalized.contains("lance") || normalized.contains("prends") || normalized.contains("demarre"))
        ) {
            val isVideo = normalized.contains("video")
            return ParsedCommandIntent(
                actionType = DeviceActionType.CAMERA,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = if (isVideo) "video" else "photo"
            )
        }

        // 7. Navigation / System Gestures
        if (normalized == "accueil" || normalized == "retourne a l'accueil" || normalized == "ecran d'accueil" || normalized == "retour accueil" || normalized == "va a l'accueil") {
            return ParsedCommandIntent(
                actionType = DeviceActionType.NAVIGATION,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "home"
            )
        }

        if (normalized.contains("applications recentes") || normalized.contains("applis recentes") || normalized.contains("recents") || normalized == "recentes") {
            return ParsedCommandIntent(
                actionType = DeviceActionType.NAVIGATION,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "recents"
            )
        }

        // 8A. Factory Reset / Wipe Data (requires explicit confirmation)
        if (normalized.contains("reinitialise") || normalized.contains("factory reset") || normalized.contains("remise a zero") || normalized.contains("efface toutes les donnees") || normalized.contains("formate mon telephone")) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.FACTORY_RESET,
                securityLevel = ActionSecurityLevel.SENSITIVE_ACTION
            )
        }

        // 8B. Device Unlock (before LOCK_DEVICE so "deverrouille" never matches "verrouille")
        if (normalized.contains("deverrouille") || normalized.contains("unlock")) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.UNLOCK_DEVICE,
                securityLevel = ActionSecurityLevel.SENSITIVE_ACTION
            )
        }

        // 8C. Hidden / Developer System Settings
        if (normalized.contains("mode developpeur") ||
            normalized.contains("options developpeur") ||
            normalized.contains("debogage usb") ||
            normalized.contains("debogage sans fil") ||
            normalized.contains("oem") ||
            normalized.contains("ecran toujours allume") ||
            normalized.contains("afficher les touches") ||
            normalized.contains("animations") ||
            normalized.contains("dns prive") ||
            normalized.contains("sources inconnues") ||
            normalized.contains("parametres caches")
        ) {
            val isOff = normalized.contains("desactive") || normalized.contains("coupe")
            val isOn = normalized.contains("active") || normalized.contains("allume") || normalized.contains("mets")
            val flag = if (isOff) false else if (isOn) true else null
            val settingKey = when {
                normalized.contains("debogage usb") -> "usb_debugging"
                normalized.contains("debogage sans fil") -> "wireless_debugging"
                normalized.contains("oem") -> "oem_unlock"
                normalized.contains("toujours allume") -> "stay_awake"
                normalized.contains("touches") -> "show_touches"
                normalized.contains("animations") -> "zero_animations"
                normalized.contains("dns") -> "private_dns"
                normalized.contains("sources inconnues") -> "unknown_sources"
                else -> "developer_options"
            }
            return ParsedCommandIntent(
                actionType = DeviceActionType.DEVELOPER_SETTINGS,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = settingKey,
                booleanFlag = flag
            )
        }

        // 8D. Device Lock
        if (normalized.contains("verrouille mon telephone") || normalized.contains("verrouille l'ecran") || normalized.contains("verrouille le telephone") || normalized.contains("bloque le telephone")) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.LOCK_DEVICE,
                securityLevel = ActionSecurityLevel.SAFE_ACTION
            )
        }

        // 9. Phone Call
        if (normalized.startsWith("appelle") || normalized.startsWith("appeler") || normalized.startsWith("compose") || normalized.startsWith("telephone a") || normalized.startsWith("telephoner a")) {
            val target = raw
                .replaceFirst(Regex("^(appelle|appeler|compose le|compose|composer|téléphone à|telephone a|téléphoner à|telephoner a)\\s+", RegexOption.IGNORE_CASE), "")
                .trim()

            return ParsedCommandIntent(
                actionType = DeviceActionType.PHONE_CALL,
                securityLevel = ActionSecurityLevel.SENSITIVE_ACTION,
                primaryParam = target
            )
        }

        // 10A. Read SMS / Messages
        if (normalized.contains("lis mes sms") || normalized.contains("lis mes messages") || normalized.contains("lis les messages") || normalized.contains("lis mes nouveaux messages")) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.READ_SMS,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                booleanFlag = normalized.contains("nouveaux")
            )
        }

        // 10B. Scheduled or Direct SMS / Messaging
        if (normalized.startsWith("ecris a") || normalized.startsWith("ecris un message a") || normalized.startsWith("envoie un sms a") || normalized.startsWith("envoie un message a") || normalized.startsWith("sms a") || normalized.startsWith("programme un sms") || normalized.startsWith("programme un message")) {
            val parts = extractSmsParts(raw)
            val delayMatch = Regex("dans\\s+(\\d+)\\s*(minutes?|min|heures?|h)", RegexOption.IGNORE_CASE).find(normalized)
            val timeMatch = Regex("\\ba\\s+(\\d{1,2})\\s*[h:]\\s*(\\d{0,2})", RegexOption.IGNORE_CASE).find(normalized)
            if (delayMatch != null || timeMatch != null) {
                val delayMinutes = if (delayMatch != null) {
                    val v = delayMatch.groupValues[1].toIntOrNull() ?: 5
                    if (delayMatch.groupValues[2].startsWith("h")) v * 60 else v
                } else {
                    val h = timeMatch?.groupValues?.get(1)?.toIntOrNull() ?: 0
                    val m = timeMatch?.groupValues?.get(2)?.toIntOrNull() ?: 0
                    val cal = java.util.Calendar.getInstance()
                    val nowMin = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE)
                    val targetMin = h * 60 + m
                    if (targetMin > nowMin) targetMin - nowMin else (24 * 60 - nowMin + targetMin)
                }
                return ParsedCommandIntent(
                    actionType = DeviceActionType.SCHEDULED_SMS,
                    securityLevel = ActionSecurityLevel.SENSITIVE_ACTION,
                    primaryParam = parts.first,
                    secondaryParam = parts.second,
                    numericValue = delayMinutes
                )
            }
            return ParsedCommandIntent(
                actionType = DeviceActionType.SMS,
                securityLevel = ActionSecurityLevel.SENSITIVE_ACTION,
                primaryParam = parts.first, // Recipient
                secondaryParam = parts.second // Body
            )
        }

        if (normalized == "ouvre les sms" || normalized == "ouvre les messages" || normalized == "ouvre la messagerie") {
            return ParsedCommandIntent(
                actionType = DeviceActionType.SMS,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "open_app"
            )
        }

        // 11. Settings Pages (before toggles so "ouvre les paramètres Wi-Fi" routes to Settings)
        if (normalized.startsWith("ouvre les parametres") || normalized.startsWith("ouvre les reglages") || normalized.startsWith("ouvre parametres") || normalized == "parametres" || normalized == "reglages") {
            val target = normalized
                .replaceFirst(Regex("^(ouvre les parametres de|ouvre les parametres d'|ouvre les parametres|ouvre les reglages de|ouvre les reglages|ouvre parametres|parametres|reglages)\\s*"), "")
                .trim()

            return ParsedCommandIntent(
                actionType = DeviceActionType.SETTINGS,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = if (target.isBlank()) "general" else target
            )
        }

        // 12. Bluetooth control / settings
        if (normalized.contains("bluetooth")) {
            val isOff = normalized.contains("desactive") || normalized.contains("coupe") || normalized.contains("arret")
            val isOn = normalized.contains("active") || normalized.contains("allume") || normalized.contains("mets")
            val flag = if (isOff) false else if (isOn) true else null

            return ParsedCommandIntent(
                actionType = DeviceActionType.BLUETOOTH,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                booleanFlag = flag
            )
        }

        // 13. Wi-Fi control / settings
        if (normalized.contains("wi-fi") || normalized.contains("wifi")) {
            val isOff = normalized.contains("desactive") || normalized.contains("coupe") || normalized.contains("arret")
            val isOn = normalized.contains("active") || normalized.contains("allume") || normalized.contains("mets")
            val flag = if (isOff) false else if (isOn) true else null

            return ParsedCommandIntent(
                actionType = DeviceActionType.WIFI,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                booleanFlag = flag
            )
        }

        // 14. Full Device Status
        if (normalized.contains("etat du telephone") || normalized.contains("statut du telephone") || normalized.contains("etat de l'appareil") || normalized.contains("rapport systeme")) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.DEVICE_STATUS,
                securityLevel = ActionSecurityLevel.SAFE_ACTION
            )
        }

        // 15. Web URL or Search
        if (normalized.startsWith("ouvre http") || normalized.startsWith("ouvre www") || (normalized.contains(".com") || normalized.contains(".fr") || normalized.contains(".org") || normalized.contains(".net") || normalized.contains(".io"))) {
            val candidateUrl = raw.replaceFirst(Regex("^(ouvre|lance|visite)\\s+", RegexOption.IGNORE_CASE), "").trim()
            return ParsedCommandIntent(
                actionType = DeviceActionType.WEB_URL,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = candidateUrl
            )
        }

        if (normalized.startsWith("cherche sur le web") || normalized.startsWith("recherche sur internet") || normalized.startsWith("cherche sur google") || normalized.startsWith("recherche google")) {
            val query = raw.replaceFirst(Regex("^(cherche sur le web|recherche sur internet|cherche sur google|recherche google)\\s+", RegexOption.IGNORE_CASE), "").trim()
            return ParsedCommandIntent(
                actionType = DeviceActionType.WEB_URL,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = query,
                secondaryParam = "search"
            )
        }

        // 15A. Media Transport Controls (pause, reprendre, suivant, précédent)
        val isPauseMedia = normalized == "pause" ||
            normalized.contains("mets en pause") ||
            normalized.contains("met en pause") ||
            normalized.contains("mets pause") ||
            normalized.contains("pause la musique") ||
            normalized.contains("pause l'audio") ||
            normalized.contains("arrete la musique") ||
            normalized.contains("coupe la musique") ||
            normalized.contains("stop la musique") ||
            normalized.contains("arrete spotify") ||
            normalized.contains("coupe spotify")
        if (isPauseMedia) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.MEDIA_CONTROL,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "pause"
            )
        }

        val isResumeMedia = normalized.contains("reprends la musique") ||
            normalized.contains("reprends la lecture") ||
            normalized.contains("relance la musique") ||
            normalized.contains("reprends l'audio") ||
            normalized.contains("reprends spotify") ||
            normalized.contains("remets la musique") ||
            normalized.contains("continue la musique") ||
            normalized == "reprends"
        if (isResumeMedia) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.MEDIA_CONTROL,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "play"
            )
        }

        val isNextTrack = normalized.contains("musique suivante") ||
            normalized.contains("chanson suivante") ||
            normalized.contains("morceau suivant") ||
            normalized.contains("titre suivant") ||
            normalized.contains("piste suivante") ||
            normalized.contains("passe la chanson") ||
            normalized.contains("passe le morceau") ||
            normalized.contains("passe cette chanson") ||
            normalized == "suivant" ||
            normalized == "suivante"
        if (isNextTrack) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.MEDIA_CONTROL,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "next"
            )
        }

        val isPreviousTrack = normalized.contains("musique precedente") ||
            normalized.contains("chanson precedente") ||
            normalized.contains("morceau precedent") ||
            normalized.contains("titre precedent") ||
            normalized.contains("piste precedente") ||
            normalized.contains("reviens a la chanson precedente") ||
            normalized == "precedent" ||
            normalized == "precedente"
        if (isPreviousTrack) {
            return ParsedCommandIntent(
                actionType = DeviceActionType.MEDIA_CONTROL,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = "previous"
            )
        }

        // 15B. Direct Spotify / Music Launch ("démarre Spotify", "mets de la musique", "je veux écouter ... sur Spotify", "joue du jazz")
        if (!normalized.contains("youtube") && (normalized.contains("spotify") || normalized.contains("musique") || normalized.contains("chanson") || normalized.startsWith("joue ") || normalized.startsWith("ecoute ") || normalized.contains("ecouter de la musique"))) {
            val spotifyToken = Regex("\\bspotify\\b", RegexOption.IGNORE_CASE).find(raw)?.value ?: "Spotify"
            val musicQuery = raw
                .replace(Regex("^(jarvis|assistant)[\\s,:]*", RegexOption.IGNORE_CASE), "")
                .replace(Regex("^(je veux|j'aimerais|peux-tu|tu peux|s'il te plait|s'il te plaît|stp)\\s+", RegexOption.IGNORE_CASE), "")
                .replace(Regex("^(écouter|ecouter|écoute|ecoute|mets|mettre|joue|jouer|lance|lancer|démarre|demarre|démarrer|demarrer|ouvre|ouvrir|start|open|cherche|recherche)\\s+", RegexOption.IGNORE_CASE), "")
                .replace(Regex("^(l'application|l'app|l'appli|application|app|appli)\\s+", RegexOption.IGNORE_CASE), "")
                .replace(Regex("^(de la musique|la musique|du son|une chanson|un morceau|quelque chose|de l'audio|des morceaux)\\s*", RegexOption.IGNORE_CASE), "")
                .replace(Regex("\\s*(sur|avec|dans)\\s+spotify\\b", RegexOption.IGNORE_CASE), "")
                .replace(Regex("\\bspotify\\b", RegexOption.IGNORE_CASE), "")
                .trim()

            return ParsedCommandIntent(
                actionType = DeviceActionType.OPEN_APP,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = spotifyToken,
                secondaryParam = musicQuery
            )
        }

        // 16. App Launch: "ouvre WhatsApp", "lance YouTube", "démarre Spotify", etc.
        if (normalized.startsWith("ouvre ") || normalized.startsWith("lance ") || normalized.startsWith("demarre ") || normalized.startsWith("start ") || normalized.startsWith("open ")) {
            val appQuery = raw
                .replaceFirst(Regex("^(ouvre|lance|démarre|demarre|start|open)\\s+", RegexOption.IGNORE_CASE), "")
                .replace(Regex("^(l'application|l'app|l'appli|application|app|appli)\\s+", RegexOption.IGNORE_CASE), "")
                .trim()

            return ParsedCommandIntent(
                actionType = DeviceActionType.OPEN_APP,
                securityLevel = ActionSecurityLevel.SAFE_ACTION,
                primaryParam = appQuery
            )
        }

        // Default: Unknown device intent, delegates to conversational reasoning AI
        return ParsedCommandIntent(
            actionType = DeviceActionType.UNKNOWN,
            securityLevel = ActionSecurityLevel.SAFE_ACTION
        )
    }

    private fun extractSmsParts(raw: String): Pair<String, String> {
        // Example: "écris à Paul : je serai en retard"
        if (raw.contains(":")) {
            val parts = raw.split(":", limit = 2)
            val recipient = parts[0]
                .replaceFirst(Regex("^(écris à|ecris a|envoie un sms à|envoie un message à|sms à)\\s*", RegexOption.IGNORE_CASE), "")
                .trim()
            val body = parts[1].trim()
            return Pair(recipient, body)
        }

        // Example: "écris à Paul disant je serai en retard"
        val disantMatch = Regex("^(?:écris à|ecris a|envoie un sms à|envoie un message à)\\s+(.+?)\\s+(?:disant|pour dire que|avec le message)\\s+(.+)$", RegexOption.IGNORE_CASE).find(raw)
        if (disantMatch != null) {
            val recipient = disantMatch.groupValues[1].trim()
            val body = disantMatch.groupValues[2].trim()
            return Pair(recipient, body)
        }

        // Fallback: recipient only
        val recipient = raw
            .replaceFirst(Regex("^(écris à|ecris a|envoie un sms à|envoie un message à|sms à)\\s*", RegexOption.IGNORE_CASE), "")
            .trim()
        return Pair(recipient, "")
    }

    private fun isConfirmationPhrase(norm: String): Boolean {
        return norm == "oui" || norm == "confirmer" || norm == "confirme" || 
               norm == "vas-y" || norm == "vas y" || norm == "d'accord" || 
               norm == "d accord" || norm == "ok" || norm == "envoie" || 
               norm == "appelle" || norm == "valider" || norm == "valide" || 
               norm == "oui confirme" || norm == "oui vas-y"
    }

    private fun isCancellationPhrase(norm: String): Boolean {
        return norm == "non" || norm == "annule" || norm == "annuler" || 
               norm == "stop" || norm == "pas maintenant" || norm == "refuse" || 
               norm == "laisse tomber" || norm == "non merci" || norm == "non annule"
    }

    private fun normalize(str: String): String {
        return Normalizer.normalize(str, Normalizer.Form.NFD)
            .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
            .lowercase(Locale.ROOT)
            .trim()
    }
}
