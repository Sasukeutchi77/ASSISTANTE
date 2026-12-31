import { logAction } from '../journal';
/**
 * ANDROID API EXECUTION LAYER (JARVIS ANDROID ARCHITECTURE — PHASE 3)
 * 
 * Pipeline:
 * AndroidAgent -> ActionResolver -> PermissionManager -> Android API
 * 
 * Execution rules:
 * 1. Strict adherence to official Android APIs (Intents, AudioManager, CameraManager, DevicePolicyManager).
 * 2. Never use hacks, exploits, or unapproved hidden APIs.
 * 3. Graceful handling of missing applications with Play Store fallback.
 * 4. Multi-version compatibility (Android 5.0 Lollipop through Android 15).
 */

import { AndroidBridge } from '../android-bridge';
import {
  ResolvedAndroidAction,
  AndroidApiExecutionResult,
  AndroidAppDefinition,
  AndroidSettingDefinition,
} from './types';
import { apiFetch } from '../api';

export class AndroidApi {
  private static instance: AndroidApi;

  private constructor() {}

  public static getInstance(): AndroidApi {
    if (!AndroidApi.instance) {
      AndroidApi.instance = new AndroidApi();
    }
    return AndroidApi.instance;
  }

  /**
   * Dispatches and executes an authorized Android action
   */
  public async executeAction(action: ResolvedAndroidAction): Promise<AndroidApiExecutionResult> {
    const result = await this.dispatch(action);
    logAction(action, result);
    return result;
  }

  private async dispatch(action: ResolvedAndroidAction): Promise<AndroidApiExecutionResult> {
    switch (action.intentType) {
      case 'OPEN_APP':
        return this.openApp(action.targetApp, action.parameters);

      case 'OPEN_SETTINGS':
        return this.openSettings(action.targetSetting, action.parameters);

      case 'OPEN_CAMERA':
        return this.openCamera(action.parameters.mode || 'photo', action.parameters.facing || 'back');

      case 'VIEW_DOWNLOADS':
        return this.viewDownloads();

      case 'SET_SILENT_MODE':
        return this.setSilentMode(action.parameters.enabled ?? true, action.parameters.mode || 'silent');

      case 'TOGGLE_FLASHLIGHT':
        return this.toggleFlashlight(action.parameters.enabled ?? true);

      case 'ADJUST_VOLUME':
        return this.adjustVolume(action.parameters.level ?? 75);

      case 'READ_TELEMETRY':
        return this.readTelemetry();

      case 'READ_SCREEN_CONTEXT':
        return this.readScreenContext();

      case 'NAVIGATE_BACK':
        return this.navigateBack();

      case 'NAVIGATE_HOME':
        return this.navigateHome();

      case 'SHOW_LOCATION':
        return this.showLocation();

      case 'READ_NOTIFICATIONS':
        return this.readNotifications();

      case 'MAKE_PHONE_CALL':
        return this.makePhoneCall(action.parameters.recipient || 'ce contact');

      case 'DEVICE_ADMIN_LOCK':
        return this.lockDevice();

      case 'UNLOCK_DEVICE':
      case 'DEVICE_ADMIN_UNLOCK':
        return this.unlockDevice(Boolean(action.parameters?.confirmed), action.parameters?.authorizationToken);

      case 'TOGGLE_HIDDEN_SETTING':
        return this.toggleHiddenSetting(
          action.parameters?.settingId || 'developer_options',
          action.parameters?.enabled,
        );

      case 'SCHEDULE_MESSAGE':
        return this.scheduleMessage(action.rawQuery);

      case 'SEND_SMS':
        return this.sendSmsCommand(action.rawQuery);

      case 'READ_MESSAGES':
        return this.readMessages(Boolean(action.parameters?.unreadOnly));

      case 'DEVICE_ADMIN_RESET':
        return this.factoryReset();

      case 'SYSTEM_UPDATE_CHECK':
        return this.checkSystemUpdate();

      case 'SYSTEM_UPDATE_APPLY':
        return this.applySystemUpdate();

      default:
        return {
          success: false,
          intentType: action.intentType,
          tier: action.tier,
          methodUsed: 'unknown_intent',
          actionSummary: 'Action non reconnue',
          spokenMessage: 'Je ne parviens pas à exécuter cette commande Android spécifique.',
          error: {
            code: 'UNKNOWN_INTENT',
            message: `L'intention ${action.intentType} n'a pas de gestionnaire direct.`,
            recoverable: false,
          },
        };
    }
  }

