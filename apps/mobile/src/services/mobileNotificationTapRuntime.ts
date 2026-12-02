// Takes a tapped push notification through to its authorized resource.
// RootNavigator owns native responses and maps only resolved targets to routes.
import * as SecureStore from 'expo-secure-store';

import type { MobileApiError } from './mobileApiClient';
import type { NativeMobileSessionRuntime } from './mobileSessionRuntime';
import type {
  AuthSession,
  MobileNotificationResolution,
  MobileNotificationTarget,
  VeyvizApiPorts,
} from './veyvizPorts';

// The four destinations a tapped notification can land on. These names come from
// the retired Stitch screen catalogue; they survive only as routing keys, and the
// v2 app maps them onto its own screens. Nothing else needs the rest of that
// catalogue, so it is no longer carried as a separate module.
export type ScreenId =
  | 'e03-alert-detail-investigation'
  | 'd05-camera-detail'
  | 'g01-recordings-browser'
  | 'f04-plate-visit-detail-standard';

export type NativeNotificationTap = { notificationId: string };

type NativeNavigableNotificationResource = Exclude<
  MobileNotificationTarget['resourceType'],
  'report-delivery'
>;

export type NativeNotificationNavigationTarget = Omit<MobileNotificationTarget, 'resourceType'> & {
  resourceType: NativeNavigableNotificationResource;
  screenId: ScreenId;
  tenantId: string;
  siteId?: string;
  expiresAt?: string;
};

export type NativeNotificationTapResult =
  | { status: 'deferred'; notificationId: string; source: 'cold' | 'warm' }
  | {
      status: 'site-switch-required';
      notificationId: string;
      intentGeneration: number;
      target: NativeNotificationNavigationTarget;
    }
  | { status: 'resolved'; notificationId: string; target: NativeNotificationNavigationTarget; completionGeneration: number }
  | {
      status: 'informational';
      notificationId: string;
      resourceType: 'report-delivery';
    }
  | {
      status: 'ignored';
      reason:
        | 'invalid-notification-id'
        | 'no-pending-tap'
        | 'no-permitted-target'
        | 'cross-tenant-target'
        | 'stale-session';
    }
  | { status: 'error'; notificationId: string; error: MobileApiError };

export type NativeNotificationPendingStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export type NativeNotificationTapRuntimeOptions = {
  api: Pick<VeyvizApiPorts, 'resolveNotification'>;
  sessionRuntime: Pick<NativeMobileSessionRuntime, 'loadSession'>;
  pendingStorage?: NativeNotificationPendingStorage;
  currentSiteId?: () => string | null | undefined;
  clock?: () => Date;
  pendingTtlMs?: number;
};

type PendingTap = {
  notificationId: string;
  generation: number;
  source: 'cold' | 'warm';
  createdAt: number;
  sessionScope?: string;
};

type PersistedPendingTap = Omit<PendingTap, 'generation'> & { version: 1 };

const SCREEN_BY_RESOURCE: Record<NativeNavigableNotificationResource, ScreenId> = {
  alert: 'e03-alert-detail-investigation',
  camera: 'd05-camera-detail',
  recording: 'g01-recordings-browser',
  lnpr: 'f04-plate-visit-detail-standard',
};
// RootNavigator clears deferred and resolved taps when server authority changes.
// ponytail: the registration cannot live in this constructor while
// mobileNotificationTapRuntime.contract.test.mjs loads this file with `require: () => ({})`
// - every import comes back empty there, so a top-level import of the endpoints module
// becomes a TypeError the moment the runtime is constructed. That test file is outside the
// scope this note was written in; move the registration here with it.
const PENDING_TAP_KEY = 'veyviz.mobile.pending-notification.v1';
const ACKNOWLEDGED_TAP_KEY = 'veyviz.mobile.acknowledged-notification.v1';
const DEFAULT_PENDING_TTL_MS = 15 * 60 * 1000;

