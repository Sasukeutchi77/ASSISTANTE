# ASSISTANTE (OpenJarvis) — Assistant Personnel Hybride Web & Android

**ASSISTANTE** est une application hybride composée d'un backend Node/Express + TypeScript, d'une interface Web React/Vite (PWA) et d'une application native Android (Kotlin + Jetpack Compose + Room FTS5), avec exécution locale prioritaire sur l'appareil et intelligence distante sécurisée côté serveur.

---

## 1. Architecture Hybride

```
┌─────────────────────────────────────────────────────────────┐
│             Clients (Android Kotlin / Web React)            │
│  - Routage local prioritaire (JarvisCommandRouter / Mémoire)│
│  - Masquage matériel & pixel Screen Vision (fail-closed)    │
│  - Autorisation humaine locale (ScreenActionGuard)          │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTPS + Bearer / Session HMAC
┌──────────────────────────────▼──────────────────────────────┐
│            Backend Node.js / Express (server.ts)            │
│  - API unifiée /v1/chat/completions & /api/grok/*           │
│  - Communication serveur-seulement avec https://api.x.ai/v1 │
│    (API Responses, store: false, modèle par défaut grok-4.7)│
│  - Mémoire persistante, file d'approbations & pont Android  │
└─────────────────────────────────────────────────────────────┘
```

### Principes clés
- **Fournisseur cloud exclusif** : **xAI Grok (`grok-4.7`)** est l'unique moteur IA cloud de l'application. Les anciens fournisseurs cloud secondaires (Google Gemini, OpenAI, Anthropic Claude, Groq, OpenRouter) et leurs SDK ont été retirés.
- **Services conservés & indépendants** : recherche web en direct via **Tavily** (`TAVILY_API_KEY`, indépendant de Grok), voix via Deepgram / synthèse et reconnaissance natives Android & Web Speech, Screen Vision avec masquage strict, mémoire persistante, historique et mode local/LAN optionnel.
- **Discrétion côté utilisateur** : aucune mention du fournisseur ou sélecteur de modèle n'est exposée dans l'interface finale.
- **Clés strictement côté serveur** : `XAI_API_KEY` et `OPENJARVIS_API_KEY` résident uniquement dans les variables d'environnement du serveur. Aucune clé secrète n'est embarquée dans le bundle frontend ou l'APK.
- **Séparation des URLs Android** :
  - `assistanteBackendUrl` : serveur principal ASSISTANTE (routes `/api/grok/*`, `/v1/chat/completions`, `/api/android/*`).
  - `lanLlmServerUrl` : serveur LLM local optionnel sur réseau privé (Ollama / vLLM).

---

## 2. Sécurité, Confidentialité & Screen Vision

1. **Screen Vision (Fail-Closed & Masquage Réel)** :
   - Détection multi-couches des éléments sensibles (OTP, cartes bancaires, IBAN, CVV, SSN, JWT/Bearer, clés API, packages bancaires, champs mots de passe).
   - **Android (`ScreenPixelRedactor`)** : recouvrement destructif des pixels + vérification multi-points (4 coins + centre + grille 5×5). Les rectangles entièrement hors cadre ou insuffisamment masqués bloquent l'envoi.
   - **Backend (`ScreenPrivacyManager`)** : toute image non masquée (`rawBitmap`) ou transmise via HTTPS non vérifié est rejetée. La localisation des zones sensibles (`matchAll`) échoue de manière fermée si une occurrence n'a pas ses coordonnées localisées.
2. **Contrôle des Actions (`ScreenActionGuard`)** :
   - Le moteur distant ne déclenche jamais directement une action Android : il propose au maximum des actions qui passent par le routeur et le contrôleur local, avec demande de confirmation explicite pour toute opération sensible ou irréversible.
3. **Permissions Android à la Demande (Lazy Permissions)** :
   - Aucune boîte de dialogue de permission n'est imposée au démarrage à froid.
   - Microphone (`RECORD_AUDIO`), notifications de veille (`POST_NOTIFICATIONS`), contacts (`READ_CONTACTS`), SMS (`READ_SMS`/`SEND_SMS`), appels (`CALL_PHONE`) et capture d'écran (`MediaProjection`) sont demandés uniquement au moment où l'utilisateur active la fonctionnalité concernée.
