/**
 * JARVIS Centralized AI Provider Router
 * 
 * Unified, multi-provider, resilient LLM router with automatic cascading fallback.
 * Routes seamlessly across:
 * 1. Groq (LPU ultra-fast inference)
 * 2. Google Gemini (Multimodal reasoning, 1M+ context, vision)
 * 3. Anthropic Claude (Deep complex reasoning, structured analysis, code synthesis)
 * 4. OpenRouter (Multi-model aggregator)
 * 5. OpenAI (GPT-4o)
 * 6. Local on-device core fallback
 * 
 * All providers implement the unified AIProvider interface.
 * Security: API keys NEVER touch the client or Android frontends.
 */

import { AIProvider, ChatMessage } from './services/provider-interface.js';
import { grokProvider } from './services/grok-provider.js';
import { groqProvider } from './services/groq-provider.js';
import { geminiProvider } from './services/gemini-provider.js';
import { anthropicProvider } from './services/anthropic-provider.js';
import { openRouterProvider, openAiProvider } from './services/openrouter-provider.js';
import { lanProvider } from './services/lan-provider.js';
import { redactSecrets } from './services/security-redactor.js';

export type AIProviderId = 'grok' | 'groq' | 'gemini' | 'anthropic' | 'openrouter' | 'openai' | 'lan' | 'local';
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

// Registry of all AIProvider instances
const providerRegistry: Record<string, AIProvider> = {
  grok: grokProvider,
  groq: groqProvider,
  gemini: geminiProvider,
  anthropic: anthropicProvider,
  openrouter: openRouterProvider,
  openai: openAiProvider,
  lan: lanProvider,
};

const safeEnv: Record<string, string | undefined> =
  typeof process !== 'undefined' && process.env ? process.env : {};

// In-memory runtime configuration that can be updated via API or env vars
const defaultPrimaryProvider: AIProviderId =
  (safeEnv.AI_PROVIDER as AIProviderId) ||
  (safeEnv.XAI_API_KEY || safeEnv.GROK_API_KEY ? 'grok' :
   safeEnv.OPENROUTER_API_KEY ? 'openrouter' :
   safeEnv.GROQ_API_KEY ? 'groq' :
   safeEnv.GEMINI_API_KEY ? 'gemini' :
   safeEnv.ANTHROPIC_API_KEY ? 'anthropic' :
   safeEnv.OPENAI_API_KEY ? 'openai' : 'grok');

