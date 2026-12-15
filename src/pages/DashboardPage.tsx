import { useEffect, useState } from 'react';
import {
  RefreshCw,
  Sun,
  Calendar,
  Send,
  Radio,
  Brain,
  Volume2,
} from 'lucide-react';
import { useAppStore } from '../lib/store';
import { fetchServerInfo, fetchMorningBriefing, executeVoiceAction } from '../lib/api';

export function DashboardPage() {
  const models = useAppStore((s) => s.models);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const morningBriefing = useAppStore((s) => s.morningBriefing);
  const setServerInfo = useAppStore((s) => s.setServerInfo);
  const setMorningBriefing = useAppStore((s) => s.setMorningBriefing);

  const [loading, setLoading] = useState(false);
  const [testCmd, setTestCmd] = useState('');
  const [actionResult, setActionResult] = useState<any>(null);
  const [executing, setExecuting] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const [sInfo, briefing] = await Promise.all([
        fetchServerInfo(),
        fetchMorningBriefing().catch(() => null),
      ]);
      setServerInfo(sInfo);
      if (briefing) setMorningBriefing(briefing);
    } catch (e) {
      console.warn('Dashboard refresh failed', e);
    } finally {
      setLoading(false);
    }
  };

  const handleTestCommand = async (cmdToRun?: string) => {
    const cmd = (cmdToRun || testCmd).trim();
    if (!cmd) return;
    setExecuting(true);
    try {
      const res = await executeVoiceAction(cmd);
      setActionResult(res);
    } catch (err: any) {
      setActionResult({ status: 'error', message: err?.message || "Erreur d'exécution" });
    } finally {
      setExecuting(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  return (
    <div
      className="flex-1 overflow-y-auto p-4 md:p-8"
      style={{ backgroundColor: 'var(--color-bg-primary)', color: 'var(--color-text)' }}
    >
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
              Résumé quotidien
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Briefing du jour et commandes rapides
            </p>
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
        </div>

        {/* Morning Briefing */}
        {morningBriefing && (
          <div
            className="p-5 rounded-xl space-y-4"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
            }}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-medium" style={{ color: 'var(--color-accent)' }}>
                  Briefing du jour
                </div>
                <h2 className="text-lg font-semibold" style={{ color: 'var(--color-text)' }}>
                  {morningBriefing.greeting}
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
                  {morningBriefing.spokenSummary}
                </p>
              </div>

              <button
                type="button"
                onClick={() => handleTestCommand('Donne-moi le briefing du matin')}
                className="px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-2 shrink-0 cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                <Volume2 className="w-4 h-4" />
                <span>Écouter</span>
              </button>
            </div>

            <div
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 text-xs"
              style={{ borderTop: '1px solid var(--color-border-subtle)' }}
            >
              <div
                className="p-3 rounded-xl flex items-start gap-2.5"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                <Sun className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                <div>
                  <span className="font-semibold block" style={{ color: 'var(--color-text)' }}>
                    Météo {morningBriefing.weather.location}
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {morningBriefing.weather.condition} · {morningBriefing.weather.temperature}
                  </span>
                </div>
              </div>

              <div
                className="p-3 rounded-xl flex items-start gap-2.5"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                <Calendar className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--color-accent)' }} />
                <div>
                  <span className="font-semibold block" style={{ color: 'var(--color-text)' }}>
                    Rappels
                  </span>
                  <span className="text-[11px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                    {morningBriefing.urgentReminders.length} en attente : {morningBriefing.urgentReminders[0]?.title || 'Aucun'}
                  </span>
                </div>
              </div>

              <div
                className="p-3 rounded-xl flex items-start gap-2.5"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border-subtle)',
                }}
              >
                <Brain className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
                <div>
                  <span className="font-semibold block" style={{ color: 'var(--color-text)' }}>
                    Habitudes
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                    {morningBriefing.learnedHabitInsight}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quick Command Box */}
        <div
          className="p-5 rounded-xl space-y-3"
          style={{
            backgroundColor: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
          }}
        >
          <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
            <Radio className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
            Commande rapide
          </h2>

          <div className="flex gap-2">
            <input
              type="text"
              value={testCmd}
              onChange={(e) => setTestCmd(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleTestCommand()}
              placeholder="Ex : Envoie un message à Sophie pour lui dire que j'arrive..."
              className="flex-1 px-3.5 py-2 rounded-lg text-xs focus:outline-none"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            />
            <button
              type="button"
              onClick={() => handleTestCommand()}
              disabled={executing}
              className="px-4 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Exécuter</span>
            </button>
          </div>

          {actionResult && (
            <div
              className="p-3 rounded-lg text-xs"
              style={{
                backgroundColor: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              {actionResult.message}
            </div>
          )}
        </div>

        {/* Model Switcher */}
        {models.length > 0 && (
          <div
            className="p-5 rounded-xl"
            style={{
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
            }}
          >
            <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--color-text)' }}>
              Modèle actif
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {models.map((m) => {
                const isSelected = m.id === selectedModel;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedModel(m.id)}
                    className="p-3 rounded-lg text-left transition-colors cursor-pointer"
                    style={{
                      backgroundColor: isSelected ? 'var(--color-accent-subtle)' : 'var(--color-bg-secondary)',
                      border: `1px solid ${isSelected ? 'var(--color-accent)' : 'var(--color-border)'}`,
                      color: 'var(--color-text)',
                    }}
                  >
                    <div className="font-medium text-xs truncate">{m.name || m.id}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
