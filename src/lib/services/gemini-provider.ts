/**
 * Google Gemini Provider for JARVIS
 * 
 * Powered by official @google/genai SDK.
 * Features: Multimodal vision reasoning, audio understanding, large context window (1M+ tokens).
 * 
 * Security: GEMINI_API_KEY is loaded exclusively server-side via process.env.
 */

import { GoogleGenAI } from '@google/genai';
import {
  AIProvider,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  StreamOptions,
} from './provider-interface.js';

export class GeminiProvider implements AIProvider {
  public readonly id = 'gemini';
  public readonly name = 'Google Gemini Neural Core';

  private clientInstance: GoogleGenAI | null = null;

  private getClient(): GoogleGenAI {
    const apiKey = typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : undefined;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not defined in server environment');
    }
    if (!this.clientInstance) {
      this.clientInstance = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return this.clientInstance;
  }

  public isConfigured(): boolean {
    const key = typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : undefined;
    return !!key && key.trim().length > 0;
  }

  public getDefaultModel(): string {
    return (typeof process !== 'undefined' && process.env?.GEMINI_MODEL) || 'gemini-4-hydrogen';
  }

  public getSupportedModels(): string[] {
    return [
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
    ];
  }

  public supportsVision(): boolean {
    return true;
  }

  public resolveModel(requestedModel?: string): string {
    if (!requestedModel || !requestedModel.trim()) {
      return this.getDefaultModel();
    }
    const clean = requestedModel.toLowerCase().trim().replace(/^google\//, '').replace(/^gemini\//, '');
    if (clean.includes('hydrogen')) return 'gemini-4-hydrogen';
    if (clean.includes('pro')) return 'gemini-2.5-pro';
    if (clean.includes('lite')) return 'gemini-3.1-flash-lite';
    if (clean.includes('2.5')) return 'gemini-2.5-flash';
    if (clean.includes('flash') || clean.includes('latest')) return 'gemini-4-hydrogen';
    return clean.startsWith('gemini-') && !clean.startsWith('gemini-2.0') && !clean.startsWith('gemini-1.5')
      ? clean
      : 'gemini-4-hydrogen';
  }

  public async healthCheck(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    try {
      const client = this.getClient();
      const res = await client.models.generateContent({
        model: this.getDefaultModel(),
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      });
      return !!res.text;
    } catch {
      return false;
    }
  }

  private formatContents(messages: ChatMessage[]): any[] {
    return messages.map((m) => {
      const role = m.role === 'assistant' ? 'model' : 'user';
      const parts: any[] = [];

      // Add text content
      if (m.content) {
        parts.push({ text: m.content });
      }

      // Add multimodal image attachments if present
      if (m.images && m.images.length > 0) {
        for (const img of m.images) {
          const base64Data = img.data.includes('base64,')
            ? img.data.split('base64,')[1]
            : img.data;
          parts.push({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: base64Data,
            },
          });
        }
      }

      if (parts.length === 0) {
        parts.push({ text: ' ' });
      }

      return { role, parts };
    });
  }

  private buildConfig(model: string, systemPrompt?: string, temperature?: number): Record<string, any> {
    const config: Record<string, any> = {};
    if (systemPrompt) {
      config.systemInstruction = systemPrompt;
    }
    if (!model.startsWith('gemini-4-') && typeof temperature === 'number') {
      config.temperature = temperature;
    }
    return config;
  }

  public async stream(options: StreamOptions): Promise<{ modelUsed: string; chunks: number }> {
    if (!this.isConfigured()) {
      throw new Error('Google Gemini is not configured: GEMINI_API_KEY missing');
    }

    const client = this.getClient();
    const initialModel = this.resolveModel(options.model);
    const timeoutMs = options.timeoutMs || parseInt((typeof process !== 'undefined' && process.env?.AI_TIMEOUT_MS) || '20000', 10);

    const formattedContents = this.formatContents(options.messages);

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);

    const candidateModels = [
      initialModel,
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash',
    ].filter((m, idx, arr) => arr.indexOf(m) === idx);

    let chunkCount = 0;
    let activeModel = initialModel;
    let lastError: any = null;

