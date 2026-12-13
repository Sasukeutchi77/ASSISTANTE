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
import { JarvisWakeWordTester } from './JarvisWakeWordTester';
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
  const [wakeWordTesterOpen, setWakeWordTesterOpen] = useState<boolean>(false);
  const [isExecutingAction, setIsExecutingAction] = useState<boolean>(false);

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
  }, [isWakeWordDetected, isListeningCommand, isListening, isProcessing, streamState.isStreaming, isExecutingAction, isSpeaking]);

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

      toast.info(`Exécution: "${promptText}"`);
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

  return (
    <div
      className={`flex-1 flex flex-col h-full overflow-hidden bg-black text-slate-100 relative ${
        ecoMode ? 'jarvis-eco-mode' : ''
      } ${className}`}
    >
      <div className="absolute inset-0 pointer-events-none jarvis-grid-bg opacity-25 z-0" />
      <div className="absolute top-1/3 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-cyan-500/5 rounded-full blur-3xl pointer-events-none z-0" />

      <JarvisHeaderHUD
        systemState={coreState}
        viewMode={viewMode}
        onToggleViewMode={onToggleViewMode}
        wakeWordEnabled={settings.wakeWordEnabled !== false}
        onToggleWakeWord={() => updateSettings({ wakeWordEnabled: settings.wakeWordEnabled === false ? true : false })}
        onOpenWakeWordTester={() => setWakeWordTesterOpen(true)}
      />

      <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-6 relative z-10 space-y-5 max-w-4xl mx-auto w-full">
        {/* Central Hologram */}
        <div className="flex flex-col items-center justify-center relative">
          <div className="w-full max-w-md relative flex flex-col items-center">
            <JarvisHologramCanvas
              audioLevel={audioLevel}
              ecoMode={ecoMode}
              height={320}
              interactive={true}
              onCoreClick={handleToggleVoice}
            />
          </div>
        </div>

        {/* Voice Trigger & Prompt Suggestions */}
        <div>
          <JarvisVoiceButton
            state={coreState}
            isListening={isListening}
            isSpeaking={isSpeaking}
            transcript={transcript}
            interimTranscript={interimTranscript}
            onToggleListening={handleToggleVoice}
            onSelectSuggestion={handleExecutePrompt}
            audioLevel={audioLevel}
          />
        </div>

        {/* Essential Quick Actions */}
        <div className="pt-1">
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
        </div>
      </div>

      {/* ----------------- Integrated Modals & Drawers ----------------- */}
      {/* 1. Hologram Studio Modal (Étape 4) */}
      <JarvisHologramStudioModal
        isOpen={hologramStudioOpen}
        onClose={() => setHologramStudioOpen(false)}
      />

      {/* 2. Phone Dialer */}
      <PhoneDialerModal
        isOpen={phoneModalOpen}
        onClose={() => setPhoneModalOpen(false)}
        onPlaceCall={(num) => handleExecutePrompt(`Appelle le numéro ${num}`)}
      />

      {/* 3. Notifications Modal */}
      <NotificationsModal
        isOpen={notificationsModalOpen}
        onClose={() => setNotificationsModalOpen(false)}
        onReadVocal={(text) => speak(text)}
      />

      {/* 4. Weather Modal */}
      <WeatherModal
        isOpen={weatherModalOpen}
        onClose={() => setWeatherModalOpen(false)}
      />

      {/* 5. Memory Drawer */}
      <JarvisMemoryDrawer
        isOpen={memoryDrawerOpen}
        onClose={() => setMemoryDrawerOpen(false)}
      />

      {/* 6. Settings HUD */}
      <JarvisSettingsHUD
        isOpen={settingsHUDOpen}
        onClose={() => setSettingsHUDOpen(false)}
        ecoMode={ecoMode}
        onToggleEcoMode={setEcoMode}
        onOpenWakeWordTester={() => setWakeWordTesterOpen(true)}
      />

      {/* 7. Voice Fullscreen Overlay */}
      <JarvisVoiceOverlay
        isOpen={voiceOverlayOpen}
        onClose={() => setVoiceOverlayOpen(false)}
        onNavigateToVision={() => {
          setVoiceOverlayOpen(false);
          if (onNavigateToVision) onNavigateToVision();
          else navigate('/vision');
        }}
      />

      {/* 8. Permission Center Modal */}
      <JarvisPermissionCenterModal
        isOpen={permissionModalOpen}
        onClose={() => setPermissionModalOpen(false)}
      />

      {/* 9. Wake Word Full Cycle Tester (Étape 3) */}
      <JarvisWakeWordTester
        isOpen={wakeWordTesterOpen}
        onClose={() => setWakeWordTesterOpen(false)}
      />
    </div>
  );
};

