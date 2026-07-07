import assert from 'node:assert/strict';
import { createBridgeServiceTokenProvider } from './bridge-token';

void (async () => {
  const calls: string[] = [];
  const provider = createBridgeServiceTokenProvider({
    keycloakBaseUrl: 'http://keycloak:8080/keycloak',
    clientId: 'hub-bridge',
    clientSecret: 'secret',
    now: () => 1_000,
    fetchImpl: async (url) => {
      calls.push(String(url));
      const realm = String(url).split('/realms/')[1]?.split('/')[0] ?? 'unknown';
      return new Response(JSON.stringify({ access_token: `token-for-${realm}`, expires_in: 120 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const pukalakkattToken = await provider.getServiceJwt('pukalakkatt-builders');
  const cachedPukalakkattToken = await provider.getServiceJwt('pukalakkatt-builders');
  const kgfToken = await provider.getServiceJwt('kgf-studio');
  await assert.rejects(
    () => provider.getServiceJwt(),
    /tenant realm is required/,
    'bridge JWT provider must not mint a service token from a default tenant realm',
  );

  assert.equal(
    pukalakkattToken,
    'token-for-pukalakkatt-builders',
    'bridge JWT provider must mint a token from the machine message tenant realm',
  );
  assert.equal(
    cachedPukalakkattToken,
    'token-for-pukalakkatt-builders',
    'bridge JWT provider must cache per tenant realm',
  );
  assert.equal(
    kgfToken,
    'token-for-kgf-studio',
    'bridge JWT provider must not reuse another tenant realm token',
  );
  assert.deepEqual(
    calls,
    [
      'http://keycloak:8080/keycloak/realms/pukalakkatt-builders/protocol/openid-connect/token',
      'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/token',
    ],
    'bridge JWT provider must call Keycloak once per tenant realm',
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
