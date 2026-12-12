import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Eye, Pause, ShieldAlert, Square } from 'lucide-react';
import { screenContextProvider } from '../../lib/android/screen/screen-context-provider';
import { ScreenIndicatorState } from '../../lib/android/screen/types';

/**
 * Visible persistent privacy indicator shown whenever an authorized Screen Vision
 * session is actively capturing, paused, analyzing, or blocked by FLAG_SECURE.
 * Allows immediate termination from any page in the application.
 */
export const ScreenContextIndicator: React.FC = () => {
  const navigate = useNavigate();
  const [indicator, setIndicator] = useState<ScreenIndicatorState>(() =>
    screenContextProvider.getIndicatorState(),
  );

  useEffect(() => {
    return screenContextProvider.subscribeIndicator(setIndicator);
  }, []);

  if (!indicator.isActive || indicator.status === 'idle') {
    return null;
  }

  const isBlocked = indicator.status === 'blocked_privacy';
  const isPaused = indicator.status === 'paused';
  const isStreaming =
    indicator.status === 'active' ||
    indicator.status === 'capturing' ||
    indicator.status === 'analyzing';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 right-4 z-50 flex items-center gap-2.5 rounded-lg border px-3 py-1.5 text-xs backdrop-blur-md shadow-lg"
      style={{
        background: isBlocked
          ? 'rgba(69, 10, 10, 0.92)'
          : isPaused
            ? 'rgba(30, 41, 59, 0.94)'
            : 'rgba(8, 47, 73, 0.92)',
        borderColor: isBlocked
          ? 'rgba(248, 113, 113, 0.45)'
          : isPaused
            ? 'rgba(148, 163, 184, 0.35)'
            : 'rgba(34, 211, 238, 0.45)',
        color: '#f1f5f9',
      }}
    >
      <button
        type="button"
        onClick={() => navigate('/screen-vision')}
        className="flex items-center gap-2 cursor-pointer text-left hover:opacity-90 transition-opacity"
      >
        {isBlocked ? (
          <ShieldAlert size={14} className="text-red-400 shrink-0" />
        ) : isPaused ? (
          <Pause size={14} className="text-amber-300 shrink-0" />
        ) : (
          <span className="relative flex h-2 w-2 shrink-0">
            {isStreaming && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
            )}
            <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-400" />
          </span>
        )}
        <Eye size={13} className="text-cyan-300 shrink-0 hidden sm:inline" />
        <span className="font-medium whitespace-nowrap">{indicator.message}</span>
      </button>

      <span className="h-3.5 w-px bg-slate-600/70" aria-hidden="true" />

      <button
        type="button"
        onClick={() => void screenContextProvider.requestQuickStop()}
        className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-red-200 hover:bg-red-500/25 transition-colors cursor-pointer whitespace-nowrap"
        title="Arrêter immédiatement la capture d’écran"
      >
        <Square size={10} className="fill-current" />
        Arrêter
      </button>
    </div>
  );
};
