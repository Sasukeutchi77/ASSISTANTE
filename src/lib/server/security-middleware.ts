import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import {
  captureSessionSnapshot,
  loadPersistedSessionState,
  PersistenceWriteError,
  persistSessionStateSync,
  restoreSessionSnapshot,
} from './persistent-session-store.js';

export type AuthKind = 'api_key' | 'session_token' | 'dev_unauth_explicit';

export interface JarvisAuthContext {
  authenticated: boolean;
  kind: AuthKind;
  sessionId: string;
  keyFingerprint?: string;
}

export interface PendingAuthorizationRecord {
  token: string;
  actionType: 'factory_reset' | 'unlock_device' | 'hidden_setting_critical';
  title: string;
  prompt: string;
  targetDescription: string;
  severity: 'critical' | 'high' | 'medium';
  params: Record<string, any>;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

export interface ApprovalHistoryRecord {
  id: string;
  token: string;
  actionType: 'factory_reset' | 'unlock_device' | 'hidden_setting_critical';
  title: string;
  status: 'approved' | 'denied' | 'cancelled' | 'expired';
  detail: string;
  createdAt: number;
  expiresAt: number;
  resolvedAt: number;
}

export interface SessionScopedState {
  id: string;
  createdAt: number;
  lastAccessAt: number;
  userCustomName: string;
  userSecurityEnabled: boolean;
  securityCodeSalt: string;
  securityCodeHash: string;
  failedIdentityAttempts: number;
  identityLockoutUntil: number;
  deviceAdminState: {
    screenLocked: boolean;
    lastLockAt: number | null;
    lastUnlockAt: number | null;
    lastFactoryResetAt: number | null;
    factoryResetCount: number;
    airplaneMode: boolean;
    darkMode: boolean;
    nfc: boolean;
    hotspot: boolean;
    autoRotate: boolean;
    gps: boolean;
    batterySaver: boolean;
  };
  pendingAuthorizations: Map<string, PendingAuthorizationRecord>;
  approvalHistory?: ApprovalHistoryRecord[];
  criticalAuditLog: Array<{
    id: string;
    actionType: string;
    outcome: 'requested' | 'authorized' | 'executed' | 'denied' | 'cancelled' | 'expired' | 'dispatched' | 'failed' | 'unsupported';
    detail: string;
    timestamp: number;
  }>;
  hiddenSettingsOverrides: Record<string, boolean>;
  memories: Array<{
    id: string;
    category: string;
    content: string;
    source: string;
    importanceScore: number;
    isEncrypted: boolean;
    createdAt: number;
    updatedAt: number;
  }>;
  memorySystemEnabled: boolean;
}

declare global {
  namespace Express {
    interface Request {
      jarvisAuth?: JarvisAuthContext;
      jarvisSession?: SessionScopedState;
    }
  }
}

export function isProductionMode(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function isExplicitNonProdMode(): boolean {
  const env = (process.env.NODE_ENV || '').trim().toLowerCase();
  return env === 'development' || env === 'test';
}

export function isDevBrowserSessionEnabled(): boolean {
  return !isProductionMode() && process.env.OPENJARVIS_DEV_BROWSER_SESSION !== 'false';
}

/**
 * Unauthenticated dev bypass requires BOTH an explicit development/test NODE_ENV
 * AND OPENJARVIS_DEV_ALLOW_UNAUTH=true. Fails closed if NODE_ENV is unset, staging, or production.
 */
export function isExplicitDevUnauthEnabled(): boolean {
  return isExplicitNonProdMode() && process.env.OPENJARVIS_DEV_ALLOW_UNAUTH === 'true';
}

let runtimeDevMasterKey: string | null = null;
let runtimeSessionSecret: string | null = null;

/**
 * Returns the server-side Master API Key.
 * In production, OPENJARVIS_API_KEY (>= 16 chars) is mandatory; missing key returns null (fail-closed).
 * In explicit non-production development, falls back to a process-scoped 256-bit random key.
 */
export function getConfiguredMasterKey(): string | null {
  const envKey = process.env.OPENJARVIS_API_KEY?.trim();
  if (envKey && envKey.length >= 16) {
    return envKey;
  }
  if (isProductionMode()) {
    return null;
  }
  if (!runtimeDevMasterKey) {
    runtimeDevMasterKey = 'jarvis_dev_' + crypto.randomBytes(32).toString('hex');
  }
  return runtimeDevMasterKey;
}

function getSessionSigningSecret(): string {
  const explicitSecret = process.env.OPENJARVIS_SESSION_SECRET?.trim();
  if (explicitSecret && explicitSecret.length >= 16) {
    return explicitSecret;
  }
  const master = getConfiguredMasterKey();
  if (master) {
    return crypto.createHash('sha256').update(`jarvis-session-hmac:${master}`).digest('hex');
  }
  if (!runtimeSessionSecret) {
    runtimeSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return runtimeSessionSecret;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    const dummy = Buffer.alloc(bufB.length);
    crypto.timingSafeEqual(dummy, bufB);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getKeyFingerprint(rawKey: string): string {
  const token = rawKey.replace(/^Bearer\s+/i, '').trim();
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
}

const revokedTokenIds = new Map<string, number>(); // jti -> expiresAt
const revokedSessionIds = new Map<string, number>(); // sessionId -> expiresAt
const revokedKeyFingerprints = new Set<string>();

function isKeyFingerprintRevoked(fingerprint: string): boolean {
  if (revokedKeyFingerprints.has(fingerprint)) return true;
  const envRevoked = (process.env.OPENJARVIS_REVOKED_KEY_FINGERPRINTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return envRevoked.includes(fingerprint);
}

export function revokeApiKeyFingerprint(fingerprint: string): void {
  const clean = fingerprint.trim();
  if (clean) revokedKeyFingerprints.add(clean);
}

/**
 * Verifies an API key against server configuration in constant time.
 * NEVER authenticates a connection solely because OPENJARVIS_API_KEY is unset.
 */
export function verifyJarvisApiKey(providedKey: string | undefined | null): boolean {
  if (!providedKey || typeof providedKey !== 'string') return false;
  const token = providedKey.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;

  const master = getConfiguredMasterKey();
  if (!master) {
    // Fail-closed in production when OPENJARVIS_API_KEY is not configured
    return false;
  }
  if (!constantTimeEqual(token, master)) {
    return false;
  }
  if (isKeyFingerprintRevoked(getKeyFingerprint(token))) {
    return false;
  }
  return true;
}

// ============================================================================
// HMAC-Signed Ephemeral Session & Dev Browser Bootstrap Tokens (with Revocation)
// ============================================================================

interface TokenPayload {
  sid: string;
  jti?: string;
  kind: 'session' | 'dev_bootstrap';
  iat: number;
  exp: number;
  nonce?: string;
}

function signPayload(payload: TokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedToken(
  rawToken: string | undefined | null,
  expectedKind?: TokenPayload['kind'],
): { valid: boolean; expired?: boolean; revoked?: boolean; payload?: TokenPayload } {
  if (!rawToken || typeof rawToken !== 'string') {
    return { valid: false };
  }
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2) {
    return { valid: false };
  }
  const [encoded, sig] = parts;
  if (!encoded || !sig) {
    return { valid: false };
  }

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(encoded)
    .digest('base64url');

  if (!constantTimeEqual(sig, expectedSig)) {
    return { valid: false };
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded || typeof decoded.sid !== 'string' || typeof decoded.exp !== 'number') {
      return { valid: false };
    }
    if (expectedKind && decoded.kind !== expectedKind) {
      return { valid: false };
    }
    if (Date.now() > decoded.exp) {
      return { valid: false, expired: true };
    }
    const sidRevokeExp = revokedSessionIds.get(decoded.sid);
    if (sidRevokeExp && Date.now() <= sidRevokeExp) {
      return { valid: false, revoked: true };
    }
    if (decoded.jti) {
      const jtiRevokeExp = revokedTokenIds.get(decoded.jti);
      if (jtiRevokeExp && Date.now() <= jtiRevokeExp) {
        return { valid: false, revoked: true };
      }
    }
    return { valid: true, payload: decoded };
  } catch {
    return { valid: false };
  }
}

export function revokeSessionToken(
  rawToken: string | undefined | null,
  revokeEntireSession = false,
): { revoked: boolean; sessionId?: string; jti?: string } {
  const check = verifySignedToken(rawToken, 'session');
  if (!check.valid || !check.payload) {
    return { revoked: Boolean(check.revoked) };
  }
  const expiresAt = Math.max(Date.now() + 60_000, check.payload.exp);
  if (check.payload.jti) {
    revokedTokenIds.set(check.payload.jti, expiresAt);
  }
  if (revokeEntireSession) {
    revokedSessionIds.set(check.payload.sid, expiresAt);
    sessionStore.delete(check.payload.sid);
  }
  return {
    revoked: true,
    sessionId: check.payload.sid,
    jti: check.payload.jti,
  };
}

export function revokeSessionById(sessionId: string, ttlMs = 24 * 60 * 60 * 1000): void {
  if (!sessionId || typeof sessionId !== 'string') return;
  revokedSessionIds.set(sessionId, Date.now() + ttlMs);
  sessionStore.delete(sessionId);
}

export function isSessionRevoked(sessionId: string): boolean {
  const exp = revokedSessionIds.get(sessionId);
  if (!exp) return false;
  if (Date.now() > exp) {
    revokedSessionIds.delete(sessionId);
    return false;
  }
  return true;
}

export function issueUserSessionToken(sessionId?: string, ttlMs = 4 * 60 * 60 * 1000): { token: string; sessionId: string; jti: string; expiresAt: number } {
  const sid = sessionId && /^[a-zA-Z0-9_-]{8,64}$/.test(sessionId)
    ? sessionId
    : `sess_${crypto.randomBytes(16).toString('hex')}`;
  const jti = `jti_${crypto.randomBytes(12).toString('hex')}`;
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const token = signPayload({
    sid,
    jti,
    kind: 'session',
    iat: now,
    exp: expiresAt,
  });
  return { token, sessionId: sid, jti, expiresAt };
}

/**
 * Issues a short-lived single-page-render bootstrap nonce for same-origin browser UI in dev only.
 */
export function issueDevBrowserBootstrapToken(): string | null {
  if (!isDevBrowserSessionEnabled()) {
    return null;
  }
  const now = Date.now();
  return signPayload({
    sid: `ui_${crypto.randomBytes(12).toString('hex')}`,
    jti: `dev_${crypto.randomBytes(8).toString('hex')}`,
    kind: 'dev_bootstrap',
    iat: now,
    exp: now + 5 * 60 * 1000, // 5 min bootstrap exchange window
    nonce: crypto.randomBytes(8).toString('hex'),
  });
}

// ============================================================================
// CORS Policy Middleware (Strict Allowlist — Never * + Credentials)
// ============================================================================

export function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const envList = process.env.CORS_ALLOWED_ORIGINS || '';
  for (const item of envList.split(',')) {
    const cleaned = item.trim().replace(/\/+$/, '');
    if (cleaned && cleaned !== '*') {
      origins.add(cleaned);
    }
  }
  if (process.env.APP_URL) {
    origins.add(process.env.APP_URL.trim().replace(/\/+$/, ''));
  }
  if (!isProductionMode()) {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:5173');
  }
  return origins;
}

export function isOriginAllowed(origin: string | undefined, hostHeader?: string): boolean {
  if (!origin) return true; // Non-browser CLI / native OkHttp / same-origin navigation without Origin
  const normalized = origin.trim().replace(/\/+$/, '');
  const allowed = getAllowedOrigins();
  if (allowed.has(normalized)) return true;

  // Allow strict same-host origin when Host header matches (reverse proxy / preview URL)
  if (hostHeader) {
    try {
      const parsed = new URL(normalized);
      if (parsed.host === hostHeader && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function createCorsMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const hostHeader = req.get('host');

    if (origin) {
      if (!isOriginAllowed(origin, hostHeader)) {
        res.setHeader('Vary', 'Origin');
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: 'Origine refusée par la politique CORS.',
        });
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS, HEAD');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-API-Key, x-api-key, X-Jarvis-Token, X-Jarvis-Session, X-Session-Scope, X-Android-App, X-Android-Device-Id, X-Client-Version',
    );
    res.setHeader('Access-Control-Max-Age', '3600');

    // Baseline browser hardening headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  };
}

// ============================================================================
// Rate Limiter (Sliding Window per IP / Route Bucket)
// ============================================================================

interface RateLimitBucket {
  timestamps: number[];
}

export function createRateLimiter(options: {
  name: string;
  maxRequests: number;
  windowMs: number;
}) {
  const buckets = new Map<string, RateLimitBucket>();

  // Periodic cleanup of stale buckets
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(30000, options.windowMs));
  cleanupTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    const forwardedIp =
      process.env.TRUST_PROXY === 'true'
        ? (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
        : undefined;
    const clientIp = forwardedIp || req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.name}:${clientIp}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const bucket = buckets.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: 'Too Many Requests',
        message: 'Trop de tentatives détectées. Veuillez patienter avant de réessayer.',
        retryAfterSeconds,
      });
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    next();
  };
}

// ============================================================================
// Session-Isolated State Store & Salted PIN Verification
// ============================================================================

const sessionStore = new Map<string, SessionScopedState>();

export function hashSecurityCode(code: string, salt: string): string {
  return crypto.scryptSync(code.trim().toLowerCase(), salt, 32).toString('hex');
}

export function getOrCreateSessionState(sessionId: string): SessionScopedState {
  let state = sessionStore.get(sessionId);
  if (!state) {
    const persisted = loadPersistedSessionState(sessionId);
    if (persisted) {
      sessionStore.set(sessionId, persisted);
      return persisted;
    }

    const defaultSalt = crypto.randomBytes(16).toString('hex');
    state = {
      id: sessionId,
      createdAt: Date.now(),
      lastAccessAt: Date.now(),
      userCustomName: '',
      userSecurityEnabled: true,
      securityCodeSalt: defaultSalt,
      securityCodeHash: hashSecurityCode('4920', defaultSalt),
      failedIdentityAttempts: 0,
      identityLockoutUntil: 0,
      deviceAdminState: {
        screenLocked: false,
        lastLockAt: null,
        lastUnlockAt: null,
        lastFactoryResetAt: null,
        factoryResetCount: 0,
        airplaneMode: false,
        darkMode: true,
        nfc: true,
        hotspot: false,
        autoRotate: true,
        gps: true,
        batterySaver: false,
      },
      pendingAuthorizations: new Map(),
      approvalHistory: [],
      criticalAuditLog: [],
      hiddenSettingsOverrides: {},
      memories: [
        {
          id: 'mem_1',
          category: 'PREFERENCE',
          content: "L'utilisateur préfère que JARVIS s'exprime en français, avec un ton concis, respectueux et direct.",
          source: 'Préférences Système',
          importanceScore: 1.0,
          isEncrypted: false,
          createdAt: Date.now() - 86400000 * 2,
          updatedAt: Date.now() - 86400000 * 2,
        },
        {
          id: 'mem_2',
          category: 'HABIT',
          content: "Routine matinale : synthétiser la boîte de réception à 08h30 et vérifier les notifications GitHub.",
          source: 'Observations Habitudes',
          importanceScore: 0.9,
          isEncrypted: false,
          createdAt: Date.now() - 86400000,
          updatedAt: Date.now() - 86400000,
        },
        {
          id: 'mem_3',
          category: 'USER_PROFILE',
          content: "Utilisateur : Développeur & Architecte logiciel travaillant sur l'écosystème OpenJarvis Android et Web.",
          source: 'Profil Utilisateur',
          importanceScore: 1.0,
          isEncrypted: false,
          createdAt: Date.now() - 3600000 * 5,
          updatedAt: Date.now() - 3600000 * 5,
        },
      ],
      memorySystemEnabled: true,
    };
    sessionStore.set(sessionId, state);
  } else {
    state.lastAccessAt = Date.now();
  }
  return state;
}

export function persistSessionState(state: SessionScopedState): void {
  persistSessionStateSync(state);
}

export function mutateAndPersistSession<T>(
  state: SessionScopedState,
  mutator: (draft: SessionScopedState) => T,
): T {
  const snapshot = captureSessionSnapshot(state);
  try {
    const result = mutator(state);
    persistSessionStateSync(state);
    return result;
  } catch (err) {
    restoreSessionSnapshot(state, snapshot);
    throw err;
  }
}

export function handlePersistenceHttpError(res: Response, err: unknown): boolean {
  if (err instanceof PersistenceWriteError || (err as { code?: string })?.code === 'PERSISTENCE_WRITE_FAILED') {
    res.status(500).json({
      success: false,
      errorCode: 'PERSISTENCE_WRITE_FAILED',
      error: err instanceof Error ? err.message : 'Échec de persistance sur disque.',
    });
    return true;
  }
  return false;
}

export function verifySessionSecurityCode(
  state: SessionScopedState,
  candidateCode: string,
): { ok: boolean; lockedOut?: boolean; retryAfterSeconds?: number } {
  const now = Date.now();
  if (state.identityLockoutUntil > now) {
    return {
      ok: false,
      lockedOut: true,
      retryAfterSeconds: Math.max(1, Math.ceil((state.identityLockoutUntil - now) / 1000)),
    };
  }

  const normalizedInput = candidateCode.trim().toLowerCase();
  if (!normalizedInput) {
    return { ok: false };
  }

  const candidateHash = hashSecurityCode(normalizedInput, state.securityCodeSalt);
  const match = constantTimeEqual(candidateHash, state.securityCodeHash);

  if (match) {
    state.failedIdentityAttempts = 0;
    state.identityLockoutUntil = 0;
    return { ok: true };
  }

  state.failedIdentityAttempts += 1;
  if (state.failedIdentityAttempts >= 5) {
    state.identityLockoutUntil = now + 60 * 1000;
    return { ok: false, lockedOut: true, retryAfterSeconds: 60 };
  }
  return { ok: false };
}

export function parseCookie(req: Request, name: string): string | undefined {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) {
      const rawVal = pair.slice(idx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// ============================================================================
// Centralized Auth Middleware & Public Allowlist
// ============================================================================

export function isPublicApiRequest(req: Request): boolean {
  const path = req.path;
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') return true;
  if (method === 'GET' && (path === '/health' || path === '/api/health')) return true;
  if (method === 'GET' && path === '/api/auth/status') return true;
  if (method === 'POST' && path === '/api/auth/session') return true;
  if (method === 'GET' && path === '/v1/models') return true;

  return false;
}

function extractCredentialMaterial(req: Request): {
  rawApiKey: string | undefined;
  rawSessionToken: string | undefined;
} {
  const authHeader = req.headers.authorization;
  const xApiKey = req.headers['x-api-key'] as string | undefined;
  const xJarvisToken = req.headers['x-jarvis-token'] as string | undefined;

  const rawApiKey = authHeader || xApiKey || xJarvisToken;
  const rawSessionToken =
    (req.headers['x-jarvis-session'] as string | undefined) ||
    parseCookie(req, 'jarvis_session');

  return { rawApiKey, rawSessionToken };
}

export function requireJarvisAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api') && !req.path.startsWith('/v1')) {
    return next();
  }

  if (isPublicApiRequest(req)) {
    return next();
  }

  // Optional explicit local dev bypass ONLY when NODE_ENV is explicitly development/test AND opted in
  if (isExplicitDevUnauthEnabled()) {
    const scopeHeader = (req.headers['x-session-scope'] as string | undefined)?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    const sid = scopeHeader || 'dev_unauth_default';
    req.jarvisAuth = {
      authenticated: true,
      kind: 'dev_unauth_explicit',
      sessionId: sid,
    };
    req.jarvisSession = getOrCreateSessionState(sid);
    return next();
  }

  const { rawApiKey, rawSessionToken } = extractCredentialMaterial(req);

  // 1. Verify API key if supplied
  if (rawApiKey) {
    if (verifyJarvisApiKey(rawApiKey)) {
      const fingerprint = crypto
        .createHash('sha256')
        .update(rawApiKey.replace(/^Bearer\s+/i, '').trim())
        .digest('hex')
        .slice(0, 12);
      const scopeHeader = (req.headers['x-session-scope'] as string | undefined)?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      const sid = scopeHeader ? `apikey_${fingerprint}_${scopeHeader}` : `apikey_${fingerprint}`;
      req.jarvisAuth = {
        authenticated: true,
        kind: 'api_key',
        sessionId: sid,
        keyFingerprint: fingerprint,
      };
      req.jarvisSession = getOrCreateSessionState(sid);
      return next();
    }
    return res.status(403).json({
      success: false,
      error: 'Forbidden',
      message: 'Clé API invalide ou révoquée.',
    });
  }

  // 2. Verify signed session token if supplied
  if (rawSessionToken) {
    const check = verifySignedToken(rawSessionToken, 'session');
    if (check.valid && check.payload) {
      req.jarvisAuth = {
        authenticated: true,
        kind: 'session_token',
        sessionId: check.payload.sid,
      };
      req.jarvisSession = getOrCreateSessionState(check.payload.sid);
      return next();
    }
    return res.status(403).json({
      success: false,
      error: 'Forbidden',
      revoked: Boolean(check.revoked),
      expired: Boolean(check.expired),
      message: check.revoked
        ? 'Session révoquée. Veuillez vous réauthentifier.'
        : check.expired
          ? 'Session expirée. Veuillez vous réauthentifier.'
          : 'Jeton de session invalide.',
    });
  }

  // 3. Missing credentials -> 401 Unauthorized
  return res.status(401).json({
    success: false,
    error: 'Unauthorized',
    message: 'Authentification requise : fournissez une clé API valide ou un jeton de session actif.',
  });
}

// ============================================================================
// Input Validation & Safe Evaluators (SSRF / Scheme / Arithmetic)
// ============================================================================

const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|::1|.*\.local$)/i;

