/**
 * Deepgram Voice Service for JARVIS
 * 
 * Implements Deepgram Nova-3 / Nova-2 for Speech-to-Text (STT) and
 * Deepgram Aura / Aura-2 for Text-to-Speech (TTS) with:
 * - VAD (Voice Activity Detection) & Endpointing
 * - Barge-in / Speech Interruption Support
 * - Graceful Fallback to Android / Browser Native Speech Engines
 * - Server-side API key containment (DEEPGRAM_API_KEY)
 */

import {
  IVoiceProvider,
  SttOptions,
  SttResult,
  TtsOptions,
  TtsResult,
  VoiceCapabilities,
} from './voice-provider.js';
import { redactSecrets } from './security-redactor.js';

export interface DeepgramConnectionCheckResult {
  provider: 'deepgram';
  ok: boolean;
  configured: boolean;
  statusCode?: number;
  message: string;
}

export const DEFAULT_DEEPGRAM_STT_MODEL = 'nova-3';
export const DEFAULT_DEEPGRAM_TTS_MODEL = 'aura-2-draco-en';
export const DEFAULT_DEEPGRAM_TIMEOUT_MS = 15000;

export class DeepgramVoiceService implements IVoiceProvider {
  public readonly id = 'deepgram';
  public readonly name = 'Deepgram Nova/Aura Voice Engine';

  public getSttModel(override?: string): string {
    const envModel = typeof process !== 'undefined' ? (process.env?.DEEPGRAM_STT_MODEL || '').trim() : '';
    return (override || envModel || DEFAULT_DEEPGRAM_STT_MODEL).trim();
  }

  public getTtsModel(override?: string): string {
    const envModel = typeof process !== 'undefined' ? (process.env?.DEEPGRAM_TTS_MODEL || '').trim() : '';
    return (override || envModel || DEFAULT_DEEPGRAM_TTS_MODEL).trim();
  }

  public getTimeoutMs(override?: number): number {
    if (typeof override === 'number' && Number.isFinite(override) && override > 0) return override;
    const raw = typeof process !== 'undefined' ? parseInt(process.env?.DEEPGRAM_TIMEOUT_MS || String(DEFAULT_DEEPGRAM_TIMEOUT_MS), 10) : DEFAULT_DEEPGRAM_TIMEOUT_MS;
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DEEPGRAM_TIMEOUT_MS;
  }

  /**
   * Returns true if server has DEEPGRAM_API_KEY configured
   */
  public isConfigured(): boolean {
    const key = typeof process !== 'undefined' ? process.env?.DEEPGRAM_API_KEY : undefined;
    return !!key && key.trim().length > 0;
  }

  public getCapabilities(): VoiceCapabilities {
    return {
      supportsStt: true,
      supportsTts: true,
      supportsVad: true,
      supportsStreamingStt: true,
      supportsStreamingTts: true,
      supportedLanguages: ['fr', 'fr-FR', 'en', 'en-US', 'es', 'de', 'it', 'pt', 'ja', 'auto'],
      supportedSttModels: ['nova-3', 'nova-2', 'nova-2-general', 'enhanced'],
      supportedTtsVoices: [
        'aura-2-draco-en',
        'aura-orpheus-en',
        'aura-asteria-en',
        'aura-luna-en',
        'aura-stella-en',
        'aura-athena-en',
        'aura-helios-en',
        'aura-zeus-en',
        'aura-perseus-en',
        'aura-angus-en',
      ],
    };
  }

