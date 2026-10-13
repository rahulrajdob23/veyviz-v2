import { AuthSession, MobileDeviceInfo, VeyvizApiPorts } from './veyvizPorts';
import { MobileApiResult } from './mobileApiClient';
import { NativeMobileSessionRuntime, NativeSecureStorage } from './mobileSessionRuntime';

export type NativePkceAuthConfig = {
  issuer: string;
  clientId: string;
  redirectUri: string;
  tenantId?: string;
  scopes?: string[];
  device: MobileDeviceInfo;
};

export type NativePkceAuthorization = {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  callbackUrl: string;
  state: string;
  expectedState: string;
  nonce: string;
  expectedNonce: string;
};

export type NativePkceTrustPolicy = {
  issuers: readonly string[];
  issuerRealmBaseUrls: readonly string[];
  clientIds: readonly string[];
  redirectUris: readonly string[];
};

export type NativePkcePendingAuthorization = {
  version: 1;
  issuer: string;
  clientId: string;
  redirectUri: string;
  tenantId: string;
  state: string;
  nonce: string;
  createdAt: string;
  expiresAt: string;
};

export type NativePkcePendingAuthorizationStore = {
  load(): Promise<NativePkcePendingAuthorization | null>;
  save(value: NativePkcePendingAuthorization): Promise<void>;
  clear(): Promise<void>;
};

export type NativePkceAuthorizationLifecycle = {
  markPending(input: Pick<NativePkcePendingAuthorization, 'state' | 'nonce'>): Promise<void>;
  assertPending(input: Pick<NativePkcePendingAuthorization, 'state' | 'nonce'>): Promise<void>;
};

export type NativePkceAuthorizationClient = {
  authorize(
    config: NativePkceAuthConfig,
    lifecycle?: NativePkceAuthorizationLifecycle,
  ): Promise<NativePkceAuthorization>;
  cancelPendingAuthorization?(): Promise<void>;
};

type NativePkceEnv = {
  EXPO_PUBLIC_MOBILE_OIDC_ISSUER?: string;
  EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUERS?: string;
  EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS?: string;
  EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID?: string;
  EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS?: string;
  EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI?: string;
  EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS?: string;
  EXPO_PUBLIC_MOBILE_TENANT_ID?: string;
};

export type NativePkceAuthRuntimeOptions = {
  api: VeyvizApiPorts;
  sessionRuntime: Pick<NativeMobileSessionRuntime, 'saveSession' | 'clearLocalState'>;
  authorizationClient: NativePkceAuthorizationClient;
  trustPolicy?: NativePkceTrustPolicy;
  pendingAuthorizationStore?: NativePkcePendingAuthorizationStore;
  clock?: () => Date;
  authorizationTimeoutMs?: number;
};

type ExpoSecureStoreModule = NativeSecureStorage & {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: number;
};
type ExpoCryptoModule = { getRandomBytesAsync(length: number): Promise<Uint8Array> };
declare const require: (specifier: string) => Record<string, unknown>;

const PENDING_AUTH_KEY = 'veyviz.mobile.pkce.pending.v1';
const DEFAULT_AUTH_TIMEOUT_MS = 120_000;
const MIN_AUTH_TIMEOUT_MS = 5_000;
const MAX_AUTH_TIMEOUT_MS = 300_000;

export class NativePkceAuthRuntime {
  private readonly api: VeyvizApiPorts;
  private readonly sessions: Pick<NativeMobileSessionRuntime, 'saveSession' | 'clearLocalState'>;
  private readonly client: NativePkceAuthorizationClient;
  private readonly trustPolicy: NativePkceTrustPolicy;
  private readonly pending: NativePkcePendingAuthorizationStore;
  private readonly clock: () => Date;
  private readonly timeoutMs: number;
  private readonly consumedStates = new Set<string>();
  private generation = 0;

  constructor(options: NativePkceAuthRuntimeOptions) {
    this.api = options.api;
    this.sessions = options.sessionRuntime;
    this.client = options.authorizationClient;
    this.trustPolicy = options.trustPolicy ?? createPkceTrustPolicyFromEnv();
    this.pending = options.pendingAuthorizationStore ?? createMemoryPendingAuthorizationStore();
    this.clock = options.clock ?? (() => new Date());
    this.timeoutMs = clampTimeout(options.authorizationTimeoutMs);
  }

