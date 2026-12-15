/**
 * REAL-TIME SCREEN VISION & SCREEN CONTEXT TYPES
 *
 * Defines data structures, operating modes (manual, continuous, smart),
 * privacy classifications, UI hierarchy snapshots, Smart Vision events,
 * gated screen interactions, and session state contracts.
 */

export type ScreenContextTask =
  | 'screen_explanation'      // "ASSISTANTE, explique-moi cet écran."
  | 'screen_guidance'          // "Que dois-je faire ici ?"
  | 'screen_error_diagnosis'   // "Pourquoi cette erreur apparaît ?"
  | 'screen_general';

export type ScreenCaptureTrigger =
  | 'voice_command'
  | 'ui_button'
  | 'shortcut'
  | 'assist_gesture'
  | 'continuous_interval'
  | 'smart_event'
  | 'simulation_test';

export type ScreenVisionMode = 'manual' | 'continuous' | 'smart';

export type ScreenVisionSource = 'android_bridge' | 'browser_display';

export type ScreenVisionSessionStatus =
  | 'idle'
  | 'awaiting_permission'
  | 'active'
  | 'paused'
  | 'analyzing'
  | 'blocked_privacy'
  | 'error';

export type ScreenVisionOrientation = 'portrait' | 'landscape';

export type SmartVisionEventType =
  | 'app_changed'
  | 'error_detected'
  | 'page_changed'
  | 'form_opened'
  | 'settings_opened'
  | 'ui_difficulty';

export type ScreenInteractionType =
  | 'click'
  | 'scroll'
  | 'back'
  | 'home'
  | 'recents'
  | 'open_app'
  | 'select_option'
  | 'fill_field'
  | 'navigate';

export interface ScreenNode {
  id: string;
  text?: string;
  className?: string;
  resourceId?: string;
  contentDescription?: string;
  isPassword?: boolean;
  isClickable?: boolean;
  isEditable?: boolean;
  isScrollable?: boolean;
  isCheckable?: boolean;
  isChecked?: boolean;
  bounds?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  };
}

export type SensitiveCategory =
  | 'flag_secure'
  | 'banking_app'
  | 'password_field'
  | 'credit_card'
  | 'iban'
  | 'otp_code'
  | 'api_secret'
  | 'pii_sensitive'
  | 'unknown_active_app'
  | 'unlocalized_sensitive';

export interface OcrTextBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface OcrTextRegion {
  text: string;
  bounds: OcrTextBounds;
  source?: 'ocr_line' | 'ocr_element' | 'ocr_block';
}

export interface SensitiveRegionMatch {
  category: SensitiveCategory;
  label?: string;
  bounds?: OcrTextBounds | null;
  confidence: number;
  source: 'accessibility_node' | 'ocr_line' | 'ocr_element' | 'ocr_block';
}

export interface ScreenTransmissionAuthorization {
  allowedRemoteImage: boolean;
  allowedRemoteText: boolean;
  allowedPreview: boolean;
  allowedLocalAnalysis: boolean;
  riskLevel: string;
  reason?: string;
}

export interface ScreenPrivacyViolation {
  code:
    | 'FLAG_SECURE_VIOLATION'
    | 'BANKING_APP_PROTECTED'
    | 'PASSWORD_FIELD_DETECTED'
    | 'CREDIT_CARD_DETECTED'
    | 'IBAN_DETECTED'
    | 'OTP_CODE_DETECTED'
    | 'API_SECRET_DETECTED'
    | 'PII_SENSITIVE_DETECTED'
    | 'UNKNOWN_APP_CAUTION'
    | 'UNLOCALIZED_SENSITIVE_BLOCKED'
    | 'UNVERIFIED_NON_PNG_SENSITIVE_BLOCKED'
    | 'SENSITIVE_KEYWORD_DETECTED';
  severity: 'block' | 'mask' | 'warning';
  description: string;
  target?: string;
}

export interface ScreenPrivacyAuditResult {
  passed: boolean;
  flagSecureViolation: boolean;
  passwordDetected: boolean;
  bankingAppDetected: boolean;
  otpDetected?: boolean;
  sensitiveKeywordsFound: string[];
  maskedRegionsCount: number;
  actionAllowed: boolean;
  rejectionReason?: string;
  violations: ScreenPrivacyViolation[];
  sanitizedBase64?: string;
  sanitizedMimeType?: string;
  detectedRegions?: SensitiveRegionMatch[];
  unlocalizedSensitive?: boolean;
  activeAppReliable?: boolean;
  pixelRedactionApplied?: boolean;
  transmissionAuth?: ScreenTransmissionAuthorization;
  localAuditOnly: boolean;
  auditTimestamp: number;
}

export interface ScreenContextSnapshot {
  id: string;
  timestamp: number;
  trigger: ScreenCaptureTrigger;
  activePackage: string;
  activeAppTitle: string;
  screenText: string;
  uiHierarchy: ScreenNode[];
  image?: {
    base64Data: string;
    mimeType: string;
    width?: number;
    height?: number;
    sizeBytes: number;
  };
  privacyAudit: ScreenPrivacyAuditResult;
  userExplicitConsent: boolean;
  isMockSample?: boolean;
}

export interface ScreenAnalysisResponse {
  success: boolean;
  query: string;
  task: ScreenContextTask;
  explanation: string;
  spokenSummary: string;
  observedFacts?: string[];
  hypotheses?: string[];
  suggestedActions: string[];
  analysisSource?: 'remote_ai' | 'local_only' | 'blocked_privacy';
  remoteAiError?: string;
  errorDiagnosis?: {
    errorMessage: string;
    rootCause: string;
    stepByStepSolution: string[];
  };
  uiGuidance?: {
    currentScreenName: string;
    targetAction: string;
    stepSequence: string[];
  };
  privacyAudit: ScreenPrivacyAuditResult;
  activePackage: string;
  activeAppTitle: string;
  telemetry: {
    executionTimeMs: number;
    providerUsed: string;
    modelUsed: string;
    isOneShot: boolean;
  };
}

