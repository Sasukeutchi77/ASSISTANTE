import {
  AndroidPermissionType,
  AndroidPermissionStatus,
  AndroidAppIntent,
} from '../types';
import { apiFetch } from './api';

// Default list of supported Android apps with URL schemes and web fallbacks
export const ANDROID_APPS: AndroidAppIntent[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    packageName: 'com.whatsapp',
    urlScheme: 'whatsapp://send',
    webFallbackUrl: 'https://web.whatsapp.com',
    iconName: 'MessageCircle',
    category: 'communication',
    description: 'Envoyer des messages et passer des appels vocaux/vidéo',
    keywords: ['whatsapp', 'message', 'discuter', 'wa'],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    packageName: 'com.google.android.youtube',
    urlScheme: 'vnd.youtube://',
    webFallbackUrl: 'https://youtube.com',
    iconName: 'PlaySquare',
    category: 'media',
    description: 'Lecture vidéo, tutoriels et musiques en streaming',
    keywords: ['youtube', 'video', 'chanson', 'clip', 'musique'],
  },
  {
    id: 'maps',
    name: 'Google Maps',
    packageName: 'com.google.android.apps.maps',
    urlScheme: 'geo:0,0?q=',
    webFallbackUrl: 'https://maps.google.com',
    iconName: 'MapPin',
    category: 'navigation',
    description: 'Navigation GPS, itinéraires routiers et recherche de lieux',
    keywords: ['maps', 'gps', 'trajet', 'itineraire', 'carte', 'adresse'],
  },
  {
    id: 'spotify',
    name: 'Spotify',
    packageName: 'com.spotify.music',
    urlScheme: 'spotify:search:',
    webFallbackUrl: 'https://open.spotify.com',
    iconName: 'Music',
    category: 'media',
    description: 'Écoute d\'albums, playlists et podcasts en direct',
    keywords: ['spotify', 'musique', 'chanson', 'playlist', 'album'],
  },
  {
    id: 'gmail',
    name: 'Gmail / Mail',
    packageName: 'com.google.android.gm',
    urlScheme: 'mailto:',
    webFallbackUrl: 'https://mail.google.com',
    iconName: 'Mail',
    category: 'communication',
    description: 'Consultation et rédaction d\'e-mails électroniques',
    keywords: ['mail', 'gmail', 'courriel', 'email', 'message'],
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    packageName: 'com.google.android.calendar',
    urlScheme: 'content://com.android.calendar/time/',
    webFallbackUrl: 'https://calendar.google.com',
    iconName: 'Calendar',
    category: 'productivity',
    description: 'Gestion de l\'agenda, réunions et événements prévus',
    keywords: ['calendrier', 'agenda', 'rendez-vous', 'event', 'planning'],
  },
  {
    id: 'clock',
    name: 'Horloge & Alarme',
    packageName: 'com.google.android.deskclock',
    urlScheme: 'intent://com.android.deskclock/#Intent;scheme=android-app;end',
    webFallbackUrl: 'https://time.is',
    iconName: 'Clock',
    category: 'productivity',
    description: 'Programmation d\'alarmes, minuteurs et chronomètres',
    keywords: ['horloge', 'alarme', 'reveil', 'chrono', 'minuteur'],
  },
  {
    id: 'phone',
    name: 'Téléphone & Appels',
    packageName: 'com.google.android.dialer',
    urlScheme: 'tel:',
    webFallbackUrl: 'tel:',
    iconName: 'Phone',
    category: 'communication',
    description: 'Numéroteur téléphonique et gestion des contacts',
    keywords: ['telephone', 'appeler', 'composer', 'contact', 'appel'],
  },
  {
    id: 'camera',
    name: 'Appareil Photo',
    packageName: 'com.google.android.GoogleCamera',
    urlScheme: 'intent:#Intent;action=android.media.action.IMAGE_CAPTURE;end',
    webFallbackUrl: '/vision',
    iconName: 'Camera',
    category: 'media',
    description: 'Prise de vue photo et enregistrement vidéo HD',
    keywords: ['camera', 'photo', 'capture', 'selfie', 'video'],
  },
  {
    id: 'files',
    name: 'Gestionnaire de Fichiers',
    packageName: 'com.google.android.documentsui',
    urlScheme: 'intent:#Intent;action=android.intent.action.OPEN_DOCUMENT;end',
    webFallbackUrl: '/data-sources',
    iconName: 'Folder',
    category: 'productivity',
    description: 'Navigation dans les dossiers, téléchargements et stockage',
    keywords: ['fichier', 'fichiers', 'dossier', 'document', 'stockage', 'download'],
  },
];

