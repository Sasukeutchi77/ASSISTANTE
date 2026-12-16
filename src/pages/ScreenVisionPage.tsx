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
    label: 'Mode manuel',
    summary: 'Capture et analyse uniquement sur votre demande.',
  },
  {
    id: 'continuous',
    label: 'Mode continu',
    summary: 'Surveillance périodique avec filtrage des écrans inchangés.',
  },
  {
    id: 'smart',
    label: 'Mode intelligent',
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
    <div
      className="flex-1 h-full w-full min-h-0 overflow-y-auto overflow-x-hidden pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      style={{ backgroundColor: 'var(--color-bg-primary)', color: 'var(--color-text)' }}
    >
      <div className="mx-auto max-w-7xl w-full min-w-0 px-3.5 py-5 sm:px-6 lg:px-8 space-y-5 sm:space-y-6">
        {/* Header & Primary Controls */}
        <header
          className="flex flex-col gap-4 pb-5 lg:flex-row lg:items-end lg:justify-between"
          style={{ borderBottom: '1px solid var(--color-border)' }}
        >
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--color-text)' }}>
              Analyse d'écran
            </h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              {STATUS_LABELS[status] || status}
              {' · '}
              {currentModeInfo.label}
              {' · '}
              {state?.config.allowRemoteAi ? 'Analyse en ligne autorisée' : 'Mode local uniquement'}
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
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap"
                style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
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
                  className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium disabled:opacity-50 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  {snap.busyCapture ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
                  Capturer maintenant
                </button>
                {isPaused ? (
                  <button
                    type="button"
                    onClick={() => void screenVisionController.resumeSession()}
                    className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--color-surface)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <Play size={14} />
                    Reprendre
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void screenVisionController.pauseSession()}
                    className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--color-surface)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <Pause size={14} />
                    Suspendre
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void screenVisionController.stopSession()}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-sm font-medium text-red-600 dark:text-red-300 hover:bg-red-500/15 transition-colors cursor-pointer whitespace-nowrap"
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
          <div className="flex items-start gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-200">
            <WifiOff size={17} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Connexion réseau indisponible</p>
              <p className="text-xs opacity-85 mt-0.5">
                L’observation et le filtrage local restent utilisables, mais l’analyse avancée est indisponible hors ligne.
              </p>
            </div>
          </div>
        )}

        {snap.localError && (
          <div className="flex items-start gap-3 rounded-lg border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            <span>{snap.localError}</span>
          </div>
        )}

        {status === 'blocked_privacy' && state?.lastPrivacyBlockReason && (
          <div className="flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
            <ShieldAlert size={18} className="mt-0.5 text-red-500 shrink-0" />
            <div>
              <p className="font-medium">Capture bloquée automatiquement</p>
              <p className="text-xs opacity-90 mt-0.5">{state.lastPrivacyBlockReason}</p>
            </div>
          </div>
        )}

        {/* Mode & Source Toolbar */}
        <section className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div
            className="grid grid-cols-3 sm:inline-flex rounded-lg p-1 w-full md:w-auto gap-1"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            {MODE_OPTIONS.map((opt) => {
              const active = selectedMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleModeSelect(opt.id)}
                  className="rounded-md px-2 sm:px-3 py-2 min-h-[38px] text-[11px] sm:text-xs font-medium transition-colors cursor-pointer text-center truncate"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--color-accent-subtle)',
                          color: 'var(--color-accent)',
                          border: '1px solid var(--color-accent)',
                        }
                      : {
                          color: 'var(--color-text-secondary)',
                          border: '1px solid transparent',
                        }
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            className="inline-flex rounded-lg p-1 w-full md:w-auto"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <button
              type="button"
              disabled={isSessionOpen}
              onClick={() => void handleSourceSelect('browser_display')}
              className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                isSessionOpen ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              }`}
              style={
                selectedSource === 'browser_display'
                  ? { backgroundColor: 'var(--color-bg-secondary)', color: 'var(--color-text)' }
                  : { color: 'var(--color-text-secondary)' }
              }
            >
              <Monitor size={13} />
              Partage navigateur
            </button>
            <button
              type="button"
              disabled={isSessionOpen}
              onClick={() => void handleSourceSelect('android_bridge')}
              className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                isSessionOpen ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              }`}
              style={
                selectedSource === 'android_bridge'
                  ? { backgroundColor: 'var(--color-bg-secondary)', color: 'var(--color-text)' }
                  : { color: 'var(--color-text-secondary)' }
              }
            >
              <Smartphone size={13} />
              Terminal Android
            </button>
          </div>
        </section>

        <p className="text-xs -mt-3" style={{ color: 'var(--color-text-secondary)' }}>
          {currentModeInfo.summary}
        </p>

        {/* Main 12-col Split: Live Preview (left) + Analysis & Q&A (right) */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Live Viewport & Runtime Settings */}
          <div className="lg:col-span-7 space-y-5">
            <div
              className="overflow-hidden rounded-xl"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                style={{ borderBottom: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Eye size={14} style={{ color: 'var(--color-accent)' }} className="shrink-0" />
                  <span className="font-medium truncate" style={{ color: 'var(--color-text)' }}>
                    {state?.activeAppTitle || 'Aucune surface observée'}
                  </span>
                  {state?.activePackage && (
                    <span
                      className="font-mono text-[11px] truncate hidden sm:inline"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      {state.activePackage}
                    </span>
                  )}
                </div>
                <div
                  className="font-mono text-[11px] tabular-nums whitespace-nowrap"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {state?.width && state?.height
                    ? `${state.width}×${state.height} · ${state.orientation === 'landscape' ? 'paysage' : 'portrait'}`
                    : '—'}
                </div>
              </div>

              <div
                className="relative flex aspect-video w-full items-center justify-center"
                style={{ backgroundColor: 'var(--color-bg-secondary)' }}
              >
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
                        <ShieldAlert size={28} className="mx-auto text-red-500" />
                        <p className="text-sm font-medium text-red-600 dark:text-red-300">
                          Aperçu masqué (contenu protégé)
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                          L’image temporaire a été immédiatement effacée de la mémoire.
                        </p>
                      </>
                    ) : isPaused ? (
                      <>
                        <Pause size={28} className="mx-auto text-amber-500" />
                        <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                          Session suspendue
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                          Aucune capture n’est effectuée pendant la pause. Cliquez sur Reprendre pour continuer.
                        </p>
                      </>
                    ) : isRunning && state?.config.showPreview === false ? (
                      <>
                        <EyeOff size={28} className="mx-auto" style={{ color: 'var(--color-text-tertiary)' }} />
                        <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                          Aperçu visuel désactivé
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                          La session est active sans conservation d’aperçu à l’écran.
                        </p>
                      </>
                    ) : isRunning && selectedSource === 'android_bridge' ? (
                      <>
                        <Smartphone size={28} className="mx-auto" style={{ color: 'var(--color-accent)' }} />
                        <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                          En attente d’une capture Android
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                          Démarrez la lecture d'écran dans l’application Android appairée pour transmettre l’affichage autorisé.
                        </p>
                      </>
                    ) : (
                      <>
                        <Monitor size={28} className="mx-auto" style={{ color: 'var(--color-text-tertiary)' }} />
                        <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                          Aucune capture active
                        </p>
                        <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                          ASSISTANTE n’observe jamais votre écran sans consentement explicite. Cliquez sur Démarrer pour autoriser une session.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[11px] tabular-nums"
                style={{ borderTop: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
              >
                <span>
                  Traitées : <strong style={{ color: 'var(--color-text)' }}>{state?.framesProcessed ?? 0}</strong>
                  {' · '}
                  Ignorées (inchangées) : <strong style={{ color: 'var(--color-text)' }}>{state?.framesSkippedUnchanged ?? 0}</strong>
                  {' · '}
                  Variation : <strong style={{ color: 'var(--color-text)' }}>{Math.round((state?.lastDiffRatio ?? 0) * 100)}%</strong>
                </span>
                <span>Dernière image : {formatTime(state?.lastFrameAt)}</span>
              </div>
            </div>

            {/* Privacy & Performance Settings */}
            <div
              className="rounded-xl p-4 space-y-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-medium flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                  <ShieldCheck size={15} style={{ color: 'var(--color-accent)' }} />
                  Confidentialité et optimisation
                </h2>
                <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                  Stockage permanent désactivé (RAM uniquement)
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label
                  className="flex items-start justify-between gap-3 rounded-lg p-3 cursor-pointer"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}
                >
                  <div className="space-y-0.5 min-w-0">
                    <span className="block text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                      Autoriser l’analyse en ligne
                    </span>
                    <span className="block text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                      Désactivé par défaut. Envoie uniquement les captures filtrées pour obtenir une description avancée.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(state?.config.allowRemoteAi)}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({ allowRemoteAi: e.target.checked })
                    }
                    className="mt-1 h-4 w-4 accent-sky-500 cursor-pointer shrink-0"
                  />
                </label>

                <label
                  className="flex items-start justify-between gap-3 rounded-lg p-3 cursor-pointer"
                  style={{ backgroundColor: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}
                >
                  <div className="space-y-0.5">
                    <span className="block text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                      Afficher l’aperçu en mémoire
                    </span>
                    <span className="block text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                      Purgé instantanément dès la pause, l’arrêt ou la détection d’un écran protégé.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={state?.config.showPreview ?? true}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({ showPreview: e.target.checked })
                    }
                    className="mt-1 h-4 w-4 accent-sky-500 cursor-pointer shrink-0"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                <label className="space-y-1 text-xs">
                  <span style={{ color: 'var(--color-text-secondary)' }}>Intervalle</span>
                  <select
                    value={state?.config.intervalMs ?? 4000}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({ intervalMs: Number(e.target.value) })
                    }
                    className="w-full rounded-lg px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <option value={2000}>Toutes les 2 s</option>
                    <option value={4000}>Toutes les 4 s</option>
                    <option value={6000}>Toutes les 6 s</option>
                    <option value={10000}>Toutes les 10 s</option>
                    <option value={20000}>Toutes les 20 s</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span style={{ color: 'var(--color-text-secondary)' }}>Seuil de changement</span>
                  <select
                    value={state?.config.changeThreshold ?? 0.08}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({
                        changeThreshold: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <option value={0.03}>Sensible (3 %)</option>
                    <option value={0.08}>Équilibré (8 %)</option>
                    <option value={0.15}>Économe (15 %)</option>
                    <option value={0.25}>Changements majeurs (25 %)</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span style={{ color: 'var(--color-text-secondary)' }}>Largeur maximale</span>
                  <select
                    value={state?.config.maxResolution ?? 720}
                    onChange={(e) =>
                      void screenVisionController.updateConfig({
                        maxResolution: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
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
            <div
              className="rounded-xl p-4 space-y-4"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <h2 className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                Interroger l’écran
              </h2>

              <form onSubmit={handleAsk} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ex. : Explique-moi ce qui est affiché…"
                  className="flex-1 min-w-0 w-full rounded-lg px-3 py-2.5 min-h-[42px] text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--color-input-bg)',
                    border: '1px solid var(--color-input-border)',
                    color: 'var(--color-text)',
                  }}
                />
                <button
                  type="submit"
                  disabled={snap.busyAnalyze || !question.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 min-h-[42px] disabled:opacity-45 transition-opacity hover:opacity-90 cursor-pointer shrink-0 text-xs font-medium"
                  style={{ backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                  title="Analyser l’écran"
                >
                  {snap.busyAnalyze ? <Loader2 size={16} className="animate-spin" /> : <Send size={15} />}
                  <span className="sm:hidden">Analyser</span>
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
                    className="rounded-md px-2.5 py-1 text-[11px] transition-colors cursor-pointer"
                    style={{
                      backgroundColor: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {prompt}
                  </button>
                ))}
              </div>

              <div className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--color-border)' }}>
                {displayedAnalysis ? (
                  <>
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      <span>
                        {displayedAnalysis.analysisSource === 'remote_ai'
                          ? 'Analyse distante sécurisée'
                          : displayedAnalysis.analysisSource === 'blocked_privacy'
                            ? 'Bloqué par la protection vie privée'
                            : 'Analyse locale uniquement'}
                      </span>
                      <span className="tabular-nums">
                        {formatTime(displayedAnalysis.timestamp)} · {displayedAnalysis.executionTimeMs} ms
                      </span>
                    </div>

                    <p className="text-sm leading-relaxed" style={{ color: 'var(--color-text)' }}>
                      {displayedAnalysis.explanation}
                    </p>

                    {displayedAnalysis.observedFacts.length > 0 && (
                      <div className="space-y-1.5">
                        <h3
                          className="text-[11px] font-semibold uppercase tracking-wider"
                          style={{ color: 'var(--color-accent)' }}
                        >
                          Éléments réellement observés
                        </h3>
                        <ul className="space-y-1 text-xs list-disc pl-4" style={{ color: 'var(--color-text-secondary)' }}>
                          {displayedAnalysis.observedFacts.map((fact, idx) => (
                            <li key={idx}>{fact}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedAnalysis.hypotheses.length > 0 && (
                      <div className="space-y-1.5">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                          Hypothèses / interprétations
                        </h3>
                        <ul className="space-y-1 text-xs list-disc pl-4" style={{ color: 'var(--color-text-secondary)' }}>
                          {displayedAnalysis.hypotheses.map((hyp, idx) => (
                            <li key={idx}>{hyp}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayedAnalysis.maskedCategories.length > 0 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-300">
                        Données masquées automatiquement : {displayedAnalysis.maskedCategories.join(', ')}.
                      </p>
                    )}

                    {displayedAnalysis.suggestedActions.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <h3
                          className="text-[11px] font-semibold uppercase tracking-wider"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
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
                              className="flex items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs transition-colors cursor-pointer"
                              style={{
                                backgroundColor: 'var(--color-bg-secondary)',
                                border: '1px solid var(--color-border)',
                                color: 'var(--color-text)',
                              }}
                            >
                              <span className="truncate">{act.label}</span>
                              {act.sensitive && (
                                <span className="ml-2 shrink-0 text-[10px] text-amber-600 dark:text-amber-300">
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
                  <p className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                    Aucune analyse pour cette session. Démarrez Screen Vision puis cliquez sur Capturer ou posez une question.
                  </p>
                )}
              </div>
            </div>

            {/* Extracted OCR / Accessibility Text (when available) */}
            {state?.ocrText && (
              <div
                className="rounded-xl p-4 space-y-2"
                style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
              >
                <div
                  className="flex items-center justify-between text-xs"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <span className="font-medium" style={{ color: 'var(--color-text)' }}>
                    Texte extrait (filtré)
                  </span>
                  <span className="font-mono text-[11px]">{state.ocrEngineUsed}</span>
                </div>
                <pre
                  className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg p-2.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    color: 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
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
            <div
              className="rounded-xl p-4 space-y-3"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                  Actions sur l’écran Android
                </h2>
                <span className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                  Contrôle direct
                </span>
              </div>

              <form onSubmit={handleRunAction} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={actionType}
                    onChange={(e) => setActionType(e.target.value as ScreenInteractionType)}
                    className="rounded-lg px-2.5 py-2.5 min-h-[42px] text-xs outline-none w-full"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <option value="click">Cliquer</option>
                    <option value="scroll">Défiler</option>
                    <option value="back">Retour</option>
                    <option value="home">Accueil</option>
                    <option value="recents">Applications récentes</option>
                    <option value="open_app">Ouvrir une application</option>
                    <option value="select_option">Sélectionner une option</option>
                    <option value="fill_field">Remplir un champ</option>
                    <option value="navigate">Naviguer</option>
                  </select>

                  {actionType === 'scroll' || actionType === 'navigate' ? (
                    <select
                      value={actionDirection}
                      onChange={(e) =>
                        setActionDirection(e.target.value as 'up' | 'down' | 'left' | 'right')
                      }
                      className="rounded-lg px-2.5 py-2 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--color-input-bg)',
                        border: '1px solid var(--color-input-border)',
                        color: 'var(--color-text)',
                      }}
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
                      className="rounded-lg px-2.5 py-2 text-xs disabled:opacity-45 outline-none"
                      style={{
                        backgroundColor: 'var(--color-input-bg)',
                        border: '1px solid var(--color-input-border)',
                        color: 'var(--color-text)',
                      }}
                    />
                  )}
                </div>

                {actionType === 'fill_field' && (
                  <input
                    type="text"
                    value={actionText}
                    onChange={(e) => setActionText(e.target.value)}
                    placeholder="Texte à saisir (refusé sur champs mot de passe)"
                    className="w-full rounded-lg px-2.5 py-2 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--color-input-bg)',
                      border: '1px solid var(--color-input-border)',
                      color: 'var(--color-text)',
                    }}
                  />
                )}

                <button
                  type="submit"
                  disabled={snap.busyAction}
                  className="w-full rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text)',
                  }}
                >
                  {snap.busyAction ? 'Envoi en cours…' : 'Demander l’exécution sur Android'}
                </button>
              </form>

              {snap.pendingConfirmation && (
                <div className="rounded-lg border border-amber-500/45 bg-amber-500/10 p-3 space-y-2">
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-200">
                    Confirmation explicite requise
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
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
                      className="rounded-md bg-amber-500 px-3 py-1 text-xs font-medium text-slate-950 hover:bg-amber-400 cursor-pointer"
                    >
                      Confirmer et envoyer
                    </button>
                    <button
                      type="button"
                      onClick={() => screenVisionController.cancelPendingAction()}
                      className="rounded-md px-3 py-1 text-xs cursor-pointer"
                      style={{
                        border: '1px solid var(--color-border)',
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              )}

              {snap.actionFeedback && !snap.pendingConfirmation && (
                <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                  <span className="font-mono" style={{ color: 'var(--color-accent)' }}>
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
            <div
              className="rounded-xl p-4 space-y-3"
              style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                  Autorisations
                </h2>
                <button
                  type="button"
                  onClick={() => void handleOpenAndroidSettings()}
                  className="inline-flex items-center gap-1 text-xs cursor-pointer hover:underline"
                  style={{ color: 'var(--color-accent)' }}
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
                    label: 'Opt-in analyse avancée (optionnel)',
                    ok: Boolean(state?.permissions.remoteAiAuthorized),
                  },
                ].map((perm) => (
                  <li
                    key={perm.label}
                    className="flex items-center justify-between gap-2"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    <span>{perm.label}</span>
                    {perm.ok ? (
                      <CheckCircle2 size={15} className="text-emerald-500 shrink-0" />
                    ) : (
                      <XCircle size={15} className="shrink-0" style={{ color: 'var(--color-text-tertiary)' }} />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* History & Smart Vision Alerts */}
          <div
            className="lg:col-span-7 rounded-xl p-4 flex flex-col"
            style={{ backgroundColor: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div
              className="flex items-center justify-between pb-3 mb-3"
              style={{ borderBottom: '1px solid var(--color-border)' }}
            >
              <div className="flex items-center gap-4 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('history')}
                  className="pb-1 border-b-2 transition-colors cursor-pointer"
                  style={{
                    borderColor: activeFeedTab === 'history' ? 'var(--color-accent)' : 'transparent',
                    color: activeFeedTab === 'history' ? 'var(--color-text)' : 'var(--color-text-secondary)',
                  }}
                >
                  Historique de session ({state?.history.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('events')}
                  className="pb-1 border-b-2 transition-colors cursor-pointer"
                  style={{
                    borderColor: activeFeedTab === 'events' ? 'var(--color-accent)' : 'transparent',
                    color: activeFeedTab === 'events' ? 'var(--color-text)' : 'var(--color-text-secondary)',
                  }}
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
                  className="inline-flex items-center gap-1 text-xs hover:text-red-500 transition-colors cursor-pointer"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <Trash2 size={13} />
                  Effacer
                </button>
              ) : null}
            </div>

            {activeFeedTab === 'history' ? (
              state?.history && state.history.length > 0 ? (
                <div className="divide-y max-h-96 overflow-y-auto" style={{ borderColor: 'var(--color-border-subtle)' }}>
                  {state.history.map((item) => {
                    const selected = displayedAnalysis?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setInspectedRecordId(item.id)}
                        className="w-full py-3 px-2 text-left transition-colors cursor-pointer rounded-md"
                        style={selected ? { backgroundColor: 'var(--color-accent-subtle)' } : undefined}
                      >
                        <div
                          className="flex items-center justify-between gap-2 text-[11px]"
                          style={{ color: 'var(--color-text-secondary)' }}
                        >
                          <span className="truncate font-medium" style={{ color: 'var(--color-text)' }}>
                            {item.appTitle || item.packageName} · {item.mode}
                          </span>
                          <span className="tabular-nums shrink-0">{formatTime(item.timestamp)}</span>
                        </div>
                        <p className="mt-1 text-xs truncate" style={{ color: 'var(--color-text-secondary)' }}>
                          {item.query}
                        </p>
                        <p className="mt-0.5 text-xs line-clamp-2" style={{ color: 'var(--color-text)' }}>
                          {item.explanation}
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="py-10 text-center text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                  Les analyses réalisées pendant cette session apparaîtront ici (mémoire volatile uniquement).
                </p>
              )
            ) : state?.smartEvents && state.smartEvents.length > 0 ? (
              <div className="divide-y max-h-96 overflow-y-auto" style={{ borderColor: 'var(--color-border-subtle)' }}>
                {state.smartEvents.map((evt) => (
                  <div key={evt.id} className="py-3 px-2 space-y-1">
                    <div
                      className="flex items-center justify-between gap-2 text-[11px]"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      <span className="font-medium" style={{ color: 'var(--color-accent)' }}>
                        {evt.title}
                      </span>
                      <span className="tabular-nums shrink-0">{formatTime(evt.timestamp)}</span>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--color-text)' }}>
                      {evt.suggestion}
                    </p>
                    <p className="text-[11px] font-mono" style={{ color: 'var(--color-text-tertiary)' }}>
                      {evt.packageName || evt.appTitle}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-10 text-center text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
                Aucun événement Smart Vision détecté pour le moment.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
