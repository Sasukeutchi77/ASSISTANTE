/**
 * Cartesia Voice Service (TTS) for JARVIS
 *
 * Implements Cartesia Sonic Text-to-Speech (POST /tts/bytes) with:
 * - Server-side API key containment (CARTESIA_API_KEY)
 * - Separate connection check (GET /voices)
 * - Clear French error messages when key or voice ID is missing/invalid
 * - Automatic secret redaction on all upstream error messages
 */

import { TtsOptions, TtsResult } from './voice-provider.js';
import { redactSecrets } from './security-redactor.js';

export const DEFAULT_CARTESIA_MODEL = 'sonic-3.6';
export const DEFAULT_CARTESIA_API_VERSION = '2026-08-14';
export const DEFAULT_CARTESIA_BASE_URL = 'https://api.cartesia.ai';
export const DEFAULT_CARTESIA_VOICE_ID = '55f006ff-520f-4413-8c01-b37d4555b194';

export interface VoiceConnectionCheckResult {
  provider: 'cartesia';
  ok: boolean;
  configured: boolean;
  apiKeyConfigured: boolean;
  voiceIdConfigured: boolean;
  statusCode?: number;
  message: string;
}

export class CartesiaVoiceService {
  public readonly id = 'cartesia';
  public readonly name = 'Cartesia Sonic TTS Engine';

  private getApiKey(): string {
    return typeof process !== 'undefined' ? (process.env?.CARTESIA_API_KEY || '').trim() : '';
  }

  public getDefaultVoiceId(): string {
    const envVoice = typeof process !== 'undefined' ? (process.env?.CARTESIA_VOICE_ID || '').trim() : '';
    return envVoice || DEFAULT_CARTESIA_VOICE_ID;
  }

  public getModelId(override?: string): string {
    const envModel = typeof process !== 'undefined' ? (process.env?.CARTESIA_MODEL_ID || '').trim() : '';
    return (override || envModel || DEFAULT_CARTESIA_MODEL).trim();
  }

  public getApiVersion(): string {
    const envVersion = typeof process !== 'undefined' ? (process.env?.CARTESIA_API_VERSION || '').trim() : '';
    return envVersion || DEFAULT_CARTESIA_API_VERSION;
  }

  public getTimeoutMs(override?: number): number {
    if (typeof override === 'number' && Number.isFinite(override) && override > 0) return override;
    const raw = typeof process !== 'undefined' ? parseInt(process.env?.CARTESIA_TIMEOUT_MS || '15000', 10) : 15000;
    return Number.isFinite(raw) && raw > 0 ? raw : 15000;
  }

  public hasApiKey(): boolean {
    return this.getApiKey().length > 0;
  }

  public hasVoiceId(): boolean {
    return this.getDefaultVoiceId().length > 0;
  }

  public isConfigured(): boolean {
    return this.hasApiKey() && this.hasVoiceId();
  }

  /**
   * Tests Cartesia API key validity independently from Deepgram and Grok.
   */
  public async checkConnection(): Promise<VoiceConnectionCheckResult> {
    const apiKey = this.getApiKey();
    const voiceIdConfigured = this.hasVoiceId();

    if (!apiKey) {
      return {
        provider: 'cartesia',
        ok: false,
        configured: false,
        apiKeyConfigured: false,
        voiceIdConfigured,
        message: 'Cartesia non configuré : variable serveur CARTESIA_API_KEY absente.',
      };
    }

    try {
      const res = await fetch(`${DEFAULT_CARTESIA_BASE_URL}/voices`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Cartesia-Version': this.getApiVersion(),
        },
        signal: AbortSignal.timeout(8000),
      });

      if (res.status === 401 || res.status === 403) {
        return {
          provider: 'cartesia',
          ok: false,
          configured: voiceIdConfigured,
          apiKeyConfigured: true,
          voiceIdConfigured,
          statusCode: res.status,
          message: `Clé CARTESIA_API_KEY invalide ou refusée (HTTP ${res.status}).`,
        };
      }