  async startLogin(config: NativePkceAuthConfig): Promise<MobileApiResult<AuthSession>> {
    const generation = ++this.generation;
    const configError = validateConfig(config, this.trustPolicy);
    if (configError) {
      await this.failClosed();
      return configError;
    }
    const trustedConfig = { ...config, tenantId: config.tenantId!.trim() };
    await this.failClosed();
    let authorization: NativePkceAuthorization | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const lifecycle = this.lifecycle(trustedConfig, generation);
      authorization = await Promise.race([
        this.client.authorize(trustedConfig, lifecycle),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new PkceFailure('MOBILE_AUTH_TIMEOUT', 'Sign-in timed out. Retry safely.', true),
              ),
            this.timeoutMs,
          );
        }),
      ]);
      if (generation !== this.generation) throw cancelled();
      await lifecycle.markPending({ state: authorization.state, nonce: authorization.nonce });
      const callbackError = validateAuthorization(
        trustedConfig,
        authorization,
        this.consumedStates,
      );
      if (callbackError) return callbackError;
      await lifecycle.assertPending({ state: authorization.state, nonce: authorization.nonce });
      this.consumedStates.add(authorization.state);

      const result = await this.api.exchangeAuthorizationCode({
        code: authorization.code,
        codeVerifier: authorization.codeVerifier,
        redirectUri: authorization.redirectUri,
        tenantId: trustedConfig.tenantId,
        device: trustedConfig.device,
      });
      if (generation !== this.generation) throw cancelled();
      if (!result.ok) return result;

      const sessionError = validateReturnedSession(trustedConfig, result.data, this.clock());
      if (sessionError) return sessionError;
      const access = await this.api.me(result.data);
      if (!access.ok) return access;
      if (!access.data.principalIds.includes(result.data.principalId!)) {
        return authError(
          'MOBILE_AUTHORITY_MISMATCH',
          'The authenticated principal did not match current server authority.',
        );
      }
      if (generation !== this.generation) throw cancelled();
      await this.sessions.saveSession(result.data);
      await this.pending.clear();
      return result;
    } catch (error) {
      return failureFrom(error);
    } finally {
      if (timer) clearTimeout(timer);
      if (authorization) wipeAuthorization(authorization);
      if (generation === this.generation) await this.pending.clear().catch(() => undefined);
      if (generation === this.generation && authorization === undefined) {
        await this.sessions.clearLocalState().catch(() => undefined);
      }
    }
  }

  async cancelPendingLogin() {
    this.generation += 1;
    await Promise.allSettled([
      this.client.cancelPendingAuthorization?.(),
      this.pending.clear(),
      this.sessions.clearLocalState(),
    ]);
  }

  private lifecycle(
    config: NativePkceAuthConfig & { tenantId: string },
    generation: number,
  ): NativePkceAuthorizationLifecycle {
    return {
      markPending: async ({ state, nonce }) => {
        if (generation !== this.generation) throw cancelled();
        const now = this.clock();
        await this.pending.save({
          version: 1,
          issuer: canonicalUrl(config.issuer),
          clientId: config.clientId.trim(),
          redirectUri: canonicalUrl(config.redirectUri),
          tenantId: config.tenantId,
          state,
          nonce,
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + this.timeoutMs).toISOString(),
        });
      },
      assertPending: async ({ state, nonce }) => {
        const value = await this.pending.load();
        if (
          !value ||
          value.issuer !== canonicalUrl(config.issuer) ||
          value.clientId !== config.clientId.trim() ||
          value.redirectUri !== canonicalUrl(config.redirectUri) ||
          value.tenantId !== config.tenantId ||
          value.state !== state ||
          value.nonce !== nonce ||
          Date.parse(value.expiresAt) <= this.clock().getTime()
        ) {
          throw new PkceFailure(
            'MOBILE_VALIDATION_FAILED',
            'Native PKCE pending authorization validation failed.',
          );
        }
      },
    };
  }

  private async failClosed() {
    await Promise.allSettled([this.pending.clear(), this.sessions.clearLocalState()]);
  }
}

