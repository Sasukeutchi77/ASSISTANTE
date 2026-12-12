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
import { screenPrivacyManager } from '../android/screen/screen-privacy-manager.js';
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

interface PendingConfirmation {
  token: string;
  sessionId: string;
  request: Omit<ScreenActionRequest, 'confirmationToken'>;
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
  latestAnalysis: ScreenVisionAnalysisRecord | null;
  smartEvents: SmartVisionEvent[];
  history: ScreenVisionAnalysisRecord[];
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

    const canExposePreview =
      s.consentGranted &&
      s.config.showPreview &&
      (s.status === 'active' || s.status === 'analyzing' || s.status === 'paused') &&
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
    // Purge all temporary frame buffers immediately
    s.previewBase64 = null;
    s.lastLumaGrid = null;
    s.lastImageHash = '';
    s.lastPrivacyBlockReason = null;
    s.lastError = null;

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
    const width = typeof frame.width === 'number' && frame.width > 0 ? Math.round(frame.width) : 0;
    const height = typeof frame.height === 'number' && frame.height > 0 ? Math.round(frame.height) : 0;
    const orientation: ScreenVisionOrientation =
      frame.orientation === 'landscape' || (width > 0 && height > 0 && width > height) ? 'landscape' : 'portrait';
    const lumaGrid =
      Array.isArray(frame.lumaGrid) && frame.lumaGrid.length > 0 && frame.lumaGrid.length <= 1024
        ? frame.lumaGrid.map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))))
        : null;

    // 1. Privacy audit BEFORE retaining any frame or text
    const audit = await screenPrivacyManager.auditScreenCapture({
      activePackage: packageName,
      activeAppTitle: appTitle,
      screenText: rawOcr,
      uiHierarchy: rawNodes,
      rawBase64: extractedBase64 || undefined,
      isFlagSecureWindow: Boolean(frame.isFlagSecure),
      isIncognitoTab: Boolean(frame.isIncognito),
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

    // Update volatile rolling state
    s.activePackage = packageName || s.activePackage || 'display.active';
    s.activeAppTitle = appTitle || packageName || s.activeAppTitle || 'Écran partagé';
    s.width = width || s.width;
    s.height = height || s.height;
    s.orientation = orientation;
    s.lastDiffRatio = change.diffRatio;
    s.lastLumaGrid = lumaGrid;
    s.lastTextDigest = textDigest;
    s.lastImageHash = imageHash;
    s.ocrText = sanitizedText;
    s.ocrEngineUsed = frame.ocrEngineUsed || (sanitizedText ? 'client_ocr_or_accessibility' : 'visual_only');
    s.uiHierarchy = sanitizedNodes;
    s.previewBase64 = s.config.showPreview ? audit.sanitizedBase64 || null : null;
    s.previewMimeType = mimeType;
    s.lastFrameAt = Date.now();
    s.framesProcessed++;
    s.lastPrivacyBlockReason = null;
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
      analysis = await this.runAnalysisInternal(s, effectiveQuery, audit.sanitizedBase64 || null, mimeType, s.config.allowRemoteAi);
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

    if (input.frame) {
      let parsed: { base64: string | null; mimeType: string };
      try {
        parsed = stripImageDataUrl(input.frame.imageBase64, input.frame.mimeType || 'image/jpeg');
      } catch {
        return { ok: false, statusCode: 413, error: 'Image trop volumineuse (max 2 Mo).' };
      }

      const audit = await screenPrivacyManager.auditScreenCapture({
        activePackage: input.frame.packageName,
        activeAppTitle: input.frame.appTitle,
        screenText: input.frame.ocrText,
        uiHierarchy: input.frame.uiHierarchy,
        rawBase64: parsed.base64 || undefined,
        isFlagSecureWindow: Boolean(input.frame.isFlagSecure),
        isIncognitoTab: Boolean(input.frame.isIncognito),
      });
      s.lastPrivacyAudit = audit;

      if (!audit.actionAllowed) {
        s.previewBase64 = null;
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

      s.activePackage = input.frame.packageName || s.activePackage || 'display.active';
      s.activeAppTitle = input.frame.appTitle || input.frame.packageName || s.activeAppTitle || 'Écran actif';
      s.ocrText = screenPrivacyManager.sanitizeScreenText(input.frame.ocrText || '');
      s.ocrEngineUsed = input.frame.ocrEngineUsed || (s.ocrText ? 'client_ocr_or_accessibility' : 'visual_only');
      s.uiHierarchy = screenPrivacyManager.sanitizeUiHierarchy(input.frame.uiHierarchy || []);
      imageBase64 = audit.sanitizedBase64 || null;
      mimeType = parsed.mimeType;
      if (s.consentGranted && s.config.showPreview) {
        s.previewBase64 = imageBase64;
        s.previewMimeType = mimeType;
      }
      s.lastFrameAt = Date.now();
    } else if (!s.lastFrameAt && !s.ocrText && !s.previewBase64) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Aucune capture d’écran ni texte OCR n’est disponible. Démarrez Screen Vision ou capturez d’abord un écran.',
      };
    }

    const analysis = await this.runAnalysisInternal(s, query, imageBase64, mimeType, effectiveAllowRemote, input.previousContext);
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
  ): Promise<ScreenVisionAnalysisRecord> {
    const start = Date.now();
    const prevStatus = s.status;
    if (s.consentGranted && s.status === 'active') {
      s.status = 'analyzing';
    }

    const maskedCategories = Array.from(
      new Set((s.lastPrivacyAudit?.violations || []).filter((v) => v.severity === 'mask').map((v) => v.code)),
    );

    const previousContext =
      externalPreviousContext ||
      s.history
        .slice(0, 3)
        .map((h) => `[${h.appTitle || h.packageName}] ${h.spokenSummary}`)
        .join('\n');

    let record: ScreenVisionAnalysisRecord | null = null;
    let remoteAiError: string | undefined;

    if (allowRemoteAi) {
      try {
        const systemPrompt = [
          'Tu es ASSISTANTE, le module Screen Vision.',
          'RÈGLES STRICTES D’HONNÊTETÉ :',
          '1. Distingue toujours les FAITS RÉELLEMENT OBSERVÉS à l’écran (image/OCR/nœuds UI) des HYPOTHÈSES.',
          '2. N’INVENTE JAMAIS un texte, bouton, pourcentage de batterie, notification, ou erreur absent des données fournies.',
          '3. Si l’image ou le texte ne permet pas de répondre, dis-le explicitement dans "explanation".',
          '4. N’exécute et ne recommande jamais d’exécuter automatiquement un paiement, un envoi de message, ou une suppression : marque "sensitive": true sur toute action à risque.',
          '5. Réponds UNIQUEMENT en JSON valide correspondant exactement au schéma suivant :',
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
            const flags = [
              n.isClickable ? 'cliquable' : '',
              n.isEditable ? 'modifiable' : '',
              n.isScrollable ? 'défilable' : '',
            ]
              .filter(Boolean)
              .join(',');
            return `- ${label}${flags ? ` (${flags})` : ''}`;
          })
          .join('\n');

        const userPrompt = [
          `Question utilisateur : ${query}`,
          `Mode : ${s.config.mode}`,
          `Application active : ${s.activeAppTitle || 'Inconnue'} (${s.activePackage || 'n/a'})`,
          s.width && s.height ? `Résolution / orientation : ${s.width}x${s.height} (${s.orientation})` : '',
          `Texte OCR / Accessibilité :\n${s.ocrText || '(aucun texte fourni)'}`,
          compactNodes ? `Éléments d’interface détectés :\n${compactNodes}` : '',
          previousContext ? `Contexte visuel précédent :\n${previousContext}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const messages: any[] = [
          {
            role: 'user',
            content: userPrompt,
            ...(imageBase64 ? { images: [{ mimeType, data: imageBase64 }] } : {}),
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
      remoteAiError = 'Analyse IA distante désactivée (mode local uniquement). Activez l’autorisation explicite pour solliciter le serveur IA.';
    }

    if (!record) {
      record = this.buildLocalAnalysisRecord(s, query, Boolean(imageBase64), maskedCategories, remoteAiError, Date.now() - start);
    }

    s.latestAnalysis = record;
    s.history = [record, ...s.history].slice(0, MAX_HISTORY_PER_SESSION);
    if (s.status === 'analyzing') {
      s.status = prevStatus === 'paused' ? 'paused' : 'active';
    }
    return record;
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
    const cleanTitle = s.activeAppTitle || s.activePackage || 'Écran actif';
    const lines = s.ocrText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const clickable = Array.from(
      new Set(
        s.uiHierarchy
          .filter((n) => n.isClickable && !n.isPassword)
          .map((n) => n.text || n.contentDescription || n.resourceId || '')
          .filter(Boolean),
      ),
    ).slice(0, 6);
    const editable = Array.from(
      new Set(
        s.uiHierarchy
          .filter((n) => n.isEditable && !n.isPassword)
          .map((n) => n.text || n.contentDescription || n.resourceId || 'champ texte')
          .filter(Boolean),
      ),
    ).slice(0, 5);

    const observedFacts: string[] = [
      `Surface observée : ${cleanTitle}${s.activePackage ? ` (${s.activePackage})` : ''}${s.width && s.height ? ` · ${s.width}×${s.height} (${s.orientation})` : ''}.`,
    ];
    if (hasImage) {
      observedFacts.push('Image capturée présente en mémoire volatile (non enregistrée sur disque).');
    }
    if (lines.length > 0) {
      observedFacts.push(`Texte extrait (${lines.length} ligne(s)) : ${lines.slice(0, 5).join(' · ').slice(0, 360)}`);
    } else {
      observedFacts.push('Aucun texte OCR ou nœud d’accessibilité extrait pour cette image.');
    }
    if (clickable.length > 0) {
      observedFacts.push(`Éléments cliquables repérés : ${clickable.join(', ')}.`);
    }
    if (editable.length > 0) {
      observedFacts.push(`Champs éditables repérés : ${editable.join(', ')}.`);
    }

    const lower = `${s.activePackage} ${s.ocrText}`.toLowerCase();
    let detectedCategory: ScreenVisionAnalysisRecord['detectedCategory'] = 'general';
    if (s.activePackage.startsWith('com.android.settings') || lower.includes('paramètres')) {
      detectedCategory = 'settings';
    } else if (ERROR_KEYWORDS.some((kw) => lower.includes(kw))) {
      detectedCategory = 'error';
    } else if (editable.length >= 2) {
      detectedCategory = 'form';
    } else if (lower.includes('http') || lower.includes('chrome') || lower.includes('firefox') || lower.includes('browser')) {
      detectedCategory = 'web';
    } else if (lower.includes('whatsapp') || lower.includes('telegram') || lower.includes('messages') || lower.includes('messenger')) {
      detectedCategory = 'conversation';
    }

    const hypotheses: string[] = [];
    if (detectedCategory === 'error') {
      hypotheses.push('Un message d’erreur semble figurer dans le texte extrait ; seule la lecture distante multimodale ou votre vérification peut confirmer la cause exacte.');
    } else if (detectedCategory === 'form') {
      hypotheses.push(`Cette vue ressemble à un formulaire (${editable.length} champ(s) modifiable(s)).`);
    } else if (detectedCategory === 'settings') {
      hypotheses.push('Vous consultez probablement un écran de réglages.');
    } else if (hasImage && lines.length === 0) {
      hypotheses.push('L’image navigateur ne fournit pas d’arbre d’accessibilité natif ; autorisez l’IA distante pour décrire visuellement la capture.');
    }

    const suggestedActions: SuggestedScreenAction[] = clickable.slice(0, 3).map((label) => {
      const check = screenPrivacyManager.classifySensitiveScreenAction({ actionType: 'click', target: label });
      return {
        label: `Cliquer sur « ${label} »`,
        actionType: 'click',
        target: label,
        sensitive: check.sensitive,
      };
    });

    const explanationParts = [
      `Relevé local effectué sur « ${cleanTitle} ».`,
      lines.length > 0
        ? `Textes réellement visibles : « ${lines.slice(0, 3).join(' / ').slice(0, 280)} ».`
        : hasImage
          ? 'La capture d’écran est bien reçue en mémoire, sans texte OCR local attaché.'
          : 'Aucun texte n’a été transmis par l’appareil.',
    ];
    if (remoteAiError) {
      explanationParts.push(remoteAiError);
    }

    return {
      id: `anl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: Date.now(),
      mode: s.config.mode,
      packageName: s.activePackage || 'display.active',
      appTitle: cleanTitle,
      query,
      observedFacts,
      hypotheses,
      explanation: explanationParts.join(' '),
      spokenSummary:
        lines.length > 0
          ? `Analyse locale sur ${cleanTitle} : ${lines.length} ligne(s) de texte détectée(s).`
          : `Capture reçue sur ${cleanTitle} en mode local.`,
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
    | { ok: false; statusCode: number; error: string; requiresConfirmation?: boolean; challenge?: ScreenActionConfirmationChallenge }
    | { ok: true; statusCode: number; command: ReturnType<typeof AndroidCommandBridge.enqueueCommand> } {
    this.gc();
    if (!input.actionType || !ALLOWED_INTERACTIONS.has(input.actionType)) {
      return { ok: false, statusCode: 400, error: `Action d’écran invalide : ${String(input.actionType)}` };
    }

    const sensitivity = screenPrivacyManager.classifySensitiveScreenAction(input);
    let confirmedSensitive = false;

    if (sensitivity.sensitive) {
      if (input.confirmationToken) {
        const pending = this.pendingConfirmations.get(input.confirmationToken);
        if (!pending || pending.sessionId !== sessionId || pending.expiresAt <= Date.now()) {
          return {
            ok: false,
            statusCode: 403,
            error: 'Jeton de confirmation invalide, expiré ou appartenant à une autre session.',
          };
        }
        this.pendingConfirmations.delete(input.confirmationToken);
        confirmedSensitive = true;
      } else {
        const token = `svconf_${crypto.randomBytes(12).toString('hex')}`;
        const expiresAt = Date.now() + CONFIRMATION_TTL_MS;
        const reason = sensitivity.reason || 'Action sensible nécessitant votre confirmation explicite.';
        this.pendingConfirmations.set(token, {
          token,
          sessionId,
          request: {
            actionType: input.actionType,
            target: input.target,
            textValue: input.textValue,
            direction: input.direction,
            x: input.x,
            y: input.y,
          },
          reason,
          expiresAt,
        });
        return {
          ok: false,
          statusCode: 403,
          error: reason,
          requiresConfirmation: true,
          challenge: {
            confirmationToken: token,
            expiresAt,
            actionType: input.actionType,
            target: input.target,
            reason,
          },
        };
      }
    }

    const command = AndroidCommandBridge.enqueueCommand({
      sessionId,
      actionType: 'screen_interaction',
      requiresConfirmation: sensitivity.sensitive,
      params: {
        interactionType: input.actionType,
        target: input.target,
        textValue: input.textValue,
        direction: input.direction,
        x: input.x,
        y: input.y,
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
    | { ok: false; statusCode: number; error: string }
    | { ok: true; statusCode: number; command: ReturnType<typeof AndroidCommandBridge.enqueueCommand> } {
    this.gc();
    const pending = this.pendingConfirmations.get(confirmationToken);
    if (!pending || pending.sessionId !== sessionId || pending.expiresAt <= Date.now()) {
      return { ok: false, statusCode: 403, error: 'Jeton de confirmation invalide ou expiré.' };
    }
    return this.requestScreenAction(sessionId, {
      ...pending.request,
      confirmationToken,
    });
  }
}

export const screenVisionService = new ScreenVisionService();
