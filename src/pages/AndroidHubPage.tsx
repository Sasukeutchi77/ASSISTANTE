import { useState, useEffect } from 'react';
import { Link } from 'react-router';
import {
  Smartphone,
  Shield,
  ShieldCheck,
  Bell,
  Mic,
  Camera,
  MapPin,
  FolderLock,
  Activity,
  CheckCircle2,
  AlertCircle,
  Clock,
  Plus,
  Trash2,
  Volume2,
  Eye,
  Lock,
  DownloadCloud,
  RotateCcw,
  MessageSquare,
  Users,
  Calendar,
  Phone,
  Mail,
  Bluetooth,
  Layers,
  Monitor,
  Bot,
  ShieldAlert,
  Filter,
  Check,
  AlertTriangle,
  Unlock,
  Sliders,
} from 'lucide-react';
import { toast } from 'sonner';
import { AndroidBridge, ANDROID_PERMISSION_DEFINITIONS } from '../lib/android-bridge';
import { AndroidPermissionType, AndroidPermissionStatus, AndroidPermissionAuditRecord, ScheduledReminder, AndroidActionConfirmation } from '../types';
import { SecurityConfirmationModal } from '../components/Android/SecurityConfirmationModal';
import { JarvisDeviceAccess } from '../components/Android/JarvisDeviceAccess';
import {
  apiFetch,
  fetchHiddenAndroidSettings,
  toggleHiddenAndroidSetting,
  HiddenSettingItem,
} from '../lib/api';

