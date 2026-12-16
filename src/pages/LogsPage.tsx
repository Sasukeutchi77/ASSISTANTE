import { useState } from 'react';
import { ScrollText, Trash2 } from 'lucide-react';
import { useAppStore } from '../lib/store';

export function LogsPage() {
  const logEntries = useAppStore((s) => s.logEntries);
  const clearLogs = useAppStore((s) => s.clearLogs);
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');

  const filtered = logEntries.filter((l) =>
    levelFilter === 'all' ? true : l.level === levelFilter,
  );

  return (
    <div className="flex-1 w-full h-full min-h-0 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 md:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-slate-950 text-slate-100">
      <div className="max-w-5xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100 flex items-center gap-2.5">
              <ScrollText className="w-6 h-6 text-cyan-400 shrink-0" />
              Journal d’activité
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Suivi des actions exécutées et des événements récents sur votre téléphone.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as any)}
              className="bg-slate-900 border border-slate-800 text-xs rounded-xl px-3 min-h-[40px] text-slate-300 focus:outline-none"
            >
              <option value="all">Tous les niveaux</option>
              <option value="info">Informations</option>
              <option value="warn">Avertissements</option>
              <option value="error">Erreurs</option>
            </select>

            <button
              onClick={clearLogs}
              className="px-3.5 min-h-[40px] rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-xs text-rose-400 flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Effacer</span>
            </button>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/80 border border-slate-800 font-mono text-xs max-h-[600px] overflow-y-auto space-y-2">
          {filtered.length === 0 ? (
            <div className="text-center py-12 text-slate-500">
              Aucun événement enregistré pour le moment.
            </div>
          ) : (
            filtered.map((log, idx) => {
              const isError = log.level === 'error';
              const isWarn = log.level === 'warn';
              return (
                <div
                  key={idx}
                  className="flex flex-wrap sm:flex-nowrap items-start gap-2 py-1.5 px-2 rounded hover:bg-slate-800/40 text-slate-300"
                >
                  <span className="text-slate-500 shrink-0 select-none">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className={`uppercase text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0 ${
                      isError
                        ? 'bg-rose-500/20 text-rose-400'
                        : isWarn
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-cyan-500/20 text-cyan-400'
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="text-slate-400 font-bold text-[10px] uppercase shrink-0">
                    [{log.category}]
                  </span>
                  <span className="flex-1 min-w-0 break-words">{log.message}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
