import { UnauthorizedException } from '@nestjs/common';
import type { MobileV1AuthCodeInput } from '@veyviz/contracts';
import { MobileAuthService } from './mobile-auth.service';

describe('MobileAuthService OIDC exchange validation', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  const iam = {
    logoutOwnSessions: jest.fn(),
    discoverTenantsByUserEmail: jest.fn(),
  };
  const jwtVerifier = {
    verifyAssertion: jest.fn(),
  };
  const input: MobileV1AuthCodeInput = {
    tenantId: 'kgf',
    code: 'authorization-code',
    codeVerifier: 'a'.repeat(43),
    nonce: 'n'.repeat(32),
    redirectUri: 'veyviz://auth/callback',
    device: {
      deviceId: 'device-identifier-1234',
      platform: 'android',
      appVersion: '1.0.0',
    },
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      KEYCLOAK_ALLOWED_TENANTS: 'kgf',
      KEYCLOAK_PUBLIC_BASE_URL: 'https://app.veyviz.com/keycloak',
      MOBILE_OIDC_TOKEN_BASE_URL: 'https://id.veyviz.com/keycloak',
      MOBILE_OIDC_CLIENT_ID: 'hub-mobile',
      MOBILE_OIDC_REDIRECT_URIS: 'veyviz://auth/callback',
    };
    jwtVerifier.verifyAssertion.mockReset();
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('rejects an exchange response without a signed ID token', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'signed.access.token',
        refresh_token: 'refresh-token-value',
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.exchangeAuthorizationCode(input),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwtVerifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('rejects a signed ID token whose nonce differs from the authorization request', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'signed.access.token',
        id_token: 'signed.identity.token',
        refresh_token: 'refresh-token-value',
      }),
    }) as typeof fetch;
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: true,
      protectedHeaderAlg: 'RS256',
      payload: {
        iss: 'https://app.veyviz.com/keycloak/realms/kgf',
        sub: 'user-1',
        aud: 'hub-mobile',
        azp: 'hub-mobile',
        nonce: 'different-nonce-value-1234567890',
      },
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.exchangeAuthorizationCode(input),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwtVerifier.verifyAssertion).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'signed.identity.token',
        issuer: 'https://app.veyviz.com/keycloak/realms/kgf',
        audience: 'hub-mobile',
        expectedTokenUse: 'id',
      }),
    );
  });
});