export function AndroidHubPage() {
  const [activeTab, setActiveTab] = useState<'device_access' | 'status' | 'vision_screen' | 'system_update' | 'permissions' | 'reminders'>('device_access');
  const [permissionsAudit, setPermissionsAudit] = useState<AndroidPermissionAuditRecord[]>([]);
  const [permissionCategoryFilter, setPermissionCategoryFilter] = useState<'all' | 'core' | 'privacy' | 'system' | 'device_admin'>('all');
  const [permissionStatusFilter, setPermissionStatusFilter] = useState<'all' | 'granted' | 'missing'>('all');
  const [isLoadingAudit, setIsLoadingAudit] = useState(false);

  const [permissionsStatus, setPermissionsStatus] = useState<Record<AndroidPermissionType, AndroidPermissionStatus>>({
    microphone: 'granted',
    camera: 'granted',
    notifications: 'granted',
    notification_listener: 'granted',
    contacts: 'prompt',
    calendar: 'prompt',
    phone: 'prompt',
    sms: 'prompt',
    geolocation: 'granted',
    bluetooth: 'prompt',
    storage: 'granted',
    vibration: 'granted',
    overlay: 'prompt',
    accessibility: 'prompt',
    screen_capture: 'prompt',
    assistant: 'granted',
    device_admin: 'prompt',
  });

  const [systemUpdate, setSystemUpdate] = useState<any>(null);
  const [screenContext, setScreenContext] = useState<any>(null);
  const [isScanningScreen, setIsScanningScreen] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isApplyingUpdate, setIsApplyingUpdate] = useState(false);
  const [reminders, setReminders] = useState<ScheduledReminder[]>([]);
  const [newReminderTitle, setNewReminderTitle] = useState('');
  const [newReminderTime, setNewReminderTime] = useState('Demain 08:00');
  const [pendingConfirmation, setPendingConfirmation] = useState<AndroidActionConfirmation | null>(null);
  const [hiddenSettings, setHiddenSettings] = useState<HiddenSettingItem[]>([]);

  const refreshPermissions = async () => {
    setIsLoadingAudit(true);
    try {
      // 1. Fetch deep audit from backend
      const res = await apiFetch('/api/android/permissions/audit');
      if (res.ok) {
        const data = await res.json();
        if (data.audit && Array.isArray(data.audit)) {
          // Enrich with real-time browser/native checks
          const enriched: AndroidPermissionAuditRecord[] = [];
          const statusMap: Record<AndroidPermissionType, AndroidPermissionStatus> = { ...permissionsStatus };

          for (const item of data.audit) {
            const permId = item.id as AndroidPermissionType;
            const realStatus = await AndroidBridge.checkPermission(permId);
            const isGranted = realStatus === 'granted' || item.isGranted;
            statusMap[permId] = isGranted ? 'granted' : realStatus;
            enriched.push({
              ...item,
              status: isGranted ? 'granted' : realStatus,
              isGranted,
            });
          }

          setPermissionsAudit(enriched);
          setPermissionsStatus(statusMap);
          return;
        }
      }
    } catch {
      // Local fallback
    } finally {
      setIsLoadingAudit(false);
    }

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
    const results: any = {};
    for (const t of types) {
      results[t] = await AndroidBridge.checkPermission(t);
    }
    setPermissionsStatus(results);
  };

  const loadSystemUpdate = async () => {
    try {
      const res = await apiFetch('/api/android/system-update/check');
      if (res.ok) {
        const data = await res.json();
        setSystemUpdate(data);
      }
    } catch {}
  };

  const loadScreenContext = async () => {
    setIsScanningScreen(true);
    try {
      const res = await apiFetch('/api/android/screen/context');
      if (res.ok) {
        const data = await res.json();
        setScreenContext(data);
      }
    } catch {} finally {
      setIsScanningScreen(false);
    }
  };

  const handleExecuteScreenAgent = async (
    query: string,
    scenario?: 'settings' | 'error_dialog' | 'banking_revolut' | 'password_form' | 'real_display'
  ) => {
    setIsScanningScreen(true);
    AndroidBridge.vibrate('light');
    try {
      const res = await apiFetch('/api/android/screen/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, scenario }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const output = data.output || {};

      setScreenContext({
        reply: output.reply,
        spokenSummary: output.spokenSummary,
        nextSuggestions: output.nextSuggestions,
        blocked: output.structuredData?.blocked,
        screenText: output.reply,
        activeAppTitle:
          output.structuredData?.activeAppTitle ||
          (scenario === 'real_display' ? 'Écran Android Capturé' : 'Écran Android Simulé'),
        activePackage:
          output.structuredData?.activePackage ||
          (scenario === 'real_display' ? 'android.window.display' : 'com.android.settings'),
      });

      toast.success('Analyse du contexte d\'écran terminée.');
      AndroidBridge.vibrate('success');
    } catch (err: any) {
      toast.error('Erreur lors de l\'analyse d\'écran : ' + (err?.message || 'Échec'));
      AndroidBridge.vibrate('warning');
    } finally {
      setIsScanningScreen(false);
    }
  };

  const refreshReminders = async () => {
    try {
      const res = await apiFetch('/v1/reminders');
      if (res.ok) {
        const data = await res.json();
        setReminders(data.reminders || []);
      }
    } catch {}
  };

  const loadHiddenSettings = async () => {
    try {
      const data = await fetchHiddenAndroidSettings();
      if (data?.settings) setHiddenSettings(data.settings);
    } catch {}
  };

  useEffect(() => {
    refreshPermissions();
    loadSystemUpdate();
    loadScreenContext();
    refreshReminders();
    loadHiddenSettings();
  }, []);

  const handleRequestPermission = async (type: AndroidPermissionType) => {
    AndroidBridge.vibrate('light');
    const res = await AndroidBridge.requestPermission(type);
    if (res.granted) {
      toast.success(`Permission "${ANDROID_PERMISSION_DEFINITIONS[type].title}" autorisée.`);
      AndroidBridge.vibrate('success');
    } else {
      toast.error(`Permission non accordée : ${res.error || 'Refusée'}`);
      AndroidBridge.vibrate('warning');
    }
    await refreshPermissions();
  };

  const handleGrantFullAccess = async () => {
    AndroidBridge.vibrate('heavy');
    const types: AndroidPermissionType[] = [
      'accessibility',
      'screen_capture',
      'device_admin',
      'microphone',
      'camera',
      'notifications',
      'storage',
      'vibration',
      'geolocation',
    ];
    let grantedCount = 0;
    for (const t of types) {
      const r = await AndroidBridge.requestPermission(t);
      if (r.granted) grantedCount += 1;
    }
    await refreshPermissions();
    if (grantedCount === types.length) {
      toast.success('Autorisations d\'accès complet accordées avec succès.');
    } else if (grantedCount > 0) {
      toast.info(`${grantedCount}/${types.length} autorisations accordées. Les droits Android natifs nécessitent un téléphone appairé.`);
    } else {
      toast.error('Aucune autorisation accordée : un téléphone Android appairé ou une autorisation du navigateur est requise.');
    }
  };

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    AndroidBridge.vibrate('light');
    try {
      const res = await apiFetch('/api/android/system-update/check?refresh=1');
      if (res.ok) {
        const data = await res.json();
        setSystemUpdate(data);
        toast.success('Vérification des mises à jour Android terminée.');
      } else {
        toast.error('Impossible de vérifier les mises à jour Android.');
      }
    } catch {
      toast.error('Erreur lors de la vérification de mise à jour');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleApplyUpdate = async (target: 'companion_apk' | 'os_settings' = 'companion_apk') => {
    setIsApplyingUpdate(true);
    AndroidBridge.vibrate('medium');
    try {
      const res = await apiFetch('/api/android/system-update/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(data.message || 'Demande transmise au terminal Android.');
      } else {
        toast.error(data.message || data.error || 'Mise à jour impossible pour le moment.');
      }
    } catch {
      toast.error('Erreur lors de la demande de mise à jour');
    } finally {
      setIsApplyingUpdate(false);
    }
  };

  const handleLockPhone = async () => {
    AndroidBridge.vibrate('heavy');
    try {
      const res = await apiFetch('/api/android/admin/lock', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(data.message || 'Commande de verrouillage transmise au téléphone.');
      } else {
        toast.error(data.message || data.error || 'Aucun téléphone Android appairé pour exécuter le verrouillage.');
      }
    } catch {
      toast.error('Erreur lors du verrouillage');
    }
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReminderTitle.trim()) return;

    try {
      const res = await apiFetch('/v1/reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newReminderTitle.trim(), time: newReminderTime }),
      });
      if (res.ok) {
        toast.success(`Rappel "${newReminderTitle}" programmé`);
        AndroidBridge.vibrate('success');
        setNewReminderTitle('');
        refreshReminders();

        AndroidBridge.sendNotification('Rappel Programmé', {
          body: `${newReminderTitle} (${newReminderTime})`,
        });
      }
    } catch {
      toast.error('Erreur de programmation du rappel');
    }
  };

  const handleConfirmAction = async (act: AndroidActionConfirmation) => {
    try {
      if (act.actionType === 'factory_reset') {
        const res = await AndroidBridge.executeFactoryReset(undefined, true);
        if (res.success) {
          toast.success(res.message);
          AndroidBridge.vibrate('success');
        } else {
          toast.error(res.message);
          AndroidBridge.vibrate('warning');
        }
      } else if (act.actionType === 'unlock_device') {
        const res = await AndroidBridge.unlockDevice(undefined, true);
        if (res.success) {
          toast.success(res.message);
          AndroidBridge.vibrate('success');
        } else {
          toast.error(res.message);
          AndroidBridge.vibrate('warning');
        }
      } else {
        toast.success(`Action confirmée : ${act.title} exécutée.`);
        AndroidBridge.vibrate('success');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Erreur lors de l\'exécution confirmée.');
      AndroidBridge.vibrate('warning');
    } finally {
      setPendingConfirmation(null);
    }
  };

  const handleToggleHiddenSetting = async (item: HiddenSettingItem) => {
    try {
      const res = await toggleHiddenAndroidSetting(item.id, !item.enabled);
      setHiddenSettings((prev) => prev.map((s) => (s.id === item.id ? res.setting : s)));
      toast.success(res.message);
      AndroidBridge.vibrate('light');
    } catch (err: any) {
      toast.error(err?.message || 'Erreur lors de la mise à jour du paramètre.');
    }
  };

  const getPermissionIcon = (type: AndroidPermissionType) => {
    switch (type) {
      case 'accessibility':
        return <Eye className="w-5 h-5 text-cyan-400" />;
      case 'screen_capture':
        return <Monitor className="w-5 h-5 text-indigo-400" />;
      case 'notification_listener':
        return <MessageSquare className="w-5 h-5 text-cyan-400" />;
      case 'device_admin':
        return <ShieldAlert className="w-5 h-5 text-amber-400" />;
      case 'assistant':
        return <Bot className="w-5 h-5 text-cyan-300" />;
      case 'overlay':
        return <Layers className="w-5 h-5 text-cyan-400" />;
      case 'microphone':
        return <Mic className="w-5 h-5 text-cyan-400" />;
      case 'camera':
        return <Camera className="w-5 h-5 text-emerald-400" />;
      case 'notifications':
        return <Bell className="w-5 h-5 text-amber-400" />;
      case 'contacts':
        return <Users className="w-5 h-5 text-indigo-400" />;
      case 'calendar':
        return <Calendar className="w-5 h-5 text-blue-400" />;
      case 'phone':
        return <Phone className="w-5 h-5 text-emerald-400" />;
      case 'sms':
        return <Mail className="w-5 h-5 text-sky-400" />;
      case 'geolocation':
        return <MapPin className="w-5 h-5 text-rose-400" />;
      case 'bluetooth':
        return <Bluetooth className="w-5 h-5 text-blue-400" />;
      case 'storage':
        return <FolderLock className="w-5 h-5 text-purple-400" />;
      case 'vibration':
        return <Activity className="w-5 h-5 text-indigo-400" />;
      default:
        return <Smartphone className="w-5 h-5 text-cyan-400" />;
    }
  };

  return (
    <div
      className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      style={{ backgroundColor: 'var(--color-bg-primary)', color: 'var(--color-text)' }}
    >
      <div className="max-w-7xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Header */}
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            className="p-2.5 rounded-xl shrink-0"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-accent)',
            }}
          >
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
              Téléphone Android
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Commandes rapides, réglages avancés, écran, mises à jour et autorisations.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/communications"
            className="px-3.5 py-2 min-h-[42px] rounded-lg text-xs font-medium flex items-center gap-2 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: 'var(--color-accent-subtle)',
              color: 'var(--color-accent)',
              border: '1px solid var(--color-accent)',
            }}
          >
            <MessageSquare className="w-4 h-4" />
            Messages
          </Link>
          <button
            onClick={handleGrantFullAccess}
            className="px-3.5 py-2 min-h-[42px] rounded-lg text-xs font-medium flex items-center gap-2 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <ShieldCheck className="w-4 h-4" />
            Accès complet
          </button>
          <button
            onClick={handleLockPhone}
            className="px-3.5 py-2 min-h-[42px] rounded-lg text-rose-600 dark:text-rose-300 text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
            }}
            title="Verrouiller l'écran immédiatement"
          >
            <Lock className="w-4 h-4 text-rose-500" />
            Verrouiller
          </button>
          <button
            onClick={() =>
              setPendingConfirmation({
                id: `unlock_${Date.now()}`,
                actionType: 'unlock_device',
                title: 'Déverrouiller le téléphone',
                prompt: 'Autoriser l’assistant à déverrouiller le téléphone ?',
                targetDescription: 'Déverrouillage sécurisé Android',
                severity: 'high',
                timestamp: Date.now(),
              })
            }
            className="px-3.5 py-2 min-h-[42px] rounded-lg text-emerald-600 dark:text-emerald-300 text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
            }}
            title="Déverrouiller l'écran avec autorisation"
          >
            <Unlock className="w-4 h-4 text-emerald-500" />
            Déverrouiller
          </button>
          <button
            onClick={() =>
              setPendingConfirmation({
                id: `wipe_${Date.now()}`,
                actionType: 'factory_reset',
                title: 'Réinitialisation complète',
                prompt: 'Confirmez-vous la réinitialisation complète de l\'appareil ?',
                targetDescription: 'Réinitialisation d\'usine Android',
                severity: 'critical',
                timestamp: Date.now(),
              })
            }
            className="px-3.5 py-2 min-h-[42px] rounded-lg bg-rose-500/10 hover:bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/35 text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            title="Réinitialiser le téléphone après confirmation"
          >
            <RotateCcw className="w-4 h-4 text-rose-500" />
            Réinitialiser
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <button
          id="jarvis-tab-device-access"
          onClick={() => setActiveTab('device_access')}
          className="py-2.5 px-3 min-h-[42px] text-xs font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
          style={{
            borderColor: activeTab === 'device_access' ? 'var(--color-accent)' : 'transparent',
            color: activeTab === 'device_access' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
        >
          <Smartphone className="w-4 h-4" />
          Contrôle
        </button>
        <button
          onClick={() => setActiveTab('status')}
          className="py-2.5 px-3 min-h-[42px] text-xs font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
          style={{
            borderColor: activeTab === 'status' ? 'var(--color-accent)' : 'transparent',
            color: activeTab === 'status' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
        >
          <Sliders className="w-4 h-4" />
          Réglages avancés
        </button>
        <button
          onClick={() => setActiveTab('vision_screen')}
          className="py-2.5 px-3 min-h-[42px] text-xs font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
          style={{
            borderColor: activeTab === 'vision_screen' ? 'var(--color-accent)' : 'transparent',
            color: activeTab === 'vision_screen' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
        >
          <Eye className="w-4 h-4" />
          Écran
        </button>
        <button
          onClick={() => setActiveTab('system_update')}
          className="py-2.5 px-3 min-h-[42px] text-xs font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
          style={{
            borderColor: activeTab === 'system_update' ? 'var(--color-accent)' : 'transparent',
            color: activeTab === 'system_update' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
        >
          <DownloadCloud className="w-4 h-4" />
          Mises à jour
        </button>
        <button
          onClick={() => setActiveTab('permissions')}
          className="py-2.5 px-3 min-h-[42px] text-xs font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
          style={{
            borderColor: activeTab === 'permissions' ? 'var(--color-accent)' : 'transparent',
            color: activeTab === 'permissions' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
        >
          <ShieldCheck className="w-4 h-4" />
          Autorisations
        </button>
        <button
          onClick={() => setActiveTab('reminders')}
          className="py-2.5 px-3 min-h-[42px] text-xs font-medium border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
          style={{
            borderColor: activeTab === 'reminders' ? 'var(--color-accent)' : 'transparent',
            color: activeTab === 'reminders' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
        >
          <Clock className="w-4 h-4" />
          Rappels ({reminders.length})
        </button>
      </div>

      {/* Main Content */}
      <div className="space-y-6 min-w-0">
        {activeTab === 'device_access' && (
          <JarvisDeviceAccess />
        )}

        {/* HIDDEN SETTINGS TAB */}
        {activeTab === 'status' && (
          <div className="space-y-5">
            <div
              className="p-5 rounded-xl space-y-3"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                    <Sliders className="w-4 h-4 text-amber-500" />
                    Paramètres cachés & options développeur
                  </h4>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                    Activez ou désactivez rapidement les réglages système avancés du téléphone.
                  </p>
                </div>
                <span className="text-xs font-medium shrink-0 tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                  {hiddenSettings.filter((s) => s.enabled).length} / {hiddenSettings.length} actifs
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {hiddenSettings.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                        {item.name}
                      </div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                        {item.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleHiddenSetting(item)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
                        item.enabled
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/35'
                          : ''
                      }`}
                      style={
                        item.enabled
                          ? undefined
                          : {
                              backgroundColor: 'var(--color-surface)',
                              border: '1px solid var(--color-border)',
                              color: 'var(--color-text-secondary)',
                            }
                      }
                    >
                      {item.enabled ? 'Activé' : 'Activer'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* SCREEN CONTEXT TAB */}
        {activeTab === 'vision_screen' && (
          <div className="space-y-5">
            <div
              className="p-5 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-start gap-3">
                <div
                  className="p-2.5 rounded-lg shrink-0"
                  style={{
                    backgroundColor: 'var(--color-accent-subtle)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <Eye className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                    Analyse ponctuelle de l'écran
                  </h3>
                  <p className="text-xs max-w-2xl" style={{ color: 'var(--color-text-secondary)' }}>
                    Demandez à l'assistant d'expliquer ce qui s'affiche sur votre téléphone, avec protection automatique des mots de passe et applications bancaires.
                  </p>
                </div>
              </div>

              <button
                id="grant-screen-consent-btn"
                onClick={async () => {
                  AndroidBridge.vibrate('light');
                  const res = await AndroidBridge.requestPermission('screen_capture');
                  if (res.granted) {
                    toast.success('Autorisation de capture ponctuelle confirmée.');
                    AndroidBridge.vibrate('success');
                  } else {
                    toast.error(res.error || 'Autorisation de capture non accordée.');
                    AndroidBridge.vibrate('warning');
                  }
                  await refreshPermissions();
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
              >
                <Eye className="w-3.5 h-3.5" />
                Autoriser la lecture d'écran
              </button>
            </div>

            <div
              className="p-4 rounded-xl space-y-3"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <span className="text-xs font-semibold block" style={{ color: 'var(--color-text-secondary)' }}>
                Actions rapides
              </span>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  id="test-cmd-explain-screen"
                  onClick={() => handleExecuteScreenAgent('Explique-moi cet écran.', 'settings')}
                  disabled={isScanningScreen}
                  className="p-3 rounded-lg text-left transition-colors group cursor-pointer"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <div className="flex items-center justify-between text-indigo-600 dark:text-indigo-400 font-semibold text-xs mb-1">
                    <span>1. Explication d'écran</span>
                    <Eye className="w-3.5 h-3.5 opacity-75" />
                  </div>
                  <p className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                    « Explique-moi cet écran. »
                  </p>
                  <span className="text-[11px] mt-1 block" style={{ color: 'var(--color-text-tertiary)' }}>
                    Analyse les composants et l'état de l'application
                  </span>
                </button>

                <button
                  id="test-cmd-guidance-screen"
                  onClick={() => handleExecuteScreenAgent('Que dois-je faire ici ?', 'settings')}
                  disabled={isScanningScreen}
                  className="p-3 rounded-lg text-left transition-colors group cursor-pointer"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <div
                    className="flex items-center justify-between font-semibold text-xs mb-1"
                    style={{ color: 'var(--color-accent)' }}
                  >
                    <span>2. Guidage d'interface</span>
                    <Bot className="w-3.5 h-3.5 opacity-75" />
                  </div>
                  <p className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                    « Que dois-je faire ici ? »
                  </p>
                  <span className="text-[11px] mt-1 block" style={{ color: 'var(--color-text-tertiary)' }}>
                    Recommande l'action prioritaire étape par étape
                  </span>
                </button>

                <button
                  id="test-cmd-error-screen"
                  onClick={() => handleExecuteScreenAgent('Pourquoi cette erreur apparaît ?', 'error_dialog')}
                  disabled={isScanningScreen}
                  className="p-3 rounded-lg text-left transition-colors group cursor-pointer"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 font-semibold text-xs mb-1">
                    <span>3. Diagnostic d'erreur</span>
                    <AlertCircle className="w-3.5 h-3.5 opacity-75" />
                  </div>
                  <p className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                    « Pourquoi cette erreur apparaît ? »
                  </p>
                  <span className="text-[11px] mt-1 block" style={{ color: 'var(--color-text-tertiary)' }}>
                    Identifie la cause et les démarches de résolution
                  </span>
                </button>
              </div>
            </div>

            {/* Live Capture & Latest Analysis */}
            <div
              className="p-5 rounded-xl space-y-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                    <Shield className="w-4 h-4 text-emerald-500" />
                    Capture d'écran à la demande
                  </h4>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                    Lancez une analyse immédiate de ce qui est affiché sur l'appareil.
                  </p>
                </div>
                <button
                  id="btn-live-screen-capture"
                  onClick={() => handleExecuteScreenAgent('Analyse mon écran actuel.', 'real_display')}
                  disabled={isScanningScreen}
                  className="px-4 py-2 rounded-lg text-xs font-medium flex items-center gap-2 transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  <RotateCcw className={`w-4 h-4 ${isScanningScreen ? 'animate-spin' : ''}`} />
                  Analyser mon écran
                </button>
              </div>

              {/* Latest Analysis Output */}
              {screenContext && (
                <div className="space-y-4 pt-3" style={{ borderTop: '1px solid var(--color-border)' }}>
                  <div className="flex items-center justify-between">
                    <span
                      className="text-xs font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      Résultat de l'analyse contextuelle
                    </span>
                    <span
                      className={`text-[11px] font-medium px-2.5 py-0.5 rounded-md border ${
                        screenContext.blocked
                          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                      }`}
                    >
                      {screenContext.blocked ? 'Bloqué par sécurité' : 'Analyse complète'}
                    </span>
                  </div>

                  {/* Reply text */}
                  <div
                    className="p-4 rounded-lg text-xs space-y-3 leading-relaxed whitespace-pre-wrap font-sans"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    {screenContext.reply || screenContext.screenText}
                  </div>

                  {/* Vocal output player */}
                  {screenContext.spokenSummary && (
                    <div
                      className="p-3.5 rounded-lg flex items-center justify-between gap-3"
                      style={{
                        backgroundColor: 'var(--color-accent-subtle)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <div
                        className="flex items-center gap-2.5 text-xs font-medium"
                        style={{ color: 'var(--color-text)' }}
                      >
                        <Volume2 className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                        <span>{screenContext.spokenSummary}</span>
                      </div>
                      <button
                        onClick={() => {
                          if ('speechSynthesis' in window) {
                            const u = new SpeechSynthesisUtterance(screenContext.spokenSummary);
                            u.lang = 'fr-FR';
                            window.speechSynthesis.speak(u);
                          }
                        }}
                        className="px-3 py-1 rounded-md text-[11px] font-medium transition-opacity hover:opacity-90 shrink-0 cursor-pointer"
                        style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                      >
                        Écouter
                      </button>
                    </div>
                  )}

                  {/* Next Suggestions */}
                  {screenContext.nextSuggestions && screenContext.nextSuggestions.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-medium" style={{ color: 'var(--color-text-secondary)' }}>
                        Suggestions d'actions :
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {screenContext.nextSuggestions.map((sug: string, idx: number) => (
                          <button
                            key={idx}
                            onClick={() => handleExecuteScreenAgent(sug, 'settings')}
                            className="px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer"
                            style={{
                              backgroundColor: 'var(--color-bg-secondary)',
                              border: '1px solid var(--color-border)',
                              color: 'var(--color-text)',
                            }}
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* SYSTEM UPDATE (OTA) TAB */}
        {activeTab === 'system_update' && (
          <div className="space-y-5">
            <div
              className="p-5 rounded-xl space-y-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4"
                style={{ borderBottom: '1px solid var(--color-border)' }}
              >
                <div>
                  <h3 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                    <DownloadCloud className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
                    Vérification des mises à jour Android &amp; Compagnon
                  </h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                    Contrôle distinct de l'APK compagnon (manifest distant signé SHA-256) et de l'état réel de l'OS Android.
                  </p>
                </div>
                <button
                  onClick={handleCheckUpdate}
                  disabled={isCheckingUpdate}
                  className="px-4 py-2 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text)',
                  }}
                >
                  <RotateCcw className={`w-4 h-4 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                  Vérifier maintenant
                </button>
              </div>

              {systemUpdate && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div
                      className="p-4 rounded-lg space-y-1"
                      style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                    >
                      <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                        Terminal &amp; Application Compagnon installée
                      </span>
                      <p className="font-semibold" style={{ color: 'var(--color-text)' }}>
                        {systemUpdate.currentVersion}
                      </p>
                      <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                        Correctif sécurité OS : {systemUpdate.operatingSystem?.securityPatchLevel || systemUpdate.securityPatch}
                      </p>
                    </div>
                    <div
                      className="p-4 rounded-lg space-y-1"
                      style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                    >
                      <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                        Dernière release compagnon distante
                      </span>
                      <p className="font-semibold" style={{ color: 'var(--color-accent)' }}>
                        {systemUpdate.latestVersion}
                      </p>
                      <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                        {systemUpdate.companionApp?.integrityVerified
                          ? `Signature & SHA-256 vérifiés${systemUpdate.downloadSizeMb != null ? ` (${systemUpdate.downloadSizeMb} Mo)` : ''}`
                          : systemUpdate.remoteSourceConfigured === false
                            ? 'Source distante non configurée'
                            : 'Intégrité distante non vérifiée'}
                      </p>
                    </div>
                  </div>

                  <div
                    className="p-4 rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                    style={{
                      backgroundColor: 'var(--color-accent-subtle)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <div className="text-xs space-y-1">
                      <span className="font-semibold" style={{ color: 'var(--color-accent)' }}>
                        {systemUpdate.statusText}
                      </span>
                      {systemUpdate.companionApp?.releaseNotes && (
                        <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                          Notes de version : {systemUpdate.companionApp.releaseNotes}
                        </p>
                      )}
                      <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                        OS Android : {systemUpdate.operatingSystem?.note || 'Géré exclusivement via les paramètres système Android.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      {systemUpdate.isUpdateAvailable && (
                        <button
                          onClick={() => handleApplyUpdate('companion_apk')}
                          disabled={isApplyingUpdate}
                          className="px-4 py-2 rounded-lg text-xs font-medium transition-opacity hover:opacity-90 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                          style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                        >
                          <DownloadCloud className="w-4 h-4" />
                          {isApplyingUpdate ? 'Envoi...' : 'Mettre à jour l’APK'}
                        </button>
                      )}
                      <button
                        onClick={() => handleApplyUpdate('os_settings')}
                        disabled={isApplyingUpdate || !systemUpdate.deviceConnected}
                        className="px-4 py-2 rounded-lg text-xs font-medium transition-opacity hover:opacity-90 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--color-bg-secondary)',
                          border: '1px solid var(--color-border)',
                          color: 'var(--color-text)',
                        }}
                      >
                        Paramètres MAJ OS
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* PERMISSIONS TAB */}
        {activeTab === 'permissions' && (
          <div className="space-y-6">
            <div
              className="p-5 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-start gap-3">
                <div
                  className="p-2.5 rounded-lg shrink-0"
                  style={{
                    backgroundColor: 'var(--color-accent-subtle)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                    Autorisations du téléphone
                  </h3>
                  <p className="text-xs max-w-2xl" style={{ color: 'var(--color-text-secondary)' }}>
                    Vérifiez et activez les autorisations nécessaires pour passer des appels, lire vos messages ou contrôler le téléphone.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-stretch md:self-auto justify-end">
                <button
                  onClick={refreshPermissions}
                  disabled={isLoadingAudit}
                  className="px-3.5 py-2 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text)',
                  }}
                  title="Actualiser"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isLoadingAudit ? 'animate-spin' : ''}`} />
                  Actualiser
                </button>
                <button
                  onClick={handleGrantFullAccess}
                  className="px-4 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  <ShieldCheck className="w-4 h-4" />
                  Tout autoriser
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div
                className="p-4 rounded-xl space-y-1"
                style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              >
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">Accordées</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {permissionsAudit.length > 0
                      ? permissionsAudit.filter((p) => p.isGranted).length
                      : Object.values(permissionsStatus).filter((s) => s === 'granted').length}
                  </span>
                  <span className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                    actives
                  </span>
                </div>
              </div>

              <div
                className="p-4 rounded-xl space-y-1"
                style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              >
                <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">À configurer</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    {permissionsAudit.length > 0
                      ? permissionsAudit.filter((p) => !p.isGranted).length
                      : Object.values(permissionsStatus).filter((s) => s !== 'granted').length}
                  </span>
                  <span className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                    en attente
                  </span>
                </div>
              </div>
            </div>

            {/* Filters Bar */}
            <div
              className="p-3 rounded-xl flex flex-wrap items-center justify-between gap-2.5"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <Filter className="w-3.5 h-3.5 mr-1 shrink-0" style={{ color: 'var(--color-text-tertiary)' }} />
                <span className="text-xs font-medium mr-1" style={{ color: 'var(--color-text-secondary)' }}>
                  Catégorie :
                </span>
                {[
                  { id: 'all', label: 'Toutes (17)' },
                  { id: 'core', label: 'Matériel' },
                  { id: 'privacy', label: 'Données privées' },
                  { id: 'system', label: 'Système' },
                  { id: 'device_admin', label: 'Administration' },
                ].map((cat) => {
                  const active = permissionCategoryFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      onClick={() => setPermissionCategoryFilter(cat.id as any)}
                      className="px-3 py-1.5 min-h-[36px] rounded-md text-xs font-medium transition-colors cursor-pointer"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--color-accent-subtle)',
                              color: 'var(--color-accent)',
                              border: '1px solid var(--color-accent)',
                            }
                          : {
                              backgroundColor: 'var(--color-bg-secondary)',
                              color: 'var(--color-text-secondary)',
                              border: '1px solid var(--color-border)',
                            }
                      }
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setPermissionStatusFilter(permissionStatusFilter === 'missing' ? 'all' : 'missing')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                    permissionStatusFilter === 'missing'
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/40'
                      : ''
                  }`}
                  style={
                    permissionStatusFilter === 'missing'
                      ? undefined
                      : {
                          backgroundColor: 'var(--color-bg-secondary)',
                          color: 'var(--color-text-secondary)',
                          border: '1px solid var(--color-border)',
                        }
                  }
                >
                  <AlertTriangle className="w-3 h-3 text-amber-500" />
                  {permissionStatusFilter === 'missing' ? 'Afficher tout' : 'Non accordées seulement'}
                </button>
              </div>
            </div>

            {/* Comprehensive Permissions Table / Card Grid */}
            <div className="space-y-3">
              {(permissionsAudit.length > 0
                ? permissionsAudit
                : (Object.keys(ANDROID_PERMISSION_DEFINITIONS) as AndroidPermissionType[]).map((type) => {
                    const def = ANDROID_PERMISSION_DEFINITIONS[type];
                    const status = permissionsStatus[type];
                    return {
                      id: type,
                      name: def.title,
                      category: (['microphone', 'camera', 'bluetooth', 'vibration'].includes(type)
                        ? 'core'
                        : ['contacts', 'calendar', 'phone', 'sms', 'geolocation', 'storage', 'notifications', 'notification_listener'].includes(type)
                        ? 'privacy'
                        : type === 'device_admin'
                        ? 'device_admin'
                        : 'system') as any,
                      categoryLabel: '',
                      kind: 'runtime' as any,
                      kindLabel: 'Autorisation Android',
                      declaredManifest: true,
                      targetApiMin: 1,
                      isGranted: status === 'granted',
                      status,
                      whyNeeded: def.rationale,
                      settingsResolutionPath: "Paramètres de l'application",
                      iconName: def.iconName,
                      isCritical: def.isCritical,
                    };
                  })
              )
                .filter((p) => {
                  if (permissionCategoryFilter !== 'all' && p.category !== permissionCategoryFilter) return false;
                  if (permissionStatusFilter === 'missing' && p.isGranted) return false;
                  return true;
                })
                .map((record) => {
                  const isGranted = record.isGranted;
                  const isDenied = record.status === 'denied';

                  return (
                    <div
                      key={record.id}
                      className="p-5 rounded-xl transition-colors"
                      style={{
                        backgroundColor: 'var(--color-surface)',
                        border: !isGranted && record.isCritical
                          ? '1px solid rgba(245, 158, 11, 0.45)'
                          : '1px solid var(--color-border)',
                      }}
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="flex items-start gap-4 min-w-0 flex-1">
                          <div
                            className={`p-3 rounded-lg border shrink-0 ${
                              !isGranted && record.isCritical
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-500'
                                : ''
                            }`}
                            style={
                              !isGranted && record.isCritical
                                ? undefined
                                : {
                                    backgroundColor: 'var(--color-bg-secondary)',
                                    borderColor: 'var(--color-border)',
                                  }
                            }
                          >
                            {getPermissionIcon(record.id)}
                          </div>

                          <div className="space-y-1.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                                {record.name}
                              </h4>

                              {isGranted ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/25">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Accordée
                                </span>
                              ) : isDenied ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded-md border border-rose-500/25">
                                  <AlertCircle className="w-3 h-3" />
                                  Refusée
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/25">
                                  <AlertCircle className="w-3 h-3" />
                                  Non accordée
                                </span>
                              )}

                              {record.isCritical && !isGranted && (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                                  Recommandée
                                </span>
                              )}
                            </div>

                            <p className="text-xs leading-relaxed font-normal" style={{ color: 'var(--color-text-secondary)' }}>
                              {record.whyNeeded}
                            </p>
                          </div>
                        </div>

                        <div className="lg:shrink-0 flex items-center gap-2 self-stretch lg:self-auto justify-end">
                          <button
                            id={`perm-btn-${record.id}`}
                            onClick={() => handleRequestPermission(record.id)}
                            className="w-full lg:w-auto px-4 py-2.5 min-h-[42px] rounded-lg text-xs font-medium transition-opacity hover:opacity-90 cursor-pointer flex items-center justify-center gap-2"
                            style={
                              isGranted
                                ? {
                                    backgroundColor: 'var(--color-bg-secondary)',
                                    border: '1px solid var(--color-border)',
                                    color: 'var(--color-text)',
                                  }
                                : {
                                    backgroundColor: 'var(--color-accent)',
                                    color: 'var(--color-on-accent)',
                                  }
                            }
                          >
                            {isGranted ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                Vérifier
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Autoriser
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* REMINDERS TAB */}
        {activeTab === 'reminders' && (
          <div className="space-y-6">
            <form
              onSubmit={handleAddReminder}
              className="p-5 rounded-xl space-y-3"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <h4 className="text-xs font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                <Plus className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
                Programmer un nouveau rappel vocal ou système Android
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  placeholder="Ex: Point d'avancement des protocoles, Audit système..."
                  value={newReminderTitle}
                  onChange={(e) => setNewReminderTitle(e.target.value)}
                  className="sm:col-span-2 rounded-lg px-3.5 py-2.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
                <input
                  type="text"
                  placeholder="Ex: Demain 08:00"
                  value={newReminderTime}
                  onChange={(e) => setNewReminderTime(e.target.value)}
                  className="rounded-lg px-3.5 py-2.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg text-xs font-medium transition-opacity hover:opacity-90 flex items-center justify-center gap-2 cursor-pointer"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
              >
                <Clock className="w-4 h-4" />
                Enregistrer le rappel
              </button>
            </form>

            <div className="space-y-3">
              <h4 className="text-xs font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                Rappels actifs ({reminders.length})
              </h4>
              {reminders.length === 0 ? (
                <p className="text-xs italic py-6 text-center" style={{ color: 'var(--color-text-tertiary)' }}>
                  Aucun rappel programmé.
                </p>
              ) : (
                reminders.map((rem) => (
                  <div
                    key={rem.id}
                    className="p-4 rounded-xl flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="p-2.5 rounded-lg shrink-0"
                        style={{ backgroundColor: 'var(--color-accent-subtle)', color: 'var(--color-accent)' }}
                      >
                        <Clock className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h5 className="text-xs font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                          {rem.title}
                        </h5>
                        <p className="text-[11px] font-mono mt-0.5" style={{ color: 'var(--color-accent)' }}>
                          {rem.time}
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        setPendingConfirmation({
                          id: `del-rem-${rem.id}`,
                          actionType: 'dismiss_reminder',
                          title: 'Supprimer ce rappel ?',
                          prompt: `Voulez-vous vraiment supprimer le rappel "${rem.title}" ?`,
                          targetDescription: `Rappel Android #${rem.id} : "${rem.title}"`,
                          severity: 'medium',
                          timestamp: Date.now(),
                          payload: { reminderId: rem.id },
                        });
                      }}
                      className="p-2 hover:text-rose-500 rounded-lg transition-colors cursor-pointer"
                      style={{ color: 'var(--color-text-tertiary)' }}
                      title="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Security Confirmation Modal */}
      <SecurityConfirmationModal
        confirmation={pendingConfirmation}
        onConfirm={handleConfirmAction}
        onCancel={() => setPendingConfirmation(null)}
      />
      </div>
    </div>
  );
}
