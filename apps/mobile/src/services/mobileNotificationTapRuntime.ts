import type { MobileApiError } from './mobileApiClient';
import type { NativeMobileSessionRuntime } from './mobileSessionRuntime';
import type {
  AuthSession,
  MobileNotificationResolution,
  MobileNotificationTarget,
  VeyvizApiPorts,
} from './veyvizPorts';
import type { ScreenId } from '../stitch/types';

export type NativeNotificationTap = {
  notificationId: string;
};

export type NativeNotificationNavigationTarget = MobileNotificationTarget & {
  screenId: ScreenId;
};

export type NativeNotificationTapResult =
  | { status: 'deferred'; notificationId: string; source: 'cold' | 'warm' }
  | { status: 'resolved'; notificationId: string; target: NativeNotificationNavigationTarget }
  | { status: 'ignored'; reason: 'invalid-notification-id' | 'no-pending-tap' | 'no-permitted-target' }
  | { status: 'error'; notificationId: string; error: MobileApiError };

export type NativeNotificationTapRuntimeOptions = {
  api: Pick<VeyvizApiPorts, 'resolveNotification'>;
  sessionRuntime: Pick<NativeMobileSessionRuntime, 'loadSession'>;
};

const SCREEN_BY_RESOURCE: Record<MobileNotificationTarget['resourceType'], ScreenId> = {
  alert: 'e03-alert-detail-investigation',
  camera: 'd05-camera-detail',
  recording: 'g01-recordings-browser',
  lnpr: 'f04-plate-visit-detail-standard',
};

export class NativeNotificationTapRuntime {
  private readonly api: Pick<VeyvizApiPorts, 'resolveNotification'>;
  private readonly sessionRuntime: Pick<NativeMobileSessionRuntime, 'loadSession'>;
  private pendingNotificationId?: string;

  constructor(options: NativeNotificationTapRuntimeOptions) {
    this.api = options.api;
    this.sessionRuntime = options.sessionRuntime;
  }

  async handleColdStartTap(tap: NativeNotificationTap): Promise<NativeNotificationTapResult> {
    return this.handleTap(tap, 'cold');
  }

  async handleWarmTap(tap: NativeNotificationTap): Promise<NativeNotificationTapResult> {
    return this.handleTap(tap, 'warm');
  }

  async resumeDeferredTapAfterAuthentication(
    session: AuthSession,
  ): Promise<NativeNotificationTapResult> {
    if (!this.pendingNotificationId) {
      return { status: 'ignored', reason: 'no-pending-tap' };
    }
    return this.resolvePending(session);
  }

  clearDeferredTap() {
    this.pendingNotificationId = undefined;
  }

  private async handleTap(
    tap: NativeNotificationTap,
    source: 'cold' | 'warm',
  ): Promise<NativeNotificationTapResult> {
    const notificationId = normalizeNotificationId(tap?.notificationId);
    if (!notificationId) {
      return { status: 'ignored', reason: 'invalid-notification-id' };
    }

    this.pendingNotificationId = notificationId;
    const session = await this.sessionRuntime.loadSession();
    if (!session) {
      return { status: 'deferred', notificationId, source };
    }
    return this.resolvePending(session);
  }

  private async resolvePending(session: AuthSession): Promise<NativeNotificationTapResult> {
    const notificationId = this.pendingNotificationId;
    if (!notificationId) {
      return { status: 'ignored', reason: 'no-pending-tap' };
    }

    try {
      const result = await this.api.resolveNotification(session, notificationId);
      if (!result.ok) {
        if (!result.error.retryable) {
          this.clearDeferredTap();
        }
        return { status: 'error', notificationId, error: result.error };
      }

      const target = permittedNavigationTarget(result.data);
      this.clearDeferredTap();
      return target
        ? { status: 'resolved', notificationId, target }
        : { status: 'ignored', reason: 'no-permitted-target' };
    } catch {
      return {
        status: 'error',
        notificationId,
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: 'Notification resolution failed.',
          retryable: true,
        },
      };
    }
  }
}

function permittedNavigationTarget(
  resolution: MobileNotificationResolution,
): NativeNotificationNavigationTarget | null {
  const target = resolution?.target;
  if (!target || !isPermittedResourceType(target.resourceType)) {
    return null;
  }
  const resourceId = normalizeResourceId(target.resourceId);
  if (!resourceId) {
    return null;
  }
  return {
    resourceType: target.resourceType,
    resourceId,
    screenId: SCREEN_BY_RESOURCE[target.resourceType],
  };
}

function isPermittedResourceType(value: unknown): value is MobileNotificationTarget['resourceType'] {
  return value === 'alert' || value === 'camera' || value === 'recording' || value === 'lnpr';
}

function normalizeNotificationId(value: unknown) {
  return normalizeIdentifier(value, 128);
}

function normalizeResourceId(value: unknown) {
  return normalizeIdentifier(value, 256);
}

function normalizeIdentifier(value: unknown, maxLength: number) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized && normalized.length <= maxLength && /^[a-z0-9._:-]+$/i.test(normalized)
    ? normalized
    : undefined;
}