export function isPrivateOrInternalHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (!clean) return true;
  if (PRIVATE_HOST_RE.test(clean)) return true;
  // 172.16.0.0 - 172.31.255.255
  const m = clean.match(/^172\.(\d+)\./);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validatePublicHttpUrl(rawUrl: unknown): { ok: true; url: URL } | { ok: false; reason: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 2048) {
    return { ok: false, reason: 'URL invalide ou trop longue.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Format d’URL invalide.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'Seuls les protocoles http et https sont autorisés.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Les identifiants intégrés dans l’URL ne sont pas autorisés.' };
  }
  if (isPrivateOrInternalHost(parsed.hostname)) {
    return { ok: false, reason: 'Les adresses réseau internes ou privées ne sont pas autorisées.' };
  }
  return { ok: true, url: parsed };
}

/**
 * Deterministic recursive-descent arithmetic evaluator (replaces dynamic Function/eval).
 * Supports +, -, *, /, parentheses, unary +/-, and decimal numbers.
 */
export function evaluateSafeArithmetic(rawExpr: string): number {
  const expr = String(rawExpr || '').replace(/\s+/g, '');
  if (!expr || expr.length > 200 || !/^[0-9+\-*/().]+$/.test(expr)) {
    throw new Error('Expression arithmétique invalide');
  }
  let pos = 0;

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < expr.length && (expr[pos] === '+' || expr[pos] === '-')) {
      const op = expr[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < expr.length && (expr[pos] === '*' || expr[pos] === '/')) {
      const op = expr[pos++];
      const right = parseFactor();
      if (op === '*') {
        left *= right;
      } else {
        if (right === 0) throw new Error('Division par zéro');
        left /= right;
      }
    }
    return left;
  }

  function parseFactor(): number {
    if (pos < expr.length && (expr[pos] === '+' || expr[pos] === '-')) {
      const sign = expr[pos++] === '-' ? -1 : 1;
      return sign * parseFactor();
    }
    if (expr[pos] === '(') {
      pos++;
      const inner = parseExpression();
      if (expr[pos] !== ')') throw new Error('Parenthèse fermante manquante');
      pos++;
      return inner;
    }
    const start = pos;
    let seenDot = false;
    while (pos < expr.length && ((expr[pos] >= '0' && expr[pos] <= '9') || (expr[pos] === '.' && !seenDot))) {
      if (expr[pos] === '.') seenDot = true;
      pos++;
    }
    if (start === pos) {
      throw new Error('Nombre attendu');
    }
    const num = Number(expr.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Nombre invalide');
    return num;
  }

  const value = parseExpression();
  if (pos !== expr.length || !Number.isFinite(value)) {
    throw new Error('Expression arithmétique incomplète');
  }
  return value;
}

// Cleanup inactive in-memory sessions & expired revocation entries every 15 minutes
const sessionGcTimer = setInterval(() => {
  const maxIdleMs = 6 * 60 * 60 * 1000;
  const now = Date.now();
  for (const [sid, st] of sessionStore.entries()) {
    if (now - st.lastAccessAt > maxIdleMs) {
      sessionStore.delete(sid);
    }
  }
  for (const [jti, exp] of revokedTokenIds.entries()) {
    if (now > exp) revokedTokenIds.delete(jti);
  }
  for (const [sid, exp] of revokedSessionIds.entries()) {
    if (now > exp) revokedSessionIds.delete(sid);
  }
}, 15 * 60 * 1000);
sessionGcTimer.unref?.();
