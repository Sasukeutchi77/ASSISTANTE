import { useState, useEffect, useCallback } from 'react';
import {
  Check,
  Sun,
  Moon,
  Monitor,
  Download,
  Upload,
  Trash2,
  RefreshCw,
  ShieldCheck,
  Lock,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { useAppStore, type ThemeMode } from '../lib/store';
import {
  checkHealth,
  getMemoryStats,
  getInferenceSource,
  setInferenceSource,
  getCloudKeyStatus,
  saveCloudKey,
  fetchToolCredentialStatus,
  saveToolCredentials,
  deleteToolCredential,
  isTauri,
  apiFetch,
  clearAuthSession,
  type InferenceSource,
} from '../lib/api';
import { isAutoUpdateDisabled, setAutoUpdateDisabled } from '../components/Desktop/UpdateChecker';
import { AiProviderRouterSettings } from '../components/AiProviderRouterSettings';

const CLOUD_KEY_STATUS_CHANGED = 'openjarvis-cloud-key-status-changed';

function ToggleSwitch({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      onClick={onChange}
      className="relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0"
      style={{
        background: checked ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
      }}
    >
      <span
        className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform bg-white"
        style={{
          transform: checked ? 'translateX(20px)' : 'translateX(0)',
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
        }}
      />
    </button>
  );
}

function ApiKeyInput({
  keyName,
  placeholder,
  toolName,
}: {
  keyName: string;
  placeholder: string;
  toolName?: string;
}) {
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [error, setError] = useState('');
  const desktopKeyStorage = isTauri();
  const serverToolStorage = !desktopKeyStorage && !!toolName;
  const canManage = desktopKeyStorage || serverToolStorage;

  const refresh = useCallback(async () => {
    if (!canManage) {
      setHasKey(false);
      return;
    }
    try {
      const status = desktopKeyStorage
        ? await getCloudKeyStatus()
        : await fetchToolCredentialStatus(toolName!);
      setHasKey(!!status[keyName]);
    } catch {
      setHasKey(false);
    }
  }, [canManage, desktopKeyStorage, keyName, toolName]);

  useEffect(() => {
    void refresh();
    window.addEventListener(CLOUD_KEY_STATUS_CHANGED, refresh);
    return () => window.removeEventListener(CLOUD_KEY_STATUS_CHANGED, refresh);
  }, [refresh]);

  const save = async (v: string) => {
    const next = v.trim();
    if (!next) return;
    setError('');
    try {
      if (desktopKeyStorage) {
        await saveCloudKey(keyName, next);
      } else if (toolName) {
        await saveToolCredentials(toolName, { [keyName]: next });
      } else {
        return;
      }
      setValue('');
      setHasKey(true);
      setSaved(true);
      window.dispatchEvent(new Event(CLOUD_KEY_STATUS_CHANGED));
      setTimeout(() => setSaved(false), 2000);
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la sauvegarde');
    }
  };

  const remove = async () => {
    setError('');
    try {
      if (desktopKeyStorage) {
        await saveCloudKey(keyName, '');
      } else if (toolName) {
        await deleteToolCredential(toolName, keyName);
      } else {
        return;
      }
      setValue('');
      setHasKey(false);
      setSaved(true);
      window.dispatchEvent(new Event(CLOUD_KEY_STATUS_CHANGED));
      setTimeout(() => setSaved(false), 2000);
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la suppression');
    }
  };

  if (!canManage) return null;

  return (
    <div className="flex items-center gap-2">
      <input
        type="password"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          if (value.trim()) void save(value);
        }}
        placeholder={hasKey ? 'Configurée' : placeholder}
        className="w-48 px-2.5 py-1.5 rounded-lg text-xs outline-none"
        style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
      />
      {hasKey && (
        <button
          onClick={() => void remove()}
          className="px-2 py-1 rounded text-xs cursor-pointer"
          style={{ color: 'var(--color-error)', border: '1px solid var(--color-error)' }}
        >
          Retirer
        </button>
      )}
      {saved && <span className="text-xs" style={{ color: 'var(--color-success)' }}>Enregistré</span>}
      {error && <span className="text-xs" style={{ color: 'var(--color-error)' }}>{error}</span>}
    </div>
  );
}

