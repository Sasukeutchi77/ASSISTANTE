import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { redactSecrets } from '../services/security-redactor.js';
import type {
  ApprovalHistoryRecord,
  PendingAuthorizationRecord,
  SessionScopedState,
} from './security-middleware.js';

export class PersistenceWriteError extends Error {
  public readonly code = 'PERSISTENCE_WRITE_FAILED';
  public readonly targetPath: string;

  constructor(message: string, targetPath: string, cause?: unknown) {
    super(message);
    this.name = 'PersistenceWriteError';
    this.targetPath = targetPath;
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

interface EncryptedFieldPayload {
  __encrypted: true;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

interface PersistedMemoryRecord {
  id: string;
  category: string;
  content: string | EncryptedFieldPayload;
  source: string;
  importanceScore: number;
  isEncrypted: boolean;
  createdAt: number;
  updatedAt: number;
}

interface PersistedSessionRecord {
  version: 1;
  savedAt: number;
  id: string;
  createdAt: number;
  lastAccessAt: number;
  userCustomName: string;
  userSecurityEnabled: boolean;
  securityCodeSalt: string;
  securityCodeHash: string;
  failedIdentityAttempts: number;
  identityLockoutUntil: number;
  deviceAdminState: SessionScopedState['deviceAdminState'];
  pendingAuthorizations: Array<[string, PendingAuthorizationRecord]>;
  approvalHistory: ApprovalHistoryRecord[];
  criticalAuditLog: SessionScopedState['criticalAuditLog'];
  hiddenSettingsOverrides: Record<string, boolean>;
  memories: PersistedMemoryRecord[];
  memorySystemEnabled: boolean;
}

export interface SessionStateSnapshot {
  userCustomName: string;
  userSecurityEnabled: boolean;
  securityCodeSalt: string;
  securityCodeHash: string;
  failedIdentityAttempts: number;
  identityLockoutUntil: number;
  deviceAdminState: SessionScopedState['deviceAdminState'];
  pendingAuthorizations: Array<[string, PendingAuthorizationRecord]>;
  approvalHistory: ApprovalHistoryRecord[];
  criticalAuditLog: SessionScopedState['criticalAuditLog'];
  hiddenSettingsOverrides: Record<string, boolean>;
  memories: SessionScopedState['memories'];
  memorySystemEnabled: boolean;
}

export function isPersistenceDisabled(): boolean {
  return process.env.OPENJARVIS_PERSISTENCE_DISABLED === 'true';
}

export function resolvePersistenceLocation():
  | { mode: 'single_file'; filePath: string }
  | { mode: 'directory'; dataDir: string; sessionsDir: string } {
  const explicitDir = process.env.OPENJARVIS_DATA_DIR?.trim();
  const explicitFile = process.env.OPENJARVIS_STATE_FILE?.trim();

  if (explicitFile && !explicitDir) {
    return { mode: 'single_file', filePath: path.resolve(explicitFile) };
  }

  const dataDir = explicitDir ? path.resolve(explicitDir) : path.resolve(process.cwd(), '.openjarvis-data');
  return {
    mode: 'directory',
    dataDir,
    sessionsDir: path.join(dataDir, 'sessions'),
  };
}

export function hashSessionId(sessionId: string): string {
  return crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, 32);
}

/**
 * Derives a stable 32-byte AES-256-GCM encryption key ONLY when a persistent
 * server secret exists across restarts. Never claims disk encryption without a stable key.
 */
function resolveStableEncryptionKey(): Buffer | null {
  const secret =
    process.env.OPENJARVIS_DATA_ENCRYPTION_KEY?.trim() ||
    process.env.OPENJARVIS_SESSION_SECRET?.trim() ||
    process.env.OPENJARVIS_API_KEY?.trim();

  if (!secret || secret.length < 16) {
    return null;
  }

  return crypto.createHash('sha256').update(`openjarvis-at-rest-v1:${secret}`).digest();
}

export function hasStableAtRestEncryptionKey(): boolean {
  return resolveStableEncryptionKey() !== null;
}

function encryptStringAtRest(plaintext: string, key: Buffer): EncryptedFieldPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    __encrypted: true,
    alg: 'aes-256-gcm',
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('base64'),
  };
}

const UNDECRYPTABLE_PLACEHOLDER = '[Contenu chiffré indisponible — clé absente ou altération détectée]';
const preservedEncryptedPayloads = new Map<string, EncryptedFieldPayload>();

