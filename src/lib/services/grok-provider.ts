/**
 * xAI Grok Provider for JARVIS
 *
 * Implements AIProvider for xAI Grok models (grok-3, grok-3-mini, grok-2-vision-1212)
 * via the OpenAI-compatible Chat Completions API (https://api.x.ai/v1/chat/completions).
 * Security: API keys (XAI_API_KEY / GROK_API_KEY) stay strictly server-side in process.env.
 */

import {
  AIProvider,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  StreamOptions,
} from './provider-interface.js';
import { redactSecrets } from './security-redactor.js';

const XAI_API_URL = 'https://api.x.ai/v1/chat/completions';
const XAI_MODELS_URL = 'https://api.x.ai/v1/models';

export class GrokProvider implements AIProvider {
  public readonly id = 'grok';
  public readonly name = 'xAI Grok';

  private getApiKey(): string {
    if (typeof process === 'undefined' || !process.env) return '';
    return (process.env.XAI_API_KEY || process.env.GROK_API_KEY || '').trim();
  }

  public isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  public getDefaultModel(): string {
    const envModel =
      typeof process !== 'undefined' && process.env
        ? (process.env.GROK_MODEL || process.env.XAI_MODEL || '').trim()
        : '';
    return envModel || 'grok-3';
  }

  public getSupportedModels(): string[] {
    return ['grok-3', 'grok-3-mini', 'grok-2-vision-1212'];
  }

  public supportsVision(): boolean {
    return true;
  }

  public resolveModel(requestedModel?: string): string {
    if (!requestedModel || !requestedModel.trim()) {
      return this.getDefaultModel();
    }
    const clean = requestedModel.trim();
    const stripped = clean.replace(/^(xai|x-ai|grok)\//i, '').trim();
    const lower = stripped.toLowerCase();

    if (lower.includes('vision')) return 'grok-2-vision-1212';
    if (lower.includes('grok-3-mini') || lower.includes('mini')) return 'grok-3-mini';
    if (lower.includes('grok-3-fast')) return 'grok-3-fast';
    if (lower.includes('grok-3')) return 'grok-3';
    if (lower.startsWith('grok-')) return stripped;

    return this.getDefaultModel();
  }

  public async healthCheck(): Promise<boolean> {
    const apiKey = this.getApiKey();
    if (!apiKey) return false;
    try {
      const res = await fetch(XAI_MODELS_URL, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private formatMessages(messages: ChatMessage[], systemPrompt?: string): any[] {
    const formatted: any[] = [];
    if (systemPrompt) {
      formatted.push({ role: 'system', content: systemPrompt });
    }

    for (const m of messages) {
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      if (m.images && m.images.length > 0) {
        const contentParts: any[] = [];
        if (m.content) {
          contentParts.push({ type: 'text', text: m.content });
        }
        for (const img of m.images) {
          const url =
            img.data.startsWith('http') || img.data.startsWith('data:')
              ? img.data
              : `data:${img.mimeType || 'image/jpeg'};base64,${img.data}`;
          contentParts.push({
            type: 'image_url',
            image_url: { url },
          });
        }
        formatted.push({ role, content: contentParts });
      } else {
        formatted.push({
          role,
          content: m.content || ' ',
        });
      }
    }
    return formatted;
  }

  private resolveEffectiveModel(requestedModel: string | undefined, messages: ChatMessage[]): string {
    const resolved = this.resolveModel(requestedModel);
    const hasImages = messages.some((m) => m.images && m.images.length > 0);
    if (hasImages && !resolved.toLowerCase().includes('vision')) {
      return 'grok-2-vision-1212';
    }
    return resolved;
  }

  private getTimeoutMs(override?: number): number {
    if (override) return override;
    const raw =
      typeof process !== 'undefined' && process.env
        ? process.env.GROK_TIMEOUT_MS || process.env.XAI_TIMEOUT_MS || process.env.AI_TIMEOUT_MS
        : undefined;
    return parseInt(raw || '20000', 10);
  }

  public async stream(options: StreamOptions): Promise<{ modelUsed: string; chunks: number }> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('xAI Grok is not configured: XAI_API_KEY missing');
    }

    const model = this.resolveEffectiveModel(options.model, options.messages);
    const timeoutMs = this.getTimeoutMs(options.timeoutMs);
    const formattedMessages = this.formatMessages(options.messages, options.systemPrompt);

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(XAI_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: formattedMessages,
          stream: true,
          temperature: options.temperature ?? 0.7,
          max_tokens: options.maxTokens ?? 4096,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = redactSecrets(await res.text().catch(() => ''));
        if (res.status === 401 || res.status === 403) {
          throw new Error(`xAI Grok Authentication failed (${res.status}): Invalid or unauthorized XAI_API_KEY`);
        }
        if (res.status === 402 || res.status === 429) {
          throw new Error(`xAI Grok Rate limit or quota exceeded (${res.status}) for model ${model}`);
        }
        throw new Error(`xAI Grok HTTP ${res.status}: ${errText.slice(0, 220)}`);
      }

      if (!res.body) {
        throw new Error('xAI Grok response has no readable stream body');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let chunks = 0;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (trimmed === 'data: [DONE]') break;
          if (trimmed.startsWith('data: ')) {
            try {
              const parsed = JSON.parse(trimmed.slice(6));
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                chunks++;
                options.onChunk(delta);
              }
              if (parsed.usage) {
                options.onTokenUsage?.({
                  promptTokens: parsed.usage.prompt_tokens || 0,
                  completionTokens: parsed.usage.completion_tokens || 0,
                });
              }
            } catch {}
          }
        }
      }

      if (chunks === 0) {
        throw new Error(`xAI Grok returned empty stream response for model ${model}`);
      }

      return { modelUsed: model, chunks };
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        throw new Error(`xAI Grok request timed out after ${timeoutMs}ms`);
      }
      throw new Error(redactSecrets(err?.message || String(err)));
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  public async generate(options: GenerateOptions): Promise<GenerateResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('xAI Grok is not configured: XAI_API_KEY missing');
    }

    const model = this.resolveEffectiveModel(options.model, options.messages);
    const timeoutMs = this.getTimeoutMs(options.timeoutMs);
    const formattedMessages = this.formatMessages(options.messages, options.systemPrompt);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(XAI_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: formattedMessages,
          temperature: options.temperature ?? 0.7,
          max_tokens: options.maxTokens ?? 4096,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = redactSecrets(await res.text().catch(() => ''));
        throw new Error(`xAI Grok HTTP ${res.status}: ${errText.slice(0, 220)}`);
      }

      const data = await res.json();
      const text = data.choices?.[0]?.message?.content || '';
      if (!text) {
        throw new Error('xAI Grok returned empty response content');
      }

      return {
        text,
        modelUsed: model,
        usage: {
          promptTokens: data.usage?.prompt_tokens || 0,
          completionTokens: data.usage?.completion_tokens || 0,
        },
      };
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        throw new Error(`xAI Grok request timed out after ${timeoutMs}ms`);
      }
      throw new Error(redactSecrets(err?.message || String(err)));
    } finally {
      clearTimeout(timer);
    }
  }
}

export const grokProvider = new GrokProvider();
