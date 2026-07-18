import * as ExpoNotifications from 'expo-notifications';
import type { MobileApiResult } from '../../services/mobileApiClient';
import type { NativeMobileDeviceRegistrationRuntime } from '../../services/mobileDeviceRegistrationRuntime';
import type {
  NativeNotificationNavigationTarget,
  NativeNotificationTapResult,
  NativeNotificationTapRuntime,
} from '../../services/mobileNotificationTapRuntime';
import type { AuthSession } from '../../services/veyvizPorts';
import {
  normalizeNativePushIntent,
  redactNativePushText,
  requestNativePushPermission,
  type NativePushPermissionPort,
  type NativePushPermissionStatus,
} from './nativePushLifecycle';

export type NativePushForegroundEvent = {
  notificationId?: string;
  title?: string;
  body?: string;
};

type NativePushSubscription = {
  remove(): void;
};

export type NativePushRegistrationRuntime = Pick<
  NativeMobileDeviceRegistrationRuntime,
  'registerCurrentDevice'
> & {
  unregisterCurrentDevice(session: AuthSession): Promise<MobileApiResult<unknown>>;
};

export type NativePushNotificationsPort = NativePushPermissionPort & {
  addNotificationReceivedListener(
    listener: (notification: ExpoNotifications.Notification) => void,
  ): NativePushSubscription;
  addNotificationResponseReceivedListener(
    listener: (response: ExpoNotifications.NotificationResponse) => void,
  ): NativePushSubscription;
  getLastNotificationResponseAsync(): Promise<ExpoNotifications.NotificationResponse | null>;
  clearLastNotificationResponseAsync(): Promise<void>;
};

export type NativePushCoordinatorOptions = {
  /** Both this gate and the authenticated user's opt-in must be true before registration. */
  enabled?: boolean;
  deviceRegistrationRuntime: NativePushRegistrationRuntime;
  notificationTapRuntime: NativeNotificationTapRuntime;
  onNavigate(target: NativeNotificationNavigationTarget): void;
  onForegroundNotification?(event: NativePushForegroundEvent): void;
  onTapResult?(result: NativeNotificationTapResult): void;
  notifications?: NativePushNotificationsPort;
};

type ScopedPushSession = {
  key: string;
  session: AuthSession & { tenantId: string; deviceId: string };
};

type RegisteredPushSession = ScopedPushSession & {
  result: MobileApiResult<unknown>;
};

export class NativePushCoordinator {
  private readonly enabled: boolean;
  private readonly deviceRegistrationRuntime: NativePushRegistrationRuntime;
  private readonly notificationTapRuntime: NativeNotificationTapRuntime;
  private readonly onNavigate: NativePushCoordinatorOptions['onNavigate'];
  private readonly onForegroundNotification?: NativePushCoordinatorOptions['onForegroundNotification'];
  private readonly onTapResult?: NativePushCoordinatorOptions['onTapResult'];
  private readonly notifications: NativePushNotificationsPort;
  private foregroundSubscription?: NativePushSubscription;
  private responseSubscription?: NativePushSubscription;
  private tapQueue: Promise<void> = Promise.resolve();
  private sessionQueue: Promise<void> = Promise.resolve();
  private startPromise?: Promise<void>;
  private registered?: RegisteredPushSession;
  private readonly tapStates = new Map<
    string,
    { token: number; phase: 'inflight' | 'retained' | 'terminal'; updatedAt: number }
  >();
  private nextTapToken = 0;
  private lifecycle = 0;
  private started = false;

  constructor(options: NativePushCoordinatorOptions) {
    this.enabled = options.enabled === true;
    this.deviceRegistrationRuntime = options.deviceRegistrationRuntime;
    this.notificationTapRuntime = options.notificationTapRuntime;
    this.onNavigate = options.onNavigate;
    this.onForegroundNotification = options.onForegroundNotification;
    this.onTapResult = options.onTapResult;
    this.notifications = options.notifications ?? ExpoNotifications;
  }

  async start(): Promise<void> {
    if (!this.enabled) return;
    if (this.startPromise) return this.startPromise;
    if (this.started) return;

    const startPromise = this.performStart();
    this.startPromise = startPromise;
    try {
      await startPromise;
    } finally {
      if (this.startPromise === startPromise) this.startPromise = undefined;
    }
  }

