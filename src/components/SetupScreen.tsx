import { useState, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Mic,
  Eye,
  User,
  Lock,
  KeyRound,
  Bell,
  MessageSquare,
  Users,
  Calendar,
  Phone,
  Mail,
  MapPin,
  Layers,
  Monitor,
  Bot,
  ExternalLink,
} from 'lucide-react';
import { AndroidBridge } from '../lib/android-bridge';
import { apiFetch } from '../lib/api';
import { useAppStore } from '../lib/store';
import { sanitizeSpeechText } from '../lib/tts-sanitizer';
import appIcon from '../assets/images/openjarvis_app_icon_1787449013809.jpg';
import { AndroidPermissionType, AndroidPermissionStatus } from '../types';

interface Props {
  onReady: (userName: string) => void;
}

interface OnboardingPermissionItem {
  id: AndroidPermissionType;
  stepNumber: number;
  name: string;
  whyNeeded: string;
  consequenceIfDenied: string;
  icon: any;
  isSpecialSettings: boolean;
}

const ONBOARDING_PERMISSIONS: OnboardingPermissionItem[] = [
  {
    id: 'microphone',
    stepNumber: 1,
    name: 'Microphone & Écoute Continue',
    whyNeeded: "Indispensable pour capter vos commandes vocales et le mot-clé de réveil 'Hey Jarvis'.",
    consequenceIfDenied: 'Commandes vocales et synthèse vocale interactive désactivées.',
    icon: Mic,
    isSpecialSettings: false,
  },
  {
    id: 'notifications',
    stepNumber: 2,
    name: 'Notifications Système',
    whyNeeded: 'Permet de vous alerter lors de rappels importants et de la finalisation des tâches en arrière-plan.',
    consequenceIfDenied: 'Aucune alerte de rappel ou alarme ne pourra vous être transmise.',
    icon: Bell,
    isSpecialSettings: false,
  },
  {
    id: 'notification_listener',
    stepNumber: 3,
    name: 'Accès aux Notifications (Messages)',
    whyNeeded: 'Permet à OpenJarvis de lire les messages WhatsApp, SMS, Telegram et de préparer des réponses.',
    consequenceIfDenied: 'Impossible de détecter ni de lire les messages entrants.',
    icon: MessageSquare,
    isSpecialSettings: true,
  },
  {
    id: 'accessibility',
    stepNumber: 4,
    name: "Service d'Accessibilité",
    whyNeeded: "Permet d'analyser l'écran de l'application active et de vous assister dans l'interface.",
    consequenceIfDenied: "Impossible de lire le contenu des applications ouvertes ou d'automatiser la navigation.",
    icon: Eye,
    isSpecialSettings: true,
  },
  {
    id: 'screen_capture',
    stepNumber: 5,
    name: "Capture d'Écran Ponctuelle",
    whyNeeded: "Permet d'analyser visuellement des schémas, photos et graphiques affichés.",
    consequenceIfDenied: "L'analyse visuelle de l'écran ne sera pas disponible.",
    icon: Monitor,
    isSpecialSettings: true,
  },
  {
    id: 'contacts',
    stepNumber: 6,
    name: 'Contacts & Répertoire',
    whyNeeded: 'Permet de retrouver automatiquement vos proches pour appeler ou envoyer des messages.',
    consequenceIfDenied: 'Vous devrez dicter manuellement le numéro de téléphone complet à chaque appel.',
    icon: Users,
    isSpecialSettings: false,
  },
  {
    id: 'phone',
    stepNumber: 7,
    name: 'Téléphone & Appels',
    whyNeeded: 'Permet de composer et lancer directement des appels téléphoniques après votre confirmation.',
    consequenceIfDenied: 'Impossible de composer de numéro de téléphone pour vous.',
    icon: Phone,
    isSpecialSettings: false,
  },
  {
    id: 'sms',
    stepNumber: 8,
    name: 'SMS & Messagerie Directe',
    whyNeeded: "Permet de dicter et d'envoyer des textos en toute sécurité.",
    consequenceIfDenied: "L'envoi direct de textos par commande vocale sera indisponible.",
    icon: Mail,
    isSpecialSettings: false,
  },
  {
    id: 'calendar',
    stepNumber: 9,
    name: 'Calendrier & Agenda',
    whyNeeded: 'Permet de consulter votre planning, planifier des réunions et prévenir des retards.',
    consequenceIfDenied: "La gestion d'agenda et la synchronisation de planning seront inactives.",
    icon: Calendar,
    isSpecialSettings: false,
  },
  {
    id: 'geolocation',
    stepNumber: 10,
    name: 'Localisation GPS Précise',
    whyNeeded: "Permet de calculer vos trajets routiers, la météo locale exacte et les points d'intérêt proches.",
    consequenceIfDenied: 'La météo et le guidage GPS nécessiteront la saisie manuelle de votre ville.',
    icon: MapPin,
    isSpecialSettings: false,
  },
  {
    id: 'overlay',
    stepNumber: 11,
    name: 'Affichage Flottant (Overlay)',
    whyNeeded: 'Affiche la bulle vocale et les réponses instantanées par-dessus les autres applications.',
    consequenceIfDenied: "L'assistant ne pourra s'afficher que dans son application propre.",
    icon: Layers,
    isSpecialSettings: true,
  },
  {
    id: 'assistant',
    stepNumber: 12,
    name: 'Assistant Vocal par Défaut',
    whyNeeded: 'Permet de réveiller OpenJarvis instantanément par un appui long sur le bouton Home ou Alimentation.',
    consequenceIfDenied: 'Non déclenché par les raccourcis matériels du smartphone.',
    icon: Bot,
    isSpecialSettings: true,
  },
];

