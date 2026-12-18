/**
 * REAL-TIME SCREEN VISION SERVICE (SERVER-SIDE, SESSION-SCOPED)
 *
 * - Strictly isolates visual session state, volatile preview frames, analysis history,
 *   and sensitive-action confirmation tokens per authenticated `sessionId`.
 * - NEVER writes captured screenshots to disk; previews live strictly in RAM and are
 *   immediately erased on pause, stop, clear, privacy block, or idle expiration.
 * - Local-first by default (`allowRemoteAi: false`). When `allowRemoteAi` is explicitly
 *   enabled by the user, delegates multimodal reasoning to `JarvisAiRouter` with strict
 *   separation between observed screen facts and hypotheses.
 * - Never fabricates screen content or reports an Android action as `executed` until
 *   `AndroidCommandBridge` receives an explicit native acknowledgement.
 */

import crypto from 'crypto';
import { JarvisAiRouter } from '../ai-router.js';
import { PROTECTED_BANKING_PACKAGES, screenPrivacyManager } from '../android/screen/screen-privacy-manager.js';
import { readPngDimensions } from '../android/screen/screen-pixel-masker.js';
import { AndroidCommandBridge } from './android-command-bridge.js';
import type {
  ScreenActionConfirmationChallenge,
  ScreenActionRequest,
  ScreenInteractionType,
  ScreenNode,
  ScreenPrivacyAuditResult,
  ScreenVisionAnalysisRecord,
  ScreenVisionConfig,
  ScreenVisionFrameInput,
  ScreenVisionMode,
  ScreenVisionOrientation,
  ScreenVisionPublicState,
  ScreenVisionSessionStatus,
  ScreenVisionSource,
  SmartVisionEvent,
  SuggestedScreenAction,
} from '../android/screen/types.js';

const MAX_HISTORY_PER_SESSION = 20;
const MAX_EVENTS_PER_SESSION = 25;
const MAX_IMAGE_BASE64_LENGTH = 2_800_000; // ~2 MB decoded image cap
const CONFIRMATION_TTL_MS = 2 * 60 * 1000;
const SESSION_IDLE_TTL_MS = 45 * 60 * 1000;

const ALLOWED_MODES = new Set<ScreenVisionMode>(['manual', 'continuous', 'smart']);
const ALLOWED_SOURCES = new Set<ScreenVisionSource>(['android_bridge', 'browser_display']);
const ALLOWED_INTERACTIONS = new Set<ScreenInteractionType>([
  'click',
  'scroll',
  'back',
  'home',
  'recents',
  'open_app',
  'select_option',
  'fill_field',
  'navigate',
]);

const ERROR_KEYWORDS = [
  'erreur',
  'error',
  'échec',
  'echec',
  'failed',
  'impossible',
  'exception',
  'ne répond pas',
  "isn't responding",
  'crash',
  'refusé',
  'denied',
  'hors ligne',
  'no internet',
  'connexion perdue',
  'timeout',
  'http 5',
  'http 4',
];

const ACTION_STALENESS_MAX_MS = 45_000;
const DOUBLE_CLICK_COOLDOWN_MS = 1_500;

const SECURITY_SYSTEM_PACKAGES = new Set([
  'com.android.packageinstaller',
  'com.google.android.packageinstaller',
  'com.google.android.permissioncontroller',
  'com.android.permissioncontroller',
  'com.android.settings.password',
  'com.android.vpndialogs',
  'com.android.keychain',
]);

const ACCESSIBILITY_DEPENDENT_ACTIONS = new Set<ScreenInteractionType>([
  'click',
  'scroll',
  'back',
  'home',
  'recents',
  'select_option',
  'fill_field',
  'navigate',
]);

export function mapInteractionToCapability(actionType: ScreenInteractionType): string {
  switch (actionType) {
    case 'click':
      return 'screen_click';
    case 'scroll':
      return 'screen_scroll';
    case 'back':
      return 'screen_back';
    case 'home':
      return 'screen_home';
    case 'recents':
      return 'screen_recents';
    case 'open_app':
      return 'screen_open_app';
    case 'select_option':
      return 'screen_select_option';
    case 'fill_field':
      return 'screen_fill_field';
    case 'navigate':
      return 'screen_navigate';
  }
}

export function classifyProtectedScreenForAction(params: {
  sessionStatus?: ScreenVisionSessionStatus;
  packageName: string;
  appTitle: string;
  ocrText: string;
  uiHierarchy: ScreenNode[];
  actionType: ScreenInteractionType;
  target?: string;
  textValue?: string;
}): { blocked: boolean; reason?: string } {
  const pkg = (params.packageName || '').trim().toLowerCase();
  const action = params.actionType;
  const safeNavigationExit = action === 'home' || action === 'back' || action === 'recents';

  if (action === 'open_app') {
    const rawTarget = (params.target || '').trim().toLowerCase();
    if (
      rawTarget &&
      (PROTECTED_BANKING_PACKAGES[rawTarget] || screenPrivacyManager.isSensitivePackageHint(rawTarget))
    ) {
      return {
        blocked: true,
        reason: 'Ouverture directe d’une application bancaire, crypto ou coffre-fort refusée par sécurité.',
      };
    }
    return { blocked: false };
  }

  if (params.sessionStatus === 'blocked_privacy' && !safeNavigationExit) {
    return {
      blocked: true,
      reason: 'Écran protégé ou confidentiel (FLAG_SECURE / banque) : aucune interaction UI autorisée.',
    };
  }

  if (
    pkg &&
    (PROTECTED_BANKING_PACKAGES[pkg] || screenPrivacyManager.isSensitivePackageHint(pkg)) &&
    !safeNavigationExit
  ) {
    return {
      blocked: true,
      reason: 'Application bancaire ou coffre-fort active : contournement et interactions bloqués.',
    };
  }

  const lowerText = `${params.appTitle || ''} ${params.ocrText || ''}`.toLowerCase();
  const isSecuritySystemDialog =
    SECURITY_SYSTEM_PACKAGES.has(pkg) ||
    (pkg === 'com.android.systemui' &&
      ['verrouillage', 'biométrie', 'empreinte', 'code pin', 'mot de passe', 'device admin', 'administrateur'].some((k) =>
        lowerText.includes(k),
      ));

  if (isSecuritySystemDialog && !safeNavigationExit) {
    return {
      blocked: true,
      reason: 'Confirmation de sécurité ou autorisation système Android protégée : action directe refusée.',
    };
  }

  const hasPasswordNodes = params.uiHierarchy.some((n) => screenPrivacyManager.isPasswordNode(n));
  const isAuthScreen =
    hasPasswordNodes ||
    ['3-d secure', '3d secure', 'authentification forte', 'mot de passe', 'code pin', 'connexion'].some((k) =>
      lowerText.includes(k),
    );

  if (isAuthScreen && !safeNavigationExit) {
    if (action === 'fill_field') {
      const targetLower = (params.target || '').toLowerCase();
      const targetsPasswordNode = params.uiHierarchy.some(
        (n) =>
          screenPrivacyManager.isPasswordNode(n) &&
          (!targetLower ||
            `${n.id} ${n.resourceId || ''} ${n.text || ''} ${n.contentDescription || ''}`.toLowerCase().includes(targetLower)),
      );
      if (
        targetsPasswordNode ||
        ['password', 'mot de passe', 'passwd', 'pin', 'otp', 'code secret', 'cvv'].some((k) => targetLower.includes(k))
      ) {
        return {
          blocked: true,
          reason: 'Saisie bloquée sur un champ mot de passe, PIN ou OTP.',
        };
      }
    }

    if (action === 'click' || action === 'select_option') {
      const tLower = (params.target || '').toLowerCase();
      if (
        ['se connecter', 'connexion', 'sign in', 'log in', 'login', 'valider', 'autoriser', 'confirmer'].some((k) =>
          tLower.includes(k),
        )
      ) {
        return {
          blocked: true,
          reason: 'Validation sur écran de connexion ou d’authentification protégée : action directe refusée.',
        };
      }
    }
  }

  return { blocked: false };
}

interface PendingConfirmation {
  token: string;
  sessionId: string;
  request: Omit<ScreenActionRequest, 'confirmationToken'>;
  snapshotPackage: string;
  snapshotTextDigest: string;
  reason: string;
  expiresAt: number;
}

interface InternalScreenVisionSession {
  sessionId: string;
  status: ScreenVisionSessionStatus;
  consentGranted: boolean;
  startedAt: number | null;
  pausedAt: number | null;
  lastActivityAt: number;
  lastFrameAt: number | null;
  config: ScreenVisionConfig;
  activePackage: string;
  activeAppTitle: string;
  width: number;
  height: number;
  orientation: ScreenVisionOrientation;
  lastDiffRatio: number;
  lastLumaGrid: number[] | null;
  lastTextDigest: string;
  lastImageHash: string;
  ocrText: string;
  ocrEngineUsed: string;
  uiHierarchy: ScreenNode[];
  /** Raw sanitized base64 (without data URL prefix), stored solely in RAM during active session. */
  previewBase64: string | null;
  previewMimeType: string;
  framesReceived: number;
  framesProcessed: number;
  framesSkippedUnchanged: number;
  lastPrivacyAudit: ScreenPrivacyAuditResult | null;
  lastPrivacyBlockReason: string | null;
  lastError: string | null;
  lastFrameLines: string[];
  lastFrameButtons: string[];
  lastVisualDeltaSummary: string;
  latestAnalysis: ScreenVisionAnalysisRecord | null;
  smartEvents: SmartVisionEvent[];
  history: ScreenVisionAnalysisRecord[];
}

export type VisualQuestionIntent =
  | 'describe_screen'
  | 'error_diagnosis'
  | 'where_to_click'
  | 'form_help'
  | 'settings_guidance'
  | 'conversation_summary'
  | 'compare_changes'
  | 'general';

const KNOWN_ANDROID_APP_LABELS: Record<string, string> = {
  'com.android.settings': 'Paramètres Android',
  'com.android.chrome': 'Google Chrome',
  'org.mozilla.firefox': 'Firefox',
  'com.microsoft.emmx': 'Microsoft Edge',
  'com.whatsapp': 'WhatsApp',
  'org.telegram.messenger': 'Telegram',
  'com.google.android.apps.messaging': 'Google Messages',
  'com.samsung.android.messaging': 'Samsung Messages',
  'com.facebook.orca': 'Messenger',
  'com.google.android.gm': 'Gmail',
  'com.android.vending': 'Google Play Store',
  'com.google.android.youtube': 'YouTube',
  'com.android.systemui': 'Interface système Android',
};