  private async performStart(): Promise<void> {
    const lifecycle = ++this.lifecycle;
    let foregroundSubscription: NativePushSubscription | undefined;
    let responseSubscription: NativePushSubscription | undefined;
    try {
      foregroundSubscription = this.notifications.addNotificationReceivedListener((notification) =>
        this.handleForegroundNotification(notification, lifecycle),
      );
      responseSubscription = this.notifications.addNotificationResponseReceivedListener(
        (response) => this.enqueueTap(response, 'warm', lifecycle, true),
      );
    } catch {
      foregroundSubscription?.remove();
      responseSubscription?.remove();
      this.lifecycle += 1;
      return;
    }

    this.foregroundSubscription = foregroundSubscription;
    this.responseSubscription = responseSubscription;
    this.started = true;

    try {
      const response = await this.notifications.getLastNotificationResponseAsync();
      if (response && this.isCurrentLifecycle(lifecycle)) {
        this.enqueueTap(response, 'cold', lifecycle, true);
      }
    } catch {
      // Native notification state is optional on unsupported Expo targets.
    }
  }

  async authenticate(
    session: AuthSession,
    options: { pushOptIn: boolean },
  ): Promise<MobileApiResult<unknown> | undefined> {
    const scoped = scopedPushSession(session);
    if (!scoped) return unscopedSessionFailure();
    if (this.enabled) {
      await this.start();
      if (!this.started) return unavailableFailure();
    }

    return this.enqueueSessionOperation(async () => {
      await this.tapQueue;
      try {
        const deferredResult =
          await this.notificationTapRuntime.resumeDeferredTapAfterAuthentication(scoped.session);
        await this.finalizeTapResult(
          deferredResult,
          this.started ? this.lifecycle : undefined,
          this.enabled,
        );
      } catch {
        // A tap resolver fault must not change the separately consented registration decision.
      }

      if (!this.enabled) {
        if (options.pushOptIn) return undefined;
        if (!this.registered) return { ok: true, data: { status: 'not-registered' }, meta: {} };
        const result = await this.safeUnregister(scoped.session);
        if (result.ok) this.registered = undefined;
        return result;
      }

      if (!options.pushOptIn) {
        if (this.registered && this.registered.key !== scoped.key) {
          return scopeMismatchFailure();
        }
        const result = await this.safeUnregister(scoped.session);
        if (result.ok) this.registered = undefined;
        return result;
      }
      return this.registerScoped(scoped);
    });
  }

  async requestPermission(): Promise<NativePushPermissionStatus> {
    if (!this.enabled) return 'unavailable';
    return requestNativePushPermission(this.notifications);
  }

  handleIntent(value: unknown, source: 'cold' | 'warm' = 'warm') {
    return this.enqueueTap(value, source, this.lifecycle, false, true);
  }

  async resumeAfterSiteSwitch(session: AuthSession, siteId: string) {
    const result = await this.notificationTapRuntime.resumeDeferredTapAfterSiteSwitch(session, siteId);
    await this.finalizeTapResult(
      result,
      this.started ? this.lifecycle : undefined,
      this.enabled,
    );
    return result;
  }

  async register(session: AuthSession): Promise<MobileApiResult<unknown> | undefined> {
    if (!this.enabled) return undefined;
    const scoped = scopedPushSession(session);
    if (!scoped) return unscopedSessionFailure();
    await this.start();
    if (!this.started) return unavailableFailure();
    return this.enqueueSessionOperation(() => this.registerScoped(scoped));
  }

  async optOut(session: AuthSession): Promise<MobileApiResult<unknown>> {
    const scoped = scopedPushSession(session);
    if (!scoped) return unscopedSessionFailure();

    return this.enqueueSessionOperation(async () => {
      if (this.registered && this.registered.key !== scoped.key) {
        return scopeMismatchFailure();
      }
      const result = await this.safeUnregister(scoped.session);
      if (result.ok) this.registered = undefined;
      return result;
    });
  }

  async logout(session?: AuthSession): Promise<MobileApiResult<unknown> | undefined> {
    this.stop();
    this.tapStates.clear();
    await this.notificationTapRuntime.clearDeferredTap();
    await this.clearLastResponse();
    if (!session) {
      this.registered = undefined;
      return undefined;
    }

    const scoped = scopedPushSession(session);
    if (!scoped) {
      this.registered = undefined;
      return unscopedSessionFailure();
    }

    return this.enqueueSessionOperation(async () => {
      const result = await this.safeUnregister(this.registered?.session ?? scoped.session);
      this.registered = undefined;
      return result;
    });
  }

  /** Stops native listeners only. Deferred authenticated routing is cleared by logout. */
  stop(): void {
    this.lifecycle += 1;
    this.started = false;
    this.startPromise = undefined;
    this.foregroundSubscription?.remove();
    this.responseSubscription?.remove();
    this.foregroundSubscription = undefined;
    this.responseSubscription = undefined;
  }

