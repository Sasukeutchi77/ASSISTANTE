import { useState, useRef, useCallback, useEffect } from 'react';
import { Send, Square, Paperclip, Search, Camera, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore, generateId } from '../../lib/store';
import { streamChat, streamResearch } from '../../lib/sse';
import { apiFetch, fetchSavings, getBase, analyzeVisionImage } from '../../lib/api';
import { listConnectors, getSyncStatus } from '../../lib/connectors-api';
import { serializeToolCallArguments } from '../../lib/tool-call';
import {
  engineFromCompletionChunk,
  resolveChatEngine,
} from '../../lib/chat-telemetry';
import { MicButton } from './MicButton';
import { useSpeech } from '../../hooks/useSpeech';
import { CameraModal } from '../Vision/CameraModal';
import { JarvisVoiceOverlay } from '../Voice/JarvisVoiceOverlay';
import { useJarvisVoice } from '../../hooks/useJarvisVoice';
import { AndroidControlCenterModal } from '../Android/AndroidControlCenterModal';
import { SecurityConfirmationModal } from '../Android/SecurityConfirmationModal';
import { AndroidBridge } from '../../lib/android-bridge';
import type {
  ChatMessage,
  MessageTelemetry,
  ResearchSearchTrace,
  ResearchSource,
  TokenUsage,
  ToolCallInfo,
  AndroidActionConfirmation,
  PendingAuthorizationRequest,
} from '../../types';