export function resolveKnownAppLabel(packageName: string, appTitle: string): string {
  const cleanTitle = (appTitle || '').trim();
  const normPkg = (packageName || '').trim().toLowerCase();
  const known =
    KNOWN_ANDROID_APP_LABELS[normPkg] ||
    Object.entries(KNOWN_ANDROID_APP_LABELS).find(([k]) => normPkg.startsWith(`${k}.`))?.[1];
  if (cleanTitle && cleanTitle.toLowerCase() !== normPkg) return cleanTitle;
  if (known) return known;
  if (cleanTitle) return cleanTitle;
  return packageName ? packageName.split('.').pop() || packageName : 'Écran actif';
}

export function classifyVisualQuestionIntent(query: string): VisualQuestionIntent {
  const q = (query || '').toLowerCase();
  if (['changé', 'change', 'différence', 'difference', 'avant', 'précédent', 'nouveau sur'].some((k) => q.includes(k))) {
    return 'compare_changes';
  }
  if (['erreur', 'résoudre', 'resoudre', 'pourquoi', 'bloqué', 'bloque', 'échec', 'echec', 'crash', 'bug', 'problème', 'impossible'].some((k) => q.includes(k))) {
    return 'error_diagnosis';
  }
  if (['où ', 'ou ', 'cliquer', 'appuyer', 'bouton', 'menu', 'continuer', 'valider', 'trouver'].some((k) => q.includes(k))) {
    return 'where_to_click';
  }
  if (['formulaire', 'remplir', 'champ', 'saisir', 'case'].some((k) => q.includes(k))) {
    return 'form_help';
  }
  if (['paramètre', 'parametre', 'réglage', 'reglage', 'activer', 'désactiver', 'configurer', 'wi-fi', 'wifi', 'bluetooth'].some((k) => q.includes(k))) {
    return 'settings_guidance';
  }
  if (['message', 'conversation', 'chat', 'écrit', 'ecrit', 'répondre', 'repondre', 'discussion'].some((k) => q.includes(k))) {
    return 'conversation_summary';
  }
  if (['qu’est-ce', "qu'est-ce", 'que vois', 'regarde', 'décris', 'decris', 'explique', 'apparaît', 'apparait', 'affiche', 'écran', 'ecran'].some((k) => q.includes(k))) {
    return 'describe_screen';
  }
  return 'general';
}

export function describeUiNodeLocation(
  bounds: ScreenNode['bounds'] | undefined,
  width: number,
  height: number,
): string | null {
  if (!bounds || width <= 0 || height <= 0) return null;
  if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return null;
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  const nx = Math.max(0, Math.min(1, cx / width));
  const ny = Math.max(0, Math.min(1, cy / height));
  const vertical = ny < 0.33 ? 'en haut' : ny > 0.67 ? 'en bas' : 'au milieu';
  const horizontal = nx < 0.33 ? 'à gauche' : nx > 0.67 ? 'à droite' : 'au centre';
  return vertical === 'au milieu' && horizontal === 'au centre' ? 'au centre' : `${vertical} ${horizontal}`;
}

export function computeVisualComparison(params: {
  previousPackage: string;
  previousAppTitle: string;
  previousLines: string[];
  previousButtons: string[];
  packageName: string;
  appTitle: string;
  currentLines: string[];
  currentButtons: string[];
  diffRatio: number;
}): { summary: string; addedLines: string[]; removedLines: string[]; newButtons: string[] } {
  const prevApp = resolveKnownAppLabel(params.previousPackage, params.previousAppTitle);
  const currApp = resolveKnownAppLabel(params.packageName, params.appTitle);

  if (params.previousLines.length === 0 && !params.previousPackage) {
    return {
      summary: `Première capture sur « ${currApp} ».`,
      addedLines: [],
      removedLines: [],
      newButtons: [],
    };
  }

  const prevSet = new Set(params.previousLines);
  const currSet = new Set(params.currentLines);
  const prevBtnSet = new Set(params.previousButtons);

  const addedLines = params.currentLines.filter((l) => !prevSet.has(l)).slice(0, 5);
  const removedLines = params.previousLines.filter((l) => !currSet.has(l)).slice(0, 4);
  const newButtons = params.currentButtons.filter((b) => !prevBtnSet.has(b)).slice(0, 4);
  const appChanged = Boolean(params.packageName && params.previousPackage && params.packageName !== params.previousPackage);

  const parts: string[] = [];
  if (appChanged) {
    parts.push(`Passage de « ${prevApp} » à « ${currApp} ».`);
  } else if (params.diffRatio >= 0.08) {
    parts.push(`Changement visuel de ${Math.round(params.diffRatio * 100)}% sur « ${currApp} ».`);
  }
  if (addedLines.length > 0) {
    parts.push(`Nouveaux textes : ${addedLines.slice(0, 3).join(' · ').slice(0, 180)}.`);
  }
  if (newButtons.length > 0) {
    parts.push(`Nouveaux contrôles : ${newButtons.join(', ')}.`);
  }
  if (removedLines.length > 0 && addedLines.length === 0 && !appChanged) {
    parts.push(`Éléments disparus : ${removedLines.slice(0, 2).join(' · ').slice(0, 120)}.`);
  }

  return {
    summary: parts.length > 0 ? parts.join(' ') : `Interface stable sur « ${currApp} ».`,
    addedLines,
    removedLines,
    newButtons,
  };
}

export function defaultScreenVisionConfig(): ScreenVisionConfig {
  return {
    mode: 'manual',
    source: 'browser_display',
    intervalMs: 4000,
    changeThreshold: 0.08,
    maxResolution: 720,
    jpegQuality: 0.68,
    allowRemoteAi: false,
    showPreview: true,
  };
}

export function clampScreenVisionConfig(
  base: ScreenVisionConfig,
  patch?: Partial<ScreenVisionConfig>,
): ScreenVisionConfig {
  if (!patch) return base;
  const intervalRaw = typeof patch.intervalMs === 'number' && Number.isFinite(patch.intervalMs) ? patch.intervalMs : base.intervalMs;
  const thresholdRaw =
    typeof patch.changeThreshold === 'number' && Number.isFinite(patch.changeThreshold)
      ? patch.changeThreshold
      : base.changeThreshold;
  const resRaw =
    typeof patch.maxResolution === 'number' && Number.isFinite(patch.maxResolution)
      ? patch.maxResolution
      : base.maxResolution;
  const qualityRaw =
    typeof patch.jpegQuality === 'number' && Number.isFinite(patch.jpegQuality) ? patch.jpegQuality : base.jpegQuality;

  return {
    mode: patch.mode && ALLOWED_MODES.has(patch.mode) ? patch.mode : base.mode,
    source: patch.source && ALLOWED_SOURCES.has(patch.source) ? patch.source : base.source,
    intervalMs: Math.round(Math.min(30_000, Math.max(2_000, intervalRaw))),
    changeThreshold: Number(Math.min(0.5, Math.max(0.02, thresholdRaw)).toFixed(3)),
    maxResolution: Math.round(Math.min(1280, Math.max(480, resRaw))),
    jpegQuality: Number(Math.min(0.88, Math.max(0.4, qualityRaw)).toFixed(2)),
    allowRemoteAi: typeof patch.allowRemoteAi === 'boolean' ? patch.allowRemoteAi : base.allowRemoteAi,
    showPreview: typeof patch.showPreview === 'boolean' ? patch.showPreview : base.showPreview,
  };
}

export function stripImageDataUrl(raw?: string, fallbackMime = 'image/jpeg'): { base64: string | null; mimeType: string } {
  if (!raw || typeof raw !== 'string') return { base64: null, mimeType: fallbackMime };
  const trimmed = raw.trim();
  if (!trimmed) return { base64: null, mimeType: fallbackMime };
  const match = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
  const mimeType = match ? match[1].toLowerCase().replace('image/jpg', 'image/jpeg') : fallbackMime;
  const payload = match ? match[2] : trimmed;
  if (payload.length > MAX_IMAGE_BASE64_LENGTH) {
    throw new Error('IMAGE_TOO_LARGE');
  }
  return { base64: payload, mimeType };
}

export function computeLumaDiffRatio(prev: number[] | null, next: number[] | null): number | null {
  if (!prev || !next || prev.length === 0 || prev.length !== next.length) return null;
  let total = 0;
  for (let i = 0; i < prev.length; i++) {
    total += Math.abs((prev[i] || 0) - (next[i] || 0));
  }
  return Number(Math.min(1, total / (prev.length * 255)).toFixed(4));
}

export function evaluateScreenChange(params: {
  previous: {
    packageName: string;
    orientation: ScreenVisionOrientation;
    width: number;
    height: number;
    lumaGrid: number[] | null;
    textDigest: string;
    imageHash: string;
  } | null;
  current: {
    packageName: string;
    orientation: ScreenVisionOrientation;
    width: number;
    height: number;
    lumaGrid: number[] | null;
    textDigest: string;
    imageHash: string;
  };
  threshold: number;
}): { changed: boolean; diffRatio: number; reason: string } {
  const { previous, current, threshold } = params;
  if (!previous) {
    return { changed: true, diffRatio: 1, reason: 'initial_frame' };
  }
  if (previous.packageName !== current.packageName && current.packageName) {
    return { changed: true, diffRatio: 1, reason: 'package_changed' };
  }
  if (previous.orientation !== current.orientation && current.width > 0 && current.height > 0) {
    return { changed: true, diffRatio: 1, reason: 'orientation_changed' };
  }
  if (
    previous.width > 0 &&
    current.width > 0 &&
    (previous.width !== current.width || previous.height !== current.height)
  ) {
    return { changed: true, diffRatio: 1, reason: 'resolution_changed' };
  }

  const lumaDiff = computeLumaDiffRatio(previous.lumaGrid, current.lumaGrid);
  if (lumaDiff !== null) {
    if (lumaDiff >= threshold) {
      return { changed: true, diffRatio: lumaDiff, reason: 'visual_delta' };
    }
    if (current.textDigest && current.textDigest !== previous.textDigest) {
      return { changed: true, diffRatio: Math.max(lumaDiff, threshold), reason: 'text_changed' };
    }
    return { changed: false, diffRatio: lumaDiff, reason: 'unchanged' };
  }

  if (current.imageHash && previous.imageHash && current.imageHash !== previous.imageHash) {
    return { changed: true, diffRatio: 1, reason: 'image_hash_changed' };
  }
  if (current.textDigest && current.textDigest !== previous.textDigest) {
    return { changed: true, diffRatio: 1, reason: 'text_changed' };
  }
  return { changed: false, diffRatio: 0, reason: 'unchanged' };
}

