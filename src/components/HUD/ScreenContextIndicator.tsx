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

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-3 left-3 right-3 sm:left-auto sm:bottom-4 sm:right-4 z-50 flex items-center justify-between sm:justify-start gap-2.5 rounded-xl px-3.5 py-2.5 sm:py-2 text-xs max-w-[calc(100vw-1.5rem)]"
      style={{
        backgroundColor: 'var(--color-surface)',
        border: `1px solid ${
          isBlocked
            ? 'var(--color-error)'
            : isPaused
            ? 'var(--color-border)'
            : 'var(--color-accent)'
        }`,
        color: 'var(--color-text)',
        boxShadow: 'var(--shadow-md)',
      }}
    >
      <button
        type="button"
        onClick={() => navigate('/screen-vision')}
        className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial cursor-pointer text-left hover:opacity-85 transition-opacity"
      >
        {isBlocked ? (
          <ShieldAlert size={14} style={{ color: 'var(--color-error)' }} className="shrink-0" />
        ) : isPaused ? (
          <Pause size={14} style={{ color: 'var(--color-warning)' }} className="shrink-0" />
        ) : (
          <Eye size={14} style={{ color: 'var(--color-accent)' }} className="shrink-0" />
        )}
        <span className="font-medium truncate">{indicator.message}</span>
      </button>

      <span className="h-3.5 w-px shrink-0" style={{ backgroundColor: 'var(--color-border)' }} aria-hidden="true" />

      <button
        type="button"
        onClick={() => void screenContextProvider.requestQuickStop()}
        className="flex items-center gap-1 rounded-md px-2.5 py-1.5 sm:px-2 sm:py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 cursor-pointer whitespace-nowrap shrink-0"
        style={{
          backgroundColor: 'var(--color-error)',
          color: '#ffffff',
        }}
        title="Arrêter immédiatement la capture d’écran"
      >
        <Square size={10} className="fill-current" />
        Arrêter
      </button>
    </div>
  );
};