  private handleForegroundNotification(
    notification: ExpoNotifications.Notification,
    lifecycle: number,
  ) {
    if (!this.isCurrentLifecycle(lifecycle)) return;
    const content = notification.request.content;
    try {
      this.onForegroundNotification?.({
        notificationId: normalizeNativePushIntent(content)?.notificationId,
        title: normalizeDisplayText(content.title),
        body: normalizeDisplayText(content.body),
      });
    } catch {
      // Consumer rendering failures must not escape the native listener boundary.
    }
  }

  private enqueueTap(
    value: unknown,
    source: 'cold' | 'warm',
    lifecycle: number,
    clearNativeResponse: boolean,
    externalIntent = false,
  ) {
    const intent = normalizeNativePushIntent(value);
    if (!intent) {
      if (clearNativeResponse && this.isCurrentLifecycle(lifecycle)) {
        void this.clearLastResponse();
      }
      return false;
    }

    this.pruneTapStates();
    const existing = this.tapStates.get(intent.notificationId);
    if (existing) {
      if (existing.phase === 'terminal' && clearNativeResponse) {
        void this.clearLastResponseIfMatches(intent.notificationId);
      }
      return true;
    }

    this.cancelSupersededTaps(intent.notificationId);
    const tapToken = ++this.nextTapToken;
    this.tapStates.set(intent.notificationId, {
      token: tapToken,
      phase: 'inflight',
      updatedAt: Date.now(),
    });
    this.tapQueue = this.tapQueue
      .catch(() => undefined)
      .then(async () => {
        if (!this.isTapTokenCurrent(intent.notificationId, tapToken)) return;
        try {
          const result =
            source === 'cold'
              ? await this.notificationTapRuntime.handleColdStartTap(intent)
              : await this.notificationTapRuntime.handleWarmTap(intent);
          if (!this.isTapTokenCurrent(intent.notificationId, tapToken)) return;
          await this.finalizeTapResult(
            result,
            externalIntent ? undefined : this.started ? this.lifecycle : lifecycle,
            clearNativeResponse,
            tapToken,
          );
        } catch {
          await this.finalizeTapResult(
            {
              status: 'error',
              notificationId: intent.notificationId,
              error: {
                code: 'NATIVE_PUSH_TAP_RUNTIME_FAILED',
                message: 'Notification routing could not be completed.',
                retryable: true,
              },
            },
            externalIntent ? undefined : this.started ? this.lifecycle : lifecycle,
            clearNativeResponse,
            tapToken,
          );
        }
      });
    return true;
  }

  private async finalizeTapResult(
    result: NativeNotificationTapResult,
    lifecycle: number | undefined,
    clearNativeResponse: boolean,
    tapToken?: number,
  ) {
    const notificationId = 'notificationId' in result ? result.notificationId : undefined;
    if (
      notificationId &&
      tapToken !== undefined &&
      !this.isTapTokenCurrent(notificationId, tapToken)
    ) {
      return;
    }
    const terminal = isTerminalTapResult(result);
    if (notificationId) {
      this.tapStates.set(notificationId, {
        token: tapToken ?? this.tapStates.get(notificationId)?.token ?? ++this.nextTapToken,
        phase: terminal ? 'terminal' : 'retained',
        updatedAt: Date.now(),
      });
    }
    this.publishTapResult(result, lifecycle);
    if (terminal && clearNativeResponse) {
      await this.clearLastResponseIfMatches(notificationId);
    }
  }

  private publishTapResult(result: NativeNotificationTapResult, lifecycle?: number) {
    if (lifecycle !== undefined && !this.isCurrentLifecycle(lifecycle)) return;
    try {
      this.onTapResult?.(result);
    } catch {
      // Result observers cannot authorize or block navigation.
    }
    if (result.status === 'resolved') {
      try {
        this.onNavigate(result.target);
      } catch {
        // Navigation ownership remains with the NativeApp integration.
      }
    }
  }

  private async registerScoped(scoped: ScopedPushSession) {
    if (this.registered?.key === scoped.key) {
      this.registered = { ...this.registered, session: scoped.session };
      return this.registered.result;
    }

    const cleanup = await this.unregisterPreviousRegistration();
    if (cleanup && !cleanup.ok) return cleanup;

    const permission = await this.requestPermission();
    if (permission !== 'granted') return undefined;

    let result: MobileApiResult<unknown>;
    try {
      result = await this.deviceRegistrationRuntime.registerCurrentDevice(scoped.session);
    } catch {
      return registrationTransportFailure();
    }
    if (result.ok) this.registered = { ...scoped, result };
    return result;
  }