      if (res.status === 429) {
        return {
          provider: 'cartesia',
          ok: false,
          configured: voiceIdConfigured,
          apiKeyConfigured: true,
          voiceIdConfigured,
          statusCode: res.status,
          message: 'Limite de requêtes Cartesia atteinte (HTTP 429).',
        };
      }

      if (!res.ok) {
        return {
          provider: 'cartesia',
          ok: false,
          configured: voiceIdConfigured,
          apiKeyConfigured: true,
          voiceIdConfigured,
          statusCode: res.status,
          message: `Erreur Cartesia (HTTP ${res.status}).`,
        };
      }

      return {
        provider: 'cartesia',
        ok: true,
        configured: voiceIdConfigured,
        apiKeyConfigured: true,
        voiceIdConfigured,
        statusCode: res.status,
        message: voiceIdConfigured
          ? 'Connexion Cartesia TTS opérationnelle.'
          : 'Clé CARTESIA_API_KEY valide, mais CARTESIA_VOICE_ID reste à définir pour activer la synthèse vocale.',
      };
    } catch (err: unknown) {
      const safe = redactSecrets(err instanceof Error ? err.message : String(err));
      return {
        provider: 'cartesia',
        ok: false,
        configured: voiceIdConfigured,
        apiKeyConfigured: true,
        voiceIdConfigured,
        message: `Connexion à Cartesia impossible : ${safe || 'erreur réseau ou délai dépassé'}.`,
      };
    }
  }

  public async healthCheck(): Promise<boolean> {
    const check = await this.checkConnection();
    return check.ok;
  }

  /**
   * Synthesizes speech via Cartesia POST /tts/bytes.
   */
  public async synthesize(text: string, options: TtsOptions = {}): Promise<TtsResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('Cartesia TTS non configuré : CARTESIA_API_KEY absente côté serveur.');
    }

    const voiceId = (options.voice || this.getDefaultVoiceId()).trim();
    if (!voiceId) {
      throw new Error('Cartesia TTS non configuré : CARTESIA_VOICE_ID absente côté serveur.');
    }

    if (!text || !text.trim()) {
      throw new Error('Le texte à synthétiser ne peut pas être vide.');
    }

    const modelId = this.getModelId(options.model);
    const timeoutMs = this.getTimeoutMs(options.timeoutMs);
    const isWav = options.encoding === 'wav' || options.encoding === 'pcm';
    const outputFormat = isWav
      ? {
          container: 'wav',
          encoding: 'pcm_s16le',
          sample_rate: options.sampleRate || 24000,
        }
      : {
          container: 'mp3',
          sample_rate: 44100,
          bit_rate: 128000,
        };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${DEFAULT_CARTESIA_BASE_URL}/tts/bytes`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Cartesia-Version': this.getApiVersion(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model_id: modelId,
          transcript: text.trim(),
          voice: {
            mode: 'id',
            id: voiceId,
          },
          output_format: outputFormat,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = redactSecrets((await res.text().catch(() => '')).slice(0, 200));
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Authentification Cartesia TTS échouée (HTTP ${res.status}) : vérifiez CARTESIA_API_KEY.`);
        }
        if (res.status === 429) {
          throw new Error('Limite de requêtes Cartesia TTS atteinte (HTTP 429).');
        }
        throw new Error(`Échec Cartesia TTS (HTTP ${res.status})${errorText ? ` : ${errorText}` : ''}`);
      }

      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      return {
        audioBase64: buffer.toString('base64'),
        audioBuffer: buffer,
        mimeType: isWav ? 'audio/wav' : 'audio/mp3',
        sampleRate: outputFormat.sample_rate,
        providerUsed: 'cartesia',
        modelUsed: modelId,
        text,
      };
    } catch (err: unknown) {
      if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
        throw new Error(`Délai Cartesia TTS dépassé après ${timeoutMs}ms.`);
      }
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)));
    } finally {
      clearTimeout(timer);
    }
  }
}

export const cartesiaVoiceService = new CartesiaVoiceService();
