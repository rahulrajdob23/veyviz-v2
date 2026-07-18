import type { AuthSession, VeyvizApiPorts } from './veyvizPorts';
import type { NativeMobileSessionRuntime } from './mobileSessionRuntime';
import type { MobileApiResult } from './mobileApiClient';
import type { MobileApiError } from './mobileApiClient';
import type { ScreenId, ScreenStatePayload } from '../stitch/types';

type MobileScreenStateRuntimeOptions = {
  api: VeyvizApiPorts;
  sessionRuntime: Pick<NativeMobileSessionRuntime, 'loadSession'> & Partial<Pick<NativeMobileSessionRuntime, 'cacheMetadata' | 'readCachedMetadata' | 'clearCachedMetadata'>>;
  clock?: () => Date;
};

type ScreenResource =
  | 'static'
  | 'sites'
  | 'dashboard'
  | 'live-groups'
  | 'alerts'
  | 'lnpr-visits'
  | 'recordings'
  | 'notifications'
  | 'profile';

const SCREEN_RESOURCES: Partial<Record<ScreenId, ScreenResource>> = {
  'a07-site-selection': 'sites',
  'c01-dashboard-operator-center': 'dashboard',
  'c09-analytics-overview': 'dashboard',
  'c10-alert-analytics': 'alerts',
  'c11-analytics-cameras': 'live-groups',
  'c12-occupancy-analytics': 'dashboard',
  'c13-lnpr-traffic': 'lnpr-visits',
  'd01-live-grid-high-visibility': 'live-groups',
  'd05-camera-detail': 'live-groups',
  'd06-fullscreen-live-camera': 'live-groups',
  'd07-camera-diagnostics': 'live-groups',
  'e01-alert-inbox-live-queue': 'alerts',
  'e03-alert-detail-investigation': 'alerts',
  'e04-evidence-viewer-sector-a-breach': 'alerts',
  'f01-lnpr-visit-list': 'lnpr-visits',
  'f04-plate-visit-detail-standard': 'lnpr-visits',
  'f04-plate-hit-triage-critical-hit': 'lnpr-visits',
  'f07-plate-vehicle-history': 'lnpr-visits',
  'g01-recordings-browser': 'recordings',
  'g07-export-setup': 'recordings',
  'g08-export-job-progress': 'recordings',
  'g09-export-complete-share': 'recordings',
  'g13-recording-empty-error-expired-states': 'recordings',
  'b05-notification-center': 'notifications',
  'b06-notification-resolver': 'notifications',
  'h01-settings-home': 'profile',
  'h02-profile-detail-redesigned': 'profile',
  'h04-notification-preferences': 'notifications',
  'h10-clear-local-cache': 'profile',
  'h12-active-sessions': 'profile',
  'h13-security-settings': 'profile',
};

const FORBIDDEN_KEY_PATTERNS = [
  /access.*token/i,
  /refresh.*token/i,
  /^token$/i,
  /session.*id/i,
  /pkce/i,
  /^code$/i,
  /code.*verifier/i,
  /bearer/i,
  /authorization/i,
  /push.*token/i,
  /stream.*token/i,
  /stream.*url/i,
  /download.*url/i,
  /media.*url/i,
  /playback.*url/i,
  /signed.*url/i,
  /^url$/i,
  /^href$/i,
  /^uri$/i,
  /gcs.*uri/i,
  /storage.*path/i,
  /bucket/i,
  /object.*(key|ref|name|path)/i,
  /rtsp/i,
  /rtmp/i,
  /hls.*url/i,
  /dash.*url/i,
];

const PLATE_KEY_PATTERNS = [
  /^plate$/i,
  /plate.*text/i,
  /license.*plate/i,
  /plate.*number/i,
  /vehicle.*plate/i,
];

export class MobileScreenStateRuntime {
  private readonly api: VeyvizApiPorts;
  private readonly sessionRuntime: Pick<NativeMobileSessionRuntime, 'loadSession'> & Partial<Pick<NativeMobileSessionRuntime, 'cacheMetadata' | 'readCachedMetadata' | 'clearCachedMetadata'>>;
  private readonly clock: () => Date;

