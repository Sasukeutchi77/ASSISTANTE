import { useState, useEffect } from 'react';
import { Zap, RefreshCw, Layers, Globe } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface RouterConfig {
  primaryProvider: string;
  secondaryProvider: string;
  fallbackProvider: string;
  timeoutMs: number;
  maxRetries: number;
  preferredModels?: Record<string, string>;
}

export function AiProviderRouterSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [webSearchActive, setWebSearchActive] = useState(false);
  const [activeConfig, setActiveConfig] = useState<RouterConfig>({
    primaryProvider: 'grok',
    secondaryProvider: 'local',
    fallbackProvider: 'local',
    timeoutMs: 20000,
    maxRetries: 2,
  });

  const fetchStatus = async () => {
    try {
      setLoading(true);
      const res = await apiFetch('/api/ai-providers/status');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.providers)) {
          setWebSearchActive(Boolean(data.providers.find((p: any) => p.id === 'tavily_search')?.configured));
        }
        if (data.activeConfig) setActiveConfig(data.activeConfig);
      }
    } catch (e) {
      console.warn('Failed to fetch router status:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  const handleSave = async () => {
    try {
      setSaving(true);
      const res = await apiFetch('/api/ai-providers/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(activeConfig),
      });
      if (res.ok) {
        setSavedMessage('Paramètres de résilience sauvegardés');
        setTimeout(() => setSavedMessage(''), 3500);
      }
    } catch (e) {
      console.error('Failed to save router config:', e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="rounded-xl p-5 mb-5"
      style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
    >
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Layers size={18} className="text-cyan-400" />
          <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Gestion intelligente des requêtes
          </h3>
        </div>
        <button
          onClick={fetchStatus}
          className="p-1 rounded text-xs flex items-center gap-1 opacity-70 hover:opacity-100 cursor-pointer"
          style={{ color: 'var(--color-text-secondary)' }}
          title="Actualiser"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          <span>Actualiser</span>
        </button>
      </div>

      <p className="text-xs mb-4" style={{ color: 'var(--color-text-tertiary)' }}>
        Basculage automatique entre le moteur distant et le traitement local Android selon le besoin.
      </p>

      <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--color-border-subtle)' }}>
        <div
          className="p-3 rounded-lg flex items-center justify-between gap-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <Globe size={16} className="text-emerald-400" />
            <div>
              <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                Recherche Web en direct
              </div>
              <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                Enrichissement automatique pour les questions d’actualité.
              </div>
            </div>
          </div>
          <span
            className="text-[10px] px-2 py-0.5 rounded font-mono font-medium"
            style={{
              background: webSearchActive ? 'rgba(16, 185, 129, 0.15)' : 'rgba(148, 163, 184, 0.15)',
              color: webSearchActive ? '#10b981' : 'var(--color-text-secondary)',
            }}
          >
            {webSearchActive ? 'ACTIF' : 'STANDARD'}
          </span>
        </div>

        {/* Timeout & Retries */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <div>
            <label className="text-[11px] block mb-1" style={{ color: 'var(--color-text-secondary)' }}>
              Délai d’attente maximal (ms)
            </label>
            <input
              type="number"
              value={activeConfig.timeoutMs}
              onChange={(e) => setActiveConfig({ ...activeConfig, timeoutMs: parseInt(e.target.value, 10) || 15000 })}
              className="w-full text-xs px-2.5 py-1.5 rounded-lg outline-none"
              style={{
                background: 'var(--color-bg-tertiary)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </div>

          <div>
            <label className="text-[11px] block mb-1" style={{ color: 'var(--color-text-secondary)' }}>
              Nombre de tentatives max
            </label>
            <input
              type="number"
              value={activeConfig.maxRetries}
              onChange={(e) => setActiveConfig({ ...activeConfig, maxRetries: parseInt(e.target.value, 10) || 2 })}
              className="w-full text-xs px-2.5 py-1.5 rounded-lg outline-none"
              style={{
                background: 'var(--color-bg-tertiary)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            />
          </div>
        </div>

        {/* Save button & status */}
        <div className="flex items-center justify-between pt-3">
          <div className="text-xs">
            {savedMessage && <span style={{ color: 'var(--color-success)' }}>{savedMessage}</span>}
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-xs px-4 py-1.5 rounded-lg font-medium outline-none cursor-pointer flex items-center gap-1.5"
            style={{
              background: 'var(--color-accent, #3b82f6)',
              color: '#ffffff',
            }}
          >
            <Zap size={13} />
            <span>{saving ? 'Enregistrement...' : 'Appliquer'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