export class NativeNotificationTapRuntime {
  private readonly api: Pick<VeyvizApiPorts, 'resolveNotification'>;
  private readonly sessionRuntime: Pick<NativeMobileSessionRuntime, 'loadSession'>;
  private readonly pendingStorage?: NativeNotificationPendingStorage;
  private readonly currentSiteId?: NativeNotificationTapRuntimeOptions['currentSiteId'];
  private readonly clock: () => Date;
  private readonly pendingTtlMs: number;
  private generation = 0;
  private pending?: PendingTap;
  private persistenceQueue: Promise<void> = Promise.resolve();

  constructor(options: NativeNotificationTapRuntimeOptions) {
    this.api = options.api;
    this.sessionRuntime = options.sessionRuntime;
    this.pendingStorage = options.pendingStorage ?? expoPendingStorage();
    this.currentSiteId = options.currentSiteId;
    this.clock = options.clock ?? (() => new Date());
    this.pendingTtlMs = Number.isFinite(options.pendingTtlMs)
      ? Math.min(24 * 60 * 60 * 1000, Math.max(30_000, Math.trunc(options.pendingTtlMs!)))
      : DEFAULT_PENDING_TTL_MS;
  }

  async handleColdStartTap(tap: NativeNotificationTap): Promise<NativeNotificationTapResult> {
    const generation = this.generation;
    try {
      const raw = await this.pendingStorage?.getItemAsync(ACKNOWLEDGED_TAP_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      if (saved?.notificationId === tap.notificationId && !pendingExpired(saved, this.clock(), this.pendingTtlMs)) {
        return { status: 'ignored', reason: 'no-pending-tap' };
      }
    } catch {
      // The opaque response still needs authorization if its receipt is unavailable.
    }
    if (generation !== this.generation) return { status: 'ignored', reason: 'no-pending-tap' };
    return this.handleTap(tap, 'cold');
  }

  handleWarmTap(tap: NativeNotificationTap) {
    return this.handleTap(tap, 'warm');
  }

  async resumeDeferredTapAfterAuthentication(
    session: AuthSession,
  ): Promise<NativeNotificationTapResult> {
    const pending = await this.loadPendingIfNeeded();
    if (!pending) return { status: 'ignored', reason: 'no-pending-tap' };
    const scope = sessionScope(session);
    if (!scope || (pending.sessionScope && pending.sessionScope !== scope)) {
      await this.clearDeferredTap();
      return { status: 'ignored', reason: 'stale-session' };
    }
    if (sessionExpired(session, this.clock())) {
      await this.clearDeferredTap();
      return expiredResult(pending.notificationId);
    }
    pending.sessionScope = scope;
    await this.persistPending(pending);
    return this.resolvePending(session, pending.generation);
  }

  async resumeDeferredTapAfterSiteSwitch(
    session: AuthSession,
    siteId: string,
    intent: { notificationId: string; generation: number },
  ): Promise<NativeNotificationTapResult> {
    const normalizedSiteId = normalizeIdentifier(siteId, 256);
    const pending = await this.loadPendingIfNeeded();
    if (!normalizedSiteId || !pending || pending.notificationId !== intent.notificationId || pending.generation !== intent.generation) return { status: 'ignored', reason: 'no-pending-tap' };
    const scope = sessionScope(session);
    if (!scope || (pending.sessionScope && pending.sessionScope !== scope)) {
      await this.clearDeferredTap();
      return { status: 'ignored', reason: 'stale-session' };
    }
    if (sessionExpired(session, this.clock())) {
      await this.clearDeferredTap();
      return expiredResult(pending.notificationId);
    }
    pending.sessionScope = scope;
    await this.persistPending(pending);
    return this.resolvePending(session, pending.generation, normalizedSiteId);
  }

  isResolvedIntentCurrent(notificationId: string, generation: number): boolean {
    const pending = this.pending;
    return Boolean(pending && pending.notificationId === notificationId && pending.generation === generation &&
      this.isCurrent(pending) && !pendingExpired(pending, this.clock(), this.pendingTtlMs));
  }

  acknowledgeNavigation(notificationId: string, generation: number): Promise<void> {
    return this.isResolvedIntentCurrent(notificationId, generation) ? this.clearDeferredTap(true) : Promise.resolve();
  }

  clearDeferredTap(suppressNativeReplay = false): Promise<void> {
    const receipt = suppressNativeReplay && this.pending?.notificationId;
    this.generation += 1;
    this.pending = undefined;
    return this.enqueuePersistence(async () => {
      try {
        try {
          if (receipt) {
            await this.pendingStorage?.setItemAsync(ACKNOWLEDGED_TAP_KEY, JSON.stringify({
              notificationId: receipt,
              createdAt: this.clock().getTime(),
            }));
          }
        } finally {
          await this.pendingStorage?.deleteItemAsync(PENDING_TAP_KEY);
        }
      } catch {
        // The stored value is only a bounded opaque id and expires before reuse.
      }
    });
  }

  async discardDeferredTap(session: AuthSession, intent: { notificationId: string; generation: number }): Promise<void> {
    const pending = this.pending;
    const scope = sessionScope(session);
    if (!pending || !scope || pending.notificationId !== intent.notificationId || pending.generation !== intent.generation || !this.isCurrent(pending, scope)) return;
    await this.clearIfCurrent(pending);
  }

  isPendingIntentCurrent(session: AuthSession, intent: { notificationId: string; generation: number }): boolean {
    const pending = this.pending; const scope = sessionScope(session);
    return Boolean(pending && scope && !sessionExpired(session, this.clock()) && !pendingExpired(pending, this.clock(), this.pendingTtlMs) && pending.notificationId === intent.notificationId && pending.generation === intent.generation && this.isCurrent(pending, scope));
  }

  isCompletedIntentCurrent(generation: number): boolean {
    return Number.isSafeInteger(generation) && this.generation === generation && !this.pending;
  }

  private async handleTap(
    tap: NativeNotificationTap,
    source: 'cold' | 'warm',
  ): Promise<NativeNotificationTapResult> {
    const notificationId = normalizeIdentifier(tap?.notificationId, 128);
    if (!notificationId) return { status: 'ignored', reason: 'invalid-notification-id' };
    const pending: PendingTap = {
      notificationId,
      generation: ++this.generation,
      source,
      createdAt: this.clock().getTime(),
    };
    this.pending = pending;
    // Capture readiness before the storage write can yield to an unlock or navigator swap.
    const sessionAtTap = this.sessionRuntime.loadSession();
    await this.persistPending(pending);
    const session = await sessionAtTap;
    if (!this.isCurrent(pending)) return { status: 'ignored', reason: 'no-pending-tap' };
    if (!session) return { status: 'deferred', notificationId, source };
    const scope = sessionScope(session);
    if (!scope || sessionExpired(session, this.clock())) {
      await this.clearIfCurrent(pending);
      return expiredResult(notificationId);
    }
    pending.sessionScope = scope;
    await this.persistPending(pending);
    return this.resolvePending(session, pending.generation);
  }

  private async resolvePending(
    session: AuthSession,
    generation: number,
    explicitSiteId?: string,
  ): Promise<NativeNotificationTapResult> {
    const pending = this.pending;
    const scope = sessionScope(session);
    if (
      !pending ||
      pending.generation !== generation ||
      !scope ||
      !this.isCurrent(pending, scope)
    ) {
      return { status: 'ignored', reason: 'no-pending-tap' };
    }
    try {
      const result = await this.api.resolveNotification(session, pending.notificationId);
      if (!this.isCurrent(pending, scope)) return { status: 'ignored', reason: 'no-pending-tap' };
      if (!result.ok) {
        if (!result.error.retryable) await this.clearIfCurrent(pending);
        return { status: 'error', notificationId: pending.notificationId, error: result.error };
      }
      if (result.data.notification?.id !== pending.notificationId) {
        await this.clearIfCurrent(pending);
        return { status: 'ignored', reason: 'no-permitted-target' };
      }
      const authorized = authorizedTarget(result.data, session, this.clock());
      if (authorized.informational) {
        if (!await this.consumeIfCurrent(pending)) return { status: 'ignored', reason: 'no-pending-tap' };
        return {
          status: 'informational',
          notificationId: pending.notificationId,
          resourceType: 'report-delivery',
        };
      }
      if (!authorized.target) {
        await this.clearIfCurrent(pending);
        return { status: 'ignored', reason: authorized.reason ?? 'no-permitted-target' };
      }
      const activeSiteId = normalizeIdentifier(explicitSiteId ?? this.currentSiteId?.(), 256);
      if (authorized.target.siteId && authorized.target.siteId !== activeSiteId) {
        return {
          status: 'site-switch-required',
          notificationId: pending.notificationId,
          intentGeneration: pending.generation,
          target: authorized.target,
        };
      }
      return {
        status: 'resolved',
        notificationId: pending.notificationId,
        target: authorized.target,
        completionGeneration: pending.generation,
      };
    } catch {
      if (!this.isCurrent(pending, scope)) return { status: 'ignored', reason: 'no-pending-tap' };
      return {
        status: 'error',
        notificationId: pending.notificationId,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'Notification resolution failed.',
          retryable: true,
        },
      };
    }
  }