export function createExpoPkceAuthorizationClient(
  options: {
    pendingAuthorizationStore?: NativePkcePendingAuthorizationStore;
    randomBytes?: (length: number) => Promise<Uint8Array>;
  } = {},
): NativePkceAuthorizationClient {
  const securePending = options.pendingAuthorizationStore ?? createExpoPendingAuthorizationStore();
  const randomBytes = options.randomBytes ?? expoRandomBytes;
  let generation = 0;
  let active = false;
  return {
    async authorize(config, runtimeLifecycle) {
      if (active)
        throw new PkceFailure('MOBILE_AUTH_IN_PROGRESS', 'A sign-in request is already active.');
      active = true;
      const ownGeneration = ++generation;
      const authSession = require('expo-auth-session') as {
        ResponseType: { Code: string };
        CodeChallengeMethod: { S256: string };
        loadAsync(
          request: Record<string, unknown>,
          issuer: string,
        ): Promise<{
          codeVerifier?: string;
          state: string;
          promptAsync(discovery: Record<string, unknown>): Promise<{
            type: string;
            params?: Record<string, string>;
            url?: string;
          }>;
        }>;
        resolveDiscoveryAsync(issuer: string): Promise<Record<string, unknown>>;
      };
      const nonce = base64Url(await randomBytes(32));
      try {
        const discovery = await authSession.resolveDiscoveryAsync(config.issuer);
        const request = await authSession.loadAsync(
          {
            clientId: config.clientId,
            redirectUri: config.redirectUri,
            responseType: authSession.ResponseType.Code,
            scopes: config.scopes ?? ['openid', 'profile', 'email', 'offline_access'],
            usePKCE: true,
            codeChallengeMethod: authSession.CodeChallengeMethod.S256,
            extraParams: { nonce },
          },
          config.issuer,
        );
        if (!request.state)
          throw new PkceFailure('MOBILE_VALIDATION_FAILED', 'PKCE state unavailable.');
        const localLifecycle = localPendingLifecycle(config, securePending, runtimeLifecycle);
        await localLifecycle.markPending({ state: request.state, nonce });
        const result = await request.promptAsync(discovery);
        if (generation !== ownGeneration) throw cancelled();
        if (result.type === 'cancel' || result.type === 'dismiss') throw cancelled();
        if (
          result.type !== 'success' ||
          !result.params?.code ||
          !request.codeVerifier ||
          result.params.state !== request.state ||
          !result.url ||
          !callbackMatches(config.redirectUri, result.url)
        ) {
          throw new PkceFailure(
            'MOBILE_UNAUTHENTICATED',
            'Native PKCE returned an invalid response.',
          );
        }
        await localLifecycle.assertPending({ state: request.state, nonce });
        return {
          code: result.params.code,
          codeVerifier: request.codeVerifier,
          redirectUri: config.redirectUri,
          callbackUrl: result.url,
          state: result.params.state,
          expectedState: request.state,
          nonce,
          expectedNonce: nonce,
        };
      } finally {
        active = false;
      }
    },
    async cancelPendingAuthorization() {
      generation += 1;
      const browser = require('expo-web-browser') as { dismissAuthSession?: () => void };
      browser.dismissAuthSession?.();
      await securePending.clear();
      active = false;
    },
  };
}

export function createExpoPendingAuthorizationStore(): NativePkcePendingAuthorizationStore {
  const secureStore = require('expo-secure-store') as ExpoSecureStoreModule;
  const options = {
    keychainAccessible: secureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    requireAuthentication: false,
  };
  return {
    async load() {
      const stored = await secureStore.getItemAsync(PENDING_AUTH_KEY, options);
      if (!stored) return null;
      try {
        const value = JSON.parse(stored) as NativePkcePendingAuthorization;
        if (isPending(value)) return value;
      } catch {
        // Fail closed below.
      }
      await secureStore.deleteItemAsync(PENDING_AUTH_KEY, options);
      return null;
    },
    async save(value) {
      if (!isPending(value))
        throw new PkceFailure('MOBILE_VALIDATION_FAILED', 'Invalid pending authorization.');
      await secureStore.setItemAsync(PENDING_AUTH_KEY, JSON.stringify(value), options);
    },
    async clear() {
      await secureStore.deleteItemAsync(PENDING_AUTH_KEY, options);
    },
  };
}

function expoPublicPkceEnv(): NativePkceEnv {
  return {
    EXPO_PUBLIC_MOBILE_OIDC_ISSUER: process.env.EXPO_PUBLIC_MOBILE_OIDC_ISSUER,
    EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUERS: process.env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUERS,
    EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS:
      process.env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS,
    EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID: process.env.EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID,
    EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS:
      process.env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS,
    EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI: process.env.EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI,
    EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS:
      process.env.EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS,
    EXPO_PUBLIC_MOBILE_TENANT_ID: process.env.EXPO_PUBLIC_MOBILE_TENANT_ID,
  };
}

