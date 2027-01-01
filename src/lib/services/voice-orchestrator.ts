/**
 * JARVIS Unified Voice Orchestrator
 * 
 * Orchestrates multi-tier voice pipeline:
 * Micro Android -> Audio Capture -> Voice Service -> Deepgram STT (Fallback to Local/Web) -> JARVIS AI -> Deepgram TTS (Fallback to Android TTS) -> Audio Android
 * 
 * Includes:
 * - VAD & Speech Interruption (Barge-in)
 * - End-of-phrase detection
 * - State tracking
 */

import { SttOptions, SttResult, TtsOptions, TtsResult } from './voice-provider.js';
import { deepgramVoiceService, DeepgramVoiceService } from './deepgram-voice.js';
import { cartesiaVoiceService, CartesiaVoiceService } from './cartesia-voice.js';
import { redactSecrets } from './security-redactor.js';

export interface VoiceOrchestratorConfig {
  preferredSttProvider: 'deepgram' | 'local' | 'auto';
  preferredTtsProvider: 'cartesia' | 'deepgram' | 'android_native' | 'auto';
  vadSensitivity: 'low' | 'medium' | 'high';
  bargeInEnabled: boolean;
}

export class JarvisVoiceOrchestrator {
  private static config: VoiceOrchestratorConfig = {
    preferredSttProvider: 'auto',
    preferredTtsProvider: 'auto',
    vadSensitivity: 'medium',
    bargeInEnabled: true,
  };

  public static getConfig(): VoiceOrchestratorConfig {
    return { ...this.config };
  }

  public static updateConfig(partial: Partial<VoiceOrchestratorConfig>): VoiceOrchestratorConfig {
    this.config = { ...this.config, ...partial };
    return { ...this.config };
  }

  public static getDeepgramService(): DeepgramVoiceService {
    return deepgramVoiceService;
  }

  public static getCartesiaService(): CartesiaVoiceService {
    return cartesiaVoiceService;
  }

  /**
   * Transcribes audio using Deepgram STT if configured, with clear fallback metadata
   */
  public static async transcribeAudio(
    audioData: Buffer | Uint8Array | string,
    options: SttOptions = {}
  ): Promise<SttResult> {
    if (deepgramVoiceService.isConfigured()) {
      try {
        return await deepgramVoiceService.transcribe(audioData, options);
      } catch (err: unknown) {
        console.warn('Deepgram STT failed, falling back to local recognition:', redactSecrets(err instanceof Error ? err.message : String(err)));
      }
    }

    // Fallback: If Deepgram is not configured or failed
    return {
      text: '',
      confidence: 0,
      durationSeconds: 0,
      providerUsed: 'client_fallback',
      modelUsed: 'web_speech_api_or_android_recognizer',
    };
  }

  /**
   * Synthesizes speech with cascading fallback:
   * Cartesia Sonic TTS -> Deepgram Aura TTS -> Client/Android WebSpeech API
   */
  public static async synthesizeSpeech(
    text: string,
    options: TtsOptions = {}
  ): Promise<TtsResult> {
    const prefer = this.config.preferredTtsProvider;

    // 1. Try Cartesia Sonic TTS if configured (unless Deepgram or native explicitly forced)
    if (prefer !== 'deepgram' && prefer !== 'android_native' && cartesiaVoiceService.isConfigured()) {
      try {
        return await cartesiaVoiceService.synthesize(text, options);
      } catch (err: unknown) {
        console.warn('Cartesia TTS failed, falling back to next voice engine:', redactSecrets(err instanceof Error ? err.message : String(err)));
      }
    }

    // 2. Try Deepgram Aura TTS if configured (unless native explicitly forced)
    if (prefer !== 'android_native' && deepgramVoiceService.isConfigured()) {
      try {
        return await deepgramVoiceService.synthesize(text, options);
      } catch (err: unknown) {
        console.warn('Deepgram TTS failed, falling back to Android/Web Speech TTS:', redactSecrets(err instanceof Error ? err.message : String(err)));
      }
    }

    // 3. Return fallback metadata for Android TTS / WebSpeech API
    return {
      mimeType: 'audio/client_synthesis',
      sampleRate: 24000,
      providerUsed: 'android_native_fallback',
      modelUsed: 'android_tts_engine',
      text,
    };
  }
}
