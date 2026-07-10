import {
  AuthSession,
  MobileRefreshInput,
  VeyvizApiPorts,
} from './veyvizPorts';
import { MobileApiError, MobileApiResult } from './mobileApiClient';
import {
  CachedMobileMetadata,
  PersistentMobileMetadataStorage,
  PersistentSanitizedMetadataCache,
} from './mobileMetadataCache';

export type NativeSecureStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export type NativeCacheStorage = PersistentMobileMetadataStorage;

export type NativeSessionRuntimeOptions = {
  api: VeyvizApiPorts;
  secureStorage: NativeSecureStorage;
  cacheStorage?: NativeCacheStorage;
  clock?: () => Date;
};

export type NativeSessionBootstrapResult =
  | { status: 'signed-out'; session: null }
  | { status: 'authenticated'; session: AuthSession; source: 'stored' | 'refreshed' }
  | { status: 'error'; session: null; error: MobileApiError };

const SESSION_KEY = 'veyviz.mobile.session.v1';
const SESSION_REFRESH_WINDOW_MS = 60_000;

declare const require: (specifier: string) => NativeSecureStorage;

export class NativeMobileSessionRuntime {
  private readonly api: VeyvizApiPorts;
  private readonly secureStorage: NativeSecureStorage;
  private readonly metadataCache?: PersistentSanitizedMetadataCache;
  private readonly clock: () => Date;
  private readonly mediaHandoffs = new Map<string, unknown>();

  constructor(options: NativeSessionRuntimeOptions) {
    this.api = options.api;
    this.secureStorage = options.secureStorage;
    this.clock = options.clock ?? (() => new Date());
    this.metadataCache = options.cacheStorage
      ? new PersistentSanitizedMetadataCache({
          storage: options.cacheStorage,
          clock: this.clock,
        })
      : undefined;
  }

  async saveSession(session: AuthSession) {
    assertPersistableSession(session);
    await this.secureStorage.setItemAsync(SESSION_KEY, JSON.stringify(session));
  }

  async loadSession() {
    const stored = await this.secureStorage.getItemAsync(SESSION_KEY);
    if (!stored) {
      return null;
    }

    try {
      const parsed = JSON.parse(stored) as AuthSession;
      if (!isPersistableSession(parsed)) {
        await this.clearLocalState();
        return null;
      }
      return parsed;
    } catch {
      await this.clearLocalState();
      return null;
    }
  }

  async refreshStoredSession(): Promise<MobileApiResult<AuthSession>> {
    const session = await this.loadSession();
    if (!session || !session.refreshToken || !session.sessionId || !session.deviceId || !session.tenantId) {
      await this.clearLocalState();
      return localSessionError('MOBILE_SESSION_EXPIRED', 'The mobile session is missing required refresh context.');
    }

    const input: MobileRefreshInput = {
      tenantId: session.tenantId,
      refreshToken: session.refreshToken,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
    };
    try {
      const result = await this.api.refreshSession(input);
      if (!result.ok) {
        await this.clearLocalState();
        return result;
      }

      await this.saveSession(result.data);
      return result;
    } catch (error) {
      await this.clearLocalState();
      return localSessionError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        error instanceof Error ? error.message : 'Refresh request failed.',
        true,
      );
    }
  }

  async bootstrapForLaunch(): Promise<NativeSessionBootstrapResult> {
    return this.bootstrapStoredSession();
  }

  async bootstrapForForeground(): Promise<NativeSessionBootstrapResult> {
    return this.bootstrapStoredSession();
  }

  async logoutCurrentSession() {
    const session = await this.loadSession();
    if (!session) {
      await this.clearLocalState();
      return localOk({ alreadySignedOut: true });
    }

    let firstFailure: MobileApiResult<unknown> | undefined;
    try {
      if (session.deviceId) {
        try {
          const unregisterResult = await this.api.unregisterDevice(session, session.deviceId);
          if (!unregisterResult.ok) {
            firstFailure = unregisterResult;
          }
        } catch (error) {
          firstFailure = localUnknownError(error);
        }
      }

      try {
        const logoutResult = await this.api.logout(session);
        return firstFailure ?? logoutResult;
      } catch (error) {
        return firstFailure ?? localUnknownError(error);
      }
    } finally {
      await this.clearLocalState();
    }
  }

  async revokeSessionAfterRegistrationFailure(session: AuthSession) {
    try {
      return await this.api.logout(session);
    } catch (error) {
      return localUnknownError(error);
    } finally {
      await this.clearLocalState();
    }
  }

  async logoutAllSessions(exceptCurrent = false) {
    const session = await this.loadSession();
    if (!session) {
      await this.clearLocalState();
      return localOk({ alreadySignedOut: true });
    }

    try {
      return await this.api.logoutAll(session, exceptCurrent);
    } catch (error) {
      return localUnknownError(error);
    } finally {
      await this.clearLocalState();
    }
  }

  async clearLocalState() {
    await this.secureStorage.deleteItemAsync(SESSION_KEY);
    await this.clearCachedMetadata();
  }

  async cacheMetadata<T>(path: string, data: T, method = 'GET') {
    return this.metadataCache?.write(path, data, method) ?? false;
  }

  async readCachedMetadata<T>(path: string): Promise<CachedMobileMetadata<T> | null> {
    return this.metadataCache?.read<T>(path) ?? null;
  }

  async rememberMediaHandoffForCurrentViewOnly(id: string, handoff: unknown) {
    this.mediaHandoffs.set(id, handoff);
    return true;
  }

  async clearCachedMetadata() {
    this.mediaHandoffs.clear();

    await this.metadataCache?.clear();
  }

  private async bootstrapStoredSession(): Promise<NativeSessionBootstrapResult> {
    try {
      const session = await this.loadSession();
      if (!session) {
        return { status: 'signed-out', session: null };
      }

      if (!shouldRefreshSession(session, this.clock())) {
        return { status: 'authenticated', session, source: 'stored' };
      }

      const refreshed = await this.refreshStoredSession();
      if ('error' in refreshed) {
        return { status: 'error', session: null, error: refreshed.error };
      }
      return { status: 'authenticated', session: refreshed.data, source: 'refreshed' };
    } catch (error) {
      return {
        status: 'error',
        session: null,
        error: localUnknownError(error).error,
      };
    }
  }
}

export function createExpoSecureSessionStorage(): NativeSecureStorage {
  return require('expo-secure-store');
}

function assertPersistableSession(session: AuthSession) {
  if (!isPersistableSession(session)) {
    throw new Error('Cannot persist an incomplete native mobile session.');
  }
}

function shouldRefreshSession(session: AuthSession, now: Date) {
  if (!session.expiresAt) {
    return true;
  }
  const expiresAt = Date.parse(session.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= now.getTime() + SESSION_REFRESH_WINDOW_MS;
}

function isPersistableSession(session: AuthSession): session is AuthSession & { accessToken: string } {
  return Boolean(session && typeof session.accessToken === 'string' && session.accessToken.trim());
}

function localOk<T>(data: T): MobileApiResult<T> {
  return { ok: true, data, meta: {} };
}

function localSessionError(
  code: string,
  message: string,
  retryable = false,
): MobileApiResult<AuthSession> {
  return {
    ok: false,
    error: {
      code,
      message,
      retryable,
    },
    meta: {},
  };
}

function localUnknownError(
  error: unknown,
): Extract<MobileApiResult<unknown>, { ok: false }> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_UPSTREAM_UNAVAILABLE',
      message: error instanceof Error ? error.message : 'Mobile request failed.',
      retryable: true,
    },
    meta: {},
  };
}
