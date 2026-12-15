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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-5 shadow-2xl flex flex-col space-y-4 text-slate-200 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-100">Réglages rapides</h3>
            <p className="text-xs text-slate-400">Voix, mot-clé et économie d'énergie</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Language & Speech Rate */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-cyan-400" /> Langue
            </label>
            <select
              value={settings.voiceLanguage}
              onChange={(e) => updateSettings({ voiceLanguage: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 outline-none"
            >
              <option value="fr-FR">Français</option>
              <option value="en-US">English (US)</option>
              <option value="es-ES">Español</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-cyan-400" /> Vitesse
              </label>
              <span className="text-xs font-mono text-cyan-400 tabular-nums">{settings.voiceRate}x</span>
            </div>
            <input
              type="range"
              min="0.80"
              max="1.30"
              step="0.05"
              value={settings.voiceRate}
              onChange={(e) => updateSettings({ voiceRate: parseFloat(e.target.value) })}
              className="w-full accent-cyan-500 mt-2"
            />
          </div>
        </div>

        {/* Auto Vocalize */}
        <div className="flex items-center justify-between py-2 border-t border-b border-slate-800/80">
          <span className="text-xs font-medium text-slate-200">Lire les réponses à voix haute</span>
          <button
            type="button"
            onClick={() => updateSettings({ autoVocalize: !settings.autoVocalize })}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              settings.autoVocalize
                ? 'bg-cyan-500 text-slate-950'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {settings.autoVocalize ? 'Activé' : 'Désactivé'}
          </button>
        </div>

        {/* Wake Word */}
        <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-semibold text-slate-200">Mot-clé « Hey JARVIS »</h4>
              <p className="text-[11px] text-slate-400">Déclencher l'assistant à la voix</p>
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ wakeWordEnabled: settings.wakeWordEnabled === false })}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                settings.wakeWordEnabled !== false
                  ? 'bg-cyan-500 text-slate-950'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {settings.wakeWordEnabled !== false ? 'Activé' : 'Désactivé'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 flex items-center gap-1">
                <Radio className="w-3 h-3 text-cyan-400" /> Phrase d'appel
              </label>
              <select
                value={settings.wakeWord || 'Hey JARVIS'}
                onChange={(e) => updateSettings({ wakeWord: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200 outline-none"
              >
                <option value="Hey JARVIS">"Hey JARVIS"</option>
                <option value="JARVIS">"JARVIS"</option>
                <option value="Dis JARVIS">"Dis JARVIS"</option>
                <option value="OK JARVIS">"OK JARVIS"</option>
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Sliders className="w-3 h-3 text-cyan-400" /> Sensibilité
                </label>
                <span className="text-[11px] font-mono text-cyan-400 tabular-nums">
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
                className="w-full accent-cyan-500 mt-1.5"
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
              className="w-full py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-cyan-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 text-cyan-400" />
              Tester la détection vocale
            </button>
          )}
        </div>

        {/* Model & Eco Mode */}
        <div className="space-y-3">
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950/70 border border-slate-800">
            <div className="flex items-center gap-2.5">
              <BatteryCharging className={`w-4 h-4 ${ecoMode ? 'text-emerald-400' : 'text-slate-400'}`} />
              <div>
                <h4 className="text-xs font-medium text-slate-200">Mode économie d'énergie</h4>
                <p className="text-[11px] text-slate-400">Allège les animations visuelles</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleEcoMode(!ecoMode)}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                ecoMode
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {ecoMode ? 'Activé' : 'Désactivé'}
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-cyan-400" /> Modèle
            </label>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 outline-none"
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

        {/* Footer Actions */}
        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              navigate('/settings');
            }}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Tous les paramètres</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer"
          >
            Terminer
          </button>
        </div>
      </div>
    </div>
  );
};