function CloudProviderStatus({ label, keyName }: { label: string; keyName: string }) {
  const [hasKey, setHasKey] = useState(false);
  const desktopKeyStorage = isTauri();

  const refresh = useCallback(async () => {
    if (!desktopKeyStorage) {
      try {
        const res = await apiFetch('/api/ai-providers/status');
        if (res.ok) {
          const data = await res.json();
          const keyToProviderId: Record<string, string> = {
            OPENROUTER_API_KEY: 'openrouter',
            GROQ_API_KEY: 'groq',
            GEMINI_API_KEY: 'gemini',
            ANTHROPIC_API_KEY: 'anthropic',
            OPENAI_API_KEY: 'openai',
            DEEPGRAM_API_KEY: 'deepgram',
          };
          const pid = keyToProviderId[keyName];
          const match = (data.providers || []).find((p: any) => p.id === pid);
          setHasKey(!!match?.configured);
          return;
        }
      } catch {}
      setHasKey(false);
      return;
    }
    try {
      const status = await getCloudKeyStatus();
      setHasKey(!!status[keyName]);
    } catch {
      setHasKey(false);
    }
  }, [desktopKeyStorage, keyName]);

  useEffect(() => {
    void refresh();
    window.addEventListener(CLOUD_KEY_STATUS_CHANGED, refresh);
    return () => window.removeEventListener(CLOUD_KEY_STATUS_CHANGED, refresh);
  }, [refresh]);

  return (
    <span className="text-xs flex items-center gap-1.5" style={{ color: hasKey ? 'var(--color-text)' : 'var(--color-text-tertiary)' }}>
      <span>{label}</span>
      <span aria-hidden="true">·</span>
      <span style={{ color: hasKey ? 'var(--color-success)' : 'var(--color-text-tertiary)' }}>
        {hasKey ? 'Actif' : 'Inactif'}
      </span>
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      className="rounded-xl p-5"
      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
    >
      <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--color-text)' }}>
        {title}
      </h2>
      <div className="divide-y divide-[var(--color-border-subtle)]">{children}</div>
    </section>
  );
}

