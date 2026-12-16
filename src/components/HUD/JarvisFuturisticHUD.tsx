import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useAppStore } from '../../lib/store';
import { useJarvisVoice } from '../../hooks/useJarvisVoice';
import { JarvisHeaderHUD } from './JarvisHeaderHUD';
import type { JarvisCoreState } from './JarvisNeuralCore';
import { JarvisHologramCanvas } from './JarvisHologramCanvas';
import { JarvisHologramStudioModal } from './JarvisHologramStudioModal';
import { JarvisVoiceButton } from './JarvisVoiceButton';
import { JarvisQuickCommandsGrid } from './JarvisQuickCommandsGrid';
import { JarvisMemoryDrawer } from './JarvisMemoryDrawer';
import { JarvisSettingsHUD } from './JarvisSettingsHUD';
import { PhoneDialerModal, NotificationsModal, WeatherModal } from './JarvisHUDModals';
import { JarvisVoiceOverlay } from '../Voice/JarvisVoiceOverlay';
import { JarvisPermissionCenterModal } from '../Android/JarvisPermissionCenterModal';
import { executeVoiceAction } from '../../lib/api';
import { hologramEngine } from '../../lib/core/hologram-engine';

interface JarvisFuturisticHUDProps {
  viewMode: 'hud' | 'chat';
  onToggleViewMode: () => void;
  onNavigateToVision?: () => void;
  className?: string;
}