4. **Durcissement Réseau & Logs** :
   - HTTP clair bloqué hors réseaux privés/locaux sur Android et dans Screen Analysis.
   - Rédaction automatique des secrets (`xai-*`, `Bearer *`, tokens) dans les logs et réponses d'erreur.

---

## 3. Commandes Vocales Android, Médias & Spotify

Le routeur natif `JarvisCommandRouter` traite localement et hors-ligne les commandes de l'appareil :
- **Applications & Spotify** : ouverture directe avec préservation de casse (ex. `Spotify`), recherche musicale directe via `MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH` puis repli sur URI `spotify:search:`, et retour honnête si l'application n'est pas installée.
- **Contrôle Médias (`AudioVolumeController`)** : `KeyEvent` matériel (`PAUSE`, `PLAY`, `NEXT`, `PREVIOUS`) via `AudioManager.dispatchMediaKeyEvent` + vérification d'état `isMusicActive`.
- **Matériel & Système** : lampe torche, volume (`monte le son`, `baisse le son`, pourcentage), batterie, Wi-Fi, Bluetooth, paramètres système, appels, SMS et rappels.

---

## 4. Configuration Environnement (Serveur)

La **référence unique et complète** de toutes les variables d'environnement se trouve dans [`.env.example`](./.env.example).

Copiez `.env.example` vers `.env` côté serveur et renseignez uniquement les variables nécessaires :
- **Obligatoire en production** : `OPENJARVIS_API_KEY` (≥ 16 caractères aléatoires).
- **Fournisseur IA cloud unique** : `XAI_API_KEY` (avec `GROK_MODEL=grok-4.7` par défaut).
- **Voix (facultatif, indépendants)** : `DEEPGRAM_API_KEY` (STT + repli TTS) et `CARTESIA_API_KEY` (TTS principal) — les voix par défaut sont déjà configurées.
- **Services optionnels** : `TAVILY_API_KEY` (recherche web), `OPENWEATHER_API_KEY` (météo, repli Open-Meteo), `GITHUB_TOKEN`.

> **Important** : ne préfixez jamais une clé secrète avec `VITE_`, gardez `OPENJARVIS_DEV_ALLOW_UNAUTH=false`, et ne committez aucun fichier `.env`.

---

## 5. Installation, Tests & Compilation

### Backend & Web (Node 22+ / npm ou Bun)

```bash
npm install
npm run lint
npm run build
npm start
```

### Suites de tests automatisés

```bash
npm run test:unit           # Sécurité serveur, sessions, cycle de vie commandes Android
npm run test:privacy        # Confidentialité & masquage pixels Screen Vision
npm run test:grok           # Routage hybride, API Responses, sécurité & persistance
npm run test:screen-vision  # Scénarios E2E Screen Vision (nécessite le serveur sur :3000)
npm run test:integration    # Tests d'intégration complets (nécessite le serveur sur :3000)
```

### Application Android (JDK 17 + Android SDK API 35)

```bash
cd android
./gradlew clean testDebugUnitTest assembleDebug
./gradlew clean testReleaseUnitTest assembleRelease
```

---

## 6. État Honnête des Capacités

| Domaine | État | Détails |
| :--- | :--- | :--- |
| Routage vocal local & commandes Android | **Opérationnel** | Commandes déterministes, média, Spotify, appels/SMS avec confirmation |
| Sécurité serveur, sessions & approbation humaine | **Opérationnel** | Auth Master Key / HMAC, rate-limiting, approbations persistantes |
| Screen Vision (masquage pixels & garde-fous) | **Opérationnel** | Vérification multi-points Android + redaction stricte serveur |
| Mémoire sémantique locale & backend | **Opérationnel** | Room FTS5 sur Android + `LocalVectorStore` persistant côté serveur |
| Raisonnement distant | **Dépendance externe** | Nécessite `XAI_API_KEY` valide côté serveur et accès à `api.x.ai` |
| Compilation & tests unitaires Android (`./gradlew`) | **CI / SDK requis** | Exécuté dans GitHub Actions (`.github/workflows/android-apk.yml`), nécessite JDK 17 + Android SDK |
| Signature APK Release de production | **Dépendance secrets CI** | Utilise les secrets keystore CI si définis, sinon signature de test |
