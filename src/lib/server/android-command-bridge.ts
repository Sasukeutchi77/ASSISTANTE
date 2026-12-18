import crypto from 'crypto';

export type AndroidCommandLifecycleStatus =
  | 'requested'
  | 'dispatched'
  | 'executed'
  | 'failed'
  | 'expired'
  | 'unsupported';

export interface AndroidBridgeDevice {
  deviceId: string;
  sessionId: string;
  deviceModel: string;
  androidVersion: string;
  androidSdk?: number;
  securityPatch?: string;
  appVersion: string;
  appVersionCode?: number;
  signingCertSha256?: string;
  capabilities: string[];
  permissionsGranted: string[];
  isDeviceAdminActive: boolean;
  isAccessibilityActive: boolean;
  registeredAt: number;
  lastHeartbeatAt: number;
}

export interface AndroidQueuedCommand {
  id: string;
  sessionId: string;
  targetDeviceId?: string;
  actionType: string;
  params: Record<string, any>;
  status: AndroidCommandLifecycleStatus;
  requiresConfirmation: boolean;
  requestedAt: number;
  expiresAt: number;
  timeoutMs: number;
  dedupeSignature?: string;
  dispatchedAt?: number;
  completedAt?: number;
  errorCode?: string;
  errorMessage?: string;
  resultPayload?: Record<string, any>;
}

const DEVICE_HEARTBEAT_TTL_MS = 90_000; // Device considered online if heartbeat within last 90s
const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
const MIN_COMMAND_TIMEOUT_MS = 3_000;
const MAX_COMMAND_TIMEOUT_MS = 120_000;

export class AndroidCommandBridge {
  private static devices = new Map<string, AndroidBridgeDevice>();
  private static commands = new Map<string, AndroidQueuedCommand>();
  private static commandOrder: string[] = [];

  /**
   * Register or refresh an authenticated native Android client bridge.
   * Rejects cross-session hijacking of an actively connected deviceId.
   */
  public static registerDevice(input: {
    deviceId: string;
    sessionId: string;
    deviceModel?: string;
    androidVersion?: string;
    androidSdk?: number;
    securityPatch?: string;
    appVersion?: string;
    appVersionCode?: number;
    signingCertSha256?: string;
    capabilities?: string[];
    permissionsGranted?: string[];
    isDeviceAdminActive?: boolean;
    isAccessibilityActive?: boolean;
  }): AndroidBridgeDevice {
    const now = Date.now();
    const cleanId = input.deviceId.trim().slice(0, 80);
    if (!/^[a-zA-Z0-9._:-]{2,80}$/.test(cleanId)) {
      throw new Error('INVALID_DEVICE_ID');
    }
    const existing = this.devices.get(cleanId);
    if (
      existing &&
      existing.sessionId !== input.sessionId &&
      now - existing.lastHeartbeatAt < DEVICE_HEARTBEAT_TTL_MS
    ) {
      throw new Error('DEVICE_OWNED_BY_OTHER_SESSION');
    }

    const sanitizeTags = (arr?: string[]) =>
      Array.isArray(arr)
        ? arr
            .filter((item) => typeof item === 'string' && item.trim().length > 0)
            .slice(0, 48)
            .map((item) => item.trim().slice(0, 64))
        : undefined;

    const cleanVersionCode =
      typeof input.appVersionCode === 'number' && Number.isInteger(input.appVersionCode) && input.appVersionCode > 0
        ? input.appVersionCode
        : existing?.appVersionCode;
    const cleanSdk =
      typeof input.androidSdk === 'number' && Number.isInteger(input.androidSdk) && input.androidSdk >= 21
        ? input.androidSdk
        : existing?.androidSdk;
    const cleanPatch =
      typeof input.securityPatch === 'string' && input.securityPatch.trim()
        ? input.securityPatch.trim().slice(0, 48)
        : existing?.securityPatch;
    const cleanCert =
      typeof input.signingCertSha256 === 'string' && input.signingCertSha256.trim()
        ? input.signingCertSha256.replace(/[:\s-]/g, '').trim().toLowerCase().slice(0, 128)
        : existing?.signingCertSha256;

    const record: AndroidBridgeDevice = {
      deviceId: cleanId,
      sessionId: input.sessionId,
      deviceModel: String(input.deviceModel || existing?.deviceModel || 'Android Device').slice(0, 80),
      androidVersion: String(input.androidVersion || existing?.androidVersion || 'Android').slice(0, 40),
      ...(cleanSdk !== undefined ? { androidSdk: cleanSdk } : {}),
      ...(cleanPatch !== undefined ? { securityPatch: cleanPatch } : {}),
      appVersion: String(input.appVersion || existing?.appVersion || '1.0.1').slice(0, 32),
      ...(cleanVersionCode !== undefined ? { appVersionCode: cleanVersionCode } : {}),
      ...(cleanCert !== undefined ? { signingCertSha256: cleanCert } : {}),
      capabilities: sanitizeTags(input.capabilities) || existing?.capabilities || [],
      permissionsGranted: sanitizeTags(input.permissionsGranted) || existing?.permissionsGranted || [],
      isDeviceAdminActive: input.isDeviceAdminActive ?? existing?.isDeviceAdminActive ?? false,
      isAccessibilityActive: input.isAccessibilityActive ?? existing?.isAccessibilityActive ?? false,
      registeredAt: existing?.registeredAt || now,
      lastHeartbeatAt: now,
    };
    this.devices.set(cleanId, record);
    return record;
  }