export const JarvisFuturisticHUD: React.FC<JarvisFuturisticHUDProps> = ({
  viewMode,
  onToggleViewMode,
  onNavigateToVision,
  className = '',
}) => {
  const navigate = useNavigate();

  // App Store State
  const activeId = useAppStore((s) => s.activeId);
  const addMessage = useAppStore((s) => s.addMessage);
  const createConversation = useAppStore((s) => s.createConversation);
  const streamState = useAppStore((s) => s.streamState);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const userName = useAppStore((s) => s.userName);

  // Modals & Drawers state
  const [ecoMode, setEcoMode] = useState<boolean>(false);
  const [hologramStudioOpen, setHologramStudioOpen] = useState<boolean>(false);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState<boolean>(false);
  const [settingsHUDOpen, setSettingsHUDOpen] = useState<boolean>(false);
  const [voiceOverlayOpen, setVoiceOverlayOpen] = useState<boolean>(false);
  const [phoneModalOpen, setPhoneModalOpen] = useState<boolean>(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState<boolean>(false);
  const [weatherModalOpen, setWeatherModalOpen] = useState<boolean>(false);
  const [permissionModalOpen, setPermissionModalOpen] = useState<boolean>(false);
  const [isExecutingAction, setIsExecutingAction] = useState<boolean>(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Voice Interaction Hook
  const {
    isListening,
    isListeningForWakeWord,
    isWakeWordDetected,
    isListeningCommand,
    isSpeaking,
    isProcessing,
    transcript,
    interimTranscript,
    audioLevel,
    startListening,
    stopListening,
    stopSpeaking,
    speak,
  } = useJarvisVoice({
    autoExecuteWakeCommands: true,
    onCommand: async (command, actionResponse) => {
      let targetConvId = activeId;
      if (!targetConvId) {
        targetConvId = createConversation();
      }
      if (targetConvId) {
        addMessage(targetConvId, {
          id: Date.now().toString(36),
          role: 'user',
          content: command,
          timestamp: Date.now(),
        });
        if (actionResponse?.message) {
          addMessage(targetConvId, {
            id: (Date.now() + 1).toString(36),
            role: 'assistant',
            content: actionResponse.message,
            timestamp: Date.now(),
          });
        }
      }
    },
  });

  const coreState: JarvisCoreState = useMemo(() => {
    if (isExecutingAction) return 'executing';
    if (isWakeWordDetected) return 'wake_word_detected';
    if (isListeningForWakeWord) return 'listening_for_wake_word';
    if (isListeningCommand || isListening) return 'listening_command';
    if (isProcessing || streamState.isStreaming) return 'thinking';
    if (isSpeaking) return 'speaking';
    return 'idle';
  }, [
    isExecutingAction,
    isWakeWordDetected,
    isListeningForWakeWord,
    isListeningCommand,
    isListening,
    isProcessing,
    streamState.isStreaming,
    isSpeaking,
  ]);

  useEffect(() => {
    if (isWakeWordDetected) {
      hologramEngine.setAppearing('listening');
    } else if (isListeningCommand || isListening) {
      hologramEngine.setListening();
    } else if (isProcessing || streamState.isStreaming || isExecutingAction) {
      hologramEngine.setThinking();
    } else if (isSpeaking) {
      hologramEngine.setSpeaking();
    } else {
      hologramEngine.setIdle();
    }
  }, [
    isWakeWordDetected,
    isListeningCommand,
    isListening,
    isProcessing,
    streamState.isStreaming,
    isExecutingAction,
    isSpeaking,
  ]);

  const handleExecutePrompt = async (promptText: string) => {
    setIsExecutingAction(true);
    hologramEngine.setThinking();
    try {
      let targetConvId = activeId;
      if (!targetConvId) {
        targetConvId = createConversation();
      }
      if (targetConvId) {
        addMessage(targetConvId, {
          id: Date.now().toString(36),
          role: 'user',
          content: promptText,
          timestamp: Date.now(),
        });
      }

      toast.info(`Exécution : "${promptText}"`);
      const res = await executeVoiceAction(promptText);
      if (res?.message && targetConvId) {
        addMessage(targetConvId, {
          id: (Date.now() + 1).toString(36),
          role: 'assistant',
          content: res.message,
          timestamp: Date.now(),
        });
        speak(res.message);
      }
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors de l'exécution");
      hologramEngine.triggerAlertPulse();
    } finally {
      setIsExecutingAction(false);
    }
  };

  const handleToggleVoice = () => {
    if (isListening) {
      stopListening();
      hologramEngine.setIdle();
    } else if (isSpeaking) {
      stopSpeaking();
      hologramEngine.setIdle();
    } else {
      hologramEngine.setListening();
      startListening().catch(() => {
        setVoiceOverlayOpen(true);
      });
    }
  };

  const greetingName = userName || localStorage.getItem('jarvis_user_name') || '';

  return (
    <div
      className={`flex-1 flex flex-col h-full min-h-0 overflow-hidden relative ${
        ecoMode ? 'jarvis-eco-mode' : ''
      } ${className}`}
      style={{
        backgroundColor: 'var(--color-bg-primary)',
        color: 'var(--color-text)',
      }}
    >
      <JarvisHeaderHUD
        systemState={coreState}
        viewMode={viewMode}
        onToggleViewMode={onToggleViewMode}
        wakeWordEnabled={settings.wakeWordEnabled !== false}
        onToggleWakeWord={() =>
          updateSettings({ wakeWordEnabled: settings.wakeWordEnabled === false ? true : false })
        }
        onOpenSettingsHUD={() => setSettingsHUDOpen(true)}
      />

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-5xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6">
          {/* Workspace Intro */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h1
                className="text-xl sm:text-2xl font-semibold tracking-tight"
                style={{ color: 'var(--color-text)' }}
              >
                {greetingName ? `Bonjour, ${greetingName}` : 'Centre de commande'}
              </h1>
              <p className="text-sm mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                Contrôle vocal, assistance intelligente et actions système Android
              </p>
            </div>
          </div>

          {/* Primary Stage: Hologram Viewport + Voice Control Card */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
            <div
              className="lg:col-span-6 min-w-0 rounded-2xl overflow-hidden flex items-center justify-center bg-[#090d14]"
              style={{ border: '1px solid var(--color-border)' }}
            >
              <JarvisHologramCanvas
                audioLevel={audioLevel}
                ecoMode={ecoMode}
                height={isMobileViewport ? 230 : 320}
                interactive={true}
                onCoreClick={handleToggleVoice}
              />
            </div>

            <div
              className="lg:col-span-6 min-w-0 rounded-2xl p-4 sm:p-5 flex flex-col justify-between"
              style={{
                backgroundColor: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
              }}
            >
              <JarvisVoiceButton
                state={coreState}
                isListening={isListening}
                isSpeaking={isSpeaking}
                transcript={transcript}
                interimTranscript={interimTranscript}
                onToggleListening={handleToggleVoice}
                onSelectSuggestion={handleExecutePrompt}
                audioLevel={audioLevel}
                className="h-full"
              />
            </div>
          </div>

          {/* Quick Actions Matrix */}
          <section className="space-y-3">
            <h2
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Accès rapides
            </h2>
            <JarvisQuickCommandsGrid
              onOpenAssistant={() => setVoiceOverlayOpen(true)}
              onOpenMessages={() => navigate('/communications')}
              onOpenScreenVision={() => navigate('/screen-vision')}
              onOpenNotifications={() => setNotificationsModalOpen(true)}
              onOpenPhone={() => setPhoneModalOpen(true)}
              onOpenAutomations={() => navigate('/automations')}
              onOpenDevice={() => navigate('/android')}
              onOpenSettings={() => setSettingsHUDOpen(true)}
            />
          </section>
        </div>
      </div>

      {/* Modals & Drawers */}
      <JarvisHologramStudioModal
        isOpen={hologramStudioOpen}
        onClose={() => setHologramStudioOpen(false)}
      />

      <PhoneDialerModal
        isOpen={phoneModalOpen}
        onClose={() => setPhoneModalOpen(false)}
        onPlaceCall={(num) => handleExecutePrompt(`Appelle le numéro ${num}`)}
      />

      <NotificationsModal
        isOpen={notificationsModalOpen}
        onClose={() => setNotificationsModalOpen(false)}
        onReadVocal={(text) => speak(text)}
      />

      <WeatherModal
        isOpen={weatherModalOpen}
        onClose={() => setWeatherModalOpen(false)}
      />

      <JarvisMemoryDrawer
        isOpen={memoryDrawerOpen}
        onClose={() => setMemoryDrawerOpen(false)}
      />

      <JarvisSettingsHUD
        isOpen={settingsHUDOpen}
        onClose={() => setSettingsHUDOpen(false)}
        ecoMode={ecoMode}
        onToggleEcoMode={setEcoMode}
      />

      <JarvisVoiceOverlay
        isOpen={voiceOverlayOpen}
        onClose={() => setVoiceOverlayOpen(false)}
        onNavigateToVision={() => {
          setVoiceOverlayOpen(false);
          if (onNavigateToVision) onNavigateToVision();
          else navigate('/vision');
        }}
      />

      <JarvisPermissionCenterModal
        isOpen={permissionModalOpen}
        onClose={() => setPermissionModalOpen(false)}
      />
    </div>
  );
};
