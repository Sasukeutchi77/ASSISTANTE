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
      : 'Appuyez sur Parler pour commencer.'
  );

  const getStateLabel = (s: VoiceAgentState) => {
    switch (s) {
      case 'WAKE_WORD_DETECTED':
        return { label: 'Actif', color: 'var(--color-success)', btnBg: 'var(--color-success)' };
      case 'LISTENING_COMMAND':
      case 'LISTENING':
      case 'LISTENING_FOR_WAKE_WORD':
        return { label: 'Écoute', color: 'var(--color-accent)', btnBg: 'var(--color-accent)' };
      case 'PROCESSING':
      case 'EXECUTING':
        return { label: 'Traitement', color: 'var(--color-warning)', btnBg: 'var(--color-warning)' };
      case 'SPEAKING':
        return { label: 'Parole', color: 'var(--color-accent)', btnBg: 'var(--color-accent)' };
      case 'STOPPED':
      case 'ERROR':
        return {
          label: s === 'ERROR' ? 'Erreur' : 'Arrêté',
          color: 'var(--color-error)',
          btnBg: 'var(--color-error)',
        };
      case 'IDLE':
      default:
        return { label: 'En attente', color: 'var(--color-text-secondary)', btnBg: 'var(--color-accent)' };
    }
  };

  const currentConfig = getStateLabel(state);

  return (
    <div
      id="jarvis-voice-overlay-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          resetAutoDismissTimer();
        }
      }}
    >
      <div
        className="relative w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl p-4 sm:p-5 flex flex-col items-center text-center"
        style={{
          backgroundColor: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          color: 'var(--color-text)',
          boxShadow: 'var(--shadow-md)',
        }}
        onClick={() => resetAutoDismissTimer()}
      >
        <div
          className="w-full flex items-center justify-between pb-3 gap-2"
          style={{ borderBottom: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold truncate" style={{ color: 'var(--color-text)' }}>
              Assistant vocal
            </span>
            <span className="text-xs font-medium whitespace-nowrap" style={{ color: currentConfig.color }}>
              · {currentConfig.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isOfflineMode && (
              <span className="text-xs flex items-center gap-1 mr-1" style={{ color: 'var(--color-warning)' }}>
                <WifiOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Hors ligne</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowAndroidHelp(!showAndroidHelp)}
              title="Paramètres Android de l'assistant"
              className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
              style={{
                border: '1px solid var(--color-border)',
                color: 'var(--color-text-secondary)',
              }}
            >
              <ShieldCheck className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
              style={{ color: 'var(--color-text-tertiary)' }}
              aria-label="Fermer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {showAndroidHelp && (
          <div
            className="w-full mt-3 p-3.5 rounded-xl text-left text-xs space-y-2.5"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            <p>
              Pour utiliser l'assistant depuis n'importe quel écran, définissez OpenJarvis comme assistant par défaut et autorisez le fonctionnement en arrière-plan.
            </p>
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void AndroidBridge.openAssistantSettings()}
                className="px-3 py-1.5 rounded-lg font-medium text-xs transition-opacity hover:opacity-90 cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                Assistant par défaut
              </button>
              <button
                type="button"
                onClick={() => void AndroidBridge.openBatteryOptimizationSettings()}
                className="px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text)',
                }}
              >
                Batterie
              </button>
            </div>
          </div>
        )}

        {/* Hologram Viewport */}
        <div
          className="relative my-3 w-full rounded-xl overflow-hidden bg-[#090d14]"
          style={{ border: '1px solid var(--color-border)' }}
        >
          <JarvisHologramCanvas
            audioLevel={audioLevel}
            height={210}
            interactive={true}
            onCoreClick={isListening ? stopListening : startListening}
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-center">
          <button
            id="btn-voice-overlay-mic"
            type="button"
            onClick={isListening ? stopListening : startListening}
            className="px-5 py-2.5 min-h-[44px] rounded-xl flex items-center gap-2 text-xs font-semibold transition-opacity hover:opacity-90 active:scale-[0.99] cursor-pointer"
            style={{
              backgroundColor: currentConfig.btnBg,
              color: '#ffffff',
            }}
          >
            {isListening ? (
              <>
                <Mic className="w-4 h-4" />
                <span>À l'écoute</span>
              </>
            ) : isSpeaking ? (
              <>
                <Volume2 className="w-4 h-4" />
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
              type="button"
              onClick={handleEmergencyStop}
              className="px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer"
              style={{
                backgroundColor: 'var(--color-error)',
                color: '#ffffff',
              }}
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Arrêter</span>
            </button>
          )}
        </div>

        {(isListening || isSpeaking) && (
          <div
            className="w-44 h-1.5 rounded-full overflow-hidden my-2"
            style={{ backgroundColor: 'var(--color-bg-tertiary)' }}
          >
            <div
              className="h-full transition-all duration-75 rounded-full"
              style={{
                width: `${Math.max(8, audioLevel)}%`,
                backgroundColor: 'var(--color-accent)',
              }}
            />
          </div>
        )}

        <div
          className="w-full mt-2.5 p-3.5 rounded-xl min-h-[56px] flex items-center justify-center"
          style={{
            backgroundColor: 'var(--color-bg-secondary)',
            border: '1px solid var(--color-border)',
          }}
        >
          <p className="text-sm text-center leading-relaxed" style={{ color: 'var(--color-text)' }}>
            {currentDisplayCaption}
          </p>
        </div>

        {lastAction?.message && (
          <div
            className="mt-2.5 p-3 rounded-xl text-xs w-full text-left"
            style={{
              backgroundColor: 'var(--color-accent-subtle)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            {lastAction.message}
          </div>
        )}

        {pendingVoiceAuth && (
          <div
            className="w-full mt-2.5 p-3.5 rounded-xl space-y-2.5 text-left"
            style={{
              backgroundColor: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-error)',
            }}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--color-error)' }}>
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{pendingVoiceAuth.title || 'Confirmation requise'}</span>
            </div>
            <p className="text-xs" style={{ color: 'var(--color-text)' }}>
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
                  className="px-3.5 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--color-error)' }}
                >
                  Autoriser et exécuter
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
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  Annuler
                </button>
              </div>
            )}
          </div>
        )}

        <div
          className="w-full mt-4 pt-3 flex items-center justify-between gap-2 flex-wrap text-xs"
          style={{ borderTop: '1px solid var(--color-border)' }}
        >
          <button
            type="button"
            onClick={() =>
              updateSettings({
                continuousListening: !settings.continuousListening,
                autoListening: !settings.continuousListening,
              })
            }
            className="px-3 py-2 min-h-[40px] rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            style={{
              backgroundColor: settings.continuousListening ? 'var(--color-accent-subtle)' : 'var(--color-bg-secondary)',
              border: `1px solid ${settings.continuousListening ? 'var(--color-accent)' : 'var(--color-border)'}`,
              color: settings.continuousListening ? 'var(--color-accent)' : 'var(--color-text-secondary)',
            }}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>{settings.continuousListening ? 'Écoute continue activée' : 'Écoute ponctuelle'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 min-h-[40px] text-xs transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
