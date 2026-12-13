import React, { useState, useEffect } from 'react';
import {
  WifiOff,
  MessageSquare,
  LayoutGrid,
  Radio,
} from 'lucide-react';
import { useAppStore } from '../../lib/store';
import type { JarvisCoreState } from './JarvisNeuralCore';

interface JarvisHeaderHUDProps {
  systemState: JarvisCoreState;
  viewMode: 'hud' | 'chat';
  onToggleViewMode: () => void;
  ecoMode?: boolean;
  onToggleEcoMode?: () => void;
  onOpenPermissionCenter?: () => void;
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
  wakeWordEnabled = true,
  onToggleWakeWord,
  onOpenWakeWordTester,
  className = '',
}) => {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const getActiveStatusDisplay = () => {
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
        return { text: 'Erreur', color: 'text-rose-400' };
      default:
        return null;
    }
  };

  const status = getActiveStatusDisplay();

  return (
    <header
      className={`w-full pr-4 ${
        sidebarOpen ? 'pl-4' : 'pl-14'
      } py-2.5 bg-slate-950/85 border-b border-slate-800/80 backdrop-blur-xl flex items-center justify-between gap-3 text-xs select-none relative z-30 transition-all ${className}`}
    >
      {/* Left: Brand & active state only */}
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-base font-bold tracking-wide text-cyan-400 whitespace-nowrap shrink-0">
          J.A.R.V.I.S.
        </span>
        {status && (
          <span className={`text-xs font-medium whitespace-nowrap shrink-0 ${status.color}`}>
            · {status.text}
          </span>
        )}
        {!isOnline && (
          <span className="flex items-center gap-1 text-rose-400 text-xs whitespace-nowrap">
            <WifiOff className="w-3.5 h-3.5" />
            <span>Hors-ligne</span>
          </span>
        )}
      </div>

      {/* Right: Essential controls */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleWakeWord || onOpenWakeWordTester}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            wakeWordEnabled
              ? 'bg-cyan-500/10 hover:bg-cyan-500/20 border-cyan-500/30 text-cyan-300'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-400'
          }`}
          title={wakeWordEnabled ? 'Mot-clé vocal activé' : 'Mot-clé vocal désactivé'}
        >
          <Radio className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Mot-clé</span>
          <span>{wakeWordEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleViewMode}
          className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Basculer entre l'assistant vocal et la discussion écrite"
        >
          {viewMode === 'hud' ? (
            <>
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Discussion</span>
            </>
          ) : (
            <>
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Assistant</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
