import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Lock,
  Unlock,
  Mic,
  MicOff,
  Delete,
  AlertTriangle,
  Fingerprint,
} from 'lucide-react';
import { useAppStore } from '../../lib/store';
import { apiFetch } from '../../lib/api';
import { AndroidBridge } from '../../lib/android-bridge';
import { sanitizeSpeechText, matchSecurityCode } from '../../lib/tts-sanitizer';

interface IdentityConfirmationModalProps {
  isOpen: boolean;
  onSuccess?: () => void;
  onCancel?: () => void;
  title?: string;
  reason?: string;
}

export const IdentityConfirmationModal: React.FC<IdentityConfirmationModalProps> = ({
  isOpen,
  onSuccess,
  onCancel,
  title = "Confirmation d'Identité Requise",
  reason = "Accès intégral au téléphone et aux commandes système protégé",
}) => {
  const jarvisSecurityCode = useAppStore((s) => s.jarvisSecurityCode);
  const userName = useAppStore((s) => s.userName);
  const unlockJarvis = useAppStore((s) => s.unlockJarvis);
  const settings = useAppStore((s) => s.settings);

  const [inputCode, setInputCode] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [spokenTranscript, setSpokenTranscript] = useState('');
  const [status, setStatus] = useState<'idle' | 'verifying' | 'success' | 'failed'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const hasPromptedVocallyRef = useRef(false);

  // Play vocal prompt when the modal opens
  const speakPrompt = useCallback((text: string) => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && settings.ttsEnabled) {
      try {
        window.speechSynthesis.cancel();
        const cleanText = sanitizeSpeechText(text);
        const utterance = new SpeechSynthesisUtterance(cleanText);
        utterance.lang = settings.voiceLanguage || 'fr-FR';
        utterance.rate = Math.max(0.8, Math.min(1.4, settings.voiceRate || 1.0));
        utterance.pitch = settings.voicePitch || 1.0;
        utterance.volume = settings.voiceVolume ?? 1.0;
        window.speechSynthesis.speak(utterance);
      } catch (e) {
        console.warn('Speech prompt error:', e);
      }
    }
  }, [settings]);

  // Handle successful validation
  const handleSuccess = useCallback((serverVerified = false) => {
    setStatus('success');
    setErrorMessage(null);
    AndroidBridge.vibrate('success');

    const successMessage = `Identité confirmée, Monsieur ${userName || 'Stark'}. Protocoles de sécurité déverrouillés, accès complet au téléphone accordé.`;
    speakPrompt(successMessage);

    setTimeout(() => {
      unlockJarvis(jarvisSecurityCode, serverVerified);
      if (onSuccess) onSuccess();
      // Reset local states
      setStatus('idle');
      setInputCode('');
      setSpokenTranscript('');
    }, 1200);
  }, [userName, jarvisSecurityCode, unlockJarvis, onSuccess, speakPrompt]);

  // Handle verification failure
  const handleFailure = useCallback((customMessage?: string) => {
    setStatus('failed');
    AndroidBridge.vibrate('error');
    setErrorMessage(customMessage || 'Code vocal ou PIN incorrect. Accès restreint.');

    speakPrompt("Accès refusé. Code de confirmation incorrect. Protection des accès système active.");

    setTimeout(() => {
      setStatus('idle');
      setInputCode('');
      setSpokenTranscript('');
    }, 1800);
  }, [speakPrompt]);

  // Verify candidate code on server first (with offline local fallback only when network fails)
  const evaluateCode = useCallback(async (candidate: string) => {
    const clean = candidate.trim();
    if (!clean) return;
    setStatus('verifying');

    try {
      const res = await apiFetch('/api/user/verify-identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: clean }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({ authenticated: false }));
        if (data.authenticated) {
          handleSuccess(true);
          return;
        }
      }
      if (res.status === 429) {
        const errData = await res.json().catch(() => ({}));
        const secs = errData.retryAfterSeconds || 60;
        handleFailure(`Trop de tentatives. Réessayez dans ${secs}s.`);
        return;
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        handleFailure();
        return;
      }
    } catch {
      // Server offline fallback only if code was set in current memory session
      if (jarvisSecurityCode && matchSecurityCode(clean, jarvisSecurityCode)) {
        handleSuccess(false);
        return;
      }
    }
    handleFailure();
  }, [jarvisSecurityCode, handleSuccess, handleFailure]);

  // Start voice recognition to capture spoken passcode
  const startVoiceCapture = useCallback(() => {
    if (typeof window === 'undefined') return;

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorMessage('Reconnaissance vocale non supportée par votre navigateur.');
      return;
    }

    try {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch {}
      }

      const rec = new SpeechRec();
      rec.lang = settings.voiceLanguage || 'fr-FR';
      rec.continuous = true;
      rec.interimResults = true;

      rec.onstart = () => {
        setIsListening(true);
        setErrorMessage(null);
      };

      rec.onresult = (event: any) => {
        let current = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          current += event.results[i][0].transcript;
        }

        if (current) {
          setSpokenTranscript(current);
          if (matchSecurityCode(current, jarvisSecurityCode)) {
            try { rec.stop(); } catch {}
            setIsListening(false);
            void evaluateCode(current);
          }
        }
      };

      rec.onerror = (e: any) => {
        if (e.error !== 'no-speech') {
          console.warn('Voice security recognition error:', e.error);
        }
      };

      rec.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (e: any) {
      console.warn('Failed to start voice recognition:', e);
      setIsListening(false);
    }
  }, [settings.voiceLanguage, jarvisSecurityCode, evaluateCode]);

  const stopVoiceCapture = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  // When modal opens: start voice recognition and prompt user vocally
  useEffect(() => {
    if (isOpen) {
      setInputCode('');
      setSpokenTranscript('');
      setStatus('idle');
      setErrorMessage(null);

      if (!hasPromptedVocallyRef.current) {
        hasPromptedVocallyRef.current = true;
        speakPrompt(
          `Protocole de sécurité. Veuillez énoncer ou saisir votre code secret pour déverrouiller l'accès complet au téléphone.`
        );
      }

      // Auto start voice listening after slight delay for speech synthesis initialization
      const timer = setTimeout(() => {
        startVoiceCapture();
      }, 700);

      return () => {
        clearTimeout(timer);
        stopVoiceCapture();
      };
    } else {
      hasPromptedVocallyRef.current = false;
      stopVoiceCapture();
    }
  }, [isOpen, speakPrompt, startVoiceCapture, stopVoiceCapture]);

  if (!isOpen) return null;

  // Keypad click handler
  const handleKeypadPress = (val: string) => {
    AndroidBridge.vibrate('light');
    if (inputCode.length < 12) {
      const next = inputCode + val;
      setInputCode(next);
      if (jarvisSecurityCode.length >= 4 && next.length >= jarvisSecurityCode.length) {
        void evaluateCode(next);
      }
    }
  };

  const handleKeypadDelete = () => {
    AndroidBridge.vibrate('light');
    setInputCode((prev) => prev.slice(0, -1));
  };

  const handleKeypadSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    evaluateCode(inputCode || spokenTranscript);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-6 sm:p-7 shadow-2xl text-center space-y-5 overflow-hidden">
        {/* Central Security Ring */}
        <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
          <div
            className={`absolute inset-0 rounded-full border-2 border-dashed transition-colors duration-300 ${
              status === 'success'
                ? 'border-emerald-500'
                : status === 'failed'
                ? 'border-rose-500'
                : isListening
                ? 'border-[var(--color-accent)]'
                : 'border-[var(--color-border)]'
            }`}
          />

          <div
            className={`w-14 h-14 rounded-full flex items-center justify-center transition-all duration-300 border ${
              status === 'success'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40 scale-105'
                : status === 'failed'
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/40 scale-95'
                : 'bg-[var(--color-accent-subtle)] text-[var(--color-accent)] border-[var(--color-accent)]/35'
            }`}
          >
            {status === 'success' ? (
              <Unlock className="w-6 h-6" />
            ) : status === 'failed' ? (
              <ShieldAlert className="w-6 h-6 text-rose-500" />
            ) : isListening ? (
              <Mic className="w-6 h-6 text-[var(--color-accent)]" />
            ) : (
              <Lock className="w-6 h-6" />
            )}
          </div>
        </div>

        {/* Title & Security Context */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-center">
            <span
              className={`text-[10px] uppercase font-semibold tracking-widest px-2.5 py-0.5 rounded border ${
                status === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : status === 'failed'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
                  : 'bg-[var(--color-bg-secondary)] border-[var(--color-border)] text-[var(--color-text-secondary)]'
              }`}
            >
              Protocole de Sécurité
            </span>
          </div>

          <h3 className="text-lg font-semibold text-[var(--color-text)]">
            {status === 'success'
              ? `Identité Validée : Bonjour ${userName}`
              : status === 'failed'
              ? 'Accès au Téléphone Refusé'
              : title}
          </h3>

          <p className="text-xs text-[var(--color-text-secondary)] max-w-xs mx-auto leading-relaxed">
            {status === 'success'
              ? "Tous les privilèges matériels, vocaux et agents sont déverrouillés."
              : status === 'failed'
              ? "Le code de confirmation ne correspond pas. Réessayez à voix haute ou au clavier."
              : reason}
          </p>
        </div>

        {/* Spoken Voice Bar & Feedback */}
        <div className="p-3.5 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)] text-left space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-text)]">
              <Mic className={`w-3.5 h-3.5 ${isListening ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-tertiary)]'}`} />
              <span>{isListening ? 'Écoute vocale active...' : 'Microphone en pause'}</span>
            </div>

            <button
              type="button"
              onClick={isListening ? stopVoiceCapture : startVoiceCapture}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--color-surface)] hover:bg-[var(--color-bg-primary)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] transition-colors cursor-pointer flex items-center gap-1"
            >
              {isListening ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3 text-[var(--color-accent)]" />}
              <span>{isListening ? 'Arrêter' : 'Parler'}</span>
            </button>
          </div>

          {/* Transcript / Spoken Feedback display */}
          <div className="min-h-[28px] flex items-center justify-center px-3 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] text-xs font-mono text-center">
            {spokenTranscript ? (
              <span className="text-[var(--color-accent)] font-semibold truncate">
                « {spokenTranscript} »
              </span>
            ) : isListening ? (
              <span className="text-[var(--color-text-tertiary)] italic text-[11px] font-sans">
                Énoncez votre code secret ou phrase vocale à voix haute...
              </span>
            ) : (
              <span className="text-[var(--color-text-tertiary)] text-[11px] font-sans">Cliquez sur 'Parler' ou composez le code ci-dessous</span>
            )}
          </div>
        </div>

        {/* PIN Dots Display */}
        <div className="flex items-center justify-center gap-2.5 py-1">
          {Array.from({ length: Math.max(4, jarvisSecurityCode.length) }).map((_, idx) => {
            const isFilled = idx < inputCode.length;
            return (
              <div
                key={idx}
                className={`w-3.5 h-3.5 rounded-full border transition-all duration-200 ${
                  status === 'success'
                    ? 'bg-emerald-500 border-emerald-400'
                    : status === 'failed'
                    ? 'bg-rose-500 border-rose-400'
                    : isFilled
                    ? 'bg-[var(--color-accent)] border-[var(--color-accent)] scale-110'
                    : 'bg-[var(--color-bg-secondary)] border-[var(--color-border)]'
                }`}
              />
            );
          })}
        </div>

        {errorMessage && (
          <div className="text-xs text-rose-600 dark:text-rose-400 font-medium flex items-center justify-center gap-1.5 animate-in fade-in duration-150">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Numeric Keypad */}
        <div className="grid grid-cols-3 gap-2 max-w-[280px] mx-auto">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleKeypadPress(digit)}
              className="h-11 rounded-xl bg-[var(--color-bg-secondary)] hover:bg-[var(--color-accent-subtle)] border border-[var(--color-border)] hover:border-[var(--color-accent)]/40 text-[var(--color-text)] hover:text-[var(--color-accent)] font-mono font-semibold text-sm transition-colors active:scale-95 cursor-pointer"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={handleKeypadDelete}
            title="Effacer"
            className="h-11 rounded-xl bg-[var(--color-bg-secondary)] hover:bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text)] flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
          >
            <Delete className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleKeypadPress('0')}
            className="h-11 rounded-xl bg-[var(--color-bg-secondary)] hover:bg-[var(--color-accent-subtle)] border border-[var(--color-border)] hover:border-[var(--color-accent)]/40 text-[var(--color-text)] hover:text-[var(--color-accent)] font-mono font-semibold text-sm transition-colors active:scale-95 cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => handleKeypadSubmit()}
            title="Valider"
            className="h-11 rounded-xl bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] font-semibold flex items-center justify-center transition-all active:scale-95 cursor-pointer"
          >
            <Fingerprint className="w-5 h-5" />
          </button>
        </div>

        {/* Footer actions */}
        <div className="pt-3 flex items-center justify-between text-xs text-[var(--color-text-secondary)] border-t border-[var(--color-border)]">
          <span className="text-[11px] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-accent)]" />
            Terminal Android Sécurisé
          </span>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="text-[var(--color-text-secondary)] hover:text-[var(--color-text)] font-medium transition-colors cursor-pointer"
            >
              Fermer
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
