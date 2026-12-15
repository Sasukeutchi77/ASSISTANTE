import { useState, useEffect } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Mic,
  Camera,
  Bell,
  MessageSquare,
  Users,
  Calendar,
  Phone,
  Mail,
  MapPin,
  Bluetooth,
  FolderLock,
  Layers,
  Eye,
  Monitor,
  Bot,
  Activity,
  CheckCircle2,
  AlertCircle,
  X,
  ExternalLink,
  RefreshCw,
  Info,
  Check,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import { AndroidBridge } from '../../lib/android-bridge';
import { AndroidPermissionType, AndroidPermissionAuditRecord } from '../../types';
import { apiFetch } from '../../lib/api';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export function JarvisPermissionCenterModal({ isOpen, onClose }: Props) {
  const [auditList, setAuditList] = useState<AndroidPermissionAuditRecord[]>([]);
  const [, setIsLoading] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'critical' | 'granted' | 'missing'>('all');
  const [, setLastScanTime] = useState<number>(Date.now());

  const fetchAuditData = async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch('/api/android/permissions/audit');
      if (res.ok) {
        const data = await res.json();
        setAuditList(data.audit || []);
      } else {
        // Fallback local check
        await refreshLocalPermissions();
      }
    } catch {
      await refreshLocalPermissions();
    } finally {
      setIsLoading(false);
    }
  };

  const refreshLocalPermissions = async () => {
    const types: AndroidPermissionType[] = [
      'microphone',
      'camera',
      'notifications',
      'notification_listener',
      'contacts',
      'calendar',
      'phone',
      'sms',
      'geolocation',
      'bluetooth',
      'storage',
      'overlay',
      'accessibility',
      'screen_capture',
      'assistant',
      'device_admin',
      'vibration',
    ];

    const fallbackAudit: AndroidPermissionAuditRecord[] = [];

    for (const t of types) {
      const status = await AndroidBridge.checkPermission(t);
      fallbackAudit.push({
        id: t,
        name: getPermissionTitle(t),
        category: getCategory(t),
        categoryLabel: getCategoryLabel(t),
        kind: getKind(t),
        kindLabel: getKindLabel(t),
        declaredManifest: true,
        targetApiMin: 1,
        isGranted: status === 'granted',
        status,
        whyNeeded: getWhyNeeded(t),
        officialIntentAction: getOfficialIntent(t),
        settingsResolutionPath: getResolutionPath(t),
        iconName: getIconName(t),
        isCritical: isPermissionCritical(t),
      });
    }

    setAuditList(fallbackAudit);
  };

  const handleScanDevice = async () => {
    setIsScanning(true);
    AndroidBridge.vibrate('medium');
    toast.info("Scan diagnostic complet de l'appareil en cours...");

    await fetchAuditData();
    setLastScanTime(Date.now());
    setIsScanning(false);
    AndroidBridge.vibrate('success');
    toast.success("Scan de l'appareil terminé.");
  };

  useEffect(() => {
    if (isOpen) {
      fetchAuditData();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleActivate = async (item: AndroidPermissionAuditRecord) => {
    AndroidBridge.vibrate('light');
    toast.info(`Ouverture de la procédure officielle pour : ${item.name}`);

    const res = await AndroidBridge.requestPermission(item.id);
    if (res.granted) {
      toast.success(`Autorisation accordée pour "${item.name}".`);
      AndroidBridge.vibrate('success');
    } else {
      toast.warning(`Autorisation en attente de configuration utilisateur dans les paramètres Android.`);
    }

    // Refresh after return
    await fetchAuditData();
  };

  const grantedCount = auditList.filter((p) => p.status === 'granted').length;
  const criticalCount = auditList.filter((p) => p.isCritical).length;
  const criticalGrantedCount = auditList.filter((p) => p.isCritical && p.status === 'granted').length;
  const isFullyReady = criticalGrantedCount === criticalCount;

  const filteredList = auditList.filter((item) => {
    if (selectedFilter === 'critical') return item.isCritical;
    if (selectedFilter === 'granted') return item.status === 'granted';
    if (selectedFilter === 'missing') return item.status !== 'granted';
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-5 border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-[var(--color-accent-subtle)] border border-[var(--color-border)] text-[var(--color-accent)]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--color-text)]">Centre des autorisations Android</h2>
                <span className="text-[10px] uppercase font-mono font-semibold tracking-wider px-2 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-accent)] border border-[var(--color-border)]">
                  Système
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Audit en temps réel des privilèges système et mécanismes d'activation officiels.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Global Readiness & Diagnostics Banner */}
        <div className="p-5 border-b border-[var(--color-border)] bg-[var(--color-surface)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className={`p-3 rounded-xl border flex items-center justify-center ${
              isFullyReady
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
            }`}>
              {isFullyReady ? <CheckCircle2 className="w-6 h-6" /> : <AlertCircle className="w-6 h-6" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-sm font-semibold tracking-tight ${
                  isFullyReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                }`}>
                  {isFullyReady ? 'Contrôle système opérationnel' : 'Autorisations partielles'}
                </span>
                <span className="text-xs text-[var(--color-text-secondary)] font-mono tabular-nums">
                  ({grantedCount}/{auditList.length} permissions accordées)
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                {isFullyReady
                  ? "Tous les privilèges critiques et services système sont opérationnels."
                  : `${criticalCount - criticalGrantedCount} autorisation(s) critique(s) manquante(s) pour exploiter le potentiel complet d'Android.`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full md:w-auto justify-end">
            <button
              onClick={handleScanDevice}
              disabled={isScanning}
              className="px-4 py-2 rounded-xl bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] font-semibold text-xs flex items-center gap-2 transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Scan en cours...' : 'Analyser l’appareil'}</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex items-center gap-2 px-5 py-3 border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-xs overflow-x-auto">
          <span className="text-[var(--color-text-secondary)] font-medium mr-1 text-[11px]">Filtrer :</span>
          {[
            { id: 'all', label: `Toutes (${auditList.length})` },
            { id: 'critical', label: `Critiques (${criticalCount})` },
            { id: 'missing', label: `Manquantes (${auditList.length - grantedCount})` },
            { id: 'granted', label: `Accordées (${grantedCount})` },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setSelectedFilter(f.id as any)}
              className={`px-3 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                selectedFilter === f.id
                  ? 'bg-[var(--color-accent-subtle)] text-[var(--color-accent)] border border-[var(--color-accent)]/35 font-semibold'
                  : 'bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] border border-[var(--color-border)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Permissions List */}
        <div className="p-5 overflow-y-auto space-y-2.5 flex-1">
          {filteredList.map((item) => {
            const isGranted = item.status === 'granted';
            return (
              <div
                key={item.id}
                className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 p-3.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] hover:border-[var(--color-accent)]/35 transition-colors"
              >
                <div className="flex items-start gap-3.5 max-w-2xl">
                  <div className={`p-2.5 rounded-xl border mt-0.5 shrink-0 ${
                    isGranted
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
                  }`}>
                    {renderIcon(item.id)}
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-xs font-semibold text-[var(--color-text)]">{item.name}</h4>
                      {item.isCritical && (
                        <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25">
                          Critique
                        </span>
                      )}
                      <span className="text-[10px] px-2 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)]">
                        {item.kindLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">{item.whyNeeded}</p>
                    <p className="text-[10px] text-[var(--color-text-tertiary)] font-mono">
                      Chemin système : {item.settingsResolutionPath}
                    </p>
                  </div>
                </div>

                {/* Status Badge & Action Button */}
                <div className="flex items-center gap-2.5 shrink-0 w-full md:w-auto justify-end">
                  <span className={`text-[11px] font-mono font-semibold px-2.5 py-1 rounded-lg border flex items-center gap-1.5 ${
                    isGranted
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25'
                  }`}>
                    {isGranted ? <Check className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                    <span>{isGranted ? 'Accordé' : 'Non accordé'}</span>
                  </span>

                  {!isGranted && (
                    <button
                      onClick={() => handleActivate(item)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] font-semibold text-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Activer</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer info */}
        <div className="p-4 border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] flex flex-col md:flex-row items-center justify-between text-xs text-[var(--color-text-secondary)] gap-2">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[var(--color-accent)] shrink-0" />
            <span>Aucune permission simulée : tous les statuts reflètent les contrôles réels de l'OS Android.</span>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-[var(--color-surface)] hover:bg-[var(--color-bg-primary)] border border-[var(--color-border)] text-[var(--color-text)] font-medium transition-colors cursor-pointer"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}

function renderIcon(id: AndroidPermissionType) {
  switch (id) {
    case 'microphone':
      return <Mic className="w-4 h-4" />;
    case 'camera':
      return <Camera className="w-4 h-4" />;
    case 'notifications':
      return <Bell className="w-4 h-4" />;
    case 'notification_listener':
      return <MessageSquare className="w-4 h-4" />;
    case 'contacts':
      return <Users className="w-4 h-4" />;
    case 'calendar':
      return <Calendar className="w-4 h-4" />;
    case 'phone':
      return <Phone className="w-4 h-4" />;
    case 'sms':
      return <Mail className="w-4 h-4" />;
    case 'geolocation':
      return <MapPin className="w-4 h-4" />;
    case 'bluetooth':
      return <Bluetooth className="w-4 h-4" />;
    case 'storage':
      return <FolderLock className="w-4 h-4" />;
    case 'overlay':
      return <Layers className="w-4 h-4" />;
    case 'accessibility':
      return <Eye className="w-4 h-4" />;
    case 'screen_capture':
      return <Monitor className="w-4 h-4" />;
    case 'assistant':
      return <Bot className="w-4 h-4" />;
    case 'device_admin':
      return <ShieldAlert className="w-4 h-4" />;
    case 'vibration':
      return <Activity className="w-4 h-4" />;
    default:
      return <Smartphone className="w-4 h-4" />;
  }
}

function getPermissionTitle(id: AndroidPermissionType): string {
  const map: Record<AndroidPermissionType, string> = {
    microphone: 'Microphone & Écoute Vocale',
    camera: 'Caméra & Analyse Multimodale',
    notifications: 'Notifications Système (POST_NOTIFICATIONS)',
    notification_listener: 'Écoute des Notifications (NotificationListener)',
    contacts: 'Contacts & Carnet d\'Adresses',
    calendar: 'Calendrier & Agenda',
    phone: 'Téléphone & Appels Vocaux',
    sms: 'SMS & Messagerie Directe',
    geolocation: 'Localisation GPS Précise',
    bluetooth: 'Bluetooth & Objets Connectés',
    storage: 'Stockage & Fichiers Multimédia',
    overlay: 'Affichage Flottant (SYSTEM_ALERT_WINDOW)',
    accessibility: 'Service d\'Accessibilité & Navigation UI',
    screen_capture: 'Capture d\'Écran Ponctuelle (MediaProjection)',
    assistant: 'Assistant Vocal par Défaut (Assist Role)',
    device_admin: 'Super Administrateur de l\'Appareil',
    vibration: 'Retour Haptique & Vibrations',
  };
  return map[id] || id;
}

function getCategory(id: AndroidPermissionType): 'core' | 'privacy' | 'system' | 'device_admin' {
  if (['microphone', 'camera', 'bluetooth', 'vibration'].includes(id)) return 'core';
  if (['notifications', 'notification_listener', 'contacts', 'calendar', 'phone', 'sms', 'geolocation', 'storage'].includes(id)) return 'privacy';
  if (id === 'device_admin') return 'device_admin';
  return 'system';
}

function getCategoryLabel(id: AndroidPermissionType): string {
  const cat = getCategory(id);
  if (cat === 'core') return 'Matériel & Audio Core';
  if (cat === 'privacy') return 'Données Personnelles & Communications';
  if (cat === 'device_admin') return 'Supervision & Sécurité Matérielle';
  return 'Accès Spécial Système';
}

function getKind(id: AndroidPermissionType): 'runtime' | 'special_access' | 'service_binding' | 'device_admin_policy' {
  if (['accessibility', 'notification_listener'].includes(id)) return 'service_binding';
  if (['overlay', 'screen_capture', 'assistant'].includes(id)) return 'special_access';
  if (id === 'device_admin') return 'device_admin_policy';
  return 'runtime';
}

function getKindLabel(id: AndroidPermissionType): string {
  const k = getKind(id);
  if (k === 'runtime') return 'Permission Runtime';
  if (k === 'service_binding') return 'Service Lié Déclaré';
  if (k === 'special_access') return 'Accès Spécial Paramètres';
  return 'Politique Administrateur';
}

function getWhyNeeded(id: AndroidPermissionType): string {
  const map: Record<AndroidPermissionType, string> = {
    microphone: "Écoute des commandes vocales 'Hey Jarvis', dictée continue et transcription audio en temps réel.",
    camera: "Analyse OCR de documents, vision par ordinateur et détection d'objets ou d'écrans.",
    notifications: "Alertes de rappels programmés et notifications de fin de tâches autonomes.",
    notification_listener: "Détection des messages WhatsApp, SMS, Telegram et préparation de réponses rapides.",
    contacts: "Recherche instantanée de correspondants pour les appels vocaux et l'envoi de messages.",
    calendar: "Synchronisation de l'agenda, détection des conflits d'horaires et planification vocale.",
    phone: "Lancement direct d'appels téléphoniques après confirmation utilisateur explicite.",
    sms: "Envoi et lecture de SMS directement depuis JARVIS.",
    geolocation: "Météo locale certifiée, calculs d'itinéraires et recherche de points d'intérêt à proximité.",
    bluetooth: "Détection et contrôle des équipements audio, montres et périphériques Bluetooth.",
    storage: "Lecture et indexation des documents et images sélectionnés pour la base de connaissances.",
    overlay: "Affichage de la bulle interactive JARVIS par-dessus les autres applications.",
    accessibility: "Compréhension contextuelle de l'application active et navigation assistée légale.",
    screen_capture: "Capture visuelle ponctuelle après consentement explicite pour l'analyse multimodale.",
    assistant: "Déclenchement direct par le bouton Home ou d'alimentation de l'appareil Android.",
    device_admin: "Verrouillage de sécurité, contrôle des mises à jour OTA et politiques matérielles.",
    vibration: "Retour haptique physique lors de la prise en compte des commandes vocales.",
  };
  return map[id] || '';
}

function getOfficialIntent(id: AndroidPermissionType): string | null {
  const map: Partial<Record<AndroidPermissionType, string>> = {
    notifications: 'android.settings.APP_NOTIFICATION_SETTINGS',
    notification_listener: 'android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS',
    bluetooth: 'android.settings.BLUETOOTH_SETTINGS',
    overlay: 'android.settings.action.MANAGE_OVERLAY_PERMISSION',
    accessibility: 'android.settings.ACCESSIBILITY_SETTINGS',
    assistant: 'android.settings.VOICE_INPUT_SETTINGS',
    device_admin: 'android.app.action.ADD_DEVICE_ADMIN',
  };
  return map[id] || null;
}

function getResolutionPath(id: AndroidPermissionType): string {
  const map: Record<AndroidPermissionType, string> = {
    microphone: "Demande runtime ActivityCompat.requestPermissions / Paramètres > Applications",
    camera: "Demande runtime ActivityCompat.requestPermissions / Paramètres > Applications",
    notifications: "Paramètres > Applications > J.A.R.V.I.S. > Notifications",
    notification_listener: "Paramètres > Sécurité et confidentialité > Accès spécial > Accès aux notifications",
    contacts: "Demande runtime ActivityCompat.requestPermissions",
    calendar: "Demande runtime ActivityCompat.requestPermissions",
    phone: "Demande runtime ActivityCompat.requestPermissions",
    sms: "Demande runtime ActivityCompat.requestPermissions",
    geolocation: "Demande runtime ActivityCompat.requestPermissions",
    bluetooth: "Paramètres > Bluetooth & Appareils connectés",
    storage: "Demande runtime PhotoPicker / READ_MEDIA_*",
    overlay: "Paramètres > Applications > Accès spécial > Afficher sur d'autres applications",
    accessibility: "Paramètres > Accessibilité > J.A.R.V.I.S. Core Accessibility Service",
    screen_capture: "MediaProjectionManager.createScreenCaptureIntent()",
    assistant: "Paramètres > Applications par défaut > Application d'assistance numérique",
    device_admin: "Paramètres > Sécurité et confidentialité > Administrateurs de l'appareil",
    vibration: "Accordée automatiquement par Android",
  };
  return map[id] || '';
}

function isPermissionCritical(id: AndroidPermissionType): boolean {
  return [
    'microphone',
    'camera',
    'notification_listener',
    'accessibility',
    'screen_capture',
    'assistant',
    'device_admin',
    'contacts',
    'phone',
    'sms',
    'overlay',
  ].includes(id);
}

function getIconName(id: AndroidPermissionType): string {
  return id;
}
