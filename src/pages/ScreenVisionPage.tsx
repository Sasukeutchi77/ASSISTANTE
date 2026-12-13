import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Monitor,
  Pause,
  Play,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  screenVisionController,
  type ScreenVisionControllerSnapshot,
} from '../lib/android/screen/screen-vision-controller';
import { jarvisPermissionManager } from '../lib/android/jarvis-permission-manager';
import type {
  ScreenInteractionType,
  ScreenVisionAnalysisRecord,
  ScreenVisionMode,
  ScreenVisionSource,
} from '../lib/android/screen/types';

const MODE_OPTIONS: Array<{ id: ScreenVisionMode; label: string; summary: string }> = [
  {
    id: 'manual',
    label: 'Manual Vision',
    summary: 'Capture et analyse uniquement sur votre demande.',
  },
  {
    id: 'continuous',
    label: 'Continuous Vision',
    summary: 'Surveillance périodique avec filtrage des écrans inchangés.',
  },
  {
    id: 'smart',
    label: 'Smart Vision',
    summary: 'Détecte nouvelles apps, erreurs, formulaires et réglages sans action sensible automatique.',
  },
];

const QUICK_PROMPTS = [
  'Que se passe-t-il sur mon écran ?',
  'Explique-moi ce qui est affiché.',
  'Où dois-je cliquer ?',
  'Pourquoi cette erreur apparaît ?',
];

const STATUS_LABELS: Record<string, string> = {
  idle: 'Inactif',
  awaiting_permission: 'En attente d’autorisation',
  active: 'Capture active',
  paused: 'En pause',
  analyzing: 'Analyse en cours',
  blocked_privacy: 'Bloqué (écran protégé)',
  error: 'Erreur',
};

function formatTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const ScreenVisionPage: React.FC = () => {
  const [snap, setSnap] = useState<ScreenVisionControllerSnapshot>(() =>
    screenVisionController.getSnapshot(),
  );
  const [selectedMode, setSelectedMode] = useState<ScreenVisionMode>('manual');
  const [selectedSource, setSelectedSource] = useState<ScreenVisionSource>('browser_display');
  const [question, setQuestion] = useState('');
  const [inspectedRecordId, setInspectedRecordId] = useState<string | null>(null);
  const [activeFeedTab, setActiveFeedTab] = useState<'history' | 'events'>('history');

  // Screen interaction form state
  const [actionType, setActionType] = useState<ScreenInteractionType>('click');
  const [actionTarget, setActionTarget] = useState('');
  const [actionDirection, setActionDirection] = useState<'up' | 'down' | 'left' | 'right'>('down');
  const [actionText, setActionText] = useState('');

  useEffect(() => {
    const unsubscribe = screenVisionController.subscribe((next) => {
      setSnap(next);
      if (next.state) {
        setSelectedMode(next.state.config.mode);
        setSelectedSource(next.state.config.source);
      }
    });
    void screenVisionController.refreshState();
    return unsubscribe;
  }, []);

  const state = snap.state;
  const status = state?.status || 'idle';
  const isRunning = status === 'active' || status === 'analyzing' || status === 'blocked_privacy';
  const isPaused = status === 'paused';
  const isSessionOpen = isRunning || isPaused;

  const displayedAnalysis: ScreenVisionAnalysisRecord | null =
    (inspectedRecordId ? state?.history.find((h) => h.id === inspectedRecordId) : null) ||
    state?.latestAnalysis ||
    null;

  const handleModeSelect = async (mode: ScreenVisionMode) => {
    setSelectedMode(mode);
    if (state) {
      await screenVisionController.updateConfig({ mode });
    }
  };

  const handleSourceSelect = async (source: ScreenVisionSource) => {
    if (isSessionOpen) return;
    setSelectedSource(source);
    if (state) {
      await screenVisionController.updateConfig({ source });
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setInspectedRecordId(null);
    await screenVisionController.askQuestion(question);
    setQuestion('');
  };

  const handleRunAction = async (e: React.FormEvent) => {
    e.preventDefault();
    await screenVisionController.requestAction({
      actionType,
      target: actionTarget.trim() || undefined,
      direction: actionType === 'scroll' || actionType === 'navigate' ? actionDirection : undefined,
      textValue: actionType === 'fill_field' ? actionText : undefined,
    });
  };

  const handleOpenAndroidSettings = async () => {
    await jarvisPermissionManager.openSettingsFor('accessibility');
  };

  const currentModeInfo = MODE_OPTIONS.find((m) => m.id === selectedMode) || MODE_OPTIONS[0];

  return (
    <div className="h-full w-full overflow-y-auto bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Header & Primary Controls */}
        <header className="flex flex-col gap-4 border-b border-slate-800/80 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              {isRunning && status !== 'blocked_privacy' && (
                <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 animate-pulse" aria-hidden="true" />
              )}
              <h1 className="text-xl font-semibold tracking-tight text-slate-50">
                Screen Vision
              </h1>
            </div>
            <p className="text-sm text-slate-400">
              {STATUS_LABELS[status] || status}
              {' · '}
              {currentModeInfo.label}
              {' · '}
              {state?.config.allowRemoteAi ? 'IA distante autorisée' : 'Mode local uniquement'}
              {' · '}
              <span className="tabular-nums">
                {state?.connectedDevices.length || 0} appareil Android appairé
              </span>
              {!snap.isOnline && ' · Hors ligne'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isSessionOpen ? (
              <button
                type="button"
                onClick={() =>
                  void screenVisionController.startSession({
                    mode: selectedMode,
                    source: selectedSource,
                  })
                }
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
              >
                <Play size={15} className="fill-current" />
                Démarrer
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={snap.busyCapture || isPaused}
                  onClick={() =>
                    void screenVisionController.captureAndSendNow({
                      forceAnalyze: true,
                      query: 'Décris et explique clairement ce qui est affiché sur mon écran.',
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-3.5 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {snap.busyCapture ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
                  Capturer maintenant
                </button>
                {isPaused ? (
                  <button
                    type="button"
                    onClick={() => void screenVisionController.resumeSession()}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Play size={14} />
                    Reprendre
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void screenVisionController.pauseSession()}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Pause size={14} />
                    Suspendre
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void screenVisionController.stopSession()}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/50 px-3.5 py-2 text-sm font-medium text-red-200 hover:bg-red-900/60 transition-colors cursor-pointer"
                >
                  <Square size={13} className="fill-current" />
                  Arrêter
                </button>
              </>
            )}
          </div>
        </header>

        {/* Contextual Banners (Offline / Error / Privacy Block) */}
        {!snap.isOnline && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
            <WifiOff size={17} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Connexion réseau indisponible</p>
              <p className="text-xs text-amber-200/80 mt-0.5">
                L’observation et le filtrage local restent utilisables, mais l’analyse IA distante est indisponible hors ligne.
              </p>
            </div>
          </div>
        )}

        {snap.localError && (
          <div className="flex items-start gap-3 rounded-lg border border-red-500/35 bg-red-950/35 px-4 py-3 text-sm text-red-200">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            <span>{snap.localError}</span>
          </div>
        )}

        {status === 'blocked_privacy' && state?.lastPrivacyBlockReason && (
          <div className="flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-100">
            <ShieldAlert size={18} className="mt-0.5 text-red-400 shrink-0" />
            <div>
              <p className="font-medium">Capture bloquée automatiquement</p>
              <p className="text-xs text-red-200/90 mt-0.5">{state.lastPrivacyBlockReason}</p>
            </div>
          </div>
        )}

        {/* Mode & Source Toolbar */}
        <section className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/80 p-1 w-full md:w-auto">
            {MODE_OPTIONS.map((opt) => {
              const active = selectedMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleModeSelect(opt.id)}
                  className={`flex-1 md:flex-initial rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/80 p-1 w-full md:w-auto">
            <button
              type="button"
              disabled={isSessionOpen}
              onClick={() => void handleSourceSelect('browser_display')}
              className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedSource === 'browser_display'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              } ${isSessionOpen ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <Monitor size={13} />
              Partage navigateur
            </button>
            <button
              type="button"
              disabled={isSessionOpen}
              onClick={() => void handleSourceSelect('android_bridge')}
              className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedSource === 'android_bridge'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              } ${isSessionOpen ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <Smartphone size={13} />
              Terminal Android
            </button>
          </div>
        </section>

        <p className="text-xs text-slate-400 -mt-3">{currentModeInfo.summary}</p>

        {/* Main 12-col Split: Live Preview (left) + Analysis & Q&A (right) */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Live Viewport & Runtime Settings */}
          <div className="lg:col-span-7 space-y-5">
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5 text-xs text-slate-400">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye size={14} className="text-cyan-400 shrink-0" />
                  <span className="font-medium text-slate-200 truncate">
                    {state?.activeAppTitle || 'Aucune surface observée'}
                  </span>
                  {state?.activePackage && (
                    <span className="font-mono text-[11px] text-slate-500 truncate hidden sm:inline">
                      {state.activePackage}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                  {state?.width && state?.height
                    ? `${state.width}×${state.height} · ${state.orientation === 'landscape' ? 'paysage' : 'portrait'}`
                    : '—'}
                </div>
              </div>

              <div className="relative flex aspect-video w-full items-center justify-center bg-slate-950">
                {state?.previewDataUrl ? (
                  <img
                    src={state.previewDataUrl}
                    alt="Aperçu temps réel autorisé de l’écran"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="max-w-sm px-6 text-center space-y-2">
                    {status === 'blocked_privacy' ? (
                      <>
                        <ShieldAlert size={28} className="mx-auto text-red-400" />
                        <p className="text-sm font-medium text-red-200">Aperçu masqué (contenu protégé)</p>
                        <p className="text-xs text-slate-400">
                          L’image temporaire a été immédiatement effacée de la mémoire.
                        </p>
                      </>
                    ) : isPaused ? (
                      <>
                        <Pause size={28} className="mx-auto text-amber-300" />
                        <p className="text-sm font-medium text-slate-200">Session suspendue</p>
                        <p className="text-xs text-slate-400">
                          Aucune capture n’est effectuée pendant la pause. Cliquez sur Reprendre pour continuer.
                        </p>
                      </>
                    ) : isRunning && state?.config.showPreview === false ? (
                      <>
                        <EyeOff size={28} className="mx-auto text-slate-500" />
                        <p className="text-sm font-medium text-slate-200">Aperçu visuel désactivé</p>
                        <p className="text-xs text-slate-400">
                          La session est active sans conservation d’aperçu à l’écran.
                        </p>
                      </>
                    ) : isRunning && selectedSource === 'android_bridge' ? (
                      <>
                        <Smartphone size={28} className="mx-auto text-cyan-400/80" />
                        <p className="text-sm font-medium text-slate-200">En attente d’une capture Android</p>
                        <p className="text-xs text-slate-400">
                          Démarrez Screen Vision dans l’application Android appairée (MediaProjection) pour transmettre l’écran autorisé.
                        </p>
                      </>
                    ) : (
                      <>
                        <Monitor size={28} className="mx-auto text-slate-600" />
                        <p className="text-sm font-medium text-slate-300">Aucune capture active</p>
                        <p className="text-xs text-slate-500">
                          ASSISTANTE n’observe jamais votre écran sans consentement explicite. Cliquez sur Démarrer pour autoriser une session.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-4 py-2 text-[11px] text-slate-400 tabular-nums">
                <span>
                  Traitées : <strong className="text-slate-200">{state?.framesProcessed ?? 0}</strong>
                  {' · '}
                  Ignorées (inchangées) : <strong className="text-slate-200">{state?.framesSkippedUnchanged ?? 0}</strong>
                  {' · '}
                  Variation : <strong className="text-slate-200">{Math.round((state?.lastDiffRatio ?? 0) * 100)}%</strong>
                </span>
                <span>Dernière image : {formatTime(state?.lastFrameAt)}</span>
              </div>
            </div>

            {/* Privacy & Performance Settings */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-slate-200 flex items-center gap-2">
                  <ShieldCheck size={15} className="text-cyan-400" />
                  Confidentialité et optimisation
                </h2>
                <span className="text-[11px] text-slate-500">Stockage permanent désactivé (RAM uniquement)</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 cursor-pointer">
                  <div className="space-y-0.5">
                    <span className="block text-xs font-medium text-slate-200">
                      Autoriser l’IA distante
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      Désactivé par défaut (local-first). Envoie les captures filtrées au routeur IA serveur pour description avancée.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(state?.config.allowRemoteAi)}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({ allowRemoteAi: e.target.checked })
                    }
                    className="mt-1 h-4 w-4 accent-cyan-400 cursor-pointer shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 cursor-pointer">
                  <div className="space-y-0.5">
                    <span className="block text-xs font-medium text-slate-200">
                      Afficher l’aperçu en mémoire
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      Purgé instantanément dès la pause, l’arrêt ou la détection d’un écran protégé.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={state?.config.showPreview ?? true}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({ showPreview: e.target.checked })
                    }
                    className="mt-1 h-4 w-4 accent-cyan-400 cursor-pointer shrink-0"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">Intervalle</span>
                  <select
                    value={state?.config.intervalMs ?? 4000}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({ intervalMs: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-200 text-xs outline-none focus:border-cyan-500/60"
                  >
                    <option value={2000}>Toutes les 2 s</option>
                    <option value={4000}>Toutes les 4 s</option>
                    <option value={6000}>Toutes les 6 s</option>
                    <option value={10000}>Toutes les 10 s</option>
                    <option value={20000}>Toutes les 20 s</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">Seuil de changement</span>
                  <select
                    value={state?.config.changeThreshold ?? 0.08}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({
                        changeThreshold: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-200 text-xs outline-none focus:border-cyan-500/60"
                  >
                    <option value={0.03}>Sensible (3 %)</option>
                    <option value={0.08}>Équilibré (8 %)</option>
                    <option value={0.15}>Économe (15 %)</option>
                    <option value={0.25}>Changements majeurs (25 %)</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">Largeur maximale</span>
                  <select
                    value={state?.config.maxResolution ?? 720}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({
                        maxResolution: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-200 text-xs outline-none focus:border-cyan-500/60"
                  >
                    <option value={480}>480 px (léger)</option>
                    <option value={720}>720 px (recommandé)</option>
                    <option value={1080}>1080 px (détaillé)</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          {/* Right Column: Question Prompt & Structured Analysis */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
              <h2 className="text-sm font-medium text-slate-100">Interroger l’écran</h2>

              <form onSubmit={handleAsk} className="flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ex. : Explique-moi ce qui est affiché…"
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-500/60"
                />
                <button
                  type="submit"
                  disabled={snap.busyAnalyze || !question.trim()}
                  className="inline-flex items-center justify-center rounded-lg bg-cyan-500 px-3.5 py-2 text-slate-950 hover:bg-cyan-400 disabled:opacity-45 transition-colors cursor-pointer"
                  title="Analyser l’écran"
                >
                  {snap.busyAnalyze ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={snap.busyAnalyze}
                    onClick={() => {
                      setInspectedRecordId(null);
                      void screenVisionController.askQuestion(prompt);
                    }}
                    className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200 transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>

              <div className="border-t border-slate-800 pt-4 space-y-3">
                {displayedAnalysis ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>
                        {displayedAnalysis.analysisSource === 'remote_ai'
                          ? `IA distante · ${displayedAnalysis.modelUsed || displayedAnalysis.providerUsed}`
                          : displayedAnalysis.analysisSource === 'blocked_privacy'
                            ? 'Bloqué par la protection vie privée'
                            : 'Analyse locale uniquement'}
                      </span>
                      <span className="tabular-nums">
                        {formatTime(displayedAnalysis.timestamp)} · {displayedAnalysis.executionTimeMs} ms
                      </span>
                    </div>

                    <p className="text-sm leading-relaxed text-slate-100">
                      {displayedAnalysis.explanation}
                    </p>

                    {displayedAnalysis.observedFacts.length > 0 && (
                      <div className="space-y-1.5">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                          Éléments réellement observés
                        </h3>
                        <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                          {displayedAnalysis.observedFacts.map((fact, idx) => (
                            <li key={idx}>{fact}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedAnalysis.hypotheses.length > 0 && (
                      <div className="space-y-1.5">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                          Hypothèses / interprétations
                        </h3>
                        <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                          {displayedAnalysis.hypotheses.map((hyp, idx) => (
                            <li key={idx}>{hyp}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedAnalysis.maskedCategories.length > 0 && (
                      <p className="text-[11px] text-amber-300/90">
                        Données masquées automatiquement : {displayedAnalysis.maskedCategories.join(', ')}.
                      </p>
                    )}

                    {displayedAnalysis.suggestedActions.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Actions suggérées
                        </h3>
                        <div className="flex flex-col gap-1.5">
                          {displayedAnalysis.suggestedActions.map((act, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                void screenVisionController.requestAction({
                                  actionType: act.actionType,
                                  target: act.target,
                                  direction: act.direction,
                                })
                              }
                              className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-left text-xs text-slate-200 hover:border-cyan-500/40 transition-colors cursor-pointer"
                            >
                              <span className="truncate">{act.label}</span>
                              {act.sensitive && (
                                <span className="ml-2 shrink-0 text-[10px] text-amber-300">
                                  Confirmation requise
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    Aucune analyse pour cette session. Démarrez Screen Vision puis cliquez sur Capturer ou posez une question.
                  </p>
                )}
              </div>
            </div>

            {/* Extracted OCR / Accessibility Text (when available) */}
            {state?.ocrText && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-medium text-slate-200">Texte extrait (filtré)</span>
                  <span className="font-mono text-[11px]">{state.ocrEngineUsed}</span>
                </div>
                <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                  {state.ocrText}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Lower Split: Screen Interactions + Permissions + History / Smart Events */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Interactions & Permissions */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-slate-200">Actions sur l’écran Android</h2>
                <span className="text-[11px] text-slate-500">Via AndroidCommandBridge</span>
              </div>

              <form onSubmit={handleRunAction} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={actionType}
                    onChange={(e) => setActionType(e.target.value as ScreenInteractionType)}
                    className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500/60"
                  >
                    <option value="click">Cliquer (click)</option>
                    <option value="scroll">Défiler (scroll)</option>
                    <option value="back">Retour (back)</option>
                    <option value="home">Accueil (home)</option>
                    <option value="recents">Récents (recents)</option>
                    <option value="open_app">Ouvrir app (open_app)</option>
                    <option value="select_option">Sélectionner option</option>
                    <option value="fill_field">Remplir champ</option>
                    <option value="navigate">Naviguer</option>
                  </select>

                  {actionType === 'scroll' || actionType === 'navigate' ? (
                    <select
                      value={actionDirection}
                      onChange={(e) =>
                        setActionDirection(e.target.value as 'up' | 'down' | 'left' | 'right')
                      }
                      className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500/60"
                    >
                      <option value="down">Vers le bas</option>
                      <option value="up">Vers le haut</option>
                      <option value="left">Vers la gauche</option>
                      <option value="right">Vers la droite</option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={actionTarget}
                      onChange={(e) => setActionTarget(e.target.value)}
                      placeholder={actionType === 'open_app' ? 'com.android.settings' : 'Texte ou ID cible'}
                      disabled={actionType === 'back' || actionType === 'home' || actionType === 'recents'}
                      className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 disabled:opacity-45 outline-none focus:border-cyan-500/60"
                    />
                  )}
                </div>

                {actionType === 'fill_field' && (
                  <input
                    type="text"
                    value={actionText}
                    onChange={(e) => setActionText(e.target.value)}
                    placeholder="Texte à saisir (refusé sur champs mot de passe)"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-500/60"
                  />
                )}

                <button
                  type="submit"
                  disabled={snap.busyAction}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700/80 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {snap.busyAction ? 'Envoi en cours…' : 'Demander l’exécution sur Android'}
                </button>
              </form>

              {snap.pendingConfirmation && (
                <div className="rounded-lg border border-amber-500/45 bg-amber-950/35 p-3 space-y-2">
                  <p className="text-xs font-medium text-amber-200">
                    Confirmation explicite requise
                  </p>
                  <p className="text-[11px] text-amber-100/85">
                    {snap.pendingConfirmation.reason} Action :{' '}
                    <span className="font-mono">
                      {snap.pendingConfirmation.actionType}
                      {snap.pendingConfirmation.target ? ` → ${snap.pendingConfirmation.target}` : ''}
                    </span>
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void screenVisionController.confirmPendingAction()}
                      className="rounded-md bg-amber-400 px-3 py-1 text-xs font-medium text-slate-950 hover:bg-amber-300 cursor-pointer"
                    >
                      Confirmer et envoyer
                    </button>
                    <button
                      type="button"
                      onClick={() => screenVisionController.cancelPendingAction()}
                      className="rounded-md border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              )}

              {snap.actionFeedback && !snap.pendingConfirmation && (
                <p className="text-xs text-slate-300">
                  <span className="font-mono text-cyan-300">
                    [{({
                      requested: 'demandé',
                      dispatched: 'envoyé',
                      executed: 'exécuté',
                      failed: 'échoué',
                      expired: 'expiré',
                      unsupported: 'non supporté',
                      confirmation_required: 'confirmation requise',
                    } as Record<string, string>)[snap.actionFeedback.status] || snap.actionFeedback.status}]
                  </span>{' '}
                  {snap.actionFeedback.message}
                </p>
              )}
            </div>

            {/* Permissions & Requirements */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-slate-200">Autorisations</h2>
                <button
                  type="button"
                  onClick={() => void handleOpenAndroidSettings()}
                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
                >
                  <Settings size={13} />
                  Paramètres Android
                </button>
              </div>

              <ul className="space-y-2 text-xs">
                {[
                  {
                    label: 'Consentement de session Screen Vision',
                    ok: Boolean(state?.permissions.userSessionConsent),
                  },
                  {
                    label: 'API partage d’écran navigateur (getDisplayMedia)',
                    ok: snap.browserCaptureSupported,
                  },
                  {
                    label: 'Terminal Android appairé en ligne',
                    ok: Boolean(state?.permissions.androidDevicePaired),
                  },
                  {
                    label: 'Service d’accessibilité Android actif',
                    ok: Boolean(state?.permissions.androidAccessibilityActive),
                  },
                  {
                    label: 'Opt-in analyse IA distante (optionnel)',
                    ok: Boolean(state?.permissions.remoteAiAuthorized),
                  },
                ].map((perm) => (
                  <li key={perm.label} className="flex items-center justify-between gap-2 text-slate-300">
                    <span>{perm.label}</span>
                    {perm.ok ? (
                      <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle size={15} className="text-slate-600 shrink-0" />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* History & Smart Vision Alerts */}
          <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/50 p-4 flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
              <div className="flex items-center gap-4 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('history')}
                  className={`pb-1 border-b-2 transition-colors cursor-pointer ${
                    activeFeedTab === 'history'
                      ? 'border-cyan-400 text-slate-100'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Historique de session ({state?.history.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('events')}
                  className={`pb-1 border-b-2 transition-colors cursor-pointer ${
                    activeFeedTab === 'events'
                      ? 'border-cyan-400 text-slate-100'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Alertes Smart Vision ({state?.smartEvents.length ?? 0})
                </button>
              </div>

              {(state?.history.length || state?.smartEvents.length) ? (
                <button
                  type="button"
                  onClick={() => {
                    setInspectedRecordId(null);
                    void screenVisionController.clearHistory();
                  }}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-red-300 transition-colors cursor-pointer"
                >
                  <Trash2 size={13} />
                  Effacer
                </button>
              ) : null}
            </div>

            {activeFeedTab === 'history' ? (
              state?.history && state.history.length > 0 ? (
                <div className="divide-y divide-slate-800/80 max-h-96 overflow-y-auto">
                  {state.history.map((item) => {
                    const selected = displayedAnalysis?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setInspectedRecordId(item.id)}
                        className={`w-full py-3 px-2 text-left transition-colors cursor-pointer rounded-md ${
                          selected ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="truncate font-medium text-slate-200">
                            {item.appTitle || item.packageName} · {item.mode}
                          </span>
                          <span className="tabular-nums shrink-0">{formatTime(item.timestamp)}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400 truncate">{item.query}</p>
                        <p className="mt-0.5 text-xs text-slate-300 line-clamp-2">{item.explanation}</p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="py-10 text-center text-xs text-slate-500">
                  Les analyses réalisées pendant cette session apparaîtront ici (mémoire volatile uniquement).
                </p>
              )
            ) : state?.smartEvents && state.smartEvents.length > 0 ? (
              <div className="divide-y divide-slate-800/80 max-h-96 overflow-y-auto">
                {state.smartEvents.map((evt) => (
                  <div key={evt.id} className="py-3 px-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="font-medium text-cyan-300">{evt.title}</span>
                      <span className="tabular-nums shrink-0">{formatTime(evt.timestamp)}</span>
                    </div>
                    <p className="text-xs text-slate-300">{evt.suggestion}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{evt.packageName || evt.appTitle}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-10 text-center text-xs text-slate-500">
                Aucun événement Smart Vision détecté pour le moment.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