export function createPkceTrustPolicyFromEnv(
  env: NativePkceEnv = expoPublicPkceEnv(),
): NativePkceTrustPolicy {
  return {
    issuers: envList(
      env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUERS,
      env.EXPO_PUBLIC_MOBILE_OIDC_ISSUER,
    ),
    issuerRealmBaseUrls: envList(env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS),
    clientIds: envList(
      env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS,
      env.EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID,
    ),
    redirectUris: envList(
      env.EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS,
      env.EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI,
    ),
  };
}

export function createPkceConfigFromEnv(
  device: MobileDeviceInfo,
  env: NativePkceEnv = expoPublicPkceEnv(),
): NativePkceAuthConfig {
  return {
    issuer: env.EXPO_PUBLIC_MOBILE_OIDC_ISSUER ?? '',
    clientId: env.EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID ?? '',
    redirectUri: env.EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI ?? '',
    tenantId: env.EXPO_PUBLIC_MOBILE_TENANT_ID,
    device,
  };
}

function validateConfig(config: NativePkceAuthConfig, trust: NativePkceTrustPolicy) {
  const tenant = config.tenantId?.trim();
  if (!config.issuer.trim() || !config.clientId.trim() || !config.redirectUri.trim() || !tenant) {
    return validationError('Native PKCE issuer, client id, redirect URI, and tenant are required.');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(tenant)) return validationError('Native PKCE tenant is invalid.');
  try {
    const issuer = new URL(config.issuer);
    const redirect = new URL(config.redirectUri);
    if (
      issuer.protocol !== 'https:' ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash ||
      redirect.protocol === 'http:' ||
      redirect.protocol === 'https:' ||
      redirect.username ||
      redirect.password ||
      redirect.search ||
      redirect.hash
    ) {
      return validationError(
        'Native PKCE requires an HTTPS issuer and an explicit app callback URI.',
      );
    }
  } catch {
    return validationError('Native PKCE issuer and redirect URI must be absolute URLs.');
  }
  if (!matchesTrust(config, trust)) {
    return validationError('Native PKCE configuration is not permitted by this signed app build.');
  }
  if (!config.device.deviceId.trim() || !config.device.appVersion.trim()) {
    return validationError('Native device id and app version are required for mobile auth.');
  }
  return null;
}

function validateAuthorization(
  config: NativePkceAuthConfig,
  auth: NativePkceAuthorization,
  consumed: ReadonlySet<string>,
) {
  if (
    !auth.code.trim() ||
    auth.codeVerifier.length < 43 ||
    auth.codeVerifier.length > 128 ||
    !/^[A-Za-z0-9._~-]+$/.test(auth.codeVerifier) ||
    !auth.state ||
    auth.state !== auth.expectedState ||
    consumed.has(auth.state) ||
    !auth.nonce ||
    auth.nonce !== auth.expectedNonce ||
    auth.redirectUri !== config.redirectUri ||
    !callbackMatches(config.redirectUri, auth.callbackUrl)
  ) {
    return validationError('Native PKCE callback validation failed.');
  }
  return null;
}

function validateReturnedSession(
  config: NativePkceAuthConfig & { tenantId: string },
  session: AuthSession,
  now: Date,
) {
  const expires = Date.parse(session?.expiresAt ?? '');
  if (
    !nonEmpty(session?.accessToken) ||
    !nonEmpty(session?.refreshToken) ||
    !nonEmpty(session?.sessionId) ||
    !nonEmpty(session?.deviceId) ||
    !nonEmpty(session?.tenantId) ||
    !nonEmpty(session?.principalId) ||
    !Number.isFinite(expires) ||
    expires <= now.getTime() ||
    session.tenantId !== config.tenantId ||
    session.deviceId !== config.device.deviceId
  ) {
    return authError(
      'MOBILE_INVALID_AUTH_SESSION',
      'The authentication response did not match the approved tenant and device authority.',
    );
  }
  return null;
}

function callbackMatches(expectedUri: string, callbackUri: string) {
  try {
    const expected = new URL(expectedUri);
    const callback = new URL(callbackUri);
    return (
      !callback.hash &&
      expected.protocol === callback.protocol &&
      expected.host === callback.host &&
      expected.pathname === callback.pathname &&
      expected.search === ''
    );
  } catch {
    return false;
  }
}

