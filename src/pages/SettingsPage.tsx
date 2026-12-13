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
} from 'lucide-react';
import { useAppStore, type ThemeMode } from '../lib/store';
import {
  getMemoryStats,
  isTauri,
  apiFetch,
} from '../lib/api';
import { isAutoUpdateDisabled, setAutoUpdateDisabled } from '../components/Desktop/UpdateChecker';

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
  const jarvisAuthEnabled = useAppStore((s) => s.jarvisAuthEnabled);
  const jarvisSecurityCode = useAppStore((s) => s.jarvisSecurityCode);
  const jarvisIsLocked = useAppStore((s) => s.jarvisIsLocked);
  const setJarvisAuthEnabled = useAppStore((s) => s.setJarvisAuthEnabled);
  const setJarvisSecurityCode = useAppStore((s) => s.setJarvisSecurityCode);
  const setIdentityModalOpen = useAppStore((s) => s.setIdentityModalOpen);
  const lockJarvis = useAppStore((s) => s.lockJarvis);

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

  useEffect(() => {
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
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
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
            Affichage, voix, sécurité et sauvegarde de vos échanges.
          </p>
        </header>

        <div className="flex flex-col gap-4">
          {/* Apparence */}
          <Section title="Apparence">
            <SettingRow label="Thème">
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

          {/* Assistant & Voix */}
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

            <SettingRow label="Voix de l'assistant">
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

            <SettingRow label="Mot-clé « Hey JARVIS »" description="Déclencher l'assistant à la voix">
              <ToggleSwitch
                checked={settings.wakeWordEnabled !== false}
                onChange={() => {
                  updateSettings({ wakeWordEnabled: settings.wakeWordEnabled === false });
                  showSaved();
                }}
              />
            </SettingRow>

            <SettingRow label="Écoute continue" description="Enchaîner plusieurs questions sans réappuyer">
              <ToggleSwitch
                checked={!!settings.continuousListening}
                onChange={() => {
                  updateSettings({
                    continuousListening: !settings.continuousListening,
                    autoListening: !settings.continuousListening,
                  });
                  showSaved();
                }}
              />
            </SettingRow>

            <SettingRow label="Vitesse de parole" description={`${(settings.voiceRate || 1.0).toFixed(1)}x`}>
              <input
                type="range"
                min="0.6"
                max="1.6"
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

          {/* Mémoire & Sécurité */}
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
              description="Demander un code avant les actions sensibles"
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
                <SettingRow label="Code secret ou phrase" description="Protège les actions critiques du téléphone">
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

          {/* Données */}
          <Section title="Données">
            <SettingRow label="Conversations" description={`${conversations.length} conversations enregistrées`}>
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

            <SettingRow label="Effacer l'historique" description="Supprimer toutes les discussions">
              <button
                onClick={handleClear}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                style={{
                  color: confirmClear ? 'white' : 'var(--color-error)',
                  background: confirmClear ? 'var(--color-error)' : 'transparent',
                  border: '1px solid var(--color-error)',
                }}
              >
                <Trash2 size={12} /> {confirmClear ? 'Confirmer' : 'Effacer'}
              </button>
            </SettingRow>
          </Section>

          {desktopMode && (
            <Section title="Mises à jour">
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
          )}
        </div>
      </div>
    </div>
  );
}
