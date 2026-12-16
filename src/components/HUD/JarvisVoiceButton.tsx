import React from 'react';
import { Mic, Volume2, ArrowRight } from 'lucide-react';
import type { JarvisCoreState } from './JarvisNeuralCore';

interface JarvisVoiceButtonProps {
  state: JarvisCoreState;
  isListening: boolean;
  isSpeaking: boolean;
  transcript: string;
  interimTranscript: string;
  onToggleListening: () => void;
  onSelectSuggestion?: (text: string) => void;
  audioLevel?: number;
  className?: string;
}

export const JarvisVoiceButton: React.FC<JarvisVoiceButtonProps> = ({
  state,
  isListening,
  isSpeaking,
  transcript,
  interimTranscript,
  onToggleListening,
  onSelectSuggestion,
  audioLevel = 0,
  className = '',
}) => {
  const suggestions = [
    'Briefing du matin',
    'Mes rappels du jour',
    'Allume la lampe torche',
    'Actualités IA',
  ];

  const displayText = interimTranscript || transcript;
  const isBusy = state === 'thinking' || state === 'executing';

  return (
    <div className={`w-full flex flex-col justify-between gap-4 select-none ${className}`}>
      {/* Live Transcription Surface */}
      <div
        className="w-full min-h-[88px] p-4 rounded-xl flex flex-col justify-between gap-2"
        style={{
          backgroundColor: 'var(--color-bg-secondary)',
          border: '1px solid var(--color-border-subtle)',
        }}
      >
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium" style={{ color: 'var(--color-text-secondary)' }}>
            {isListening
              ? 'Écoute en cours'
              : isSpeaking
              ? 'Réponse vocale'
              : isBusy
              ? 'Traitement'
              : 'Commande vocale'}
          </span>
          {audioLevel > 4 && (
            <span className="font-mono tabular-nums" style={{ color: 'var(--color-accent)' }}>
              {Math.round(audioLevel)}%
            </span>
          )}
        </div>

        {displayText ? (
          <p className="text-sm leading-relaxed break-words" style={{ color: 'var(--color-text)' }}>
            {displayText}
          </p>
        ) : (
          <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-tertiary)' }}>
            Dites « Hey Jarvis » ou appuyez sur Parler pour dicter une demande.
          </p>
        )}
      </div>

      {/* Primary Voice Control */}
      <div className="relative">
        {isListening && (
          <div
            className="absolute -inset-1 rounded-xl animate-jarvis-ripple pointer-events-none"
            style={{ border: '1px solid var(--color-accent)' }}
          />
        )}

        <button
          type="button"
          onClick={onToggleListening}
          className="relative w-full px-5 py-3.5 rounded-xl transition-opacity hover:opacity-92 active:scale-[0.99] flex items-center justify-between gap-3 cursor-pointer"
          style={{
            backgroundColor: isListening
              ? 'var(--color-success)'
              : isSpeaking
              ? 'var(--color-bg-tertiary)'
              : 'var(--color-accent)',
            color: isSpeaking ? 'var(--color-text)' : 'var(--color-on-accent)',
            border: isSpeaking ? '1px solid var(--color-border)' : 'none',
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
              style={{
                backgroundColor: isSpeaking ? 'var(--color-surface)' : 'rgba(255, 255, 255, 0.16)',
              }}
            >
              {isSpeaking ? <Volume2 className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </div>
            <div className="text-left min-w-0">
              <span className="text-sm font-semibold block truncate">
                {isListening
                  ? 'Écoute active — appuyer pour arrêter'
                  : isSpeaking
                  ? 'Interrompre la lecture'
                  : 'Parler à OpenJarvis'}
              </span>
              <span className="text-[11px] opacity-85 block truncate">
                {isListening
                  ? 'Capture audio en direct'
                  : 'Assistant intelligent et actions locales Android'}
              </span>
            </div>
          </div>

          <ArrowRight className="w-4 h-4 shrink-0 opacity-85" />
        </button>
      </div>

      {/* Quick Prompt Suggestions */}
      {onSelectSuggestion && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium" style={{ color: 'var(--color-text-tertiary)' }}>
            Suggestions rapides
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {suggestions.map((s, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSelectSuggestion(s)}
                className="px-3 py-2 rounded-lg text-xs text-left transition-colors cursor-pointer hover:border-[var(--color-accent)] truncate"
                style={{
                  backgroundColor: 'var(--color-bg-secondary)',
                  border: '1px solid var(--color-border-subtle)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
