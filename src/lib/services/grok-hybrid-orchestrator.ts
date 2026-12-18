/**
 * GROK HYBRID ORCHESTRATOR (ASSISTANTE / OpenJarvis)
 *
 * Implements the hybrid architecture where:
 * 1. Deterministic local engines (Security Governor, Context Engine, Local Memory,
 *    Calculator, ActionResolver) handle simple local commands, telemetry, explicit
 *    memory commands, and safety controls WITHOUT burning Grok API calls.
 * 2. Official xAI Grok Responses API (starting at grok-4.7) serves as the primary
 *    reasoning, general knowledge, multimodal, and multi-function orchestration engine.
 * 3. Only relevant top-K local memory snippets are selectively injected per query;
 *    full memory is never dumped, and remote memory is never fabricated.
 * 4. Grok NEVER executes Android actions directly: every proposed action goes through
 *    ActionResolver + SecurityManager + PermissionManager + ScreenPrivacy / confirmation gates.
 */

import crypto from 'crypto';
import {
  grokProvider,
  GrokApiError,
  GrokInputItem,
  GrokToolDefinition,
} from './grok-provider.js';
import { JarvisAiRouter, type RouterExecutionMode } from '../ai-router.js';
import { formatSafeErrorMessage, redactSecrets } from './security-redactor.js';
import { memoryManager } from '../memory/memory-manager.js';
import { memoryRetriever } from '../memory/memory-retriever.js';
import { contextEngine } from './context/context-engine.js';
import {
  securityManager,
  auditLogger,
  ActionSecurityLevel,
} from './security/index.js';
import { ActionResolver } from '../android/action-resolver.js';
import { weatherService } from './weather/weather-service.js';
import { WebSearchService } from './web-search-service.js';
import { AndroidCommandBridge } from '../server/android-command-bridge.js';
import {
  evaluateSafeArithmetic,
  type SessionScopedState,
} from '../server/security-middleware.js';
import { classifyProtectedScreenForAction } from '../server/screen-vision-service.js';

export const MAX_HYBRID_HISTORY_MESSAGES = 16;
export const MAX_HYBRID_HISTORY_CHARS = 64_000;
export const MAX_TOOL_ORCHESTRATION_ROUNDS = 4;

export interface HybridChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: Array<{ callId: string; name: string; arguments: string }>;
  images?: Array<{ mimeType: string; data: string }>;
}

export interface HybridToolTrace {
  tool: string;
  arguments: Record<string, any>;
  result: string;
  success: boolean;
  latencyMs: number;
}

export interface ProposedAndroidActionGateResult {
  actionId: string;
  intentType: string;
  commandText: string;
  status: 'confirmation_required' | 'blocked' | 'queued' | 'unsupported';
  executed: boolean;
  requiresConfirmation: boolean;
  confirmationToken?: string;
  title?: string;
  prompt?: string;
  severity?: 'low' | 'medium' | 'high' | 'critical';
  commandId?: string;
  reason: string;
}

export interface HybridRouteDecision {
  mode: 'local_only' | 'grok_cloud';
  reason: string;
  localCategory?:
    | 'emergency_stop'
    | 'killswitch'
    | 'explicit_memory'
    | 'context_read'
    | 'local_calculator'
    | 'android_local_command';
}

export type HybridExecutionMode = RouterExecutionMode;