  constructor(options: MobileScreenStateRuntimeOptions) {
    this.api = options.api;
    this.sessionRuntime = options.sessionRuntime;
    this.clock = options.clock ?? (() => new Date());
  }

  initial(screenId: ScreenId): ScreenStatePayload {
    const resource = resourceForScreen(screenId);
    return {
      screenId,
      status: resource === 'static' ? 'static' : 'loading',
      resource,
      meta: { generatedAt: this.clock().toISOString() },
    };
  }

  async load(screenId: ScreenId): Promise<ScreenStatePayload> {
    const resource = resourceForScreen(screenId);
    if (resource === 'static') {
      return this.initial(screenId);
    }

    try {
      const session = await this.sessionRuntime.loadSession();
      if (!session) {
        return {
          screenId,
          status: 'signed-out',
          resource,
          meta: {
            generatedAt: this.clock().toISOString(),
            retryable: false,
          },
          error: {
            code: 'MOBILE_UNAUTHENTICATED',
            message: 'Sign in is required before loading mobile screen data.',
            retryable: false,
          },
        };
      }

      const result = await this.fetchResource(resource, session);
      if (!result.ok) {
        const cached = result.error.retryable
          ? await this.cachedScreenState(screenId, resource, result.error.requestId)
          : null;
        if (cached) {
          return cached;
        }

        const message = sanitizeErrorMessage(result.error.message);
        return {
          screenId,
          status: 'error',
          resource,
          meta: {
            generatedAt: this.clock().toISOString(),
            requestId: result.error.requestId,
            retryable: result.error.retryable,
          },
          error: {
            code: result.error.code,
            message,
            retryable: result.error.retryable,
          },
        };
      }

      const sanitizedData = sanitizeMobileScreenData(result.data);
      await this.cacheScreenState(resource, sanitizedData);

      return {
        screenId,
        status: 'ready',
        resource,
        data: sanitizedData,
        meta: {
          generatedAt: this.clock().toISOString(),
          requestId: stringField(result.meta, 'requestId'),
          stale: result.meta.stale === true,
        },
      };
    } catch (error) {
      const cached = await this.cachedScreenState(screenId, resource);
      if (cached) {
        return cached;
      }

      return {
        screenId,
        status: 'error',
        resource,
        meta: {
          generatedAt: this.clock().toISOString(),
          retryable: true,
        },
        error: {
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          message: sanitizeErrorMessage(
            error instanceof Error
              ? error.message
              : 'Mobile screen data request failed.',
          ),
          retryable: true,
        },
      };
    }
  }