// Explanations for why each permission is required
export const ANDROID_PERMISSION_DEFINITIONS: Record<AndroidPermissionType, { title: string; description: string; rationale: string; iconName: string; isCritical: boolean }> = {
  microphone: {
    title: 'Microphone & Écoute Vocale',
    description: 'Écoute des commandes vocales "Hey Jarvis" et dictée interactive.',
    rationale: 'JARVIS a besoin d\'accéder au microphone de votre téléphone pour traiter vos commandes vocales en temps réel, exécuter la synthèse audio et activer le mot-clé de réveil sans toucher l\'écran.',
    iconName: 'Mic',
    isCritical: true,
  },
  camera: {
    title: 'Caméra & Analyse Multimodale',
    description: 'Capture d\'images instantanées pour analyse OCR, lecture de documents et vision IA.',
    rationale: 'Cette permission permet à JARVIS de voir votre environnement lors des analyses visuelles, de lire des textes photographiés (OCR) et de reconnaître des objets ou écrans.',
    iconName: 'Camera',
    isCritical: true,
  },
  notifications: {
    title: 'Notifications Système & Rappels (POST_NOTIFICATIONS)',
    description: 'Affichage des alertes de rappels, alarmes programmées et résultats d\'agents en arrière-plan.',
    rationale: 'Nécessaire pour vous avertir sur l\'écran de verrouillage ou dans le tiroir de notifications d\'Android lorsque vos rappels arrivent à échéance ou qu\'une tâche autonome est terminée.',
    iconName: 'Bell',
    isCritical: false,
  },
  notification_listener: {
    title: 'Écoute des Notifications & Messages (NotificationListener)',
    description: 'Lecture des messages reçus sur WhatsApp, SMS, Telegram, Messenger et Signal avec possibilité de réponse.',
    rationale: 'Permet à JARVIS de détecter les messages entrants, de vous les lire à la voix et de préparer ou envoyer des réponses autorisées via le système Android.',
    iconName: 'MessageSquare',
    isCritical: true,
  },
  contacts: {
    title: 'Contacts & Carnet d\'Adresses (READ/WRITE_CONTACTS)',
    description: 'Accès sécurisé au répertoire pour appeler ou envoyer des messages sans saisie de numéro.',
    rationale: 'Permet à JARVIS de retrouver instantanément vos correspondants par leur prénom/nom lorsque vous dites "Appelle Thomas" ou "Envoie un SMS à Sophie".',
    iconName: 'Users',
    isCritical: true,
  },
  calendar: {
    title: 'Calendrier & Agenda (READ/WRITE_CALENDAR)',
    description: 'Consultation et ajout d\'événements, réunions et rendez-vous dans l\'agenda Android.',
    rationale: 'Permet à JARVIS de synchroniser votre planning, de vous prévenir des conflits d\'horaires et de planifier vos journées par commande vocale.',
    iconName: 'Calendar',
    isCritical: false,
  },
  phone: {
    title: 'Téléphone & Appels Vocaux (CALL_PHONE)',
    description: 'Composition et lancement direct d\'appels téléphoniques vocaux.',
    rationale: 'Permet à JARVIS de composer automatiquement le numéro de téléphone après votre confirmation vocale ou tactile explicite.',
    iconName: 'Phone',
    isCritical: true,
  },
  sms: {
    title: 'SMS & Messagerie Directe (SEND/READ_SMS)',
    description: 'Envoi et lecture de textos SMS natifs avec accusé de réception.',
    rationale: 'Permet à JARVIS de dicter et transmettre des SMS sans quitter votre tâche courante, avec une confirmation préalable de sécurité.',
    iconName: 'Mail',
    isCritical: true,
  },
  geolocation: {
    title: 'Localisation GPS & Navigation (ACCESS_FINE_LOCATION)',
    description: 'Calcul d\'itinéraires précis, météo locale et recherche de points d\'intérêt.',
    rationale: 'Utilisée pour orienter vos requêtes géographiques (ex: "trouve un restaurant près d\'ici", "météo locale") avec des coordonnées précises sans saisie manuelle.',
    iconName: 'MapPin',
    isCritical: false,
  },
  bluetooth: {
    title: 'Bluetooth & Objets Connectés (BLUETOOTH_CONNECT)',
    description: 'Détection et contrôle des écouteurs, enceintes et périphériques connectés.',
    rationale: 'Permet à JARVIS de détecter les équipements audio et accessoires Bluetooth appairés pour une bascule audio fluide et la domotique locale.',
    iconName: 'Bluetooth',
    isCritical: false,
  },
  storage: {
    title: 'Accès Fichiers & Documents (READ_MEDIA_* / STORAGE)',
    description: 'Sélection et traitement de pièces jointes, PDFs et photos pour la base de connaissances.',
    rationale: 'Permet à JARVIS de lire les documents que vous sélectionnez pour les résumer, les indexer dans votre mémoire personnelle ou les analyser.',
    iconName: 'FolderLock',
    isCritical: false,
  },
  overlay: {
    title: 'Affichage Flottant par-dessus les Applications (SYSTEM_ALERT_WINDOW)',
    description: 'Bulle flottante JARVIS et HUD réactif interactif accessible depuis n\'importe quel écran.',
    rationale: 'Permet à JARVIS d\'afficher son interface vocale et ses réponses instantanées par-dessus les autres applications en cours d\'utilisation.',
    iconName: 'Layers',
    isCritical: true,
  },
  accessibility: {
    title: 'Service d\'Accessibilité & Vision d\'Écran',
    description: 'Permet à JARVIS d\'observer le contenu textuel et graphique affiché dans l\'application active.',
    rationale: 'Grâce au service d\'accessibilité officiel Android, JARVIS comprend ce que vous regardez à l\'écran pour vous assister et vous guider pas à pas sans capture continue invasive.',
    iconName: 'Eye',
    isCritical: true,
  },
  screen_capture: {
    title: 'Capture d\'Écran Ponctuelle (MediaProjection API)',
    description: 'Capture visuelle ponctuelle à la demande pour analyse multimodale et OCR.',
    rationale: 'Permet à JARVIS de capturer une image précise de l\'écran après consentement Android explicite pour les diagnostics et l\'explication visuelle.',
    iconName: 'Monitor',
    isCritical: true,
  },
  assistant: {
    title: 'Application d\'Assistance par Défaut (Assist Role)',
    description: 'Rôle d\'assistant numérique officiel déclenché par le bouton marche/arrêt ou geste d\'accueil.',
    rationale: 'Permet à Android de router immédiatement les requêtes d\'assistance système vers J.A.R.V.I.S.',
    iconName: 'Bot',
    isCritical: true,
  },
  device_admin: {
    title: 'Super Administrateur de l\'Appareil (DevicePolicyManager)',
    description: 'Contrôle système total : gestion des mises à jour, verrouillage, politiques de sécurité et réinitialisation.',
    rationale: 'Octroie à JARVIS les privilèges d\'administration matérielle et logicielle pour vérifier et appliquer les mises à jour Android, verrouiller le smartphone ou réinitialiser le système sur demande explicite.',
    iconName: 'ShieldAlert',
    isCritical: true,
  },
  vibration: {
    title: 'Retour Haptique & Vibrations',
    description: 'Confirmation physique des commandes vocales et alertes tactiles.',
    rationale: 'Offre une pulsation haptique discrète pour confirmer la prise en compte de vos requêtes et les déclenchements de minuteurs.',
    iconName: 'Activity',
    isCritical: false,
  },
};