  private isCurrent(pending: PendingTap, scope?: string) {
    return Boolean(
      this.pending === pending &&
        this.generation === pending.generation &&
        (!scope || pending.sessionScope === scope),
    );
  }

  private async clearIfCurrent(pending: PendingTap) {
    if (this.isCurrent(pending)) await this.clearDeferredTap();
  }

  private async consumeIfCurrent(pending: PendingTap): Promise<boolean> {
    if (!this.isCurrent(pending)) return false;
    await this.clearDeferredTap();
    return this.isCompletedIntentCurrent(pending.generation + 1);
  }

  private async loadPendingIfNeeded() {
    if (this.pending && !pendingExpired(this.pending, this.clock(), this.pendingTtlMs))
      return this.pending;
    if (this.pending) await this.clearDeferredTap();
    const generation = this.generation;
    await this.persistenceQueue;
    let raw: string | null = null;
    try {
      raw = (await this.pendingStorage?.getItemAsync(PENDING_TAP_KEY)) ?? null;
    } catch {
      return undefined;
    }
    if (generation !== this.generation) return this.pending;
    const persisted = parsePersistedPending(raw);
    if (!persisted || pendingExpired(persisted, this.clock(), this.pendingTtlMs)) {
      if (raw) await this.clearDeferredTap();
      return undefined;
    }
    this.pending = { ...persisted, generation: ++this.generation };
    return this.pending;
  }

