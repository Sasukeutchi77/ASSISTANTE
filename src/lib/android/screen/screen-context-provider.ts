/**
 * SCREEN CONTEXT PROVIDER
 *
 * Manages the active screen-capture visibility indicator and safe, explicit
 * cross-browser frame extraction (<video> + <canvas> from getDisplayMedia).
 * - NEVER auto-grants capture consent.
 * - NEVER injects synthetic/mock screenshots during production capture.
 */

import { ScreenIndicatorState } from './types.js';

export type ScreenIndicatorListener = (state: ScreenIndicatorState) => void;

const DEFAULT_INDICATOR: ScreenIndicatorState = {
  isActive: false,
  status: 'idle',
  message: '',
  timestamp: 0,
};

export class ScreenContextProvider {
  private static instance: ScreenContextProvider;
  private isConsentGranted = false;
  private indicatorState: ScreenIndicatorState = { ...DEFAULT_INDICATOR };
  private listeners: Set<ScreenIndicatorListener> = new Set();
  private stopHandler: (() => Promise<void> | void) | null = null;

  private constructor() {}

  public static getInstance(): ScreenContextProvider {
    if (!ScreenContextProvider.instance) {
      ScreenContextProvider.instance = new ScreenContextProvider();
    }
    return ScreenContextProvider.instance;
  }

  public hasExplicitConsent(): boolean {
    return this.isConsentGranted;
  }

  public setExplicitConsent(granted: boolean): void {
    this.isConsentGranted = Boolean(granted);
  }

  public revokeConsent(): void {
    this.isConsentGranted = false;
    this.resetIndicator();
  }

  public registerStopHandler(handler: (() => Promise<void> | void) | null): void {
    this.stopHandler = handler;
  }

  public async requestQuickStop(): Promise<void> {
    if (this.stopHandler) {
      await this.stopHandler();
    } else {
      this.revokeConsent();
    }
  }

  public getIndicatorState(): ScreenIndicatorState {
    return { ...this.indicatorState };
  }

  public subscribeIndicator(listener: ScreenIndicatorListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.indicatorState });
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setIndicator(state: Omit<ScreenIndicatorState, 'timestamp'>): void {
    this.indicatorState = {
      ...state,
      timestamp: Date.now(),
    };
    for (const listener of this.listeners) {
      try {
        listener({ ...this.indicatorState });
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  public resetIndicator(): void {
    this.setIndicator({
      isActive: false,
      status: 'idle',
      message: '',
    });
  }

  /**
   * Checks whether the current browser exposes standard screen-sharing capture.
   */
  public isBrowserDisplayCaptureSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getDisplayMedia === 'function'
    );
  }
}

export const screenContextProvider = ScreenContextProvider.getInstance();
