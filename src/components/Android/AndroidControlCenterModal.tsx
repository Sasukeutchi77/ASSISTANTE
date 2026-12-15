import { useState, useEffect } from 'react';
import {
  Smartphone,
  ShieldCheck,
  Bell,
  Mic,
  Camera,
  MapPin,
  FolderLock,
  Activity,
  Clock,
  X,
  Eye,
  Lock,
  DownloadCloud,
  Zap,
  MessageSquare,
  Send,
  ShieldAlert,
  Unlock,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import { toast } from 'sonner';
import { AndroidBridge, ANDROID_PERMISSION_DEFINITIONS } from '../../lib/android-bridge';
import { AndroidPermissionType, AndroidPermissionStatus, ScheduledReminder } from '../../types';
import {
  apiFetch,
  fetchHiddenAndroidSettings,
  toggleHiddenAndroidSetting,
  HiddenSettingItem,
} from '../../lib/api';
import { ConversationManager } from '../../lib/communication/conversation-manager';
import { IncomingMessage, CommunicationSource } from '../../lib/communication/types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onOpenConfirmation?: (action: any) => void;
}

export function AndroidControlCenterModal({ isOpen, onClose, onOpenConfirmation }: Props) {
  const [activeTab, setActiveTab] = useState<'super_admin' | 'communications' | 'permissions' | 'reminders'>('super_admin');
  const [commMessages, setCommMessages] = useState<IncomingMessage[]>([]);
  const [selectedSource, setSelectedSource] = useState<CommunicationSource | 'all'>('all');
  const [privateMode, setPrivateMode] = useState(false);
  const [hiddenSettings, setHiddenSettings] = useState<HiddenSettingItem[]>([]);
  const [permissionsStatus, setPermissionsStatus] = useState<Partial<Record<AndroidPermissionType, AndroidPermissionStatus>>>({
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
    accessibility: 'granted',
    screen_capture: 'granted',
    assistant: 'granted',
    device_admin: 'granted',
  });

  const [reminders, setReminders] = useState<ScheduledReminder[]>([]);
  const [newReminderTitle, setNewReminderTitle] = useState('');
  const [newReminderTime, setNewReminderTime] = useState('Demain 08:00');

  const refreshPermissions = async () => {
    const types: AndroidPermissionType[] = [
      'accessibility',
      'notification_listener',
      'screen_capture',
      'device_admin',
      'microphone',
      'camera',
      'notifications',
      'geolocation',
      'storage',
      'vibration',
    ];
    const results: any = {};
    for (const t of types) {
      results[t] = await AndroidBridge.checkPermission(t);
    }
    setPermissionsStatus(results);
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

  const refreshCommunications = () => {
    const list = ConversationManager.getInstance().getAllMessages(
      selectedSource === 'all' ? undefined : { source: selectedSource }
    );
    setCommMessages(list);
  };

  const refreshHiddenSettings = async () => {
    try {
      const data = await fetchHiddenAndroidSettings();
      if (data?.settings) setHiddenSettings(data.settings);
    } catch {}
  };

  useEffect(() => {
    if (isOpen) {
      refreshPermissions();
      refreshReminders();
      refreshCommunications();
      refreshHiddenSettings();
    }
  }, [isOpen, selectedSource]);

  if (!isOpen) return null;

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
      toast.success('Accès complet accordé à J.A.R.V.I.S.');
    } else if (grantedCount > 0) {
      toast.info(`${grantedCount}/${types.length} autorisations accordées. Les droits natifs nécessitent un terminal Android appairé.`);
    } else {
      toast.error('Aucune nouvelle autorisation accordée (terminal Android appairé requis).');
    }
  };

  const handleLockPhone = async () => {
    AndroidBridge.vibrate('heavy');
    const res = await AndroidBridge.lockDevice();
    if (res.success) {
      toast.success(res.message);
    } else {
      toast.error(res.message || 'Impossible de verrouiller sans terminal Android connecté.');
    }
  };

  const handleUnlockPhone = async () => {
    AndroidBridge.vibrate('medium');
    if (onOpenConfirmation) {
      onOpenConfirmation({
        id: `unlock_${Date.now()}`,
        actionType: 'unlock_device',
        title: 'Déverrouiller le Téléphone',
        prompt: 'Autoriser JARVIS à déverrouiller l\'écran de votre téléphone ?',
        targetDescription: 'Keyguard / Service d\'accessibilité Android',
        severity: 'high',
        timestamp: Date.now(),
      });
      return;
    }
    try {
      const res = await AndroidBridge.unlockDevice(undefined, true);
      if (res.success) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (e: any) {
      toast.error(e?.message || 'Erreur lors du déverrouillage');
    }
  };

  const handleFactoryResetRequest = () => {
    AndroidBridge.vibrate('warning');
    if (onOpenConfirmation) {
      onOpenConfirmation({
        id: `wipe_${Date.now()}`,
        actionType: 'factory_reset',
        title: 'Réinitialisation d\'Usine Complète',
        prompt: 'Confirmez-vous la réinitialisation complète du téléphone via DevicePolicyManager ?',
        targetDescription: 'Effacement complet (Wipe Data / Factory Reset)',
        severity: 'critical',
        timestamp: Date.now(),
      });
    } else {
      toast.info('Ouvrez le Hub Android ou demandez « Réinitialise mon téléphone » à JARVIS pour confirmer.');
    }
  };

  const handleToggleHiddenSetting = async (item: HiddenSettingItem) => {
    try {
      const next = !item.enabled;
      const res = await toggleHiddenAndroidSetting(item.id, next);
      setHiddenSettings((prev) => prev.map((s) => (s.id === item.id ? res.setting : s)));
      toast.success(res.message);
      AndroidBridge.vibrate('light');
    } catch (e: any) {
      toast.error(e?.message || 'Erreur lors de la modification du paramètre');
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
      }
    } catch {
      toast.error('Erreur de programmation du rappel');
    }
  };

  const getPermissionIcon = (type: AndroidPermissionType) => {
    switch (type) {
      case 'accessibility':
      case 'screen_capture':
        return <Eye className="w-4 h-4 text-cyan-400" />;
      case 'device_admin':
        return <ShieldCheck className="w-4 h-4 text-amber-400" />;
      case 'microphone':
        return <Mic className="w-4 h-4 text-cyan-400" />;
      case 'camera':
        return <Camera className="w-4 h-4 text-emerald-400" />;
      case 'notifications':
        return <Bell className="w-4 h-4 text-amber-400" />;
      case 'geolocation':
        return <MapPin className="w-4 h-4 text-rose-400" />;
      case 'storage':
        return <FolderLock className="w-4 h-4 text-purple-400" />;
      case 'vibration':
        return <Activity className="w-4 h-4 text-indigo-400" />;
      default:
        return <Smartphone className="w-4 h-4 text-cyan-400" />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-[var(--color-accent-subtle)] border border-[var(--color-border)] text-[var(--color-accent)]">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-[var(--color-text)] text-sm">Centre de contrôle Android</h3>
                <span className="text-[10px] uppercase font-semibold tracking-wider px-2 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-accent)] border border-[var(--color-border)]">
                  Supervision
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-text-secondary)]">Supervision système, autorisations et synchronisation hybride.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-[var(--color-border)] px-5 pt-2.5 gap-2 overflow-x-auto bg-[var(--color-surface)]">
          <button
            onClick={() => setActiveTab('super_admin')}
            className={`py-2 px-3.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              activeTab === 'super_admin' ? 'border-[var(--color-accent)] text-[var(--color-accent)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Superviseur Matériel
          </button>
          <button
            onClick={() => setActiveTab('communications')}
            className={`py-2 px-3.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer tabular-nums ${
              activeTab === 'communications' ? 'border-[var(--color-accent)] text-[var(--color-accent)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Communications ({commMessages.filter((m) => !m.isRead).length})
          </button>
          <button
            onClick={() => setActiveTab('permissions')}
            className={`py-2 px-3.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              activeTab === 'permissions' ? 'border-[var(--color-accent)] text-[var(--color-accent)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            Autorisations
          </button>
          <button
            onClick={() => setActiveTab('reminders')}
            className={`py-2 px-3.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap cursor-pointer tabular-nums ${
              activeTab === 'reminders' ? 'border-[var(--color-accent)] text-[var(--color-accent)]' : 'border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Rappels ({reminders.length})
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'super_admin' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h4 className="text-xs font-semibold text-[var(--color-text)]">Autorité Matérielle Active</h4>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">Supervision des droits système et de sécurité Android.</p>
                </div>
                <button
                  onClick={handleGrantFullAccess}
                  className="px-3.5 py-2 rounded-xl bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] text-xs font-semibold transition-opacity flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Accès Total
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={handleLockPhone}
                  className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] hover:border-rose-500/45 text-left transition-colors space-y-2 cursor-pointer group"
                >
                  <Lock className="w-5 h-5 text-rose-500 group-hover:scale-105 transition-transform" />
                  <div>
                    <h5 className="text-xs font-semibold text-[var(--color-text)]">Verrouillage Immédiat</h5>
                    <p className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">DevicePolicyManager Lock</p>
                  </div>
                </button>

                <button
                  onClick={handleUnlockPhone}
                  className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] hover:border-emerald-500/45 text-left transition-colors space-y-2 cursor-pointer group"
                >
                  <Unlock className="w-5 h-5 text-emerald-600 dark:text-emerald-400 group-hover:scale-105 transition-transform" />
                  <div>
                    <h5 className="text-xs font-semibold text-[var(--color-text)]">Déverrouiller le Téléphone</h5>
                    <p className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">Avec autorisation explicite</p>
                  </div>
                </button>

                <button
                  onClick={handleFactoryResetRequest}
                  className="p-4 rounded-xl bg-rose-500/5 border border-rose-500/25 hover:border-rose-500/55 text-left transition-colors space-y-2 cursor-pointer group"
                >
                  <RotateCcw className="w-5 h-5 text-rose-500 group-hover:scale-105 transition-transform" />
                  <div>
                    <h5 className="text-xs font-semibold text-rose-700 dark:text-rose-300">Réinitialisation d'Usine</h5>
                    <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">Confirmation requise</p>
                  </div>
                </button>

                <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] text-left space-y-2">
                  <DownloadCloud className="w-5 h-5 text-[var(--color-accent)]" />
                  <div>
                    <h5 className="text-xs font-semibold text-[var(--color-text)]">Mises à Jour OTA</h5>
                    <p className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">Firmware Android 15 à jour</p>
                  </div>
                </div>
              </div>

              {/* Hidden & Developer System Settings */}
              <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-amber-500" />
                    <h5 className="text-xs font-semibold text-[var(--color-text)]">Paramètres Système Cachés & Mode Développeur</h5>
                  </div>
                  <span className="text-[10px] text-[var(--color-text-tertiary)] font-mono tabular-nums">{hiddenSettings.length} options</span>
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {hiddenSettings.map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--color-text)] truncate">{item.name}</div>
                        <div className="text-[10px] text-[var(--color-text-secondary)] truncate">{item.description}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleHiddenSetting(item)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 transition-colors cursor-pointer ${
                          item.enabled
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                            : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] border border-[var(--color-border)]'
                        }`}
                      >
                        {item.enabled ? 'Activé' : 'Activer'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'communications' && (
            <div className="space-y-3">
              {/* Toolbar */}
              <div className="p-3 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto text-[11px]">
                  {(['all', 'whatsapp', 'sms', 'telegram', 'messenger', 'signal'] as (CommunicationSource | 'all')[]).map((src) => (
                    <button
                      key={src}
                      onClick={() => setSelectedSource(src)}
                      className={`px-2.5 py-1 rounded-lg font-semibold capitalize transition-colors cursor-pointer ${
                        selectedSource === src
                          ? 'bg-[var(--color-accent-subtle)] text-[var(--color-accent)] border border-[var(--color-accent)]/35'
                          : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                      }`}
                    >
                      {src === 'all' ? 'Toutes' : src}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => setPrivateMode(!privateMode)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                    privateMode
                      ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300'
                      : 'bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                  }`}
                >
                  <ShieldAlert className="w-3 h-3" />
                  Mode Privé {privateMode ? 'Actif' : 'Inactif'}
                </button>
              </div>

              {/* Messages list */}
              <div className="space-y-2 max-h-[45vh] overflow-y-auto">
                {commMessages.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[var(--color-text-tertiary)]">
                    Aucun message détecté pour ce filtre.
                  </div>
                ) : (
                  commMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`p-3.5 rounded-xl border transition-colors ${
                        msg.category === 'urgent'
                          ? 'bg-rose-500/5 border-rose-500/30'
                          : msg.category === 'to_reply'
                          ? 'bg-amber-500/5 border-amber-500/30'
                          : 'bg-[var(--color-bg-secondary)] border-[var(--color-border)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)]">
                            {msg.appName}
                          </span>
                          <span className="text-xs font-semibold text-[var(--color-text)]">
                            {privateMode ? 'Expéditeur masqué' : msg.sender}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-[var(--color-text-tertiary)] tabular-nums">
                          {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed mb-2.5">
                        {privateMode ? '•••••••••••••••••••••••••••• (Mode Privé Actif)' : msg.content}
                      </p>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--color-border)]">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          msg.category === 'urgent'
                            ? 'bg-rose-500/10 text-rose-600 dark:text-rose-300 border-rose-500/25'
                            : msg.category === 'to_reply'
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-300 border-amber-500/25'
                            : 'bg-[var(--color-surface)] text-[var(--color-text-secondary)] border-[var(--color-border)]'
                        }`}>
                          {msg.category === 'urgent' ? 'Urgent' : msg.category === 'to_reply' ? 'À répondre' : 'Information'}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              ConversationManager.getInstance().markAsRead(msg.id);
                              refreshCommunications();
                              toast.success('Message marqué comme lu.');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[var(--color-surface)] hover:bg-[var(--color-bg-primary)] border border-[var(--color-border)] text-[var(--color-text-secondary)] text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            Marquer lu
                          </button>
                          <button
                            onClick={() => {
                              AndroidBridge.openApp(msg.source === 'sms' ? 'messages' : msg.source);
                              toast.info(`Ouverture de ${msg.appName}...`);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] text-[11px] font-semibold transition-opacity flex items-center gap-1 cursor-pointer"
                          >
                            <Send className="w-3 h-3" />
                            Ouvrir app
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'permissions' && (
            <div className="space-y-2.5">
              {(Object.keys(ANDROID_PERMISSION_DEFINITIONS) as AndroidPermissionType[]).map((type) => {
                const def = ANDROID_PERMISSION_DEFINITIONS[type];
                const isGranted = permissionsStatus[type] === 'granted';

                return (
                  <div
                    key={type}
                    className="p-3.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-2 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] shrink-0">
                        {getPermissionIcon(type)}
                      </div>
                      <div className="min-w-0">
                        <h5 className="text-xs font-semibold text-[var(--color-text)]">{def.title}</h5>
                        <p className="text-[10px] text-[var(--color-text-secondary)] truncate">{def.rationale}</p>
                      </div>
                    </div>

                    <button
                      onClick={() => handleRequestPermission(type)}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                        isGranted
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25'
                          : 'bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)]'
                      }`}
                    >
                      {isGranted ? 'Accordée' : 'Accorder'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'reminders' && (
            <div className="space-y-4">
              <form onSubmit={handleAddReminder} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Titre du rappel..."
                    value={newReminderTitle}
                    onChange={(e) => setNewReminderTitle(e.target.value)}
                    className="flex-1 bg-[var(--color-input-bg)] border border-[var(--color-input-border)] rounded-xl px-3 py-2 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-tertiary)] focus:outline-none focus:border-[var(--color-accent)]"
                  />
                  <input
                    type="text"
                    placeholder="Heure..."
                    value={newReminderTime}
                    onChange={(e) => setNewReminderTime(e.target.value)}
                    className="w-28 bg-[var(--color-input-bg)] border border-[var(--color-input-border)] rounded-xl px-3 py-2 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-tertiary)] focus:outline-none focus:border-[var(--color-accent)]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] text-xs font-semibold rounded-xl transition-opacity cursor-pointer"
                  >
                    Ajouter
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {reminders.map((r) => (
                  <div key={r.id} className="p-3 bg-[var(--color-bg-secondary)] rounded-xl border border-[var(--color-border)] flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--color-text)]">{r.title}</span>
                    <span className="text-[var(--color-accent)] font-mono text-[11px] tabular-nums">{r.time}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
