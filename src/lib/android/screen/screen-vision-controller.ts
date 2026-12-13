/**
 * REAL-TIME SCREEN VISION CLIENT CONTROLLER
 *
 * Connects the React UI to:
 * 1. Explicit browser screen capture via navigator.mediaDevices.getDisplayMedia()
 *    rendered into an offscreen <video>/<canvas> pair (works across Chromium, Firefox, Safari).
 * 2. Downscaling (maxResolution) + JPEG compression + 16x16 luma fingerprint diff gating
 *    to avoid redundant uploads and wasted AI tokens.
 * 3. Paired native Android terminal sessions polled from /api/screen-vision/state.
 * 4. Authenticated backend routes (/api/screen-vision/*) via apiFetch().
 */

import { apiFetch } from '../../api';
import { screenContextProvider } from './screen-context-provider';
import type {
  ScreenActionConfirmationChallenge,
  ScreenActionRequest,
  ScreenVisionConfig,
  ScreenVisionMode,
  ScreenVisionPublicState,
  ScreenVisionSource,
} from './types';

export interface ScreenVisionControllerSnapshot {
  state: ScreenVisionPublicState | null;
  loading: boolean;
  busyCapture: boolean;
  busyAnalyze: boolean;
  busyAction: boolean;
  isOnline: boolean;
  browserCaptureSupported: boolean;
  hasActiveBrowserStream: boolean;
  localError: string | null;
  actionFeedback: {
    status: string;
    message: string;
    commandId?: string;
  } | null;
  pendingConfirmation: ScreenActionConfirmationChallenge | null;
}

type SnapshotListener = (snapshot: ScreenVisionControllerSnapshot) => void;

const LUMA_GRID_SIZE = 16;

function computeClientLumaDiff(a: number[] | null, b: number[]): number {
  if (!a || a.length !== b.length || b.length === 0) return 1;
  let total = 0;
  for (let i = 0; i < b.length; i++) {
    total += Math.abs(a[i] - b[i]);
  }
  return total / (b.length * 255);
}

class ScreenVisionController {
  private listeners = new Set<SnapshotListener>();
  private mediaStream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private captureCanvas: HTMLCanvasElement | null = null;
  private lumaCanvas: HTMLCanvasElement | null = null;
  private captureTimer: ReturnType<typeof setInterval> | null = null;
  private androidPollTimer: ReturnType<typeof setInterval> | null = null;
  private lastLumaGrid: number[] | null = null;
  private lastDims = '';

  private snapshot: ScreenVisionControllerSnapshot = {
    state: null,
    loading: false,
    busyCapture: false,
    busyAnalyze: false,
    busyAction: false,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    browserCaptureSupported: screenContextProvider.isBrowserDisplayCaptureSupported(),
    hasActiveBrowserStream: false,
    localError: null,
    actionFeedback: null,
    pendingConfirmation: null,
  };

