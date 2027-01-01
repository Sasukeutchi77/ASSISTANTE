/**
 * xAI Grok Provider for ASSISTANTE / JARVIS
 *
 * Implements AIProvider and Responses API capabilities against https://api.x.ai/v1:
 * - Official Responses API (POST /v1/responses) with streaming SSE & non-streaming execution
 * - Function / Tool Calling + multi-turn history & multimodal image inputs
 * - Runtime model entitlement verification via GET /v1/models starting at grok-4.7
 *   with TTL cache and automatic safe fallback to an available Grok model
 * - Structured error classification (invalid key, insufficient credits, rate limit,
 *   network offline, timeout, upstream server error) with zero secret leakage
 */

import crypto from 'crypto';
import {
  AIProvider,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  StreamOptions,
} from './provider-interface.js';
import { redactSecrets } from './security-redactor.js';

export const DEFAULT_XAI_BASE_URL = 'https://api.x.ai/v1';
export const DEFAULT_GROK_PRIMARY_MODEL = 'grok-4.7';

const GROK_FALLBACK_ORDER = [
  'grok-4.7',
  'grok-4',
  'grok-4-fast-reasoning',
  'grok-4-fast-non-reasoning',
  'grok-3',
  'grok-3-fast',
  'grok-3-mini',
  'grok-2-vision-1212',
];

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

export type GrokErrorCode =
  | 'MISSING_API_KEY'
  | 'AUTH_INVALID_KEY'
  | 'INSUFFICIENT_CREDITS'
  | 'RATE_LIMITED'
  | 'NETWORK_OFFLINE'
  | 'TIMEOUT'
  | 'UPSTREAM_SERVER_ERROR'
  | 'INVALID_RESPONSE';

export class GrokApiError extends Error {
  public readonly code: GrokErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly partialText?: string;

  constructor(
    code: GrokErrorCode,
    statusCode: number,
    message: string,
    retryable = false,
    partialText?: string,
  ) {
    super(redactSecrets(message));
    this.name = 'GrokApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    if (partialText) {
      this.partialText = redactSecrets(partialText);
    }
  }
}

export interface GrokToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, any>;
}

export interface GrokFunctionCall {
  id: string;
  callId: string;
  name: string;
  arguments: Record<string, any>;
  rawArguments: string;
}

export type GrokInputItem =
  | {
      role: 'user' | 'assistant' | 'system';
      content: string | Array<{ type: 'input_text'; text: string } | { type: 'input_image'; image_url: string }>;
    }
  | {
      type: 'function_call';
      call_id: string;
      name: string;
      arguments: string;
    }
  | {
      type: 'function_call_output';
      call_id: string;
      output: string;
    };

export interface GrokResponsesRequestOptions {
  input: GrokInputItem[];
  instructions?: string;
  model?: string;
  tools?: GrokToolDefinition[];
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  stream?: boolean;
  onTextDelta?: (delta: string) => void;
  onTokenUsage?: (usage: { promptTokens: number; completionTokens: number }) => void;
}

export interface GrokResponsesResult {
  responseId?: string;
  modelUsed: string;
  requestedModel: string;
  modelFallbackApplied: boolean;
  text: string;
  toolCalls: GrokFunctionCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export interface GrokModelVerification {
  configured: boolean;
  requestedModel: string;
  resolvedModel: string;
  verified: boolean;
  fallbackApplied: boolean;
  availableModels: string[];
  checkedAt: number;
  errorCode?: GrokErrorCode;
  errorMessage?: string;
}

export interface GrokGenerationHealth {
  keyHash: string;
  baseUrl: string;
  healthy: boolean | null;
  creditsStatus: 'unknown' | 'available' | 'exhausted';
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastErrorCode?: GrokErrorCode;
  lastErrorStatusCode?: number;
  lastErrorMessage?: string;
}

export interface GrokStatusSnapshot {
  backendReachable: true;
  configured: boolean;
  apiKeyConfigured: boolean;
  apiKeyAuthenticated: boolean | null;
  creditsAvailable: boolean | null;
  creditsStatus: 'unknown' | 'available' | 'exhausted';
  modelAvailable: boolean | null;
  generationHealthy: boolean | null;
  operational: boolean;
  apiMode: 'responses';
  baseUrl: string;
  defaultModel: string;
  resolvedModel: string;
  lastVerification: GrokModelVerification | null;
  errorCode?: GrokErrorCode;
  errorMessage?: string;
  keyStorage: 'server_env_only';
  checkedAt: number | null;
}

interface CachedModelsEntry {
  keyHash: string;
  baseUrl: string;
  models: string[];
  checkedAt: number;
}

const CREDIT_FAILURE_STICKY_MS = 5 * 60 * 1000;
const TRANSIENT_FAILURE_STICKY_MS = 30 * 1000;

function safeJsonParseArgs(raw: unknown): { parsed: Record<string, any>; rawStr: string } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { parsed: raw as Record<string, any>, rawStr: JSON.stringify(raw) };
  }
  const str = typeof raw === 'string' ? raw : '{}';
  try {
    const parsed = JSON.parse(str || '{}');
    return {
      parsed: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { value: parsed },
      rawStr: str || '{}',
    };
  } catch {
    return { parsed: { raw: str }, rawStr: str };
  }
}

