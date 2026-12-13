import { useEffect, useState } from 'react';
import {
  Sparkles,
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
      setActionResult({ status: 'error', message: err?.message || 'Erreur d\'exécution' });
    } finally {
      setExecuting(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-slate-950 text-slate-100">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-100">
              Résumé quotidien
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Briefing du jour et commandes rapides
            </p>
          </div>
          <button
            onClick={refresh}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-cyan-500/40 text-xs text-slate-300 flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
            <span>Actualiser</span>
          </button>
        </div>

        {/* Morning Briefing */}
        {morningBriefing && (
          <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-cyan-400">
                  <Sparkles className="w-4 h-4" />
                  <span>Briefing du jour</span>
                </div>
                <h2 className="text-lg font-semibold text-slate-100">
                  {morningBriefing.greeting}
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {morningBriefing.spokenSummary}
                </p>
              </div>

              <button
                onClick={() => handleTestCommand('Donne-moi le briefing du matin')}
                className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <Volume2 className="w-4 h-4" />
                <span>Écouter</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-800/80 text-xs">
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 flex items-start gap-2.5">
                <Sun className="w-4 h-4 text-amber-400 mt-0.5" />
                <div>
                  <span className="font-semibold text-slate-200 block">Météo {morningBriefing.weather.location}</span>
                  <span className="text-slate-400 text-[11px]">{morningBriefing.weather.condition} · {morningBriefing.weather.temperature}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 flex items-start gap-2.5">
                <Calendar className="w-4 h-4 text-cyan-400 mt-0.5" />
                <div>
                  <span className="font-semibold text-slate-200 block">Rappels</span>
                  <span className="text-slate-400 text-[11px]">
                    {morningBriefing.urgentReminders.length} en attente : {morningBriefing.urgentReminders[0]?.title || 'Aucun'}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 flex items-start gap-2.5">
                <Brain className="w-4 h-4 text-purple-400 mt-0.5" />
                <div>
                  <span className="font-semibold text-slate-200 block">Habitudes</span>
                  <span className="text-slate-400 text-[11px]">{morningBriefing.learnedHabitInsight}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quick Command Box */}
        <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
          <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Radio className="w-4 h-4 text-cyan-400" />
            Commande rapide
          </h2>

          <div className="flex gap-2">
            <input
              type="text"
              value={testCmd}
              onChange={(e) => setTestCmd(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleTestCommand()}
              placeholder="Ex: Envoie un message à Sophie pour lui dire que j'arrive..."
              className="flex-1 px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              onClick={() => handleTestCommand()}
              disabled={executing}
              className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 text-xs font-semibold text-white flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Exécuter</span>
            </button>
          </div>

          {actionResult && (
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200">
              {actionResult.message}
            </div>
          )}
        </div>

        {/* Simple Model Switcher (no quantization/token clutter) */}
        {models.length > 0 && (
          <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800">
            <h2 className="text-sm font-semibold text-slate-200 mb-3">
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
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-cyan-500/10 border-cyan-500/40 text-slate-100'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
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