function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-sm" style={{ color: 'var(--color-text)' }}>{label}</div>
        {description && (
          <div className="text-xs mt-0.5" style={{ color: 'var(--color-text-tertiary)' }}>{description}</div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const themeOptions: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Clair', icon: Sun },
  { value: 'dark', label: 'Sombre', icon: Moon },
  { value: 'system', label: 'Système', icon: Monitor },
];

export function SettingsPage() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const conversations = useAppStore((s) => s.conversations);
  const serverInfo = useAppStore((s) => s.serverInfo);
  const jarvisAuthEnabled = useAppStore((s) => s.jarvisAuthEnabled);
  const jarvisSecurityCode = useAppStore((s) => s.jarvisSecurityCode);
  const jarvisIsLocked = useAppStore((s) => s.jarvisIsLocked);
  const setJarvisAuthEnabled = useAppStore((s) => s.setJarvisAuthEnabled);
  const setJarvisSecurityCode = useAppStore((s) => s.setJarvisSecurityCode);
  const setIdentityModalOpen = useAppStore((s) => s.setIdentityModalOpen);
  const lockJarvis = useAppStore((s) => s.lockJarvis);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [healthy, setHealthy] = useState<boolean | null>(null);
  const [saved, setSaved] = useState(false);

  const desktopMode = isTauri();
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(() => !isAutoUpdateDisabled());
  const [updateCheckState, setUpdateCheckState] = useState<'idle' | 'checking' | 'available' | 'latest'>('idle');

  const handleAutoUpdateToggle = useCallback((enabled: boolean) => {
    setAutoUpdateEnabled(enabled);
    setAutoUpdateDisabled(!enabled);
  }, []);

  const handleCheckNow = useCallback(async () => {
    if (!(window as any).__TAURI_INTERNALS__) return;
    setUpdateCheckState('checking');
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check();
      setUpdateCheckState(update ? 'available' : 'latest');
      setTimeout(() => setUpdateCheckState('idle'), 4000);
    } catch {
      setUpdateCheckState('idle');
    }
  }, []);

  const [memoryStats, setMemoryStats] = useState<{ entries: number; backend: string } | null>(null);
  const [memoryEnabled, setMemoryEnabled] = useState(() => {
    try { return localStorage.getItem('openjarvis-memory-enabled') !== 'false'; } catch { return true; }
  });
  const [memoryBackend, setMemoryBackend] = useState(() => {
    try { return localStorage.getItem('openjarvis-memory-backend') || 'sqlite'; } catch { return 'sqlite'; }
  });
  const [memoryTopK, setMemoryTopK] = useState(() => {
    try { return parseInt(localStorage.getItem('openjarvis-memory-top-k') || '5'); } catch { return 5; }
  });
  const [memoryMinScore, setMemoryMinScore] = useState(() => {
    try { return parseFloat(localStorage.getItem('openjarvis-memory-min-score') || '0.1'); } catch { return 0.1; }
  });
  const [memoryMaxTokens, setMemoryMaxTokens] = useState(() => {
    try { return parseInt(localStorage.getItem('openjarvis-memory-max-tokens') || '2048'); } catch { return 2048; }
  });

  const [srcKind, setSrcKind] = useState<InferenceSource['kind']>('ollama');
  const [customHost, setCustomHost] = useState('http://localhost:1234/v1');
  const [customModel, setCustomModel] = useState('');
  const [customEngine, setCustomEngine] = useState('lmstudio');
  const [srcMsg, setSrcMsg] = useState('');

  useEffect(() => {
    getInferenceSource()
      .then((s) => {
        setSrcKind(s.kind);
        if (s.host) setCustomHost(s.host);
        if (s.model) setCustomModel(s.model);
        if (s.engine) setCustomEngine(s.engine);
      })
      .catch(() => {});
  }, []);

  const saveSource = useCallback(async () => {
    try {
      if (srcKind === 'custom') {
        await setInferenceSource({ kind: 'custom', host: customHost, model: customModel, engine: customEngine });
      } else {
        await setInferenceSource({ kind: 'ollama' });
      }
      setSrcMsg('Enregistré.');
    } catch (e: any) {
      setSrcMsg(e?.message ?? 'Échec de la sauvegarde.');
    }
  }, [srcKind, customHost, customModel, customEngine]);

  useEffect(() => {
    checkHealth().then(setHealthy);
    getMemoryStats()
      .then(setMemoryStats)
      .catch(() => setMemoryStats(null));
  }, []);

  const showSaved = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  const handleExport = () => {
    const data = localStorage.getItem('openjarvis-conversations') || '{}';
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openjarvis-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target?.result as string);
          if (data.version === 1) {
            localStorage.setItem('openjarvis-conversations', JSON.stringify(data));
            useAppStore.getState().loadConversations();
            showSaved();
          }
        } catch {}
      };
      reader.readAsText(file);
    };
    input.click();
  };

  const [confirmClear, setConfirmClear] = useState(false);
  const handleClear = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    localStorage.removeItem('openjarvis-conversations');
    useAppStore.getState().loadConversations();
    setConfirmClear(false);
    showSaved();
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8">
      <div className="max-w-2xl mx-auto">
        <header className="mb-6">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-xl font-semibold" style={{ color: 'var(--color-text)' }}>
              Paramètres
            </h1>
            {saved && (
              <span className="flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--color-success)' }}>
                <Check size={14} /> Enregistré
              </span>
            )}
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            Préférences d'affichage, voix, sécurité et sauvegarde de vos échanges.
          </p>
        </header>

        <div className="flex flex-col gap-4">
          {/* 1. Apparence */}
          <Section title="Apparence">
            <SettingRow label="Thème" description="Mode d'affichage de l'interface">
              <div className="flex gap-1 p-0.5 rounded-lg" style={{ background: 'var(--color-bg-secondary)' }}>
                {themeOptions.map((opt) => {
                  const isActive = settings.theme === opt.value;
                  return (
                    <button
                      key={opt.value}
                      onClick={() => {
                        updateSettings({ theme: opt.value });
                        showSaved();
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      style={{
                        background: isActive ? 'var(--color-surface)' : 'transparent',
                        color: isActive ? 'var(--color-text)' : 'var(--color-text-tertiary)',
                        boxShadow: isActive ? 'var(--shadow-sm)' : 'none',
                      }}
                    >
                      <opt.icon size={14} />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </SettingRow>

            <SettingRow label="Taille du texte">
              <select
                value={settings.fontSize}
                onChange={(e) => {
                  updateSettings({ fontSize: e.target.value as any });
                  showSaved();
                }}
                className="text-sm px-3 py-1.5 rounded-lg outline-none cursor-pointer"
                style={{
                  background: 'var(--color-bg-secondary)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <option value="small">Petit</option>
                <option value="default">Normal</option>
                <option value="large">Grand</option>
              </select>
            </SettingRow>
          </Section>

          {/* 2. Assistant & Voix */}
          <Section title="Assistant & Voix">
            <SettingRow label="Langue" description="Langue d'écoute et de réponse">
              <select
                value={settings.voiceLanguage || 'fr-FR'}
                onChange={(e) => {
                  updateSettings({ voiceLanguage: e.target.value });
                  showSaved();
                }}
                className="text-sm px-3 py-1.5 rounded-lg outline-none cursor-pointer w-48"
                style={{
                  background: 'var(--color-bg-secondary)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <option value="fr-FR">Français (France)</option>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="es-ES">Español</option>
                <option value="de-DE">Deutsch</option>
              </select>
            </SettingRow>

            <SettingRow label="Voix de l'assistant" description="Style vocal utilisé pour les réponses">
              <select
                value={settings.voicePersona || 'jarvis_classic'}
                onChange={(e) => {
                  updateSettings({ voicePersona: e.target.value as any });
                  showSaved();
                }}
                className="text-sm px-3 py-1.5 rounded-lg outline-none cursor-pointer w-48"
                style={{
                  background: 'var(--color-bg-secondary)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <option value="jarvis_classic">JARVIS Classique</option>
                <option value="friday_executive">FRIDAY Précise</option>
                <option value="ultracore_sentinel">Sentinel Synthétique</option>
              </select>
            </SettingRow>

            <SettingRow label="Lecture vocale automatique" description="Lire les réponses à voix haute">
              <ToggleSwitch
                checked={!!settings.autoVocalize}
                onChange={() => {
                  updateSettings({ autoVocalize: !settings.autoVocalize });
                  showSaved();
                }}
              />
            </SettingRow>

            <SettingRow label="Mot-clé « Hey JARVIS »" description="Activer la détection vocale mains libres">
              <ToggleSwitch
                checked={settings.wakeWordEnabled !== false}
                onChange={() => {
                  updateSettings({ wakeWordEnabled: settings.wakeWordEnabled === false });
                  showSaved();
                }}
              />
            </SettingRow>

            <SettingRow label="Vitesse de parole" description={`${(settings.voiceRate || 1.0).toFixed(1)}x`}>
              <input
                type="range"
                min="0.5"
                max="2.0"
                step="0.1"
                value={settings.voiceRate || 1.0}
                onChange={(e) => {
                  updateSettings({ voiceRate: parseFloat(e.target.value) });
                  showSaved();
                }}
                className="w-32 cursor-pointer accent-[var(--color-accent)]"
              />
            </SettingRow>
          </Section>

          {/* 3. Mémoire & Sécurité */}
          <Section title="Mémoire & Sécurité">
            <SettingRow
              label="Mémoire contextuelle"
              description={
                memoryStats
                  ? `Mémoriser vos préférences (${memoryStats.entries} éléments)`
                  : 'Mémoriser vos préférences entre les conversations'
              }
            >
              <ToggleSwitch
                checked={memoryEnabled}
                onChange={() => {
                  const next = !memoryEnabled;
                  setMemoryEnabled(next);
                  try { localStorage.setItem('openjarvis-memory-enabled', String(next)); } catch {}
                  showSaved();
                }}
              />
            </SettingRow>

            <SettingRow
              label="Verrouillage par code secret"
              description="Demander un code avant d'utiliser les commandes sensibles"
            >
              <ToggleSwitch
                checked={jarvisAuthEnabled}
                onChange={() => {
                  const next = !jarvisAuthEnabled;
                  setJarvisAuthEnabled(next);
                  void apiFetch('/api/user/security-code', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: next }),
                  }).catch(() => {});
                  showSaved();
                }}
              />
            </SettingRow>

            {jarvisAuthEnabled && (
              <>
                <SettingRow label="Code secret ou phrase" description="Ex. 4920 ou phrase secrète (haché côté serveur)">
                  <input
                    type="password"
                    autoComplete="off"
                    value={jarvisSecurityCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setJarvisSecurityCode(val);
                      if (val.trim().length >= 3) {
                        void apiFetch('/api/user/security-code', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ code: val.trim(), enabled: true }),
                        }).catch(() => {});
                      }
                      showSaved();
                    }}
                    placeholder="••••"
                    className="text-sm px-3 py-1.5 rounded-lg outline-none font-mono tracking-wider w-36"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  />
                </SettingRow>

                <SettingRow
                  label="Statut de l'accès"
                  description={jarvisIsLocked ? 'Actuellement verrouillé' : 'Déverrouillé'}
                >
                  <button
                    onClick={() => {
                      if (jarvisIsLocked) {
                        setIdentityModalOpen(true);
                      } else {
                        lockJarvis();
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    style={{
                      background: jarvisIsLocked ? 'rgba(239,68,68,0.12)' : 'rgba(16,185,129,0.12)',
                      color: jarvisIsLocked ? '#f87171' : '#34d399',
                      border: `1px solid ${jarvisIsLocked ? 'rgba(239,68,68,0.3)' : 'rgba(16,185,129,0.3)'}`,
                    }}
                  >
                    {jarvisIsLocked ? <Lock size={13} /> : <ShieldCheck size={13} />}
                    <span>{jarvisIsLocked ? 'Déverrouiller' : 'Verrouiller'}</span>
                  </button>
                </SettingRow>
              </>
            )}
          </Section>

          {/* 4. Données */}
          <Section title="Données">
            <SettingRow label="Conversations" description={`${conversations.length} conversations locales`}>
              <div className="flex gap-2">
                <button
                  onClick={handleExport}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <Download size={12} /> Exporter
                </button>
                <button
                  onClick={handleImport}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-secondary)', border: '1px solid var(--color-border)' }}
                >
                  <Upload size={12} /> Importer
                </button>
              </div>
            </SettingRow>

            <SettingRow label="Effacer l'historique" description="Supprimer définitivement toutes les discussions">
              <button
                onClick={handleClear}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                style={{
                  color: confirmClear ? 'white' : 'var(--color-error)',
                  background: confirmClear ? 'var(--color-error)' : 'transparent',
                  border: '1px solid var(--color-error)',
                }}
              >
                <Trash2 size={12} /> {confirmClear ? 'Confirmer la suppression' : 'Effacer'}
              </button>
            </SettingRow>
          </Section>

          {/* Progressive Disclosure for Advanced Settings */}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm font-medium transition-colors cursor-pointer"
              style={{
                background: 'var(--color-surface)',
                color: 'var(--color-text-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              <span>Paramètres avancés (IA, audio & système)</span>
              {showAdvanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
          </div>

          {showAdvanced && (
            <div className="flex flex-col gap-4">
              {/* Voix avancée */}
              <Section title="Audio & Voix (Avancé)">
                <SettingRow label="Dictée microphone (STT)" description="Activer la saisie vocale par microphone">
                  <ToggleSwitch
                    checked={!!settings.speechEnabled}
                    onChange={() => {
                      updateSettings({ speechEnabled: !settings.speechEnabled });
                      showSaved();
                    }}
                  />
                </SettingRow>

                <SettingRow label="Synthèse vocale (Moteur)" description="Moteur utilisé pour générer la voix">
                  <select
                    value={settings.ttsProvider || 'deepgram'}
                    onChange={(e) => {
                      updateSettings({ ttsProvider: e.target.value as any });
                      showSaved();
                    }}
                    className="text-sm px-3 py-1.5 rounded-lg outline-none cursor-pointer w-56"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <option value="deepgram">Deepgram Aura (HD)</option>
                    <option value="gemini">Gemini Neural TTS (HD)</option>
                    <option value="browser">Voix système locale</option>
                  </select>
                </SettingRow>

                <SettingRow label="Écoute continue (Mains libres)" description="Garder le micro actif entre les questions">
                  <ToggleSwitch
                    checked={!!settings.continuousListening}
                    onChange={() => {
                      updateSettings({ continuousListening: !settings.continuousListening });
                      showSaved();
                    }}
                  />
                </SettingRow>

                <SettingRow label="Interruption vocale (Barge-In)" description="Interrompre JARVIS dès que vous parlez">
                  <ToggleSwitch
                    checked={!!settings.bargeInEnabled}
                    onChange={() => {
                      updateSettings({ bargeInEnabled: !settings.bargeInEnabled });
                      showSaved();
                    }}
                  />
                </SettingRow>

                <SettingRow label="Hauteur de la voix (Pitch)" description={`${settings.voicePitch || 1.0}`}>
                  <input
                    type="range"
                    min="0.5"
                    max="1.5"
                    step="0.1"
                    value={settings.voicePitch || 1.0}
                    onChange={(e) => {
                      updateSettings({ voicePitch: parseFloat(e.target.value) });
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>

                <SettingRow label="Volume vocal" description={`${Math.round((settings.voiceVolume ?? 1.0) * 100)}%`}>
                  <input
                    type="range"
                    min="0"
                    max="1.0"
                    step="0.05"
                    value={settings.voiceVolume ?? 1.0}
                    onChange={(e) => {
                      updateSettings({ voiceVolume: parseFloat(e.target.value) });
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>

                <SettingRow label="Sensibilité micro (VAD)" description={`${settings.vadSensitivity || 12} dB`}>
                  <input
                    type="range"
                    min="5"
                    max="30"
                    step="1"
                    value={settings.vadSensitivity || 12}
                    onChange={(e) => {
                      updateSettings({ vadSensitivity: parseInt(e.target.value, 10) });
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>
              </Section>

              {/* Modèle & Mémoire Avancés */}
              <Section title="Modèle & Mémoire (Avancé)">
                <SettingRow label="Température" description={`${settings.temperature}`}>
                  <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    value={settings.temperature}
                    onChange={(e) => {
                      updateSettings({ temperature: parseFloat(e.target.value) });
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>

                <SettingRow label="Tokens maximum" description={`${settings.maxTokens}`}>
                  <input
                    type="range"
                    min="256"
                    max="32768"
                    step="256"
                    value={settings.maxTokens}
                    onChange={(e) => {
                      updateSettings({ maxTokens: parseInt(e.target.value, 10) });
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>

                <SettingRow label="Moteur d'indexation mémoire" description="Moteur de recherche sémantique">
                  <select
                    value={memoryBackend}
                    onChange={(e) => {
                      setMemoryBackend(e.target.value);
                      try { localStorage.setItem('openjarvis-memory-backend', e.target.value); } catch {}
                      showSaved();
                    }}
                    className="text-sm px-3 py-1.5 rounded-lg outline-none cursor-pointer"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <option value="sqlite">sqlite</option>
                    <option value="faiss">faiss</option>
                    <option value="bm25">bm25</option>
                    <option value="colbert">colbert</option>
                    <option value="hybrid">hybrid</option>
                  </select>
                </SettingRow>

                <SettingRow label="Souvenirs injectés" description={`${memoryTopK}`}>
                  <input
                    type="range"
                    min="1"
                    max="20"
                    step="1"
                    value={memoryTopK}
                    onChange={(e) => {
                      const v = parseInt(e.target.value);
                      setMemoryTopK(v);
                      try { localStorage.setItem('openjarvis-memory-top-k', String(v)); } catch {}
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>

                <SettingRow label="Seuil de pertinence" description={`${memoryMinScore}`}>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={memoryMinScore}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setMemoryMinScore(v);
                      try { localStorage.setItem('openjarvis-memory-min-score', String(v)); } catch {}
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>

                <SettingRow label="Budget tokens mémoire" description={`${memoryMaxTokens}`}>
                  <input
                    type="range"
                    min="256"
                    max="8192"
                    step="256"
                    value={memoryMaxTokens}
                    onChange={(e) => {
                      const v = parseInt(e.target.value);
                      setMemoryMaxTokens(v);
                      try { localStorage.setItem('openjarvis-memory-max-tokens', String(v)); } catch {}
                      showSaved();
                    }}
                    className="w-32 cursor-pointer accent-[var(--color-accent)]"
                  />
                </SettingRow>
              </Section>

              {/* AI Provider Router */}
              <AiProviderRouterSettings />

              {/* Système, Connexion & Recherche Web */}
              <Section title="Système & Connexion">
                <SettingRow
                  label="Statut du serveur"
                  description={serverInfo ? `${serverInfo.engine} / ${serverInfo.model}` : 'Serveur intégré'}
                >
                  <span className="text-xs font-medium" style={{ color: healthy ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
                    {healthy === true ? 'Connecté' : healthy === false ? 'Mode autonome' : 'Vérification...'}
                  </span>
                </SettingRow>

                <SettingRow label="Fournisseurs IA actifs" description="Disponibilité sur le serveur">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <CloudProviderStatus label="Gemini" keyName="GEMINI_API_KEY" />
                    <CloudProviderStatus label="Groq" keyName="GROQ_API_KEY" />
                    <CloudProviderStatus label="OpenRouter" keyName="OPENROUTER_API_KEY" />
                    <CloudProviderStatus label="Anthropic" keyName="ANTHROPIC_API_KEY" />
                    <CloudProviderStatus label="Deepgram" keyName="DEEPGRAM_API_KEY" />
                  </div>
                </SettingRow>

                <SettingRow label="URL du serveur (optionnel)" description="Laisser vide pour utiliser le serveur actuel">
                  <input
                    type="text"
                    value={settings.apiUrl}
                    onChange={(e) => {
                      clearAuthSession();
                      updateSettings({ apiUrl: e.target.value });
                      showSaved();
                    }}
                    placeholder="http://localhost:3000"
                    className="text-sm px-3 py-1.5 rounded-lg outline-none w-52"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  />
                </SettingRow>

                <SettingRow
                  label="Clé API du serveur (OPENJARVIS_API_KEY)"
                  description="Requise en production ou si le serveur protège ses accès"
                >
                  <input
                    type="password"
                    autoComplete="off"
                    value={settings.apiKey || ''}
                    onChange={(e) => {
                      clearAuthSession();
                      updateSettings({ apiKey: e.target.value });
                      showSaved();
                    }}
                    placeholder="Clé API serveur..."
                    className="text-sm px-3 py-1.5 rounded-lg outline-none w-52"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      color: 'var(--color-text)',
                      border: '1px solid var(--color-border)',
                    }}
                  />
                </SettingRow>

                <SettingRow label="Source d'inférence locale" description="Moteur local sur votre ordinateur">
                  <select
                    value={srcKind}
                    onChange={(e) => {
                      setSrcKind(e.target.value as InferenceSource['kind']);
                      setSrcMsg('');
                    }}
                    className="text-sm px-3 py-1.5 rounded-lg outline-none w-52"
                    style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                  >
                    <option value="ollama">Ollama (par défaut)</option>
                    <option value="custom">Serveur OpenAI compatible</option>
                  </select>
                </SettingRow>

                {srcKind === 'custom' && (
                  <>
                    <SettingRow label="URL locale" description="Ex. LM Studio : http://localhost:1234/v1">
                      <input
                        type="text"
                        value={customHost}
                        onChange={(e) => { setCustomHost(e.target.value); setSrcMsg(''); }}
                        className="text-sm px-3 py-1.5 rounded-lg outline-none w-52"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      />
                    </SettingRow>
                    <SettingRow label="Modèle local">
                      <input
                        type="text"
                        value={customModel}
                        onChange={(e) => { setCustomModel(e.target.value); setSrcMsg(''); }}
                        placeholder="qwen2.5-7b-instruct"
                        className="text-sm px-3 py-1.5 rounded-lg outline-none w-52"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      />
                    </SettingRow>
                    <SettingRow label="Moteur">
                      <select
                        value={customEngine}
                        onChange={(e) => { setCustomEngine(e.target.value); setSrcMsg(''); }}
                        className="text-sm px-3 py-1.5 rounded-lg outline-none w-52"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      >
                        <option value="lmstudio">LM Studio</option>
                        <option value="vllm">vLLM</option>
                        <option value="sglang">SGLang</option>
                        <option value="llamacpp">llama.cpp</option>
                        <option value="mlx">MLX</option>
                      </select>
                    </SettingRow>
                  </>
                )}

                <SettingRow label="Appliquer la source" description={srcMsg || undefined}>
                  <button
                    onClick={saveSource}
                    className="text-xs px-3 py-1.5 rounded-lg outline-none cursor-pointer font-medium"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                  >
                    Enregistrer
                  </button>
                </SettingRow>

                <SettingRow label="Tavily Web Search" description="Recherche web en temps réel">
                  <ApiKeyInput keyName="TAVILY_API_KEY" placeholder="tvly-..." toolName="web_search" />
                </SettingRow>
              </Section>

              {/* Desktop-only keys and updates */}
              {desktopMode && (
                <>
                  <Section title="Clés locales (Desktop)">
                    <SettingRow label="OpenRouter">
                      <ApiKeyInput keyName="OPENROUTER_API_KEY" placeholder="sk-or-v1-..." />
                    </SettingRow>
                    <SettingRow label="Groq AI">
                      <ApiKeyInput keyName="GROQ_API_KEY" placeholder="gsk_..." />
                    </SettingRow>
                    <SettingRow label="Anthropic">
                      <ApiKeyInput keyName="ANTHROPIC_API_KEY" placeholder="sk-ant-..." />
                    </SettingRow>
                    <SettingRow label="Deepgram Voice">
                      <ApiKeyInput keyName="DEEPGRAM_API_KEY" placeholder="Clé Deepgram..." />
                    </SettingRow>
                    <SettingRow label="OpenAI">
                      <ApiKeyInput keyName="OPENAI_API_KEY" placeholder="sk-..." />
                    </SettingRow>
                  </Section>

                  <Section title="Mises à jour (Desktop)">
                    <SettingRow label="Mises à jour automatiques">
                      <ToggleSwitch
                        checked={autoUpdateEnabled}
                        onChange={() => handleAutoUpdateToggle(!autoUpdateEnabled)}
                      />
                    </SettingRow>
                    <SettingRow label="Vérifier maintenant">
                      <button
                        onClick={handleCheckNow}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                        style={{ background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                        disabled={updateCheckState === 'checking'}
                      >
                        <RefreshCw size={12} className={updateCheckState === 'checking' ? 'animate-spin' : ''} />
                        {updateCheckState === 'checking' && 'Vérification...'}
                        {updateCheckState === 'available' && 'Mise à jour disponible'}
                        {updateCheckState === 'latest' && 'À jour'}
                        {updateCheckState === 'idle' && 'Vérifier'}
                      </button>
                    </SettingRow>
                  </Section>
                </>
              )}
            </div>
          )}

          {/* À propos compact */}
          <footer className="pt-2 pb-6 text-xs flex items-center justify-between" style={{ color: 'var(--color-text-tertiary)' }}>
            <span>OpenJarvis — Assistant personnel intelligent</span>
            <a
              href="https://openjarvis.stanford.edu/"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--color-accent)' }}
            >
              Documentation
            </a>
          </footer>
        </div>
      </div>
    </div>
  );
}
