type TokenFetch = typeof fetch;

type BridgeServiceTokenProviderOptions = {
  keycloakBaseUrl: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: TokenFetch;
  now?: () => number;
  onTokenAcquired?: (metadata: { realm: string; expiresIn: number }) => void;
};

type CachedToken = {
  token: string;
  expiresAt: number;
};

type KeycloakTokenResponse = {
  access_token?: unknown;
  expires_in?: unknown;
};

export function createBridgeServiceTokenProvider(options: BridgeServiceTokenProviderOptions) {
  const cache = new Map<string, CachedToken>();
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const keycloakBaseUrl = trimTrailingSlash(options.keycloakBaseUrl);
  const clientId = options.clientId.trim();
  const clientSecret = options.clientSecret;

  async function getServiceJwt(tenantId?: string): Promise<string> {
    const realm = normalizeRealm(tenantId);
    if (!realm) {
      throw new Error('tenant realm is required for bridge service JWT acquisition.');
    }
    if (!clientSecret) {
      throw new Error('BRIDGE_CLIENT_SECRET is required for service JWT acquisition.');
    }

    const currentTime = now();
    const cached = cache.get(realm);
    if (cached && currentTime < cached.expiresAt - 30_000) {
      return cached.token;
    }

    const tokenUrl = `${keycloakBaseUrl}/realms/${encodeURIComponent(
      realm,
    )}/protocol/openid-connect/token`;
    const response = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Keycloak token error ${response.status}: ${text}`);
    }

    const data = JSON.parse(text) as KeycloakTokenResponse;
    const token = typeof data.access_token === 'string' ? data.access_token.trim() : '';
    if (!token) {
      throw new Error('Keycloak token response did not include access_token.');
    }

    const expiresIn =
      typeof data.expires_in === 'number' ? data.expires_in : Number(data.expires_in);
    const safeExpiresIn = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 60;
    cache.set(realm, {
      token,
      expiresAt: currentTime + safeExpiresIn * 1000,
    });
    options.onTokenAcquired?.({ realm, expiresIn: safeExpiresIn });
    return token;
  }

  return { getServiceJwt };
}

function normalizeRealm(value?: string) {
  return value?.trim() ?? '';
}

function trimTrailingSlash(value: string) {
  return value.trim().replace(/\/+$/, '');
}