// While Deep Research is toggled on, poll connected sources for sync
// progress so we can surface "Searching over N items — sync in progress"
// next to the toggle. Polling is gated on `enabled` so toggling DR off
// stops the network chatter immediately.
function useResearchCorpusSync(enabled: boolean): {
  syncing: boolean;
  itemsSynced: number;
} {
  const [state, setState] = useState({ syncing: false, itemsSynced: 0 });

  useEffect(() => {
    if (!enabled) {
      setState({ syncing: false, itemsSynced: 0 });
      return;
    }
    let cancelled = false;

    const poll = async () => {
      try {
        const list = await listConnectors();
        const connected = list.filter((c: any) => c.connected);
        if (connected.length === 0) {
          if (!cancelled) setState({ syncing: false, itemsSynced: 0 });
          return;
        }
        const results = await Promise.all(
          connected.map(async (c: any) => {
            try {
              return await getSyncStatus(c.connector_id);
            } catch {
              return null;
            }
          }),
        );
        let syncing = false;
        let itemsSynced = 0;
        for (const r of results) {
          if (!r) continue;
          if (r.state === 'syncing') syncing = true;
          itemsSynced += r.items_synced ?? 0;
        }
        if (!cancelled) setState({ syncing, itemsSynced });
      } catch {
        // Network blip — leave previous state intact.
      }
    };

    poll();
    const interval = setInterval(poll, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [enabled]);

  return state;
}

export function InputArea() {
  const [input, setInput] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [voiceOverlayOpen, setVoiceOverlayOpen] = useState(false);
  const [androidModalOpen, setAndroidModalOpen] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<AndroidActionConfirmation | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const activeId = useAppStore((s) => s.activeId);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const streamState = useAppStore((s) => s.streamState);
  const speechEnabled = useAppStore((s) => s.settings.speechEnabled);
  const autoVocalize = useAppStore((s) => s.settings.autoVocalize);
  const voiceLanguage = useAppStore((s) => s.settings.voiceLanguage);
  const maxTokens = useAppStore((s) => s.settings.maxTokens);
  const temperature = useAppStore((s) => s.settings.temperature);
  const createConversation = useAppStore((s) => s.createConversation);
  const addMessage = useAppStore((s) => s.addMessage);
  const updateLastAssistant = useAppStore((s) => s.updateLastAssistant);
  const setStreamState = useAppStore((s) => s.setStreamState);
  const resetStream = useAppStore((s) => s.resetStream);
  const modelLoading = useAppStore((s) => s.modelLoading);
  const deepResearch = useAppStore((s) => s.deepResearch);
  const setDeepResearch = useAppStore((s) => s.setDeepResearch);
  const corpusSync = useResearchCorpusSync(deepResearch);
  const isCurrentChatStreaming = streamState.isStreaming && streamState.conversationId === activeId;

  const {
    state: speechState,
    error: speechError,
    available: speechAvailable,
    startRecording,
    stopRecording,
  } = useSpeech();

  const { speak } = useJarvisVoice();

  // Abort in-flight stream when the user switches models mid-generation.
  // This prevents errors from trying to continue a stream with a stale model.
  const prevModelRef = useRef(selectedModel);
  useEffect(() => {
    if (prevModelRef.current !== selectedModel && streamState.isStreaming) {
      abortRef.current?.abort();
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      resetStream();
      abortRef.current = null;
    }
    prevModelRef.current = selectedModel;
  }, [selectedModel, streamState.isStreaming, resetStream]);

  const micDisabled = !speechEnabled || !speechAvailable || streamState.isStreaming;
  const micReason: 'not-enabled' | 'no-backend' | 'streaming' | undefined =
    !speechEnabled ? 'not-enabled'
    : !speechAvailable ? 'no-backend'
    : streamState.isStreaming ? 'streaming'
    : undefined;

  useEffect(() => {
    if (speechError) {
      toast.error(speechError, { duration: 8000 });
    }
  }, [speechError]);

  const handleMicClick = useCallback(async () => {
    if (speechState === 'recording') {
      try {
        const text = await stopRecording();
        if (text) {
          setInput((prev) => (prev ? prev + ' ' + text : text));
        }
      } catch {
        // Error is captured in useSpeech
      }
    } else {
      await startRecording();
    }
  }, [speechState, startRecording, stopRecording]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
  }, [input]);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    resetStream();
  }, [resetStream]);

  const sendMessage = useCallback(async () => {
    const content = input.trim();
    if (!content || streamState.isStreaming) return;
    const activeModel = selectedModel || 'grok-4.7';

    setInput('');

    let convId = activeId;
    if (!convId) {
      convId = createConversation(activeModel);
    }

    const userMsg: ChatMessage = {
      id: generateId(),
      role: 'user',
      content,
      images: attachedImages.length > 0 ? [...attachedImages] : undefined,
      timestamp: Date.now(),
    };
    addMessage(convId, userMsg);

    const imagesToProcess = [...attachedImages];
    setAttachedImages([]);

    // If an image was attached and user asked a question, also trigger vision analysis
    if (imagesToProcess.length > 0) {
      try {
        const visionResult = await analyzeVisionImage({
          image: imagesToProcess[0],
          prompt: content,
          task: 'general',
          language: voiceLanguage || 'fr-FR',
        });
        if (visionResult && visionResult.analysis) {
          const assistantMsgId = generateId();
          addMessage(convId, {
            id: assistantMsgId,
            role: 'assistant',
            content: visionResult.analysis,
            vocalSummary: visionResult.vocalSummary,
            timestamp: Date.now(),
          });
          if (autoVocalize && visionResult.vocalSummary) {
            speak(visionResult.vocalSummary);
          }
          return;
        }
      } catch (e) {
        console.warn('Direct vision fallback in chat:', e);
      }
    }

    // Build API messages before adding assistant placeholder
    const currentMessages = useAppStore.getState().messages;
    const apiMessages = currentMessages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const assistantMsg: ChatMessage = {
      id: generateId(),
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      isResearch: deepResearch || undefined,
    };
    addMessage(convId, assistantMsg);

    // Start streaming
    const startTime = Date.now();
    const timer = setInterval(() => {
      setStreamState({ elapsedMs: Date.now() - startTime });
    }, 100);
    timerRef.current = timer;

    const controller = new AbortController();
    abortRef.current = controller;

    let accumulatedContent = '';
    let usage: TokenUsage | undefined;
    let complexity: { score: number; tier: string; suggested_max_tokens: number } | undefined;
    let routedEngine: string | undefined;
    const toolCalls: ToolCallInfo[] = [];
    const researchTraces: ResearchSearchTrace[] = [];
    const researchSourcesByRef = new Map<number, ResearchSource>();
    const flushSources = () =>
      Array.from(researchSourcesByRef.values()).sort((a, b) => a.ref - b.ref);
    let lastFlush = 0;
    let ttftMs: number | undefined;
    let pendingAuthorization: PendingAuthorizationRequest | undefined;

    setStreamState({
      conversationId: convId,
      isStreaming: true,
      phase: deepResearch ? 'Recherche en cours...' : 'Rédaction en cours...',
      elapsedMs: 0,
      activeToolCalls: [],
      content: '',
    });
    useAppStore.getState().addLogEntry({
      timestamp: Date.now(),
      level: 'info',
      category: 'chat',
      message: deepResearch
        ? `Research: "${content.slice(0, 80)}${content.length > 80 ? '...' : ''}"`
        : `Request: "${content.slice(0, 80)}${content.length > 80 ? '...' : ''}"`,
    });

    try {
      if (deepResearch) {
        for await (const ev of streamResearch(
          content,
          activeModel,
          controller.signal,
        )) {
          if (ev.type === 'search_call') {
            const trace: ResearchSearchTrace = {
              id: generateId(),
              query: ev.arguments?.query ?? '',
              person: ev.arguments?.person,
              timeRange: ev.arguments?.time_range,
              status: 'pending',
            };
            researchTraces.push(trace);
            setStreamState({ phase: `Recherche : ${trace.query}` });
            updateLastAssistant(
              convId,
              accumulatedContent,
              undefined,
              undefined,
              undefined,
              undefined,
              [...researchTraces],
              flushSources(),
            );
            useAppStore.getState().addLogEntry({
              timestamp: Date.now(),
              level: 'info',
              category: 'tool',
              message: `Search: "${trace.query}"${trace.person ? ` (person: ${trace.person})` : ''}`,
            });
          } else if (ev.type === 'search_result') {
            const pending = [...researchTraces].reverse().find((t) => t.status === 'pending');
            if (pending) {
              pending.status = 'complete';
              pending.numHits = ev.num_hits;
              pending.topTitles = ev.top_titles;
            }
            if (ev.sources) {
              for (const src of ev.sources) {
                if (src && typeof src.ref === 'number' && !researchSourcesByRef.has(src.ref)) {
                  researchSourcesByRef.set(src.ref, src);
                }
              }
            }
            updateLastAssistant(
              convId,
              accumulatedContent,
              undefined,
              undefined,
              undefined,
              undefined,
              [...researchTraces],
              flushSources(),
            );
          } else if (ev.type === 'synthesis') {
            if (!ttftMs) ttftMs = Date.now() - startTime;
            accumulatedContent += ev.text;
            setStreamState({ content: accumulatedContent, phase: '' });
            const now = Date.now();
            if (now - lastFlush >= 80) {
              updateLastAssistant(
                convId,
                accumulatedContent,
                undefined,
                undefined,
                undefined,
                undefined,
                [...researchTraces],
                flushSources(),
              );
              lastFlush = now;
            }
          } else if (ev.type === 'system_metrics') {
            // Live GPU sample — feed straight to the System panel so Power
            // (W) and Energy (kJ) tick up in real time as the agent runs.
            useAppStore.getState().setLiveEnergy({
              power_w: ev.power_w,
              energy_j: ev.energy_j,
              duration_s: ev.duration_s,
            });
          } else if (ev.type === 'error') {
            // Backend setup/worker failure (Ollama down, planner model
            // missing, KnowledgeStore locked, etc.). Without surfacing the
            // message, the user sees only the generic "No response was
            // generated" fallback and has no way to self-diagnose.
            const msg = ev.message || 'Échec de la recherche';
            accumulatedContent = accumulatedContent
              ? `${accumulatedContent}\n\n**Recherche interrompue :** ${msg}`
              : `**Échec de la recherche :** ${msg}`;
            setStreamState({ content: accumulatedContent, phase: '' });
            useAppStore.getState().addLogEntry({
              timestamp: Date.now(),
              level: 'error',
              category: 'chat',
              message: `Deep Research error: ${msg}`,
            });
            toast.error(msg, { duration: 8000 });
          } else if (ev.type === 'done') {
            if (ev.usage) {
              usage = {
                prompt_tokens: ev.usage.prompt_tokens ?? 0,
                completion_tokens: ev.usage.completion_tokens ?? 0,
                total_tokens:
                  ev.usage.total_tokens ??
                  (ev.usage.prompt_tokens ?? 0) +
                    (ev.usage.completion_tokens ?? 0),
              };
              // Optimistically roll this research turn into the session
              // counters so the Session panel updates the moment the
              // stream finishes, regardless of how /v1/savings aggregates
              // research telemetry server-side.
              useAppStore.getState().incrementSavings(usage);
            }
            // Hold the final live numbers visible for a beat so the panel
            // doesn't flash to 0 between the SSE close and the next
            // /v1/telemetry/energy poll picking up the persisted record.
            window.setTimeout(() => {
              useAppStore.getState().setLiveEnergy(null);
            }, 1500);
            break;
          }
        }
      } else {
      for await (const sseEvent of streamChat(
        { model: activeModel, messages: apiMessages, stream: true, temperature, max_tokens: maxTokens },
        controller.signal,
      )) {
        const eventName = sseEvent.event;

        if (eventName === 'agent_turn_start') {
          setStreamState({ phase: 'Analyse en cours...' });
        } else if (eventName === 'inference_start') {
          setStreamState({ phase: 'Rédaction en cours...' });
          useAppStore.getState().addLogEntry({
            timestamp: Date.now(), level: 'info', category: 'chat',
            message: 'Generating response...',
          });
        } else if (eventName === 'tool_call_start') {
          try {
            const data = JSON.parse(sseEvent.data);
            const tc: ToolCallInfo = {
              id: generateId(),
              tool: data.tool,
              arguments: serializeToolCallArguments(data.arguments),
              status: 'running',
            };
            toolCalls.push(tc);
            setStreamState({
              phase: `Exécution de ${data.tool}...`,
              activeToolCalls: [...toolCalls],
            });
            updateLastAssistant(convId, accumulatedContent, [...toolCalls]);
            useAppStore.getState().addLogEntry({
              timestamp: Date.now(), level: 'info', category: 'tool',
              message: `Calling ${data.tool}(${serializeToolCallArguments(data.arguments)})`,
            });
          } catch {}
        } else if (eventName === 'tool_call_end') {
          try {
            const data = JSON.parse(sseEvent.data);
            const tc = toolCalls.find(
              (t) => t.tool === data.tool && t.status === 'running',
            );
            if (tc) {
              tc.status = data.success ? 'success' : 'error';
              tc.latency = data.latency;
              tc.result = data.result;
            }
            setStreamState({
              phase: 'Rédaction en cours...',
              activeToolCalls: [...toolCalls],
            });
            updateLastAssistant(convId, accumulatedContent, [...toolCalls]);
          } catch {}
        } else if (eventName === 'jarvis_authorization') {
          try {
            const authData = JSON.parse(sseEvent.data);
            pendingAuthorization = {
              ...authData,
              status: authData.status || 'pending',
            };
            updateLastAssistant(
              convId,
              accumulatedContent,
              toolCalls.length > 0 ? [...toolCalls] : undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              pendingAuthorization,
            );
            AndroidBridge.vibrate('warning');
          } catch {}
        } else if (eventName === 'jarvis_client_action') {
          try {
            const actionData = JSON.parse(sseEvent.data);
            AndroidBridge.vibrate('success');
            if (typeof actionData.deepLink === 'string' && /^(tel:|sms:|whatsapp:|tg:)/i.test(actionData.deepLink)) {
              const anchor = document.createElement('a');
              anchor.href = actionData.deepLink;
              anchor.style.display = 'none';
              document.body.appendChild(anchor);
              anchor.click();
              document.body.removeChild(anchor);
            } else if (actionData.intentAction) {
              toast.info(`Action Android prête : ${actionData.intentAction}`);
            }
          } catch {}
        } else {
          try {
            const data = JSON.parse(sseEvent.data);
            const delta = data.choices?.[0]?.delta;
            if (data.usage) usage = data.usage;
            if (data.complexity) complexity = data.complexity;
            routedEngine = engineFromCompletionChunk(data) ?? routedEngine;
            if (delta?.content) {
              if (!ttftMs) ttftMs = Date.now() - startTime;
              accumulatedContent += delta.content;
              setStreamState({ content: accumulatedContent, phase: '' });

              const now = Date.now();
              if (now - lastFlush >= 80) {
                updateLastAssistant(
                  convId,
                  accumulatedContent,
                  toolCalls.length > 0 ? [...toolCalls] : undefined,
                );
                lastFlush = now;
              }
            }
            if (data.choices?.[0]?.finish_reason === 'stop') break;
          } catch {}
        }
      }
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        // User cancelled or model switch — keep whatever was accumulated
        if (!accumulatedContent) accumulatedContent = '(Génération interrompue)';
      } else {
        const errMsg = err?.message || String(err);
        accumulatedContent =
          accumulatedContent || `Erreur : ${errMsg}`;
        useAppStore.getState().addLogEntry({
          timestamp: Date.now(), level: 'error', category: 'chat',
          message: `Stream error: ${errMsg}`,
        });
      }
      // If we tore out mid-research, make sure the live System panel
      // numbers don't get stuck on the last sample.
      useAppStore.getState().setLiveEnergy(null);
    } finally {
      if (!accumulatedContent) {
        accumulatedContent = 'Aucune réponse générée. Veuillez réessayer.';
      }
      const totalMs = Date.now() - startTime;
      const appState = useAppStore.getState();
      const selectedOwner = appState.models.find((m) => m.id === activeModel)?.owned_by;
      const engineLabel = resolveChatEngine({
        routedEngine,
        serverEngine: appState.serverInfo?.engine,
        selectedModel: activeModel,
        selectedOwner,
      });
      const telemetry: MessageTelemetry = {
        engine: engineLabel,
        model_id: activeModel,
        total_ms: totalMs,
        ttft_ms: ttftMs,
        tokens_per_sec: usage?.completion_tokens
          ? usage.completion_tokens / (totalMs / 1000)
          : undefined,
        complexity_score: complexity?.score,
        complexity_tier: complexity?.tier,
        suggested_max_tokens: complexity?.suggested_max_tokens,
      };
      // Check if the response has digest audio available
      let audioMeta: { url: string } | undefined;
      try {
        const digestRes = await apiFetch('/api/digest');
        if (digestRes.ok) {
          const digest = await digestRes.json();
          if (digest.audio_available) {
            audioMeta = { url: `${getBase()}/api/digest/audio` };
          }
        }
      } catch {
        // Not a digest response or server unavailable — skip
      }

      updateLastAssistant(
        convId,
        accumulatedContent,
        toolCalls.length > 0 ? toolCalls : undefined,
        usage,
        telemetry,
        audioMeta,
        researchTraces.length > 0 ? researchTraces : undefined,
        researchSourcesByRef.size > 0 ? flushSources() : undefined,
        pendingAuthorization,
      );
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      resetStream();
      useAppStore.getState().addLogEntry({
        timestamp: Date.now(), level: 'info', category: 'chat',
        message: `Response: ${accumulatedContent.length} chars`,
      });
      abortRef.current = null;

      // Research path updates session counters optimistically from the
      // `done` event's usage payload — re-fetching here would overwrite
      // it with a potentially stale snapshot if the server's research
      // telemetry hasn't been merged into /v1/savings yet.
      if (!deepResearch) {
        fetchSavings()
          .then((data) => useAppStore.getState().setSavings(data))
          .catch(() => {});
      }
    }
  }, [
    input,
    activeId,
    selectedModel,
    streamState.isStreaming,
    createConversation,
    addMessage,
    updateLastAssistant,
    setStreamState,
    resetStream,
    deepResearch,
    temperature,
    maxTokens,
  ]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result) {
        setAttachedImages((prev) => [...prev, reader.result as string]);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const removeAttachedImage = (index: number) => {
    setAttachedImages((prev) => prev.filter((_, i) => i !== index));
  };

  return (
    <div className="px-3 sm:px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]" style={{ maxWidth: 'var(--chat-max-width)', margin: '0 auto', width: '100%' }}>
      {/* Hidden File Input for Image Upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImageUpload}
      />

      {/* Camera Capture Modal */}
      <CameraModal
        isOpen={cameraModalOpen}
        onClose={() => setCameraModalOpen(false)}
        onCapture={(imgData) => setAttachedImages((prev) => [...prev, imgData])}
      />

      {/* JARVIS Voice Assistant Holographic Overlay */}
      <JarvisVoiceOverlay
        isOpen={voiceOverlayOpen}
        onClose={() => setVoiceOverlayOpen(false)}
      />

      {/* Attached Images Preview Banner */}
      {attachedImages.length > 0 && (
        <div className="mb-2 flex items-center gap-2 overflow-x-auto py-1">
          {attachedImages.map((img, idx) => (
            <div key={idx} className="relative group shrink-0">
              <img
                src={img}
                alt={`Pièce jointe ${idx + 1}`}
                className="w-14 h-14 object-cover rounded-xl"
                style={{ border: '1px solid var(--color-border)' }}
              />
              <button
                type="button"
                onClick={() => removeAttachedImage(idx)}
                className="absolute -top-1.5 -right-1.5 p-1.5 rounded-full cursor-pointer"
                style={{
                  backgroundColor: 'var(--color-surface)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
                title="Supprimer l'image"
              >
                <X size={10} />
              </button>
            </div>
          ))}
          <span className="text-xs font-mono" style={{ color: 'var(--color-accent)' }}>
            {attachedImages.length} image{attachedImages.length > 1 ? 's' : ''} attachée{attachedImages.length > 1 ? 's' : ''}
          </span>
        </div>
      )}

      <div className="mb-2 flex items-center justify-between gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setDeepResearch(!deepResearch)}
          disabled={streamState.isStreaming}
          aria-pressed={deepResearch}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:cursor-default disabled:opacity-50"
          style={{
            backgroundColor: deepResearch ? 'var(--color-accent-subtle)' : 'var(--color-surface)',
            border: `1px solid ${deepResearch ? 'var(--color-accent)' : 'var(--color-border)'}`,
            color: deepResearch ? 'var(--color-accent)' : 'var(--color-text-secondary)',
          }}
          title={deepResearch ? 'Recherche approfondie activée' : 'Recherche approfondie désactivée'}
        >
          <Search size={12} />
          <span>Recherche approfondie</span>
        </button>

        {deepResearch && corpusSync.syncing && corpusSync.itemsSynced > 0 && (
          <div
            className="text-[11px] leading-snug tabular-nums"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            Indexation : {corpusSync.itemsSynced.toLocaleString()} éléments
          </div>
        )}
      </div>
      <div
        className="flex items-center gap-1.5 sm:gap-2 rounded-xl px-2.5 sm:px-3.5 py-2 transition-shadow min-w-0"
        style={{
          backgroundColor: 'var(--color-input-bg)',
          border: '1px solid var(--color-input-border)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        {/* Multimodal Camera & Upload Triggers */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="p-2 sm:p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
            style={{ color: 'var(--color-text-secondary)' }}
            title="Joindre une photo ou document"
          >
            <Paperclip size={16} />
          </button>
          <button
            type="button"
            onClick={() => setCameraModalOpen(true)}
            className="p-2 sm:p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-[var(--color-bg-secondary)]"
            style={{ color: 'var(--color-text-secondary)' }}
            title="Prendre une photo avec la caméra"
          >
            <Camera size={16} />
          </button>
        </div>

        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Écrivez un message ou une commande..."
          rows={1}
          className="flex-1 min-w-0 bg-transparent outline-none resize-none text-sm leading-relaxed py-1"
          style={{ color: 'var(--color-text)', maxHeight: '200px' }}
          disabled={streamState.isStreaming || modelLoading}
        />
        {isCurrentChatStreaming ? (
          <button
            onClick={stopStreaming}
            className="p-2.5 sm:p-2 rounded-lg transition-colors shrink-0 cursor-pointer"
            style={{ backgroundColor: 'var(--color-error)', color: 'var(--color-on-accent)' }}
            title="Arrêter la génération"
          >
            <Square size={16} />
          </button>
        ) : (
          <div className="flex items-center gap-1 shrink-0">
            <MicButton
              state={speechState}
              onClick={handleMicClick}
              disabled={micDisabled}
              reason={micReason}
            />
            <button
              onClick={sendMessage}
              disabled={streamState.isStreaming || (!input.trim() && attachedImages.length === 0) || modelLoading}
              title="Envoyer"
              className="p-2.5 sm:p-2 rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-30 disabled:cursor-default"
              style={{
                backgroundColor: (input.trim() || attachedImages.length > 0) ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                color: (input.trim() || attachedImages.length > 0) ? 'var(--color-on-accent)' : 'var(--color-text-tertiary)',
              }}
            >
              <Send size={16} />
            </button>
          </div>
        )}
      </div>

      {/* Android Integration Control Center Modal */}
      <AndroidControlCenterModal
        isOpen={androidModalOpen}
        onClose={() => setAndroidModalOpen(false)}
        onOpenConfirmation={(action) => setPendingConfirmation(action)}
      />

      {/* Android Sensitive Action Confirmation Modal */}
      <SecurityConfirmationModal
        confirmation={pendingConfirmation}
        onConfirm={async (act) => {
          try {
            if (act.actionType === 'factory_reset') {
              const res = await AndroidBridge.executeFactoryReset(undefined, true);
              toast.success(res.message || `Action confirmée : ${act.title}`);
            } else if (act.actionType === 'unlock_device') {
              const res = await AndroidBridge.unlockDevice(undefined, true);
              toast.success(res.message || `Action confirmée : ${act.title}`);
            } else {
              toast.success(`Action confirmée : ${act.title}`);
            }
            AndroidBridge.vibrate('success');
          } catch (err: any) {
            toast.error(err?.message || 'Erreur lors de la validation de l\'action.');
            AndroidBridge.vibrate('warning');
          } finally {
            setPendingConfirmation(null);
          }
        }}
        onCancel={() => setPendingConfirmation(null)}
      />

      {/* Voice & Camera Modals */}
      <CameraModal
        isOpen={cameraModalOpen}
        onClose={() => setCameraModalOpen(false)}
        onCapture={(dataUrl) => {
          setAttachedImages((prev) => [...prev, dataUrl]);
          toast.success('Photo capturée et ajoutée au message.');
        }}
      />
      <JarvisVoiceOverlay isOpen={voiceOverlayOpen} onClose={() => setVoiceOverlayOpen(false)} />
    </div>
  );
}
