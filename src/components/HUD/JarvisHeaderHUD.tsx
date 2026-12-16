import React, { useState, useEffect } from 'react';
import {
  WifiOff,
  MessageSquare,
  LayoutGrid,
  Radio,
  SlidersHorizontal,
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
  onOpenHologramStudio?: () => void;
  onOpenSettingsHUD?: () => void;
  className?: string;
}

export const JarvisHeaderHUD: React.FC<JarvisHeaderHUDProps> = ({
  systemState,
  viewMode,
  onToggleViewMode,
  wakeWordEnabled = true,
  onToggleWakeWord,
  onOpenSettingsHUD,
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

  const getActiveStatusLabel = () => {
    switch (systemState) {
      case 'listening':
      case 'listening_command':
      case 'listening_for_wake_word':
        return { text: 'Écoute active', color: 'var(--color-success)' };
      case 'thinking':
        return { text: 'Réflexion', color: 'var(--color-warning)' };
      case 'speaking':
        return { text: 'Réponse vocale', color: 'var(--color-accent)' };
      case 'executing':
        return { text: 'Exécution', color: 'var(--color-accent)' };
      case 'error':
        return { text: 'Erreur', color: 'var(--color-error)' };
      default:
        return null;
    }
  };

  const status = getActiveStatusLabel();

  return (
    <header
      className={`h-14 md:h-12 w-full pr-3 sm:pr-4 ${
        sidebarOpen ? 'pl-3 sm:pl-4' : 'pl-14'
      } flex items-center justify-between gap-2 sm:gap-3 text-xs select-none relative z-30 transition-all shrink-0 ${className}`}
      style={{
        backgroundColor: 'var(--color-surface)',
        borderBottom: '1px solid var(--color-border)',
      }}
    >
      {/* Left: Workspace Title & Active State */}
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="text-sm font-semibold tracking-tight whitespace-nowrap truncate"
          style={{ color: 'var(--color-text)', fontFamily: 'var(--font-display)' }}
        >
          Assistant
        </span>
        {status && (
          <span
            className="text-xs font-medium whitespace-nowrap truncate"
            style={{ color: status.color }}
          >
            · {status.text}
          </span>
        )}
        {!isOnline && (
          <span
            className="flex items-center gap-1 text-xs whitespace-nowrap shrink-0"
            style={{ color: 'var(--color-error)' }}
            title="Hors ligne"
          >
            <WifiOff className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Hors ligne</span>
          </span>
        )}
      </div>

      {/* Right: Clean Single-Line Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleWakeWord}
          className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] md:min-h-0 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          style={{
            backgroundColor: wakeWordEnabled ? 'var(--color-accent-subtle)' : 'var(--color-bg-secondary)',
            border: `1px solid ${wakeWordEnabled ? 'var(--color-accent)' : 'var(--color-border)'}`,
            color: wakeWordEnabled ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
          title={wakeWordEnabled ? 'Mot-clé vocal activé' : 'Mot-clé vocal désactivé'}
        >
          <Radio className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Mot-clé</span>
          <span>{wakeWordEnabled ? 'Actif' : 'Inactif'}</span>
        </button>

        {onOpenSettingsHUD && (
          <button
            type="button"
            onClick={onOpenSettingsHUD}
            className="p-2 md:p-1.5 min-h-[38px] min-w-[38px] md:min-h-0 md:min-w-0 flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0 hover:bg-[var(--color-bg-secondary)]"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
            title="Réglages rapides"
            aria-label="Réglages rapides"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleViewMode}
          className="px-3 py-1.5 min-h-[38px] md:min-h-0 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--color-accent)',
            color: 'var(--color-on-accent)',
          }}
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