  constructor() {
    screenContextProvider.registerStopHandler(() => this.stopSession());
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.patch({ isOnline: true }));
      window.addEventListener('offline', () => this.patch({ isOnline: false }));
    }
  }

  public getSnapshot(): ScreenVisionControllerSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patch(partial: Partial<ScreenVisionControllerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.syncGlobalIndicator();
    for (const listener of this.listeners) {
      try {
        listener(this.snapshot);
      } catch {
        // Isolate subscriber exceptions
      }
    }
  }

  private syncGlobalIndicator(): void {
    const s = this.snapshot.state;
    if (!s || s.status === 'idle') {
      screenContextProvider.setExplicitConsent(false);
      screenContextProvider.resetIndicator();
      return;
    }

    screenContextProvider.setExplicitConsent(s.consentGranted);
    const modeLabel =
      s.config.mode === 'continuous'
        ? 'Continuous'
        : s.config.mode === 'smart'
          ? 'Smart'
          : 'Manual';

    if (s.status === 'blocked_privacy') {
      this.clearCanvasBuffers();
      screenContextProvider.setIndicator({
        isActive: true,
        status: 'blocked_privacy',
        mode: s.config.mode,
        source: s.config.source,
        message: `Screen Vision (${modeLabel}) · Écran protégé`,
      });
    } else if (s.status === 'paused') {
      screenContextProvider.setIndicator({
        isActive: true,
        status: 'paused',
        mode: s.config.mode,
        source: s.config.source,
        message: `Screen Vision (${modeLabel}) · En pause`,
      });
    } else if (s.status === 'analyzing' || this.snapshot.busyAnalyze) {
      screenContextProvider.setIndicator({
        isActive: true,
        status: 'analyzing',
        mode: s.config.mode,
        source: s.config.source,
        message: `Screen Vision (${modeLabel}) · Analyse en cours`,
      });
    } else if (s.status === 'active') {
      screenContextProvider.setIndicator({
        isActive: true,
        status: 'active',
        mode: s.config.mode,
        source: s.config.source,
        message: `Screen Vision (${modeLabel}) · Capture active`,
      });
    }
  }

  public async refreshState(): Promise<void> {
    this.patch({ loading: true, localError: null });
    try {
      const res = await apiFetch('/api/screen-vision/state');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      this.patch({ state: data.state, loading: false });
      this.reconcileTimers();
    } catch (err: any) {
      this.patch({
        loading: false,
        localError: err?.message || 'Impossible de récupérer l’état Screen Vision.',
      });
    }
  }

  public async startSession(options: { mode: ScreenVisionMode; source: ScreenVisionSource }): Promise<boolean> {
    this.patch({ localError: null, actionFeedback: null });

    if (options.source === 'browser_display') {
      if (!screenContextProvider.isBrowserDisplayCaptureSupported()) {
        this.patch({
          localError:
            'Le partage d’écran navigateur (getDisplayMedia) n’est pas disponible dans cet environnement. Utilisez la source « Terminal Android appairé ».',
        });
        return false;
      }

      screenContextProvider.setIndicator({
        isActive: true,
        status: 'requesting_permission',
        mode: options.mode,
        source: options.source,
        message: 'En attente de votre autorisation de partage d’écran…',
      });

      try {
        await this.acquireBrowserDisplayStream();
      } catch (err: any) {
        screenContextProvider.resetIndicator();
        const isDenied = err?.name === 'NotAllowedError' || err?.name === 'AbortError';
        this.patch({
          hasActiveBrowserStream: false,
          localError: isDenied
            ? 'Autorisation de partage d’écran refusée par l’utilisateur. Aucune capture n’a été démarrée.'
            : `Impossible d’ouvrir le partage d’écran : ${err?.message || 'erreur navigateur'}.`,
        });
        return false;
      }
    } else {
      this.releaseBrowserMedia();
    }

    try {
      const res = await apiFetch('/api/screen-vision/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userConsent: true,
          mode: options.mode,
          source: options.source,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        this.releaseBrowserMedia();
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      this.lastLumaGrid = null;
      this.lastDims = '';
      this.patch({
        state: data.state,
        hasActiveBrowserStream: Boolean(this.mediaStream),
      });
      this.reconcileTimers();

      if (options.source === 'browser_display') {
        // Grab an immediate initial snapshot so the user immediately sees the real stream
        await this.captureAndSendNow({
          forceAnalyze: options.mode !== 'manual',
        });
      }
      return true;
    } catch (err: any) {
      this.releaseBrowserMedia();
      this.patch({
        hasActiveBrowserStream: false,
        localError: err?.message || 'Échec du démarrage de la session Screen Vision.',
      });
      return false;
    }
  }

  public async pauseSession(): Promise<void> {
    this.stopTimers();
    try {
      const res = await apiFetch('/api/screen-vision/session/pause', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        this.patch({ state: data.state, localError: null });
      }
    } catch (err: any) {
      this.patch({ localError: err?.message || 'Impossible de suspendre la session.' });
    }
  }

  public async resumeSession(): Promise<void> {
    this.lastLumaGrid = null;
    try {
      const res = await apiFetch('/api/screen-vision/session/resume', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        this.patch({ state: data.state, localError: null });
        this.reconcileTimers();
        if (this.mediaStream && data.state?.config?.source === 'browser_display') {
          await this.captureAndSendNow({ forceAnalyze: false });
        }
      }
    } catch (err: any) {
      this.patch({ localError: err?.message || 'Impossible de reprendre la session.' });
    }
  }

  public async stopSession(): Promise<void> {
    this.stopTimers();
    this.releaseBrowserMedia();
    this.lastLumaGrid = null;
    this.lastDims = '';
    try {
      const res = await apiFetch('/api/screen-vision/session/stop', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        this.patch({
          state: data.state,
          hasActiveBrowserStream: false,
          localError: null,
          pendingConfirmation: null,
        });
        return;
      }
    } catch {
      // Even if offline, clear local stream & indicator immediately
    }
    this.patch({
      hasActiveBrowserStream: false,
      pendingConfirmation: null,
      state: this.snapshot.state
        ? {
            ...this.snapshot.state,
            status: 'idle',
            consentGranted: false,
            previewDataUrl: null,
          }
        : null,
    });
  }

  public async updateConfig(patch: Partial<ScreenVisionConfig>): Promise<void> {
    this.patch({ localError: null });
    try {
      const res = await apiFetch('/api/screen-vision/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      this.patch({ state: data.state });
      this.reconcileTimers();
    } catch (err: any) {
      this.patch({ localError: err?.message || 'Impossible de mettre à jour la configuration.' });
    }
  }

  public async captureAndSendNow(opts?: { forceAnalyze?: boolean; query?: string }): Promise<void> {
    const s = this.snapshot.state;
    if (!s || !s.consentGranted || s.status === 'idle') {
      this.patch({ localError: 'Démarrez d’abord une session autorisée.' });
      return;
    }

    if (s.config.source === 'android_bridge') {
      await this.refreshState();
      if (opts?.forceAnalyze && (this.snapshot.state?.lastFrameAt || this.snapshot.state?.ocrText)) {
        await this.askQuestion(opts.query || 'Décris et explique clairement ce qui est affiché sur mon écran.');
      }
      return;
    }

    if (!this.mediaStream || !this.videoEl) {
      this.patch({ localError: 'Le flux de partage d’écran navigateur est arrêté. Relancez la session.' });
      return;
    }

    if (this.snapshot.busyCapture) return;
    const frame = this.grabDownscaledFrame(s.config.maxResolution, s.config.jpegQuality);
    if (!frame) return;

    const dimsKey = `${frame.width}x${frame.height}`;
    const diff = dimsKey !== this.lastDims ? 1 : computeClientLumaDiff(this.lastLumaGrid, frame.lumaGrid);
    if (!opts?.forceAnalyze && this.lastLumaGrid && diff < s.config.changeThreshold) {
      return;
    }

    this.patch({ busyCapture: true, localError: null });
    try {
      const trackLabel = this.mediaStream.getVideoTracks()[0]?.label || 'Écran partagé (navigateur)';
      const isIncognitoTrack = /incognito|inprivate|navigation priv[ée]e/i.test(trackLabel);
      const res = await apiFetch('/api/screen-vision/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageName: 'browser.display',
          appTitle: trackLabel,
          ocrText: '',
          ocrEngineUsed: 'visual_browser_stream',
          imageBase64: frame.dataUrl,
          mimeType: 'image/jpeg',
          width: frame.width,
          height: frame.height,
          orientation: frame.width > frame.height ? 'landscape' : 'portrait',
          lumaGrid: frame.lumaGrid,
          isIncognito: isIncognitoTrack,
          forceAnalyze: Boolean(opts?.forceAnalyze),
          query: opts?.query,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      this.lastLumaGrid = frame.lumaGrid;
      this.lastDims = dimsKey;
      this.patch({ state: data.state, busyCapture: false });
    } catch (err: any) {
      this.patch({
        busyCapture: false,
        localError: err?.message || 'Erreur lors de la capture de l’image.',
      });
    }
  }

  public async askQuestion(query: string): Promise<void> {
    const trimmed = query.trim();
    if (!trimmed) return;
    this.patch({ busyAnalyze: true, localError: null });
    try {
      const s = this.snapshot.state;
      let inlineFrame: Record<string, any> | undefined;
      if (this.mediaStream && this.videoEl && s?.config.source === 'browser_display' && s.status === 'active') {
        const grabbed = this.grabDownscaledFrame(s.config.maxResolution, s.config.jpegQuality);
        if (grabbed) {
          const trackLabel = this.mediaStream.getVideoTracks()[0]?.label || 'Écran partagé (navigateur)';
          const isIncognitoTrack = /incognito|inprivate|navigation priv[ée]e/i.test(trackLabel);
          inlineFrame = {
            packageName: 'browser.display',
            appTitle: trackLabel,
            imageBase64: grabbed.dataUrl,
            mimeType: 'image/jpeg',
            width: grabbed.width,
            height: grabbed.height,
            orientation: grabbed.width > grabbed.height ? 'landscape' : 'portrait',
            lumaGrid: grabbed.lumaGrid,
            isIncognito: isIncognitoTrack,
            ocrEngineUsed: 'visual_browser_stream',
          };
          this.lastLumaGrid = grabbed.lumaGrid;
          this.lastDims = `${grabbed.width}x${grabbed.height}`;
        }
      }

      const res = await apiFetch('/api/screen-vision/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          allowRemoteAi: s?.config.allowRemoteAi ?? false,
          ...(inlineFrame ? { frame: inlineFrame } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      this.patch({ state: data.state, busyAnalyze: false });
    } catch (err: any) {
      this.patch({
        busyAnalyze: false,
        localError: err?.message || 'Erreur lors de l’analyse.',
      });
    }
  }

  public async requestAction(request: ScreenActionRequest): Promise<void> {
    if (this.snapshot.busyAction) return;
    const s = this.snapshot.state;
    const enriched: ScreenActionRequest = {
      ...request,
      ...(s?.activePackage && !request.expectedPackage ? { expectedPackage: s.activePackage } : {}),
      ...(s?.ocrText && !request.expectedTextDigest ? { expectedTextDigest: s.ocrText.slice(0, 240) } : {}),
      ...(s?.lastFrameAt && !request.capturedAtMs ? { capturedAtMs: s.lastFrameAt } : {}),
    };
    this.patch({ busyAction: true, localError: null, actionFeedback: null, pendingConfirmation: null });
    try {
      const res = await apiFetch('/api/screen-vision/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enriched),
      });
      const data = await res.json();
      if (res.status === 403 && data.requiresConfirmation && data.challenge) {
        this.patch({
          busyAction: false,
          pendingConfirmation: data.challenge,
          actionFeedback: {
            status: 'confirmation_required',
            message: data.challenge.reason,
          },
        });
        return;
      }

      const status = data.status || (res.ok ? 'requested' : 'failed');
      const commandId = data.command?.id as string | undefined;
      this.patch({
        busyAction: false,
        actionFeedback: {
          status,
          message:
            status === 'requested'
              ? 'Action demandée (requested) — en attente de transmission et confirmation réelle d’Android.'
              : data.error || data.command?.errorMessage || 'Réponse reçue.',
          commandId,
        },
      });
      if (status === 'requested' && commandId) {
        void this.pollCommandStatus(commandId);
      }
      await this.refreshState();
    } catch (err: any) {
      this.patch({
        busyAction: false,
        actionFeedback: {
          status: 'failed',
          message: err?.message || 'Erreur lors de l’envoi de l’action.',
        },
      });
    }
  }

  public async confirmPendingAction(): Promise<void> {
    if (this.snapshot.busyAction) return;
    const challenge = this.snapshot.pendingConfirmation;
    if (!challenge) return;
    this.patch({ busyAction: true, localError: null });
    try {
      const res = await apiFetch('/api/screen-vision/actions/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmationToken: challenge.confirmationToken }),
      });
      const data = await res.json();
      const status = data.status || (res.ok ? 'requested' : 'failed');
      const commandId = data.command?.id as string | undefined;
      this.patch({
        busyAction: false,
        pendingConfirmation: null,
        actionFeedback: {
          status,
          message:
            status === 'requested'
              ? 'Action sensible confirmée et demandée (requested) — attente de retour réel du terminal Android.'
              : data.error || data.command?.errorMessage || 'Confirmation impossible.',
          commandId,
        },
      });
      if (status === 'requested' && commandId) {
        void this.pollCommandStatus(commandId);
      }
      await this.refreshState();
    } catch (err: any) {
      this.patch({
        busyAction: false,
        pendingConfirmation: null,
        actionFeedback: {
          status: 'failed',
          message: err?.message || 'Échec de la confirmation.',
        },
      });
    }
  }

  private async pollCommandStatus(commandId: string): Promise<void> {
    const deadline = Date.now() + 14_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 850));
      if (this.snapshot.actionFeedback?.commandId !== commandId) return;
      try {
        const res = await apiFetch(`/api/android/commands/${encodeURIComponent(commandId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const cmd = data.command;
        if (!cmd) return;

        const messageByStatus: Record<string, string> = {
          requested: 'Action demandée (requested), en attente de lecture par Android.',
          dispatched: 'Action envoyée au terminal Android (dispatched), exécution en cours…',
          executed: cmd.resultPayload?.postActionSummary || cmd.resultPayload?.message || 'Action réellement exécutée et vérifiée par Android.',
          failed: cmd.errorMessage || 'L’action a échoué sur le terminal Android.',
          expired: cmd.errorMessage || 'Délai d’expiration dépassé sans confirmation d’exécution.',
          unsupported: cmd.errorMessage || 'Action non prise en charge sur ce terminal.',
        };

        this.patch({
          actionFeedback: {
            status: cmd.status,
            message: messageByStatus[cmd.status] || cmd.status,
            commandId,
          },
        });

        if (['executed', 'failed', 'expired', 'unsupported'].includes(cmd.status)) {
          await this.refreshState();
          return;
        }
      } catch {
        return;
      }
    }
  }

  public cancelPendingAction(): void {
    this.patch({ pendingConfirmation: null, actionFeedback: null });
  }

  public async clearHistory(): Promise<void> {
    try {
      const res = await apiFetch('/api/screen-vision/history', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && data.success) {
        this.patch({ state: data.state, localError: null });
      }
    } catch (err: any) {
      this.patch({ localError: err?.message || 'Impossible d’effacer l’historique.' });
    }
  }

  private async acquireBrowserDisplayStream(): Promise<void> {
    this.releaseBrowserMedia();
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 1, max: 2 } },
      audio: false,
    });
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('Aucune piste vidéo disponible.');
    }

    videoTrack.addEventListener('ended', () => {
      void this.stopSession();
    });

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();

    // Wait briefly until real video dimensions are ready
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 1200);
        video.onloadedmetadata = () => {
          clearTimeout(timeout);
          resolve();
        };
      });
    }

    this.mediaStream = stream;
    this.videoEl = video;
  }

  private grabDownscaledFrame(
    maxResolution: number,
    jpegQuality: number,
  ): { dataUrl: string; width: number; height: number; lumaGrid: number[] } | null {
    const video = this.videoEl;
    if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return null;
    }

    const scale = video.videoWidth > maxResolution ? maxResolution / video.videoWidth : 1;
    const targetW = Math.max(2, Math.round(video.videoWidth * scale));
    const targetH = Math.max(2, Math.round(video.videoHeight * scale));

    if (!this.captureCanvas) this.captureCanvas = document.createElement('canvas');
    this.captureCanvas.width = targetW;
    this.captureCanvas.height = targetH;
    const ctx = this.captureCanvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', Math.min(0.88, Math.max(0.4, jpegQuality)));
    // Immediately wipe raw pixel surface from offscreen capture canvas
    ctx.clearRect(0, 0, targetW, targetH);
    this.captureCanvas.width = 0;
    this.captureCanvas.height = 0;

    if (!this.lumaCanvas) this.lumaCanvas = document.createElement('canvas');
    this.lumaCanvas.width = LUMA_GRID_SIZE;
    this.lumaCanvas.height = LUMA_GRID_SIZE;
    const lCtx = this.lumaCanvas.getContext('2d', { willReadFrequently: true });
    const lumaGrid: number[] = [];
    if (lCtx) {
      lCtx.drawImage(video, 0, 0, LUMA_GRID_SIZE, LUMA_GRID_SIZE);
      const pixels = lCtx.getImageData(0, 0, LUMA_GRID_SIZE, LUMA_GRID_SIZE).data;
      for (let i = 0; i < pixels.length; i += 4) {
        lumaGrid.push(Math.round(pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114));
      }
      lCtx.clearRect(0, 0, LUMA_GRID_SIZE, LUMA_GRID_SIZE);
      this.lumaCanvas.width = 0;
      this.lumaCanvas.height = 0;
    }

    return { dataUrl, width: targetW, height: targetH, lumaGrid };
  }

  private clearCanvasBuffers(): void {
    if (this.captureCanvas) {
      this.captureCanvas.width = 0;
      this.captureCanvas.height = 0;
    }
    if (this.lumaCanvas) {
      this.lumaCanvas.width = 0;
      this.lumaCanvas.height = 0;
    }
  }

  private reconcileTimers(): void {
    this.stopTimers();
    const s = this.snapshot.state;
    if (!s || !s.consentGranted || (s.status !== 'active' && s.status !== 'blocked_privacy')) {
      return;
    }

    if (s.config.source === 'browser_display' && this.mediaStream && s.config.mode !== 'manual') {
      const interval = Math.max(2000, Math.min(30_000, s.config.intervalMs || 4000));
      this.captureTimer = setInterval(() => {
        void this.captureAndSendNow({ forceAnalyze: false });
      }, interval);
    }

    if (s.config.source === 'android_bridge') {
      const interval = Math.max(2500, Math.min(15_000, s.config.intervalMs || 4000));
      this.androidPollTimer = setInterval(() => {
        void this.refreshState();
      }, interval);
    }
  }

  private stopTimers(): void {
    if (this.captureTimer) {
      clearInterval(this.captureTimer);
      this.captureTimer = null;
    }
    if (this.androidPollTimer) {
      clearInterval(this.androidPollTimer);
      this.androidPollTimer = null;
    }
  }

  private releaseBrowserMedia(): void {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      this.mediaStream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.clearCanvasBuffers();
  }
}

export const screenVisionController = new ScreenVisionController();