  /**
   * Tests Deepgram API key validity independently from Cartesia and Grok.
   */
  public async checkConnection(): Promise<DeepgramConnectionCheckResult> {
    if (!this.isConfigured()) {
      return {
        provider: 'deepgram',
        ok: false,
        configured: false,
        message: 'Deepgram non configuré : variable serveur DEEPGRAM_API_KEY absente.',
      };
    }

    try {
      const apiKey = process.env.DEEPGRAM_API_KEY!.trim();
      const res = await fetch('https://api.deepgram.com/v1/projects', {
        headers: { Authorization: `Token ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });

      if (res.status === 401 || res.status === 403) {
        return {
          provider: 'deepgram',
          ok: false,
          configured: true,
          statusCode: res.status,
          message: `Clé DEEPGRAM_API_KEY invalide ou refusée (HTTP ${res.status}).`,
        };
      }

      if (res.status === 429) {
        return {
          provider: 'deepgram',
          ok: false,
          configured: true,
          statusCode: res.status,
          message: 'Limite de requêtes Deepgram atteinte (HTTP 429).',
        };
      }

      if (!res.ok) {
        return {
          provider: 'deepgram',
          ok: false,
          configured: true,
          statusCode: res.status,
          message: `Erreur Deepgram (HTTP ${res.status}).`,
        };
      }

      return {
        provider: 'deepgram',
        ok: true,
        configured: true,
        statusCode: res.status,
        message: 'Connexion Deepgram STT/TTS opérationnelle.',
      };
    } catch (err: unknown) {
      const safe = redactSecrets(err instanceof Error ? err.message : String(err));
      return {
        provider: 'deepgram',
        ok: false,
        configured: true,
        message: `Connexion à Deepgram impossible : ${safe || 'erreur réseau ou délai dépassé'}.`,
      };
    }
  }

  /**
   * Validates Deepgram credentials
   */
  public async healthCheck(): Promise<boolean> {
    const check = await this.checkConnection();
    return check.ok;
  }

  /**
   * Transcribe Audio Buffer or Base64 string to Text via Deepgram Listen REST API
   */
  public async transcribe(
    audioData: Buffer | Uint8Array | string,
    options: SttOptions = {}
  ): Promise<SttResult> {
    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      throw new Error('Deepgram STT is not configured: DEEPGRAM_API_KEY missing from server');
    }

    const model = this.getSttModel(options.model);
    const language = options.language || 'fr';
    const timeoutMs = this.getTimeoutMs(options.timeoutMs);

    // Convert audioData to binary Buffer / Uint8Array
    let rawBytes: Uint8Array;
    let contentType = 'audio/wav';

    if (typeof audioData === 'string') {
      if (audioData.startsWith('data:')) {
        const mimeMatch = audioData.match(/^data:([^;]+);base64,/);
        if (mimeMatch) {
          contentType = mimeMatch[1];
        }
        const base64Content = audioData.replace(/^data:[^;]+;base64,/, '');
        rawBytes = Buffer.from(base64Content, 'base64');
      } else {
        rawBytes = Buffer.from(audioData, 'base64');
      }
    } else {
      rawBytes = audioData;
    }

    if (!rawBytes || rawBytes.length === 0) {
      throw new Error('Audio payload is empty or invalid');
    }

    const queryParams = new URLSearchParams({
      model,
      smart_format: options.smartFormat !== false ? 'true' : 'false',
      punctuate: options.punctuate !== false ? 'true' : 'false',
    });

    if (language === 'auto' || options.detectLanguage) {
      queryParams.set('detect_language', 'true');
    } else {
      queryParams.set('language', language.startsWith('fr') ? 'fr' : language.slice(0, 2));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`https://api.deepgram.com/v1/listen?${queryParams.toString()}`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': contentType,
        },
        body: rawBytes,
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = redactSecrets((await res.text().catch(() => '')).slice(0, 200));
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Authentification Deepgram STT échouée (HTTP ${res.status}) : vérifiez DEEPGRAM_API_KEY.`);
        }
        if (res.status === 429) {
          throw new Error('Limite de requêtes Deepgram STT atteinte (HTTP 429).');
        }
        throw new Error(`Échec Deepgram STT (HTTP ${res.status}) : ${errorText}`);
      }

      const data = await res.json();
      const channel = data.results?.channels?.[0];
      const alt = channel?.alternatives?.[0];

      const transcript = alt?.transcript || '';
      const confidence = alt?.confidence || 0;
      const durationSeconds = data.metadata?.duration || 0;
      const detectedLang = channel?.detected_language || language;

      const words = (alt?.words || []).map((w: any) => ({
        word: w.word,
        start: w.start,
        end: w.end,
        confidence: w.confidence,
      }));

      return {
        text: transcript.trim(),
        confidence,
        durationSeconds,
        languageDetected: detectedLang,
        words,
        providerUsed: 'deepgram',
        modelUsed: model,
      };
    } catch (err: any) {
      if (err.name === 'AbortError' || controller.signal.aborted) {
        throw new Error(`Deepgram STT request timed out after ${timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Synthesize Text to Audio via Deepgram Speak REST API (Aura)
   */
  public async synthesize(text: string, options: TtsOptions = {}): Promise<TtsResult> {
    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      throw new Error('Deepgram TTS is not configured: DEEPGRAM_API_KEY missing from server');
    }

    if (!text || !text.trim()) {
      throw new Error('Text parameter for speech synthesis cannot be empty');
    }

    const voice = this.getTtsModel(options.voice);
    const encoding = options.encoding || 'mp3';
    const timeoutMs = this.getTimeoutMs(options.timeoutMs);

    const effectiveEncoding = encoding === 'wav' || encoding === 'pcm' ? 'linear16' : (encoding || 'mp3');
    const speed = typeof options.speed === 'number' && Number.isFinite(options.speed) && options.speed > 0
      ? options.speed
      : 1;
    const queryParams = new URLSearchParams({
      model: voice,
      encoding: effectiveEncoding,
      speed: String(speed),
    });

    // Deepgram Aura only supports sample_rate for uncompressed raw linear16 encodings.
    // Specifying sample_rate for mp3/opus results in UNSUPPORTED_AUDIO_FORMAT error (HTTP 400).
    if (options.sampleRate && effectiveEncoding === 'linear16') {
      queryParams.set('sample_rate', String(options.sampleRate));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`https://api.deepgram.com/v1/speak?${queryParams.toString()}`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: text.trim() }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = redactSecrets((await res.text().catch(() => '')).slice(0, 200));
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Authentification Deepgram TTS échouée (HTTP ${res.status}) : vérifiez DEEPGRAM_API_KEY.`);
        }
        if (res.status === 429) {
          throw new Error('Limite de requêtes Deepgram TTS atteinte (HTTP 429).');
        }
        throw new Error(`Échec Deepgram TTS (HTTP ${res.status}) : ${errorText}`);
      }

      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const base64Audio = buffer.toString('base64');
      const mimeType = encoding === 'wav' ? 'audio/wav' : 'audio/mp3';

      return {
        audioBase64: base64Audio,
        audioBuffer: buffer,
        mimeType,
        sampleRate: options.sampleRate || 24000,
        providerUsed: 'deepgram',
        modelUsed: voice,
        text,
      };
    } catch (err: any) {
      if (err.name === 'AbortError' || controller.signal.aborted) {
        throw new Error(`Deepgram TTS request timed out after ${timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const deepgramVoiceService = new DeepgramVoiceService();