  public static heartbeat(
    deviceId: string,
    sessionId: string,
    updates?: Partial<
      Pick<
        AndroidBridgeDevice,
        | 'permissionsGranted'
        | 'isDeviceAdminActive'
        | 'isAccessibilityActive'
        | 'capabilities'
        | 'androidSdk'
        | 'securityPatch'
        | 'appVersion'
        | 'appVersionCode'
        | 'signingCertSha256'
      >
    >,
  ): AndroidBridgeDevice | null {
    const existing = this.devices.get(deviceId.trim());
    if (!existing || existing.sessionId !== sessionId) return null;
    existing.lastHeartbeatAt = Date.now();
    if (Array.isArray(updates?.permissionsGranted)) {
      existing.permissionsGranted = updates.permissionsGranted.slice(0, 48).map((s) => String(s).slice(0, 64));
    }
    if (typeof updates?.isDeviceAdminActive === 'boolean') existing.isDeviceAdminActive = updates.isDeviceAdminActive;
    if (typeof updates?.isAccessibilityActive === 'boolean') existing.isAccessibilityActive = updates.isAccessibilityActive;
    if (Array.isArray(updates?.capabilities)) {
      existing.capabilities = updates.capabilities.slice(0, 48).map((s) => String(s).slice(0, 64));
    }
    if (typeof updates?.androidSdk === 'number' && Number.isInteger(updates.androidSdk) && updates.androidSdk >= 21) {
      existing.androidSdk = updates.androidSdk;
    }
    if (typeof updates?.securityPatch === 'string' && updates.securityPatch.trim()) {
      existing.securityPatch = updates.securityPatch.trim().slice(0, 48);
    }
    if (typeof updates?.appVersion === 'string' && updates.appVersion.trim()) {
      existing.appVersion = updates.appVersion.trim().slice(0, 32);
    }
    if (typeof updates?.appVersionCode === 'number' && Number.isInteger(updates.appVersionCode) && updates.appVersionCode > 0) {
      existing.appVersionCode = updates.appVersionCode;
    }
    if (typeof updates?.signingCertSha256 === 'string' && updates.signingCertSha256.trim()) {
      existing.signingCertSha256 = updates.signingCertSha256.replace(/[:\s-]/g, '').trim().toLowerCase().slice(0, 128);
    }
    return existing;
  }

  public static getActiveDevices(sessionId?: string): AndroidBridgeDevice[] {
    const cutoff = Date.now() - DEVICE_HEARTBEAT_TTL_MS;
    const active: AndroidBridgeDevice[] = [];
    for (const dev of this.devices.values()) {
      if (dev.lastHeartbeatAt >= cutoff && (!sessionId || dev.sessionId === sessionId)) {
        active.push(dev);
      }
    }
    return active;
  }

  public static isDeviceConnected(sessionId?: string): boolean {
    return this.getActiveDevices(sessionId).length > 0;
  }

  /**
   * Disconnect a device (used by tests or explicit unpair).
   */
  public static unregisterDevice(deviceId: string, sessionId?: string): boolean {
    const dev = this.devices.get(deviceId);
    if (!dev) return false;
    if (sessionId && dev.sessionId !== sessionId) return false;
    return this.devices.delete(deviceId);
  }

