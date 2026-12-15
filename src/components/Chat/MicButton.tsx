import { Mic, MicOff, Loader2 } from 'lucide-react';
import type { SpeechState } from '../../hooks/useSpeech';
import { AndroidBridge } from '../../lib/android-bridge';

interface Props {
  state: SpeechState;
  onClick: () => void | Promise<void>;
  disabled?: boolean;
  reason?: 'not-enabled' | 'no-backend' | 'streaming' | undefined;
}

export function MicButton({ state, onClick, disabled, reason }: Props) {
  const isRecording = state === 'recording';
  const isTranscribing = state === 'transcribing';

  const handleClick = () => {
    AndroidBridge.vibrate(isRecording ? 'light' : 'medium');
    onClick();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      title={
        isRecording
          ? 'Arrêter la dictée vocale'
          : reason === 'streaming'
          ? 'Inférence en cours'
          : 'Dicter un message à JARVIS'
      }
      className={`relative p-2 rounded-xl transition-colors flex items-center justify-center cursor-pointer active:scale-95 ${
        isRecording
          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/40'
          : isTranscribing
          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/35'
          : 'text-[var(--color-text-secondary)] hover:text-[var(--color-accent)] hover:bg-[var(--color-accent-subtle)] border border-transparent'
      } disabled:opacity-40 disabled:cursor-not-allowed`}
    >
      {isTranscribing ? (
        <Loader2 size={16} className="animate-spin text-amber-500" />
      ) : isRecording ? (
        <MicOff size={16} className="text-rose-500" />
      ) : (
        <Mic size={16} />
      )}
    </button>
  );
}