function decryptStringAtRest(payload: EncryptedFieldPayload, key: Buffer | null): string | null {
  if (!key) return null;
  if (payload.alg !== 'aes-256-gcm') return null;
  try {
    const iv = Buffer.from(payload.iv, 'hex');
    const tag = Buffer.from(payload.tag, 'hex');
    const data = Buffer.from(payload.ciphertext, 'base64');
    if (iv.length !== 12 || tag.length !== 16) {
      return null;
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function sanitizeUnknownForStorage<T>(value: T): T {
  if (typeof value === 'string') {
    return redactSecrets(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUnknownForStorage(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (
        lower === 'apikey' ||
        lower === 'api_key' ||
        lower === 'secret' ||
        lower === 'password' ||
        lower === 'securitycode' ||
        lower === 'authorization' ||
        lower === 'xai_api_key' ||
        lower === 'access_token' ||
        lower === 'refresh_token'
      ) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeUnknownForStorage(v);
      }
    }
    return out as T;
  }
  return value;
}

function serializeSessionState(state: SessionScopedState): PersistedSessionRecord {
  const encKey = resolveStableEncryptionKey();

  const serializedMemories: PersistedMemoryRecord[] = state.memories.map((m) => {
    const cacheKey = `${state.id}:${String(m.id)}`;
    const preserved = preservedEncryptedPayloads.get(cacheKey);
    if (preserved && m.isEncrypted && m.content === UNDECRYPTABLE_PLACEHOLDER) {
      return {
        id: String(m.id),
        category: String(m.category || 'IMPORTANT_FACT'),
        content: preserved,
        source: redactSecrets(String(m.source || '')),
        importanceScore: Number.isFinite(m.importanceScore) ? m.importanceScore : 0.8,
        isEncrypted: true,
        createdAt: Number(m.createdAt) || Date.now(),
        updatedAt: Number(m.updatedAt) || Date.now(),
      };
    }
    preservedEncryptedPayloads.delete(cacheKey);

    const safeContent = redactSecrets(String(m.content || ''));
    const safeSource = redactSecrets(String(m.source || ''));
    const canEncrypt = Boolean(m.isEncrypted && encKey);
    return {
      id: String(m.id),
      category: String(m.category || 'IMPORTANT_FACT'),
      content: canEncrypt && encKey ? encryptStringAtRest(safeContent, encKey) : safeContent,
      source: safeSource,
      importanceScore: Number.isFinite(m.importanceScore) ? m.importanceScore : 0.8,
      isEncrypted: canEncrypt,
      createdAt: Number(m.createdAt) || Date.now(),
      updatedAt: Number(m.updatedAt) || Date.now(),
    };
  });

  const serializedPending: Array<[string, PendingAuthorizationRecord]> = Array.from(
    state.pendingAuthorizations.entries(),
  ).map(([token, rec]) => [
    token,
    {
      ...rec,
      title: redactSecrets(rec.title),
      prompt: redactSecrets(rec.prompt),
      targetDescription: redactSecrets(rec.targetDescription),
      params: sanitizeUnknownForStorage(rec.params || {}),
    },
  ]);

  const serializedHistory: ApprovalHistoryRecord[] = (state.approvalHistory || []).slice(0, 200).map((h) => ({
    ...h,
    title: redactSecrets(h.title),
    detail: redactSecrets(h.detail),
  }));

  const serializedAudit: SessionScopedState['criticalAuditLog'] = (state.criticalAuditLog || [])
    .slice(0, 200)
    .map((entry) => ({
      ...entry,
      detail: redactSecrets(entry.detail),
    }));

  return {
    version: 1,
    savedAt: Date.now(),
    id: state.id,
    createdAt: state.createdAt,
    lastAccessAt: state.lastAccessAt,
    userCustomName: redactSecrets(state.userCustomName || ''),
    userSecurityEnabled: Boolean(state.userSecurityEnabled),
    securityCodeSalt: state.securityCodeSalt,
    securityCodeHash: state.securityCodeHash,
    failedIdentityAttempts: Number(state.failedIdentityAttempts) || 0,
    identityLockoutUntil: Number(state.identityLockoutUntil) || 0,
    deviceAdminState: { ...state.deviceAdminState },
    pendingAuthorizations: serializedPending,
    approvalHistory: serializedHistory,
    criticalAuditLog: serializedAudit,
    hiddenSettingsOverrides: { ...(state.hiddenSettingsOverrides || {}) },
    memories: serializedMemories,
    memorySystemEnabled: Boolean(state.memorySystemEnabled),
  };
}

function deserializeSessionRecord(record: PersistedSessionRecord): SessionScopedState {
  const encKey = resolveStableEncryptionKey();

  const sessionIdStr = String(record.id);
  const memories: SessionScopedState['memories'] = (Array.isArray(record.memories) ? record.memories : []).map((m) => {
    const memId = String(m.id);
    const cacheKey = `${sessionIdStr}:${memId}`;
    let resolvedContent = '';
    let decryptedOk = false;

    if (typeof m.content === 'string') {
      preservedEncryptedPayloads.delete(cacheKey);
      resolvedContent = redactSecrets(m.content);
    } else if (m.content && typeof m.content === 'object' && m.content.__encrypted) {
      const plain = decryptStringAtRest(m.content, encKey);
      if (plain !== null) {
        preservedEncryptedPayloads.delete(cacheKey);
        resolvedContent = redactSecrets(plain);
        decryptedOk = true;
      } else {
        preservedEncryptedPayloads.set(cacheKey, m.content);
        resolvedContent = UNDECRYPTABLE_PLACEHOLDER;
        decryptedOk = true;
      }
    }

    return {
      id: memId,
      category: String(m.category || 'IMPORTANT_FACT'),
      content: resolvedContent,
      source: redactSecrets(String(m.source || '')),
      importanceScore: Number.isFinite(m.importanceScore) ? m.importanceScore : 0.8,
      isEncrypted: Boolean(m.isEncrypted && decryptedOk),
      createdAt: Number(m.createdAt) || Date.now(),
      updatedAt: Number(m.updatedAt) || Date.now(),
    };
  });

  const pendingEntries: Array<[string, PendingAuthorizationRecord]> = Array.isArray(record.pendingAuthorizations)
    ? record.pendingAuthorizations.filter(
        (pair): pair is [string, PendingAuthorizationRecord] =>
          Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && Boolean(pair[1]?.token),
      )
    : [];

  return {
    id: String(record.id),
    createdAt: Number(record.createdAt) || Date.now(),
    lastAccessAt: Date.now(),
    userCustomName: redactSecrets(String(record.userCustomName || '')),
    userSecurityEnabled: record.userSecurityEnabled !== false,
    securityCodeSalt: String(record.securityCodeSalt || ''),
    securityCodeHash: String(record.securityCodeHash || ''),
    failedIdentityAttempts: Number(record.failedIdentityAttempts) || 0,
    identityLockoutUntil: Number(record.identityLockoutUntil) || 0,
    deviceAdminState: {
      screenLocked: Boolean(record.deviceAdminState?.screenLocked),
      lastLockAt: record.deviceAdminState?.lastLockAt ?? null,
      lastUnlockAt: record.deviceAdminState?.lastUnlockAt ?? null,
      lastFactoryResetAt: record.deviceAdminState?.lastFactoryResetAt ?? null,
      factoryResetCount: Number(record.deviceAdminState?.factoryResetCount) || 0,
      airplaneMode: Boolean(record.deviceAdminState?.airplaneMode),
      darkMode: record.deviceAdminState?.darkMode !== false,
      nfc: record.deviceAdminState?.nfc !== false,
      hotspot: Boolean(record.deviceAdminState?.hotspot),
      autoRotate: record.deviceAdminState?.autoRotate !== false,
      gps: record.deviceAdminState?.gps !== false,
      batterySaver: Boolean(record.deviceAdminState?.batterySaver),
    },
    pendingAuthorizations: new Map(pendingEntries),
    approvalHistory: Array.isArray(record.approvalHistory) ? record.approvalHistory : [],
    criticalAuditLog: Array.isArray(record.criticalAuditLog) ? record.criticalAuditLog : [],
    hiddenSettingsOverrides: { ...(record.hiddenSettingsOverrides || {}) },
    memories,
    memorySystemEnabled: record.memorySystemEnabled !== false,
  };
}

function atomicWriteJsonSync(targetPath: string, payload: unknown): void {
  const dir = path.dirname(targetPath);
  const tmpPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const serialized = JSON.stringify(payload, null, 2);
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup failure
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new PersistenceWriteError(`Impossible de persister les données (${reason})`, targetPath, err);
  }
}

export function loadPersistedSessionState(sessionId: string): SessionScopedState | null {
  if (isPersistenceDisabled()) return null;

  const location = resolvePersistenceLocation();
  const keyHash = hashSessionId(sessionId);

  try {
    if (location.mode === 'single_file') {
      if (!fs.existsSync(location.filePath)) return null;
      const raw = fs.readFileSync(location.filePath, 'utf8');
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw) as { sessions?: Record<string, PersistedSessionRecord> };
      const record = parsed?.sessions?.[keyHash];
      if (!record || record.id !== sessionId) return null;
      return deserializeSessionRecord(record);
    }

    const sessionPath = path.join(location.sessionsDir, `${keyHash}.json`);
    if (!fs.existsSync(sessionPath)) return null;
    const raw = fs.readFileSync(sessionPath, 'utf8');
    if (!raw.trim()) return null;
    const record = JSON.parse(raw) as PersistedSessionRecord;
    if (!record || record.id !== sessionId) return null;
    return deserializeSessionRecord(record);
  } catch (err) {
    console.warn(`[Persistence] Failed to load session ${keyHash}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

export function persistSessionStateSync(state: SessionScopedState): void {
  if (isPersistenceDisabled()) return;

  const location = resolvePersistenceLocation();
  const keyHash = hashSessionId(state.id);
  const record = serializeSessionState(state);

  if (location.mode === 'single_file') {
    let container: { version: 1; sessions: Record<string, PersistedSessionRecord> } = {
      version: 1,
      sessions: {},
    };
    if (fs.existsSync(location.filePath)) {
      try {
        const raw = fs.readFileSync(location.filePath, 'utf8');
        if (raw.trim()) {
          const parsed = JSON.parse(raw) as { version?: number; sessions?: Record<string, PersistedSessionRecord> };
          if (parsed && typeof parsed.sessions === 'object' && parsed.sessions !== null) {
            container = { version: 1, sessions: parsed.sessions };
          }
        }
      } catch {
        // corrupt container replaced atomically
      }
    }
    container.sessions[keyHash] = record;
    atomicWriteJsonSync(location.filePath, container);
    return;
  }

  const sessionPath = path.join(location.sessionsDir, `${keyHash}.json`);
  atomicWriteJsonSync(sessionPath, record);
}

export function captureSessionSnapshot(state: SessionScopedState): SessionStateSnapshot {
  return {
    userCustomName: state.userCustomName,
    userSecurityEnabled: state.userSecurityEnabled,
    securityCodeSalt: state.securityCodeSalt,
    securityCodeHash: state.securityCodeHash,
    failedIdentityAttempts: state.failedIdentityAttempts,
    identityLockoutUntil: state.identityLockoutUntil,
    deviceAdminState: { ...state.deviceAdminState },
    pendingAuthorizations: Array.from(state.pendingAuthorizations.entries()).map(([k, v]) => [
      k,
      { ...v, params: { ...(v.params || {}) } },
    ]),
    approvalHistory: (state.approvalHistory || []).map((h) => ({ ...h })),
    criticalAuditLog: (state.criticalAuditLog || []).map((l) => ({ ...l })),
    hiddenSettingsOverrides: { ...(state.hiddenSettingsOverrides || {}) },
    memories: (state.memories || []).map((m) => ({ ...m })),
    memorySystemEnabled: state.memorySystemEnabled,
  };
}

export function restoreSessionSnapshot(state: SessionScopedState, snap: SessionStateSnapshot): void {
  state.userCustomName = snap.userCustomName;
  state.userSecurityEnabled = snap.userSecurityEnabled;
  state.securityCodeSalt = snap.securityCodeSalt;
  state.securityCodeHash = snap.securityCodeHash;
  state.failedIdentityAttempts = snap.failedIdentityAttempts;
  state.identityLockoutUntil = snap.identityLockoutUntil;
  state.deviceAdminState = { ...snap.deviceAdminState };
  state.pendingAuthorizations = new Map(
    snap.pendingAuthorizations.map(([k, v]) => [k, { ...v, params: { ...(v.params || {}) } }]),
  );
  state.approvalHistory = snap.approvalHistory.map((h) => ({ ...h }));
  state.criticalAuditLog = snap.criticalAuditLog.map((l) => ({ ...l }));
  state.hiddenSettingsOverrides = { ...snap.hiddenSettingsOverrides };
  state.memories = snap.memories.map((m) => ({ ...m }));
  state.memorySystemEnabled = snap.memorySystemEnabled;
}

export function getPersistenceDiagnostics(sessionId?: string): {
  enabled: boolean;
  mode: 'single_file' | 'directory';
  locationPath: string;
  sessionFilePath?: string;
  encryptionAtRestAvailable: boolean;
} {
  const loc = resolvePersistenceLocation();
  const base = {
    enabled: !isPersistenceDisabled(),
    mode: loc.mode,
    locationPath: loc.mode === 'single_file' ? loc.filePath : loc.dataDir,
    encryptionAtRestAvailable: hasStableAtRestEncryptionKey(),
  };
  if (sessionId && loc.mode === 'directory') {
    return {
      ...base,
      sessionFilePath: path.join(loc.sessionsDir, `${hashSessionId(sessionId)}.json`),
    };
  }
  return base;
}