    try {
      for (const currentModel of candidateModels) {
        try {
          activeModel = currentModel;
          const responseStream = await client.models.generateContentStream({
            model: currentModel,
            contents: formattedContents,
            config: this.buildConfig(currentModel, options.systemPrompt, options.temperature ?? 0.7),
          });

          for await (const chunk of responseStream) {
            if (controller.signal.aborted) {
              throw new Error(`Gemini stream timed out after ${timeoutMs}ms`);
            }
            const text = chunk.text || '';
            if (text) {
              chunkCount++;
              options.onChunk(text);
            }
          }

          return { modelUsed: activeModel, chunks: chunkCount };
        } catch (err: any) {
          lastError = err;
          if (controller.signal.aborted) {
            throw new Error(`Gemini request timed out after ${timeoutMs}ms`);
          }
          if (chunkCount > 0) {
            // If already emitted chunks to client, re-throw to avoid duplicate generation
            throw err;
          }
          const isRetriable =
            err.status === 503 ||
            err.status === 429 ||
            err.status === 404 ||
            err.status === 500 ||
            err.message?.includes('high demand') ||
            err.message?.includes('UNAVAILABLE') ||
            err.message?.includes('RESOURCE_EXHAUSTED') ||
            err.message?.includes('not found');

          if (isRetriable && currentModel !== candidateModels[candidateModels.length - 1]) {
            console.warn(`[GeminiProvider] Model '${currentModel}' failed (${err.message?.slice(0, 80)}), trying fallback model...`);
            continue;
          }
          throw err;
        }
      }

      throw lastError || new Error('Gemini failed to generate content across all models');
    } catch (err: any) {
      if (controller.signal.aborted) {
        throw new Error(`Gemini request timed out after ${timeoutMs}ms`);
      }
      if (err.status === 401 || err.message?.includes('API key not valid')) {
        throw new Error(`Gemini Authentication failed (401): Invalid GEMINI_API_KEY`);
      }
      if (err.status === 429 || err.message?.includes('RESOURCE_EXHAUSTED')) {
        throw new Error(`Gemini Quota exceeded (429): Rate limit reached`);
      }
      throw err;
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  public async generate(options: GenerateOptions): Promise<GenerateResult> {
    if (!this.isConfigured()) {
      throw new Error('Google Gemini is not configured: GEMINI_API_KEY missing');
    }

    const client = this.getClient();
    const initialModel = this.resolveModel(options.model);
    const timeoutMs = options.timeoutMs || parseInt((typeof process !== 'undefined' && process.env?.AI_TIMEOUT_MS) || '20000', 10);
    const formattedContents = this.formatContents(options.messages);

    const candidateModels = [
      initialModel,
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
      'gemini-2.5-flash',
    ].filter((m, idx, arr) => arr.indexOf(m) === idx);

    let lastError: any = null;
    for (const currentModel of candidateModels) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const res = await Promise.race([
          client.models.generateContent({
            model: currentModel,
            contents: formattedContents,
            config: this.buildConfig(currentModel, options.systemPrompt, options.temperature ?? 0.7),
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Gemini request timed out after ${timeoutMs}ms`)), timeoutMs);
          }),
        ]);

        return {
          text: res.text || '',
          modelUsed: currentModel,
        };
      } catch (err: any) {
        lastError = err;
        if (err?.status === 401 || err?.message?.includes('API key not valid')) {
          throw new Error('Gemini Authentication failed (401): Invalid GEMINI_API_KEY');
        }
        const isRetriable =
          err?.status === 503 ||
          err?.status === 429 ||
          err?.status === 404 ||
          err?.status === 500 ||
          err?.message?.includes('high demand') ||
          err?.message?.includes('UNAVAILABLE') ||
          err?.message?.includes('RESOURCE_EXHAUSTED') ||
          err?.message?.includes('not found');

        if (isRetriable && currentModel !== candidateModels[candidateModels.length - 1]) {
          console.warn(`[GeminiProvider] Model '${currentModel}' failed (${err.message?.slice(0, 80)}), trying fallback model...`);
          continue;
        }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    throw lastError || new Error('Gemini failed to generate content');
  }
}

export const geminiProvider = new GeminiProvider();