  async selectSiteForDashboard(
    state: ScreenStatePayload | null | undefined,
    selectionIndex?: number,
  ): Promise<MobileApiResult<unknown>> {
    const session = await this.sessionRuntime.loadSession();
    if (!session) {
      return localScreenError(
        'MOBILE_SESSION_EXPIRED',
        'The mobile session expired before site selection.',
      );
    }
    const siteId = selectedSiteIdFromState(state, selectionIndex);
    if (!siteId) {
      return localScreenError(
        'MOBILE_VALIDATION_FAILED',
        'A valid site selection is required before entering the dashboard.',
      );
    }

    try {
      const result = await this.api.selectSite(session, siteId);
      if (result.ok) {
        await this.sessionRuntime.clearCachedMetadata?.();
      }
      return result;
    } catch {
      return localScreenError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Site selection is unavailable.',
        true,
      );
    }
  }


  private async cacheScreenState(resource: ScreenResource, data: unknown) {
    const path = offlineCachePathForResource(resource);
    if (!path) {
      return false;
    }

    return this.sessionRuntime.cacheMetadata?.(path, data) ?? false;
  }

  private async cachedScreenState(
    screenId: ScreenId,
    resource: ScreenResource,
    requestId?: string,
  ): Promise<ScreenStatePayload | null> {
    const path = offlineCachePathForResource(resource);
    if (!path || !this.sessionRuntime.readCachedMetadata) {
      return null;
    }

    const cached = await this.sessionRuntime.readCachedMetadata<unknown>(path);
    if (!cached) {
      return null;
    }

    return {
      screenId,
      status: 'ready',
      resource,
      data: sanitizeMobileScreenData(cached.data),
      meta: {
        generatedAt: this.clock().toISOString(),
        requestId,
        stale: true,
        retryable: true,
      },
    };
  }
  private fetchResource(
    resource: ScreenResource,
    session: AuthSession,
  ): Promise<MobileApiResult<unknown>> {
    switch (resource) {
      case 'sites':
        return this.fetchSitesWithPreferences(session);
      case 'dashboard':
        return this.api.getDashboard(session);
      case 'live-groups':
        return this.fetchLiveGroupsWithPins(session);
      case 'alerts':
        return this.api.getAlerts(session);
      case 'lnpr-visits':
        return this.api.getLnprVisits(session);
      case 'recordings':
        return this.api.getRecordings(session);
      case 'notifications':
        return this.api.listNotifications(session, { limit: 25 });
      case 'profile':
        return this.api.me(session);
      case 'static':
        return Promise.resolve({ ok: true, data: {}, meta: {} });
    }
  }

  private async fetchSitesWithPreferences(
    session: AuthSession,
  ): Promise<MobileApiResult<unknown>> {
    const [sites, preferences] = await Promise.all([
      this.api.listSites(session, { limit: 50 }),
      optionalMobileResult(() => this.api.getPreferences(session)),
    ]);
    if (!sites.ok) return sites;
    return {
      ok: true,
      data: {
        sites: sites.data,
        preferences: preferences.ok ? preferences.data : null,
      },
      meta: {
        ...sites.meta,
        preferencesAvailable: preferences.ok,
      },
    };
  }

  private async fetchLiveGroupsWithPins(
    session: AuthSession,
  ): Promise<MobileApiResult<unknown>> {
    const [liveGroups, pins] = await Promise.all([
      this.api.getLiveGroups(session, { limit: 200 }),
      optionalMobileResult(() => this.api.listPins(session, { targetType: 'camera' })),
    ]);
    if (!liveGroups.ok) return liveGroups;
    return {
      ok: true,
      data: {
        liveGroups: liveGroups.data,
        pins: pins.ok ? pins.data : [],
      },
      meta: {
        ...liveGroups.meta,
        pinsAvailable: pins.ok,
      },
    };
  }
}

async function optionalMobileResult<T>(
  load: () => Promise<MobileApiResult<T>>,
): Promise<MobileApiResult<T>> {
  try {
    return await load();
  } catch {
    return {
      ok: false,
      error: {
        code: 'MOBILE_UPSTREAM_UNAVAILABLE',
        message: 'Optional mobile state is unavailable.',
        retryable: true,
      },
      meta: {},
    };
  }
}


function offlineCachePathForResource(resource: ScreenResource) {
  switch (resource) {
    case 'sites':
      return '/sites';
    case 'profile':
      return '/me';
    default:
      return null;
  }
}
export function resourceForScreen(screenId: ScreenId): ScreenResource {
  return SCREEN_RESOURCES[screenId] ?? 'static';
}

export function sanitizeMobileScreenData(value: unknown): unknown {
  return sanitizeValue(value, 0);
}

export function screenStateForInjection(
  screenId: ScreenId,
  state: ScreenStatePayload | null | undefined,
  initialState: ScreenStatePayload,
) {
  return state?.screenId === screenId ? state : initialState;
}