  private persistPending(pending: PendingTap) {
    const payload: PersistedPendingTap = {
      version: 1,
      notificationId: pending.notificationId,
      source: pending.source,
      createdAt: pending.createdAt,
      ...(pending.sessionScope ? { sessionScope: pending.sessionScope } : {}),
    };
    return this.enqueuePersistence(async () => {
      if (!this.isCurrent(pending)) return;
      try {
        await this.pendingStorage?.setItemAsync(PENDING_TAP_KEY, JSON.stringify(payload));
      } catch {
        // Persistence is optional; in-memory authorization remains fail closed.
      }
    });
  }

  private enqueuePersistence(operation: () => Promise<void>) {
    const next = this.persistenceQueue.then(operation, operation);
    this.persistenceQueue = next.catch(() => undefined);
    return next;
  }
}

function authorizedTarget(
  resolution: MobileNotificationResolution,
  session: AuthSession,
  now: Date,
): {
  target?: NativeNotificationNavigationTarget;
  informational?: boolean;
  reason?: 'no-permitted-target' | 'cross-tenant-target';
} {
  const target = resolution?.target;
  const notification = resolution?.notification;
  if (notification?.expiresAt != null && (typeof notification.expiresAt !== 'string' || !Number.isFinite(Date.parse(notification.expiresAt)) || Date.parse(notification.expiresAt) <= now.getTime())) return { reason: 'no-permitted-target' };
  if (!target || !notification || !permittedType(target.resourceType))
    return { reason: 'no-permitted-target' };
  const resourceId = normalizeIdentifier(target.resourceId, 256);
  const notificationResourceId = normalizeIdentifier(notification.resource?.resourceId, 256);
  if (
    !resourceId ||
    !notificationResourceId ||
    notification.resource?.resourceType !== target.resourceType ||
    notificationResourceId !== resourceId
  )
    return { reason: 'no-permitted-target' };
  const tenantId = normalizeIdentifier(session.tenantId, 256);
  const notificationTenantId = normalizeIdentifier(notification.tenantId, 256);
  if (!tenantId || (notificationTenantId && notificationTenantId !== tenantId)) {
    return { reason: 'cross-tenant-target' };
  }
  if (target.resourceType === 'report-delivery') return { informational: true };
  const siteId = normalizeIdentifier(notification.scope?.siteId, 256);
  return {
    target: {
      resourceType: target.resourceType,
      resourceId,
      screenId: SCREEN_BY_RESOURCE[target.resourceType],
      tenantId,
      ...(siteId ? { siteId } : {}),
      ...(notification.expiresAt ? { expiresAt: notification.expiresAt } : {}),
    },
  };
}

