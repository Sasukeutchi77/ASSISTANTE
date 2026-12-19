/**
 * JARVIS Centralized AI Provider Router (Grok-Only Cloud Architecture)
 *
 * Routes cloud AI inference exclusively through xAI Grok (default: grok-4.7,
 * XAI_API_KEY strictly server-side), with optional private LAN server support
 * (Ollama / vLLM / OpenJarvis LAN) and deterministic local core fallback.
 *
 * Security: API keys NEVER touch the browser or Android clients.
 */

import { AIProvider, ChatMessage } from './services/provider-interface.js';
import { grokProvider, DEFAULT_GROK_PRIMARY_MODEL } from './services/grok-provider.js';
import { lanProvider } from './services/lan-provider.js';
import { redactSecrets } from './services/security-redactor.js';

export type AIProviderId = 'grok' | 'lan' | 'local';
export type RouterExecutionMode = 'hybrid' | 'cloud_only' | 'lan_only' | 'local_only';

export interface AIProviderConfig {
  primaryProvider: AIProviderId;
  secondaryProvider: AIProviderId;
  fallbackProvider: AIProviderId;
  timeoutMs: number;
  maxRetries: number;
  temperature?: number;
  preferredModels?: Partial<Record<AIProviderId, string>>;
}

export interface ProviderExecutionResult {
  provider: AIProviderId;
  modelUsed: string;
  success: boolean;
  error?: string;
  errorCode?: string;
  statusCode?: number;
  latencyMs: number;
}

export interface RouterHealthStatus {
  activeConfig: AIProviderConfig;
  providers: Record<
    AIProviderId,
    {
      name: string;
      configured: boolean;
      available: boolean;
      supportsVision: boolean;
      defaultModel: string;
      supportedModels: string[];
      description: string;
    }
  >;
}

const VALID_PROVIDER_IDS: ReadonlySet<AIProviderId> = new Set(['grok', 'lan', 'local']);

// Registry of active AIProvider instances (exclusively xAI Grok for cloud + optional private LAN)
const providerRegistry: Record<string, AIProvider> = {
  grok: grokProvider,
  lan: lanProvider,
};

const safeEnv: Record<string, string | undefined> =
  typeof process !== 'undefined' && process.env ? process.env : {};

function normalizeProviderId(raw: unknown, fallback: AIProviderId): AIProviderId {
  if (typeof raw === 'string' && VALID_PROVIDER_IDS.has(raw as AIProviderId)) {
    return raw as AIProviderId;
  }
  return fallback;
}

let runtimeConfig: AIProviderConfig = {
  primaryProvider: 'grok',
  secondaryProvider: normalizeProviderId(safeEnv.AI_SECONDARY_PROVIDER, 'lan'),
  fallbackProvider: normalizeProviderId(safeEnv.AI_FALLBACK_PROVIDER, 'local'),
  timeoutMs: parseInt(safeEnv.AI_TIMEOUT_MS || safeEnv.GROK_TIMEOUT_MS || '20000', 10) || 20000,
  maxRetries: parseInt(safeEnv.AI_MAX_RETRIES || '2', 10) || 2,
  temperature: 0.7,
  preferredModels: {
    grok: safeEnv.GROK_MODEL || safeEnv.XAI_MODEL || DEFAULT_GROK_PRIMARY_MODEL,
    lan: safeEnv.LAN_LLM_MODEL || safeEnv.OPENJARVIS_LAN_MODEL || 'qwen2.5:7b',
    local: 'jarvis-ondevice-core',
  },
};

export class JarvisAiRouter {
  /**
   * Get provider instance from registry
   */
  public static getProvider(id: string): AIProvider | undefined {
    return providerRegistry[id];
  }

  /**
   * Returns current active configuration and provider availability
   */
  public static getStatus(): RouterHealthStatus {
    return {
      activeConfig: { ...runtimeConfig },
      providers: {
        grok: {
          name: grokProvider.name,
          configured: grokProvider.isConfigured(),
          available: grokProvider.isConfigured(),
          supportsVision: grokProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.grok || grokProvider.getDefaultModel(),
          supportedModels: grokProvider.getSupportedModels(),
          description: 'xAI Grok Responses API (grok-4.7 · Moteur cloud exclusif)',
        },
        lan: {
          name: lanProvider.name,
          configured: lanProvider.isConfigured(),
          available: lanProvider.isConfigured(),
          supportsVision: lanProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.lan || lanProvider.getDefaultModel(),
          supportedModels: lanProvider.getSupportedModels(),
          description: 'Serveur IA Réseau Local optionnel (LAN / Ollama / OpenJarvis)',
        },
        local: {
          name: 'Moteur JARVIS On-Device',
          configured: true,
          available: false,
          supportsVision: false,
          defaultModel: 'jarvis-ondevice-core',
          supportedModels: ['jarvis-ondevice-core'],
          description: 'Commandes Android, mémoire et outils déterministes hors ligne (pas de LLM conversationnel local)',
        },
      },
    };
  }