export class GrokProvider implements AIProvider {
  public readonly id = 'grok';
  public readonly name = 'xAI Grok';
  private modelCache: CachedModelsEntry | null = null;
  private lastVerification: GrokModelVerification | null = null;
  private lastGenerationHealth: GrokGenerationHealth | null = null;

  public clearModelCache(): void {
    this.modelCache = null;
    this.lastVerification = null;
    this.lastGenerationHealth = null;
  }

  public getBaseUrl(): string {
    const raw =
      typeof process !== 'undefined' && process.env
        ? (process.env.XAI_BASE_URL || '').trim()
        : '';
    return (raw || DEFAULT_XAI_BASE_URL).replace(/\/+$/, '');
  }

  private getApiKey(): string {
    if (typeof process === 'undefined' || !process.env) return '';
    return (process.env.XAI_API_KEY || '').trim();
  }

  public isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  public getDefaultModel(): string {
    const envModel =
      typeof process !== 'undefined' && process.env
        ? (process.env.GROK_MODEL || '').trim()
        : '';
    return envModel || DEFAULT_GROK_PRIMARY_MODEL;
  }

  public getSupportedModels(): string[] {
    if (this.modelCache?.models.length) {
      return [...this.modelCache.models];
    }
    return ['grok-4.7', 'grok-4', 'grok-3', 'grok-3-mini', 'grok-2-vision-1212'];
  }

  public getLastVerification(): GrokModelVerification | null {
    return this.lastVerification ? { ...this.lastVerification } : null;
  }