  private async unregisterPreviousRegistration() {
    if (!this.registered) return undefined;
    const result = await this.safeUnregister(this.registered.session);
    if (result.ok) this.registered = undefined;
    return result;
  }

  private async safeUnregister(session: AuthSession): Promise<MobileApiResult<unknown>> {
    try {
      return await this.deviceRegistrationRuntime.unregisterCurrentDevice(session);
    } catch {
      return unregistrationTransportFailure();
    }
  }

  private enqueueSessionOperation<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.sessionQueue.then(operation, operation);
    this.sessionQueue = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }

  private isCurrentLifecycle(lifecycle: number) {
    return this.started && lifecycle === this.lifecycle;
  }

  private isTapTokenCurrent(notificationId: string, token: number) {
    return this.tapStates.get(notificationId)?.token === token;
  }

  private cancelSupersededTaps(notificationId: string) {
    let cancelled = false;
    this.tapStates.forEach((state, candidateId) => {
      if (candidateId === notificationId || state.phase === 'terminal') return;
      this.tapStates.delete(candidateId);
      cancelled = true;
    });
    if (cancelled) this.notificationTapRuntime.clearDeferredTap();
  }

  private pruneTapStates(now = Date.now()) {
    const terminalCutoff = now - 5 * 60 * 1000;
    const retainedCutoff = now - 24 * 60 * 60 * 1000;
    this.tapStates.forEach((state, notificationId) => {
      if (
        (state.phase === 'terminal' && state.updatedAt < terminalCutoff) ||
        (state.phase !== 'terminal' && state.updatedAt < retainedCutoff)
      ) {
        this.tapStates.delete(notificationId);
      }
    });
    while (this.tapStates.size > 128) {
      const oldest = this.tapStates.keys().next().value as string | undefined;
      if (!oldest) break;
      this.tapStates.delete(oldest);
    }
  }

  private async clearLastResponse() {
    try {
      await this.notifications.clearLastNotificationResponseAsync();
    } catch {
      // Clearing is best effort; the authenticated resolver remains routing authority.
    }
  }

  private async clearLastResponseIfMatches(notificationId?: string) {
    if (!notificationId) return this.clearLastResponse();
    try {
      const current = await this.notifications.getLastNotificationResponseAsync();
      const intent = normalizeNativePushIntent(current);
      if (!intent || intent.notificationId !== notificationId) return;
      await this.notifications.clearLastNotificationResponseAsync();
    } catch {
      // The response remains available for the next authenticated retry.
    }
  }
}

function isTerminalTapResult(result: NativeNotificationTapResult) {
  if (result.status === 'resolved') return true;
  if (result.status === 'informational') return true;
  if (result.status === 'error') return !result.error.retryable;
  if (result.status === 'ignored') return true;
  return false;
}

function normalizeDisplayText(value: string | null) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return redactNativePushText(value);
}

function scopedPushSession(session: AuthSession): ScopedPushSession | undefined {
  const tenantId = session.tenantId?.trim();
  const deviceId = session.deviceId?.trim();
  if (!session.accessToken?.trim() || !tenantId || !deviceId) return undefined;
  return {
    key: JSON.stringify([tenantId, deviceId, session.sessionId ?? '', session.expiresAt ?? '']),
    session: { ...session, tenantId, deviceId },
  };
}

function localFailure(code: string, message: string, retryable = false): MobileApiResult<unknown> {
  return { ok: false, error: { code, message, retryable }, meta: {} };
}

function unavailableFailure() {
  return localFailure(
    'NATIVE_PUSH_UNAVAILABLE',
    'Native push listeners are unavailable on this runtime.',
    true,
  );
}

function unscopedSessionFailure() {
  return localFailure(
    'NATIVE_PUSH_SESSION_UNSCOPED',
    'Native push requires an authenticated tenant-bound device session.',
  );
}

function scopeMismatchFailure() {
  return localFailure(
    'NATIVE_PUSH_SESSION_SCOPE_MISMATCH',
    'Native push cleanup must use the registered tenant and device session.',
  );
}

function registrationTransportFailure() {
  return localFailure(
    'NATIVE_PUSH_REGISTRATION_FAILED',
    'Native push device registration could not be completed.',
    true,
  );
}

function unregistrationTransportFailure() {
  return localFailure(
    'NATIVE_PUSH_UNREGISTRATION_FAILED',
    'Native push device cleanup could not be completed.',
    true,
  );
}
