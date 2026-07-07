import type { StoredAuthSession } from '@/lib/auth/session-store';
import { resolveNodeSecretEnvValue } from '@/lib/auth/secret-env';

type KeycloakTokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
};

export function decodeJwtPayload(token?: string): Record<string, unknown> {
  if (!token) return {};
  const parts = token.split('.');
  if (parts.length < 2) return {};
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padding = normalized.length % 4;
    const padded = padding === 0 ? normalized : `${normalized}${'='.repeat(4 - padding)}`;
    const payload = Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function isNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const message = (error as Error).message?.toLowerCase?.() ?? '';
  return (
    message.includes('fetch') ||
    message.includes('enotfound') ||
    message.includes('econnrefused') ||
    message.includes('eai_again') ||
    message.includes('getaddrinfo') ||
    message.includes('timeout')
  );
}

export function resolveKeycloakConfig(tenant: string) {
  const baseUrl = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
  const publicBaseUrl =
    process.env.KEYCLOAK_PUBLIC_BASE_URL || process.env.KEYCLOAK_BASE_URL || baseUrl;
  const publicRealmBaseUrl = publicBaseUrl.replace(/\/$/, '');
  const clientId = process.env.KEYCLOAK_CLIENT_ID_WEB || 'hub-web';
  const clientSecret = resolveNodeSecretEnvValue({
    fileKeys: ['KEYCLOAK_CLIENT_SECRET_WEB_FILE', 'OIDC_CLIENT_SECRET_FILE'],
    valueKeys: ['KEYCLOAK_CLIENT_SECRET_WEB', 'OIDC_CLIENT_SECRET'],
  });
  const rawScope = process.env.KEYCLOAK_SCOPE;
  const scope = rawScope && rawScope.trim().length > 0 ? rawScope.trim() : 'openid profile email';

  return {
    baseUrl,
    publicBaseUrl,
    tenant,
    clientId,
    clientSecret,
    scope,
    issuer: resolveTenantIssuer(tenant, publicRealmBaseUrl),
    wellKnown: `${baseUrl.replace(/\/$/, '')}/realms/${tenant}/.well-known/openid-configuration`,
    authorizationUrl: `${publicRealmBaseUrl}/realms/${tenant}/protocol/openid-connect/auth`,
  };
}

function resolveTenantIssuer(tenant: string, publicRealmBaseUrl: string) {
  const configuredIssuer = process.env.KEYCLOAK_ISSUER?.trim();
  if (!configuredIssuer) {
    return `${publicRealmBaseUrl}/realms/${tenant}`;
  }

  const configuredRealm = configuredIssuer.split('/realms/').at(-1)?.split(/[/?#]/)[0]?.trim();
  if (!configuredRealm || configuredRealm === tenant) {
    return configuredIssuer;
  }

  return `${publicRealmBaseUrl}/realms/${tenant}`;
}

export async function refreshStoredAuthSession(
  session: StoredAuthSession,
): Promise<StoredAuthSession | null> {
  if (!session.refreshToken || !session.tenant) {
    return null;
  }

  const config = resolveKeycloakConfig(session.tenant);
  const tokenUrl = `${config.baseUrl.replace(/\/$/, '')}/realms/${session.tenant}/protocol/openid-connect/token`;

  try {
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken,
      }),
    });

    if (!response.ok) {
      return null;
    }

    const refreshedAt = Date.now();
    const refreshed = (await response.json()) as KeycloakTokenResponse;
    return {
      ...session,
      accessToken: refreshed.access_token,
      accessTokenExpires: refreshedAt + refreshed.expires_in * 1000,
      accessTokenIssuedAt: refreshedAt,
      lastSeenAt: refreshedAt,
      refreshToken: refreshed.refresh_token ?? session.refreshToken,
      idToken: refreshed.id_token ?? session.idToken,
    };
  } catch (error) {
    if (isNetworkError(error)) {
      throw error;
    }
    return null;
  }
}
