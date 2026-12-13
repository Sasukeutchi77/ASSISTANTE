/**
 * SCREEN CONTEXT AGENT
 *
 * Specialized agent for understanding and explaining the active screen context
 * strictly from real authorized captures (no fabricated mock scenarios or guessed bugs).
 */

import {
  SpecializedAgent,
  AgentId,
  AgentCapability,
  AgentToolDefinition,
  AgentPermissionLevel,
  AgentInput,
  AgentOutput,
  AgentRoutingEvaluation,
} from '../agent-protocol.js';
import { ScreenContextTask, ScreenVisionFrameInput } from '../../android/screen/types.js';
import { screenPrivacyManager } from '../../android/screen/screen-privacy-manager.js';
import { screenVisionService } from '../../server/screen-vision-service.js';

export class ScreenAgent implements SpecializedAgent {
  public readonly id: AgentId = 'screen';
  public readonly name = 'ASSISTANTE Screen Vision Agent';
  public readonly description =
    'Analyse et explique le contenu réel de l’écran Android/navigateur pendant une session autorisée (modes Manuel, Continu et Smart) avec filtrage strict de confidentialité (FLAG_SECURE, applications bancaires, mots de passe et OTP).';
  public readonly permissionLevel: AgentPermissionLevel = 'sensitive';

  public readonly capabilities: AgentCapability[] = [
    {
      id: 'screen_explanation',
      name: 'Explication Contextuelle de l’Écran',
      description: 'Observe et résume ce qui est affiché à l’écran (« ASSISTANTE, regarde mon écran »).',
      tags: ['explique', 'écran', 'ecran', 'regarde', 'affiche', 'contexte', 'fenetre', 'application', 'vois'],
      requiredPermissions: ['screen_capture'],
      riskLevel: 'medium',
    },
    {
      id: 'screen_guidance',
      name: 'Guidage d’Interface',
      description: 'Guide l’utilisateur pas-à-pas à partir des contrôles réellement visibles.',
      tags: ['que faire', 'dois-je faire', 'action', 'suivant', 'cliquer', 'continuer', 'aide-moi'],
      requiredPermissions: ['screen_capture'],
      riskLevel: 'medium',
    },
    {
      id: 'screen_error_diagnosis',
      name: 'Analyse d’Erreur Affichée',
      description: 'Lit le message d’erreur présent à l’écran en distinguant faits observés et hypothèses.',
      tags: ['erreur', 'pourquoi', 'problème', 'bug', 'crash', 'bloqué', 'code erreur', 'alerte'],
      requiredPermissions: ['screen_capture'],
      riskLevel: 'medium',
    },
  ];

  public readonly allowedTools: AgentToolDefinition[] = [
    {
      name: 'analyze_authorized_screen',
      description: 'Analyse la dernière capture autorisée de la session Screen Vision.',
      parameters: {
        query: { type: 'string', description: 'Question de l’utilisateur à propos de l’écran.' },
        allowRemoteAi: { type: 'boolean', description: 'Opt-in explicite pour l’analyse IA distante.' },
      },
      requiredPermission: 'screen_capture',
      isSensitive: true,
    },
  ];