export interface ScreenIndicatorState {
  isActive: boolean;
  status:
    | 'idle'
    | 'requesting_permission'
    | 'capturing'
    | 'active'
    | 'paused'
    | 'auditing_privacy'
    | 'analyzing'
    | 'blocked_privacy';
  mode?: ScreenVisionMode;
  source?: ScreenVisionSource;
  message: string;
  timestamp: number;
  trigger?: ScreenCaptureTrigger;
}

export interface ScreenVisionConfig {
  mode: ScreenVisionMode;
  source: ScreenVisionSource;
  intervalMs: number;
  changeThreshold: number;
  maxResolution: number;
  jpegQuality: number;
  /** Local-first default (false): must be explicitly enabled by the user before sending frames to remote AI. */
  allowRemoteAi: boolean;
  /** When true, keeps only the latest sanitized preview strictly in volatile RAM during the authorized session. */
  showPreview: boolean;
}

export interface ScreenVisionFrameInput {
  packageName?: string;
  appTitle?: string;
  ocrText?: string;
  ocrEngineUsed?: string;
  ocrRegions?: OcrTextRegion[];
  uiHierarchy?: ScreenNode[];
  imageBase64?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  displayWidth?: number;
  displayHeight?: number;
  orientation?: ScreenVisionOrientation;
  /** Compact 16x16 grayscale fingerprint (0..255 values) for low-cost change detection. */
  lumaGrid?: number[];
  isFlagSecure?: boolean;
  isIncognito?: boolean;
  isAccessibilityEnabled?: boolean;
  pixelRedactionApplied?: boolean;
  forceAnalyze?: boolean;
  query?: string;
}

export interface SmartVisionEvent {
  id: string;
  type: SmartVisionEventType;
  packageName: string;
  appTitle: string;
  title: string;
  suggestion: string;
  timestamp: number;
  /** Smart Vision alerts are strictly advisory and never auto-execute sensitive actions. */
  autoExecuted: false;
}

export interface SuggestedScreenAction {
  label: string;
  actionType: ScreenInteractionType;
  target?: string;
  direction?: 'up' | 'down' | 'left' | 'right';
  sensitive: boolean;
}

export interface ScreenVisionAnalysisRecord {
  id: string;
  timestamp: number;
  mode: ScreenVisionMode;
  packageName: string;
  appTitle: string;
  query: string;
  observedFacts: string[];
  hypotheses: string[];
  explanation: string;
  spokenSummary: string;
  detectedCategory: 'general' | 'conversation' | 'web' | 'error' | 'settings' | 'form' | 'protected';
  analysisSource: 'remote_ai' | 'local_only' | 'blocked_privacy';
  providerUsed: string;
  modelUsed: string | null;
  ocrEngineUsed: string;
  remoteAiError?: string;
  suggestedActions: SuggestedScreenAction[];
  privacyViolationsCount: number;
  maskedCategories: string[];
  executionTimeMs: number;
}

export interface ScreenActionRequest {
  actionType: ScreenInteractionType;
  target?: string;
  textValue?: string;
  direction?: 'up' | 'down' | 'left' | 'right';
  x?: number;
  y?: number;
  coordinateJustification?: 'verified_node_bounds' | 'user_explicit_coordinates';
  expectedPackage?: string;
  expectedTextDigest?: string;
  capturedAtMs?: number;
  timeoutMs?: number;
  confirmationToken?: string;
}

export interface ScreenActionConfirmationChallenge {
  confirmationToken: string;
  expiresAt: number;
  actionType: ScreenInteractionType;
  target?: string;
  expectedPackage?: string;
  reason: string;
}

export interface ScreenVisionPublicState {
  status: ScreenVisionSessionStatus;
  consentGranted: boolean;
  startedAt: number | null;
  pausedAt: number | null;
  lastFrameAt: number | null;
  config: ScreenVisionConfig;
  activePackage: string;
  activeAppTitle: string;
  width: number;
  height: number;
  orientation: ScreenVisionOrientation;
  lastDiffRatio: number;
  ocrText: string;
  ocrEngineUsed: string;
  uiHierarchy: ScreenNode[];
  /** Present ONLY in RAM while session is active/paused, authorized, privacy-safe, and showPreview is true. */
  previewDataUrl: string | null;
  framesReceived: number;
  framesProcessed: number;
  framesSkippedUnchanged: number;
  lastPrivacyAudit: ScreenPrivacyAuditResult | null;
  lastPrivacyBlockReason: string | null;
  lastError: string | null;
  latestAnalysis: ScreenVisionAnalysisRecord | null;
  smartEvents: SmartVisionEvent[];
  history: ScreenVisionAnalysisRecord[];
  recentActions: Array<{
    id: string;
    actionType: string;
    interactionType?: string;
    status: string;
    requiresConfirmation: boolean;
    requestedAt: number;
    completedAt?: number;
    errorCode?: string;
    errorMessage?: string;
  }>;
  connectedDevices: Array<{
    deviceId: string;
    deviceModel: string;
    androidVersion: string;
    isAccessibilityActive: boolean;
    capabilities: string[];
    lastHeartbeatAt: number;
  }>;
  permissions: {
    userSessionConsent: boolean;
    androidDevicePaired: boolean;
    androidAccessibilityActive: boolean;
    remoteAiAuthorized: boolean;
  };
}