export interface HybridExecutionResult {
  success: boolean;
  route: HybridRouteDecision;
  reply: string;
  spokenSummary: string;
  providerUsed: string;
  modelUsed: string;
  modelFallbackApplied: boolean;
  fallbackOccurred: boolean;
  midStreamFallback?: boolean;
  triedProviders?: string[];
  grokApiCalls: number;
  selectiveMemoriesInjected: number;
  toolTraces: HybridToolTrace[];
  proposedActions: ProposedAndroidActionGateResult[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  errorCode?: string;
  errorStatusCode?: number;
  errorMessage?: string;
}

export interface HybridExecutionOptions {
  messages: HybridChatMessage[];
  session?: SessionScopedState;
  contextMemory?: string[];
  model?: string;
  temperature?: number;
  timeoutMs?: number;
  enableTools?: boolean;
  allowFallbackRouter?: boolean;
  executionMode?: HybridExecutionMode;
  onTextDelta?: (delta: string) => void;
  onStreamReset?: (info: { fromProvider: string; toProvider: string; reason: string }) => void;
  onToolStart?: (tool: string, args: Record<string, any>) => void;
  onToolEnd?: (trace: HybridToolTrace) => void;
}

const SENSITIVE_ANDROID_INTENTS = new Set([
  'DEVICE_ADMIN_LOCK',
  'DEVICE_ADMIN_RESET',
  'UNLOCK_DEVICE',
  'SYSTEM_UPDATE_APPLY',
  'MAKE_PHONE_CALL',
  'SEND_SMS',
  'SCHEDULE_MESSAGE',
]);

const SENSITIVE_ACTION_PATTERN =
  /\b(lock_device|unlock_device|factory_reset|wipe|wipe_data|reset|delete|supprime|efface|send_message|send_sms|make_call|phone_call|appelle|pay|payer|virement|transfer|bank|banque|password|pin)\b/i;

function isExplicitMemoryCommand(query: string): boolean {
  const lower = query.toLowerCase().trim();
  return (
    lower.startsWith('retiens que') ||
    lower.startsWith('retiens ceci') ||
    lower.startsWith('souviens-toi de') ||
    lower.startsWith('souviens-toi que') ||
    lower.startsWith('enregistre dans ma mémoire') ||
    lower.startsWith('mémorise que') ||
    lower.startsWith('mémorise ceci') ||
    lower.includes('retiens ceci') ||
    lower.includes('souviens-toi que') ||
    lower.startsWith('oublie que') ||
    lower.startsWith('oublie ceci') ||
    lower.startsWith('ne retiens plus') ||
    lower.startsWith('efface de ta mémoire') ||
    lower.includes('oublie ceci') ||
    lower.includes('supprime ce souvenir') ||
    lower.includes('supprime de ma mémoire') ||
    lower.includes('que sais-tu sur mon projet') ||
    lower.includes("qu'est-ce que tu sais sur mon projet") ||
    lower.includes('que sais-tu sur moi') ||
    lower.includes("qu'est-ce que tu sais sur moi") ||
    lower.includes('quelles sont mes préférences') ||
    lower.includes('quelles sont mes habitudes')
  );
}

function isEmergencyOrKillswitchCommand(query: string): 'emergency' | 'killswitch' | null {
  const qLower = query.toLowerCase().trim();
  if (
    qLower === 'stop' ||
    qLower === 'jarvis, stop' ||
    qLower === 'jarvis stop' ||
    qLower === 'jarvis, stop.' ||
    qLower === 'jarvis stop.' ||
    qLower === 'arrête' ||
    qLower === 'arrete' ||
    qLower === 'arrête tout' ||
    qLower === 'stop tout' ||
    qLower === 'urgence stop' ||
    qLower.startsWith('jarvis, stop') ||
    qLower.startsWith('jarvis stop')
  ) {
    return 'emergency';
  }

  if (
    qLower.includes('disable screen access') ||
    qLower.includes("désactive l'accès écran") ||
    qLower.includes("désactive l'écran") ||
    qLower.includes('enable screen access') ||
    qLower.includes("active l'accès écran") ||
    qLower.includes('disable microphone') ||
    qLower.includes('désactive le micro') ||
    qLower.includes('coupe le micro') ||
    qLower.includes('enable microphone') ||
    qLower.includes('active le micro') ||
    qLower.includes('disable automation') ||
    qLower.includes("désactive l'automatisation") ||
    qLower.includes('désactive les routines') ||
    qLower.includes('enable automation') ||
    qLower.includes("active l'automatisation") ||
    qLower.includes('disable communication agent') ||
    qLower.includes("désactive l'agent communication") ||
    qLower.includes('enable communication agent') ||
    qLower.includes("active l'agent communication")
  ) {
    return 'killswitch';
  }

  return null;
}

function trySimpleLocalCalculation(query: string): { expression: string; result: string } | null {
  const clean = query.trim();
  const lower = clean.toLowerCase();

  // Do not intercept multi-step reasoning or comparison queries
  if (
    lower.includes('compare') ||
    lower.includes('explique') ||
    lower.includes('pourquoi') ||
    lower.includes('météo') ||
    lower.includes('meteo') ||
    lower.includes('et ouvre') ||
    lower.includes('puis ')
  ) {
    return null;
  }

  const pctMatch = lower.match(/^(?:jarvis[,\s]*)?(?:calcule|calcul|combien fait)?\s*(\d+(?:[.,]\d+)?)\s*%\s*(?:de|du|d')\s*(\d+(?:[.,\s]\d+)?)\s*\??$/i);
  if (pctMatch) {
    const pct = parseFloat(pctMatch[1].replace(',', '.'));
    const base = parseFloat(pctMatch[2].replace(/\s/g, '').replace(',', '.'));
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const value = (pct / 100) * base;
      return {
        expression: `${pct}% * ${base}`,
        result: Number.isInteger(value) ? value.toLocaleString('fr-FR') : value.toFixed(2),
      };
    }
  }

  const mathMatch = clean.match(/^(?:jarvis[,\s]*)?(?:calcule|calcul|combien font|combien fait)?\s*([0-9+\-*/().\s]+)\s*[?=]*$/i);
  if (mathMatch && /[+\-*/]/.test(mathMatch[1])) {
    try {
      const val = evaluateSafeArithmetic(mathMatch[1]);
      return {
        expression: mathMatch[1].trim(),
        result: Number.isInteger(val) ? val.toLocaleString('fr-FR') : String(Number(val.toFixed(4))),
      };
    } catch {
      return null;
    }
  }

  return null;
}

function isCombinedMultiFunctionRequest(query: string): boolean {
  const lower = query.toLowerCase();
  const hasConjunction =
    /\b(et|puis|ensuite|aussi|avec)\b/.test(lower) || lower.includes(',') || lower.includes(';');
  if (!hasConjunction) return false;

  const domainSignals = [
    /(météo|meteo|temps qu'il fait|température)/,
    /(batterie|wifi|réseau|heure|application active)/,
    /(calcule|calcul|% de|\d+\s*[\+\-\*\/]\s*\d+)/,
    /(cherche|recherche|actualité|compare|explique|résume|analyse)/,
    /(ouvre|lance|verrouille|réinitialise|appelle|envoie|torche|silencieux|volume)/,
    /(retiens|souviens|mémoire|préférences)/,
  ].filter((rx) => rx.test(lower)).length;

  return domainSignals >= 2;
}

function isStandaloneLocalAndroidCommand(query: string): boolean {
  const lower = query.toLowerCase().trim();
  const stripped = lower
    .replace(/^(jarvis|dis jarvis|hey jarvis|ok jarvis|s'il te plaît jarvis)[,\s]*/i, '')
    .trim();

  if (isCombinedMultiFunctionRequest(stripped)) {
    return false;
  }

  // Only route standalone explicit Android commands locally (not open general questions)
  if (
    /^(retour|accueil|home)[\s.!?]*$/.test(stripped) ||
    /^(ouvre|lance|démarre|demarre)\s+[a-z0-9À-ÿ\s'._-]{2,45}[.!?]*$/i.test(stripped) ||
    /^(allume|éteins|eteins|active|désactive|desactive|coupe)\s+(la\s+)?(torche|lampe|flashlight|mode silencieux|silencieux|ne pas déranger|ne pas deranger)[.!?]*$/i.test(stripped) ||
    /^(monte|augmente|baisse|diminue|règle|regle|coupe)\s+(le\s+)?(volume|son)/i.test(stripped) ||
    /^(verrouille|déverrouille|deverrouille|réinitialise|reinitialise)\s*(le\s+)?(téléphone|telephone|écran|ecran|appareil)?[.!?]*$/i.test(stripped) ||
    /^(affiche|ouvre|montre)\s+(mes\s+)?(téléchargements|telechargements|paramètres|parametres|notifications|localisation|position)[.!?]*$/i.test(stripped) ||
    /^(lis)\s+(mes\s+)?(notifications|messages|sms)[.!?]*$/i.test(stripped) ||
    /^(appelle|téléphone à|telephone a)\s+.{2,50}$/i.test(stripped)
  ) {
    const resolved = ActionResolver.resolve(query);
    return Boolean(resolved.id && resolved.intentType);
  }

  return false;
}

export function sanitizeAndBoundHistory(
  rawMessages: HybridChatMessage[],
): {
  messages: HybridChatMessage[];
  totalChars: number;
  truncated: boolean;
  ignoredSystemMessages: number;
} {
  const normalized: HybridChatMessage[] = [];
  let ignoredSystemMessages = 0;

  for (const m of rawMessages) {
    if (!m || typeof m !== 'object') continue;
    // Strip untrusted client system/developer prompt injections: system instructions stay server-authoritative.
    if (m.role === 'system') {
      ignoredSystemMessages += 1;
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'tool') continue;

    const text = typeof m.content === 'string' ? m.content.trim() : '';
    const hasToolCalls = m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length > 0;
    if (!text && (!m.images || m.images.length === 0) && !hasToolCalls) continue;

    normalized.push({
      role: m.role,
      content: text.slice(0, 16_000),
      ...(typeof m.name === 'string' && m.name.trim() ? { name: m.name.trim().slice(0, 64) } : {}),
      ...(typeof m.toolCallId === 'string' && m.toolCallId.trim()
        ? { toolCallId: m.toolCallId.trim().slice(0, 128) }
        : {}),
      ...(hasToolCalls ? { toolCalls: m.toolCalls } : {}),
      ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
    });
  }

  let truncated = false;
  let bounded = normalized;
  if (bounded.length > MAX_HYBRID_HISTORY_MESSAGES) {
    bounded = bounded.slice(-MAX_HYBRID_HISTORY_MESSAGES);
    truncated = true;
  }

  let totalChars = 0;
  const keptReversed: HybridChatMessage[] = [];
  for (let i = bounded.length - 1; i >= 0; i--) {
    const item = bounded[i];
    const len = item.content.length;
    if (keptReversed.length > 0 && totalChars + len > MAX_HYBRID_HISTORY_CHARS) {
      truncated = true;
      break;
    }
    totalChars += len;
    keptReversed.push(item);
  }

  return {
    messages: keptReversed.reverse(),
    totalChars,
    truncated,
    ignoredSystemMessages,
  };
}

/**
 * Retrieves ONLY relevant top-K local memory snippets for the active query.
 * Never dumps the entire memory store and explicitly forbids inventing remote memories.
 */
export async function buildSelectiveMemoryContext(
  query: string,
  session?: SessionScopedState,
  maxItems = 3,
  externalMemoryHints?: string[],
): Promise<{ contextBlock: string; injectedCount: number; snippets: string[] }> {
  const cleanQuery = query.trim();
  const snippets: string[] = [];
  const seen = new Set<string>();

  if (session?.userCustomName?.trim()) {
    snippets.push(`Nom de l'utilisateur : ${session.userCustomName.trim()}`);
    seen.add(snippets[0].toLowerCase());
  }

  if (Array.isArray(externalMemoryHints) && (!session || session.memorySystemEnabled !== false)) {
    for (const rawHint of externalMemoryHints) {
      if (snippets.length >= maxItems) break;
      if (typeof rawHint !== 'string') continue;
      const hint = redactSecrets(rawHint.trim()).slice(0, 220);
      if (!hint || seen.has(hint.toLowerCase())) continue;
      seen.add(hint.toLowerCase());
      snippets.push(`(android_local) ${hint}`);
    }
  }

  if (cleanQuery && (!session || session.memorySystemEnabled !== false)) {
    const globalMatches = await memoryRetriever.search({
      query: cleanQuery,
      topK: maxItems,
      minScore: 0.35,
    });
    for (const m of globalMatches) {
      if (snippets.length >= maxItems) break;
      const content = m.entry.content.trim();
      if (!content || seen.has(content.toLowerCase())) continue;
      seen.add(content.toLowerCase());
      snippets.push(`(${m.entry.category}) ${content}`);
    }

    // Also selectively score session-scoped memories without dumping all of them
    if (session && session.memories.length > 0 && snippets.length < maxItems) {
      const tokens = cleanQuery
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
        .filter((t) => t.length > 2);

      if (tokens.length > 0) {
        const scored = session.memories
          .map((mem) => {
            const lower = mem.content.toLowerCase();
            const hits = tokens.filter((t) => lower.includes(t)).length;
            return { mem, hits };
          })
          .filter((x) => x.hits > 0)
          .sort((a, b) => b.hits - a.hits);

        for (const item of scored) {
          if (snippets.length >= maxItems) break;
          const line = `(${item.mem.category}) ${item.mem.content.trim()}`;
          if (seen.has(line.toLowerCase()) || seen.has(item.mem.content.trim().toLowerCase())) continue;
          seen.add(line.toLowerCase());
          snippets.push(line);
        }
      }
    }
  }

  const trimmedSnippets = snippets.slice(0, maxItems).map((s) => s.slice(0, 220));
  if (trimmedSnippets.length === 0) {
    return {
      contextBlock:
        '[MÉMOIRE LOCALE SÉLECTIVE] Aucun souvenir local pertinent trouvé pour cette requête. N’invente JAMAIS de mémoire distante ou d’informations personnelles inexistantes.',
      injectedCount: 0,
      snippets: [],
    };
  }

  const block = [
    '[MÉMOIRE LOCALE SÉLECTIVE — UNIQUEMENT EXTRAITS PERTINENTS]',
    ...trimmedSnippets.map((s) => `- ${s}`),
    'RÈGLE STRICTE : Utilise uniquement ces extraits si pertinents. Ne prétends jamais avoir une mémoire distante supplémentaire inexistante.',
  ].join('\n');

  return {
    contextBlock: block,
    injectedCount: trimmedSnippets.length,
    snippets: trimmedSnippets,
  };
}

/**
 * Local security & permission gate for any Android action proposed by Grok or local commands.
 * Guarantees Grok NEVER directly executes an Android action.
 */
export async function validateAndGateAndroidAction(params: {
  commandText: string;
  actionTypeHint?: string;
  target?: string;
  textValue?: string;
  session?: SessionScopedState;
  confirmedByUser?: boolean;
  confirmationToken?: string;
  source?: 'local_user' | 'grok_tool';
}): Promise<ProposedAndroidActionGateResult> {
  const commandText = (params.commandText || '').trim();
  const resolved = ActionResolver.resolve(commandText);
  const actionName = (params.actionTypeHint || resolved.intentType || 'android_action').toLowerCase();
  const isFromGrokTool = params.source === 'grok_tool';

  const isSensitiveAction =
    resolved.tier === 'SENSITIVE_ACTION' ||
    resolved.requiresConfirmation ||
    SENSITIVE_ANDROID_INTENTS.has(resolved.intentType) ||
    SENSITIVE_ACTION_PATTERN.test(commandText) ||
    SENSITIVE_ACTION_PATTERN.test(actionName);

  // 1. Check active protected screen policy (banking / passwords / FLAG_SECURE)
  const activeScreen = (params.session as any)?.activeScreenSession;
  const screenCheck = classifyProtectedScreenForAction({
    packageName: typeof activeScreen?.activePackage === 'string' ? activeScreen.activePackage : '',
    appTitle: typeof activeScreen?.activeAppTitle === 'string' ? activeScreen.activeAppTitle : '',
    ocrText: '',
    uiHierarchy: [],
    actionType:
      actionName === 'open_app' || actionName === 'launch_app' || resolved.intentType === 'OPEN_APP'
        ? 'open_app'
        : actionName.includes('fill')
          ? 'fill_field'
          : actionName.includes('back') || resolved.intentType === 'NAVIGATE_BACK'
            ? 'back'
            : actionName.includes('home') || resolved.intentType === 'NAVIGATE_HOME'
              ? 'home'
              : 'click',
    target: params.target || resolved.targetApp?.packageName || resolved.targetApp?.name || commandText,
    textValue: params.textValue,
  });

  if (screenCheck.blocked) {
    auditLogger.log({
      level: ActionSecurityLevel.LEVEL_4_CRITICAL,
      levelName: 'LEVEL 4 — Critical',
      agentId: 'android',
      actionName,
      category: 'android_action',
      status: 'blocked',
      justification: `Action bloquée par ScreenActionGuard : ${screenCheck.reason}`,
    });
    return {
      actionId: resolved.id,
      intentType: resolved.intentType,
      commandText,
      status: 'blocked',
      executed: false,
      requiresConfirmation: false,
      reason: screenCheck.reason || 'Action bloquée par la politique d’écran sensible.',
    };
  }

  // 2. Central SecurityManager gate (Emergency stop, disabled agent, security levels)
  const secEval = securityManager.evaluateAction({
    agentId: 'android',
    actionName,
    payload: {
      commandText,
      intentType: resolved.intentType,
      source: params.source || 'local_user',
    },
    providedToken: params.confirmationToken,
  });

  if (!secEval.allowed && !secEval.requiresConfirmation) {
    return {
      actionId: resolved.id,
      intentType: resolved.intentType,
      commandText,
      status: 'blocked',
      executed: false,
      requiresConfirmation: false,
      reason: secEval.reason,
    };
  }

  // 3. Grok tool proposals for ANY sensitive/irreversible action ALWAYS require explicit user confirmation
  // and NEVER execute directly, even if Grok tries to claim confirmed=true.
  const effectivelyConfirmed = isFromGrokTool ? false : Boolean(params.confirmedByUser);
  if (isSensitiveAction && !effectivelyConfirmed) {
    const token = secEval.confirmationToken || `conf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const title = resolved.confirmationDetails?.title || `Confirmation requise : ${resolved.intentType}`;
    const prompt =
      resolved.confirmationDetails?.prompt ||
      `Confirmez-vous l'exécution locale de l'action sensible « ${commandText} » ?`;
    const severity = resolved.confirmationDetails?.severity || 'high';

    if (params.session) {
      const mappedType: 'factory_reset' | 'unlock_device' | 'hidden_setting_critical' =
        resolved.intentType === 'DEVICE_ADMIN_RESET'
          ? 'factory_reset'
          : resolved.intentType === 'UNLOCK_DEVICE'
            ? 'unlock_device'
            : 'hidden_setting_critical';
      params.session.pendingAuthorizations.set(token, {
        token,
        actionType: mappedType,
        title,
        prompt,
        targetDescription: commandText,
        severity: severity === 'critical' ? 'critical' : severity === 'medium' ? 'medium' : 'high',
        params: {
          commandText,
          intentType: resolved.intentType,
          parameters: resolved.parameters,
          requestedBy: params.source || 'local_user',
        },
        createdAt: Date.now(),
        expiresAt: Date.now() + 5 * 60_000,
        used: false,
      });
    }

    auditLogger.log({
      level: ActionSecurityLevel.LEVEL_3_SENSITIVE,
      levelName: 'LEVEL 3 — Sensitive',
      agentId: 'android',
      actionName,
      category: 'android_action',
      status: 'blocked',
      justification: `Exécution directe refusée (${isFromGrokTool ? 'proposition Grok' : 'commande locale'}). Confirmation utilisateur obligatoire (token=${token}).`,
    });

    return {
      actionId: resolved.id,
      intentType: resolved.intentType,
      commandText,
      status: 'confirmation_required',
      executed: false,
      requiresConfirmation: true,
      confirmationToken: token,
      title,
      prompt,
      severity,
      reason: `Action sensible bloquée sans validation manuelle : ${prompt}`,
    };
  }

  // 4. For safe actions (or confirmed sensitive local actions), verify real Android bridge connection & permissions
  const sessionId = params.session?.id || 'default';
  const devices = AndroidCommandBridge.getActiveDevices(sessionId);

  if (devices.length === 0) {
    return {
      actionId: resolved.id,
      intentType: resolved.intentType,
      commandText,
      status: 'unsupported',
      executed: false,
      requiresConfirmation: false,
      reason:
        'Action validée localement mais aucun terminal Android appairé n’est connecté en ligne pour exécuter la commande.',
    };
  }

  const targetDevice = devices[0];
  if (resolved.requiredPermissions.length > 0 && targetDevice.permissionsGranted.length > 0) {
    const missing = resolved.requiredPermissions.filter(
      (p) => !targetDevice.permissionsGranted.includes(p),
    );
    if (missing.length > 0) {
      return {
        actionId: resolved.id,
        intentType: resolved.intentType,
        commandText,
        status: 'blocked',
        executed: false,
        requiresConfirmation: false,
        reason: `Permissions Android manquantes sur le terminal connecté : ${missing.join(', ')}.`,
      };
    }
  }

  const bridgeActionType =
    resolved.intentType === 'OPEN_APP'
      ? 'launch_app'
      : resolved.intentType === 'OPEN_SETTINGS'
        ? 'open_settings'
        : resolved.intentType === 'SET_SILENT_MODE'
          ? 'set_dnd'
          : resolved.intentType === 'ADJUST_VOLUME'
            ? 'set_volume'
            : resolved.intentType === 'TOGGLE_FLASHLIGHT'
              ? 'toggle_hardware'
              : resolved.intentType === 'NAVIGATE_BACK' || resolved.intentType === 'NAVIGATE_HOME'
                ? 'accessibility_action'
                : resolved.intentType === 'DEVICE_ADMIN_LOCK'
                  ? 'device_lock'
                  : 'android_intent';

  const cmd = AndroidCommandBridge.enqueueCommand({
    sessionId,
    actionType: bridgeActionType,
    params: {
      intentType: resolved.intentType,
      ...resolved.parameters,
    },
    requiresConfirmation: isSensitiveAction,
  });

  if (cmd.status === 'unsupported') {
    return {
      actionId: resolved.id,
      intentType: resolved.intentType,
      commandText,
      status: 'unsupported',
      executed: false,
      requiresConfirmation: false,
      commandId: cmd.id,
      reason: cmd.errorMessage || 'Capacité Android non prise en charge par le terminal connecté.',
    };
  }

  return {
    actionId: resolved.id,
    intentType: resolved.intentType,
    commandText,
    status: 'queued',
    executed: true,
    requiresConfirmation: false,
    commandId: cmd.id,
    reason: `Commande Android validée localement et mise en file pour le terminal (${cmd.id}).`,
  };
}

export class GrokHybridOrchestrator {
  /**
   * Evaluates whether a request should stay strictly local or use Grok Cloud AI.
   */
  public evaluateRoute(query: string): HybridRouteDecision {
    const clean = (query || '').trim();
    const emergencyOrKill = isEmergencyOrKillswitchCommand(clean);
    if (emergencyOrKill === 'emergency') {
      return {
        mode: 'local_only',
        localCategory: 'emergency_stop',
        reason: 'Arrêt d’urgence intercepté localement sans appel API distant.',
      };
    }
    if (emergencyOrKill === 'killswitch') {
      return {
        mode: 'local_only',
        localCategory: 'killswitch',
        reason: 'Commutateur de sécurité exécuté localement sans appel API distant.',
      };
    }

    if (isExplicitMemoryCommand(clean)) {
      return {
        mode: 'local_only',
        localCategory: 'explicit_memory',
        reason: 'Commande explicite de mémoire locale traitée hors ligne.',
      };
    }

    if (trySimpleLocalCalculation(clean)) {
      return {
        mode: 'local_only',
        localCategory: 'local_calculator',
        reason: 'Calcul arithmétique déterministe résolu localement.',
      };
    }

    if (isStandaloneLocalAndroidCommand(clean)) {
      return {
        mode: 'local_only',
        localCategory: 'android_local_command',
        reason: 'Commande Android directe validée et routée vers le moteur local.',
      };
    }

    return {
      mode: 'grok_cloud',
      reason: 'Question générale, raisonnement ou orchestration multi-fonctions routée vers xAI Grok.',
    };
  }

  private buildValidatedTools(): GrokToolDefinition[] {
    const tools: GrokToolDefinition[] = [
      {
        name: 'get_device_context',
        description:
          'Lit le contexte local autorisé de l’appareil (heure locale, batterie, état réseau, application au premier plan). Lecture seule.',
        parameters: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
      },
      {
        name: 'search_local_memory',
        description:
          'Recherche sélectivement jusqu’à 3 souvenirs locaux pertinents pour la question posée. Ne divulgue jamais toute la mémoire.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Mots-clés ou sujet à rechercher dans la mémoire locale.' },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      {
        name: 'calculator',
        description: 'Évalue une expression arithmétique sécurisée (+, -, *, /, parenthèses).',
        parameters: {
          type: 'object',
          properties: {
            expression: { type: 'string', description: 'Expression arithmétique à calculer.' },
          },
          required: ['expression'],
          additionalProperties: false,
        },
      },
      {
        name: 'get_weather',
        description: 'Récupère les données météorologiques actuelles pour une ville.',
        parameters: {
          type: 'object',
          properties: {
            city: { type: 'string', description: 'Nom de la ville (ex: Paris).' },
          },
          required: ['city'],
          additionalProperties: false,
        },
      },
      {
        name: 'propose_android_action',
        description:
          'Soumet une proposition d’action Android au gardien de sécurité local. Grok ne peut JAMAIS exécuter directement une action Android : le système local valide les permissions et bloque ou demande confirmation.',
        parameters: {
          type: 'object',
          properties: {
            commandText: { type: 'string', description: 'Description claire ou ordre Android (ex: ouvre Spotify).' },
            actionTypeHint: { type: 'string', description: 'Type d’action visé (open_app, set_dnd, lock_device, etc.).' },
            target: { type: 'string', description: 'Cible ou package éventuel.' },
          },
          required: ['commandText'],
          additionalProperties: false,
        },
      },
    ];

    if (WebSearchService.isConfigured()) {
      tools.push({
        name: 'web_search',
        description: 'Effectue une recherche web en temps réel via Tavily si des faits récents sont requis.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Requête de recherche web.' },
          },
          required: ['query'],
          additionalProperties: false,
        },
      });
    }

    return tools;
  }

  private async executeValidatedToolCall(
    name: string,
    args: Record<string, any>,
    session: SessionScopedState | undefined,
    proposedActions: ProposedAndroidActionGateResult[],
  ): Promise<{ resultStr: string; success: boolean }> {
    try {
      switch (name) {
        case 'get_device_context': {
          const snap = await contextEngine.getSnapshot();
          return {
            success: true,
            resultStr: JSON.stringify({
              time: snap.time.timeFormatted,
              date: snap.time.dateFormatted,
              timezone: snap.time.timezone,
              batteryLevel: snap.device.batteryLevel,
              isCharging: snap.device.isCharging,
              networkType: snap.device.network.type,
              isOnline: snap.device.network.isOnline,
              activeApp: snap.activeApp.permissionGranted ? snap.activeApp.appName : 'Permission non accordée',
            }),
          };
        }

        case 'search_local_memory': {
          const q = String(args.query || '').trim();
          const mem = await buildSelectiveMemoryContext(q, session, 3);
          return {
            success: true,
            resultStr: JSON.stringify({
              count: mem.injectedCount,
              snippets: mem.snippets,
              note:
                mem.injectedCount === 0
                  ? 'Aucun souvenir pertinent trouvé. Ne rien inventer.'
                  : 'Extraits pertinents récupérés.',
            }),
          };
        }

        case 'calculator': {
          const expr = String(args.expression || '').trim();
          const val = evaluateSafeArithmetic(expr);
          return {
            success: true,
            resultStr: JSON.stringify({ expression: expr, result: val }),
          };
        }

        case 'get_weather': {
          const city = String(args.city || 'Paris').trim();
          const weather = await weatherService.getCurrentWeather({ city });
          return {
            success: true,
            resultStr: JSON.stringify({
              city: weather.location?.city || city,
              temperatureC: weather.temperature,
              description: weather.conditions?.description || '',
              humidityPct: weather.humidity,
              windSpeedKmh: weather.wind?.speedKmH,
            }),
          };
        }

        case 'web_search': {
          const query = String(args.query || '').trim();
          if (!WebSearchService.isConfigured()) {
            return { success: false, resultStr: JSON.stringify({ error: 'Recherche web non configurée.' }) };
          }
          const searchRes = await WebSearchService.search(query, { maxResults: 4 });
          return {
            success: true,
            resultStr: WebSearchService.formatSearchResultsForLLM(searchRes).slice(0, 3000),
          };
        }

        case 'propose_android_action': {
          const gateRes = await validateAndGateAndroidAction({
            commandText: String(args.commandText || ''),
            actionTypeHint: typeof args.actionTypeHint === 'string' ? args.actionTypeHint : undefined,
            target: typeof args.target === 'string' ? args.target : undefined,
            session,
            source: 'grok_tool',
          });
          proposedActions.push(gateRes);
          return {
            success: gateRes.status === 'queued' || gateRes.status === 'confirmation_required',
            resultStr: JSON.stringify(gateRes),
          };
        }

        default:
          return {
            success: false,
            resultStr: JSON.stringify({ error: `Outil non autorisé ou inconnu : ${name}` }),
          };
      }
    } catch (err: any) {
      return {
        success: false,
        resultStr: JSON.stringify({ error: formatSafeErrorMessage(err, 'Échec outil local') }),
      };
    }
  }

  private async tryLocalExecution(
    query: string,
    route: HybridRouteDecision,
    session?: SessionScopedState,
  ): Promise<HybridExecutionResult | null> {
    const startTime = Date.now();
    const displayName = session?.userCustomName?.trim()
      ? `Monsieur ${session.userCustomName.trim()}`
      : 'Monsieur';

    if (route.localCategory === 'emergency_stop') {
      securityManager.triggerEmergencyStop('Commande d’urgence immédiate');
      const reply = `Arrêt d'urgence immédiat engagé, ${displayName}. Toutes les actions sensibles ou automatisées sont suspendues.`;
      return {
        success: true,
        route,
        reply,
        spokenSummary: reply,
        providerUsed: 'local_security',
        modelUsed: 'zero-trust-local',
        modelFallbackApplied: false,
        fallbackOccurred: false,
        grokApiCalls: 0,
        selectiveMemoriesInjected: 0,
        toolTraces: [],
        proposedActions: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    }

    if (route.localCategory === 'killswitch') {
      const lower = query.toLowerCase();
      let switchDesc = 'Commutateur de sécurité';
      if (lower.includes('écran') || lower.includes('ecran') || lower.includes('screen')) {
        const dis = lower.includes('désactive') || lower.includes('desactive') || lower.includes('disable');
        securityManager.setScreenAccessDisabled(dis);
        switchDesc = `Accès écran ${dis ? 'désactivé' : 'activé'}`;
      } else if (lower.includes('micro')) {
        const dis = lower.includes('désactive') || lower.includes('desactive') || lower.includes('disable') || lower.includes('coupe');
        securityManager.setMicrophoneDisabled(dis);
        switchDesc = `Microphone ${dis ? 'désactivé' : 'activé'}`;
      } else if (lower.includes('automat') || lower.includes('routine')) {
        const dis = lower.includes('désactive') || lower.includes('desactive') || lower.includes('disable');
        securityManager.setAutomationDisabled(dis);
        switchDesc = `Automatisation ${dis ? 'désactivée' : 'activée'}`;
      } else if (lower.includes('communication')) {
        const dis = lower.includes('désactive') || lower.includes('desactive') || lower.includes('disable');
        securityManager.setCommunicationAgentDisabled(dis);
        switchDesc = `Agent communication ${dis ? 'désactivé' : 'activé'}`;
      }
      const reply = `${switchDesc}, ${displayName}.`;
      return {
        success: true,
        route,
        reply,
        spokenSummary: reply,
        providerUsed: 'local_security',
        modelUsed: 'zero-trust-local',
        modelFallbackApplied: false,
        fallbackOccurred: false,
        grokApiCalls: 0,
        selectiveMemoriesInjected: 0,
        toolTraces: [],
        proposedActions: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    }

    if (route.localCategory === 'explicit_memory') {
      const memResult = await memoryManager.handleCommand(query);
      return {
        success: memResult.success,
        route,
        reply: memResult.message,
        spokenSummary: memResult.spokenSummary,
        providerUsed: 'local_memory',
        modelUsed: 'local-fts-semantic',
        modelFallbackApplied: false,
        fallbackOccurred: false,
        grokApiCalls: 0,
        selectiveMemoriesInjected: memResult.affectedEntries?.length || 0,
        toolTraces: [
          {
            tool: 'local_memory_manager',
            arguments: { action: memResult.action },
            result: memResult.spokenSummary,
            success: memResult.success,
            latencyMs: Date.now() - startTime,
          },
        ],
        proposedActions: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    }

    if (route.localCategory === 'local_calculator') {
      const calc = trySimpleLocalCalculation(query);
      if (calc) {
        const reply = `Le résultat de **${calc.expression}** est **${calc.result}**.`;
        return {
          success: true,
          route,
          reply,
          spokenSummary: `Le résultat est ${calc.result}.`,
          providerUsed: 'local_calculator',
          modelUsed: 'deterministic-math',
          modelFallbackApplied: false,
          fallbackOccurred: false,
          grokApiCalls: 0,
          selectiveMemoriesInjected: 0,
          toolTraces: [
            {
              tool: 'calculator',
              arguments: { expression: calc.expression },
              result: calc.result,
              success: true,
              latencyMs: Date.now() - startTime,
            },
          ],
          proposedActions: [],
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        };
      }
    }

    if (route.localCategory === 'android_local_command') {
      const gateRes = await validateAndGateAndroidAction({
        commandText: query,
        session,
        source: 'local_user',
      });
      const reply =
        gateRes.status === 'confirmation_required'
          ? `### 🛡️ Confirmation Requise — ${gateRes.title}\n\n${gateRes.prompt}\n\n- **Jeton** : \`${gateRes.confirmationToken}\`\n- **Statut** : En attente de confirmation explicite.`
          : gateRes.reason;

      return {
        success: gateRes.status === 'queued' || gateRes.status === 'confirmation_required',
        route,
        reply,
        spokenSummary: gateRes.reason,
        providerUsed: 'local_android_gate',
        modelUsed: 'action-resolver-v3',
        modelFallbackApplied: false,
        fallbackOccurred: false,
        grokApiCalls: 0,
        selectiveMemoriesInjected: 0,
        toolTraces: [
          {
            tool: 'android_local_gate',
            arguments: { intentType: gateRes.intentType, commandText: query },
            result: gateRes.reason,
            success: gateRes.status !== 'blocked',
            latencyMs: Date.now() - startTime,
          },
        ],
        proposedActions: [gateRes],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    }

    // Check Context Engine deterministic local reads (time, battery, network, daily briefing, active app)
    // Skip when multi-function combined query needs Grok orchestration
    if (!isCombinedMultiFunctionRequest(query)) {
      const ctx = await contextEngine.synthesizeIntent(query);
      if (ctx.handled && ctx.reply) {
        return {
          success: true,
          route: {
            mode: 'local_only',
            localCategory: 'context_read',
            reason: `Requête contextuelle locale (${ctx.intent}) traitée sans appel API Grok.`,
          },
          reply: ctx.reply,
          spokenSummary: ctx.spokenSummary || ctx.reply,
          providerUsed: 'local_context_engine',
          modelUsed: 'context-awareness-v14',
          modelFallbackApplied: false,
          fallbackOccurred: false,
          grokApiCalls: 0,
          selectiveMemoriesInjected: 0,
          toolTraces: [],
          proposedActions: [],
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        };
      }
    }

    return null;
  }

  public async executeTurn(options: HybridExecutionOptions): Promise<HybridExecutionResult> {
    const { messages: boundedMessages } = sanitizeAndBoundHistory(options.messages);
    const lastUserMessage =
      [...boundedMessages].reverse().find((m) => m.role === 'user')?.content || '';

    const route = this.evaluateRoute(lastUserMessage);
    const localResult = await this.tryLocalExecution(lastUserMessage, route, options.session);
    if (localResult) {
      if (options.onTextDelta && localResult.reply) {
        options.onTextDelta(localResult.reply);
      }
      return localResult;
    }

    const executionMode: HybridExecutionMode = options.executionMode || 'hybrid';

    // Explicit LOCAL_ONLY mode: deterministic local engines only (never claim an embedded LLM exists if none does)
    if (executionMode === 'local_only') {
      const localOnlyMsg =
        "Le mode local uniquement est activé. Les commandes Android, rappels et souvenirs locaux fonctionnent hors ligne, mais aucun modèle conversationnel embarqué n'est disponible pour le raisonnement libre.";
      return {
        success: false,
        route: {
          mode: 'local_only',
          reason: 'Mode LOCAL_ONLY actif sans moteur conversationnel embarqué.',
        },
        reply: localOnlyMsg,
        spokenSummary: localOnlyMsg,
        providerUsed: 'local_only',
        modelUsed: 'none',
        modelFallbackApplied: false,
        fallbackOccurred: false,
        midStreamFallback: false,
        triedProviders: ['local_only'],
        grokApiCalls: 0,
        selectiveMemoriesInjected: 0,
        toolTraces: [],
        proposedActions: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        errorCode: 'LOCAL_ONLY_NO_LLM',
        errorStatusCode: 503,
        errorMessage: localOnlyMsg,
      };
    }

    // Selective memory retrieval (never dumps full memory)
    const memoryContext = await buildSelectiveMemoryContext(
      lastUserMessage,
      options.session,
      3,
      options.contextMemory,
    );
    const displayName = options.session?.userCustomName?.trim()
      ? `Monsieur ${options.session.userCustomName.trim()}`
      : 'Monsieur';

    const instructions = [
      `Vous êtes JARVIS, l'assistant personnel hybride propulsé par xAI Grok et connecté au noyau local Android ASSISTANTE.`,
      `Adressez-vous à l'utilisateur en disant "${displayName}" avec précision, clarté et courtoisie en français.`,
      `RÈGLES DE SÉCURITÉ STRICTES :`,
      `- Vous ne pouvez JAMAIS exécuter directement une action Android sensible ou destructrice.`,
      `- Toute demande d'action Android doit passer par l'outil \`propose_android_action\` qui applique le contrôle de sécurité local et la confirmation manuelle.`,
      `- N'inventez JAMAIS de mémoire distante, d'état matériel non vérifié ou de résultat d'outil non appelé.`,
      memoryContext.contextBlock,
    ].join('\n\n');

    // Explicit LAN_ONLY mode: only query configured LAN server, never Grok or secondary cloud
    if (executionMode === 'lan_only') {
      try {
        const lanRes = await JarvisAiRouter.executeText({
          messages: boundedMessages,
          systemPrompt: instructions,
          model: options.model,
          temperature: options.temperature,
          timeoutMs: options.timeoutMs,
          throwOnAllFailed: true,
          executionMode: 'lan_only',
        });
        const safeLanText = redactSecrets(lanRes.text);
        if (options.onTextDelta && safeLanText) {
          options.onTextDelta(safeLanText);
        }
        return {
          success: true,
          route: {
            mode: 'grok_cloud',
            reason: 'Mode LAN_ONLY exécuté exclusivement via le serveur IA réseau local.',
          },
          reply: safeLanText,
          spokenSummary: safeLanText.length > 200 ? `${safeLanText.split('.')[0]}.` : safeLanText,
          providerUsed: lanRes.providerUsed,
          modelUsed: lanRes.modelUsed,
          modelFallbackApplied: false,
          fallbackOccurred: false,
          midStreamFallback: false,
          triedProviders: ['lan'],
          grokApiCalls: 0,
          selectiveMemoriesInjected: memoryContext.injectedCount,
          toolTraces: [],
          proposedActions: [],
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        };
      } catch (lanErr: any) {
        const msg = formatSafeErrorMessage(
          lanErr,
          'Le serveur IA réseau local (LAN) est non configuré ou inaccessible en mode LAN_ONLY.',
        );
        return {
          success: false,
          route: {
            mode: 'grok_cloud',
            reason: 'Échec en mode LAN_ONLY.',
          },
          reply: msg,
          spokenSummary: msg,
          providerUsed: 'lan',
          modelUsed: 'none',
          modelFallbackApplied: false,
          fallbackOccurred: false,
          midStreamFallback: false,
          triedProviders: ['lan'],
          grokApiCalls: 0,
          selectiveMemoriesInjected: memoryContext.injectedCount,
          toolTraces: [],
          proposedActions: [],
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          errorCode: 'LAN_UNAVAILABLE',
          errorStatusCode: 503,
          errorMessage: msg,
        };
      }
    }

    const enableTools = options.enableTools !== false;
    const tools = enableTools ? this.buildValidatedTools() : undefined;
    const toolTraces: HybridToolTrace[] = [];
    const proposedActions: ProposedAndroidActionGateResult[] = [];

    let inputItems: GrokInputItem[] = grokProvider.formatChatMessagesToResponsesInput(boundedMessages);
    let grokApiCalls = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let finalText = '';
    let modelUsed = options.model || grokProvider.getDefaultModel();
    let modelFallbackApplied = false;
    let emittedStreamText = '';
    const triedProviders = new Set<string>(['grok']);

    try {
      for (let round = 0; round < MAX_TOOL_ORCHESTRATION_ROUNDS; round++) {
        const shouldStreamThisRound = Boolean(options.onTextDelta) && (!tools || round === MAX_TOOL_ORCHESTRATION_ROUNDS - 1);
        grokApiCalls++;

        const response = await grokProvider.createResponse({
          input: inputItems,
          instructions,
          model: options.model,
          tools,
          temperature: options.temperature ?? 0.7,
          timeoutMs: options.timeoutMs,
          stream: shouldStreamThisRound,
          onTextDelta: shouldStreamThisRound
            ? (delta) => {
                emittedStreamText += delta;
                options.onTextDelta?.(delta);
              }
            : undefined,
        });

        modelUsed = response.modelUsed;
        modelFallbackApplied = modelFallbackApplied || response.modelFallbackApplied;
        totalPromptTokens += response.usage.promptTokens;
        totalCompletionTokens += response.usage.completionTokens;

        if (!response.toolCalls.length) {
          finalText = response.text;
          if (options.onTextDelta && !shouldStreamThisRound && finalText) {
            emittedStreamText += finalText;
            options.onTextDelta(finalText);
          }
          break;
        }

        // Execute validated local tools requested by Grok
        const nextItems: GrokInputItem[] = [...inputItems];
        for (const call of response.toolCalls) {
          options.onToolStart?.(call.name, call.arguments);
          const tStart = Date.now();
          const toolOutcome = await this.executeValidatedToolCall(
            call.name,
            call.arguments,
            options.session,
            proposedActions,
          );
          const trace: HybridToolTrace = {
            tool: call.name,
            arguments: call.arguments,
            result: toolOutcome.resultStr,
            success: toolOutcome.success,
            latencyMs: Date.now() - tStart,
          };
          toolTraces.push(trace);
          options.onToolEnd?.(trace);

          nextItems.push({
            type: 'function_call',
            call_id: call.callId,
            name: call.name,
            arguments: call.rawArguments || JSON.stringify(call.arguments),
          });
          nextItems.push({
            type: 'function_call_output',
            call_id: call.callId,
            output: toolOutcome.resultStr,
          });
        }
        inputItems = nextItems;
      }

      const safeReply = redactSecrets(finalText.trim());
      return {
        success: true,
        route,
        reply: safeReply,
        spokenSummary: safeReply.length > 200 ? `${safeReply.split('.')[0]}.` : safeReply,
        providerUsed: 'grok',
        modelUsed,
        modelFallbackApplied,
        fallbackOccurred: modelFallbackApplied,
        midStreamFallback: false,
        triedProviders: Array.from(triedProviders),
        grokApiCalls,
        selectiveMemoriesInjected: memoryContext.injectedCount,
        toolTraces,
        proposedActions,
        usage: {
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          totalTokens: totalPromptTokens + totalCompletionTokens,
        },
      };
    } catch (err: any) {
      const partialFromErr = err instanceof GrokApiError ? err.partialText || '' : '';
      const priorPartial = emittedStreamText || partialFromErr;
      const midStreamOccurred = priorPartial.length > 0;
      const fallbackAttempts: string[] = [];

      // Multi-tier conversational fallback: Secondary Cloud -> LAN (if hybrid) -> Explicit offline
      if (options.allowFallbackRouter) {
        try {
          const routerRes = await JarvisAiRouter.executeText({
            messages: boundedMessages,
            systemPrompt: instructions,
            model: options.model,
            temperature: options.temperature,
            timeoutMs: options.timeoutMs,
            throwOnAllFailed: true,
            executionMode,
            excludeProviders: Array.from(triedProviders),
          });
          for (const a of routerRes.attempts) {
            triedProviders.add(a.provider);
            fallbackAttempts.push(a.provider);
          }

          const safeText = redactSecrets(routerRes.text);
          if (options.onTextDelta && safeText) {
            if (midStreamOccurred) {
              if (options.onStreamReset) {
                options.onStreamReset({
                  fromProvider: 'grok',
                  toProvider: routerRes.providerUsed,
                  reason: redactSecrets(err?.message || 'Erreur en cours de flux'),
                });
                options.onTextDelta(safeText);
              } else if (safeText.startsWith(priorPartial)) {
                const suffix = safeText.slice(priorPartial.length);
                if (suffix) options.onTextDelta(suffix);
              } else {
                options.onTextDelta(`\n\n${safeText}`);
              }
            } else {
              options.onTextDelta(safeText);
            }
          }

          return {
            success: true,
            route,
            reply: safeText,
            spokenSummary: safeText.length > 200 ? `${safeText.split('.')[0]}.` : safeText,
            providerUsed: routerRes.providerUsed,
            modelUsed: routerRes.modelUsed,
            modelFallbackApplied: true,
            fallbackOccurred: true,
            midStreamFallback: midStreamOccurred,
            triedProviders: Array.from(triedProviders),
            grokApiCalls,
            selectiveMemoriesInjected: memoryContext.injectedCount,
            toolTraces,
            proposedActions,
            usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          };
        } catch (fallbackErr: any) {
          // Record any attempted providers from router failure if exposed
          if (Array.isArray(fallbackErr?.attempts)) {
            for (const a of fallbackErr.attempts) {
              triedProviders.add(a.provider);
              fallbackAttempts.push(a.provider);
            }
          }
        }
      }

      const grokErr =
        err instanceof GrokApiError
          ? err
          : new GrokApiError(
              'UPSTREAM_SERVER_ERROR',
              502,
              formatSafeErrorMessage(err, 'Erreur lors de la communication avec le service d’intelligence distante.'),
              true,
            );

      const safeErrMsg =
        options.allowFallbackRouter && fallbackAttempts.length > 0
          ? `Aucun fournisseur conversationnel disponible (Grok et moteurs de secours indisponibles) : ${redactSecrets(grokErr.message)}`
          : redactSecrets(grokErr.message);

      return {
        success: false,
        route,
        reply: safeErrMsg,
        spokenSummary: safeErrMsg,
        providerUsed: fallbackAttempts.length > 0 ? 'none' : 'grok',
        modelUsed,
        modelFallbackApplied,
        fallbackOccurred: false,
        midStreamFallback: midStreamOccurred,
        triedProviders: Array.from(triedProviders),
        grokApiCalls,
        selectiveMemoriesInjected: memoryContext.injectedCount,
        toolTraces,
        proposedActions,
        usage: {
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          totalTokens: totalPromptTokens + totalCompletionTokens,
        },
        errorCode: grokErr.code,
        errorStatusCode: grokErr.statusCode,
        errorMessage: safeErrMsg,
      };
    }
  }
}

export const grokHybridOrchestrator = new GrokHybridOrchestrator();