  /**
   * Unregisters all Android devices associated with a revoked or logged-out session.
   */
  public static unregisterSessionDevices(sessionId: string): number {
    let removed = 0;
    for (const [id, dev] of this.devices.entries()) {
      if (dev.sessionId === sessionId) {
        this.devices.delete(id);
        removed++;
      }
    }
    return removed;
  }

  /**
   * Transitions any stale 'requested' or 'dispatched' commands past their deadline to 'expired'.
   */
  public static expireStaleCommands(now = Date.now()): number {
    let expiredCount = 0;
    for (const cmd of this.commands.values()) {
      if ((cmd.status === 'requested' || cmd.status === 'dispatched') && now > cmd.expiresAt) {
        cmd.status = 'expired';
        cmd.completedAt = now;
        cmd.errorCode = 'COMMAND_EXPIRED';
        cmd.errorMessage = 'Délai d’expiration de la commande Android dépassé avant confirmation réelle.';
        expiredCount++;
      }
    }
    return expiredCount;
  }

  /**
   * Checks whether an identical action signature is currently in-flight ('requested'/'dispatched')
   * or was just executed within `recentWindowMs`, preventing unintended double-clicks.
   */
  public static findActiveOrRecentDuplicate(
    sessionId: string,
    signature: string,
    recentWindowMs = 1500,
    now = Date.now(),
  ): AndroidQueuedCommand | null {
    if (!signature) return null;
    this.expireStaleCommands(now);
    for (let i = this.commandOrder.length - 1; i >= 0; i--) {
      const cmd = this.commands.get(this.commandOrder[i]);
      if (!cmd || cmd.sessionId !== sessionId || cmd.dedupeSignature !== signature) continue;
      if (cmd.status === 'requested' || cmd.status === 'dispatched') {
        return cmd;
      }
      if (cmd.status === 'executed' && cmd.completedAt && now - cmd.completedAt < recentWindowMs) {
        return cmd;
      }
    }
    return null;
  }

  /**
   * Enqueues a real command for Android native execution.
   * NEVER fabricates 'executed' when no Android terminal has acknowledged it.
   */
  public static enqueueCommand(input: {
    sessionId: string;
    actionType: string;
    params: Record<string, any>;
    requiresConfirmation?: boolean;
    requiredCapability?: string;
    targetDeviceId?: string;
    timeoutMs?: number;
    dedupeSignature?: string;
  }): AndroidQueuedCommand {
    const now = Date.now();
    this.expireStaleCommands(now);
    const timeoutMs =
      typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs)
        ? Math.max(MIN_COMMAND_TIMEOUT_MS, Math.min(MAX_COMMAND_TIMEOUT_MS, Math.round(input.timeoutMs)))
        : input.actionType === 'screen_interaction'
          ? 25_000
          : DEFAULT_COMMAND_TIMEOUT_MS;

    const activeDevices = this.getActiveDevices(input.sessionId);
    const targetDevice = input.targetDeviceId
      ? activeDevices.find((d) => d.deviceId === input.targetDeviceId)
      : activeDevices[0];

    const id = `cmd_${now}_${crypto.randomBytes(6).toString('hex')}`;

    if (!targetDevice) {
      const unsupportedCmd: AndroidQueuedCommand = {
        id,
        sessionId: input.sessionId,
        actionType: input.actionType,
        params: this.redactCommandParams(input.params),
        status: 'unsupported',
        requiresConfirmation: Boolean(input.requiresConfirmation),
        requestedAt: now,
        expiresAt: now + timeoutMs,
        timeoutMs,
        dedupeSignature: input.dedupeSignature,
        completedAt: now,
        errorCode: 'ANDROID_CLIENT_DISCONNECTED',
        errorMessage: 'Aucun terminal Android appairé en ligne pour exécuter cette commande.',
      };
      this.storeCommand(unsupportedCmd);
      return unsupportedCmd;
    }

    if (
      input.requiredCapability &&
      targetDevice.capabilities.length > 0 &&
      !targetDevice.capabilities.includes(input.requiredCapability)
    ) {
      const unsupportedCap: AndroidQueuedCommand = {
        id,
        sessionId: input.sessionId,
        targetDeviceId: targetDevice.deviceId,
        actionType: input.actionType,
        params: this.redactCommandParams(input.params),
        status: 'unsupported',
        requiresConfirmation: Boolean(input.requiresConfirmation),
        requestedAt: now,
        expiresAt: now + timeoutMs,
        timeoutMs,
        dedupeSignature: input.dedupeSignature,
        completedAt: now,
        errorCode: 'CAPABILITY_UNSUPPORTED',
        errorMessage: `Le terminal ${targetDevice.deviceModel} ne prend pas en charge la capacité "${input.requiredCapability}".`,
      };
      this.storeCommand(unsupportedCap);
      return unsupportedCap;
    }