  public canHandle(input: AgentInput): AgentRoutingEvaluation {
    const q = (input.query || '').toLowerCase();
    const granted = input.context?.permissionsGranted || [];
    const isPermissionMet = granted.length === 0 || granted.includes('screen_capture');
    const task = this.classifyTask(q);

    const explicitPhrases = [
      'regarde mon écran',
      'regarde mon ecran',
      'explique-moi cet écran',
      'explique moi cet ecran',
      "qu'est-ce qui apparaît sur mon écran",
      'qu’est-ce qui apparaît sur mon écran',
      'qu’est-ce que je regarde',
      "qu'est-ce que je regarde",
      'que vois-tu sur mon écran',
      'où dois-je cliquer',
      'ou dois-je cliquer',
      'sur mon écran',
      'sur mon ecran',
      'cet écran',
      'cet ecran',
    ];

    if (explicitPhrases.some((p) => q.includes(p))) {
      return {
        agentId: this.id,
        score: 0.94,
        confidence: 0.94,
        reason: 'Demande explicite d’analyse de l’écran actif.',
        matchedCapabilities: [task === 'screen_general' ? 'screen_explanation' : task],
        requiredPermissions: ['screen_capture'],
        isPermissionMet,
      };
    }

    const screenHint =
      q.includes('écran') ||
      q.includes('ecran') ||
      q.includes('affichage') ||
      q.includes('paramètres affichés') ||
      q.includes('cette erreur');
    const actionHint =
      q.includes('erreur') ||
      q.includes('résoudre') ||
      q.includes('cliquer') ||
      q.includes('explique') ||
      q.includes('guide') ||
      q.includes('changé') ||
      q.includes('apparaît') ||
      q.includes('formulaire');
    if (screenHint && actionHint) {
      return {
        agentId: this.id,
        score: 0.85,
        confidence: 0.85,
        reason: 'Demande contextuelle liée au contenu affiché à l’écran.',
        matchedCapabilities: [task === 'screen_general' ? 'screen_explanation' : task],
        requiredPermissions: ['screen_capture'],
        isPermissionMet,
      };
    }

    return {
      agentId: this.id,
      score: 0.08,
      confidence: 0.08,
      reason: 'Aucune demande explicite d’observation d’écran.',
      matchedCapabilities: [],
      requiredPermissions: ['screen_capture'],
      isPermissionMet,
    };
  }

  private classifyTask(query: string): ScreenContextTask {
    const q = query.toLowerCase();
    if (q.includes('erreur') || q.includes('résoudre') || q.includes('bug') || q.includes('crash') || q.includes('pourquoi')) {
      return 'screen_error_diagnosis';
    }
    if (q.includes('que faire') || q.includes('cliquer') || q.includes('où') || q.includes('ou ')) {
      return 'screen_guidance';
    }
    if (q.includes('explique') || q.includes('décris') || q.includes('regarde') || q.includes('affiche') || q.includes('apparaît')) {
      return 'screen_explanation';
    }
    return 'screen_general';
  }