function matchesTrust(config: NativePkceAuthConfig, trust: NativePkceTrustPolicy) {
  const tenant = config.tenantId?.trim() ?? '';
  const issuer = canonicalUrl(config.issuer);
  const exactIssuer = new Set(trust.issuers.map(canonicalUrl)).has(issuer);
  const tenantRealmIssuer = trust.issuerRealmBaseUrls.some(
    (base) => issuer === `${canonicalUrl(base)}/${encodeURIComponent(tenant)}`,
  );
  return (
    (exactIssuer || tenantRealmIssuer) &&
    new Set(trust.clientIds.map((value) => value.trim())).has(config.clientId.trim()) &&
    new Set(trust.redirectUris.map(canonicalUrl)).has(canonicalUrl(config.redirectUri))
  );
}

function canonicalUrl(value: string) {
  try {
    const url = new URL(value.trim());
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return '';
  }
}

function localPendingLifecycle(
  config: NativePkceAuthConfig,
  store: NativePkcePendingAuthorizationStore,
  runtime?: NativePkceAuthorizationLifecycle,
): NativePkceAuthorizationLifecycle {
  return {
    markPending: async (input) => {
      const now = new Date();
      await store.save({
        version: 1,
        issuer: canonicalUrl(config.issuer),
        clientId: config.clientId.trim(),
        redirectUri: canonicalUrl(config.redirectUri),
        tenantId: config.tenantId?.trim() ?? '',
        ...input,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + DEFAULT_AUTH_TIMEOUT_MS).toISOString(),
      });
      await runtime?.markPending(input);
    },
    assertPending: async (input) => {
      const pending = await store.load();
      if (!pending || pending.state !== input.state || pending.nonce !== input.nonce) {
        throw new PkceFailure('MOBILE_VALIDATION_FAILED', 'PKCE transaction was not pending.');
      }
      await runtime?.assertPending(input);
    },
  };
}

function createMemoryPendingAuthorizationStore(): NativePkcePendingAuthorizationStore {
  let value: NativePkcePendingAuthorization | null = null;
  return {
    async load() {
      return value ? { ...value } : null;
    },
    async save(next) {
      value = { ...next };
    },
    async clear() {
      value = null;
    },
  };
}

function isPending(value: unknown): value is NativePkcePendingAuthorization {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<NativePkcePendingAuthorization>;
  return (
    row.version === 1 &&
    [
      row.issuer,
      row.clientId,
      row.redirectUri,
      row.tenantId,
      row.state,
      row.nonce,
      row.createdAt,
      row.expiresAt,
    ].every(nonEmpty) &&
    Number.isFinite(Date.parse(row.createdAt!)) &&
    Number.isFinite(Date.parse(row.expiresAt!))
  );
}

async function expoRandomBytes(length: number) {
  const crypto = require('expo-crypto') as ExpoCryptoModule;
  return crypto.getRandomBytesAsync(length);
}

function base64Url(bytes: Uint8Array) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let output = '';
  let accumulator = 0;
  let bits = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      output += alphabet[(accumulator >>> bits) & 63];
    }
  }
  if (bits) output += alphabet[(accumulator << (6 - bits)) & 63];
  return output;
}

function envList(list?: string, fallback?: string) {
  return Array.from(
    new Set(
      `${list ?? ''},${fallback ?? ''}`
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  );
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function clampTimeout(value?: number) {
  if (!Number.isFinite(value)) return DEFAULT_AUTH_TIMEOUT_MS;
  return Math.min(MAX_AUTH_TIMEOUT_MS, Math.max(MIN_AUTH_TIMEOUT_MS, Math.floor(value!)));
}

function wipeAuthorization(auth: NativePkceAuthorization) {
  auth.code = '';
  auth.codeVerifier = '';
  auth.state = '';
  auth.expectedState = '';
  auth.nonce = '';
  auth.expectedNonce = '';
  auth.callbackUrl = '';
}

class PkceFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

function cancelled() {
  return new PkceFailure('MOBILE_AUTH_CANCELLED', 'Sign-in was cancelled.', true);
}

function failureFrom(error: unknown) {
  return error instanceof PkceFailure
    ? authError(error.code, error.message, error.retryable)
    : authError('MOBILE_UNAUTHENTICATED', 'Native PKCE sign-in failed.', true);
}

function validationError(message: string) {
  return authError('MOBILE_VALIDATION_FAILED', message);
}

function authError(code: string, message: string, retryable = false): MobileApiResult<AuthSession> {
  return { ok: false, error: { code, message, retryable }, meta: {} };
}