    const cmd: AndroidQueuedCommand = {
      id,
      sessionId: input.sessionId,
      targetDeviceId: targetDevice.deviceId,
      actionType: input.actionType,
      params: input.params,
      status: 'requested',
      requiresConfirmation: Boolean(input.requiresConfirmation),
      requestedAt: now,
      expiresAt: now + timeoutMs,
      timeoutMs,
      dedupeSignature: input.dedupeSignature,
    };
    this.storeCommand(cmd);
    return cmd;
  }

  /**
   * Native Android client polls for commands and transitions 'requested' -> 'dispatched'.
   */
  public static pollPendingCommands(sessionId: string, deviceId?: string): AndroidQueuedCommand[] {
    const now = Date.now();
    if (deviceId) {
      this.heartbeat(deviceId, sessionId);
    }
    this.expireStaleCommands(now);

    const result: AndroidQueuedCommand[] = [];
    for (const id of this.commandOrder) {
      const cmd = this.commands.get(id);
      if (!cmd) continue;
      if (cmd.sessionId !== sessionId) continue;
      if (cmd.targetDeviceId && deviceId && cmd.targetDeviceId !== deviceId) continue;

      if (cmd.status === 'requested') {
        cmd.status = 'dispatched';
        cmd.dispatchedAt = now;
        result.push(cmd);
      }
    }
    return result;
  }

  /**
   * Native Android client acknowledges execution outcome: executed | failed | expired | unsupported.
   */
  public static acknowledgeCommand(
    commandId: string,
    sessionId: string,
    outcome: {
      status: 'executed' | 'failed' | 'expired' | 'unsupported';
      errorCode?: string;
      errorMessage?: string;
      resultPayload?: Record<string, any>;
    },
  ): AndroidQueuedCommand | null {
    const now = Date.now();
    this.expireStaleCommands(now);
    const cmd = this.commands.get(commandId);
    if (!cmd || cmd.sessionId !== sessionId) return null;

    if (cmd.status === 'expired' && outcome.status !== 'expired') {
      return cmd;
    }

    cmd.status = outcome.status;
    cmd.completedAt = now;
    if (outcome.errorCode) cmd.errorCode = outcome.errorCode;
    if (outcome.errorMessage) cmd.errorMessage = outcome.errorMessage;
    if (outcome.resultPayload) cmd.resultPayload = this.redactCommandParams(outcome.resultPayload);
    return cmd;
  }

  public static getCommand(commandId: string, sessionId: string): AndroidQueuedCommand | null {
    this.expireStaleCommands();
    const cmd = this.commands.get(commandId);
    if (!cmd || cmd.sessionId !== sessionId) return null;
    return {
      ...cmd,
      params: this.redactCommandParams(cmd.params),
    };
  }

  public static listCommands(sessionId: string, limit = 50): AndroidQueuedCommand[] {
    this.expireStaleCommands();
    const items: AndroidQueuedCommand[] = [];
    for (let i = this.commandOrder.length - 1; i >= 0 && items.length < limit; i--) {
      const cmd = this.commands.get(this.commandOrder[i]);
      if (cmd && cmd.sessionId === sessionId) {
        items.push({
          ...cmd,
          params: this.redactCommandParams(cmd.params),
        });
      }
    }
    return items;
  }

  /**
   * Strips PII (phone numbers, message bodies, coordinates) from logged/returned metadata.
   */
  private static redactCommandParams(params: Record<string, any>): Record<string, any> {
    const sanitized: Record<string, any> = {};
    for (const [k, v] of Object.entries(params || {})) {
      if (['message', 'body', 'text', 'phoneNumber', 'recipient', 'code', 'pin', 'textValue'].includes(k)) {
        sanitized[k] = '[REDACTED_PII]';
      } else {
        sanitized[k] = v;
      }
    }
    return sanitized;
  }

  private static storeCommand(cmd: AndroidQueuedCommand): void {
    this.commands.set(cmd.id, cmd);
    this.commandOrder.push(cmd.id);
    if (this.commandOrder.length > 500) {
      const oldest = this.commandOrder.shift();
      if (oldest) this.commands.delete(oldest);
    }
  }
}
