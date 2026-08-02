import type { NextApiRequest, NextApiResponse } from 'next';
import NextAuth, { type NextAuthOptions } from 'next-auth';
import KeycloakProvider from 'next-auth/providers/keycloak';
import { resolveTenantFromRequestState } from '@/lib/auth/tenant';
import { decodeJwtPayload, resolveKeycloakConfig } from '@/lib/auth/keycloak';
import { normalizeDiscoveryEmail } from '@/lib/auth/tenant-discovery';
import { normalizeRedirectForBaseUrl } from '@/lib/auth/redirect';
import { resolveNodeSecretEnvValue } from '@/lib/auth/secret-env';
import { normalizeLocale } from '@/lib/i18n';
import {
  deleteAuthSession,
  rotateAuthSession,
  type AuthMode,
  type StoredAuthSession,
} from '@/lib/auth/session-store';
import { recordAuthSessionEvent } from '@/lib/auth/session-history-events';
import {
  authSessionRateLimitConfig,
  authRateLimitConfig,
  consumeWebRateLimit,
  nextApiRateLimitIdentifiers,
} from '@/lib/server/rate-limit';

type KeycloakProfile = Record<string, unknown> & {
  preferred_username?: string;
  given_name?: string;
  family_name?: string;
  locale?: string;
};

const SENSITIVE_AUTH_LOG_KEYS = new Set([
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'id_token',
  'idToken',
  'clientSecret',
  'client_secret',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
]);

function isJwtLike(value: string) {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

function sanitizeAuthLogMetadata(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') {
    return isJwtLike(value) ? '[redacted-token]' : value;
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeAuthLogMetadata(entry, seen));
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      SENSITIVE_AUTH_LOG_KEYS.has(key) ? '[redacted]' : sanitizeAuthLogMetadata(entry, seen),
    ]),
  );
}

function isNextAuthDebugEnabled() {
  return process.env.NODE_ENV !== 'production' && process.env.NEXTAUTH_DEBUG === 'true';
}

function buildStoredAuthSession(params: {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  accessTokenExpires: number;
  accessTokenIssuedAt: number;
  authMode: AuthMode;
  tenant: string;
}): StoredAuthSession {
  const now = Date.now();
  return {
    accessToken: params.accessToken,
    refreshToken: params.refreshToken,
    idToken: params.idToken,
    accessTokenExpires: params.accessTokenExpires,
    accessTokenIssuedAt: params.accessTokenIssuedAt,
    createdAt: now,
    lastSeenAt: now,
    authMode: params.authMode,
    tenant: params.tenant,
  };
}

function positiveSeconds(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function idTokenAudienceMatchesClient(
  idTokenPayload: Record<string, unknown>,
  expectedClientId: string,
): boolean {
  const aud = idTokenPayload.aud;
  if (typeof aud === 'string') {
    return aud.trim() === expectedClientId;
  }
  if (Array.isArray(aud)) {
    return aud.some((entry) => typeof entry === 'string' && entry.trim() === expectedClientId);
  }
  return false;
}

function resolveTenant(req: NextApiRequest): string {
  return resolveTenantFromRequestState({
    queryTenant: typeof req.query?.tenant === 'string' ? req.query.tenant : undefined,
    headerTenant:
      typeof req.headers?.['x-veyviz-tenant'] === 'string'
        ? req.headers['x-veyviz-tenant']
        : Array.isArray(req.headers?.['x-veyviz-tenant'])
          ? req.headers['x-veyviz-tenant'][0]
          : undefined,
    cookieTenant: req.cookies?.vv_tenant,
  });
}

function resolveLoginHint(req: NextApiRequest): string | undefined {
  const raw = req.query?.login_hint;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return normalizeDiscoveryEmail(value) ?? undefined;
}

function sanitizeLoginHintQuery(req: NextApiRequest) {
  const query = req.query as Record<string, unknown>;
  if (!('login_hint' in query)) {
    return;
  }

  const loginHint = resolveLoginHint(req);
  if (loginHint) {
    query.login_hint = loginHint;
  } else {
    delete query.login_hint;
  }
}

function resolveNextAuthSecret(): string {
  return resolveNodeSecretEnvValue({
    fileKeys: ['NEXTAUTH_SECRET_FILE'],
    valueKeys: ['NEXTAUTH_SECRET'],
  });
}

function requestIp(req: NextApiRequest): string | undefined {
  const headers = req.headers ?? {};
  const forwarded = headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0]?.trim();
  }
  if (Array.isArray(forwarded)) {
    return forwarded[0]?.split(',')[0]?.trim();
  }
  return req.socket?.remoteAddress;
}