  private computeKeyHash(apiKey: string): string {
    return apiKey ? crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12) : '';
  }

  private getActiveGenerationHealth(apiKey: string, baseUrl: string): GrokGenerationHealth | null {
    if (!this.lastGenerationHealth || !apiKey) return null;
    const keyHash = this.computeKeyHash(apiKey);
    if (this.lastGenerationHealth.keyHash !== keyHash || this.lastGenerationHealth.baseUrl !== baseUrl) {
      return null;
    }
    return { ...this.lastGenerationHealth };
  }

  private recordGenerationSuccess(apiKey: string, baseUrl: string): void {
    const now = Date.now();
    this.lastGenerationHealth = {
      keyHash: this.computeKeyHash(apiKey),
      baseUrl,
      healthy: true,
      creditsStatus: 'available',
      lastSuccessAt: now,
      lastFailureAt: this.lastGenerationHealth?.lastFailureAt ?? null,
    };
  }

  private recordGenerationFailure(apiKey: string, baseUrl: string, err: GrokApiError): void {
    const now = Date.now();
    this.lastGenerationHealth = {
      keyHash: this.computeKeyHash(apiKey),
      baseUrl,
      healthy: false,
      creditsStatus:
        err.code === 'INSUFFICIENT_CREDITS'
          ? 'exhausted'
          : this.lastGenerationHealth?.creditsStatus || 'unknown',
      lastSuccessAt: this.lastGenerationHealth?.lastSuccessAt ?? null,
      lastFailureAt: now,
      lastErrorCode: err.code,
      lastErrorStatusCode: err.statusCode,
      lastErrorMessage: err.message,
    };
  }

  public getStatusSnapshot(): GrokStatusSnapshot {
    const apiKey = this.getApiKey();
    const apiKeyConfigured = apiKey.length > 0;
    const baseUrl = this.getBaseUrl();
    const defaultModel = this.getDefaultModel();
    const verification = this.getLastVerification();
    const genHealth = this.getActiveGenerationHealth(apiKey, baseUrl);
    const now = Date.now();

    if (!apiKeyConfigured) {
      return {
        backendReachable: true,
        configured: false,
        apiKeyConfigured: false,
        apiKeyAuthenticated: false,
        creditsAvailable: null,
        creditsStatus: 'unknown',
        modelAvailable: false,
        generationHealthy: false,
        operational: false,
        apiMode: 'responses',
        baseUrl,
        defaultModel,
        resolvedModel: defaultModel,
        lastVerification: verification,
        errorCode: 'MISSING_API_KEY',
        errorMessage: 'XAI_API_KEY non configurée dans les variables d’environnement serveur.',
        keyStorage: 'server_env_only',
        checkedAt: verification?.checkedAt ?? null,
      };
    }

    const genFailureActive = Boolean(
      genHealth &&
        genHealth.healthy === false &&
        genHealth.lastFailureAt &&
        now - genHealth.lastFailureAt <
          (genHealth.lastErrorCode === 'INSUFFICIENT_CREDITS' || genHealth.lastErrorCode === 'AUTH_INVALID_KEY'
            ? CREDIT_FAILURE_STICKY_MS
            : TRANSIENT_FAILURE_STICKY_MS),
    );

    const apiKeyAuthenticated: boolean | null =
      genFailureActive && genHealth?.lastErrorCode === 'AUTH_INVALID_KEY'
        ? false
        : verification
          ? verification.verified
            ? true
            : verification.errorCode === 'AUTH_INVALID_KEY'
              ? false
              : null
          : null;

    let creditsStatus: 'unknown' | 'available' | 'exhausted' = 'unknown';
    if (genHealth?.creditsStatus === 'exhausted' && genFailureActive) {
      creditsStatus = 'exhausted';
    } else if (verification?.errorCode === 'INSUFFICIENT_CREDITS') {
      creditsStatus = 'exhausted';
    } else if (genHealth?.creditsStatus === 'available') {
      creditsStatus = 'available';
    }

    const creditsAvailable: boolean | null =
      creditsStatus === 'exhausted' ? false : creditsStatus === 'available' ? true : null;

    const modelAvailable: boolean | null = verification ? verification.verified : null;

    const generationHealthy: boolean | null = genHealth
      ? genFailureActive
        ? false
        : genHealth.healthy
      : null;

    const activeErrorCode =
      (genFailureActive ? genHealth?.lastErrorCode : undefined) ||
      (!verification?.verified ? verification?.errorCode : undefined);

    const activeErrorMessage =
      (genFailureActive ? genHealth?.lastErrorMessage : undefined) ||
      (!verification?.verified ? verification?.errorMessage : undefined);

    const operational = Boolean(
      apiKeyConfigured &&
        apiKeyAuthenticated === true &&
        modelAvailable === true &&
        creditsAvailable !== false &&
        generationHealthy !== false,
    );

    return {
      backendReachable: true,
      configured: true,
      apiKeyConfigured: true,
      apiKeyAuthenticated,
      creditsAvailable,
      creditsStatus,
      modelAvailable,
      generationHealthy,
      operational,
      apiMode: 'responses',
      baseUrl,
      defaultModel,
      resolvedModel: verification?.resolvedModel || defaultModel,
      lastVerification: verification,
      ...(activeErrorCode ? { errorCode: activeErrorCode } : {}),
      ...(activeErrorMessage ? { errorMessage: activeErrorMessage } : {}),
      keyStorage: 'server_env_only',
      checkedAt: verification?.checkedAt ?? genHealth?.lastFailureAt ?? genHealth?.lastSuccessAt ?? null,
    };
  }

  public supportsVision(): boolean {
    return true;
  }

  public resolveModel(requestedModel?: string): string {
    if (typeof requestedModel !== 'string' || !requestedModel.trim()) {
      return this.getDefaultModel();
    }
    const clean = requestedModel.trim();
    const stripped = clean.replace(/^(xai|x-ai|grok)\//i, '').trim();
    const lower = stripped.toLowerCase();

    if (lower === 'grok-4.7' || lower.startsWith('grok-4.7')) return stripped;
    if (lower.startsWith('grok-4')) return stripped;
    if (lower.includes('vision')) return stripped.startsWith('grok-') ? stripped : 'grok-2-vision-1212';
    if (lower.includes('grok-3-mini') || lower === 'mini') return 'grok-3-mini';
    if (lower.includes('grok-3-fast')) return 'grok-3-fast';
    if (lower.includes('grok-3')) return 'grok-3';
    if (lower.startsWith('grok-')) return stripped;

    return this.getDefaultModel();
  }

  private getTimeoutMs(override?: number): number {
    if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
      return override;
    }
    const raw =
      typeof process !== 'undefined' && process.env
        ? process.env.GROK_TIMEOUT_MS
        : undefined;
    const parsed = parseInt(raw || '20000', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 20000;
  }

  private classifyHttpError(status: number, bodyText: string, _model: string): GrokApiError {
    const safeBody = redactSecrets(bodyText || '');
    const lower = safeBody.toLowerCase();

    if (
      status === 401 ||
      status === 403 ||
      (status === 400 &&
        (lower.includes('incorrect api key') ||
          lower.includes('invalid api key') ||
          lower.includes('api key not valid')))
    ) {
      return new GrokApiError(
        'AUTH_INVALID_KEY',
        status,
        `Clé API xAI invalide ou refusée (HTTP ${status}) : vérifiez XAI_API_KEY sur https://console.x.ai.`,
        false,
      );
    }

    if (
      status === 402 ||
      (status === 429 &&
        (lower.includes('credit') ||
          lower.includes('balance') ||
          lower.includes('billing') ||
          lower.includes('quota') ||
          lower.includes('insufficient')))
    ) {
      return new GrokApiError(
        'INSUFFICIENT_CREDITS',
        status,
        `Crédits ou quota du service distant épuisés (HTTP ${status}).`,
        false,
      );
    }

    if (status === 429) {
      return new GrokApiError(
        'RATE_LIMITED',
        429,
        `Limite de requêtes du service distant atteinte (HTTP 429).`,
        true,
      );
    }

    if (status >= 500) {
      return new GrokApiError(
        'UPSTREAM_SERVER_ERROR',
        status,
        `Erreur du serveur distant (HTTP ${status}) : ${safeBody.slice(0, 180) || 'Service temporairement indisponible'}`,
        true,
      );
    }

    return new GrokApiError(
      'INVALID_RESPONSE',
      status,
      `Erreur du service distant HTTP ${status} : ${safeBody.slice(0, 200)}`,
      false,
    );
  }

  private classifyFetchError(err: unknown, timeoutMs: number, controllerAborted: boolean): GrokApiError {
    if (err instanceof GrokApiError) return err;
    const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err));
    const errName = err instanceof Error ? err.name : '';

    if (errName === 'AbortError' || errName === 'TimeoutError' || controllerAborted || /timed out|timeout|aborted/i.test(rawMsg)) {
      return new GrokApiError(
        'TIMEOUT',
        504,
        `Délai d’attente du service distant dépassé après ${timeoutMs}ms.`,
        true,
      );
    }

    if (
      /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|ENETUNREACH|EHOSTUNREACH|network|offline/i.test(rawMsg)
    ) {
      return new GrokApiError(
        'NETWORK_OFFLINE',
        503,
        `Connexion impossible au service distant (hors ligne ou réseau indisponible) : ${rawMsg}`,
        true,
      );
    }

    return new GrokApiError('UPSTREAM_SERVER_ERROR', 502, `Erreur de communication avec le service distant : ${rawMsg}`, true);
  }

  /**
   * Lists available models from GET https://api.x.ai/v1/models and resolves the best
   * entitled model starting with the requested model (default: grok-4.7).
   */
  public async verifyModelAvailability(
    preferredModel?: string,
    options: { forceRefresh?: boolean; timeoutMs?: number } = {},
  ): Promise<GrokModelVerification> {
    const requestedModel = this.resolveModel(preferredModel);
    const apiKey = this.getApiKey();
    const baseUrl = this.getBaseUrl();

    if (!apiKey) {
      const result: GrokModelVerification = {
        configured: false,
        requestedModel,
        resolvedModel: requestedModel,
        verified: false,
        fallbackApplied: false,
        availableModels: [],
        checkedAt: Date.now(),
        errorCode: 'MISSING_API_KEY',
        errorMessage: 'XAI_API_KEY non configurée dans les variables d’environnement serveur.',
      };
      this.lastVerification = result;
      return result;
    }

    const keyHash = this.computeKeyHash(apiKey);
    const now = Date.now();
    if (options.forceRefresh && this.lastGenerationHealth?.keyHash === keyHash) {
      // Explicit refresh resets sticky generation error so a replenished balance or recovered endpoint can be retested
      this.lastGenerationHealth = null;
    }

    if (
      !options.forceRefresh &&
      this.modelCache &&
      this.modelCache.keyHash === keyHash &&
      this.modelCache.baseUrl === baseUrl &&
      now - this.modelCache.checkedAt < MODEL_CACHE_TTL_MS
    ) {
      const resolved = this.pickBestAvailableModel(requestedModel, this.modelCache.models);
      const genHealth = this.getActiveGenerationHealth(apiKey, baseUrl);
      const stickyCreditOrAuthErr =
        genHealth &&
        genHealth.healthy === false &&
        genHealth.lastFailureAt &&
        now - genHealth.lastFailureAt < CREDIT_FAILURE_STICKY_MS &&
        (genHealth.lastErrorCode === 'INSUFFICIENT_CREDITS' || genHealth.lastErrorCode === 'AUTH_INVALID_KEY')
          ? genHealth
          : null;

      if (stickyCreditOrAuthErr) {
        const stickyFailRes: GrokModelVerification = {
          configured: true,
          requestedModel,
          resolvedModel: resolved.model,
          verified: false,
          fallbackApplied: resolved.fallbackApplied,
          availableModels: [...this.modelCache.models],
          checkedAt: stickyCreditOrAuthErr.lastFailureAt || this.modelCache.checkedAt,
          errorCode: stickyCreditOrAuthErr.lastErrorCode,
          errorMessage: stickyCreditOrAuthErr.lastErrorMessage,
        };
        this.lastVerification = stickyFailRes;
        return stickyFailRes;
      }

      const cachedRes: GrokModelVerification = {
        configured: true,
        requestedModel,
        resolvedModel: resolved.model,
        verified: true,
        fallbackApplied: resolved.fallbackApplied,
        availableModels: [...this.modelCache.models],
        checkedAt: this.modelCache.checkedAt,
      };
      this.lastVerification = cachedRes;
      return cachedRes;
    }

    const timeoutMs = Math.min(this.getTimeoutMs(options.timeoutMs), 12000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        const apiErr = this.classifyHttpError(res.status, bodyText, requestedModel);
        this.recordGenerationFailure(apiKey, baseUrl, apiErr);
        const failRes: GrokModelVerification = {
          configured: true,
          requestedModel,
          resolvedModel: requestedModel,
          verified: false,
          fallbackApplied: false,
          availableModels: [],
          checkedAt: Date.now(),
          errorCode: apiErr.code,
          errorMessage: apiErr.message,
        };
        this.lastVerification = failRes;
        return failRes;
      }

      const data = await res.json().catch(() => ({}));
      const rawModels: string[] = Array.isArray(data?.data)
        ? data.data
            .map((item: any) => (typeof item === 'string' ? item : item?.id))
            .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];

      const chatModels = rawModels.filter((m) => !/embed|imagine|tts|stt/i.test(m));
      this.modelCache = {
        keyHash,
        baseUrl,
        models: chatModels,
        checkedAt: Date.now(),
      };

      const resolved = this.pickBestAvailableModel(requestedModel, chatModels);
      const genHealth = this.getActiveGenerationHealth(apiKey, baseUrl);
      const stickyCreditErr =
        !options.forceRefresh &&
        genHealth &&
        genHealth.healthy === false &&
        genHealth.lastErrorCode === 'INSUFFICIENT_CREDITS' &&
        genHealth.lastFailureAt &&
        Date.now() - genHealth.lastFailureAt < CREDIT_FAILURE_STICKY_MS
          ? genHealth
          : null;

      if (stickyCreditErr) {
        const failRes: GrokModelVerification = {
          configured: true,
          requestedModel,
          resolvedModel: resolved.model,
          verified: false,
          fallbackApplied: resolved.fallbackApplied,
          availableModels: chatModels,
          checkedAt: this.modelCache.checkedAt,
          errorCode: stickyCreditErr.lastErrorCode,
          errorMessage: stickyCreditErr.lastErrorMessage,
        };
        this.lastVerification = failRes;
        return failRes;
      }

      if (genHealth && (genHealth.lastErrorCode === 'AUTH_INVALID_KEY' || genHealth.lastErrorCode === 'NETWORK_OFFLINE' || genHealth.lastErrorCode === 'TIMEOUT')) {
        this.lastGenerationHealth = {
          ...genHealth,
          healthy: null,
          lastErrorCode: undefined,
          lastErrorStatusCode: undefined,
          lastErrorMessage: undefined,
        };
      }

      const okRes: GrokModelVerification = {
        configured: true,
        requestedModel,
        resolvedModel: resolved.model,
        verified: true,
        fallbackApplied: resolved.fallbackApplied,
        availableModels: chatModels,
        checkedAt: this.modelCache.checkedAt,
      };
      this.lastVerification = okRes;
      return okRes;
    } catch (err) {
      const classified = this.classifyFetchError(err, timeoutMs, controller.signal.aborted);
      this.recordGenerationFailure(apiKey, baseUrl, classified);
      const failRes: GrokModelVerification = {
        configured: true,
        requestedModel,
        resolvedModel: requestedModel,
        verified: false,
        fallbackApplied: false,
        availableModels: [],
        checkedAt: Date.now(),
        errorCode: classified.code,
        errorMessage: classified.message,
      };
      this.lastVerification = failRes;
      return failRes;
    } finally {
      clearTimeout(timer);
    }
  }

  private pickBestAvailableModel(
    requestedModel: string,
    availableModels: string[],
  ): { model: string; fallbackApplied: boolean } {
    if (!availableModels.length) {
      return { model: requestedModel, fallbackApplied: false };
    }

    const reqLower = requestedModel.toLowerCase();
    const exactMatch = availableModels.find((m) => m.toLowerCase() === reqLower);
    if (exactMatch) {
      return { model: exactMatch, fallbackApplied: false };
    }

    const prefixMatch = availableModels.find((m) => m.toLowerCase().startsWith(reqLower));
    if (prefixMatch) {
      return { model: prefixMatch, fallbackApplied: prefixMatch.toLowerCase() !== reqLower };
    }

    for (const candidate of GROK_FALLBACK_ORDER) {
      const hit = availableModels.find((m) => m.toLowerCase() === candidate.toLowerCase());
      if (hit) {
        return { model: hit, fallbackApplied: true };
      }
    }

    const firstGrok = availableModels.find((m) => m.toLowerCase().startsWith('grok-')) || availableModels[0];
    return { model: firstGrok, fallbackApplied: true };
  }

  public async healthCheck(): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const verification = await this.verifyModelAvailability(this.getDefaultModel(), { timeoutMs: 8000 });
    return verification.verified;
  }

  public formatChatMessagesToResponsesInput(messages: ChatMessage[]): GrokInputItem[] {
    const items: GrokInputItem[] = [];
    for (const m of messages) {
      if (m.role === 'system') {
        if (m.content && m.content.trim()) {
          items.push({ role: 'system', content: m.content });
        }
        continue;
      }

      if (m.role === 'tool') {
        const callId = (m.toolCallId || m.name || `tool_${items.length}`).trim();
        items.push({
          type: 'function_call_output',
          call_id: callId,
          output: m.content || '',
        });
        continue;
      }

      if (m.role === 'assistant') {
        if (m.content && m.content.trim()) {
          items.push({ role: 'assistant', content: m.content });
        }
        if (Array.isArray(m.toolCalls)) {
          for (const tc of m.toolCalls) {
            if (!tc?.name) continue;
            items.push({
              type: 'function_call',
              call_id: tc.callId || `call_${items.length}`,
              name: tc.name,
              arguments: tc.arguments || '{}',
            });
          }
        }
        if ((!m.content || !m.content.trim()) && (!m.toolCalls || m.toolCalls.length === 0)) {
          items.push({ role: 'assistant', content: ' ' });
        }
        continue;
      }

      if (m.images && m.images.length > 0) {
        const parts: Array<{ type: 'input_text'; text: string } | { type: 'input_image'; image_url: string }> = [];
        if (m.content && m.content.trim()) {
          parts.push({ type: 'input_text', text: m.content });
        }
        for (const img of m.images) {
          const url =
            img.data.startsWith('http') || img.data.startsWith('data:')
              ? img.data
              : `data:${img.mimeType || 'image/jpeg'};base64,${img.data}`;
          parts.push({ type: 'input_image', image_url: url });
        }
        items.push({ role: 'user', content: parts });
      } else {
        items.push({ role: 'user', content: m.content || ' ' });
      }
    }
    return items;
  }

  private async resolveExecutionModel(
    requestedModel: string | undefined,
    hasImages: boolean,
    timeoutMs: number,
  ): Promise<{ requestedModel: string; resolvedModel: string; fallbackApplied: boolean }> {
    const requested = this.resolveModel(requestedModel);
    const verification = await this.verifyModelAvailability(requested, { timeoutMs: Math.min(timeoutMs, 8000) });

    if (!verification.verified) {
      if (
        verification.errorCode === 'AUTH_INVALID_KEY' ||
        verification.errorCode === 'INSUFFICIENT_CREDITS'
      ) {
        throw new GrokApiError(
          verification.errorCode,
          verification.errorCode === 'AUTH_INVALID_KEY' ? 401 : 402,
          verification.errorMessage || 'Vérification du service distant refusée.',
          false,
        );
      }
      if (verification.errorCode === 'NETWORK_OFFLINE' || verification.errorCode === 'TIMEOUT') {
        throw new GrokApiError(
          verification.errorCode,
          verification.errorCode === 'TIMEOUT' ? 504 : 503,
          verification.errorMessage || 'Service d’intelligence distante inaccessible.',
          true,
        );
      }
    }

    let resolved = verification.resolvedModel || requested;
    let fallbackApplied = verification.fallbackApplied;

    if (hasImages) {
      const lower = resolved.toLowerCase();
      const supportsMultimodal = lower.startsWith('grok-4') || lower.includes('vision');
      if (!supportsMultimodal) {
        const visionModel = verification.availableModels.find(
          (m) => m.toLowerCase().startsWith('grok-4') || m.toLowerCase().includes('vision'),
        );
        resolved = visionModel || 'grok-2-vision-1212';
        fallbackApplied = true;
      }
    }

    return { requestedModel: requested, resolvedModel: resolved, fallbackApplied };
  }

  /**
   * Calls official xAI Responses API (POST https://api.x.ai/v1/responses),
   * supporting both streaming SSE and non-streaming responses as well as tool calls.
   */
  public async createResponse(options: GrokResponsesRequestOptions): Promise<GrokResponsesResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new GrokApiError(
        'MISSING_API_KEY',
        503,
        'Service d’intelligence distante non configuré côté serveur.',
        false,
      );
    }

    const baseUrl = this.getBaseUrl();
    const timeoutMs = this.getTimeoutMs(options.timeoutMs);
    const hasImages = options.input.some(
      (item) => 'content' in item && Array.isArray(item.content) && item.content.some((p) => p.type === 'input_image'),
    );

    const { requestedModel, resolvedModel, fallbackApplied } = await this.resolveExecutionModel(
      options.model,
      hasImages,
      timeoutMs,
    );

    const requestBody: Record<string, any> = {
      model: resolvedModel,
      input: options.input,
      temperature: options.temperature ?? 0.7,
      max_output_tokens: options.maxOutputTokens ?? 4096,
      stream: Boolean(options.stream),
      store: false,
    };

    if (options.instructions && options.instructions.trim()) {
      requestBody.instructions = options.instructions;
    }

    if (options.tools && options.tools.length > 0) {
      requestBody.tools = options.tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      }));
      requestBody.tool_choice = 'auto';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${baseUrl}/responses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw this.classifyHttpError(res.status, errText, resolvedModel);
      }

      if (options.stream) {
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
          const data = await res.json().catch(() => null);
          if (!data || typeof data !== 'object') {
            throw new GrokApiError('INVALID_RESPONSE', 502, 'Réponse JSON invalide du service distant.', true);
          }
          const parsed = this.parseNonStreamingResponsePayload(data, requestedModel, resolvedModel, fallbackApplied);
          if (!parsed.toolCalls.length && parsed.text) {
            options.onTextDelta?.(parsed.text);
          }
          this.recordGenerationSuccess(apiKey, baseUrl);
          return parsed;
        }
        const streamRes = await this.parseStreamingResponsesSse(res, {
          requestedModel,
          resolvedModel,
          fallbackApplied,
          onTextDelta: options.onTextDelta,
          onTokenUsage: options.onTokenUsage,
        });
        this.recordGenerationSuccess(apiKey, baseUrl);
        return streamRes;
      }

      const data = await res.json().catch(() => null);
      if (!data || typeof data !== 'object') {
        throw new GrokApiError('INVALID_RESPONSE', 502, 'Réponse JSON invalide du service distant.', true);
      }

      const parsed = this.parseNonStreamingResponsePayload(data, requestedModel, resolvedModel, fallbackApplied);
      this.recordGenerationSuccess(apiKey, baseUrl);
      return parsed;
    } catch (err) {
      const classified = this.classifyFetchError(err, timeoutMs, controller.signal.aborted);
      this.recordGenerationFailure(apiKey, baseUrl, classified);
      throw classified;
    } finally {
      clearTimeout(timer);
    }
  }

  private parseNonStreamingResponsePayload(
    data: any,
    requestedModel: string,
    resolvedModel: string,
    fallbackApplied: boolean,
  ): GrokResponsesResult {
    let text = typeof data.output_text === 'string' ? data.output_text : '';
    const toolCalls: GrokFunctionCall[] = [];

    if (Array.isArray(data.output)) {
      const textChunks: string[] = [];
      for (const item of data.output) {
        if (!item || typeof item !== 'object') continue;
        if (item.type === 'message' && Array.isArray(item.content)) {
          for (const part of item.content) {
            if ((part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string') {
              textChunks.push(part.text);
            }
          }
        } else if (item.type === 'function_call' && typeof item.name === 'string') {
          const { parsed, rawStr } = safeJsonParseArgs(item.arguments);
          const callId = String(item.call_id || item.id || `call_${Date.now()}_${toolCalls.length}`);
          toolCalls.push({
            id: String(item.id || callId),
            callId,
            name: item.name,
            arguments: parsed,
            rawArguments: rawStr,
          });
        }
      }
      if (!text && textChunks.length > 0) {
        text = textChunks.join('');
      }
    }

    // Fallback compatibility if proxy returned OpenAI chat shape
    if (!text && toolCalls.length === 0 && data.choices?.[0]?.message?.content) {
      text = String(data.choices[0].message.content);
    }

    if (!text && toolCalls.length === 0) {
      throw new GrokApiError(
        'INVALID_RESPONSE',
        502,
        'Réponse vide renvoyée par le service distant.',
        true,
      );
    }

    const promptTokens = Number(data.usage?.input_tokens ?? data.usage?.prompt_tokens ?? 0);
    const completionTokens = Number(data.usage?.output_tokens ?? data.usage?.completion_tokens ?? 0);

    return {
      responseId: typeof data.id === 'string' ? data.id : undefined,
      modelUsed: typeof data.model === 'string' && data.model.trim() ? data.model : resolvedModel,
      requestedModel,
      modelFallbackApplied: fallbackApplied,
      text,
      toolCalls,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: Number(data.usage?.total_tokens ?? promptTokens + completionTokens),
      },
    };
  }

  private async parseStreamingResponsesSse(
    res: Response,
    meta: {
      requestedModel: string;
      resolvedModel: string;
      fallbackApplied: boolean;
      onTextDelta?: (delta: string) => void;
      onTokenUsage?: (usage: { promptTokens: number; completionTokens: number }) => void;
    },
  ): Promise<GrokResponsesResult> {
    if (!res.body) {
      throw new GrokApiError('INVALID_RESPONSE', 502, 'Flux de réponse distant illisible.', true);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let responseId: string | undefined;
    let modelUsed = meta.resolvedModel;
    const toolCalls: GrokFunctionCall[] = [];
    const seenCallIds = new Set<string>();
    let promptTokens = 0;
    let completionTokens = 0;
    let sawCompletedOrDone = false;

    const processEventPayload = (eventType: string, rawData: string) => {
      if (!rawData) return;
      if (rawData === '[DONE]') {
        sawCompletedOrDone = true;
        return;
      }
      let parsed: any;
      try {
        parsed = JSON.parse(rawData);
      } catch {
        return;
      }

      const type = String(parsed.type || eventType || '');

      if (type === 'error' || type === 'response.failed') {
        const msg = parsed.error?.message || parsed.response?.error?.message || 'Échec du flux distant.';
        const code = Number(parsed.error?.status || parsed.error?.code || 502);
        const classified = this.classifyHttpError(Number.isFinite(code) && code >= 400 ? code : 502, msg, modelUsed);
        throw new GrokApiError(classified.code, classified.statusCode, classified.message, classified.retryable, text || undefined);
      }

      if (type === 'response.output_text.delta' && typeof parsed.delta === 'string' && parsed.delta.length > 0) {
        text += parsed.delta;
        meta.onTextDelta?.(parsed.delta);
        return;
      }

      if (type === 'response.output_item.done' && parsed.item?.type === 'function_call') {
        const item = parsed.item;
        const callId = String(item.call_id || item.id || `call_${Date.now()}_${toolCalls.length}`);
        if (!seenCallIds.has(callId) && typeof item.name === 'string') {
          seenCallIds.add(callId);
          const { parsed: argsObj, rawStr } = safeJsonParseArgs(item.arguments);
          toolCalls.push({
            id: String(item.id || callId),
            callId,
            name: item.name,
            arguments: argsObj,
            rawArguments: rawStr,
          });
        }
        return;
      }

      if (type === 'response.completed' && parsed.response) {
        sawCompletedOrDone = true;
        const completed = parsed.response;
        responseId = completed.id || responseId;
        if (typeof completed.model === 'string' && completed.model.trim()) {
          modelUsed = completed.model;
        }
        if (!text && typeof completed.output_text === 'string' && completed.output_text) {
          text = completed.output_text;
          meta.onTextDelta?.(completed.output_text);
        }
        if (Array.isArray(completed.output)) {
          for (const item of completed.output) {
            if (item?.type === 'function_call' && typeof item.name === 'string') {
              const callId = String(item.call_id || item.id || `call_${Date.now()}_${toolCalls.length}`);
              if (!seenCallIds.has(callId)) {
                seenCallIds.add(callId);
                const { parsed: argsObj, rawStr } = safeJsonParseArgs(item.arguments);
                toolCalls.push({
                  id: String(item.id || callId),
                  callId,
                  name: item.name,
                  arguments: argsObj,
                  rawArguments: rawStr,
                });
              }
            } else if (!text && item?.type === 'message' && Array.isArray(item.content)) {
              for (const part of item.content) {
                if ((part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string') {
                  text += part.text;
                  meta.onTextDelta?.(part.text);
                }
              }
            }
          }
        }
        if (completed.usage) {
          promptTokens = Number(completed.usage.input_tokens ?? completed.usage.prompt_tokens ?? promptTokens);
          completionTokens = Number(completed.usage.output_tokens ?? completed.usage.completion_tokens ?? completionTokens);
          meta.onTokenUsage?.({ promptTokens, completionTokens });
        }
        return;
      }

      // OpenAI chat delta fallback support if encountered
      const legacyDelta = parsed.choices?.[0]?.delta?.content;
      if (typeof legacyDelta === 'string' && legacyDelta.length > 0) {
        text += legacyDelta;
        meta.onTextDelta?.(legacyDelta);
      }
      if (parsed.choices?.[0]?.finish_reason) {
        sawCompletedOrDone = true;
      }
      if (parsed.usage) {
        promptTokens = Number(parsed.usage.input_tokens ?? parsed.usage.prompt_tokens ?? promptTokens);
        completionTokens = Number(parsed.usage.output_tokens ?? parsed.usage.completion_tokens ?? completionTokens);
        meta.onTokenUsage?.({ promptTokens, completionTokens });
      }
    };

    let currentEvent = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) {
            currentEvent = '';
            continue;
          }
          if (trimmed.startsWith(':')) continue;
          if (trimmed.startsWith('event:')) {
            currentEvent = trimmed.slice(6).trim();
            continue;
          }
          if (trimmed.startsWith('data:')) {
            const payloadStr = trimmed.slice(5).trim();
            processEventPayload(currentEvent, payloadStr);
          }
        }
      }

      if (buffer.trim().startsWith('data:')) {
        processEventPayload(currentEvent, buffer.trim().slice(5).trim());
      }
    } catch (err) {
      if (err instanceof GrokApiError) {
        if (!err.partialText && text) {
          throw new GrokApiError(err.code, err.statusCode, err.message, err.retryable, text);
        }
        throw err;
      }
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      throw new GrokApiError('UPSTREAM_SERVER_ERROR', 502, `Flux distant interrompu : ${msg}`, true, text || undefined);
    }

    if (!sawCompletedOrDone && toolCalls.length === 0) {
      throw new GrokApiError(
        'UPSTREAM_SERVER_ERROR',
        502,
        text
          ? 'Flux de réponse distant interrompu avant complétion.'
          : 'Flux de réponse distant vide.',
        true,
        text || undefined,
      );
    }

    if (!text && toolCalls.length === 0) {
      throw new GrokApiError(
        'INVALID_RESPONSE',
        502,
        'Flux de réponse distant vide.',
        true,
      );
    }

    return {
      responseId,
      modelUsed,
      requestedModel: meta.requestedModel,
      modelFallbackApplied: meta.fallbackApplied,
      text,
      toolCalls,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
    };
  }

  public async stream(options: StreamOptions): Promise<{ modelUsed: string; chunks: number }> {
    let chunks = 0;
    const input = this.formatChatMessagesToResponsesInput(options.messages);
    const result = await this.createResponse({
      input,
      instructions: options.systemPrompt,
      model: options.model,
      temperature: options.temperature,
      maxOutputTokens: options.maxTokens,
      timeoutMs: options.timeoutMs,
      stream: true,
      onTextDelta: (delta) => {
        chunks++;
        options.onChunk(delta);
      },
      onTokenUsage: options.onTokenUsage,
    });

    if (chunks === 0 && result.text) {
      chunks++;
      options.onChunk(result.text);
    }

    return { modelUsed: result.modelUsed, chunks };
  }

  public async generate(options: GenerateOptions): Promise<GenerateResult> {
    const input = this.formatChatMessagesToResponsesInput(options.messages);
    const result = await this.createResponse({
      input,
      instructions: options.systemPrompt,
      model: options.model,
      temperature: options.temperature,
      maxOutputTokens: options.maxTokens,
      timeoutMs: options.timeoutMs,
      stream: false,
    });

    return {
      text: result.text,
      modelUsed: result.modelUsed,
      usage: {
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
      },
    };
  }
}

export const grokProvider = new GrokProvider();