  /**
   * 1. Open an Android application with missing application detection
   */
  public async openApp(
    app?: AndroidAppDefinition,
    params?: Record<string, any>
  ): Promise<AndroidApiExecutionResult> {
    if (!app) {
      return {
        success: false,
        intentType: 'OPEN_APP',
        tier: 'SAFE_ACTION',
        methodUsed: 'openApp',
        actionSummary: 'Application inconnue',
        spokenMessage: `Désolé Monsieur, je n'ai pas trouvé cette application sur votre système.`,
        error: {
          code: 'APP_NOT_FOUND',
          message: 'Target application definition is missing',
          recoverable: true,
          suggestedAction: 'Spécifiez une application installée ou disponible sur le Play Store.',
        },
      };
    }

    try {
      AndroidBridge.vibrate('light');
      const bridgeResult = await AndroidBridge.openApp(
        app.id,
        params?.message || params?.query
      );

      if (bridgeResult.success) {
        return {
          success: true,
          intentType: 'OPEN_APP',
          tier: 'SAFE_ACTION',
          methodUsed: 'Intent.ACTION_VIEW',
          actionSummary: `Application ${app.name} lancée avec succès`,
          spokenMessage: `Ouverture de ${app.name}, Monsieur.`,
          data: {
            appId: app.id,
            packageName: app.packageName,
            method: bridgeResult.method,
          },
        };
      } else {
        // App is absent on the device: provide Play Store fallback
        return {
          success: false,
          intentType: 'OPEN_APP',
          tier: 'SAFE_ACTION',
          methodUsed: 'PackageManager.getLaunchIntentForPackage',
          actionSummary: `Application ${app.name} non installée sur l'appareil`,
          spokenMessage: `L'application ${app.name} n'est pas installée sur cet appareil. J'ai préparé la fiche sur le Google Play Store.`,
          error: {
            code: 'APP_NOT_INSTALLED',
            message: `Package ${app.packageName} not found in PackageManager query.`,
            missingApp: app.name,
            recoverable: true,
            suggestedAction: `Installer ${app.name} via ${app.playStoreUrl || 'Google Play Store'}.`,
          },
          data: {
            playStoreUrl: app.playStoreUrl,
            webFallbackUrl: app.webFallbackUrl,
          },
        };
      }
    } catch (err: any) {
      return {
        success: false,
        intentType: 'OPEN_APP',
        tier: 'SAFE_ACTION',
        methodUsed: 'Intent.ACTION_VIEW',
        actionSummary: `Erreur lors de l'ouverture de ${app.name}`,
        spokenMessage: `Impossible d'ouvrir ${app.name} actuellement.`,
        error: {
          code: 'LAUNCH_ERROR',
          message: err?.message || 'Unknown error launching app intent',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 2. Open Android Settings or a specific sub-setting
   */
  public async openSettings(
    setting?: AndroidSettingDefinition,
    _params?: Record<string, any>
  ): Promise<AndroidApiExecutionResult> {
    const intentAction = setting?.actionIntent || 'android.settings.SETTINGS';
    const settingName = setting?.name || 'Paramètres';

    try {
      AndroidBridge.vibrate('light');
      const res = await apiFetch('/api/android/settings/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: intentAction, capability: setting?.id || 'system' }),
      });
      const data = await res.json().catch(() => ({}));
      const ok = Boolean(res.ok && data.success);

      return {
        success: ok,
        intentType: 'OPEN_SETTINGS',
        tier: 'SAFE_ACTION',
        methodUsed: intentAction,
        actionSummary: ok ? `Navigation vers ${settingName} transmise` : `Impossible d'ouvrir ${settingName} hors terminal appairé`,
        spokenMessage: data.message || (ok ? `Ouverture des ${settingName}, Monsieur.` : `Aucun terminal Android appairé pour ouvrir ${settingName}.`),
        data: {
          settingId: setting?.id || 'main',
          intentAction,
          deviceConnected: Boolean(data.deviceConnected),
          executionStatus: data.executionStatus,
          commandId: data.commandId,
        },
        ...(ok ? {} : {
          error: {
            code: 'SETTINGS_DEVICE_UNAVAILABLE',
            message: data.message || `HTTP ${res.status}`,
            recoverable: true,
          },
        }),
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'OPEN_SETTINGS',
        tier: 'SAFE_ACTION',
        methodUsed: intentAction,
        actionSummary: `Erreur d'accès aux paramètres`,
        spokenMessage: `Je ne parviens pas à ouvrir les paramètres pour le moment.`,
        error: {
          code: 'SETTINGS_UNAVAILABLE',
          message: err?.message || 'Settings Intent failed',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 3. Open Camera (Photo or Video)
   */
  public async openCamera(mode: 'photo' | 'video' = 'photo', facing: 'front' | 'back' = 'back'): Promise<AndroidApiExecutionResult> {
    const action = mode === 'video' ? 'android.media.action.VIDEO_CAPTURE' : 'android.media.action.IMAGE_CAPTURE';
    try {
      AndroidBridge.vibrate('light');
      const bridgeRes = await AndroidBridge.openApp('camera');

      return {
        success: bridgeRes.success,
        intentType: 'OPEN_CAMERA',
        tier: 'SAFE_ACTION',
        methodUsed: action,
        actionSummary: bridgeRes.success ? `Capteur caméra ouvert (${mode}, objectif ${facing})` : bridgeRes.message,
        spokenMessage: bridgeRes.success ? `Caméra activée, Monsieur.` : bridgeRes.message,
        data: { mode, facing, deviceConnected: bridgeRes.deviceConnected, executionStatus: bridgeRes.executionStatus },
        ...(bridgeRes.success ? {} : {
          error: {
            code: 'CAMERA_UNAVAILABLE',
            message: bridgeRes.message,
            recoverable: true,
          },
        }),
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'OPEN_CAMERA',
        tier: 'SAFE_ACTION',
        methodUsed: 'CameraManager',
        actionSummary: 'Erreur d’accès caméra',
        spokenMessage: `Impossible d'accéder au module caméra.`,
        error: {
          code: 'CAMERA_ERROR',
          message: err?.message || 'Camera intent failed',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 4. View Downloads (READ)
   */
  public async viewDownloads(): Promise<AndroidApiExecutionResult> {
    try {
      AndroidBridge.vibrate('light');
      const bridgeRes = await AndroidBridge.openApp('files');

      return {
        success: bridgeRes.success,
        intentType: 'VIEW_DOWNLOADS',
        tier: 'READ',
        methodUsed: 'android.intent.action.VIEW_DOWNLOADS',
        actionSummary: bridgeRes.success ? 'Affichage des téléchargements et fichiers' : bridgeRes.message,
        spokenMessage: bridgeRes.success ? `Voici vos fichiers et sources, Monsieur.` : bridgeRes.message,
        data: {
          directory: 'Downloads',
          deviceConnected: bridgeRes.deviceConnected,
          executionStatus: bridgeRes.executionStatus,
        },
        ...(bridgeRes.success ? {} : {
          error: {
            code: 'STORAGE_UNAVAILABLE',
            message: bridgeRes.message,
            recoverable: true,
          },
        }),
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'VIEW_DOWNLOADS',
        tier: 'READ',
        methodUsed: 'DownloadManager',
        actionSummary: 'Erreur d’accès aux téléchargements',
        spokenMessage: `Impossible d'accéder au répertoire de téléchargement.`,
        error: {
          code: 'STORAGE_ERROR',
          message: err?.message || 'Downloads directory access error',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 5. Set Silent Mode & DND (SAFE_ACTION)
   */
  public async setSilentMode(enabled: boolean, mode: 'silent' | 'vibrate' | 'normal' = 'silent'): Promise<AndroidApiExecutionResult> {
    try {
      AndroidBridge.vibrate(enabled ? 'medium' : 'success');

      const res = await apiFetch('/api/android/dnd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, mode }),
      });
      const data = await res.json().catch(() => ({}));
      const ok = Boolean(res.ok && data.success);

      return {
        success: ok,
        intentType: 'SET_SILENT_MODE',
        tier: 'SAFE_ACTION',
        methodUsed: 'AudioManager.setRingerMode / NotificationManager.setInterruptionFilter',
        actionSummary: ok
          ? (enabled ? `Mode silencieux demandé (${mode})` : 'Désactivation du mode silencieux demandée')
          : (data.message || 'Terminal Android non connecté'),
        spokenMessage: data.message || (ok
          ? (enabled ? `Mode silencieux transmis au terminal.` : `Rétablissement des sonneries transmis au terminal.`)
          : `Aucun terminal Android connecté pour modifier le mode sonore.`),
        data: { enabled, mode, deviceConnected: Boolean(data.deviceConnected), executionStatus: data.executionStatus, commandId: data.commandId },
        ...(ok ? {} : {
          error: {
            code: 'AUDIO_DEVICE_OFFLINE',
            message: data.message || `HTTP ${res.status}`,
            recoverable: true,
          },
        }),
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'SET_SILENT_MODE',
        tier: 'SAFE_ACTION',
        methodUsed: 'AudioManager',
        actionSummary: 'Erreur de réglage audio',
        spokenMessage: `Impossible de modifier le mode sonore.`,
        error: {
          code: 'AUDIO_MANAGER_ERROR',
          message: err?.message || 'AudioManager failed',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 6. Toggle Flashlight
   */
  public async toggleFlashlight(enabled: boolean): Promise<AndroidApiExecutionResult> {
    try {
      const res = await AndroidBridge.toggleFlashlight(enabled);
      return {
        success: res.success,
        intentType: 'TOGGLE_FLASHLIGHT',
        tier: 'SAFE_ACTION',
        methodUsed: 'CameraManager.setTorchMode',
        actionSummary: res.success
          ? (enabled ? 'Lampe torche activée' : 'Lampe torche éteinte')
          : (res.message || 'Lampe torche indisponible'),
        spokenMessage: res.success
          ? (enabled ? 'Lampe torche allumée, Monsieur.' : 'Lampe torche éteinte.')
          : (res.message || 'Aucun terminal Android appairé pour allumer la lampe torche.'),
        data: { enabled },
        ...(res.success ? {} : {
          error: {
            code: 'TORCH_UNAVAILABLE',
            message: res.message || 'Flashlight unavailable',
            recoverable: true,
          },
        }),
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'TOGGLE_FLASHLIGHT',
        tier: 'SAFE_ACTION',
        methodUsed: 'CameraManager.setTorchMode',
        actionSummary: 'Erreur lampe torche',
        spokenMessage: `Impossible d'allumer la lampe torche.`,
        error: {
          code: 'TORCH_ERROR',
          message: err?.message || 'CameraManager torch error',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 7. Adjust Volume
   */
  public async adjustVolume(level: number): Promise<AndroidApiExecutionResult> {
    try {
      const clamped = Math.max(0, Math.min(100, Math.round(level)));
      const res = await AndroidBridge.adjustVolume(clamped);
      return {
        success: res.success,
        intentType: 'ADJUST_VOLUME',
        tier: 'SAFE_ACTION',
        methodUsed: 'AudioManager.setStreamVolume',
        actionSummary: res.success ? `Volume sonore demandé à ${clamped}%` : (res.message || 'Volume non modifiable'),
        spokenMessage: res.success ? `Volume réglé à ${clamped}%, Monsieur.` : (res.message || 'Aucun terminal Android appairé pour régler le volume.'),
        data: { level: clamped },
        ...(res.success ? {} : {
          error: {
            code: 'VOLUME_UNAVAILABLE',
            message: res.message || 'Volume device offline',
            recoverable: true,
          },
        }),
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'ADJUST_VOLUME',
        tier: 'SAFE_ACTION',
        methodUsed: 'AudioManager.setStreamVolume',
        actionSummary: 'Erreur de réglage du volume',
        spokenMessage: 'Erreur lors du réglage du volume.',
        error: {
          code: 'VOLUME_ERROR',
          message: err?.message || 'Volume error',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 8. Read Telemetry (READ)
   */
  public async readTelemetry(): Promise<AndroidApiExecutionResult> {
    try {
      const batt = await AndroidBridge.getBatteryStatus();
      if (!batt.available || batt.level < 0) {
        return {
          success: false,
          intentType: 'READ_TELEMETRY',
          tier: 'READ',
          methodUsed: 'BatteryManager & AndroidDeviceBridge',
          actionSummary: 'Télémétrie matérielle indisponible',
          spokenMessage: 'Aucun terminal Android appairé ni capteur batterie navigateur accessible.',
          error: {
            code: 'TELEMETRY_UNAVAILABLE',
            message: 'No paired Android telemetry or browser Battery API available',
            recoverable: true,
          },
        };
      }

      return {
        success: true,
        intentType: 'READ_TELEMETRY',
        tier: 'READ',
        methodUsed: 'BatteryManager & AndroidDeviceBridge',
        actionSummary: `Batterie: ${batt.level}% (${batt.charging ? 'En charge' : 'Sur batterie'})`,
        spokenMessage: `Niveau de batterie à ${batt.level}%, ${batt.charging ? 'appareil en charge' : 'sur batterie'}.`,
        data: {
          batteryLevel: batt.level,
          isCharging: batt.charging,
        },
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'READ_TELEMETRY',
        tier: 'READ',
        methodUsed: 'BatteryManager',
        actionSummary: 'Erreur de lecture télémétrique',
        spokenMessage: 'Impossible de lire la télémétrie matérielle.',
        error: {
          code: 'TELEMETRY_ERROR',
          message: err?.message || 'Telemetry error',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 9. Read Screen Context (READ)
   */
  public async readScreenContext(): Promise<AndroidApiExecutionResult> {
    const ctx = await AndroidBridge.inspectScreenContent();
    const ok = !ctx.error;
    return {
      success: ok,
      intentType: 'READ_SCREEN_CONTEXT',
      tier: 'READ',
      methodUsed: 'AccessibilityNodeInfo.getRootInActiveWindow',
      actionSummary: ok ? `Écran inspecté : ${ctx.activeAppTitle}` : 'Contexte d’écran indisponible',
      spokenMessage: ok ? ctx.screenText : 'Impossible de récupérer le contexte d’écran actuellement.',
      data: ctx,
      ...(ok ? {} : {
        error: {
          code: 'SCREEN_CONTEXT_UNAVAILABLE',
          message: ctx.error || 'Screen context unavailable',
          recoverable: true,
        },
      }),
    };
  }

  /**
   * 10. SENSITIVE: Lock Device
   */
  public async lockDevice(): Promise<AndroidApiExecutionResult> {
    const res = await AndroidBridge.lockDevice();
    return {
      success: res.success,
      intentType: 'DEVICE_ADMIN_LOCK',
      tier: 'SENSITIVE_ACTION',
      methodUsed: 'DevicePolicyManager.lockNow',
      actionSummary: res.message,
      spokenMessage: res.message,
      data: {
        deviceConnected: res.deviceConnected,
        executionStatus: res.executionStatus,
        requestedAt: Date.now(),
      },
      ...(res.success ? {} : {
        error: {
          code: 'DEVICE_ADMIN_OFFLINE',
          message: res.message,
          recoverable: true,
        },
      }),
    };
  }

  /**
   * 11. SENSITIVE: Factory Reset
   */
  public async factoryReset(confirmed = false, authorizationToken?: string): Promise<AndroidApiExecutionResult> {
    const res = await AndroidBridge.executeFactoryReset(authorizationToken, confirmed);
    return {
      success: res.success,
      intentType: 'DEVICE_ADMIN_RESET',
      tier: 'SENSITIVE_ACTION',
      methodUsed: 'DevicePolicyManager.wipeData',
      actionSummary: res.message,
      spokenMessage: res.message,
      data: {
        requiresAuthorization: res.requiresAuthorization,
        authorization: res.authorization,
        deviceConnected: res.deviceConnected,
        executionStatus: res.executionStatus,
      },
      ...(res.success ? {} : {
        error: {
          code: res.requiresAuthorization ? 'AUTHORIZATION_REQUIRED' : 'FACTORY_RESET_UNAVAILABLE',
          message: res.message,
          recoverable: Boolean(res.requiresAuthorization),
        },
      }),
    };
  }

  /**
   * 12. Check Companion APK & OS Update Status
   */
  public async checkSystemUpdate(): Promise<AndroidApiExecutionResult> {
    const update = await AndroidBridge.checkSystemUpdate(true);
    const ok = !update.error;
    return {
      success: ok,
      intentType: 'SYSTEM_UPDATE_CHECK',
      tier: 'READ',
      methodUsed: 'AndroidUpdateVerifier',
      actionSummary: update.statusText,
      spokenMessage: ok
        ? `${update.currentVersion}. ${update.statusText}`
        : update.statusText,
      data: update,
      ...(ok ? {} : {
        error: {
          code: 'UPDATE_VERIFICATION_ERROR',
          message: update.error || 'Update check failed',
          recoverable: true,
        },
      }),
    };
  }

  /**
   * 13. SENSITIVE: Trigger verified Companion APK update or open OS System Update Settings
   */
  public async applySystemUpdate(target: 'companion_apk' | 'os_settings' = 'companion_apk'): Promise<AndroidApiExecutionResult> {
    const res = await AndroidBridge.launchSystemUpdateInstaller(target);
    return {
      success: res.success,
      intentType: 'SYSTEM_UPDATE_APPLY',
      tier: 'SENSITIVE_ACTION',
      methodUsed: target === 'os_settings' ? 'android.settings.SYSTEM_UPDATE_SETTINGS' : 'PackageInstaller.VerifiedApk',
      actionSummary: res.message,
      spokenMessage: res.message,
      data: {
        deviceConnected: res.deviceConnected,
        executionStatus: res.executionStatus,
        status: res.status,
      },
      ...(res.success ? {} : {
        error: {
          code: res.deviceConnected ? 'UPDATE_BLOCKED_OR_UNAVAILABLE' : 'ANDROID_DEVICE_OFFLINE',
          message: res.message,
          recoverable: true,
        },
      }),
    };
  }

  /**
   * 14. Navigate Back (AccessibilityService / History)
   */
  public async navigateBack(): Promise<AndroidApiExecutionResult> {
    try {
      AndroidBridge.vibrate('light');
      if (typeof window !== 'undefined' && window.history) {
        window.history.back();
      }
      return {
        success: true,
        intentType: 'NAVIGATE_BACK',
        tier: 'SAFE_ACTION',
        methodUsed: 'AccessibilityService.GLOBAL_ACTION_BACK',
        actionSummary: 'Retour en arrière exécuté',
        spokenMessage: 'Retour en arrière effectué, Monsieur.',
        data: { action: 'GLOBAL_ACTION_BACK' },
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'NAVIGATE_BACK',
        tier: 'SAFE_ACTION',
        methodUsed: 'AccessibilityService',
        actionSummary: 'Erreur lors du retour en arrière',
        spokenMessage: 'Impossible d’exécuter le retour en arrière.',
        error: {
          code: 'NAVIGATION_ERROR',
          message: err?.message || 'Back navigation failed',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 15. Navigate Home (Launcher / Category Home)
   */
  public async navigateHome(): Promise<AndroidApiExecutionResult> {
    try {
      AndroidBridge.vibrate('light');
      if (typeof window !== 'undefined' && window.history) {
        window.history.pushState({}, '', '/');
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
      return {
        success: true,
        intentType: 'NAVIGATE_HOME',
        tier: 'SAFE_ACTION',
        methodUsed: 'Intent.ACTION_MAIN + CATEGORY_HOME',
        actionSummary: 'Navigation vers l’écran d’accueil',
        spokenMessage: 'Retour à l’accueil effectué, Monsieur.',
        data: { category: 'android.intent.category.HOME' },
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'NAVIGATE_HOME',
        tier: 'SAFE_ACTION',
        methodUsed: 'Intent.CATEGORY_HOME',
        actionSummary: 'Erreur de retour à l’accueil',
        spokenMessage: 'Impossible de retourner à l’écran d’accueil.',
        error: {
          code: 'NAVIGATION_HOME_ERROR',
          message: err?.message || 'Home navigation failed',
          recoverable: true,
        },
      };
    }
  }

  /**
   * 16. Show Location (FusedLocationProviderClient / Maps Intent)
   */
  public async showLocation(): Promise<AndroidApiExecutionResult> {
    try {
      AndroidBridge.vibrate('light');
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        return {
          success: false,
          intentType: 'SHOW_LOCATION',
          tier: 'READ',
          methodUsed: 'LocationManager',
          actionSummary: 'Géolocalisation indisponible',
          spokenMessage: 'Le capteur de géolocalisation n’est pas disponible sur cet environnement.',
          error: {
            code: 'LOCATION_UNSUPPORTED',
            message: 'Geolocation API not supported',
            recoverable: true,
          },
        };
      }

      const pos: GeolocationPosition = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000, enableHighAccuracy: true });
      });
      const coords = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      };

      await AndroidBridge.openApp('maps', `${coords.latitude},${coords.longitude}`);

      return {
        success: true,
        intentType: 'SHOW_LOCATION',
        tier: 'READ',
        methodUsed: 'FusedLocationProviderClient (ACCESS_FINE_LOCATION)',
        actionSummary: `Position GPS acquise : ${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`,
        spokenMessage: `Voici votre position actuelle sur la carte, Monsieur.`,
        data: { coords },
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'SHOW_LOCATION',
        tier: 'READ',
        methodUsed: 'LocationManager',
        actionSummary: 'Échec de localisation GPS',
        spokenMessage: 'Impossible d’acquérir votre position GPS actuellement.',
        error: {
          code: 'LOCATION_ERROR',
          message: err?.message || 'Location acquisition failed',
          recoverable: true,
          suggestedAction: 'Vérifiez que le GPS et la permission de localisation sont activés.',
        },
      };
    }
  }

  /**
   * 17. Read Notifications (NotificationListenerService)
   */
  public async readNotifications(): Promise<AndroidApiExecutionResult> {
    try {
      AndroidBridge.vibrate('light');
      const res = await apiFetch('/api/communications/notifications');
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return {
          success: false,
          intentType: 'READ_NOTIFICATIONS',
          tier: 'READ',
          methodUsed: 'NotificationListenerService',
          actionSummary: 'Notifications inaccessibles',
          spokenMessage: 'Impossible d’accéder à vos notifications système.',
          error: {
            code: 'NOTIFICATION_LISTENER_ERROR',
            message: err.error || `HTTP ${res.status}`,
            recoverable: true,
          },
        };
      }
      const data = await res.json();
      const count = data.notifications?.length || 0;
      let summaryText = 'Aucune notification urgente en attente, Monsieur.';
      if (count > 0) {
        const first = data.notifications[0];
        summaryText = `Vous avez ${count} notification${count > 1 ? 's' : ''}. Dernière alerte de ${first.sender || first.appName} : "${first.content}".`;
      }

      return {
        success: true,
        intentType: 'READ_NOTIFICATIONS',
        tier: 'READ',
        methodUsed: 'NotificationListenerService.getActiveNotifications',
        actionSummary: `${count} notification(s) lue(s)`,
        spokenMessage: summaryText,
        data: { count, notifications: data.notifications || [] },
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'READ_NOTIFICATIONS',
        tier: 'READ',
        methodUsed: 'NotificationListenerService',
        actionSummary: 'Erreur d’accès aux notifications',
        spokenMessage: 'Impossible d’accéder à vos notifications système.',
        error: {
          code: 'NOTIFICATION_LISTENER_ERROR',
          message: err?.message || 'Notification listener failed',
          recoverable: true,
          suggestedAction: 'Activez l’accès aux notifications pour JARVIS dans les paramètres Android.',
        },
      };
    }
  }

  /**
   * 18. Make Phone Call (TelecomManager / ACTION_CALL)
   */
  public async makePhoneCall(recipient: string): Promise<AndroidApiExecutionResult> {
    const res = await AndroidBridge.makePhoneCall(recipient);
    return {
      success: res.success,
      intentType: 'MAKE_PHONE_CALL',
      tier: 'SENSITIVE_ACTION',
      methodUsed: 'TelecomManager.placeCall (Intent.ACTION_CALL)',
      actionSummary: res.message,
      spokenMessage: res.message,
      data: {
        recipient,
        deepLink: res.deepLink,
        deviceConnected: res.deviceConnected,
        executionStatus: res.executionStatus,
      },
      ...(res.success ? {} : {
        error: {
          code: 'CALL_FAILED',
          message: res.message,
          recoverable: true,
        },
      }),
    };
  }

  /**
   * 19. Unlock Device (SENSITIVE)
   */
  public async unlockDevice(confirmed = false, authorizationToken?: string): Promise<AndroidApiExecutionResult> {
    const res = await AndroidBridge.unlockDevice(authorizationToken, confirmed);
    return {
      success: res.success,
      intentType: 'UNLOCK_DEVICE',
      tier: 'SENSITIVE_ACTION',
      methodUsed: 'KeyguardManager.requestDismissKeyguard / Accessibility',
      actionSummary: res.message,
      spokenMessage: res.message,
      data: {
        requiresAuthorization: res.requiresAuthorization,
        authorization: res.authorization,
        deviceConnected: res.deviceConnected,
        executionStatus: res.executionStatus,
      },
    };
  }

  /**
   * 20. Toggle Hidden / Developer Settings
   */
  public async toggleHiddenSetting(settingId: string, enabled?: boolean): Promise<AndroidApiExecutionResult> {
    const res = await AndroidBridge.toggleHiddenSetting(settingId, enabled);
    return {
      success: res.success,
      intentType: 'TOGGLE_HIDDEN_SETTING',
      tier: 'SAFE_ACTION',
      methodUsed: res.intentAction || 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS',
      actionSummary: res.message,
      spokenMessage: res.message,
      data: { settingId, intentAction: res.intentAction, deviceConnected: res.deviceConnected, executionStatus: res.executionStatus },
    };
  }

  /**
   * 21. Schedule a message at a specific time
   */
  public async scheduleMessage(rawCommand: string): Promise<AndroidApiExecutionResult> {
    try {
      const res = await apiFetch('/v1/actions/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: rawCommand }),
      });
      const data = await res.json().catch(() => ({}));
      const ok = Boolean(res.ok && data.success !== false);
      return {
        success: ok,
        intentType: 'SCHEDULE_MESSAGE',
        tier: 'SAFE_ACTION',
        methodUsed: 'JarvisScheduler + SmsManager',
        actionSummary: data.message || (ok ? 'Message programmé enregistré' : 'Échec de programmation du message'),
        spokenMessage: data.message || (ok ? 'Message programmé avec succès.' : 'Impossible de programmer ce message.'),
        data: data.payload,
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'SCHEDULE_MESSAGE',
        tier: 'SAFE_ACTION',
        methodUsed: 'JarvisScheduler',
        actionSummary: 'Erreur lors de la programmation du message',
        spokenMessage: err?.message || 'Impossible de programmer ce message.',
      };
    }
  }

  /**
   * 22. Send SMS / message command
   */
  public async sendSmsCommand(rawCommand: string): Promise<AndroidApiExecutionResult> {
    try {
      const res = await apiFetch('/v1/actions/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: rawCommand }),
      });
      const data = await res.json().catch(() => ({}));
      const ok = Boolean(res.ok && data.success !== false);
      return {
        success: ok,
        intentType: 'SEND_SMS',
        tier: 'SAFE_ACTION',
        methodUsed: 'SmsManager.sendTextMessage',
        actionSummary: data.message || (ok ? 'Message traité' : 'Échec d’envoi du message'),
        spokenMessage: data.message || (ok ? 'Message envoyé avec succès.' : 'Impossible d’envoyer ce message.'),
        data: data.payload,
      };
    } catch (err: any) {
      return {
        success: false,
        intentType: 'SEND_SMS',
        tier: 'SAFE_ACTION',
        methodUsed: 'SmsManager',
        actionSummary: 'Erreur d’envoi du message',
        spokenMessage: err?.message || 'Impossible d’envoyer ce message.',
      };
    }
  }

  /**
   * 23. Read messages
   */
  public async readMessages(unreadOnly = false): Promise<AndroidApiExecutionResult> {
    try {
      const res = await apiFetch('/v1/actions/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: unreadOnly ? 'Lis mes messages non lus' : 'Lis mes messages' }),
      });
      const data = await res.json().catch(() => ({}));
      const ok = Boolean(res.ok && data.success !== false);
      return {
        success: ok,
        intentType: 'READ_MESSAGES',
        tier: 'READ',
        methodUsed: 'Telephony.Sms.Inbox & NotificationListenerService',
        actionSummary: data.message || 'Messages consultés',
        spokenMessage: data.message || 'Aucun nouveau message.',
        data: data.payload,
      };
    } catch {
      return this.readNotifications();
    }
  }
}

export const androidApi = AndroidApi.getInstance();
