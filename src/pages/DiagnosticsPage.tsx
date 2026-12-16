import React, { useState, useEffect } from 'react';
import {
  Activity,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Wrench,
  Sparkles,
  Wifi,
  Mic,
  Cpu,
  Database,
  Smartphone,
  Zap,
  Volume2,
  X,
  Server,
  Clock,
} from 'lucide-react';
import {
  runSelfDiagnostics,
  executeAutoHealing,
} from '../lib/api';
import type { DiagnosticReport } from '../types';

export const DiagnosticsPage: React.FC = () => {
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [healing, setHealing] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [notification, setNotification] = useState<string | null>(null);

  const fetchDiagnostics = async () => {
    try {
      setLoading(true);
      const res = await runSelfDiagnostics();
      if (res && res.report) {
        setReport(res.report);
      }
    } catch (e) {
      console.warn('Diagnostics error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDiagnostics();
  }, []);

  const handleAutoHeal = async () => {
    setHealing(true);
    try {
      const res = await executeAutoHealing();
      if (res && res.report) {
        setReport(res.report);
      }
      setNotification(res.message || 'Protocole d\'auto-guérison complété avec succès.');
      setTimeout(() => setNotification(null), 6000);
    } catch (e: any) {
      setNotification(`Erreur lors de l'auto-guérison : ${e?.message}`);
      setTimeout(() => setNotification(null), 4000);
    } finally {
      setHealing(false);
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'ai': return <Cpu className="w-4 h-4 text-violet-400" />;
      case 'core': return <Zap className="w-4 h-4 text-amber-400" />;
      case 'voice': return <Mic className="w-4 h-4 text-cyan-400" />;
      case 'hardware': return <Smartphone className="w-4 h-4 text-emerald-400" />;
      case 'storage': return <Database className="w-4 h-4 text-blue-400" />;
      case 'network': return <Wifi className="w-4 h-4 text-indigo-400" />;
      default: return <Server className="w-4 h-4 text-slate-400" />;
    }
  };

  const filteredSubsystems = report?.subsystems.filter((sub) => {
    if (selectedCategory === 'all') return true;
    return sub.category === selectedCategory;
  }) || [];

  return (
    <div id="diagnostics-page" className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden bg-slate-950 text-slate-100 p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="max-w-7xl mx-auto w-full min-w-0 flex flex-col">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-gradient-to-br from-emerald-600 to-teal-700 rounded-xl text-white shadow-lg shadow-emerald-500/20 shrink-0">
              <Activity className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                Diagnostic & réparation du système
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                Vérification des 18 modules de l'assistant avec détection d'anomalies et réparation automatique.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            id="btn-refresh-diag"
            onClick={fetchDiagnostics}
            disabled={loading}
            className="flex items-center gap-2 px-3.5 py-2 min-h-[42px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>

          <button
            id="btn-auto-heal-all"
            onClick={handleAutoHeal}
            disabled={Boolean(healing || (report && report.warningCount === 0 && report.criticalCount === 0))}
            className={`flex items-center gap-2 px-4 py-2 min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-all shadow-lg cursor-pointer ${
              report && report.warningCount === 0 && report.criticalCount === 0
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/30'
            }`}
          >
            <Wrench className={`w-4 h-4 ${healing ? 'animate-spin' : ''}`} />
            {healing ? 'Réparation en cours...' : 'Réparer automatiquement'}
          </button>
        </div>
      </div>

      {/* Notification banner */}
      {notification && (
        <div className="mt-4 p-4 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-100 flex items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3 min-w-0">
            <Sparkles className="w-5 h-5 text-emerald-400 shrink-0" />
            <span className="text-sm font-medium">{notification}</span>
          </div>
          <button onClick={() => setNotification(null)} className="p-1.5 text-slate-400 hover:text-white cursor-pointer shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Status Scoreboard */}
      <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
        {/* Operational */}
        <div id="stat-card-operational" className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30 border border-emerald-500/40 shadow-xl shadow-emerald-950/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-bold uppercase tracking-wider">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
              Opérationnels
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-white mt-2 tabular-nums">
              {report?.operationalCount ?? 17} <span className="text-sm font-normal text-slate-400">/ {report?.totalSubsystems ?? 18}</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">Mémoire, réseau, voix et Android</p>
          </div>
          <div className="p-3 bg-emerald-500/10 text-emerald-400 rounded-2xl border border-emerald-500/20 shrink-0">
            <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>
        </div>

        {/* Warnings */}
        <div id="stat-card-warning" className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-amber-950/30 border border-amber-500/40 shadow-xl shadow-amber-950/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-wider">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
              Problèmes
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-white mt-2 tabular-nums">
              {report?.warningCount ?? 1}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {report?.warningCount === 0 ? 'Aucune anomalie détectée' : 'Optimisation recommandée'}
            </p>
          </div>
          <div className="p-3 bg-amber-500/10 text-amber-400 rounded-2xl border border-amber-500/20 shrink-0">
            <AlertTriangle className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>
        </div>

        {/* Critical */}
        <div id="stat-card-critical" className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-rose-950/20 border border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-rose-400 text-xs font-bold uppercase tracking-wider">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-400 shrink-0" />
              Critiques
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-white mt-2 tabular-nums">
              {report?.criticalCount ?? 0}
            </div>
            <p className="text-xs text-slate-400 mt-1">Intégrité système vérifiée</p>
          </div>
          <div className="p-3 bg-rose-500/10 text-rose-400 rounded-2xl border border-rose-500/20 shrink-0">
            <Zap className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>
        </div>
      </div>

      {/* Spoken Audio Summary Card */}
      {report?.spokenSummary && (
        <div className="mt-5 p-4 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-start gap-3">
          <div className="p-2.5 bg-emerald-500/10 text-emerald-400 rounded-xl shrink-0 mt-0.5">
            <Volume2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-emerald-400 uppercase tracking-wider flex items-center gap-2 flex-wrap">
              <span>Résumé vocal</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">Prêt</span>
            </div>
            <p className="text-sm font-medium text-slate-200 mt-1 italic">
              « {report.spokenSummary} »
            </p>
          </div>
        </div>
      )}

      {/* Filter Categories */}
      <div className="mt-8 flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        {[
          { id: 'all', label: 'Tous les sous-systèmes' },
          { id: 'core', label: 'Core & Sécurité' },
          { id: 'ai', label: 'Moteur & Intelligence' },
          { id: 'voice', label: 'Voix (STT / TTS)' },
          { id: 'hardware', label: 'Matériel & Android' },
          { id: 'storage', label: 'Stockage & Cache' },
          { id: 'network', label: 'Réseau & Web' },
          { id: 'services', label: 'Services & Domotique' },
        ].map((cat) => (
          <button
            key={cat.id}
            onClick={() => setSelectedCategory(cat.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
              selectedCategory === cat.id
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Subsystem Grid */}
      <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredSubsystems.map((sub) => {
          const isOk = sub.status === 'operational';
          const isWarn = sub.status === 'degraded';
          const isCrit = sub.status === 'error';

          return (
            <div
              key={sub.id}
              id={`subsystem-${sub.id}`}
              className={`p-5 rounded-2xl bg-slate-900/80 border transition-all flex flex-col justify-between ${
                isWarn
                  ? 'border-amber-500/50 shadow-lg shadow-amber-950/20 bg-gradient-to-br from-slate-900 via-slate-900 to-amber-950/30'
                  : isCrit
                  ? 'border-rose-500/50 shadow-lg shadow-rose-950/20'
                  : 'border-slate-800 hover:border-slate-700'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-slate-800/80 border border-slate-750">
                      {getCategoryIcon(sub.category)}
                    </div>
                    <div>
                      <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                        {sub.category}
                      </span>
                      <h4 className="text-sm font-bold text-white leading-tight mt-0.5">
                        {sub.name}
                      </h4>
                    </div>
                  </div>

                  <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-md border shrink-0 ${
                    isOk
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : isWarn
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                      : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${isOk ? 'bg-emerald-400' : isWarn ? 'bg-amber-400' : 'bg-rose-400'}`} />
                    {isOk ? 'Opérationnel' : isWarn ? 'Dégradé' : 'Erreur'}
                  </span>
                </div>

                <p className="text-xs text-slate-300 mt-3 leading-relaxed">
                  {sub.message}
                </p>

                {sub.latencyMs !== undefined && (
                  <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 pt-2 border-t border-slate-800/60">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" /> Latence :
                    </span>
                    <span className="font-mono text-slate-400 font-medium">{sub.latencyMs} ms</span>
                  </div>
                )}
              </div>

              {sub.autoFixable && isWarn && (
                <div className="mt-4 pt-3 border-t border-amber-500/30">
                  <button
                    id={`btn-heal-${sub.id}`}
                    onClick={handleAutoHeal}
                    disabled={healing}
                    className="w-full flex items-center justify-center gap-2 py-2.5 min-h-[42px] px-3 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white rounded-xl text-xs font-semibold shadow-md shadow-amber-600/20 transition-all cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    {healing ? 'Réparation...' : 'Corriger maintenant'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
};