  public async execute(input: AgentInput): Promise<AgentOutput> {
    const start = Date.now();
    try {
      const task = this.classifyTask(input.query);
      const params = (input.context?.parameters || {}) as Record<string, any>;
      const sessionId =
        (typeof params.sessionId === 'string' && params.sessionId.trim()) ||
        (typeof input.sessionId === 'string' && input.sessionId.trim()) ||
        '';

      if (!sessionId) {
        return {
          id: `out_${Date.now()}`,
          agentId: this.id,
          agentName: this.name,
          success: false,
          reply:
            'Aucune session Screen Vision authentifiée n’est associée à cette requête. Ouvrez la section « Screen Vision » pour autoriser et démarrer le partage d’écran.',
          spokenSummary: 'Session Screen Vision non démarrée.',
          structuredData: { task, requiresSessionStart: true },
          telemetry: {
            providerUsed: 'local_guard',
            modelUsed: 'none',
            fallbackOccurred: false,
            providerChainAttempted: [],
            executionTimeMs: Date.now() - start,
          },
          error: {
            code: 'SESSION_REQUIRED',
            message: 'Session Screen Vision requise.',
            recoverable: true,
            suggestedAction: 'Ouvrir /screen-vision',
          },
        };
      }

      const frame = params.frame as ScreenVisionFrameInput | undefined;
      if (frame?.isFlagSecure) {
        const audit = await screenPrivacyManager.auditScreenCapture({
          activePackage: frame.packageName,
          isFlagSecureWindow: true,
        });
        const reason = audit.rejectionReason || 'Capture bloquée (FLAG_SECURE).';
        return {
          id: `out_${Date.now()}`,
          agentId: this.id,
          agentName: this.name,
          success: false,
          reply: reason,
          spokenSummary: 'Écran protégé par FLAG_SECURE.',
          structuredData: { task, blocked: true, privacyAudit: audit },
          telemetry: {
            providerUsed: 'local_privacy_guard',
            modelUsed: 'none',
            fallbackOccurred: false,
            providerChainAttempted: [],
            executionTimeMs: Date.now() - start,
          },
          error: {
            code: 'FLAG_SECURE_BLOCKED',
            message: reason,
            recoverable: true,
          },
        };
      }

      const res = await screenVisionService.analyzeQuestion(sessionId, {
        query: input.query,
        allowRemoteAi: typeof params.allowRemoteAi === 'boolean' ? params.allowRemoteAi : undefined,
        frame,
      });

      if (!res.ok || !res.analysis) {
        const msg =
          res.error ||
          'Aucune capture réelle disponible. Ouvrez « Screen Vision », autorisez la capture puis posez votre question.';
        return {
          id: `out_${Date.now()}`,
          agentId: this.id,
          agentName: this.name,
          success: false,
          reply: msg,
          spokenSummary: 'Aucune capture disponible.',
          structuredData: { task, requiresCapture: true },
          telemetry: {
            providerUsed: 'local_guard',
            modelUsed: 'none',
            fallbackOccurred: false,
            providerChainAttempted: [],
            executionTimeMs: Date.now() - start,
          },
          error: {
            code: 'NO_FRAME_AVAILABLE',
            message: msg,
            recoverable: true,
            suggestedAction: 'Démarrer Screen Vision et capturer un écran.',
          },
        };
      }

      if (res.blocked) {
        return {
          id: `out_${Date.now()}`,
          agentId: this.id,
          agentName: this.name,
          success: false,
          reply: res.analysis.explanation,
          spokenSummary: res.analysis.spokenSummary,
          structuredData: { task, blocked: true, analysis: res.analysis },
          telemetry: {
            providerUsed: res.analysis.providerUsed,
            modelUsed: res.analysis.modelUsed || 'none',
            fallbackOccurred: false,
            providerChainAttempted: [res.analysis.providerUsed],
            executionTimeMs: Date.now() - start,
          },
          error: {
            code: 'PRIVACY_BLOCKED',
            message: res.analysis.explanation,
            recoverable: true,
          },
        };
      }

      const factsBlock = res.analysis.observedFacts.map((f) => `- ${f}`).join('\n');
      const hypBlock =
        res.analysis.hypotheses.length > 0
          ? `\n\n**Hypothèses :**\n${res.analysis.hypotheses.map((h) => `- ${h}`).join('\n')}`
          : '';

      return {
        id: `out_${Date.now()}`,
        agentId: this.id,
        agentName: this.name,
        success: true,
        reply: `${res.analysis.explanation}\n\n**Faits observés :**\n${factsBlock}${hypBlock}`,
        spokenSummary: res.analysis.spokenSummary,
        nextSuggestions: res.analysis.suggestedActions.map((a) => a.label),
        structuredData: {
          task,
          analysis: res.analysis,
        },
        telemetry: {
          providerUsed: res.analysis.providerUsed,
          modelUsed: res.analysis.modelUsed || 'local_extractor',
          fallbackOccurred: res.analysis.analysisSource === 'local_only' && Boolean(params.allowRemoteAi),
          providerChainAttempted: [res.analysis.providerUsed],
          executionTimeMs: Date.now() - start,
        },
      };
    } catch (error) {
      return this.handleError(error, input, start);
    }
  }

  public handleError(error: Error | any, _input: AgentInput, startTime: number): AgentOutput {
    const message = error instanceof Error ? error.message : 'Erreur interne ScreenAgent.';
    return {
      id: `out_err_${Date.now()}`,
      agentId: this.id,
      agentName: this.name,
      success: false,
      reply: `Impossible d’analyser l’écran : ${message}`,
      spokenSummary: 'Une erreur est survenue pendant l’analyse de l’écran.',
      telemetry: {
        providerUsed: 'local_guard',
        modelUsed: 'none',
        fallbackOccurred: false,
        providerChainAttempted: [],
        executionTimeMs: Date.now() - startTime,
      },
      error: {
        code: 'SCREEN_AGENT_ERROR',
        message,
        recoverable: true,
      },
    };
  }
}

export const screenAgent = new ScreenAgent();