function permittedType(value: unknown): value is MobileNotificationTarget['resourceType'] {
  return (
    value === 'alert' ||
    value === 'camera' ||
    value === 'recording' ||
    value === 'lnpr' ||
    value === 'report-delivery'
  );
}

function sessionScope(session: AuthSession) {
  const tenant = normalizeIdentifier(session.tenantId, 256);
  const principal = normalizeIdentifier(session.principalId ?? session.sessionId, 256);
  const id = normalizeIdentifier(session.sessionId, 256);
  return tenant && principal && id ? `${tenant}::${principal}::${id}` : undefined;
}

function sessionExpired(session: AuthSession, now: Date) {
  if (!session.expiresAt) return false;
  const expiry = Date.parse(session.expiresAt);
  return !Number.isFinite(expiry) || expiry <= now.getTime();
}

function expiredResult(notificationId: string): NativeNotificationTapResult {
  return {
    status: 'error',
    notificationId,
    error: {
      code: 'MOBILE_SESSION_EXPIRED',
      message: 'Sign in again before opening this notification.',
      retryable: false,
    },
  };
}

function normalizeIdentifier(value: unknown, maxLength: number) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= maxLength && /^[a-z0-9._:-]+$/i.test(normalized)
    ? normalized
    : undefined;
}

function pendingExpired(value: Pick<PendingTap, 'createdAt'>, now: Date, ttlMs: number) {
  return !Number.isFinite(value.createdAt) || value.createdAt + ttlMs <= now.getTime();
}

function parsePersistedPending(raw: string | null): PersistedPendingTap | undefined {
  if (!raw || raw.length > 1_024) return undefined;
  try {
    const value = JSON.parse(raw) as Partial<PersistedPendingTap>;
    const notificationId = normalizeIdentifier(value.notificationId, 128);
    const scope = normalizeStoredScope(value.sessionScope);
    if (
      value.version !== 1 ||
      !notificationId ||
      (value.source !== 'cold' && value.source !== 'warm') ||
      typeof value.createdAt !== 'number' ||
      (value.sessionScope !== undefined && !scope)
    )
      return undefined;
    return {
      version: 1,
      notificationId,
      source: value.source,
      createdAt: value.createdAt,
      ...(scope ? { sessionScope: scope } : {}),
    };
  } catch {
    return undefined;
  }
}

function normalizeStoredScope(value: unknown) {
  if (typeof value !== 'string' || value.length > 800) return undefined;
  const parts = value.split('::');
  return parts.length === 3 && parts.every((part) => normalizeIdentifier(part, 256))
    ? value
    : undefined;
}

function expoPendingStorage(): NativeNotificationPendingStorage | undefined {
  return typeof SecureStore.getItemAsync === 'function' &&
    typeof SecureStore.setItemAsync === 'function' &&
    typeof SecureStore.deleteItemAsync === 'function'
    ? SecureStore
    : undefined;
}