export function selectedSiteIdFromState(
  state: ScreenStatePayload | null | undefined,
  selectionIndex?: number,
) {
  if (state?.screenId !== 'a07-site-selection' || state.status !== 'ready') return undefined;
  const data = state.data;
  if (!data || typeof data !== 'object') return undefined;
  const sites = Array.isArray((data as { sites?: unknown }).sites)
    ? (data as { sites: unknown[] }).sites
    : [];
  const siteIds = sites
    .map((site) => identifierField(site, 'id'))
    .filter((siteId): siteId is string => Boolean(siteId));
  const preferences = (data as { preferences?: unknown }).preferences;
  const preferredSiteId = identifierField(preferences, 'selectedSiteId');
  if (
    selectionIndex !== undefined &&
    Number.isInteger(selectionIndex) &&
    selectionIndex >= 0 &&
    selectionIndex < siteIds.length
  ) {
    return siteIds[selectionIndex];
  }
  if (preferredSiteId && siteIds.includes(preferredSiteId)) return preferredSiteId;
  return siteIds.length === 1 ? siteIds[0] : undefined;
}

export function mobileErrorScreen(
  error: Pick<MobileApiError, 'code' | 'retryable'>,
  _context?: 'live' | 'recording' | 'action',
): ScreenId {
  const code = error.code.trim().toUpperCase();
  if (/STORAGE|QUOTA|ENOSPC|HTTP_507/.test(code)) return 'i14-device-storage-full';
  if (/MAINTENANCE|SERVICE_UNAVAILABLE|HTTP_503/.test(code)) return 'i10-maintenance-mode';
  if (/UNAUTHENTICATED|SESSION_EXPIRED|TOKEN_EXPIRED|HTTP_401/.test(code)) {
    return 'i06-session-expired';
  }
  if (/PERMISSION_DENIED|TENANT_MISMATCH|FORBIDDEN|HTTP_403/.test(code)) {
    return 'i05-permission-denied';
  }
  if (/NETWORK_UNAVAILABLE|REQUEST_TIMEOUT|UPSTREAM_UNAVAILABLE|OFFLINE/.test(code)) {
    return 'i01-offline-global-state';
  }
  return 'i04-api-error-retry';
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 8) {
    return '[truncated]';
  }

  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => sanitizeValue(item, depth + 1));
  }

  if (!value || typeof value !== 'object') {
    return sanitizePrimitive(value);
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (isForbiddenKey(key)) {
      continue;
    }

    if (isPlateKey(key)) {
      sanitized[key] = '[masked]';
      sanitized.plateMasked = true;
      continue;
    }

    sanitized[key] = sanitizeValue(raw, depth + 1);
  }

  return sanitized;
}

function identifierField(value: unknown, key: string) {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = (value as Record<string, unknown>)[key];
  if (typeof candidate !== 'string') return undefined;
  const normalized = candidate.trim();
  return normalized && normalized.length <= 256 && /^[a-z0-9._:-]+$/i.test(normalized)
    ? normalized
    : undefined;
}

function localScreenError(
  code: string,
  message: string,
  retryable = false,
): MobileApiResult<unknown> {
  return { ok: false, error: { code, message, retryable }, meta: {} };
}

function sanitizePrimitive(value: unknown) {
  if (typeof value !== 'string') {
    return value;
  }

  if (
    /rtsp:\/\//i.test(value) ||
    /rtmp:\/\//i.test(value) ||
    /mediamtx/i.test(value) ||
    /x-goog-signature/i.test(value) ||
    /x-amz-signature/i.test(value) ||
    /cloudfront-(signature|policy|key-pair-id)/i.test(value) ||
    /[?&]sig=/i.test(value) ||
    /access_token=/i.test(value) ||
    /bearer\s+[a-z0-9._-]+/i.test(value)
  ) {
    return '[redacted]';
  }

  return value.replace(
    /\b[A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{3,4}\b/gi,
    '[masked-plate]',
  );
}

function sanitizeErrorMessage(message: string) {
  const sanitized = sanitizePrimitive(message);
  return typeof sanitized === 'string'
    ? sanitized
    : 'Mobile screen data request failed.';
}

function isForbiddenKey(key: string) {
  return FORBIDDEN_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

function isPlateKey(key: string) {
  return PLATE_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

function stringField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
