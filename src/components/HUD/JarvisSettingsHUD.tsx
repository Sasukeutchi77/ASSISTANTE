import React from 'react';
import { useNavigate } from 'react-router';
import {
  X,
  Cpu,
  Volume2,
  BatteryCharging,
  Zap,
  Globe,
  Sliders,
  Radio,
  ArrowRight,
} from 'lucide-react';
import { useAppStore } from '../../lib/store';

interface JarvisSettingsHUDProps {
  isOpen: boolean;
  onClose: () => void;
  ecoMode: boolean;
  onToggleEcoMode: (eco: boolean) => void;
  onOpenWakeWordTester?: () => void;
}

export const JarvisSettingsHUD: React.FC<JarvisSettingsHUDProps> = ({
  isOpen,
  onClose,
  ecoMode,
  onToggleEcoMode,
  onOpenWakeWordTester,
}) => {
  const navigate = useNavigate();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const models = useAppStore((s) => s.models);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
      <div
        className="w-full max-w-md rounded-2xl p-5 flex flex-col space-y-4 max-h-[90vh] overflow-y-auto"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          color: 'var(--color-text)',
          boxShadow: 'var(--shadow-md)',
        }}
      >
        <div
          className="flex items-center justify-between pb-3"
          style={{ borderBottom: '1px solid var(--color-border)' }}
        >
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
              Réglages rapides
            </h3>
            <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              Voix, mot-clé et économie d’énergie
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--color-text-secondary)' }}>
              <Globe className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} /> Langue
            </label>
            <select
              value={settings.voiceLanguage}
              onChange={(e) => updateSettings({ voiceLanguage: e.target.value })}
              className="w-full px-3 py-2 rounded-lg text-xs outline-none"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              <option value="fr-FR">Français</option>
              <option value="en-US">English (US)</option>
              <option value="es-ES">Español</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--color-text-secondary)' }}>
                <Volume2 className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} /> Vitesse
              </label>
              <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--color-accent)' }}>
                {settings.voiceRate}x
              </span>
            </div>
            <input
              type="range"
              min="0.80"
              max="1.30"
              step="0.05"
              value={settings.voiceRate}
              onChange={(e) => updateSettings({ voiceRate: parseFloat(e.target.value) })}
              className="w-full accent-[var(--color-accent)] mt-2"
            />
          </div>
        </div>

        <div
          className="flex items-center justify-between py-2.5"
          style={{
            borderTop: '1px solid var(--color-border-subtle)',
            borderBottom: '1px solid var(--color-border-subtle)',
          }}
        >
          <span className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
            Lire les réponses à voix haute
          </span>
          <button
            type="button"
            onClick={() => updateSettings({ autoVocalize: !settings.autoVocalize })}
            className="px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            style={{
              backgroundColor: settings.autoVocalize ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
              color: settings.autoVocalize ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
              border: `1px solid ${settings.autoVocalize ? 'var(--color-accent)' : 'var(--color-border)'}`,
            }}
          >
            {settings.autoVocalize ? 'Activé' : 'Désactivé'}
          </button>
        </div>

        <div
          className="p-3.5 rounded-xl space-y-3"
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            border: '1px solid var(--color-border)',
          }}
        >
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                Mot-clé « Hey JARVIS »
              </h4>
              <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                Déclencher l’assistant à la voix
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ wakeWordEnabled: settings.wakeWordEnabled === false })}
              className="px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer"
              style={{
                backgroundColor: settings.wakeWordEnabled !== false ? 'var(--color-accent)' : 'var(--color-surface)',
                color: settings.wakeWordEnabled !== false ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
                border: `1px solid ${settings.wakeWordEnabled !== false ? 'var(--color-accent)' : 'var(--color-border)'}`,
              }}
            >
              {settings.wakeWordEnabled !== false ? 'Activé' : 'Désactivé'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] flex items-center gap-1" style={{ color: 'var(--color-text-secondary)' }}>
                <Radio className="w-3 h-3" style={{ color: 'var(--color-accent)' }} /> Phrase d’appel
              </label>
              <select
                value={settings.wakeWord || 'Hey JARVIS'}
                onChange={(e) => updateSettings({ wakeWord: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs outline-none"
                style={{
                  backgroundColor: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text)',
                }}
              >
                <option value="Hey JARVIS">"Hey JARVIS"</option>
                <option value="JARVIS">"JARVIS"</option>
                <option value="Dis JARVIS">"Dis JARVIS"</option>
                <option value="OK JARVIS">"OK JARVIS"</option>
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] flex items-center gap-1" style={{ color: 'var(--color-text-secondary)' }}>
                  <Sliders className="w-3 h-3" style={{ color: 'var(--color-accent)' }} /> Sensibilité
                </label>
                <span className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--color-accent)' }}>
                  {Math.round((settings.wakeWordSensitivity || 0.85) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min="0.30"
                max="1.00"
                step="0.05"
                value={settings.wakeWordSensitivity || 0.85}
                onChange={(e) => updateSettings({ wakeWordSensitivity: parseFloat(e.target.value) })}
                className="w-full accent-[var(--color-accent)] mt-1.5"
              />
            </div>
          </div>

          {onOpenWakeWordTester && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWakeWordTester();
              }}
              className="w-full py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              style={{
                backgroundColor: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-accent)',
              }}
            >
              <Zap className="w-3.5 h-3.5" />
              Tester la détection vocale
            </button>
          )}
        </div>

        <div className="space-y-3">
          <div
            className="flex items-center justify-between p-3 rounded-xl"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <BatteryCharging
                className="w-4 h-4"
                style={{ color: ecoMode ? 'var(--color-success)' : 'var(--color-text-tertiary)' }}
              />
              <div>
                <h4 className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                  Mode économie d’énergie
                </h4>
                <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  Allège les animations visuelles
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleEcoMode(!ecoMode)}
              className="px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer"
              style={{
                backgroundColor: ecoMode ? 'var(--color-success)' : 'var(--color-surface)',
                color: ecoMode ? '#ffffff' : 'var(--color-text-secondary)',
                border: `1px solid ${ecoMode ? 'var(--color-success)' : 'var(--color-border)'}`,
              }}
            >
              {ecoMode ? 'Activé' : 'Désactivé'}
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--color-text-secondary)' }}>
              <Cpu className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} /> Modèle
            </label>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs outline-none"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              {models.length > 0 ? (
                models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name || m.id}
                  </option>
                ))
              ) : (
                <>
                  <option value="grok-4.7">xAI Grok 4.7 (Principal)</option>
                  <option value="grok-4">xAI Grok 4</option>
                  <option value="grok-3">xAI Grok 3</option>
                  <option value="grok-3-mini">xAI Grok 3 Mini (Rapide)</option>
                </>
              )}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              navigate('/settings');
            }}
            className="px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            <span>Tous les paramètres</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2 rounded-lg font-medium text-xs transition-opacity hover:opacity-90 cursor-pointer"
            style={{
              backgroundColor: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            Terminer
          </button>
        </div>
      </div>
    </div>
  );
};