function openSafeExternalLink(url: string): boolean {
  if (typeof document === 'undefined' || !url) return false;
  const trimmed = url.trim();
  const isSafeProtocol =
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith('/');
  if (!isSafeProtocol) return false;

  const anchor = document.createElement('a');
  anchor.href = trimmed;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return true;
}

export class AndroidBridge {
  /**
   * Open an Android App via paired Android bridge or safe Web fallback
   */
  static async openApp(appIdOrName: string, queryParam?: string): Promise<{ success: boolean; message: string; method: string; executionStatus?: string; deviceConnected?: boolean }> {
    const target = ANDROID_APPS.find(
      (a) =>
        a.id.toLowerCase() === appIdOrName.toLowerCase() ||
        a.name.toLowerCase().includes(appIdOrName.toLowerCase()) ||
        a.keywords.some((k) => appIdOrName.toLowerCase().includes(k)),
    );

    // First try dispatching via paired native Android bridge
    try {
      const res = await apiFetch('/api/android/launch-app', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appName: target?.name || appIdOrName,
          packageName: target?.packageName,
          query: queryParam,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.deviceConnected) {
        this.vibrate('light');
        return {
          success: true,
          message: data.message || `Ouverture de ${target?.name || appIdOrName} envoyée au terminal Android.`,
          method: 'android_bridge',
          executionStatus: data.executionStatus || 'requested',
          deviceConnected: true,
        };
      }
    } catch {}

    if (!target) {
      const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(appIdOrName + (queryParam ? ' ' + queryParam : ''))}`;
      const opened = openSafeExternalLink(searchUrl);
      return {
        success: opened,
        message: opened
          ? `Recherche web lancée pour "${appIdOrName}"`
          : `Impossible d'ouvrir l'application "${appIdOrName}" hors terminal Android.`,
        method: opened ? 'web_search' : 'unsupported',
        deviceConnected: false,
      };
    }

    let urlToOpen = target.webFallbackUrl || '';

    switch (target.id) {
      case 'whatsapp':
        urlToOpen = queryParam
          ? `https://api.whatsapp.com/send?text=${encodeURIComponent(queryParam)}`
          : 'https://web.whatsapp.com';
        break;
      case 'youtube':
        urlToOpen = queryParam
          ? `https://www.youtube.com/results?search_query=${encodeURIComponent(queryParam)}`
          : 'https://youtube.com';
        break;
      case 'maps':
        urlToOpen = queryParam
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryParam)}`
          : 'https://maps.google.com';
        break;
      case 'spotify':
        urlToOpen = queryParam
          ? `https://open.spotify.com/search/${encodeURIComponent(queryParam)}`
          : 'https://open.spotify.com';
        break;
      case 'gmail':
        urlToOpen = queryParam
          ? `mailto:?subject=${encodeURIComponent('Depuis JARVIS')}&body=${encodeURIComponent(queryParam)}`
          : 'mailto:';
        break;
      case 'phone':
        urlToOpen = queryParam ? `tel:${encodeURIComponent(queryParam)}` : 'tel:';
        break;
      case 'clock':
        urlToOpen = 'https://time.is';
        break;
      default:
        urlToOpen = target.webFallbackUrl || '';
    }

    this.vibrate('light');
    const opened = openSafeExternalLink(urlToOpen);
    if (opened) {
      return {
        success: true,
        message: `Version web/système de ${target.name} ouverte (terminal Android non appairé).`,
        method: target.id,
        deviceConnected: false,
      };
    }

    return {
      success: false,
      message: `Impossible d'ouvrir ${target.name} sans terminal Android appairé.`,
      method: 'unsupported',
      deviceConnected: false,
    };
  }

  /**
   * Check permission status for a given Android capability
   */
  static async checkPermission(type: AndroidPermissionType): Promise<AndroidPermissionStatus> {
    try {
      if (type === 'notifications') {
        if (!('Notification' in window)) return 'unsupported';
        if (Notification.permission === 'granted') return 'granted';
        if (Notification.permission === 'denied') return 'denied';
        return 'prompt';
      }

      if (type === 'vibration') {
        return 'vibrate' in navigator ? 'granted' : 'unsupported';
      }

      if (type === 'microphone') {
        if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
        try {
          if (navigator.permissions?.query) {
            const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
            return status.state;
          }
        } catch {}
        return 'prompt';
      }

      if (type === 'camera') {
        if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
        try {
          if (navigator.permissions?.query) {
            const status = await navigator.permissions.query({ name: 'camera' as PermissionName });
            return status.state;
          }
        } catch {}
        return 'prompt';
      }

      if (type === 'geolocation') {
        if (!('geolocation' in navigator)) return 'unsupported';
        try {
          if (navigator.permissions?.query) {
            const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
            return status.state;
          }
        } catch {}
        return 'prompt';
      }

      if (type === 'bluetooth') {
        if ('bluetooth' in navigator && navigator.permissions?.query) {
          try {
            const status = await navigator.permissions.query({ name: 'bluetooth' as any });
            return status.state;
          } catch {}
        }
      }

      // Query authoritative server-side Android permission state
      const res = await apiFetch(`/api/android/permissions/status?type=${encodeURIComponent(type)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.status) return data.status;
      }

      return 'prompt';
    } catch {
      return 'prompt';
    }
  }

  /**
   * Request explicit Android permission via real Web APIs or paired Android bridge
   */
  static async requestPermission(type: AndroidPermissionType): Promise<{
    granted: boolean;
    error?: string;
    executionStatus?: string;
    deviceConnected?: boolean;
  }> {
    try {
      if (type === 'notifications') {
        if (!('Notification' in window)) {
          return { granted: false, error: 'Notifications non supportées par ce navigateur/système' };
        }
        const res = await Notification.requestPermission();
        return { granted: res === 'granted', error: res === 'granted' ? undefined : 'Permission notifications refusée' };
      }

      if (type === 'microphone') {
        if (!navigator.mediaDevices?.getUserMedia) {
          return { granted: false, error: 'Microphone non disponible' };
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        return { granted: true };
      }

      if (type === 'camera') {
        if (!navigator.mediaDevices?.getUserMedia) {
          return { granted: false, error: 'Caméra non disponible' };
        }
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        stream.getTracks().forEach((t) => t.stop());
        return { granted: true };
      }

      if (type === 'geolocation') {
        if (!('geolocation' in navigator)) {
          return { granted: false, error: 'Géolocalisation non supportée' };
        }
        return new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            () => resolve({ granted: true }),
            (err) => resolve({ granted: false, error: err.message }),
            { timeout: 8000 },
          );
        });
      }

      if (type === 'bluetooth' && 'bluetooth' in navigator) {
        try {
          await (navigator as any).bluetooth.requestDevice({ acceptAllDevices: true });
          return { granted: true };
        } catch (e: any) {
          return { granted: false, error: e?.message || 'Sélection Bluetooth annulée ou refusée.' };
        }
      }

      if (type === 'vibration') {
        const supported = 'vibrate' in navigator;
        if (supported) this.vibrate('medium');
        return {
          granted: supported,
          error: supported ? undefined : 'Vibration haptique non supportée sur ce périphérique.',
        };
      }

      if (type === 'screen_capture' && navigator.mediaDevices?.getDisplayMedia) {
        try {
          const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
          stream.getTracks().forEach((t) => t.stop());
          return { granted: true };
        } catch (e: any) {
          return { granted: false, error: e?.message || 'Capture d’écran refusée par l’utilisateur.' };
        }
      }

      // Forward native Android runtime & special permissions to the backend device bridge
      const res = await apiFetch('/api/android/permissions/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      });
      const data = await res.json().catch(() => ({}));
      const granted = Boolean(res.ok && data.granted);
      return {
        granted,
        executionStatus: data.executionStatus,
        deviceConnected: Boolean(data.deviceConnected),
        error: granted
          ? undefined
          : data.message || 'Permission non accordée : aucun terminal Android appairé pour valider ce droit.',
      };
    } catch (err: any) {
      return { granted: false, error: err?.message || 'Permission refusée' };
    }
  }

  /**
   * Dispatch system notification
   */
  static async sendNotification(title: string, options?: { body?: string; icon?: string; tag?: string }): Promise<boolean> {
    if (!('Notification' in window)) return false;

    if (Notification.permission !== 'granted') {
      const { granted } = await this.requestPermission('notifications');
      if (!granted) return false;
    }

    try {
      new Notification(title, {
        body: options?.body || 'Notification depuis JARVIS Android',
        icon: options?.icon || '/favicon.ico',
        tag: options?.tag || `jarvis-${Date.now()}`,
      });
      this.vibrate('success');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Trigger Native Android Share Sheet via Web Share API
   */
  static async share(payload: { title?: string; text?: string; url?: string }): Promise<{ success: boolean; method: string }> {
    this.vibrate('light');
    if (navigator.share) {
      try {
        await navigator.share({
          title: payload.title || 'Partage JARVIS',
          text: payload.text || '',
          url: payload.url || window.location.href,
        });
        return { success: true, method: 'native_share' };
      } catch (err: any) {
        if (err.name === 'AbortError') {
          return { success: false, method: 'cancelled' };
        }
      }
    }

    try {
      const copyText = `${payload.title ? payload.title + '\n\n' : ''}${payload.text || ''} ${payload.url || ''}`.trim();
      await navigator.clipboard.writeText(copyText);
      return { success: true, method: 'clipboard' };
    } catch {
      return { success: false, method: 'failed' };
    }
  }

  /**
   * Place a phone call via paired Android bridge or client tel: dialer
   */
  static async makePhoneCall(recipient: string): Promise<{
    success: boolean;
    message: string;
    deepLink?: string;
    deviceConnected?: boolean;
    executionStatus?: string;
  }> {
    this.vibrate('medium');
    const sanitized = recipient.replace(/[^\d+*#]/g, '');
    const callUrl = sanitized ? `tel:${sanitized}` : `tel:${encodeURIComponent(recipient)}`;
    try {
      const res = await apiFetch('/api/communications/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: recipient }),
      });
      const data = await res.json().catch(() => ({}));
      const deviceConnected = Boolean(data.deviceConnected);

      let launchedDialer = false;
      if (!deviceConnected && sanitized) {
        launchedDialer = openSafeExternalLink(data.deepLink || callUrl);
      }

      return {
        success: deviceConnected || launchedDialer,
        deviceConnected,
        executionStatus: data.executionStatus || (launchedDialer ? 'requires_client_dialer' : 'unsupported'),
        message: data.message || (launchedDialer ? `Composeur ouvert pour ${recipient}.` : `Impossible d'appeler ${recipient} sans terminal connecté.`),
        deepLink: data.deepLink || callUrl,
      };
    } catch (err: any) {
      return { success: false, deviceConnected: false, message: err?.message || 'Échec du lancement d’appel' };
    }
  }

  /**
   * Haptic Feedback using Vibration API
   */
  static vibrate(type: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' = 'light'): void {
    if (!('vibrate' in navigator)) return;
    try {
      switch (type) {
        case 'light':
          navigator.vibrate(20);
          break;
        case 'medium':
          navigator.vibrate(40);
          break;
        case 'heavy':
          navigator.vibrate([60, 30, 60]);
          break;
        case 'success':
          navigator.vibrate([30, 40, 50]);
          break;
        case 'warning':
          navigator.vibrate([60, 60, 60]);
          break;
        case 'error':
          navigator.vibrate([100, 50, 100, 50, 100]);
          break;
      }
    } catch {}
  }

  /**
   * Media Session Controls (Lock screen & notifications player)
   */
  static updateMediaSession(info: { title: string; artist?: string; album?: string; artworkUrl?: string }, onAction?: (action: string) => void): void {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: info.title,
        artist: info.artist || 'JARVIS Voice Engine',
        album: info.album || 'OpenJarvis Android Assistant',
        artwork: info.artworkUrl ? [{ src: info.artworkUrl, sizes: '512x512', type: 'image/png' }] : [],
      });

      if (onAction) {
        navigator.mediaSession.setActionHandler('play', () => onAction('play'));
        navigator.mediaSession.setActionHandler('pause', () => onAction('pause'));
        navigator.mediaSession.setActionHandler('previoustrack', () => onAction('prev'));
        navigator.mediaSession.setActionHandler('nexttrack', () => onAction('next'));
      }
    } catch {}
  }

  /**
   * Check Android companion APK & OS System Updates status
   */
  static async checkSystemUpdate(refresh = false): Promise<{
    deviceConnected?: boolean;
    status?: string;
    isUpdateAvailable: boolean;
    remoteSourceConfigured?: boolean;
    remoteCheckStatus?: string;
    currentVersion: string;
    latestVersion: string;
    securityPatch: string;
    statusText: string;
    downloadSizeMb?: number | null;
    companionApp?: any;
    operatingSystem?: any;
    error?: string;
  }> {
    this.vibrate('light');
    try {
      const response = await apiFetch(`/api/android/system-update/check${refresh ? '?refresh=1' : ''}`);
      if (response.ok) {
        return await response.json();
      }
      const err = await response.json().catch(() => ({}));
      return {
        deviceConnected: false,
        status: 'error',
        isUpdateAvailable: false,
        currentVersion: 'Inconnu',
        latestVersion: 'Indisponible',
        securityPatch: 'Non vérifiable',
        statusText: err.error || err.message || `Erreur serveur (${response.status}) lors de la vérification des mises à jour.`,
        downloadSizeMb: null,
        error: err.error || `HTTP ${response.status}`,
      };
    } catch (e: any) {
      return {
        deviceConnected: false,
        status: 'error',
        isUpdateAvailable: false,
        currentVersion: 'Hors ligne',
        latestVersion: 'Indisponible',
        securityPatch: 'Non vérifiable hors ligne',
        statusText: 'Impossible de joindre le service de vérification des mises à jour.',
        downloadSizeMb: null,
        error: e?.message || 'network_error',
      };
    }
  }

  /**
   * Trigger verified companion APK update prompt or open Android OS System Update Settings
   */
  static async launchSystemUpdateInstaller(
    target: 'companion_apk' | 'os_settings' = 'companion_apk',
  ): Promise<{ success: boolean; status?: string; message: string; executionStatus?: string; deviceConnected?: boolean }> {
    this.vibrate('medium');
    try {
      const response = await apiFetch('/api/android/system-update/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        status: data.status,
        executionStatus: data.executionStatus,
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Échec du déclenchement de la mise à jour.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Service de mise à jour inaccessible.',
      };
    }
  }

  /**
   * Capture Live Screen frame via Screen Capture / MediaProjection
   */
  static async captureLiveScreen(): Promise<{ success: boolean; base64Image?: string; message: string }> {
    this.vibrate('light');
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const track = stream.getVideoTracks()[0];
        const imageCapture = new (window as any).ImageCapture(track);
        const bitmap = await imageCapture.grabFrame();

        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(bitmap, 0, 0);
        track.stop();
        const base64 = canvas.toDataURL('image/jpeg', 0.85);

        return {
          success: true,
          base64Image: base64,
          message: 'Écran capturé avec succès par le protocole visuel JARVIS.',
        };
      }
      return {
        success: false,
        message: 'API de capture d’écran non disponible dans ce navigateur.',
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || 'Capture d’écran refusée ou annulée.',
      };
    }
  }

  /**
   * Inspect on-screen UI text nodes across active applications (Accessibility Service)
   */
  static async inspectScreenContent(): Promise<{ activePackage: string; activeAppTitle: string; screenText: string; error?: string }> {
    try {
      const response = await apiFetch('/api/android/screen/context');
      if (response.ok) {
        return await response.json();
      }
      return {
        activePackage: '',
        activeAppTitle: 'Contexte indisponible',
        screenText: `Impossible de lire le contexte d’écran (HTTP ${response.status}).`,
        error: `HTTP ${response.status}`,
      };
    } catch (err: any) {
      return {
        activePackage: '',
        activeAppTitle: 'Hors ligne',
        screenText: 'Service d’accessibilité Android inaccessible.',
        error: err?.message || 'network_error',
      };
    }
  }

  /**
   * Super Device Admin - Lock device screen immediately
   */
  static async lockDevice(): Promise<{ success: boolean; message: string; executionStatus?: string; deviceConnected?: boolean }> {
    this.vibrate('heavy');
    try {
      const response = await apiFetch('/api/android/admin/lock', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        executionStatus: data.executionStatus,
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Échec du verrouillage matériel.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Impossible de joindre le contrôleur de verrouillage.',
      };
    }
  }

  /**
   * Super Device Admin - Unlock device screen (requires explicit user confirmation/token)
   */
  static async unlockDevice(
    authorizationToken?: string,
    confirmed = false,
  ): Promise<{ success: boolean; requiresAuthorization?: boolean; authorization?: any; message: string; executionStatus?: string; deviceConnected?: boolean }> {
    this.vibrate('success');
    try {
      const response = await apiFetch('/api/android/admin/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorizationToken, confirmed }),
      });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        requiresAuthorization: Boolean(data.requiresAuthorization),
        authorization: data.authorization,
        executionStatus: data.executionStatus,
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Déverrouillage impossible.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Impossible de contacter le service de déverrouillage.',
      };
    }
  }

  /**
   * Toggle or open hidden Android system setting (e.g. Developer Options, USB Debugging)
   */
  static async toggleHiddenSetting(
    settingId: string,
    enabled?: boolean,
  ): Promise<{ success: boolean; message: string; intentAction?: string; deviceConnected?: boolean; executionStatus?: string }> {
    this.vibrate('light');
    try {
      const response = await apiFetch('/api/android/hidden-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settingId, ...(typeof enabled === 'boolean' ? { enabled } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        message: data.message || data.error || `Impossible de modifier le paramètre caché (${settingId}).`,
        intentAction: data.intentAction,
        deviceConnected: Boolean(data.deviceConnected),
        executionStatus: data.executionStatus,
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || `Impossible de modifier le paramètre caché (${settingId}).`,
      };
    }
  }

  /**
   * Super Device Admin - Execute full Factory Reset / Wipe Data (requires token or confirmed=true)
   */
  static async executeFactoryReset(
    authorizationToken?: string,
    confirmed = false,
  ): Promise<{ success: boolean; requiresAuthorization?: boolean; authorization?: any; message: string; executionStatus?: string; deviceConnected?: boolean }> {
    this.vibrate('error');
    try {
      const response = await apiFetch('/api/android/admin/factory-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorizationToken, confirmed }),
      });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        requiresAuthorization: Boolean(data.requiresAuthorization),
        authorization: data.authorization,
        executionStatus: data.executionStatus,
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Réinitialisation impossible sans terminal appairé.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Impossible de valider la réinitialisation d’usine sans connexion au contrôleur.',
      };
    }
  }

  /**
   * Open Android Default Voice Assistant Settings
   */
  static async openAssistantSettings(): Promise<{ success: boolean; intent?: string; message: string; deviceConnected?: boolean }> {
    this.vibrate('light');
    try {
      const response = await apiFetch('/api/android/assistant/settings', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        intent: data.intent,
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Ouverture des paramètres d’assistant impossible sans terminal appairé.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Impossible de contacter le pont Android.',
      };
    }
  }

  /**
   * Open Android App Permissions (Microphone) Settings
   */
  static async openMicrophoneSettings(): Promise<{ success: boolean; message: string; deviceConnected?: boolean }> {
    this.vibrate('light');
    try {
      const response = await apiFetch('/api/android/permissions/microphone', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Ouverture des permissions microphone impossible sans terminal appairé.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Impossible de contacter le pont Android.',
      };
    }
  }

  /**
   * Open Android Battery Optimization Settings (Unrestricted background)
   */
  static async openBatteryOptimizationSettings(): Promise<{ success: boolean; message: string; deviceConnected?: boolean }> {
    this.vibrate('light');
    try {
      const response = await apiFetch('/api/android/battery/optimization', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      return {
        success: Boolean(response.ok && data.success),
        deviceConnected: Boolean(data.deviceConnected),
        message: data.message || data.error || 'Ouverture d’optimisation batterie impossible sans terminal appairé.',
      };
    } catch (err: any) {
      return {
        success: false,
        deviceConnected: false,
        message: err?.message || 'Impossible de contacter le pont Android.',
      };
    }
  }

  /**
   * Synchronize voice state with Android Foreground Service
   */
  static async syncVoiceServiceState(state: string): Promise<void> {
    try {
      await apiFetch('/api/android/voice/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state }),
      });
    } catch {}
  }

  /**
   * Get battery status via Battery Status API or paired Android telemetry
   */
  static async getBatteryStatus(): Promise<{ level: number; charging: boolean; chargingTime?: number; available?: boolean }> {
    try {
      if ('getBattery' in navigator) {
        const batt: any = await (navigator as any).getBattery();
        return {
          level: Math.round(batt.level * 100),
          charging: batt.charging,
          chargingTime: batt.chargingTime,
          available: true,
        };
      }
      const res = await apiFetch('/api/android/device/status');
      if (res.ok) {
        const data = await res.json();
        const telemetryBattery = data.device?.telemetry?.batteryLevel;
        if (typeof telemetryBattery === 'number') {
          return {
            level: telemetryBattery,
            charging: Boolean(data.device?.telemetry?.charging),
            available: true,
          };
        }
      }
    } catch {}
    return {
      level: -1,
      charging: false,
      available: false,
    };
  }

  /**
   * Control flashlight on device via Torch constraint or Android bridge
   */
  static async toggleFlashlight(enabled: boolean): Promise<{ success: boolean; state: boolean; message?: string }> {
    this.vibrate('light');
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        const track = stream.getVideoTracks()[0];
        const capabilities: any = track.getCapabilities?.() || {};
        if (capabilities.torch) {
          await (track as any).applyConstraints({
            advanced: [{ torch: enabled }],
          });
          return { success: true, state: enabled };
        }
        track.stop();
      }
    } catch {}

    try {
      const res = await apiFetch('/api/android/hardware/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature: 'flashlight', state: enabled }),
      });
      const data = await res.json().catch(() => ({}));
      return {
        success: Boolean(res.ok && data.success),
        state: enabled,
        message: data.message || data.error || 'Aucun terminal Android appairé pour contrôler la lampe torche.',
      };
    } catch (err: any) {
      return { success: false, state: enabled, message: err?.message || 'Lampe torche indisponible.' };
    }
  }

  /**
   * Adjust multimedia volume via paired Android bridge
   */
  static async adjustVolume(direction: 'up' | 'down' | 'mute' | number): Promise<{ success: boolean; direction: string; message?: string }> {
    this.vibrate('light');
    const volume = typeof direction === 'number' ? direction : direction === 'mute' ? 0 : direction === 'up' ? 80 : 35;
    try {
      const res = await apiFetch('/api/android/hardware/volume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ volume }),
      });
      const data = await res.json().catch(() => ({}));
      return {
        success: Boolean(res.ok && data.success),
        direction: String(direction),
        message: data.message || data.error || 'Aucun terminal Android appairé pour régler le volume.',
      };
    } catch (err: any) {
      return { success: false, direction: String(direction), message: err?.message || 'Réglage du volume impossible.' };
    }
  }

  /**
   * Toggle Bluetooth state via paired Android bridge
   */
  static async setBluetooth(enabled: boolean): Promise<{ success: boolean; state: boolean; message?: string }> {
    this.vibrate('medium');
    try {
      const res = await apiFetch('/api/android/hardware/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature: 'bluetooth', state: enabled }),
      });
      const data = await res.json().catch(() => ({}));
      return {
        success: Boolean(res.ok && data.success),
        state: enabled,
        message: data.message || data.error || 'Aucun terminal Android appairé pour contrôler le Bluetooth.',
      };
    } catch (err: any) {
      return { success: false, state: enabled, message: err?.message || 'Bluetooth indisponible.' };
    }
  }

  /**
   * Schedule alarm / reminder via backend reminders endpoint
   */
  static async setAlarm(hour: number, minute: number, message?: string): Promise<{ success: boolean; time: string; message?: string }> {
    this.vibrate('success');
    const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    try {
      const res = await apiFetch('/v1/reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: message || `Alarme ${time}`, time }),
      });
      const data = await res.json().catch(() => ({}));
      return {
        success: Boolean(res.ok),
        time,
        message: data.message || (res.ok ? `Alarme enregistrée pour ${time}` : 'Échec de programmation d’alarme.'),
      };
    } catch (err: any) {
      return { success: false, time, message: err?.message || 'Service de rappels inaccessible.' };
    }
  }

  /**
   * Launch named application
   */
  static async launchApp(appName: string): Promise<{ success: boolean; message: string; executionStatus?: string; deviceConnected?: boolean }> {
    const res = await this.openApp(appName);
    return {
      success: res.success,
      message: res.message,
      executionStatus: res.executionStatus,
      deviceConnected: res.deviceConnected,
    };
  }
}

