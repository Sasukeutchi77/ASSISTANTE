import { useState, useEffect } from 'react';
import {
  Mic,
  Volume2,
  Radio,
  ShieldCheck,
  X,
  WifiOff,
  AlertTriangle,
  Cpu,
  Square,
} from 'lucide-react';
import { useJarvisVoice, VoiceAgentState } from '../../hooks/useJarvisVoice';
import { useAppStore } from '../../lib/store';
import { authorizeJarvisAction, cancelJarvisAuthorization } from '../../lib/api';
import { AndroidBridge } from '../../lib/android-bridge';
import { JarvisHologramCanvas } from '../HUD/JarvisHologramCanvas';
import { hologramEngine } from '../../lib/core/hologram-engine';
import type { PendingAuthorizationRequest } from '../../types';

interface JarvisVoiceOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToVision?: () => void;
}

export const JarvisVoiceOverlay: React.FC<JarvisVoiceOverlayProps> = ({
  isOpen,
  onClose,
}) => {
  const [showAndroidHelp, setShowAndroidHelp] = useState(false);
  const [authStatusText, setAuthStatusText] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(false);

  const settings = useAppStore((state) => state.settings);
  const updateSettings = useAppStore((state) => state.updateSettings);

  const {
    state,
    isIdle,
    isListening,
    isProcessing,
    isExecuting,
    isSpeaking,
    isStopped,
    isError,
    transcript,
    interimTranscript,
    audioLevel,
    wakeWordDetected,
    errorMessage,
    isOfflineMode,
    resetAutoDismissTimer,
    startListening,
    stopListening,
    stopSpeaking,
    speak,
    lastAction,
  } = useJarvisVoice({
    autoExecuteWakeCommands: true,
    onAutoDismiss: () => {
      onClose();
    },
  });

  useEffect(() => {
    if (!isOpen) return;

    if (wakeWordDetected) {
      hologramEngine.setAppearing('listening');
    } else if (isListening) {
      hologramEngine.setListening();
    } else if (isProcessing || isExecuting) {
      hologramEngine.setThinking();
    } else if (isSpeaking) {
      hologramEngine.setSpeaking();
    } else if (isIdle || isStopped) {
      hologramEngine.setIdle();
    }
  }, [isOpen, wakeWordDetected, isListening, isProcessing, isExecuting, isSpeaking, isIdle, isStopped]);

  useEffect(() => {
    if (isOpen) {
      hologramEngine.show({ autoAppear: true, state: 'listening' });
      if (!isListening && !isSpeaking && !isProcessing && !isExecuting) {
        startListening();
      }
    } else {
      hologramEngine.setIdle();
    }
  }, [isOpen]);

  const handleEmergencyStop = () => {
    stopSpeaking();
    stopListening();
  };

  if (!isOpen) return null;

  const pendingVoiceAuth: PendingAuthorizationRequest | undefined =
    lastAction?.payload?.requiresAuthorization && lastAction?.payload?.authorization
      ? (lastAction.payload.authorization as PendingAuthorizationRequest)
      : undefined;

  const currentDisplayCaption = interimTranscript || transcript || (
    isListening
      ? `À l'écoute... Parlez maintenant ou dites « ${settings.wakeWord || 'Hey JARVIS'} ».`
      : isProcessing || isExecuting
      ? 'Traitement de votre demande...'
      : isSpeaking
      ? 'Assistant en train de répondre...'
      : isStopped
      ? 'Opération arrêtée.'
      : isError
      ? (errorMessage || 'Erreur de capture vocale.')
      : 'Appuyez sur le micro pour parler.'
  );

  const getStateConfig = (s: VoiceAgentState) => {
    switch (s) {
      case 'WAKE_WORD_DETECTED':
        return {
          label: 'Actif',
          ambientColor: 'bg-emerald-500/20',
          btnGradient: 'bg-gradient-to-tr from-emerald-600 to-teal-500 text-white ring-4 ring-emerald-500/30 animate-pulse',
        };
      case 'LISTENING_COMMAND':
      case 'LISTENING':
      case 'LISTENING_FOR_WAKE_WORD':
        return {
          label: 'Écoute',
          ambientColor: 'bg-cyan-500/20',
          btnGradient: 'bg-gradient-to-tr from-cyan-600 to-blue-500 text-white ring-4 ring-cyan-500/30 animate-pulse',
        };
      case 'PROCESSING':
      case 'EXECUTING':
        return {
          label: 'Traitement',
          ambientColor: 'bg-amber-500/20',
          btnGradient: 'bg-gradient-to-tr from-amber-600 to-yellow-500 text-white ring-4 ring-amber-500/30',
        };
      case 'SPEAKING':
        return {
          label: 'Parole',
          ambientColor: 'bg-indigo-500/20',
          btnGradient: 'bg-gradient-to-tr from-indigo-600 to-purple-600 text-white ring-4 ring-indigo-500/30',
        };
      case 'STOPPED':
      case 'ERROR':
        return {
          label: s === 'ERROR' ? 'Erreur' : 'Arrêté',
          ambientColor: 'bg-rose-500/20',
          btnGradient: 'bg-rose-600 text-white',
        };
      case 'IDLE':
      default:
        return {
          label: 'En attente',
          ambientColor: 'bg-cyan-500/5',
          btnGradient: 'bg-gradient-to-tr from-cyan-600 to-blue-600 text-white hover:from-cyan-500 hover:to-blue-500',
        };
    }
  };

  const currentConfig = getStateConfig(state);

  return (
    <div
      id="jarvis-voice-overlay-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/85 backdrop-blur-xl animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          resetAutoDismissTimer();
        }
      }}
    >
      <div className="absolute inset-0 pointer-events-none overflow-hidden flex items-center justify-center">
        <div className={`w-[500px] h-[500px] rounded-full blur-[130px] transition-all duration-700 ${currentConfig.ambientColor}`} />
      </div>

      <div
        className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-slate-900/95 border border-slate-800 shadow-2xl p-5 flex flex-col items-center text-center"
        onClick={() => resetAutoDismissTimer()}
      >
        {/* Clean Header */}
        <div className="w-full flex items-center justify-between pb-3 border-b border-slate-800/80 gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-100">Assistant vocal</span>
            <span className="text-xs text-cyan-400">· {currentConfig.label}</span>
          </div>

          <div className="flex items-center gap-1.5">
            {isOfflineMode && (
              <span className="text-xs text-amber-300 flex items-center gap-1 mr-1">
                <WifiOff className="w-3.5 h-3.5" />
                <span>Hors-ligne</span>
              </span>
            )}

            <button
              onClick={() => setShowAndroidHelp(!showAndroidHelp)}
              title="Paramètres Android de l'assistant"
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Android Assistant Setup Helper */}
        {showAndroidHelp && (
          <div className="w-full mt-3 p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-left text-xs text-slate-300 space-y-2.5">
            <p className="text-slate-400">
              Pour utiliser l'assistant depuis n'importe quel écran, définissez OpenJarvis comme assistant par défaut et autorisez le fonctionnement en arrière-plan.
            </p>
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => void AndroidBridge.openAssistantSettings()}
                className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs transition-colors cursor-pointer"
              >
                Assistant par défaut
              </button>
              <button
                onClick={() => void AndroidBridge.openBatteryOptimizationSettings()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition-colors cursor-pointer"
              >
                Batterie
              </button>
            </div>
          </div>
        )}

        {/* Holographic Orb */}
        <div className="relative my-3 w-full flex flex-col items-center justify-center">
          <JarvisHologramCanvas
            audioLevel={audioLevel}
            height={220}
            interactive={true}
            onCoreClick={isListening ? stopListening : startListening}
          />

          <div className="mt-2 flex items-center gap-2 flex-wrap justify-center">
            <button
              id="btn-voice-overlay-mic"
              onClick={isListening ? stopListening : startListening}
              className={`px-5 py-2.5 rounded-full flex items-center gap-2 text-xs font-semibold transition-all shadow-lg active:scale-95 cursor-pointer ${currentConfig.btnGradient}`}
            >
              {isListening ? (
                <>
                  <Mic className="w-4 h-4 animate-pulse" />
                  <span>À l'écoute</span>
                </>
              ) : isSpeaking ? (
                <>
                  <Volume2 className="w-4 h-4 animate-bounce" />
                  <span>En train de parler</span>
                </>
              ) : isProcessing || isExecuting ? (
                <>
                  <Cpu className="w-4 h-4 animate-spin" />
                  <span>Traitement...</span>
                </>
              ) : isError ? (
                <>
                  <AlertTriangle className="w-4 h-4" />
                  <span>Réessayer</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>Parler</span>
                </>
              )}
            </button>

            {(isSpeaking || isExecuting || isProcessing) && (
              <button
                onClick={handleEmergencyStop}
                className="px-4 py-2.5 rounded-full bg-rose-950/90 hover:bg-rose-900 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Arrêter</span>
              </button>
            )}
          </div>
        </div>

        {/* Audio Level Meter */}
        {(isListening || isSpeaking) && (
          <div className="w-44 h-1.5 bg-slate-800 rounded-full overflow-hidden my-1">
            <div
              className={`h-full transition-all duration-75 rounded-full ${
                isSpeaking ? 'bg-indigo-500' : 'bg-cyan-500'
              }`}
              style={{ width: `${Math.max(8, audioLevel)}%` }}
            />
          </div>
        )}

        {/* Live Caption */}
        <div className="w-full mt-2.5 p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 min-h-[56px] flex items-center justify-center">
          <p className="text-sm text-slate-200 text-center leading-relaxed">
            {currentDisplayCaption}
          </p>
        </div>

        {/* Last executed result */}
        {lastAction?.message && (
          <div className="mt-2.5 p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/20 text-xs text-cyan-200 w-full text-left">
            {lastAction.message}
          </div>
        )}

        {/* Pending Sensitive Action Confirmation */}
        {pendingVoiceAuth && (
          <div className="w-full mt-2.5 p-3.5 rounded-2xl bg-rose-950/35 border border-rose-500/40 space-y-2.5 text-left">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{pendingVoiceAuth.title || 'Confirmation requise'}</span>
            </div>
            <p className="text-xs text-slate-200">
              {authStatusText || pendingVoiceAuth.prompt || pendingVoiceAuth.targetDescription}
            </p>
            {!authStatusText && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={async () => {
                    const token = pendingVoiceAuth.token;
                    if (!token) return;
                    setAuthLoading(true);
                    try {
                      AndroidBridge.vibrate('warning');
                      const res = await authorizeJarvisAction(token, true);
                      setAuthStatusText(res.message);
                      AndroidBridge.vibrate('success');
                      await speak(res.message);
                    } catch (err: any) {
                      setAuthStatusText(err?.message || 'Erreur lors de la validation');
                    } finally {
                      setAuthLoading(false);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  Autoriser & Exécuter
                </button>
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={async () => {
                    const token = pendingVoiceAuth.token;
                    if (!token) return;
                    setAuthLoading(true);
                    try {
                      const res = await cancelJarvisAuthorization(token);
                      setAuthStatusText(res.message);
                      await speak(res.message);
                    } catch {
                      setAuthStatusText('Action annulée.');
                    } finally {
                      setAuthLoading(false);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  Annuler
                </button>
              </div>
            )}
          </div>
        )}

        {/* Simple Continuous Listening Footer */}
        <div className="w-full mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
          <button
            onClick={() =>
              updateSettings({
                continuousListening: !settings.continuousListening,
                autoListening: !settings.continuousListening,
              })
            }
            className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-1.5 transition-colors cursor-pointer ${
              settings.continuousListening
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300 font-medium'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${settings.continuousListening ? 'text-cyan-400 animate-pulse' : ''}`} />
            <span>{settings.continuousListening ? 'Écoute continue activée' : 'Écoute ponctuelle'}</span>
          </button>

          <button
            onClick={onClose}
            className="text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