  /**
   * Returns list of currently available and configured provider IDs
   */
  public static getAvailableProviders(): string[] {
    const status = this.getStatus();
    return Object.entries(status.providers)
      .filter(([_, p]) => p.available)
      .map(([id]) => id);
  }

  /**
   * Update router configuration dynamically from API (restricting providers to grok / lan / local)
   */
  public static updateConfig(partial: Partial<AIProviderConfig>): AIProviderConfig {
    const sanitizedPreferred: Partial<Record<AIProviderId, string>> = {
      ...runtimeConfig.preferredModels,
    };
    if (partial.preferredModels) {
      for (const [k, v] of Object.entries(partial.preferredModels)) {
        if (VALID_PROVIDER_IDS.has(k as AIProviderId) && typeof v === 'string' && v.trim()) {
          sanitizedPreferred[k as AIProviderId] = v.trim();
        }
      }
    }

    runtimeConfig = {
      ...runtimeConfig,
      primaryProvider: normalizeProviderId(partial.primaryProvider, runtimeConfig.primaryProvider),
      secondaryProvider: normalizeProviderId(partial.secondaryProvider, runtimeConfig.secondaryProvider),
      fallbackProvider: normalizeProviderId(partial.fallbackProvider, runtimeConfig.fallbackProvider),
      timeoutMs:
        typeof partial.timeoutMs === 'number' && Number.isFinite(partial.timeoutMs) && partial.timeoutMs >= 1000
          ? Math.min(partial.timeoutMs, 120000)
          : runtimeConfig.timeoutMs,
      maxRetries:
        typeof partial.maxRetries === 'number' && Number.isFinite(partial.maxRetries) && partial.maxRetries >= 0
          ? Math.min(Math.floor(partial.maxRetries), 5)
          : runtimeConfig.maxRetries,
      temperature:
        typeof partial.temperature === 'number' && Number.isFinite(partial.temperature)
          ? Math.min(Math.max(partial.temperature, 0), 2)
          : runtimeConfig.temperature,
      preferredModels: sanitizedPreferred,
    };
    return { ...runtimeConfig };
  }

  /**
   * Builds the provider chain strictly using xAI Grok for cloud and optional LAN in hybrid/lan_only modes.
   */
  private static buildProviderChain(
    _requestedModel?: string,
    requiresVision = false,
    executionMode: RouterExecutionMode = 'hybrid',
    excludeProviders?: string[],
  ): AIProviderId[] {
    if (executionMode === 'local_only') {
      return [];
    }
    if (executionMode === 'lan_only') {
      return excludeProviders?.includes('lan') ? [] : ['lan'];
    }

    const excluded = new Set(excludeProviders || []);
    const chain: AIProviderId[] = ['grok'];

    // Only allow private LAN server in hybrid mode when vision is not strictly required
    if (executionMode === 'hybrid' && !requiresVision) {
      chain.push('lan');
    }

    return chain.filter((p) => !excluded.has(p));
  }