export function detectSmartVisionEvents(params: {
  previousPackage: string;
  previousTitle: string;
  previousTextDigest: string;
  packageName: string;
  appTitle: string;
  sanitizedText: string;
  uiHierarchy: ScreenNode[];
}): SmartVisionEvent[] {
  const events: SmartVisionEvent[] = [];
  const now = Date.now();
  const cleanTitle = params.appTitle.trim() || params.packageName.split('.').pop() || 'Écran actif';
  const lower = params.sanitizedText.toLowerCase();
  const digest = params.sanitizedText.trim().slice(0, 240);
  const textChanged = Boolean(digest && digest !== params.previousTextDigest);

  if (params.packageName && params.previousPackage && params.packageName !== params.previousPackage) {
    events.push({
      id: `evt_${now}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'app_changed',
      packageName: params.packageName,
      appTitle: cleanTitle,
      title: `Nouvelle application : ${cleanTitle}`,
      suggestion: 'Voulez-vous que je résume ce qui est affiché ?',
      timestamp: now,
      autoExecuted: false,
    });
  } else if (params.previousTitle && cleanTitle !== params.previousTitle && textChanged) {
    events.push({
      id: `evt_${now}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'page_changed',
      packageName: params.packageName,
      appTitle: cleanTitle,
      title: `Nouvelle page : ${cleanTitle}`,
      suggestion: 'Je peux analyser les nouveaux éléments visibles.',
      timestamp: now,
      autoExecuted: false,
    });
  }

  const matchedError = ERROR_KEYWORDS.find((kw) => lower.includes(kw));
  if (matchedError && textChanged) {
    events.push({
      id: `evt_${now}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'error_detected',
      packageName: params.packageName,
      appTitle: cleanTitle,
      title: `Message d’erreur détecté (« ${matchedError} »)`,
      suggestion: 'Souhaitez-vous une explication fondée uniquement sur le message affiché ?',
      timestamp: now,
      autoExecuted: false,
    });
  }

  const editableCount = params.uiHierarchy.filter((n) => n.isEditable).length;
  if (editableCount >= 2 && textChanged) {
    events.push({
      id: `evt_${now}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'form_opened',
      packageName: params.packageName,
      appTitle: cleanTitle,
      title: `Formulaire ouvert (${editableCount} champs)`,
      suggestion: 'Je peux vous guider champ par champ sans valider ni envoyer automatiquement.',
      timestamp: now,
      autoExecuted: false,
    });
  }

  if (
    (params.packageName === 'com.android.settings' || params.packageName.startsWith('com.android.settings.')) &&
    params.packageName !== params.previousPackage
  ) {
    events.push({
      id: `evt_${now}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'settings_opened',
      packageName: params.packageName,
      appTitle: cleanTitle,
      title: 'Paramètres Android ouverts',
      suggestion: 'Indiquez le réglage recherché pour être guidé étape par étape.',
      timestamp: now,
      autoExecuted: false,
    });
  }

  if (
    !matchedError &&
    textChanged &&
    (lower.includes('réessayer') || lower.includes('reessayer') || lower.includes('retry') || lower.includes('autoriser'))
  ) {
    events.push({
      id: `evt_${now}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'ui_difficulty',
      packageName: params.packageName,
      appTitle: cleanTitle,
      title: 'Boîte de dialogue ou confirmation attendue',
      suggestion: 'Vérifiez l’action demandée ; je peux vous aider avant toute validation.',
      timestamp: now,
      autoExecuted: false,
    });
  }

  return events;
}

class ScreenVisionService {
  private sessions = new Map<string, InternalScreenVisionSession>();
  private pendingConfirmations = new Map<string, PendingConfirmation>();

  private gc(): void {
    const now = Date.now();
    for (const [token, pending] of this.pendingConfirmations.entries()) {
      if (pending.expiresAt <= now) {
        this.pendingConfirmations.delete(token);
      }
    }
    for (const [sessionId, session] of this.sessions.entries()) {
      if (now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
        session.previewBase64 = null;
        this.sessions.delete(sessionId);
      }
    }
  }

