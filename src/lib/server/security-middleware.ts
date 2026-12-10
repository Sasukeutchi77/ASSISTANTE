import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

export type AuthKind = 'api_key' | 'session_token' | 'dev_unauth_explicit';

export interface JarvisAuthContext {
  authenticated: boolean;
  kind: AuthKind;
  sessionId: string;
  keyFingerprint?: string;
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
  pendingAuthorizations: Map<
    string,
    {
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
  >;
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
  return constantTimeEqual(token, master);
}

// ============================================================================
// HMAC-Signed Ephemeral Session & Dev Browser Bootstrap Tokens
// ============================================================================

interface TokenPayload {
  sid: string;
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
): { valid: boolean; expired?: boolean; payload?: TokenPayload } {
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
    return { valid: true, payload: decoded };
  } catch {
    return { valid: false };
  }
}

export function issueUserSessionToken(sessionId?: string, ttlMs = 4 * 60 * 60 * 1000): { token: string; sessionId: string; expiresAt: number } {
  const sid = sessionId && /^[a-zA-Z0-9_-]{8,64}$/.test(sessionId)
    ? sessionId
    : `sess_${crypto.randomBytes(16).toString('hex')}`;
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const token = signPayload({
    sid,
    kind: 'session',
    iat: now,
    exp: expiresAt,
  });
  return { token, sessionId: sid, expiresAt };
}

/**
 * Issues a short-lived single-page-render bootstrap nonce for same-origin browser UI in dev only.
 */
export function issueDevBrowserBootstrapToken(): string | null {
  if (isProductionMode() || process.env.OPENJARVIS_DEV_BROWSER_SESSION === 'false') {
    return null;
  }
  const now = Date.now();
  return signPayload({
    sid: `ui_${crypto.randomBytes(12).toString('hex')}`,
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
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket.remoteAddress ||
      'unknown';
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
          isEncrypted: true,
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
      return decodeURIComponent(pair.slice(idx + 1).trim());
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

  // Optional explicit local dev bypass ONLY if manually opted in via env var
  if (!isProductionMode() && process.env.OPENJARVIS_DEV_ALLOW_UNAUTH === 'true') {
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
      message: check.expired ? 'Session expirée. Veuillez vous réauthentifier.' : 'Jeton de session invalide.',
    });
  }

  // 3. Missing credentials -> 401 Unauthorized
  return res.status(401).json({
    success: false,
    error: 'Unauthorized',
    message: 'Authentification requise : fournissez une clé API valide ou un jeton de session actif.',
  });
}

// Cleanup inactive in-memory sessions every 15 minutes
const sessionGcTimer = setInterval(() => {
  const maxIdleMs = 6 * 60 * 60 * 1000;
  const now = Date.now();
  for (const [sid, st] of sessionStore.entries()) {
    if (now - st.lastAccessAt > maxIdleMs) {
      sessionStore.delete(sid);
    }
  }
}, 15 * 60 * 1000);
sessionGcTimer.unref?.();