function requestUserAgent(req: NextApiRequest): string | undefined {
  const headers = req.headers ?? {};
  const value = headers['user-agent'];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function resolveLocaleClaim(
  payload: Record<string, unknown>,
  profile?: KeycloakProfile,
): string | undefined {
  const candidates = [
    profile?.locale,
    typeof payload.locale === 'string' ? payload.locale : undefined,
    typeof payload.preferred_language === 'string' ? payload.preferred_language : undefined,
    typeof payload.preferredLanguage === 'string' ? payload.preferredLanguage : undefined,
    typeof payload.lang === 'string' ? payload.lang : undefined,
  ];

  for (const candidate of candidates) {
    const locale = normalizeLocale(candidate);
    if (locale) {
      return locale;
    }
  }

  return undefined;
}

export function buildOptions(req: NextApiRequest): NextAuthOptions {
  const tenant = resolveTenant(req);
  const loginHint = resolveLoginHint(req);
  const {
    baseUrl,
    publicBaseUrl,
    issuer,
    wellKnown,
    authorizationUrl,
    clientId,
    clientSecret,
    scope,
  } = resolveKeycloakConfig(tenant);
  const securePublicBaseUrl = publicBaseUrl.startsWith('https://');
  const sessionTokenCookieName = securePublicBaseUrl
    ? '__Host-next-auth.session-token'
    : 'next-auth.session-token';
  const debugEnabled = isNextAuthDebugEnabled();
  console.log('[auth] keycloak tenant=%s base=%s public=%s', tenant, baseUrl, publicBaseUrl);

  return {
    providers: [
      KeycloakProvider({
        clientId,
        clientSecret,
        issuer,
        wellKnown,
        checks: ['pkce', 'state', 'nonce'],
        authorization: {
          url: authorizationUrl,
          params: {
            scope,
            ...(loginHint ? { login_hint: loginHint } : {}),
          },
        },
        profile(profile) {
          return {
            id: profile.sub,
            name: profile.name ?? profile.preferred_username,
            email: profile.email,
            image: profile.picture,
            given_name: profile.given_name,
            family_name: profile.family_name,
            preferred_username: profile.preferred_username,
          };
        },
      }),
    ],
    session: {
      strategy: 'jwt',
      maxAge: positiveSeconds(
        process.env.AUTH_ABSOLUTE_SESSION_MAX_SECONDS ?? process.env.AUTH_SESSION_TTL_SECONDS,
        8 * 60 * 60,
      ),
      updateAge: positiveSeconds(process.env.AUTH_SESSION_JWT_UPDATE_AGE_SECONDS, 5 * 60),
    },
    cookies: {
      sessionToken: {
        name: sessionTokenCookieName,
        options: {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: securePublicBaseUrl,
        },
      },
    },
    pages: {
      signIn: '/login',
    },
    debug: debugEnabled,
    logger: {
      error(code, metadata) {
        console.error('[next-auth][error]', code, sanitizeAuthLogMetadata(metadata));
      },
      warn(code) {
        console.warn('[next-auth][warn]', code);
      },
      debug(code, metadata) {
        if (debugEnabled) {
          console.debug('[next-auth][debug]', code, sanitizeAuthLogMetadata(metadata));
        }
      },
    },
    callbacks: {
      async redirect({ url, baseUrl }) {
        return `${baseUrl}${normalizeRedirectForBaseUrl(url, baseUrl, '/')}`;
      },
      async jwt({ token, account, profile }) {
        if (account?.access_token) {
          const payload = decodeJwtPayload(account.access_token);
          let idTokenPayload: Record<string, unknown> | undefined;
          if (account.id_token) {
            idTokenPayload = decodeJwtPayload(account.id_token);
            if (!idTokenAudienceMatchesClient(idTokenPayload, clientId)) {
              throw new Error('OIDC ID token audience validation failed');
            }
          }
          const realmAccess = payload.realm_access as { roles?: string[] } | undefined;

          // prioritize profile data if available (from initial sign in), fallback to token payload
          const profileData = profile as KeycloakProfile | undefined;
          const preferredUsername =
            profileData?.preferred_username ??
            (typeof payload.preferred_username === 'string'
              ? payload.preferred_username
              : undefined);

          const givenName =
            profileData?.given_name ??
            (typeof payload.given_name === 'string' ? payload.given_name : '');

          const familyName =
            profileData?.family_name ??
            (typeof payload.family_name === 'string' ? payload.family_name : '');
          const locale = resolveLocaleClaim(payload, profileData);

          const name =
            typeof payload.name === 'string'
              ? payload.name
              : [givenName, familyName].filter(Boolean).join(' ');

          const email = typeof payload.email === 'string' ? payload.email : undefined;
          const accessTokenIssuedAt = Date.now();
          const accessTokenExpires =
            typeof account.expires_at === 'number'
              ? account.expires_at * 1000
              : accessTokenIssuedAt + 15 * 60 * 1000;
          const storedSession = buildStoredAuthSession({
            accessToken: account.access_token,
            refreshToken: account.refresh_token,
            idToken: account.id_token,
            accessTokenExpires,
            accessTokenIssuedAt,
            authMode: 'oidc',
            tenant,
          });
          const priorSessionHandle =
            typeof token.sessionHandle === 'string' ? token.sessionHandle : undefined;
          const sessionHandle = await rotateAuthSession(priorSessionHandle, storedSession);
          const actorId =
            typeof payload.sub === 'string' && payload.sub.trim()
              ? payload.sub.trim()
              : typeof idTokenPayload?.sub === 'string' && idTokenPayload.sub.trim()
                ? idTokenPayload.sub.trim()
                : email || preferredUsername || 'unknown-user';
          await recordAuthSessionEvent({
            tenantId: tenant,
            actorId,
            action: 'auth.login.success',
            context: {
              sessionHandle,
              priorSessionHandle: priorSessionHandle ? 'present' : 'absent',
              authMode: 'oidc',
              clientId,
            },
            sourceIp: requestIp(req),
            userAgent: requestUserAgent(req),
          });

          token.roles = realmAccess?.roles ?? token.roles ?? [];
          token.tenant = tenant;
          token.sessionHandle = sessionHandle;
          token.accessTokenIssuedAt = accessTokenIssuedAt;
          token.idToken = account.id_token;
          token.authMode = 'oidc';

          token.name = name || token.name;
          token.email = email || token.email;
          token.preferredUsername = preferredUsername || token.preferredUsername;
          token.givenName = givenName; // Persist given_name specifically
          token.familyName = familyName; // Persist family_name specifically
          token.locale = locale ?? token.locale;

          token.accessTokenExpires = accessTokenExpires;
        }
        if (token.error) {
          return token;
        }
        return token;
      },
      async session({ session, token }) {
        session.roles = token.roles ?? [];
        session.tenant = token.tenant ?? null;
        session.authMode = token.authMode;
        session.accessTokenExpires = token.accessTokenExpires;
        session.accessTokenIssuedAt = token.accessTokenIssuedAt;
        session.sessionHandle =
          typeof token.sessionHandle === 'string' ? token.sessionHandle : undefined;
        session.idToken = typeof token.idToken === 'string' ? token.idToken : undefined;
        session.error = token.error;
        session.locale = typeof token.locale === 'string' ? token.locale : null;
        session.user = {
          name:
            (token.name as string | undefined) ??
            (token.preferredUsername as string | undefined) ??
            session.user?.name ??
            null,
          email: (token.email as string | undefined) ?? session.user?.email ?? null,
        };
        return session;
      },
    },
    events: {
      async signOut(message) {
        const maybeToken =
          'token' in message && message.token && typeof message.token === 'object'
            ? (message.token as {
                sessionHandle?: unknown;
                tenant?: unknown;
                sub?: unknown;
                email?: unknown;
              })
            : undefined;
        const sessionHandle =
          typeof maybeToken?.sessionHandle === 'string' ? maybeToken.sessionHandle.trim() : '';
        if (sessionHandle) {
          await deleteAuthSession(sessionHandle);
        }
        await recordAuthSessionEvent({
          tenantId: typeof maybeToken?.tenant === 'string' ? maybeToken.tenant : tenant,
          actorId:
            typeof maybeToken?.sub === 'string' && maybeToken.sub.trim()
              ? maybeToken.sub.trim()
              : typeof maybeToken?.email === 'string' && maybeToken.email.trim()
                ? maybeToken.email.trim()
                : 'unknown-user',
          action: 'auth.logout',
          context: {
            sessionHandle: sessionHandle || undefined,
            authMode: 'oidc',
          },
          sourceIp: requestIp(req),
          userAgent: requestUserAgent(req),
        });
      },
    },
    secret: resolveNextAuthSecret(),
  };
}

function nextAuthRoutePart(req: NextApiRequest): string {
  const value = req.query?.nextauth;
  if (Array.isArray(value)) {
    return typeof value[0] === 'string' ? value[0] : '';
  }
  return typeof value === 'string' ? value : '';
}

function isSessionRead(req: NextApiRequest): boolean {
  return (
    String(req.method ?? 'GET').toUpperCase() === 'GET' && nextAuthRoutePart(req) === 'session'
  );
}

export default async function auth(req: NextApiRequest, res: NextApiResponse) {
  sanitizeLoginHintQuery(req);
  const sessionRead = isSessionRead(req);
  const config = sessionRead ? authSessionRateLimitConfig() : authRateLimitConfig();
  if (config.enabled) {
    const rateLimit = await consumeWebRateLimit({
      scope: sessionRead ? 'auth-session' : 'auth',
      identifiers: nextApiRateLimitIdentifiers(req),
      limit: config.limit,
      windowMs: config.windowMs,
    });
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds ?? 1));
      res.setHeader('X-RateLimit-Limit', String(rateLimit.limit));
      res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(rateLimit.resetMs / 1000)));
      return res.status(429).json({
        error: 'Too Many Requests',
        message: 'Too many requests. Try again later.',
      });
    }
  }
  return NextAuth(req, res, buildOptions(req));
}
