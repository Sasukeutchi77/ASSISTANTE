/**
 * LAN / Local Network Inference Provider for ASSISTANTE / JARVIS
 *
 * Connects to a user-configured OpenAI-compatible LAN server (Ollama, vLLM, LocalAI, OpenJarvis LAN)
 * via OPENJARVIS_LAN_URL or LAN_LLM_URL.
 * Enforces SSRF & transport safety: HTTPS for remote hosts, HTTP allowed only on private/loopback/local hosts.
 */

import {
  AIProvider,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  StreamOptions,
} from './provider-interface.js';
import { redactSecrets } from './security-redactor.js';

export function isPrivateOrLocalLanHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '10.0.2.2' || h.endsWith('.local')) {
    return true;
  }
  if (h.startsWith('10.') || h.startsWith('192.168.')) {
    return true;
  }
  const match = h.match(/^172\.(\d{1,3})\./);
  if (match) {
    const octet = Number(match[1]);
    if (Number.isFinite(octet) && octet >= 16 && octet <= 31) {
      return true;
    }
  }
  return false;
}

export function validateLanServerUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const scheme = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (!host) return null;
    if (scheme === 'https:') return trimmed;
    if (scheme === 'http:' && isPrivateOrLocalLanHost(host)) return trimmed;
    return null;
  } catch {
    return null;
  }
}

export class LanProvider implements AIProvider {
  public readonly id = 'lan';
  public readonly name = 'Serveur IA Réseau Local (LAN)';

  public getBaseUrl(): string | null {
    if (typeof process === 'undefined' || !process.env) return null;
    const raw = (process.env.OPENJARVIS_LAN_URL || process.env.LAN_LLM_URL || '').trim();
    return validateLanServerUrl(raw);
  }

  private getApiKey(): string {
    if (typeof process === 'undefined' || !process.env) return '';
    return (process.env.OPENJARVIS_LAN_API_KEY || '').trim();
  }

  public isConfigured(): boolean {
    return this.getBaseUrl() !== null;
  }

  public getDefaultModel(): string {
    if (typeof process !== 'undefined' && process.env) {
      const envModel = (process.env.LAN_LLM_MODEL || process.env.OPENJARVIS_LAN_MODEL || '').trim();
      if (envModel) return envModel;
    }
    return 'qwen2.5:7b';
  }

  public getSupportedModels(): string[] {
    return [this.getDefaultModel(), 'qwen2.5:7b', 'llama3.2', 'mistral'];
  }

  public supportsVision(): boolean {
    return false;
  }

  public resolveModel(requestedModel?: string): string {
    const clean = (requestedModel || '').trim();
    if (!clean) return this.getDefaultModel();
    const lower = clean.toLowerCase();
    if (
      lower.startsWith('grok') ||
      lower.startsWith('gemini') ||
      lower.startsWith('claude') ||
      lower.startsWith('gpt-') ||
      lower.includes('openrouter')
    ) {
      return this.getDefaultModel();
    }
    return clean;
  }

  public async healthCheck(): Promise<boolean> {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl) return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const headers: Record<string, string> = {};
    const apiKey = this.getApiKey();
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    try {
      const res = await fetch(`${baseUrl}/health`, { method: 'GET', headers, signal: controller.signal });
      if (res.ok) return true;
      if (res.status === 404) {
        const tagsRes = await fetch(`${baseUrl}/api/tags`, { method: 'GET', headers, signal: controller.signal });
        return tagsRes.ok;
      }
      return false;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private formatMessages(messages: ChatMessage[], systemPrompt?: string) {
    const out: Array<{ role: string; content: string }> = [];
    if (systemPrompt && systemPrompt.trim()) {
      out.push({ role: 'system', content: systemPrompt });
    }
    for (const m of messages) {
      if (m.role === 'system' && systemPrompt) continue;
      out.push({
        role: m.role === 'tool' ? 'user' : m.role,
        content: m.content || '',
      });
    }
    return out;
  }

  public async stream(options: StreamOptions): Promise<{ modelUsed: string; chunks: number }> {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl) {
      throw new Error('Serveur IA réseau local (LAN) non configuré.');
    }

    const model = this.resolveModel(options.model);
    const timeoutMs = options.timeoutMs || 20000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const apiKey = this.getApiKey();
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    try {
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: this.formatMessages(options.messages, options.systemPrompt),
          temperature: options.temperature ?? 0.7,
          max_tokens: options.maxTokens ?? 2048,
          stream: true,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = redactSecrets(await res.text().catch(() => ''));
        throw new Error(`Erreur serveur LAN HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/event-stream')) {
        const json: any = await res.json().catch(() => null);
        const content = String(json?.choices?.[0]?.message?.content || json?.message?.content || '').trim();
        if (!content) {
          throw new Error('Réponse vide du serveur LAN.');
        }
        options.onChunk(content);
        return { modelUsed: json?.model || model, chunks: 1 };
      }

      if (!res.body) {
        throw new Error('Flux LAN illisible.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let chunks = 0;
      let modelUsed = model;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payloadStr = trimmed.slice(5).trim();
          if (!payloadStr || payloadStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payloadStr);
            if (typeof parsed.model === 'string' && parsed.model.trim()) {
              modelUsed = parsed.model;
            }
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              chunks++;
              options.onChunk(delta);
            }
          } catch {
            // ignore incomplete JSON line
          }
        }
      }

      if (chunks === 0) {
        throw new Error('Aucun contenu reçu du serveur LAN.');
      }
      return { modelUsed, chunks };
    } finally {
      clearTimeout(timer);
    }
  }

  public async generate(options: GenerateOptions): Promise<GenerateResult> {
    let text = '';
    const res = await this.stream({
      ...options,
      onChunk: (d) => {
        text += d;
      },
    });
    return {
      text: text.trim(),
      modelUsed: res.modelUsed,
    };
  }
}

export const lanProvider = new LanProvider();
