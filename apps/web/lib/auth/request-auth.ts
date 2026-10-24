import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import type { JWT } from 'next-auth/jwt';
import {
  acquireAuthSessionRefreshLock,
  readAuthSession,
  releaseAuthSessionRefreshLock,
  saveAuthSession,
  touchAuthSession,
  type StoredAuthSession,
  waitForAuthSessionRefresh,
} from '@/lib/auth/session-store';
import { refreshStoredAuthSession } from '@/lib/auth/keycloak';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { isLocalE2EAuthEnabled } from '@/lib/auth/local-e2e-auth';
import { authenticatedScope, AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import {
  consumeWebRateLimit,
  nextRequestRateLimitIdentifiers,
  webBffRateLimitConfig,
} from '@/lib/server/rate-limit';

export type AuthErrorResponse = {
  error: string;
  message?: string;
};

export type RequestAuth = {
  subject: string;
  tenant: string;
  roles: string[];
  authMode?: string;
  accessToken: string;
  accessTokenIssuedAt?: number;
  idToken?: string;
  token: JWT;
};

function unauthorizedResponse(): NextResponse<AuthErrorResponse> {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}

function isWebApiRequest(req: NextRequest): boolean {
  return req.nextUrl?.pathname?.startsWith('/web-api/') === true;
}

async function rateLimitWebApiRequest(
  req: NextRequest,
): Promise<NextResponse<AuthErrorResponse> | null> {
  if (!isWebApiRequest(req)) {
    return null;
  }
  const config = webBffRateLimitConfig();
  if (!config.enabled) {
    return null;
  }
  const rateLimit = await consumeWebRateLimit({
    scope: 'web-bff',
    identifiers: nextRequestRateLimitIdentifiers(req),
    limit: config.limit,
    windowMs: config.windowMs,
  });
  if (rateLimit.allowed) {
    return null;
  }
  return NextResponse.json<AuthErrorResponse>(
    { error: 'Too Many Requests', message: 'Too many requests. Try again later.' },
    {
      status: 429,
      headers: {
        'Retry-After': String(rateLimit.retryAfterSeconds ?? 1),
        'X-RateLimit-Limit': String(rateLimit.limit),
        'X-RateLimit-Remaining': String(rateLimit.remaining),
        'X-RateLimit-Reset': String(Math.ceil(rateLimit.resetMs / 1000)),
      },
    },
  );
}

function accessTokenRefreshSkewMs(): number {
  const parsed = Number(process.env.AUTH_ACCESS_TOKEN_REFRESH_SKEW_MS ?? 45_000);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 45_000;
}

function normalizedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function sessionHandleFromToken(token: JWT): string {
  return normalizedString(token.sessionHandle);
}

function allowLegacyAccessTokenFallback(token: JWT): boolean {
  return isLocalE2EAuthEnabled() || normalizedString(token.authMode) === 'local-e2e';
}

function shouldRefreshStoredSession(session: StoredAuthSession): boolean {
  return session.accessTokenExpires <= Date.now() + accessTokenRefreshSkewMs();
}

function isAccessTokenStillUsable(session: StoredAuthSession): boolean {
  return session.accessTokenExpires > Date.now();
}

async function refreshSessionWithSingleFlight(
  sessionHandle: string,
  currentSession: StoredAuthSession,
): Promise<StoredAuthSession | null> {
  const lockValue = await acquireAuthSessionRefreshLock(sessionHandle);

  if (!lockValue) {
    const refreshedByPeer = await waitForAuthSessionRefresh(
      sessionHandle,
      currentSession.accessTokenIssuedAt,
    );
    if (refreshedByPeer) {
      return refreshedByPeer;
    }
    return isAccessTokenStillUsable(currentSession) ? currentSession : null;
  }

  try {
    const latestSession = await readAuthSession(sessionHandle);
    if (!latestSession) {
      return null;
    }
    if (!shouldRefreshStoredSession(latestSession)) {
      return latestSession;
    }

    let refreshed = null;
    try {
      refreshed = await refreshStoredAuthSession(latestSession);
    } catch {
      throw new Error('AUTH_REFRESH_NETWORK_ERROR');
    }
    if (!refreshed) {
      return isAccessTokenStillUsable(latestSession) ? latestSession : null;
    }
    await saveAuthSession(sessionHandle, refreshed);
    return refreshed;
  } finally {
    await releaseAuthSessionRefreshLock(sessionHandle, lockValue).catch(() => undefined);
  }
}

export async function requireRequestAuth(
  req: NextRequest,
): Promise<RequestAuth | NextResponse<AuthErrorResponse>> {
  const rateLimited = await rateLimitWebApiRequest(req);
  if (rateLimited) {
    return rateLimited;
  }

  const token = (await readNextAuthToken(req)) as JWT | null;

  if (!token) {
    return unauthorizedResponse();
  }

  const subject = normalizedString(token.sub);
  const tenant = normalizedString(token.tenant);
  const roles = Array.isArray(token.roles)
    ? token.roles.filter((role): role is string => typeof role === 'string')
    : [];
  const authMode = normalizedString(token.authMode) || undefined;
  const sessionHandle = sessionHandleFromToken(token);
  const expectedScope = req.headers?.get(AUTHENTICATED_SCOPE_HEADER);
  if (expectedScope !== null && expectedScope !== undefined && expectedScope !== authenticatedScope(
    { tenant, subject, sessionHandle }, 'authenticated',
  )) {
    return NextResponse.json<AuthErrorResponse>(
      { error: 'Session changed', message: 'Refresh your authenticated session before retrying.' },
      { status: 409, headers: { [AUTHENTICATED_SCOPE_HEADER]: 'changed', 'Cache-Control': 'no-store' } },
    );
  }

  if (sessionHandle) {
    let stored = await readAuthSession(sessionHandle);
    if (!stored) {
      return unauthorizedResponse();
    }

    if (shouldRefreshStoredSession(stored)) {
      try {
        stored = await refreshSessionWithSingleFlight(sessionHandle, stored);
      } catch (error) {
        if (error instanceof Error && error.message === 'AUTH_REFRESH_NETWORK_ERROR') {
          return NextResponse.json<AuthErrorResponse>(
            { error: 'Authentication service unavailable' },
            { status: 503 },
          );
        }
        return NextResponse.json<AuthErrorResponse>(
          { error: 'Authentication service unavailable' },
          { status: 503 },
        );
      }
      if (!stored) {
        return unauthorizedResponse();
      }
    }
    stored = await touchAuthSession(sessionHandle, stored);

    return {
      subject,
      tenant: tenant || stored.tenant,
      roles,
      authMode: authMode ?? stored.authMode,
      accessToken: stored.accessToken,
      accessTokenIssuedAt: stored.accessTokenIssuedAt,
      idToken: stored.idToken,
      token,
    };
  }

  if (!allowLegacyAccessTokenFallback(token)) {
    return unauthorizedResponse();
  }

  const accessToken = normalizedString(token.accessToken);
  if (!accessToken) {
    return unauthorizedResponse();
  }

  return {
    subject,
    tenant,
    roles,
    authMode,
    accessToken,
    accessTokenIssuedAt:
      typeof token.accessTokenIssuedAt === 'number' ? token.accessTokenIssuedAt : undefined,
    idToken: normalizedString(token.idToken) || undefined,
    token,
  };
}
