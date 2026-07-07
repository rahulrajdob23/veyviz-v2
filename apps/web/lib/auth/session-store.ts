import { randomBytes } from 'crypto';
import { setTimeout as delay } from 'timers/promises';
import { getAuthRedis } from '@/lib/auth/auth-redis';

export type AuthMode = 'credentials' | 'local-e2e' | 'oidc';

export type StoredAuthSession = {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  accessTokenExpires: number;
  accessTokenIssuedAt: number;
  createdAt?: number;
  lastSeenAt?: number;
  authMode: AuthMode;
  tenant: string;
};

type NormalizedStoredAuthSession = StoredAuthSession & {
  createdAt: number;
  lastSeenAt: number;
};

const SESSION_KEY_PREFIX = 'auth:session:v1:';
const SESSION_REFRESH_LOCK_PREFIX = 'auth:session-refresh:v1:';
const DEFAULT_ABSOLUTE_SESSION_MAX_SECONDS = positiveNumber(
  process.env.AUTH_ABSOLUTE_SESSION_MAX_SECONDS ??
    process.env.AUTH_SESSION_TTL_SECONDS ??
    8 * 60 * 60,
  8 * 60 * 60,
);
const DEFAULT_IDLE_TIMEOUT_SECONDS = positiveNumber(
  process.env.AUTH_IDLE_TIMEOUT_SECONDS ?? 30 * 60,
  30 * 60,
);
const DEFAULT_SESSION_TTL_SECONDS = positiveNumber(
  process.env.AUTH_SESSION_TTL_SECONDS ?? DEFAULT_ABSOLUTE_SESSION_MAX_SECONDS,
  DEFAULT_ABSOLUTE_SESSION_MAX_SECONDS,
);
const DEFAULT_LAST_SEEN_WRITE_INTERVAL_SECONDS = positiveNumber(
  process.env.AUTH_SESSION_LAST_SEEN_WRITE_INTERVAL_SECONDS ?? 60,
  60,
);
const DEFAULT_REFRESH_LOCK_TTL_MS = Number(process.env.AUTH_SESSION_REFRESH_LOCK_TTL_MS ?? 10_000);
const DEFAULT_REFRESH_WAIT_TIMEOUT_MS = Number(
  process.env.AUTH_SESSION_REFRESH_WAIT_TIMEOUT_MS ?? 5_000,
);
const DEFAULT_REFRESH_WAIT_POLL_MS = Number(process.env.AUTH_SESSION_REFRESH_WAIT_POLL_MS ?? 100);

function positiveNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function positiveTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function sessionKey(sessionHandle: string): string {
  return `${SESSION_KEY_PREFIX}${sessionHandle}`;
}

function refreshLockKey(sessionHandle: string): string {
  return `${SESSION_REFRESH_LOCK_PREFIX}${sessionHandle}`;
}

function normalizeStoredSessionLifecycle(session: StoredAuthSession): NormalizedStoredAuthSession {
  const createdAt =
    positiveTimestamp(session.createdAt) ??
    positiveTimestamp(session.accessTokenIssuedAt) ??
    Date.now();
  const lastSeenAt = positiveTimestamp(session.lastSeenAt) ?? createdAt;
  return {
    ...session,
    createdAt,
    lastSeenAt,
  };
}

export function isAuthSessionExpired(session: StoredAuthSession, now = Date.now()): boolean {
  const normalized = normalizeStoredSessionLifecycle(session);
  if (now - normalized.createdAt > DEFAULT_ABSOLUTE_SESSION_MAX_SECONDS * 1000) {
    return true;
  }
  if (now - normalized.lastSeenAt > DEFAULT_IDLE_TIMEOUT_SECONDS * 1000) {
    return true;
  }
  return false;
}

function sessionTtlSeconds(session: StoredAuthSession): number {
  const normalized = normalizeStoredSessionLifecycle(session);
  const expiresInSeconds = Math.ceil(Math.max(0, session.accessTokenExpires - Date.now()) / 1000);
  const absoluteRemainingSeconds = Math.ceil(
    Math.max(0, normalized.createdAt + DEFAULT_ABSOLUTE_SESSION_MAX_SECONDS * 1000 - Date.now()) /
      1000,
  );
  const idleRemainingSeconds = Math.ceil(
    Math.max(0, normalized.lastSeenAt + DEFAULT_IDLE_TIMEOUT_SECONDS * 1000 - Date.now()) / 1000,
  );
  const requestedTtl = Math.max(DEFAULT_SESSION_TTL_SECONDS, expiresInSeconds + 300);
  return Math.max(
    1,
    Math.min(requestedTtl, absoluteRemainingSeconds + 60, idleRemainingSeconds + 60),
  );
}

function isClosedRedisConnection(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /connection is closed/i.test(message);
}