  /**
   * Executes completion through xAI Grok (and optional private LAN in hybrid mode).
   */
  public static async executeStream(
    params: {
      messages: ChatMessage[];
      systemPrompt: string;
      model?: string;
      temperature?: number;
      timeoutMs?: number;
      throwOnAllFailed?: boolean;
      executionMode?: RouterExecutionMode;
      excludeProviders?: string[];
      onChunk: (chunk: string) => void;
      onStreamReset?: (info: { fromProvider: string; toProvider: string; reason: string }) => void;
      onTokenUsage?: (usage: { promptTokens: number; completionTokens: number }) => void;
    }
  ): Promise<{ providerUsed: AIProviderId; modelUsed: string; attempts: ProviderExecutionResult[] }> {
    const attempts: ProviderExecutionResult[] = [];

    const hasImages = params.messages.some((m) => m.images && m.images.length > 0);
    const executionMode: RouterExecutionMode = params.executionMode || 'hybrid';
    const candidateProviders = this.buildProviderChain(
      params.model,
      hasImages,
      executionMode,
      params.excludeProviders,
    );

    const timeoutMs = params.timeoutMs || runtimeConfig.timeoutMs || 20000;
    let lastError: unknown = null;
    const triedProviders = new Set<string>(params.excludeProviders || []);
    let hadEmittedToCaller = false;
    let lastFailedProviderId: string | null = null;
    let lastFailureReason = '';

    for (const providerId of candidateProviders) {
      if (providerId === 'local' || triedProviders.has(providerId)) continue;
      triedProviders.add(providerId);

      const provider = providerRegistry[providerId];
      if (!provider || !provider.isConfigured()) {
        continue;
      }

      if (hasImages && !provider.supportsVision()) {
        continue;
      }

      const preferredForProvider = runtimeConfig.preferredModels?.[providerId];
      const model = provider.resolveModel(params.model || preferredForProvider);
      const startTime = Date.now();
      let attemptChunks = 0;
      let sentResetForThisAttempt = false;

      const trackingOnChunk = (chunk: string) => {
        if (!chunk) return;
        if (hadEmittedToCaller && !sentResetForThisAttempt && lastFailedProviderId) {
          sentResetForThisAttempt = true;
          if (params.onStreamReset) {
            params.onStreamReset({
              fromProvider: lastFailedProviderId,
              toProvider: providerId,
              reason: lastFailureReason || 'Erreur en cours de flux',
            });
          } else {
            params.onChunk('\n\n');
          }
        }
        attemptChunks++;
        hadEmittedToCaller = true;
        params.onChunk(chunk);
      };

      try {
        console.log(`[JarvisAiRouter] Try -> Provider: ${provider.name} (${providerId}), Model: ${model}`);

        const streamRes = await provider.stream({
          messages: params.messages,
          systemPrompt: params.systemPrompt,
          model,
          temperature: params.temperature ?? runtimeConfig.temperature ?? 0.7,
          timeoutMs,
          onChunk: trackingOnChunk,
          onTokenUsage: params.onTokenUsage,
        });

        const latencyMs = Date.now() - startTime;
        const effectiveModel = streamRes.modelUsed || model;
        attempts.push({
          provider: providerId,
          modelUsed: effectiveModel,
          success: true,
          latencyMs,
        });

        console.log(`[JarvisAiRouter] Success with provider: ${providerId} (${latencyMs}ms)`);
        return {
          providerUsed: providerId,
          modelUsed: effectiveModel,
          attempts,
        };
      } catch (err: any) {
        lastError = err;
        const latencyMs = Date.now() - startTime;
        const errMsg = redactSecrets(err?.message || String(err));
        const errorCode = typeof err?.code === 'string' ? err.code : undefined;
        const statusCode = typeof err?.statusCode === 'number' ? err.statusCode : undefined;
        console.warn(`[JarvisAiRouter] Provider ${providerId} failed in ${latencyMs}ms: ${errMsg}.`);

        attempts.push({
          provider: providerId,
          modelUsed: model,
          success: false,
          error: errMsg,
          errorCode,
          statusCode,
          latencyMs,
        });

        if (attemptChunks > 0) {
          hadEmittedToCaller = true;
        }
        lastFailedProviderId = providerId;
        lastFailureReason = errMsg;
      }
    }

    if (params.throwOnAllFailed) {
      const errToThrow =
        lastError instanceof Error
          ? lastError
          : new Error(
              attempts.map((a) => `${a.provider}: ${a.error || 'unavailable'}`).join(' | ') ||
                (executionMode === 'lan_only'
                  ? 'Serveur IA réseau local (LAN) non configuré ou inaccessible.'
                  : 'xAI Grok est indisponible ou non configuré (XAI_API_KEY).'),
            );
      (errToThrow as any).attempts = attempts;
      throw errToThrow;
    }

    console.log('[JarvisAiRouter] Grok cloud engine unavailable or offline.');
    const fallbackText =
      executionMode === 'local_only'
        ? "Le mode local uniquement est activé : aucun moteur conversationnel embarqué n'est installé sur cet appareil. Les commandes Android, rappels et mémoire locale restent fonctionnels."
        : executionMode === 'lan_only'
          ? 'Le serveur IA réseau local (LAN) est indisponible ou non configuré. Vérifiez son adresse et son état de service.'
          : "Le moteur xAI Grok n'est actuellement pas disponible ou joignable. Les commandes locales, la mémoire et les contrôles de sécurité restent opérationnels.";

    params.onChunk(fallbackText);

    attempts.push({
      provider: 'local',
      modelUsed: 'offline_explicit_notice',
      success: false,
      error: fallbackText,
      latencyMs: 1,
    });

    return {
      providerUsed: 'local',
      modelUsed: 'offline_explicit_notice',
      attempts,
    };
  }

  /**
   * Executes completion and aggregates text result.
   */
  public static async executeText(
    params: {
      messages: ChatMessage[];
      systemPrompt?: string;
      model?: string;
      temperature?: number;
      timeoutMs?: number;
      throwOnAllFailed?: boolean;
      executionMode?: RouterExecutionMode;
      excludeProviders?: string[];
    }
  ): Promise<{ text: string; providerUsed: AIProviderId; modelUsed: string; attempts: ProviderExecutionResult[] }> {
    let fullText = '';
    const result = await this.executeStream({
      messages: params.messages,
      systemPrompt: params.systemPrompt || '',
      model: params.model,
      temperature: params.temperature,
      timeoutMs: params.timeoutMs,
      throwOnAllFailed: params.throwOnAllFailed,
      executionMode: params.executionMode,
      excludeProviders: params.excludeProviders,
      onChunk: (chunk: string) => {
        fullText += chunk;
      },
      onStreamReset: () => {
        fullText = '';
      },
    });

    return {
      text: fullText.trim(),
      providerUsed: result.providerUsed,
      modelUsed: result.modelUsed,
      attempts: result.attempts,
    };
  }
}
