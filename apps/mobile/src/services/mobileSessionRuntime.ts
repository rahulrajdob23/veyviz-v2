import {
  AuthSession,
  AuthSessionRefreshContext,
  MobileRefreshInput,
  VeyvizApiPorts,
} from './veyvizPorts';

export type NativeLocalLogoutAuthority = {
  session: AuthSession | null;
  authorityEpoch: number;
};
import { MobileApiError, MobileApiResult } from './mobileApiClient';
import {
  CachedMobileMetadata,
  MobileMetadataCacheScope,
  PersistentMobileMetadataStorage,
  PersistentSanitizedMetadataCache,
} from './mobileMetadataCache';
import { registerMobileServerSessionClear, registerMobileServerSessionPresence } from './mobileServerEndpoints';

export type NativeSecureStorage = {
  getItemAsync(key: string, options?: NativeSecureStorageOptions): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: NativeSecureStorageOptions): Promise<void>;
  deleteItemAsync(key: string, options?: NativeSecureStorageOptions): Promise<void>;
};

export type NativeSecureStorageOptions = {
  keychainAccessible?: number;
  requireAuthentication?: boolean;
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
  | { status: 'error'; session: AuthSession | null; error: MobileApiError };

export type NativeSessionRefreshResult = MobileApiResult<AuthSession> & {
  /** Authentication survived; account capabilities still require a successful /me response. */
  retainedSession?: AuthSession;
};

const SESSION_KEY = 'veyviz.mobile.session.v1';
const SESSION_REFRESH_WINDOW_MS = 60_000;
const SECURE_STORE_CHUNK_SIZE = 1_800;
const SECURE_STORE_CHUNK_MANIFEST = 'veyviz-secure-chunks-v1:';
const SECURE_STORE_CHUNK_MANIFEST_V2 = 'veyviz-secure-chunks-v2:';
const SECURE_STORE_MAX_CHUNKS = 128;

type ExpoSecureStoreModule = NativeSecureStorage & {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: number;
};

declare const require: (specifier: string) => ExpoSecureStoreModule;

export class NativeMobileSessionRuntime {
  private readonly api: VeyvizApiPorts;
  private readonly secureStorage: NativeSecureStorage;
  private readonly metadataCache?: PersistentSanitizedMetadataCache;
  private readonly clock: () => Date;
  private readonly releaseServerScope: () => void;
  private readonly releaseServerPresence: () => void;
  private readonly mediaHandoffs = new Map<string, unknown>();
  private authorityQueue: Promise<void> = Promise.resolve();
  private refreshInFlight: Promise<NativeSessionRefreshResult> | null = null;
  private stateEpoch = 0;
  private memorySession: AuthSession | null = null;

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
    // A session, its cached metadata and its held media handoffs all belong to the
    // server that issued them. Registering here means selecting a different server
    // drops them without every screen having to remember to, and the drop is awaited
    // before the new address becomes visible to any factory.
    // ponytail: never unregistered - one runtime per app launch, so nothing to leak.
    // Per-server session storage would be the upgrade, and would keep both signed in.
    this.releaseServerScope = registerMobileServerSessionClear(() => this.clearLocalState());
    this.releaseServerPresence = registerMobileServerSessionPresence(async () => this.memorySession !== null);
  }

  /** Stops this runtime being cleared when the selected server changes. */
  release() {
    this.releaseServerScope();
    this.releaseServerPresence();
  }

  async saveSession(session: AuthSession) {
    assertPersistableSession(session);
    const epoch = ++this.stateEpoch;
    this.refreshInFlight = null;
    return this.enqueueAuthorityMutation(async () => {
      if (epoch !== this.stateEpoch) return;
      await this.persistSessionLocked(session, epoch);
    });
  }

  private async persistSessionLocked(session: AuthSession, epoch = this.stateEpoch) {
    const previous = await this.readStoredSessionWithoutCleanup();
    if (previous && sessionContextChanged(previous, session)) {
      await this.secureStorage.deleteItemAsync(SESSION_KEY);
      this.mediaHandoffs.clear();
      await this.metadataCache?.clear(scopeFromSession(previous) ?? undefined);
    }
    // Password authority is memory-only. Remove legacy noninteractive token copies.
    await this.secureStorage.deleteItemAsync(SESSION_KEY);
    if (epoch !== this.stateEpoch) return;
    this.memorySession = session;
  }

  async loadSession() {
    return this.enqueueAuthorityMutation(() => this.loadSessionLocked());
  }

  private async loadSessionLocked() {
    await this.secureStorage.deleteItemAsync(SESSION_KEY);
    return this.memorySession;
  }

  async refreshStoredSession(): Promise<NativeSessionRefreshResult> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const refresh = this.performStoredSessionRefresh();
    this.refreshInFlight = refresh;
    try {
      return await refresh;
    } finally {
      if (this.refreshInFlight === refresh) this.refreshInFlight = null;
    }
  }

  async refreshProtectedSession(
    session: AuthSessionRefreshContext | AuthSession,
  ): Promise<NativeSessionRefreshResult> {
    if (!isRefreshableSessionContext(session)) {
      return localSessionError(
        'MOBILE_SESSION_EXPIRED',
        'The mobile session is missing required refresh context.',
      );
    }
    if (this.refreshInFlight) return this.refreshInFlight;
    const refresh = this.performSessionRefresh(session, this.stateEpoch, false);
    this.refreshInFlight = refresh;
    try {
      return await refresh;
    } finally {
      if (this.refreshInFlight === refresh) this.refreshInFlight = null;
    }
  }

  async revalidateProtectedSession(session: AuthSession): Promise<NativeSessionRefreshResult> {
    if (!isPersistableSession(session)) {
      return localSessionError(
        'MOBILE_SESSION_EXPIRED',
        'The mobile session is missing required access context.',
      );
    }
    if (shouldRefreshSession(session, this.clock())) {
      return this.refreshProtectedSession(session);
    }

    const epoch = this.stateEpoch;
    try {
      const access = await this.api.me(session);
      if (epoch !== this.stateEpoch) return contextChangedError();
      if (!access.ok) {
        return accountValidationRejectsSession(access.error)
          ? access
          : { ...access, retainedSession: session };
      }
      if (!accessMatchesSession(session, access.data)) {
        return localSessionError(
          'MOBILE_AUTHORITY_MISMATCH',
          'The protected principal did not match current server authority.',
        );
      }
      return localOk(session);
    } catch (error) {
      if (epoch !== this.stateEpoch) return contextChangedError();
      return { ...localSessionError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        error instanceof Error ? error.message : 'Session validation failed.',
        true,
      ), retainedSession: session };
    }
  }

  private async performStoredSessionRefresh(): Promise<NativeSessionRefreshResult> {
    const snapshot = await this.enqueueAuthorityMutation(async () => ({
      epoch: this.stateEpoch,
      session: await this.loadSessionLocked(),
    }));
    const { epoch, session } = snapshot;
    if (!isRefreshableSessionContext(session)) {
      await this.clearLocalStateIfEpoch(epoch);
      return localSessionError(
        'MOBILE_SESSION_EXPIRED',
        'The mobile session is missing required refresh context.',
      );
    }

    return this.performSessionRefresh(session, epoch);
  }

  private async performSessionRefresh(
    session: AuthSessionRefreshContext,
    epoch: number,
    persistResult = true,
  ): Promise<NativeSessionRefreshResult> {
    const input: MobileRefreshInput = {
      tenantId: session.tenantId,
      refreshToken: session.refreshToken,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      authMode: session.authMode,
    };
    let issuedSession: AuthSession | null = null;
    try {
      const result = await this.api.refreshSession(input);
      if (epoch !== this.stateEpoch) {
        return contextChangedError();
      }
      if (!result.ok) {
        if (result.error.code.trim().toUpperCase() === 'MOBILE_API_UNAVAILABLE') {
          return { ...result, error: { ...result.error, retryable: true } };
        }
        if (refreshFailureRequiresSignOut(result.error)) await this.clearLocalStateIfEpoch(epoch);
        return result;
      }

      if (!refreshSessionMatchesAuthority(session, result.data)) {
        await this.clearLocalStateIfEpoch(epoch);
        return localSessionError(
          'MOBILE_INVALID_AUTH_SESSION',
          'The refreshed session did not match current tenant, device, and principal authority.',
        );
      }
      issuedSession = result.data;
      // Rotation has already consumed the old token. Account API availability must not lose
      // its replacement; this stores authentication only, never cached capabilities.
      if (persistResult) {
        await this.enqueueAuthorityMutation(async () => {
          if (epoch !== this.stateEpoch) return;
          await this.persistSessionLocked(result.data, epoch);
        });
        if (epoch !== this.stateEpoch) return contextChangedError();
      }
      const access = await this.api.me(result.data);
      if (epoch !== this.stateEpoch) return contextChangedError();
      if (!access.ok) {
        if (accountValidationRejectsSession(access.error)) {
          await this.clearLocalStateIfEpoch(epoch);
          return access;
        }
        return { ...access, retainedSession: result.data };
      }
      if (!accessMatchesSession(result.data, access.data)) {
        await this.clearLocalStateIfEpoch(epoch);
        return localSessionError(
          'MOBILE_AUTHORITY_MISMATCH',
          'The refreshed principal did not match current server authority.',
        );
      }
      return result;
    } catch (error) {
      if (epoch !== this.stateEpoch) return contextChangedError();
      return { ...localSessionError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        error instanceof Error ? error.message : 'Refresh request failed.',
        true,
      ), ...(issuedSession ? { retainedSession: issuedSession } : {}) };
    }
  }

  async bootstrapForLaunch(): Promise<NativeSessionBootstrapResult> {
    return this.bootstrapStoredSession();
  }

  async bootstrapForForeground(): Promise<NativeSessionBootstrapResult> {
    return this.bootstrapStoredSession();
  }

  async logoutCurrentSession(held?: AuthSession | null) {
    const authority = await this.clearLocalAuthorityForLogout();
    return this.revokeCapturedSession(held ?? authority.session);
  }

  cancelPendingAuthority() {
    this.stateEpoch += 1;
    this.refreshInFlight = null;
  }

  async clearLocalAuthorityForLogout(): Promise<NativeLocalLogoutAuthority> {
    const authorityEpoch = ++this.stateEpoch;
    this.refreshInFlight = null;
    const session = await this.enqueueAuthorityMutation(async () => {
      const current = await this.readStoredSessionWithoutCleanup();
      await this.clearLocalStateLocked(current);
      return current;
    });
    return { session, authorityEpoch };
  }

  async revokeCapturedSession(session: AuthSession | null) {
    if (!session) return localOk({ alreadySignedOut: true });

    try {
      return await this.api.logout(session);
    } catch (error) {
      return localUnknownError(error);
    }
  }

  async revokeSessionAfterRegistrationFailure(session: AuthSession) {
    await this.clearLocalState();
    try {
      return await this.api.logout(session);
    } catch (error) {
      return localUnknownError(error);
    }
  }

  async logoutAllSessions(exceptCurrent = false) {
    const { session } = await this.clearLocalAuthorityForLogout();
    if (!session) return localOk({ alreadySignedOut: true });

    try {
      return await this.api.logoutAll(session, exceptCurrent);
    } catch (error) {
      return localUnknownError(error);
    }
  }

  async clearLocalState() {
    this.stateEpoch += 1;
    this.refreshInFlight = null;
    await this.enqueueAuthorityMutation(() => this.clearLocalStateLocked());
  }

  private async clearLocalStateLocked(knownSession?: AuthSession | null) {
    const session =
      knownSession === undefined ? await this.readStoredSessionWithoutCleanup() : knownSession;
    await this.secureStorage.deleteItemAsync(SESSION_KEY);
    this.memorySession = null;
    this.mediaHandoffs.clear();
    await this.metadataCache?.clear(scopeFromSession(session) ?? undefined);
  }

  private async clearLocalStateIfEpoch(expectedEpoch: number) {
    return this.enqueueAuthorityMutation(async () => {
      if (expectedEpoch !== this.stateEpoch) return false;
      this.stateEpoch += 1;
      this.refreshInFlight = null;
      await this.clearLocalStateLocked();
      return true;
    });
  }

  async cacheMetadata<T>(path: string, data: T, method = 'GET') {
    const scope = await this.currentMetadataScope();
    return scope ? (this.metadataCache?.write(path, data, method, scope) ?? false) : false;
  }

  async readCachedMetadata<T>(path: string): Promise<CachedMobileMetadata<T> | null> {
    const scope = await this.currentMetadataScope();
    return scope ? (this.metadataCache?.read<T>(path, scope) ?? null) : null;
  }

  async rememberMediaHandoffForCurrentViewOnly(id: string, handoff: unknown) {
    this.mediaHandoffs.set(id, handoff);
    return true;
  }

  async clearCachedMetadata() {
    this.mediaHandoffs.clear();
    const scope = await this.currentMetadataScope();
    await this.metadataCache?.clear(scope ?? undefined);
  }

  private async currentMetadataScope(): Promise<MobileMetadataCacheScope | null> {
    const session = await this.loadSession();
    const tenantId = session?.tenantId?.trim();
    const principalId = session?.principalId?.trim() || session?.sessionId?.trim();
    return tenantId && principalId ? { tenantId, principalId } : null;
  }

  private async bootstrapStoredSession(): Promise<NativeSessionBootstrapResult> {
    let heldSession: AuthSession | null = null;
    const epoch = this.stateEpoch;
    try {
      const session = await this.loadSession();
      heldSession = session;
      if (epoch !== this.stateEpoch) {
        return { status: 'error', session: null, error: contextChangedError().error };
      }
      if (!session) {
        return { status: 'signed-out', session: null };
      }

      if (!shouldRefreshSession(session, this.clock())) {
        const access = await this.api.me(session);
        if (epoch !== this.stateEpoch) {
          return { status: 'error', session: null, error: contextChangedError().error };
        }
        if (!access.ok) {
          if (accountValidationRejectsSession(access.error)) await this.clearLocalStateIfEpoch(epoch);
          return {
            status: 'error',
            session: accountValidationRejectsSession(access.error) ? null : session,
            error: access.error,
          };
        }
        if (!accessMatchesSession(session, access.data)) {
          await this.clearLocalStateIfEpoch(epoch);
          return {
            status: 'error',
            session: null,
            error: localSessionError(
              'MOBILE_AUTHORITY_MISMATCH',
              'The stored principal did not match current server authority.',
            ).error,
          };
        }
        return { status: 'authenticated', session, source: 'stored' };
      }

      const refreshed = await this.refreshStoredSession();
      if ('error' in refreshed) {
        return {
          status: 'error',
          session: epoch === this.stateEpoch
            ? refreshed.retainedSession ?? (refreshed.error.retryable ? session : null)
            : null,
          error: refreshed.error,
        };
      }
      if (epoch !== this.stateEpoch) {
        return { status: 'error', session: null, error: contextChangedError().error };
      }
      return { status: 'authenticated', session: refreshed.data, source: 'refreshed' };
    } catch (error) {
      return {
        status: 'error',
        session: epoch === this.stateEpoch ? heldSession : null,
        error: localUnknownError(error).error,
      };
    }
  }

  private async readStoredSessionWithoutCleanup() {
    return this.memorySession;
  }

  private enqueueAuthorityMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.authorityQueue.then(operation, operation);
    this.authorityQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export function createExpoSecureSessionStorage(): NativeSecureStorage {
  const secureStore = require('expo-secure-store');
  const options: NativeSecureStorageOptions = {
    // Background refresh needs non-interactive access after the first device unlock.
    // THIS_DEVICE_ONLY prevents session migration through an iOS device backup.
    keychainAccessible: secureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    requireAuthentication: false,
  };
  type Bank = 'a' | 'b';
  type Manifest = { version: 1; count: number } | { version: 2; bank: Bank; count: number };
  let mutationQueue: Promise<void> = Promise.resolve();
  const legacyChunkKey = (key: string, index: number) => `${key}.chunk.${index}`;
  const bankChunkKey = (key: string, bank: Bank, index: number) => `${key}.chunk.${bank}.${index}`;
  const bankCountKey = (key: string, bank: Bank) => `${key}.chunk.${bank}.count`;
  const parseCount = (value: string | null) => {
    const count = Number.parseInt(value ?? '', 10);
    return Number.isSafeInteger(count) && count > 0 && count <= SECURE_STORE_MAX_CHUNKS ? count : 0;
  };
  const manifest = (stored: string | null): Manifest | null => {
    if (stored?.startsWith(SECURE_STORE_CHUNK_MANIFEST_V2)) {
      const [bank, countText] = stored.slice(SECURE_STORE_CHUNK_MANIFEST_V2.length).split(':');
      const count = parseCount(countText ?? null);
      return (bank === 'a' || bank === 'b') && count ? { version: 2, bank, count } : null;
    }
    if (stored?.startsWith(SECURE_STORE_CHUNK_MANIFEST)) {
      const count = parseCount(stored.slice(SECURE_STORE_CHUNK_MANIFEST.length));
      return count ? { version: 1, count } : null;
    }
    return null;
  };
  const deleteLegacyChunks = async (key: string, count: number) => {
    for (let index = 0; index < count; index += 1) {
      await secureStore.deleteItemAsync(legacyChunkKey(key, index), options);
    }
  };
  const bankCount = async (key: string, bank: Bank) =>
    parseCount(await secureStore.getItemAsync(bankCountKey(key, bank), options));
  const deleteBank = async (key: string, bank: Bank) => {
    const count = await bankCount(key, bank);
    for (let index = 0; index < count; index += 1) {
      await secureStore.deleteItemAsync(bankChunkKey(key, bank, index), options);
    }
    await secureStore.deleteItemAsync(bankCountKey(key, bank), options);
  };
  const enqueueMutation = <T>(operation: () => Promise<T>) => {
    const result = mutationQueue.then(operation, operation);
    mutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  return {
    async getItemAsync(key) {
      const stored = await secureStore.getItemAsync(key, options);
      const current = manifest(stored);
      if (!current) return stored;
      const chunks: string[] = [];
      for (let index = 0; index < current.count; index += 1) {
        const chunk = await secureStore.getItemAsync(
          current.version === 2
            ? bankChunkKey(key, current.bank, index)
            : legacyChunkKey(key, index),
          options,
        );
        if (chunk === null) {
          await secureStore.deleteItemAsync(key, options);
          if (current.version === 2) await deleteBank(key, current.bank);
          else await deleteLegacyChunks(key, current.count);
          return null;
        }
        chunks.push(chunk);
      }
      return chunks.join('');
    },
    async setItemAsync(key, value) {
      return enqueueMutation(async () => {
        const previousStored = await secureStore.getItemAsync(key, options);
        const previous = manifest(previousStored);
        if (value.length <= SECURE_STORE_CHUNK_SIZE) {
          await secureStore.setItemAsync(key, value, options);
          if (previous?.version === 1) await deleteLegacyChunks(key, previous.count);
          await deleteBank(key, 'a');
          await deleteBank(key, 'b');
          return;
        }

        const targetBank: Bank = previous?.version === 2 && previous.bank === 'a' ? 'b' : 'a';
        await deleteBank(key, targetBank);
        const chunks = Array.from(
          { length: Math.ceil(value.length / SECURE_STORE_CHUNK_SIZE) },
          (_, index) =>
            value.slice(index * SECURE_STORE_CHUNK_SIZE, (index + 1) * SECURE_STORE_CHUNK_SIZE),
        );
        try {
          for (let index = 0; index < chunks.length; index += 1) {
            await secureStore.setItemAsync(
              bankCountKey(key, targetBank),
              String(index + 1),
              options,
            );
            await secureStore.setItemAsync(
              bankChunkKey(key, targetBank, index),
              chunks[index],
              options,
            );
          }
          await secureStore.setItemAsync(
            key,
            `${SECURE_STORE_CHUNK_MANIFEST_V2}${targetBank}:${chunks.length}`,
            options,
          );
        } catch (error) {
          await deleteBank(key, targetBank).catch(() => undefined);
          throw error;
        }
        if (previous?.version === 1) await deleteLegacyChunks(key, previous.count);
        if (previous?.version === 2) await deleteBank(key, previous.bank);
      });
    },
    async deleteItemAsync(key) {
      return enqueueMutation(async () => {
        const stored = await secureStore.getItemAsync(key, options);
        const current = manifest(stored);
        // Remove the authority pointer first. Cleanup failure cannot leave a readable session.
        await secureStore.deleteItemAsync(key, options);
        if (current?.version === 1) await deleteLegacyChunks(key, current.count);
        await deleteBank(key, 'a');
        await deleteBank(key, 'b');
      });
    },
  };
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

function isPersistableSession(
  session: AuthSession,
): session is AuthSession & { accessToken: string } {
  return Boolean(
    session &&
      requiredSessionField(session.accessToken) &&
      requiredSessionField(session.refreshToken) &&
      requiredSessionField(session.sessionId) &&
      requiredSessionField(session.deviceId) &&
      requiredSessionField(session.tenantId) &&
      requiredSessionField(session.principalId) &&
      requiredSessionField(session.expiresAt) &&
      Number.isFinite(Date.parse(session.expiresAt)),
  );
}

function isRefreshableSessionContext(
  session: AuthSessionRefreshContext | AuthSession | null | undefined,
): session is AuthSessionRefreshContext {
  return Boolean(
    session &&
      requiredSessionField(session.refreshToken) &&
      requiredSessionField(session.sessionId) &&
      requiredSessionField(session.deviceId) &&
      requiredSessionField(session.tenantId) &&
      requiredSessionField(session.principalId) &&
      (session.authMode === undefined ||
        session.authMode === 'pkce' ||
        session.authMode === 'native-credential'),
  );
}

function requiredSessionField(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function sessionContextChanged(previous: AuthSession, next: AuthSession) {
  return (
    previous.tenantId !== next.tenantId ||
    previous.deviceId !== next.deviceId ||
    (previous.principalId?.trim() || previous.sessionId) !==
      (next.principalId?.trim() || next.sessionId)
  );
}

function refreshFailureRequiresSignOut(error: MobileApiError) {
  const code = error.code.trim().toUpperCase();
  return (
    !error.retryable ||
    error.status === 401 ||
    error.status === 403 ||
    code.includes('INVALID_GRANT') ||
    code.includes('UNAUTHENTICATED') ||
    code.includes('UNAUTHORIZED') ||
    code.includes('FORBIDDEN') ||
    code.includes('PERMISSION_DENIED') ||
    code.includes('SESSION_EXPIRED') ||
    code.includes('SESSION_REVOKED')
  );
}

function accountValidationRejectsSession(error: MobileApiError) {
  const code = error.code.trim().toUpperCase();
  return (
    error.status === 401 ||
    code.includes('UNAUTHENTICATED') ||
    code.includes('SESSION_EXPIRED') ||
    code.includes('SESSION_REVOKED') ||
    code.includes('AUTHORITY_MISMATCH')
  );
}

function refreshSessionMatchesAuthority(previous: AuthSessionRefreshContext, next: AuthSession) {
  return (
    isPersistableSession(next) &&
    next.tenantId === previous.tenantId &&
    next.deviceId === previous.deviceId &&
    next.sessionId === previous.sessionId &&
    next.principalId === previous.principalId
  );
}

function accessMatchesSession(session: AuthSession, access: { principalIds?: unknown }) {
  return Array.isArray(access.principalIds) && access.principalIds.includes(session.principalId);
}

function scopeFromSession(
  session: AuthSession | null | undefined,
): MobileMetadataCacheScope | null {
  const tenantId = session?.tenantId?.trim();
  const principalId = session?.principalId?.trim() || session?.sessionId?.trim();
  return tenantId && principalId ? { tenantId, principalId } : null;
}

function contextChangedError() {
  return localSessionError(
    'MOBILE_SESSION_CONTEXT_CHANGED',
    'A newer mobile session replaced this operation.',
    true,
  );
}

function localOk<T>(data: T): MobileApiResult<T> {
  return { ok: true, data, meta: {} };
}

function localSessionError(
  code: string,
  message: string,
  retryable = false,
): Extract<MobileApiResult<AuthSession>, { ok: false }> {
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

function localUnknownError(error: unknown): Extract<MobileApiResult<unknown>, { ok: false }> {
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
