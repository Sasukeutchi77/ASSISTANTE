import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  WifiOff,
  Leaf,
  MessageSquare,
  LayoutGrid,
  Radio,
} from 'lucide-react';
import type { JarvisCoreState } from './JarvisNeuralCore';

interface JarvisHeaderHUDProps {
  systemState: JarvisCoreState;
  viewMode: 'hud' | 'chat';
  onToggleViewMode: () => void;
  ecoMode: boolean;
  onToggleEcoMode: () => void;
  onOpenPermissionCenter: () => void;
  wakeWordEnabled?: boolean;
  onToggleWakeWord?: () => void;
  onOpenWakeWordTester?: () => void;
  onOpenHologramStudio?: () => void;
  className?: string;
}

export const JarvisHeaderHUD: React.FC<JarvisHeaderHUDProps> = ({
  systemState,
  viewMode,
  onToggleViewMode,
  ecoMode,
  onToggleEcoMode,
  onOpenPermissionCenter,
  wakeWordEnabled = true,
  onToggleWakeWord,
  onOpenWakeWordTester,
  className = '',
}) => {
  const [timeStr, setTimeStr] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString('fr-FR', {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    };

    updateClock();
    const interval = setInterval(updateClock, 15000);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const getStatusDisplay = () => {
    switch (systemState) {
      case 'listening':
      case 'listening_command':
      case 'listening_for_wake_word':
        return { text: 'Écoute', color: 'text-emerald-400' };
      case 'thinking':
        return { text: 'Réflexion', color: 'text-amber-400' };
      case 'speaking':
        return { text: 'Parole', color: 'text-cyan-400' };
      case 'executing':
        return { text: 'Action', color: 'text-cyan-300' };
      case 'error':
        return { text: 'Alerte', color: 'text-rose-400' };
      case 'idle':
      default:
        return { text: 'Prêt', color: 'text-cyan-400' };
    }
  };

  const status = getStatusDisplay();

  return (
    <header
      className={`w-full px-4 py-2.5 bg-slate-950/85 border-b border-slate-800/80 backdrop-blur-xl flex items-center justify-between gap-4 text-xs select-none relative z-30 ${className}`}
    >
      {/* Left: Brand & quiet state */}
      <div className="flex items-center gap-3 min-w-0">
        <span className="text-base font-bold tracking-wide text-cyan-400 whitespace-nowrap shrink-0">
          J.A.R.V.I.S.
        </span>
        <span className="text-slate-600 hidden sm:inline" aria-hidden="true">·</span>
        <span className={`text-xs font-medium whitespace-nowrap shrink-0 ${status.color}`}>
          {status.text}
        </span>
        {timeStr && (
          <>
            <span className="text-slate-600 hidden md:inline" aria-hidden="true">·</span>
            <span className="hidden md:inline text-xs text-slate-400 tabular-nums font-mono">
              {timeStr}
            </span>
          </>
        )}
        {!isOnline && (
          <span className="flex items-center gap-1 text-rose-400 text-xs whitespace-nowrap">
            <WifiOff className="w-3.5 h-3.5" />
            <span>Hors-ligne</span>
          </span>
        )}
      </div>

      {/* Right: Clean Single-Line Controls */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleWakeWord || onOpenWakeWordTester}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            wakeWordEnabled
              ? 'bg-cyan-500/10 hover:bg-cyan-500/20 border-cyan-500/30 text-cyan-300'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-400'
          }`}
          title={wakeWordEnabled ? 'Mot-clé « Hey JARVIS » activé' : 'Mot-clé désactivé'}
        >
          <Radio className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Mot-clé</span>
          <span>{wakeWordEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleEcoMode}
          className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
            ecoMode
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
          title={ecoMode ? 'Mode économie activé' : 'Mode économie'}
        >
          <Leaf className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onOpenPermissionCenter}
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Gérer les autorisations"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
          <span>Permissions</span>
        </button>

        <button
          type="button"
          onClick={onToggleViewMode}
          className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Basculer entre l'assistant visuel et le fil de discussion"
        >
          {viewMode === 'hud' ? (
            <>
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Discussion</span>
            </>
          ) : (
            <>
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Vue HUD</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
