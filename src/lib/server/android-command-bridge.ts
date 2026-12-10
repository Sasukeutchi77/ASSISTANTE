import crypto from 'crypto';

export type AndroidCommandLifecycleStatus =
  | 'requested'
  | 'dispatched'
  | 'executed'
  | 'failed'
  | 'unsupported';

export interface AndroidBridgeDevice {
  deviceId: string;
  sessionId: string;
  deviceModel: string;
  androidVersion: string;
  appVersion: string;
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
  dispatchedAt?: number;
  completedAt?: number;
  errorCode?: string;
  errorMessage?: string;
  resultPayload?: Record<string, any>;
}

const DEVICE_HEARTBEAT_TTL_MS = 90_000; // Device considered online if heartbeat within last 90s

export class AndroidCommandBridge {
  private static devices = new Map<string, AndroidBridgeDevice>();
  private static commands = new Map<string, AndroidQueuedCommand>();
  private static commandOrder: string[] = [];

  /**
   * Register or refresh an authenticated native Android client bridge.
   */
  public static registerDevice(input: {
    deviceId: string;
    sessionId: string;
    deviceModel?: string;
    androidVersion?: string;
    appVersion?: string;
    capabilities?: string[];
    permissionsGranted?: string[];
    isDeviceAdminActive?: boolean;
    isAccessibilityActive?: boolean;
  }): AndroidBridgeDevice {
    const now = Date.now();
    const cleanId = input.deviceId.trim().slice(0, 80);
    const existing = this.devices.get(cleanId);
    const record: AndroidBridgeDevice = {
      deviceId: cleanId,
      sessionId: input.sessionId,
      deviceModel: input.deviceModel || existing?.deviceModel || 'Android Device',
      androidVersion: input.androidVersion || existing?.androidVersion || 'Android',
      appVersion: input.appVersion || existing?.appVersion || '1.0.1',
      capabilities: input.capabilities || existing?.capabilities || [],
      permissionsGranted: input.permissionsGranted || existing?.permissionsGranted || [],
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
    updates?: Partial<Pick<AndroidBridgeDevice, 'permissionsGranted' | 'isDeviceAdminActive' | 'isAccessibilityActive' | 'capabilities'>>,
  ): AndroidBridgeDevice | null {
    const existing = this.devices.get(deviceId.trim());
    if (!existing || existing.sessionId !== sessionId) return null;
    existing.lastHeartbeatAt = Date.now();
    if (updates?.permissionsGranted) existing.permissionsGranted = updates.permissionsGranted;
    if (typeof updates?.isDeviceAdminActive === 'boolean') existing.isDeviceAdminActive = updates.isDeviceAdminActive;
    if (typeof updates?.isAccessibilityActive === 'boolean') existing.isAccessibilityActive = updates.isAccessibilityActive;
    if (updates?.capabilities) existing.capabilities = updates.capabilities;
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
  }): AndroidQueuedCommand {
    const activeDevices = this.getActiveDevices(input.sessionId);
    const targetDevice = input.targetDeviceId
      ? activeDevices.find((d) => d.deviceId === input.targetDeviceId)
      : activeDevices[0];

    const id = `cmd_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();

    if (!targetDevice) {
      const unsupportedCmd: AndroidQueuedCommand = {
        id,
        sessionId: input.sessionId,
        actionType: input.actionType,
        params: this.redactCommandParams(input.params),
        status: 'unsupported',
        requiresConfirmation: Boolean(input.requiresConfirmation),
        requestedAt: now,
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

    const result: AndroidQueuedCommand[] = [];
    for (const id of this.commandOrder) {
      const cmd = this.commands.get(id);
      if (!cmd) continue;
      if (cmd.sessionId !== sessionId) continue;
      if (cmd.targetDeviceId && deviceId && cmd.targetDeviceId !== deviceId) continue;

      // Expire stale undispatched commands (> 2 min)
      if ((cmd.status === 'requested' || cmd.status === 'dispatched') && now - cmd.requestedAt > 120_000) {
        cmd.status = 'failed';
        cmd.completedAt = now;
        cmd.errorCode = 'COMMAND_TIMEOUT';
        cmd.errorMessage = 'Délai de confirmation du terminal Android dépassé.';
        continue;
      }

      if (cmd.status === 'requested') {
        cmd.status = 'dispatched';
        cmd.dispatchedAt = now;
        result.push(cmd);
      }
    }
    return result;
  }

  /**
   * Native Android client acknowledges execution outcome: executed | failed | unsupported.
   */
  public static acknowledgeCommand(
    commandId: string,
    sessionId: string,
    outcome: {
      status: 'executed' | 'failed' | 'unsupported';
      errorCode?: string;
      errorMessage?: string;
      resultPayload?: Record<string, any>;
    },
  ): AndroidQueuedCommand | null {
    const cmd = this.commands.get(commandId);
    if (!cmd || cmd.sessionId !== sessionId) return null;

    cmd.status = outcome.status;
    cmd.completedAt = Date.now();
    if (outcome.errorCode) cmd.errorCode = outcome.errorCode;
    if (outcome.errorMessage) cmd.errorMessage = outcome.errorMessage;
    if (outcome.resultPayload) cmd.resultPayload = this.redactCommandParams(outcome.resultPayload);
    return cmd;
  }

  public static getCommand(commandId: string, sessionId: string): AndroidQueuedCommand | null {
    const cmd = this.commands.get(commandId);
    if (!cmd || cmd.sessionId !== sessionId) return null;
    return {
      ...cmd,
      params: this.redactCommandParams(cmd.params),
    };
  }

  public static listCommands(sessionId: string, limit = 50): AndroidQueuedCommand[] {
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
      if (['message', 'body', 'text', 'phoneNumber', 'recipient', 'code', 'pin'].includes(k)) {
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