  private getOrCreate(sessionId: string): InternalScreenVisionSession {
    this.gc();
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = {
        sessionId,
        status: 'idle',
        consentGranted: false,
        startedAt: null,
        pausedAt: null,
        lastActivityAt: Date.now(),
        lastFrameAt: null,
        config: defaultScreenVisionConfig(),
        activePackage: '',
        activeAppTitle: '',
        width: 0,
        height: 0,
        orientation: 'portrait',
        lastDiffRatio: 0,
        lastLumaGrid: null,
        lastTextDigest: '',
        lastImageHash: '',
        ocrText: '',
        ocrEngineUsed: 'none',
        uiHierarchy: [],
        previewBase64: null,
        previewMimeType: 'image/jpeg',
        framesReceived: 0,
        framesProcessed: 0,
        framesSkippedUnchanged: 0,
        lastPrivacyAudit: null,
        lastPrivacyBlockReason: null,
        lastError: null,
        lastFrameLines: [],
        lastFrameButtons: [],
        lastVisualDeltaSummary: '',
        latestAnalysis: null,
        smartEvents: [],
        history: [],
      };
      this.sessions.set(sessionId, session);
    }
    session.lastActivityAt = Date.now();
    return session;
  }

  public getPublicState(sessionId: string): ScreenVisionPublicState {
    const s = this.getOrCreate(sessionId);
    const connectedDevices = AndroidCommandBridge.getActiveDevices(sessionId).map((d) => ({
      deviceId: d.deviceId,
      deviceModel: d.deviceModel,
      androidVersion: d.androidVersion,
      isAccessibilityActive: d.isAccessibilityActive,
      capabilities: d.capabilities,
      lastHeartbeatAt: d.lastHeartbeatAt,
    }));

    const recentActions = AndroidCommandBridge.listCommands(sessionId, 15)
      .filter((c) => c.actionType.includes('screen'))
      .map((c) => ({
        id: c.id,
        actionType: c.actionType,
        interactionType: typeof c.params?.interactionType === 'string' ? c.params.interactionType : undefined,
        status: c.status,
        requiresConfirmation: c.requiresConfirmation,
        requestedAt: c.requestedAt,
        completedAt: c.completedAt,
        errorCode: c.errorCode,
        errorMessage: c.errorMessage,
      }));

    const auth = s.lastPrivacyAudit?.transmissionAuth;
    const canExposePreview =
      s.consentGranted &&
      s.config.showPreview &&
      (s.status === 'active' || s.status === 'analyzing' || s.status === 'paused') &&
      s.lastPrivacyAudit?.actionAllowed !== false &&
      (auth ? auth.allowedPreview : true) &&
      Boolean(s.previewBase64);

    return {
      status: s.status,
      consentGranted: s.consentGranted,
      startedAt: s.startedAt,
      pausedAt: s.pausedAt,
      lastFrameAt: s.lastFrameAt,
      config: { ...s.config },
      activePackage: s.activePackage,
      activeAppTitle: s.activeAppTitle,
      width: s.width,
      height: s.height,
      orientation: s.orientation,
      lastDiffRatio: s.lastDiffRatio,
      ocrText: s.ocrText,
      ocrEngineUsed: s.ocrEngineUsed,
      uiHierarchy: s.uiHierarchy,
      previewDataUrl: canExposePreview ? `data:${s.previewMimeType};base64,${s.previewBase64}` : null,
      framesReceived: s.framesReceived,
      framesProcessed: s.framesProcessed,
      framesSkippedUnchanged: s.framesSkippedUnchanged,
      lastPrivacyAudit: s.lastPrivacyAudit ? { ...s.lastPrivacyAudit, sanitizedBase64: undefined } : null,
      lastPrivacyBlockReason: s.lastPrivacyBlockReason,
      lastError: s.lastError,
      latestAnalysis: s.latestAnalysis,
      smartEvents: [...s.smartEvents],
      history: [...s.history],
      recentActions,
      connectedDevices,
      permissions: {
        userSessionConsent: s.consentGranted,
        androidDevicePaired: connectedDevices.length > 0,
        androidAccessibilityActive: connectedDevices.some((d) => d.isAccessibilityActive),
        remoteAiAuthorized: s.config.allowRemoteAi,
      },
    };
  }

  public startSession(
    sessionId: string,
    input: { userConsent?: boolean; mode?: ScreenVisionMode; source?: ScreenVisionSource; config?: Partial<ScreenVisionConfig> },
  ): { ok: true; state: ScreenVisionPublicState } | { ok: false; statusCode: number; error: string } {
    if (input.userConsent !== true) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Le consentement explicite de l’utilisateur (userConsent: true) est obligatoire pour démarrer Screen Vision.',
      };
    }

    const s = this.getOrCreate(sessionId);
    s.config = clampScreenVisionConfig(s.config, {
      ...input.config,
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.source ? { source: input.source } : {}),
    });
    s.consentGranted = true;
    s.status = 'active';
    s.startedAt = Date.now();
    s.pausedAt = null;
    s.lastError = null;
    s.lastPrivacyBlockReason = null;
    s.lastLumaGrid = null;
    s.lastImageHash = '';

    return { ok: true, state: this.getPublicState(sessionId) };
  }

  public pauseSession(sessionId: string): ScreenVisionPublicState {
    const s = this.getOrCreate(sessionId);
    if (s.consentGranted && s.status !== 'idle') {
      s.status = 'paused';
      s.pausedAt = Date.now();
      // Drop volatile image preview immediately when paused
      s.previewBase64 = null;
      if (s.config.source === 'android_bridge' && AndroidCommandBridge.isDeviceConnected(sessionId)) {
        AndroidCommandBridge.enqueueCommand({
          sessionId,
          actionType: 'pause_screen_vision',
          params: {},
        });
      }
    }
    return this.getPublicState(sessionId);
  }

  public resumeSession(sessionId: string): ScreenVisionPublicState {
    const s = this.getOrCreate(sessionId);
    if (s.consentGranted && s.status === 'paused') {
      s.status = 'active';
      s.pausedAt = null;
      s.lastLumaGrid = null;
      s.lastImageHash = '';
      if (s.config.source === 'android_bridge' && AndroidCommandBridge.isDeviceConnected(sessionId)) {
        AndroidCommandBridge.enqueueCommand({
          sessionId,
          actionType: 'resume_screen_vision',
          params: {},
        });
      }
    }
    return this.getPublicState(sessionId);
  }

  public stopSession(sessionId: string): ScreenVisionPublicState {
    const s = this.getOrCreate(sessionId);
    const wasAndroid = s.config.source === 'android_bridge';
    s.status = 'idle';
    s.consentGranted = false;
    s.startedAt = null;
    s.pausedAt = null;
    // Purge all temporary frame buffers & foreground screen state immediately
    s.previewBase64 = null;
    s.activePackage = '';
    s.activeAppTitle = '';
    s.ocrText = '';
    s.uiHierarchy = [];
    s.lastTextDigest = '';
    s.lastFrameAt = null;
    s.lastPrivacyAudit = null;
    s.lastLumaGrid = null;
    s.lastImageHash = '';
    s.lastPrivacyBlockReason = null;
    s.lastError = null;
    s.lastFrameLines = [];
    s.lastFrameButtons = [];
    s.lastVisualDeltaSummary = '';

    if (wasAndroid && AndroidCommandBridge.isDeviceConnected(sessionId)) {
      AndroidCommandBridge.enqueueCommand({
        sessionId,
        actionType: 'stop_screen_vision',
        params: {},
      });
    }
    return this.getPublicState(sessionId);
  }

  public updateConfig(sessionId: string, patch: Partial<ScreenVisionConfig>): ScreenVisionPublicState {
    const s = this.getOrCreate(sessionId);
    s.config = clampScreenVisionConfig(s.config, patch);
    if (!s.config.showPreview) {
      s.previewBase64 = null;
    }
    return this.getPublicState(sessionId);
  }

  public clearHistory(sessionId: string): ScreenVisionPublicState {
    const s = this.getOrCreate(sessionId);
    s.history = [];
    s.smartEvents = [];
    s.latestAnalysis = null;
    s.previewBase64 = null;
    s.ocrText = '';
    s.uiHierarchy = [];
    s.lastTextDigest = '';
    s.lastLumaGrid = null;
    s.lastImageHash = '';
    s.lastFrameLines = [];
    s.lastFrameButtons = [];
    s.lastVisualDeltaSummary = '';
    return this.getPublicState(sessionId);
  }

  public async ingestFrame(
    sessionId: string,
    frame: ScreenVisionFrameInput,
  ): Promise<{
    ok: boolean;
    statusCode: number;
    skipped?: boolean;
    skipReason?: string;
    blocked?: boolean;
    diffRatio?: number;
    newEvents?: SmartVisionEvent[];
    analysis?: ScreenVisionAnalysisRecord | null;
    state?: ScreenVisionPublicState;
    error?: string;
  }> {
    const s = this.getOrCreate(sessionId);
    if (!s.consentGranted || s.status === 'idle') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Aucune session Screen Vision active. Démarrez et autorisez d’abord la session.',
      };
    }
    if (s.status === 'paused' && !frame.forceAnalyze) {
      return {
        ok: true,
        statusCode: 200,
        skipped: true,
        skipReason: 'session_paused',
        state: this.getPublicState(sessionId),
      };
    }

    let extractedBase64: string | null = null;
    let mimeType = frame.mimeType || 'image/jpeg';
    try {
      const parsed = stripImageDataUrl(frame.imageBase64, mimeType);
      extractedBase64 = parsed.base64;
      mimeType = parsed.mimeType;
    } catch (err: any) {
      return {
        ok: false,
        statusCode: 413,
        error: err?.message === 'IMAGE_TOO_LARGE' ? 'Image trop volumineuse (max 2 Mo après compression).' : 'Format image invalide.',
      };
    }

    s.framesReceived++;
    const packageName = (frame.packageName || '').trim().slice(0, 140);
    const appTitle = (frame.appTitle || '').trim().slice(0, 140);
    const rawOcr = (frame.ocrText || '').slice(0, 8000);
    const rawNodes = Array.isArray(frame.uiHierarchy) ? frame.uiHierarchy : [];
    const rawWidth = typeof frame.width === 'number' && frame.width > 0 ? Math.round(frame.width) : 0;
    const rawHeight = typeof frame.height === 'number' && frame.height > 0 ? Math.round(frame.height) : 0;
    const pngDims = extractedBase64 ? readPngDimensions(extractedBase64) : null;
    const width = rawWidth > 0 ? rawWidth : (pngDims?.width ?? 0);
    const height = rawHeight > 0 ? rawHeight : (pngDims?.height ?? 0);
    const orientation: ScreenVisionOrientation =
      frame.orientation === 'landscape' || (width > 0 && height > 0 && width > height) ? 'landscape' : 'portrait';
    const lumaGrid =
      Array.isArray(frame.lumaGrid) && frame.lumaGrid.length > 0 && frame.lumaGrid.length <= 1024
        ? frame.lumaGrid.map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))))
        : null;

    const pairedDevices = AndroidCommandBridge.getActiveDevices(sessionId);
    const effectiveAccessibilityEnabled =
      typeof frame.isAccessibilityEnabled === 'boolean'
        ? frame.isAccessibilityEnabled
        : s.config.source === 'android_bridge'
          ? pairedDevices.some((d) => d.isAccessibilityActive)
          : undefined;

    // 1. Privacy audit BEFORE retaining any frame or text
    const audit = await screenPrivacyManager.auditScreenCapture({
      activePackage: packageName,
      activeAppTitle: appTitle,
      screenText: rawOcr,
      uiHierarchy: rawNodes,
      ocrRegions: Array.isArray(frame.ocrRegions) ? frame.ocrRegions : undefined,
      rawBase64: extractedBase64 || undefined,
      mimeType,
      width: rawWidth,
      height: rawHeight,
      displayWidth: typeof frame.displayWidth === 'number' ? frame.displayWidth : undefined,
      displayHeight: typeof frame.displayHeight === 'number' ? frame.displayHeight : undefined,
      isFlagSecureWindow: Boolean(frame.isFlagSecure || (frame as any).isFlagSecureWindow),
      isIncognitoTab: Boolean(frame.isIncognito || (frame as any).isIncognitoTab),
      isAccessibilityEnabled: effectiveAccessibilityEnabled,
      source: s.config.source,
      pixelRedactionApplied: frame.pixelRedactionApplied,
    });
    s.lastPrivacyAudit = audit;

    if (!audit.actionAllowed) {
      // Immediately purge preview bytes & text on protected screens
      s.previewBase64 = null;
      s.ocrText = '';
      s.uiHierarchy = [];
      s.activePackage = packageName;
      s.activeAppTitle = appTitle || packageName;
      s.status = 'blocked_privacy';
      s.lastPrivacyBlockReason = audit.rejectionReason || 'Écran protégé bloqué.';
      s.lastFrameAt = Date.now();
      return {
        ok: true,
        statusCode: 200,
        blocked: true,
        state: this.getPublicState(sessionId),
      };
    }

    const sanitizedText = screenPrivacyManager.sanitizeScreenText(rawOcr);
    const sanitizedNodes = screenPrivacyManager.sanitizeUiHierarchy(rawNodes);
    const textDigest = sanitizedText.trim().replace(/\s+/g, ' ').slice(0, 240);
    const imageHash = extractedBase64
      ? crypto.createHash('sha1').update(extractedBase64.slice(0, 65536)).digest('hex')
      : '';

    const hasPrevious = s.framesProcessed > 0;
    const change = evaluateScreenChange({
      previous: hasPrevious
        ? {
            packageName: s.activePackage,
            orientation: s.orientation,
            width: s.width,
            height: s.height,
            lumaGrid: s.lastLumaGrid,
            textDigest: s.lastTextDigest,
            imageHash: s.lastImageHash,
          }
        : null,
      current: {
        packageName,
        orientation,
        width,
        height,
        lumaGrid,
        textDigest,
        imageHash,
      },
      threshold: s.config.changeThreshold,
    });

    if (!change.changed && !frame.forceAnalyze) {
      s.framesSkippedUnchanged++;
      s.lastDiffRatio = change.diffRatio;
      return {
        ok: true,
        statusCode: 200,
        skipped: true,
        skipReason: change.reason,
        diffRatio: change.diffRatio,
        state: this.getPublicState(sessionId),
      };
    }

    const newEvents = detectSmartVisionEvents({
      previousPackage: s.activePackage,
      previousTitle: s.activeAppTitle,
      previousTextDigest: s.lastTextDigest,
      packageName,
      appTitle,
      sanitizedText,
      uiHierarchy: sanitizedNodes,
    });

    const currentLines = sanitizedText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 40);
    const currentButtons = sanitizedNodes
      .filter((n) => n.isClickable && !n.isPassword)
      .map((n) => n.text || n.contentDescription || n.resourceId || '')
      .filter(Boolean);
    const visualDelta = computeVisualComparison({
      previousPackage: s.activePackage,
      previousAppTitle: s.activeAppTitle,
      previousLines: s.lastFrameLines,
      previousButtons: s.lastFrameButtons,
      packageName,
      appTitle,
      currentLines,
      currentButtons,
      diffRatio: change.diffRatio,
    });

    // Update volatile rolling state
    const auth = audit.transmissionAuth;
    const effectiveMimeType = audit.sanitizedMimeType || mimeType;
    const canKeepPreview = Boolean(
      s.config.showPreview && audit.sanitizedBase64 && (auth ? auth.allowedPreview : true),
    );
    s.activePackage = packageName || (s.config.source === 'browser_display' ? 'browser.display' : s.activePackage || 'unknown');
    s.activeAppTitle =
      audit.activeAppReliable === false && !packageName
        ? 'Application non identifiée'
        : resolveKnownAppLabel(s.activePackage, appTitle || s.activeAppTitle || '');
    s.width = width || s.width;
    s.height = height || s.height;
    s.orientation = orientation;
    s.lastDiffRatio = change.diffRatio;
    s.lastLumaGrid = lumaGrid;
    s.lastTextDigest = textDigest;
    s.lastImageHash = imageHash;
    s.lastFrameLines = currentLines;
    s.lastFrameButtons = currentButtons;
    s.lastVisualDeltaSummary = visualDelta.summary;
    s.ocrText = sanitizedText;
    s.ocrEngineUsed = frame.ocrEngineUsed || (sanitizedText ? 'client_ocr_or_accessibility' : 'visual_only');
    s.uiHierarchy = sanitizedNodes;
    s.previewBase64 = canKeepPreview ? audit.sanitizedBase64 || null : null;
    s.previewMimeType = effectiveMimeType;
    s.lastFrameAt = Date.now();
    s.framesProcessed++;
    s.lastPrivacyBlockReason = auth?.reason || null;
    s.lastError = null;
    if (s.status === 'blocked_privacy') {
      s.status = 'active';
    }

    if (newEvents.length > 0) {
      s.smartEvents = [...newEvents, ...s.smartEvents].slice(0, MAX_EVENTS_PER_SESSION);
    }

    const shouldAnalyze =
      Boolean(frame.forceAnalyze) ||
      s.config.mode === 'continuous' ||
      (s.config.mode === 'smart' && newEvents.length > 0);

    let analysis: ScreenVisionAnalysisRecord | null = null;
    if (shouldAnalyze) {
      const effectiveQuery =
        (frame.query || '').trim() ||
        (s.config.mode === 'smart' && newEvents[0]
          ? `Événement détecté (${newEvents[0].title}). Explique uniquement ce qui est visible et propose une aide prudente.`
          : 'Décris et résume de façon factuelle ce qui est affiché à l’écran.');
      const allowRemoteTextOrImage = Boolean(
        s.config.allowRemoteAi && (auth ? auth.allowedRemoteText || auth.allowedRemoteImage : false),
      );
      const imageForRemoteOrLocal = auth?.allowedRemoteImage && audit.sanitizedBase64 ? audit.sanitizedBase64 : null;
      analysis = await this.runAnalysisInternal(
        s,
        effectiveQuery,
        imageForRemoteOrLocal,
        effectiveMimeType,
        allowRemoteTextOrImage,
        undefined,
        s.config.allowRemoteAi && !allowRemoteTextOrImage ? auth?.reason : undefined,
        !frame.forceAnalyze,
      );
    }

    return {
      ok: true,
      statusCode: 200,
      skipped: false,
      diffRatio: change.diffRatio,
      newEvents,
      analysis,
      state: this.getPublicState(sessionId),
    };
  }

  public async analyzeQuestion(
    sessionId: string,
    input: {
      query: string;
      allowRemoteAi?: boolean;
      mode?: ScreenVisionMode;
      previousContext?: string;
      frame?: ScreenVisionFrameInput;
    },
  ): Promise<{
    ok: boolean;
    statusCode: number;
    blocked?: boolean;
    analysis?: ScreenVisionAnalysisRecord;
    state?: ScreenVisionPublicState;
    error?: string;
  }> {
    const query = (input.query || '').trim();
    if (!query) {
      return { ok: false, statusCode: 400, error: 'Le champ "query" est obligatoire.' };
    }

    const s = this.getOrCreate(sessionId);
    const effectiveAllowRemote =
      typeof input.allowRemoteAi === 'boolean' ? input.allowRemoteAi : s.config.allowRemoteAi;

    let imageBase64 = s.previewBase64;
    let mimeType = s.previewMimeType;
    let allowRemoteForAnalysis = effectiveAllowRemote;
    let privacyRemoteBlockReason: string | undefined;

    if (input.frame) {
      let parsed: { base64: string | null; mimeType: string };
      try {
        parsed = stripImageDataUrl(input.frame.imageBase64, input.frame.mimeType || 'image/jpeg');
      } catch {
        return { ok: false, statusCode: 413, error: 'Image trop volumineuse (max 2 Mo).' };
      }

      const pairedDevices = AndroidCommandBridge.getActiveDevices(sessionId);
      const effectiveAccessibilityEnabled =
        typeof input.frame.isAccessibilityEnabled === 'boolean'
          ? input.frame.isAccessibilityEnabled
          : s.config.source === 'android_bridge'
            ? pairedDevices.some((d) => d.isAccessibilityActive)
            : undefined;

      const audit = await screenPrivacyManager.auditScreenCapture({
        activePackage: input.frame.packageName,
        activeAppTitle: input.frame.appTitle,
        screenText: input.frame.ocrText,
        uiHierarchy: input.frame.uiHierarchy,
        ocrRegions: Array.isArray(input.frame.ocrRegions) ? input.frame.ocrRegions : undefined,
        rawBase64: parsed.base64 || undefined,
        mimeType: parsed.mimeType,
        width: input.frame.width,
        height: input.frame.height,
        displayWidth: input.frame.displayWidth,
        displayHeight: input.frame.displayHeight,
        isFlagSecureWindow: Boolean(input.frame.isFlagSecure || (input.frame as any).isFlagSecureWindow),
        isIncognitoTab: Boolean(input.frame.isIncognito || (input.frame as any).isIncognitoTab),
        isAccessibilityEnabled: effectiveAccessibilityEnabled,
        source: s.config.source,
        pixelRedactionApplied: input.frame.pixelRedactionApplied,
      });
      s.lastPrivacyAudit = audit;

      if (!audit.actionAllowed) {
        s.previewBase64 = null;
        s.ocrText = '';
        s.uiHierarchy = [];
        s.status = s.consentGranted ? 'blocked_privacy' : s.status;
        s.lastPrivacyBlockReason = audit.rejectionReason || 'Écran protégé bloqué.';
        const blockedRecord: ScreenVisionAnalysisRecord = {
          id: `anl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          timestamp: Date.now(),
          mode: input.mode || s.config.mode,
          packageName: input.frame.packageName || 'protected',
          appTitle: input.frame.appTitle || 'Écran protégé',
          query,
          observedFacts: [audit.rejectionReason || 'Capture bloquée par la politique de confidentialité.'],
          hypotheses: [],
          explanation: audit.rejectionReason || 'Écran sensible : aucune analyse effectuée.',
          spokenSummary: 'Cet écran est protégé, je n’ai pas analysé son contenu.',
          detectedCategory: 'protected',
          analysisSource: 'blocked_privacy',
          providerUsed: 'local_privacy_guard',
          modelUsed: null,
          ocrEngineUsed: 'blocked',
          suggestedActions: [],
          privacyViolationsCount: audit.violations.length,
          maskedCategories: audit.violations.map((v) => v.code),
          executionTimeMs: 0,
        };
        return {
          ok: true,
          statusCode: 200,
          blocked: true,
          analysis: blockedRecord,
          state: this.getPublicState(sessionId),
        };
      }

      const auth = audit.transmissionAuth;
      const effectiveMimeType = audit.sanitizedMimeType || parsed.mimeType;
      const canKeepPreview = Boolean(
        s.consentGranted && s.config.showPreview && audit.sanitizedBase64 && (auth ? auth.allowedPreview : true),
      );
      s.activePackage = input.frame.packageName || (s.config.source === 'browser_display' ? 'browser.display' : s.activePackage || 'unknown');
      s.activeAppTitle =
        audit.activeAppReliable === false && !input.frame.packageName
          ? 'Application non identifiée'
          : input.frame.appTitle || input.frame.packageName || s.activeAppTitle || 'Écran actif';
      s.ocrText = screenPrivacyManager.sanitizeScreenText(input.frame.ocrText || '');
      s.ocrEngineUsed = input.frame.ocrEngineUsed || (s.ocrText ? 'client_ocr_or_accessibility' : 'visual_only');
      s.uiHierarchy = screenPrivacyManager.sanitizeUiHierarchy(input.frame.uiHierarchy || []);
      const pngDims = parsed.base64 ? readPngDimensions(parsed.base64) : null;
      if (typeof input.frame.width === 'number' && input.frame.width > 0) {
        s.width = Math.round(input.frame.width);
      } else if (pngDims) {
        s.width = pngDims.width;
      }
      if (typeof input.frame.height === 'number' && input.frame.height > 0) {
        s.height = Math.round(input.frame.height);
      } else if (pngDims) {
        s.height = pngDims.height;
      }
      s.previewBase64 = canKeepPreview ? audit.sanitizedBase64 || null : null;
      s.previewMimeType = effectiveMimeType;
      s.lastPrivacyBlockReason = auth?.reason || null;
      s.lastFrameAt = Date.now();

      imageBase64 = auth?.allowedRemoteImage && audit.sanitizedBase64 ? audit.sanitizedBase64 : null;
      mimeType = effectiveMimeType;
      allowRemoteForAnalysis = Boolean(
        effectiveAllowRemote && (auth ? auth.allowedRemoteText || auth.allowedRemoteImage : false),
      );
      if (effectiveAllowRemote && !allowRemoteForAnalysis) {
        privacyRemoteBlockReason = auth?.reason;
      }
    } else if (!s.lastFrameAt && !s.ocrText && !s.previewBase64) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Aucune capture d’écran ni texte OCR n’est disponible. Démarrez Screen Vision ou capturez d’abord un écran.',
      };
    } else {
      const cachedAuth = s.lastPrivacyAudit?.transmissionAuth;
      if (s.lastPrivacyAudit && !s.lastPrivacyAudit.actionAllowed) {
        s.previewBase64 = null;
        return {
          ok: true,
          statusCode: 200,
          blocked: true,
          state: this.getPublicState(sessionId),
        };
      }
      if (cachedAuth) {
        if (!cachedAuth.allowedRemoteImage) {
          imageBase64 = null;
        }
        allowRemoteForAnalysis = Boolean(
          effectiveAllowRemote && (cachedAuth.allowedRemoteText || cachedAuth.allowedRemoteImage),
        );
        if (effectiveAllowRemote && !allowRemoteForAnalysis) {
          privacyRemoteBlockReason = cachedAuth.reason;
        }
      }
    }

    const analysis = await this.runAnalysisInternal(
      s,
      query,
      imageBase64,
      mimeType,
      allowRemoteForAnalysis,
      input.previousContext,
      privacyRemoteBlockReason,
    );
    return {
      ok: true,
      statusCode: 200,
      blocked: false,
      analysis,
      state: this.getPublicState(sessionId),
    };
  }

  private async runAnalysisInternal(
    s: InternalScreenVisionSession,
    query: string,
    imageBase64: string | null,
    mimeType: string,
    allowRemoteAi: boolean,
    externalPreviousContext?: string,
    privacyRemoteBlockReason?: string,
    isPassiveObservation = false,
  ): Promise<ScreenVisionAnalysisRecord> {
    const start = Date.now();
    const prevStatus = s.status;
    if (s.consentGranted && s.status === 'active') {
      s.status = 'analyzing';
    }

    const maskedCategories = Array.from(
      new Set((s.lastPrivacyAudit?.violations || []).filter((v) => v.severity === 'mask').map((v) => v.code)),
    );

    const historySummary = s.history
      .slice(0, 3)
      .map((h) => `[${h.appTitle || h.packageName}] ${h.spokenSummary}`)
      .join('\n');
    const previousContext = [
      s.lastVisualDeltaSummary ? `Progression visuelle : ${s.lastVisualDeltaSummary}` : '',
      externalPreviousContext || historySummary,
    ]
      .filter(Boolean)
      .join('\n');

    const localBaseline = this.buildLocalAnalysisRecord(
      s,
      query,
      Boolean(imageBase64),
      maskedCategories,
      undefined,
      Date.now() - start,
    );

    const ocrLinesCount = s.ocrText ? s.ocrText.split(/\r?\n/).filter((l) => l.trim()).length : 0;
    const hasRichLocalContext = ocrLinesCount >= 4 && s.uiHierarchy.length >= 2;
    const localSufficientForPassive =
      isPassiveObservation &&
      hasRichLocalContext &&
      localBaseline.detectedCategory !== 'error' &&
      localBaseline.detectedCategory !== 'general';

    let record: ScreenVisionAnalysisRecord | null = null;
    let remoteAiError: string | undefined;

    if (allowRemoteAi && localSufficientForPassive) {
      remoteAiError = 'Traitement local suffisant (éléments UI et texte complets ; envoi distant évité).';
    } else if (allowRemoteAi) {
      try {
        const systemPrompt = [
          'Tu es ASSISTANTE, le module de compréhension visuelle Screen Vision.',
          'RÈGLES STRICTES D’HONNÊTETÉ :',
          '1. Distingue toujours les FAITS RÉELLEMENT OBSERVÉS à l’écran (image/OCR/nœuds UI) des HYPOTHÈSES.',
          '2. N’INVENTE JAMAIS un texte, bouton, pourcentage de batterie, notification, ou erreur absent des données fournies.',
          '3. Si les informations visuelles ou textuelles sont insuffisantes, indique-le explicitement sans spéculer.',
          '4. Lorsque l’utilisateur demande où cliquer, cite les libellés exacts et leur emplacement spatial fourni.',
          '5. Lorsque l’utilisateur demande comment résoudre une erreur, cite le message exact puis propose des étapes adaptées.',
          '6. N’exécute et ne recommande jamais d’exécuter automatiquement un paiement, un envoi de message, ou une suppression : marque "sensitive": true sur toute action à risque.',
          '7. Réponds UNIQUEMENT en JSON valide correspondant exactement au schéma suivant :',
          '{',
          '  "observedFacts": ["fait vérifiable 1", "fait vérifiable 2"],',
          '  "hypotheses": ["hypothèse prudente si utile"],',
          '  "explanation": "explication claire et concise en français",',
          '  "spokenSummary": "résumé oral naturel en 1 à 2 phrases",',
          '  "detectedCategory": "general|conversation|web|error|settings|form",',
          '  "suggestedActions": [{"label": "libellé", "actionType": "click|scroll|back|open_app|select_option|fill_field|navigate", "target": "cible optionnelle", "sensitive": false}]',
          '}',
        ].join('\n');

        const compactNodes = s.uiHierarchy
          .slice(0, 35)
          .map((n) => {
            const label = n.isPassword ? '[MASQUÉ]' : n.text || n.contentDescription || n.resourceId || n.className || n.id;
            const loc = describeUiNodeLocation(n.bounds, s.width, s.height);
            const flags = [
              n.isClickable ? 'cliquable' : '',
              n.isEditable ? 'modifiable' : '',
              n.isScrollable ? 'défilable' : '',
              n.isCheckable ? (n.isChecked ? 'interrupteur:activé' : 'interrupteur:désactivé') : '',
              loc || '',
            ]
              .filter(Boolean)
              .join(', ');
            return `- ${label}${flags ? ` (${flags})` : ''}`;
          })
          .join('\n');

        const intent = classifyVisualQuestionIntent(query);
        const shouldAttachImage =
          Boolean(imageBase64) &&
          (!hasRichLocalContext ||
            localBaseline.detectedCategory === 'web' ||
            localBaseline.detectedCategory === 'error' ||
            intent === 'describe_screen' ||
            !isPassiveObservation);

        const userPrompt = [
          `Question utilisateur : ${query} (intention détectée : ${intent})`,
          `Mode : ${s.config.mode}`,
          `Application active : ${s.activeAppTitle || 'Inconnue'} (${s.activePackage || 'n/a'})`,
          s.width && s.height ? `Résolution / orientation : ${s.width}x${s.height} (${s.orientation})` : '',
          `Texte OCR / Accessibilité :\n${s.ocrText || '(aucun texte fourni)'}`,
          compactNodes ? `Éléments d’interface détectés :\n${compactNodes}` : '',
          previousContext ? `Contexte visuel et changements :\n${previousContext}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const messages: any[] = [
          {
            role: 'user',
            content: userPrompt,
            ...(shouldAttachImage && imageBase64 ? { images: [{ mimeType, data: imageBase64 }] } : {}),
          },
        ];

        let rawOutput = '';
        const routerResult = await JarvisAiRouter.executeStream({
          messages,
          systemPrompt,
          timeoutMs: 25_000,
          onChunk: (chunk: string) => {
            rawOutput += chunk;
          },
        });

        const parsed = this.parseStructuredAiResponse(rawOutput);
        if (parsed) {
          record = {
            id: `anl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            timestamp: Date.now(),
            mode: s.config.mode,
            packageName: s.activePackage || 'display.active',
            appTitle: s.activeAppTitle || s.activePackage || 'Écran actif',
            query,
            observedFacts: parsed.observedFacts,
            hypotheses: parsed.hypotheses,
            explanation: screenPrivacyManager.sanitizeScreenText(parsed.explanation),
            spokenSummary: screenPrivacyManager.sanitizeScreenText(parsed.spokenSummary),
            detectedCategory: parsed.detectedCategory,
            analysisSource: 'remote_ai',
            providerUsed: routerResult.providerUsed,
            modelUsed: routerResult.modelUsed,
            ocrEngineUsed: s.ocrEngineUsed,
            suggestedActions: parsed.suggestedActions,
            privacyViolationsCount: s.lastPrivacyAudit?.violations.length || 0,
            maskedCategories,
            executionTimeMs: Date.now() - start,
          };
        } else {
          remoteAiError = 'La réponse IA distante n’a pas pu être structurée ; bascule sur le relevé local.';
        }
      } catch (err: any) {
        remoteAiError = err?.message
          ? `IA distante indisponible : ${String(err.message).slice(0, 180)}`
          : 'IA distante indisponible ou non configurée côté serveur.';
      }
    } else {
      remoteAiError =
        privacyRemoteBlockReason ||
        'Analyse IA distante désactivée (mode local uniquement). Activez l’autorisation explicite pour solliciter le serveur IA.';
    }

    const finalRecord: ScreenVisionAnalysisRecord = record ?? {
      ...localBaseline,
      remoteAiError,
      executionTimeMs: Date.now() - start,
    };

    if (!record && remoteAiError && !finalRecord.explanation.includes(remoteAiError)) {
      finalRecord.explanation = `${finalRecord.explanation} ${remoteAiError}`;
    }

    s.latestAnalysis = finalRecord;
    s.history = [finalRecord, ...s.history].slice(0, MAX_HISTORY_PER_SESSION);
    if (s.status === 'analyzing') {
      s.status = prevStatus === 'paused' ? 'paused' : 'active';
    }
    return finalRecord;
  }

  private parseStructuredAiResponse(raw: string): {
    observedFacts: string[];
    hypotheses: string[];
    explanation: string;
    spokenSummary: string;
    detectedCategory: ScreenVisionAnalysisRecord['detectedCategory'];
    suggestedActions: SuggestedScreenAction[];
  } | null {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    const jsonStart = cleaned.indexOf('{');
    const jsonEnd = cleaned.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
      if (!cleaned) return null;
      return {
        observedFacts: ['Réponse textuelle renvoyée par le modèle distant.'],
        hypotheses: [],
        explanation: cleaned.slice(0, 2000),
        spokenSummary: cleaned.split(/[.!?]/)[0]?.trim().slice(0, 220) || cleaned.slice(0, 200),
        detectedCategory: 'general',
        suggestedActions: [],
      };
    }

    try {
      const obj = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));
      const allowedCats = new Set(['general', 'conversation', 'web', 'error', 'settings', 'form']);
      const observedFacts = Array.isArray(obj.observedFacts)
        ? obj.observedFacts.map((x: unknown) => screenPrivacyManager.sanitizeScreenText(String(x))).filter(Boolean).slice(0, 8)
        : [];
      const hypotheses = Array.isArray(obj.hypotheses)
        ? obj.hypotheses.map((x: unknown) => screenPrivacyManager.sanitizeScreenText(String(x))).filter(Boolean).slice(0, 6)
        : [];
      const suggestedActions: SuggestedScreenAction[] = Array.isArray(obj.suggestedActions)
        ? obj.suggestedActions
            .slice(0, 5)
            .map((a: any) => {
              const actionType: ScreenInteractionType = ALLOWED_INTERACTIONS.has(a?.actionType) ? a.actionType : 'click';
              const target = typeof a?.target === 'string' ? a.target.slice(0, 120) : undefined;
              const check = screenPrivacyManager.classifySensitiveScreenAction({ actionType, target });
              return {
                label: String(a?.label || target || actionType).slice(0, 80),
                actionType,
                target,
                sensitive: Boolean(a?.sensitive) || check.sensitive,
              };
            })
        : [];

      return {
        observedFacts: observedFacts.length > 0 ? observedFacts : ['Aucun fait distinct listé par le modèle.'],
        hypotheses,
        explanation: String(obj.explanation || '').slice(0, 2500) || observedFacts.join(' '),
        spokenSummary: String(obj.spokenSummary || obj.explanation || '').slice(0, 320),
        detectedCategory: allowedCats.has(obj.detectedCategory) ? obj.detectedCategory : 'general',
        suggestedActions,
      };
    } catch {
      return null;
    }
  }

  private buildLocalAnalysisRecord(
    s: InternalScreenVisionSession,
    query: string,
    hasImage: boolean,
    maskedCategories: string[],
    remoteAiError: string | undefined,
    executionTimeMs: number,
  ): ScreenVisionAnalysisRecord {
    const cleanTitle = resolveKnownAppLabel(s.activePackage, s.activeAppTitle);
    const intent = classifyVisualQuestionIntent(query);
    const lines = Array.from(
      new Set(
        s.ocrText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      ),
    );

    const errorLines = lines.filter((l) => ERROR_KEYWORDS.some((kw) => l.toLowerCase().includes(kw))).slice(0, 4);

    const isMenuNode = (n: ScreenNode) => {
      const hint = `${n.className || ''} ${n.resourceId || ''} ${n.contentDescription || ''}`.toLowerCase();
      return ['menu', 'tab', 'navigation', 'toolbar', 'drawer', 'bottomnav', 'overflow'].some((k) => hint.includes(k));
    };

    const nodeLabel = (n: ScreenNode) =>
      n.isPassword ? '[MASQUÉ]' : n.text || n.contentDescription || n.resourceId || '';

    const menus = s.uiHierarchy
      .filter((n) => !n.isPassword && isMenuNode(n) && Boolean(nodeLabel(n)))
      .slice(0, 5)
      .map((n) => ({
        label: nodeLabel(n),
        loc: describeUiNodeLocation(n.bounds, s.width, s.height),
      }));

    const toggles = s.uiHierarchy
      .filter((n) => !n.isPassword && n.isCheckable && Boolean(nodeLabel(n)))
      .slice(0, 6)
      .map((n) => ({
        label: nodeLabel(n),
        checked: Boolean(n.isChecked),
        loc: describeUiNodeLocation(n.bounds, s.width, s.height),
      }));

    const buttons = s.uiHierarchy
      .filter((n) => n.isClickable && !n.isEditable && !n.isCheckable && !n.isPassword && !isMenuNode(n) && Boolean(nodeLabel(n)))
      .slice(0, 8)
      .map((n) => ({
        label: nodeLabel(n),
        loc: describeUiNodeLocation(n.bounds, s.width, s.height),
      }));

    const editable = Array.from(
      new Set(
        s.uiHierarchy
          .filter((n) => n.isEditable)
          .map((n) => (n.isPassword ? '[MASQUÉ]' : n.text || n.contentDescription || n.resourceId || 'champ texte'))
          .filter(Boolean),
      ),
    ).slice(0, 6);

    const fmtLoc = (label: string, loc: string | null) => (loc ? `« ${label} » (${loc})` : `« ${label} »`);
    const isLowText = lines.length === 0 && s.uiHierarchy.length === 0;

    const observedFacts: string[] = [
      `Surface observée : ${cleanTitle}${s.activePackage ? ` (${s.activePackage})` : ''}${s.width && s.height ? ` · ${s.width}×${s.height} (${s.orientation})` : ''}.`,
    ];
    if (hasImage) {
      observedFacts.push('Image capturée présente en mémoire volatile (non enregistrée sur disque).');
    }
    if (lines.length > 0) {
      observedFacts.push(`Texte visible extrait (${lines.length} ligne(s)) : ${lines.slice(0, 6).join(' · ').slice(0, 380)}`);
    } else {
      observedFacts.push('Aucun texte OCR ou nœud d’accessibilité extrait pour cette image.');
    }
    if (errorLines.length > 0) {
      observedFacts.push(`Message(s) d’erreur observé(s) : « ${errorLines.join(' / ').slice(0, 240)} ».`);
    }
    if (menus.length > 0) {
      observedFacts.push(`Menus / onglets repérés : ${menus.map((m) => fmtLoc(m.label, m.loc)).join(', ')}.`);
    }
    if (buttons.length > 0) {
      observedFacts.push(`Boutons cliquables repérés : ${buttons.map((b) => fmtLoc(b.label, b.loc)).join(', ')}.`);
    }
    if (toggles.length > 0) {
      observedFacts.push(
        `Interrupteurs / options : ${toggles.map((t) => `${fmtLoc(t.label, t.loc)} [${t.checked ? 'activé' : 'désactivé'}]`).join(', ')}.`,
      );
    }
    if (editable.length > 0) {
      observedFacts.push(`Champs éditables repérés : ${editable.join(', ')}.`);
    }
    if (s.lastVisualDeltaSummary) {
      observedFacts.push(`Évolution récente : ${s.lastVisualDeltaSummary}`);
    }

    const lower = `${s.activePackage} ${cleanTitle} ${s.ocrText}`.toLowerCase();
    let detectedCategory: ScreenVisionAnalysisRecord['detectedCategory'] = 'general';
    if (s.activePackage.startsWith('com.android.settings') || lower.includes('paramètres') || toggles.length >= 2) {
      detectedCategory = 'settings';
    } else if (errorLines.length > 0) {
      detectedCategory = 'error';
    } else if (editable.length >= 2) {
      detectedCategory = 'form';
    } else if (['http://', 'https://', 'www.', 'chrome', 'firefox', 'edge', 'browser'].some((k) => lower.includes(k))) {
      detectedCategory = 'web';
    } else if (['whatsapp', 'telegram', 'messages', 'messenger', 'signal'].some((k) => lower.includes(k))) {
      detectedCategory = 'conversation';
    }

    const diagnoseErrorSteps = (): string => {
      const joined = errorLines.join(' ').toLowerCase();
      if (['réseau', 'network', 'internet', 'hors ligne', 'timeout', 'connexion'].some((k) => joined.includes(k))) {
        return 'Le message évoque un problème de connexion : vérifiez le Wi-Fi ou les données mobiles puis réessayez.';
      }
      if (['permission', 'refusé', 'denied', 'accès', 'autorisation'].some((k) => joined.includes(k))) {
        return 'Le message indique un refus d’autorisation : contrôlez les permissions de l’application dans les paramètres Android.';
      }
      if (['401', '403', 'session', 'expiré', 'token'].some((k) => joined.includes(k))) {
        return 'La session ou authentification semble expirée : reconnectez-vous manuellement si besoin.';
      }
      if (['500', '502', '503', 'serveur', 'indisponible'].some((k) => joined.includes(k))) {
        return 'Le serveur distant paraît temporairement indisponible ; patientez puis relancez l’opération.';
      }
      return 'Un message d’erreur figure dans le texte extrait ; vérifiez son libellé exact ou autorisez l’IA distante pour approfondir.';
    };

    const hypotheses: string[] = [];
    if (isLowText) {
      hypotheses.push(
        hasImage
          ? 'Informations textuelles insuffisantes localement (image sans texte/nœuds UI) ; autorisez l’IA distante multimodale pour interpréter le visuel.'
          : 'Aucun texte ni nœud UI disponible pour formuler une hypothèse fiable.',
      );
    } else if (detectedCategory === 'error') {
      hypotheses.push(diagnoseErrorSteps());
    } else if (detectedCategory === 'form') {
      hypotheses.push(`Cette vue ressemble à un formulaire (${editable.length} champ(s) modifiable(s)).`);
    } else if (detectedCategory === 'settings') {
      hypotheses.push(`Vous consultez un écran de réglages (${toggles.length} option(s) détectée(s)).`);
    } else if (detectedCategory === 'conversation') {
      hypotheses.push('Cette vue correspond probablement à une messagerie.');
    } else if (detectedCategory === 'web') {
      hypotheses.push('Cette vue correspond à une page web.');
    }

    const clickCandidates = [...buttons, ...menus];
    const suggestedActions: SuggestedScreenAction[] = clickCandidates.slice(0, 4).map((c) => {
      const check = screenPrivacyManager.classifySensitiveScreenAction({ actionType: 'click', target: c.label });
      return {
        label: c.loc ? `Appuyer sur « ${c.label} » (${c.loc})` : `Cliquer sur « ${c.label} »`,
        actionType: 'click',
        target: c.label,
        sensitive: check.sensitive,
      };
    });

    let explanation = '';
    if (isLowText) {
      explanation = `Sur « ${cleanTitle} », les informations visibles sont insuffisantes localement (aucun texte OCR ni élément UI) pour affirmer le contenu sans l’inventer.`;
    } else if (intent === 'error_diagnosis') {
      explanation =
        errorLines.length > 0
          ? `Erreur visible sur « ${cleanTitle} » : « ${errorLines.join(' / ').slice(0, 240)} ». ${diagnoseErrorSteps()}`
          : `Aucun message d’erreur explicite n’est détecté sur « ${cleanTitle} ».`;
    } else if (intent === 'where_to_click') {
      explanation =
        clickCandidates.length > 0
          ? `Éléments cliquables visibles sur « ${cleanTitle} » : ${clickCandidates.slice(0, 5).map((c) => fmtLoc(c.label, c.loc)).join(', ')}.`
          : `Aucun bouton cliquable avec coordonnées n’a été remonté sur « ${cleanTitle} ».`;
    } else if (intent === 'settings_guidance') {
      explanation = `Paramètres affichés dans « ${cleanTitle} »${toggles.length > 0 ? ` : ${toggles.slice(0, 4).map((t) => `${fmtLoc(t.label, t.loc)} (${t.checked ? 'activé' : 'désactivé'})`).join(', ')}.` : `. Textes : « ${lines.slice(0, 3).join(' / ').slice(0, 220)} ».`}`;
    } else if (intent === 'form_help') {
      explanation =
        editable.length > 0
          ? `Formulaire détecté sur « ${cleanTitle} » (${editable.length} champ(s) : ${editable.join(', ')}).${buttons.length > 0 ? ` Boutons : ${buttons.slice(0, 3).map((b) => fmtLoc(b.label, b.loc)).join(', ')}.` : ''}`
          : `Aucun champ de formulaire modifiable détecté sur « ${cleanTitle} ».`;
    } else if (intent === 'compare_changes') {
      explanation = s.lastVisualDeltaSummary || `Aucune comparaison précédente disponible sur « ${cleanTitle} ».`;
    } else {
      explanation = [
        `Relevé local effectué sur « ${cleanTitle} » (${detectedCategory}).`,
        lines.length > 0 ? `Textes réellement visibles : « ${lines.slice(0, 4).join(' / ').slice(0, 280)} ».` : '',
        buttons.length > 0 ? `Contrôles : ${buttons.slice(0, 3).map((b) => fmtLoc(b.label, b.loc)).join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }

    if (remoteAiError) {
      explanation = `${explanation} ${remoteAiError}`.trim();
    }

    const spokenSummary = isLowText
      ? `Sur ${cleanTitle}, il n’y a pas assez de texte lisible pour identifier l’écran.`
      : intent === 'error_diagnosis' && errorLines.length > 0
        ? `Erreur repérée sur ${cleanTitle} : ${errorLines[0].slice(0, 120)}.`
        : intent === 'where_to_click' && clickCandidates.length > 0
          ? `Sur ${cleanTitle}, vous pouvez notamment appuyer sur ${fmtLoc(clickCandidates[0].label, clickCandidates[0].loc)}.`
          : `Analyse locale sur ${cleanTitle} : ${lines.length} ligne(s) de texte détectée(s).`;

    return {
      id: `anl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: Date.now(),
      mode: s.config.mode,
      packageName: s.activePackage || 'display.active',
      appTitle: cleanTitle,
      query,
      observedFacts,
      hypotheses,
      explanation,
      spokenSummary,
      detectedCategory,
      analysisSource: 'local_only',
      providerUsed: 'local_extractor',
      modelUsed: null,
      ocrEngineUsed: s.ocrEngineUsed,
      remoteAiError,
      suggestedActions,
      privacyViolationsCount: s.lastPrivacyAudit?.violations.length || 0,
      maskedCategories,
      executionTimeMs,
    };
  }

  public requestScreenAction(
    sessionId: string,
    input: ScreenActionRequest,
  ):
    | { ok: false; statusCode: number; error: string; errorCode?: string; requiresConfirmation?: boolean; challenge?: ScreenActionConfirmationChallenge }
    | { ok: true; statusCode: number; command: ReturnType<typeof AndroidCommandBridge.enqueueCommand> } {
    this.gc();
    if (!input.actionType || !ALLOWED_INTERACTIONS.has(input.actionType)) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'INVALID_ACTION_TYPE',
        error: `Action d’écran invalide : ${String(input.actionType)}`,
      };
    }

    const s = this.getOrCreate(sessionId);
    const cleanTarget = typeof input.target === 'string' ? input.target.trim().slice(0, 140) : '';
    const cleanTextValue = typeof input.textValue === 'string' ? input.textValue : undefined;

    // 1. Validate required parameters and forbid unjustified approximate coordinates
    if (input.actionType === 'click') {
      const hasCoords = typeof input.x === 'number' && typeof input.y === 'number';
      if (!cleanTarget && !hasCoords) {
        return {
          ok: false,
          statusCode: 400,
          errorCode: 'MISSING_TARGET',
          error: 'Le clic nécessite une cible visible identifiée (libellé ou ID d’élément).',
        };
      }
      if (hasCoords) {
        if (!Number.isFinite(input.x) || !Number.isFinite(input.y) || (input.x as number) < 0 || (input.y as number) < 0) {
          return {
            ok: false,
            statusCode: 400,
            errorCode: 'INVALID_COORDINATES',
            error: 'Coordonnées tactiles invalides.',
          };
        }
        if (!cleanTarget && !input.coordinateJustification) {
          return {
            ok: false,
            statusCode: 400,
            errorCode: 'UNJUSTIFIED_COORDINATES',
            error: 'Clic par coordonnées approximatives refusé sans cible ou justification explicite de l’élément.',
          };
        }
      }
    } else if (input.actionType === 'open_app' || input.actionType === 'select_option') {
      if (!cleanTarget) {
        return {
          ok: false,
          statusCode: 400,
          errorCode: 'MISSING_TARGET',
          error: `L’action ${input.actionType} requiert une cible explicite.`,
        };
      }
    } else if (input.actionType === 'fill_field') {
      if (!cleanTextValue || !cleanTextValue.trim()) {
        return {
          ok: false,
          statusCode: 400,
          errorCode: 'MISSING_TEXT_VALUE',
          error: 'Le texte à saisir est requis pour remplir un champ.',
        };
      }
    }

    // 2. Enforce strict non-bypass of login, banking, permission, and security screens
    const protection = classifyProtectedScreenForAction({
      sessionStatus: s.status,
      packageName: s.activePackage,
      appTitle: s.activeAppTitle,
      ocrText: s.ocrText,
      uiHierarchy: s.uiHierarchy,
      actionType: input.actionType,
      target: cleanTarget || undefined,
      textValue: cleanTextValue,
    });
    if (protection.blocked) {
      return {
        ok: false,
        statusCode: 403,
        errorCode: 'SECURITY_SCREEN_PROTECTED',
        error: protection.reason || 'Action bloquée pour préserver la sécurité de cet écran.',
      };
    }

    // 3. Verify UI has not changed or expired since analysis
    const now = Date.now();
    if (typeof input.capturedAtMs === 'number' && input.capturedAtMs > 0 && now - input.capturedAtMs > ACTION_STALENESS_MAX_MS) {
      return {
        ok: false,
        statusCode: 409,
        errorCode: 'STALE_SCREEN_CONTEXT',
        error: 'La capture de référence est trop ancienne (> 45 s) ; actualisez l’écran avant d’agir.',
      };
    }
    const expectedPkg = typeof input.expectedPackage === 'string' ? input.expectedPackage.trim() : '';
    if (expectedPkg && s.activePackage && expectedPkg.toLowerCase() !== s.activePackage.toLowerCase()) {
      return {
        ok: false,
        statusCode: 409,
        errorCode: 'UI_CHANGED_BEFORE_ACTION',
        error: `L’application active a changé (${expectedPkg} → ${s.activePackage}) entre l’analyse et l’action.`,
      };
    }
    const expectedDigest = typeof input.expectedTextDigest === 'string' ? input.expectedTextDigest.trim() : '';
    if (expectedDigest && s.lastTextDigest && expectedDigest !== s.lastTextDigest) {
      return {
        ok: false,
        statusCode: 409,
        errorCode: 'UI_CHANGED_BEFORE_ACTION',
        error: 'Le contenu affiché à l’écran a changé depuis la dernière analyse ; action annulée par sécurité.',
      };
    }

    // 4. Verify target exists in active observed UI when hierarchy is available
    if (
      cleanTarget &&
      (input.actionType === 'click' || input.actionType === 'select_option' || input.actionType === 'fill_field') &&
      s.lastFrameAt &&
      s.uiHierarchy.length > 0
    ) {
      const targetLower = cleanTarget.toLowerCase();
      const matchedInTree = s.uiHierarchy.some((node) => {
        if (node.isPassword) return false;
        const fields = [node.text, node.contentDescription, node.resourceId, node.id]
          .filter(Boolean)
          .map((v) => String(v).toLowerCase());
        return fields.some((f) => f === targetLower || f.endsWith(`/${targetLower}`) || (targetLower.length >= 2 && f.includes(targetLower)));
      });
      const matchedInOcr = s.ocrText.toLowerCase().includes(targetLower);
      if (!matchedInTree && !matchedInOcr) {
        return {
          ok: false,
          statusCode: 409,
          errorCode: 'TARGET_NOT_FOUND',
          error: `Cible « ${cleanTarget} » introuvable dans l’interface actuellement observée.`,
        };
      }
    }

    // 5. Prevent unintended double-clicks / duplicate concurrent or rapid-fire commands
    const dedupeSignature =
      input.actionType === 'scroll' || input.actionType === 'navigate'
        ? undefined
        : `${input.actionType}:${cleanTarget.toLowerCase()}:${input.x ?? ''}:${input.y ?? ''}:${s.activePackage}`;
    if (dedupeSignature) {
      const dup = AndroidCommandBridge.findActiveOrRecentDuplicate(sessionId, dedupeSignature, DOUBLE_CLICK_COOLDOWN_MS, now);
      if (dup) {
        return {
          ok: false,
          statusCode: 409,
          errorCode: 'DOUBLE_ACTION_PREVENTED',
          error: 'Action identique déjà en cours ou exécutée récemment (protection anti-double clic).',
        };
      }
    }

    // 6. Sensitive action confirmation gate
    const sensitivity = screenPrivacyManager.classifySensitiveScreenAction({
      actionType: input.actionType,
      target: cleanTarget || undefined,
      textValue: cleanTextValue,
    });
    let confirmedSensitive = false;
    const effectiveExpectedPkg = expectedPkg || s.activePackage || undefined;
    const effectiveExpectedDigest = expectedDigest || s.lastTextDigest || undefined;

    if (sensitivity.sensitive) {
      if (input.confirmationToken) {
        const pending = this.pendingConfirmations.get(input.confirmationToken);
        if (!pending || pending.sessionId !== sessionId || pending.expiresAt <= now) {
          return {
            ok: false,
            statusCode: 403,
            errorCode: 'INVALID_CONFIRMATION_TOKEN',
            error: 'Jeton de confirmation invalide, expiré ou appartenant à une autre session.',
          };
        }
        if (pending.snapshotPackage && s.activePackage && pending.snapshotPackage.toLowerCase() !== s.activePackage.toLowerCase()) {
          this.pendingConfirmations.delete(input.confirmationToken);
          return {
            ok: false,
            statusCode: 409,
            errorCode: 'UI_CHANGED_BEFORE_ACTION',
            error: `L’écran a changé avant votre confirmation (${pending.snapshotPackage} → ${s.activePackage}).`,
          };
        }
        if (pending.snapshotTextDigest && s.lastTextDigest && pending.snapshotTextDigest !== s.lastTextDigest) {
          this.pendingConfirmations.delete(input.confirmationToken);
          return {
            ok: false,
            statusCode: 409,
            errorCode: 'UI_CHANGED_BEFORE_ACTION',
            error: 'Le contenu affiché a changé avant votre confirmation ; relancez une analyse.',
          };
        }
        this.pendingConfirmations.delete(input.confirmationToken);
        confirmedSensitive = true;
      } else {
        const token = `svconf_${crypto.randomBytes(12).toString('hex')}`;
        const expiresAt = now + CONFIRMATION_TTL_MS;
        const reason = sensitivity.reason || 'Action sensible nécessitant votre confirmation explicite.';
        this.pendingConfirmations.set(token, {
          token,
          sessionId,
          request: {
            actionType: input.actionType,
            target: cleanTarget || undefined,
            textValue: cleanTextValue,
            direction: input.direction,
            x: input.x,
            y: input.y,
            coordinateJustification: input.coordinateJustification,
            expectedPackage: effectiveExpectedPkg,
            expectedTextDigest: effectiveExpectedDigest,
            capturedAtMs: input.capturedAtMs ?? s.lastFrameAt ?? undefined,
            timeoutMs: input.timeoutMs,
          },
          snapshotPackage: s.activePackage,
          snapshotTextDigest: s.lastTextDigest,
          reason,
          expiresAt,
        });
        return {
          ok: false,
          statusCode: 403,
          errorCode: 'CONFIRMATION_REQUIRED',
          error: reason,
          requiresConfirmation: true,
          challenge: {
            confirmationToken: token,
            expiresAt,
            actionType: input.actionType,
            target: cleanTarget || undefined,
            expectedPackage: effectiveExpectedPkg,
            reason,
          },
        };
      }
    }

    // 7. Verify AccessibilityService is enabled before actions depending on it
    const activeDevices = AndroidCommandBridge.getActiveDevices(sessionId);
    if (
      activeDevices.length > 0 &&
      ACCESSIBILITY_DEPENDENT_ACTIONS.has(input.actionType) &&
      !activeDevices.some((d) => d.isAccessibilityActive)
    ) {
      return {
        ok: false,
        statusCode: 503,
        errorCode: 'ACCESSIBILITY_SERVICE_INACTIVE',
        error: 'Le service d’accessibilité Android doit être activé avant d’exécuter cette action.',
      };
    }

    // 8. Dispatch to paired Android bridge with timeout & capability enforcement
    const command = AndroidCommandBridge.enqueueCommand({
      sessionId,
      actionType: 'screen_interaction',
      requiresConfirmation: sensitivity.sensitive,
      requiredCapability: mapInteractionToCapability(input.actionType),
      timeoutMs: input.timeoutMs ?? 25_000,
      dedupeSignature,
      params: {
        interactionType: input.actionType,
        target: cleanTarget || undefined,
        textValue: cleanTextValue,
        direction: input.direction,
        x: input.x,
        y: input.y,
        coordinateJustification: input.coordinateJustification,
        expectedPackage: effectiveExpectedPkg,
        expectedTextDigest: effectiveExpectedDigest,
        capturedAtMs: input.capturedAtMs ?? s.lastFrameAt ?? undefined,
        userConfirmedSensitive: confirmedSensitive,
      },
    });

    if (command.status === 'unsupported') {
      return { ok: true, statusCode: 503, command };
    }
    return { ok: true, statusCode: 202, command };
  }

  public confirmPendingAction(
    sessionId: string,
    confirmationToken: string,
  ):
    | { ok: false; statusCode: number; error: string; errorCode?: string }
    | { ok: true; statusCode: number; command: ReturnType<typeof AndroidCommandBridge.enqueueCommand> } {
    this.gc();
    const pending = this.pendingConfirmations.get(confirmationToken);
    if (!pending || pending.sessionId !== sessionId || pending.expiresAt <= Date.now()) {
      return {
        ok: false,
        statusCode: 403,
        errorCode: 'INVALID_CONFIRMATION_TOKEN',
        error: 'Jeton de confirmation invalide ou expiré.',
      };
    }
    return this.requestScreenAction(sessionId, {
      ...pending.request,
      confirmationToken,
    });
  }
}

export const screenVisionService = new ScreenVisionService();