let runtimeConfig: AIProviderConfig = {
  primaryProvider: defaultPrimaryProvider,
  secondaryProvider: (safeEnv.AI_SECONDARY_PROVIDER as AIProviderId) || 'gemini',
  fallbackProvider: (safeEnv.AI_FALLBACK_PROVIDER as AIProviderId) || 'local',
  timeoutMs: parseInt(safeEnv.AI_TIMEOUT_MS || '20000', 10),
  maxRetries: parseInt(safeEnv.AI_MAX_RETRIES || '2', 10),
  temperature: 0.7,
  preferredModels: {
    grok: safeEnv.GROK_MODEL || safeEnv.XAI_MODEL || 'grok-4.7',
    openrouter: safeEnv.OPENROUTER_MODEL || 'anthropic/claude-3.5-sonnet',
    groq: safeEnv.GROQ_MODEL || 'llama-3.3-70b-versatile',
    gemini: safeEnv.GEMINI_MODEL || 'gemini-2.5-flash',
    anthropic: safeEnv.ANTHROPIC_MODEL || 'claude-3-7-sonnet-20250219',
    openai: safeEnv.OPENAI_MODEL || 'gpt-4o',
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
          description: 'xAI Grok Responses API (grok-4.7 · Raisonnement & Vision)',
        },
        groq: {
          name: groqProvider.name,
          configured: groqProvider.isConfigured(),
          available: groqProvider.isConfigured(),
          supportsVision: groqProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.groq || groqProvider.getDefaultModel(),
          supportedModels: groqProvider.getSupportedModels(),
          description: 'Groq LPU ultra-low latency inference (~500 tokens/sec)',
        },
        gemini: {
          name: geminiProvider.name,
          configured: geminiProvider.isConfigured(),
          available: geminiProvider.isConfigured(),
          supportsVision: geminiProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.gemini || geminiProvider.getDefaultModel(),
          supportedModels: geminiProvider.getSupportedModels(),
          description: 'Google Gemini 4 Hydrogen / 2.5 Pro (Multimodal 1M+ Context & Vision)',
        },
        anthropic: {
          name: anthropicProvider.name,
          configured: anthropicProvider.isConfigured(),
          available: anthropicProvider.isConfigured(),
          supportsVision: anthropicProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.anthropic || anthropicProvider.getDefaultModel(),
          supportedModels: anthropicProvider.getSupportedModels(),
          description: 'Anthropic Claude 3.7 / 3.5 Sonnet (Deep Structured Reasoning & Vision)',
        },
        openrouter: {
          name: openRouterProvider.name,
          configured: openRouterProvider.isConfigured(),
          available: openRouterProvider.isConfigured(),
          supportsVision: openRouterProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.openrouter || openRouterProvider.getDefaultModel(),
          supportedModels: openRouterProvider.getSupportedModels(),
          description: 'OpenRouter Unified Multi-Model Gateway',
        },
        openai: {
          name: openAiProvider.name,
          configured: openAiProvider.isConfigured(),
          available: openAiProvider.isConfigured(),
          supportsVision: openAiProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.openai || openAiProvider.getDefaultModel(),
          supportedModels: openAiProvider.getSupportedModels(),
          description: 'OpenAI GPT-4o & GPT-4o Mini',
        },
        lan: {
          name: lanProvider.name,
          configured: lanProvider.isConfigured(),
          available: lanProvider.isConfigured(),
          supportsVision: lanProvider.supportsVision(),
          defaultModel: runtimeConfig.preferredModels?.lan || lanProvider.getDefaultModel(),
          supportedModels: lanProvider.getSupportedModels(),
          description: 'Serveur IA Réseau Local (LAN / Ollama / OpenJarvis)',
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
   * Update router configuration dynamically from API
   */
  public static updateConfig(partial: Partial<AIProviderConfig>): AIProviderConfig {
    runtimeConfig = {
      ...runtimeConfig,
      ...partial,
      preferredModels: {
        ...runtimeConfig.preferredModels,
        ...(partial.preferredModels || {}),
      },
    };
    return { ...runtimeConfig };
  }

  /**
   * Builds the cascading provider chain based on:
   * 1. Multimodal / Vision requirement (prioritizes Gemini, Anthropic, OpenAI if images attached)
   * 2. Explicit model requested prefix
   * 3. Configured priority order (primary -> secondary -> fallback -> others)
   */
  private static buildProviderChain(
    requestedModel?: string,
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
    const chain: AIProviderId[] = [];

    // If explicit model requested
    if (requestedModel) {
      const m = requestedModel.toLowerCase();
      if (m.includes('grok') || m.includes('xai') || m.includes('x-ai')) {
        chain.push('grok');
      } else if (m.includes('groq') || m.includes('llama') || m.includes('mixtral') || m.includes('gemma')) {
        chain.push('groq');
      } else if (m.includes('gemini') || m.includes('google')) {
        chain.push('gemini');
      } else if (m.includes('claude') || m.includes('anthropic')) {
        chain.push('anthropic');
      } else if (m.includes('openrouter')) {
        chain.push('openrouter');
      } else if (m.includes('gpt-') || m.includes('openai')) {
        chain.push('openai');
      }
    }

    // If vision is required, prioritize Grok Vision & multimodal engines
    if (requiresVision) {
      if (!chain.includes('grok')) chain.push('grok');
      if (!chain.includes('gemini')) chain.push('gemini');
      if (!chain.includes('anthropic')) chain.push('anthropic');
      if (!chain.includes('openai')) chain.push('openai');
      if (!chain.includes('openrouter')) chain.push('openrouter');
    }

    // Priority order: 1. Grok -> 2. Secondary Cloud Providers -> 3. LAN server (in hybrid mode)
    const orderedDefaults: AIProviderId[] = [
      runtimeConfig.primaryProvider,
      runtimeConfig.secondaryProvider,
      runtimeConfig.fallbackProvider,
      'grok',
      'gemini',
      'anthropic',
      'openrouter',
      'openai',
      'groq',
      ...(executionMode === 'hybrid' ? (['lan'] as AIProviderId[]) : []),
    ];

    for (const p of orderedDefaults) {
      if (p === 'local') continue;
      if (executionMode === 'cloud_only' && p === 'lan') continue;
      if (!chain.includes(p)) {
        chain.push(p);
      }
    }

    return chain.filter((p) => !excluded.has(p));
  }

  /**
   * Executes completion with automatic cascading fallback across providers.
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

    // Check if any message contains image attachments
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

    // Try each provider in sequence (never twice -> loop safe)
    for (const providerId of candidateProviders) {
      if (providerId === 'local' || triedProviders.has(providerId)) continue;
      triedProviders.add(providerId);

      const provider = providerRegistry[providerId];
      if (!provider || !provider.isConfigured()) {
        continue;
      }

      // If request has images and provider doesn't support vision, skip to next
      if (hasImages && !provider.supportsVision()) {
        console.log(`[JarvisAiRouter] Skipping ${providerId} (requires multimodal vision support)`);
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
        console.log(`[JarvisAiRouter] Cascading try -> Provider: ${provider.name} (${providerId}), Model: ${model}`);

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
        console.warn(`[JarvisAiRouter] Provider ${providerId} failed in ${latencyMs}ms: ${errMsg}. Triggering fallback...`);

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
                  : 'Aucun fournisseur IA conversationnel disponible.'),
            );
      (errToThrow as any).attempts = attempts;
      throw errToThrow;
    }

    // Honest explicit offline notice when no conversational LLM succeeded
    console.log('[JarvisAiRouter] All conversational providers exhausted or offline.');
    const fallbackText =
      executionMode === 'local_only'
        ? "Le mode local uniquement est activé : aucun moteur conversationnel embarqué n'est installé sur cet appareil. Les commandes Android, rappels et mémoire locale restent fonctionnels."
        : executionMode === 'lan_only'
          ? 'Le serveur IA réseau local (LAN) est indisponible ou non configuré. Vérifiez son adresse et son état de service.'
          : "Aucun fournisseur IA conversationnel n'est actuellement disponible ou joignable. Les commandes locales, la mémoire et les contrôles de sécurité restent opérationnels.";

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