async function runRedisCommand<T>(
  command: (client: ReturnType<typeof getAuthRedis>) => Promise<T>,
) {
  try {
    return await command(getAuthRedis());
  } catch (error) {
    if (!isClosedRedisConnection(error)) {
      throw error;
    }
    return command(getAuthRedis(true));
  }
}

export function generateAuthSessionHandle(): string {
  return randomBytes(32).toString('base64url');
}

export async function createAuthSession(session: StoredAuthSession): Promise<string> {
  const sessionHandle = generateAuthSessionHandle();
  await saveAuthSession(sessionHandle, session);
  return sessionHandle;
}

export async function rotateAuthSession(
  previousSessionHandle: string | null | undefined,
  session: StoredAuthSession,
): Promise<string> {
  const sessionHandle = await createAuthSession(session);
  const normalizedPrevious =
    typeof previousSessionHandle === 'string' ? previousSessionHandle.trim() : '';

  if (normalizedPrevious && normalizedPrevious !== sessionHandle) {
    await deleteAuthSession(normalizedPrevious);
  }

  return sessionHandle;
}

export async function saveAuthSession(
  sessionHandle: string,
  session: StoredAuthSession,
): Promise<void> {
  const normalized = normalizeStoredSessionLifecycle(session);
  await runRedisCommand((redis) =>
    redis.set(
      sessionKey(sessionHandle),
      JSON.stringify(normalized),
      'EX',
      sessionTtlSeconds(normalized),
    ),
  );
}

export async function readAuthSession(sessionHandle: string): Promise<StoredAuthSession | null> {
  const raw = await runRedisCommand((redis) => redis.get(sessionKey(sessionHandle)));
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    if (
      typeof parsed.accessToken !== 'string' ||
      typeof parsed.accessTokenExpires !== 'number' ||
      typeof parsed.accessTokenIssuedAt !== 'number' ||
      typeof parsed.tenant !== 'string' ||
      typeof parsed.authMode !== 'string'
    ) {
      await deleteAuthSession(sessionHandle);
      return null;
    }

    const session = normalizeStoredSessionLifecycle({
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : undefined,
      idToken: typeof parsed.idToken === 'string' ? parsed.idToken : undefined,
      accessTokenExpires: parsed.accessTokenExpires,
      accessTokenIssuedAt: parsed.accessTokenIssuedAt,
      createdAt:
        typeof parsed.createdAt === 'number' ? parsed.createdAt : parsed.accessTokenIssuedAt,
      lastSeenAt:
        typeof parsed.lastSeenAt === 'number'
          ? parsed.lastSeenAt
          : typeof parsed.createdAt === 'number'
            ? parsed.createdAt
            : parsed.accessTokenIssuedAt,
      tenant: parsed.tenant,
      authMode: parsed.authMode as AuthMode,
    });
    if (isAuthSessionExpired(session)) {
      await deleteAuthSession(sessionHandle);
      return null;
    }

    return session;
  } catch {
    await deleteAuthSession(sessionHandle);
    return null;
  }
}

export async function touchAuthSession(
  sessionHandle: string,
  session: StoredAuthSession,
  now = Date.now(),
): Promise<StoredAuthSession> {
  const normalized = normalizeStoredSessionLifecycle(session);
  if (now - normalized.lastSeenAt < DEFAULT_LAST_SEEN_WRITE_INTERVAL_SECONDS * 1000) {
    return normalized;
  }

  const touched = {
    ...normalized,
    lastSeenAt: now,
  };
  await saveAuthSession(sessionHandle, touched);
  return touched;
}

export async function deleteAuthSession(sessionHandle: string): Promise<void> {
  await runRedisCommand((redis) => redis.del(sessionKey(sessionHandle)));
}

export async function acquireAuthSessionRefreshLock(
  sessionHandle: string,
  ttlMs = DEFAULT_REFRESH_LOCK_TTL_MS,
): Promise<string | null> {
  const lockValue = randomBytes(16).toString('base64url');
  const result = await runRedisCommand((redis) =>
    redis.set(refreshLockKey(sessionHandle), lockValue, 'PX', ttlMs, 'NX'),
  );
  return result === 'OK' ? lockValue : null;
}

export async function releaseAuthSessionRefreshLock(
  sessionHandle: string,
  lockValue: string,
): Promise<void> {
  await runRedisCommand((redis) =>
    redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
      1,
      refreshLockKey(sessionHandle),
      lockValue,
    ),
  );
}

export async function waitForAuthSessionRefresh(
  sessionHandle: string,
  previousAccessTokenIssuedAt: number,
  timeoutMs = DEFAULT_REFRESH_WAIT_TIMEOUT_MS,
  pollMs = DEFAULT_REFRESH_WAIT_POLL_MS,
): Promise<StoredAuthSession | null> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const stored = await readAuthSession(sessionHandle);
    if (!stored) {
      return null;
    }
    if (stored.accessTokenIssuedAt > previousAccessTokenIssuedAt) {
      return stored;
    }
    await delay(pollMs);
  }

  return readAuthSession(sessionHandle);
}