const STEPS: { id: 'name' | 'security' | 'permissions' | 'synced'; label: string }[] = [
  { id: 'name', label: 'Profil' },
  { id: 'security', label: 'Sécurité' },
  { id: 'permissions', label: 'Autorisations' },
  { id: 'synced', label: 'Prêt' },
];

export function SetupScreen({ onReady }: Props) {
  const [step, setStep] = useState<'name' | 'security' | 'permissions' | 'synced'>('name');
  const [userName, setUserName] = useState('');
  const [securityCode, setSecurityCode] = useState('4920');
  const [isListeningCode, setIsListeningCode] = useState(false);
  const [spokenCodePreview, setSpokenCodePreview] = useState('');
  const [reactorPower, setReactorPower] = useState(30);

  const [permissionStates, setPermissionStates] = useState<Record<string, AndroidPermissionStatus>>({});
  const [, setIsVerifying] = useState(false);
  const [showAllPermissions, setShowAllPermissions] = useState(false);

  const setJarvisSecurityCode = useAppStore((s) => s.setJarvisSecurityCode);
  const setJarvisAuthEnabled = useAppStore((s) => s.setJarvisAuthEnabled);
  const setStoreUserName = useAppStore((s) => s.setUserName);
  const recognitionRef = useRef<any>(null);

  const speak = (text: string) => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const clean = sanitizeSpeechText(text);
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = 'fr-FR';
        utterance.rate = 1.0;
        utterance.pitch = 0.95;
        window.speechSynthesis.speak(utterance);
      } catch {}
    }
  };

  const checkAllPermissionStatuses = async () => {
    setIsVerifying(true);
    const newStates: Record<string, AndroidPermissionStatus> = {};
    for (const item of ONBOARDING_PERMISSIONS) {
      newStates[item.id] = await AndroidBridge.checkPermission(item.id);
    }
    setPermissionStates(newStates);
    setIsVerifying(false);
  };

  useEffect(() => {
    speak('Initialisation du système OpenJarvis. Comment souhaitez-vous être appelé ?');
    checkAllPermissionStatuses();
  }, []);

  const handleConfirmName = (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = userName.trim() || 'Utilisateur';
    setUserName(finalName);
    setStoreUserName(finalName);
    AndroidBridge.vibrate('light');

    localStorage.setItem('jarvis_user_name', finalName);
    apiFetch('/api/user/name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: finalName }),
    }).catch(() => {});

    speak(
      `Très bien, ${finalName}. Définissons maintenant un code de confirmation pour protéger les actions sensibles sur votre appareil.`
    );

    setStep('security');
  };

  const startVoiceCodeListening = () => {
    if (typeof window === 'undefined') return;
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    try {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }

      const rec = new SpeechRec();
      rec.lang = 'fr-FR';
      rec.continuous = false;
      rec.interimResults = true;

      rec.onstart = () => {
        setIsListeningCode(true);
        setSpokenCodePreview('');
      };

      rec.onresult = (event: any) => {
        const text = event.results[0]?.[0]?.transcript || '';
        setSpokenCodePreview(text);
        const digits = text.replace(/[^0-9]/g, '');
        if (digits.length >= 2) {
          setSecurityCode(digits);
        } else if (text.trim()) {
          setSecurityCode(text.trim());
        }
      };

      rec.onend = () => setIsListeningCode(false);
      rec.onerror = () => setIsListeningCode(false);

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setIsListeningCode(false);
    }
  };

  const handleConfirmSecurityCode = (e: React.FormEvent) => {
    e.preventDefault();
    const finalCode = securityCode.trim() || '4920';
    setSecurityCode(finalCode);
    setJarvisSecurityCode(finalCode);
    AndroidBridge.vibrate('light');

    localStorage.setItem('jarvis_auth_enabled', 'true');
    apiFetch('/api/user/security-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: finalCode, enabled: true }),
    }).catch(() => {});

    speak('Passons en revue les autorisations nécessaires pour votre appareil.');

    setStep('permissions');
    checkAllPermissionStatuses();
  };

  const handleRequestSinglePermission = async (permId: AndroidPermissionType) => {
    AndroidBridge.vibrate('light');
    await AndroidBridge.requestPermission(permId);
    await checkAllPermissionStatuses();
  };

  const handleGrantAll = async () => {
    AndroidBridge.vibrate('heavy');
    for (const item of ONBOARDING_PERMISSIONS) {
      await AndroidBridge.requestPermission(item.id);
    }
    await checkAllPermissionStatuses();
  };

  const handleProceedToFinal = () => {
    AndroidBridge.vibrate('success');
    setReactorPower(100);
    speak(`Configuration enregistrée. OpenJarvis est prêt, ${userName}.`);
    setStep('synced');
  };

  const handleFinish = () => {
    AndroidBridge.vibrate('success');
    localStorage.setItem('jarvis_installed', 'true');
    onReady(userName);
  };

  const grantedCount = Object.values(permissionStates).filter((s) => s === 'granted').length;
  const activeStepIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <div
      className="min-h-dvh w-full max-w-full flex items-center justify-center p-3 sm:p-8 overflow-y-auto overflow-x-hidden"
      style={{ backgroundColor: 'var(--color-bg-primary)', color: 'var(--color-text)' }}
    >
      <div
        className="w-full max-w-4xl rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          boxShadow: 'var(--shadow-md)',
        }}
      >
        {/* Left Editorial Rail */}
        <aside
          className="md:col-span-4 p-5 sm:p-8 flex flex-col justify-between gap-5 border-b md:border-b-0 md:border-r border-[var(--color-border)]"
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
          }}
        >
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              <img
                src={appIcon}
                alt="OpenJarvis"
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl object-cover"
                style={{ border: '1px solid var(--color-border)' }}
              />
              <div>
                <div className="text-base font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                  OpenJarvis
                </div>
                <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                  Configuration initiale
                </div>
              </div>
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
              Assistant vocal hybride avec contrôle natif Android intégré. Paramétrez votre profil et vos garanties de sécurité avant de commencer.
            </p>
          </div>

          <ol className="space-y-2.5">
            {STEPS.map((s, index) => {
              const isCurrent = s.id === step;
              const isCompleted = index < activeStepIndex;
              return (
                <li key={s.id} className="flex items-center gap-3 text-xs">
                  <span
                    className="w-6 h-6 rounded-md flex items-center justify-center font-mono text-[11px] font-medium shrink-0 tabular-nums"
                    style={{
                      backgroundColor: isCurrent
                        ? 'var(--color-accent)'
                        : isCompleted
                        ? 'var(--color-accent-subtle)'
                        : 'var(--color-surface)',
                      color: isCurrent
                        ? 'var(--color-on-accent)'
                        : isCompleted
                        ? 'var(--color-accent)'
                        : 'var(--color-text-tertiary)',
                      border: `1px solid ${
                        isCurrent || isCompleted ? 'var(--color-accent)' : 'var(--color-border)'
                      }`,
                    }}
                  >
                    {index + 1}
                  </span>
                  <span
                    className={isCurrent ? 'font-semibold' : 'font-normal'}
                    style={{
                      color: isCurrent
                        ? 'var(--color-text)'
                        : isCompleted
                        ? 'var(--color-text-secondary)'
                        : 'var(--color-text-tertiary)',
                    }}
                  >
                    {s.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </aside>

        {/* Right Interactive Workspace */}
        <section className="md:col-span-8 p-5 sm:p-8 flex flex-col justify-center md:max-h-[85dvh] md:overflow-y-auto min-w-0">
          {step === 'name' && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium" style={{ color: 'var(--color-accent)' }}>
                  Étape 1 sur 4
                </p>
                <h1 className="text-xl sm:text-2xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                  Comment dois-je vous appeler ?
                </h1>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                  Ce nom sera utilisé pour personnaliser vos briefings et les réponses vocales de l'assistant.
                </p>
              </div>

              <form onSubmit={handleConfirmName} className="space-y-4">
                <div className="relative">
                  <User
                    className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--color-text-tertiary)' }}
                  />
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="Votre prénom ou nom (ex : Alex)"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    className="w-full rounded-xl pl-10 pr-4 py-3 text-sm outline-none transition-colors"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text)',
                    }}
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3 px-4 rounded-xl font-medium text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  <span>Continuer</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>
          )}

          {step === 'security' && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium" style={{ color: 'var(--color-accent)' }}>
                  Étape 2 sur 4
                </p>
                <h2 className="text-xl sm:text-2xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                  Code de confirmation
                </h2>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                  Protège les actions sensibles sur votre téléphone (déverrouillage, appels, réinitialisation). Vous pouvez le saisir ou le dicter.
                </p>
              </div>

              <form onSubmit={handleConfirmSecurityCode} className="space-y-4">
                <div className="space-y-2.5">
                  <div className="relative">
                    <KeyRound
                      className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    />
                    <input
                      type="text"
                      required
                      autoFocus
                      placeholder="Code PIN ou phrase vocale (ex : 4920)"
                      value={securityCode}
                      onChange={(e) => setSecurityCode(e.target.value)}
                      className="w-full rounded-xl pl-10 pr-28 py-3 text-sm font-mono tracking-wider outline-none"
                      style={{
                        backgroundColor: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        color: 'var(--color-text)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={startVoiceCodeListening}
                      className="absolute right-2 top-1/2 -translate-y-1/2 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                      style={{
                        backgroundColor: isListeningCode ? 'var(--color-error)' : 'var(--color-surface)',
                        color: isListeningCode ? '#ffffff' : 'var(--color-text)',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <Mic className="w-3.5 h-3.5" />
                      <span>{isListeningCode ? 'Écoute...' : 'Dicter'}</span>
                    </button>
                  </div>

                  {spokenCodePreview && (
                    <p className="text-xs font-mono" style={{ color: 'var(--color-accent)' }}>
                      Voix détectée : « {spokenCodePreview} »
                    </p>
                  )}

                  <div className="flex items-center flex-wrap gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                    <span>Suggestions :</span>
                    {['4920', '1042', '7700'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSecurityCode(preset)}
                        className="px-3 py-1.5 rounded-md font-mono transition-colors cursor-pointer"
                        style={{
                          backgroundColor: 'var(--color-bg-secondary)',
                          border: '1px solid var(--color-border)',
                          color: 'var(--color-text)',
                        }}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setJarvisAuthEnabled(false);
                      localStorage.setItem('jarvis_auth_enabled', 'false');
                      setStep('permissions');
                      checkAllPermissionStatuses();
                    }}
                    className="px-4 py-3 min-h-[44px] rounded-xl font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    Passer
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-3 px-4 min-h-[44px] rounded-xl font-medium text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--color-accent)',
                      color: 'var(--color-on-accent)',
                    }}
                  >
                    <Lock className="w-4 h-4" />
                    <span>Enregistrer et continuer</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            </div>
          )}

          {step === 'permissions' && (
            <div className="space-y-4 flex flex-col overflow-hidden">
              <div className="space-y-1">
                <p className="text-xs font-medium" style={{ color: 'var(--color-accent)' }}>
                  Étape 3 sur 4
                </p>
                <h2 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                  Autorisations Android pour {userName}
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                  Activez les accès nécessaires. Aucune permission n'est simulée.
                </p>
              </div>

              <div
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
                  <span className="tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                    <strong style={{ color: 'var(--color-text)' }}>{grantedCount}</strong> sur{' '}
                    <strong style={{ color: 'var(--color-text)' }}>{ONBOARDING_PERMISSIONS.length}</strong> autorisées
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleGrantAll}
                  className="text-xs font-medium underline underline-offset-2 cursor-pointer"
                  style={{ color: 'var(--color-accent)' }}
                >
                  Demander tout
                </button>
              </div>

              <div className="md:overflow-y-auto space-y-2 md:pr-1 md:max-h-[340px]">
                {(showAllPermissions ? ONBOARDING_PERMISSIONS : ONBOARDING_PERMISSIONS.slice(0, 2)).map((item) => {
                  const status = permissionStates[item.id] || 'prompt';
                  const isGranted = status === 'granted';
                  const IconComponent = item.icon;

                  return (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-xl flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors"
                      style={{
                        backgroundColor: 'var(--color-bg-secondary)',
                        border: `1px solid ${isGranted ? 'var(--color-success)' : 'var(--color-border)'}`,
                      }}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className="p-2 rounded-lg shrink-0 mt-0.5"
                          style={{
                            backgroundColor: 'var(--color-surface)',
                            border: '1px solid var(--color-border)',
                            color: isGranted ? 'var(--color-success)' : 'var(--color-accent)',
                          }}
                        >
                          <IconComponent className="w-4 h-4" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <h4 className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                            {item.name}
                          </h4>
                          <p className="text-[11px] leading-snug" style={{ color: 'var(--color-text-secondary)' }}>
                            {item.whyNeeded}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 self-end sm:self-center">
                        {isGranted ? (
                          <div
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium"
                            style={{ color: 'var(--color-success)', backgroundColor: 'var(--color-surface)' }}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Accordée</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRequestSinglePermission(item.id)}
                            className="px-3.5 py-2 min-h-[38px] rounded-lg font-medium text-xs flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90 whitespace-nowrap"
                            style={{
                              backgroundColor: 'var(--color-accent)',
                              color: 'var(--color-on-accent)',
                            }}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Activer</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setShowAllPermissions((v) => !v)}
                  className="w-full py-2.5 px-3 min-h-[40px] rounded-xl text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  {showAllPermissions
                    ? 'Masquer les autorisations supplémentaires'
                    : `Afficher les ${ONBOARDING_PERMISSIONS.length - 2} autres autorisations Android`}
                </button>
              </div>

              <button
                type="button"
                onClick={handleProceedToFinal}
                className="w-full py-3 px-4 min-h-[44px] rounded-xl font-medium text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Terminer la configuration</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {step === 'synced' && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium" style={{ color: 'var(--color-success)' }}>
                  Étape 4 sur 4 · Prêt
                </p>
                <h2 className="text-xl sm:text-2xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
                  OpenJarvis est configuré
                </h2>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                  Votre profil (<strong style={{ color: 'var(--color-text)' }}>{userName}</strong>), le moteur d’assistance et les modules locaux Android sont prêts à fonctionner ensemble.
                </p>
              </div>

              <div
                className="p-4 rounded-xl text-xs space-y-2"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium" style={{ color: 'var(--color-text)' }}>
                    Initialisation système
                  </span>
                  <span className="font-mono font-semibold tabular-nums" style={{ color: 'var(--color-accent)' }}>
                    {reactorPower}%
                  </span>
                </div>
                <div
                  className="w-full rounded-full h-1.5 overflow-hidden"
                  style={{ backgroundColor: 'var(--color-bg-tertiary)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                      width: `${reactorPower}%`,
                      backgroundColor: 'var(--color-accent)',
                    }}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleFinish}
                className="w-full py-3 px-4 rounded-xl font-medium text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                <span>Ouvrir OpenJarvis</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
