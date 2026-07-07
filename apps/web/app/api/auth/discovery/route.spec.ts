const mockConsumeWebRateLimit = jest.fn();
const mockDiscoverTenantFromKeycloakUsers = jest.fn();

jest.mock('@/lib/server/rate-limit', () => ({
  authRateLimitConfig: jest.fn().mockReturnValue({ enabled: true, limit: 20, windowMs: 60_000 }),
  consumeWebRateLimit: (...args: unknown[]) => mockConsumeWebRateLimit(...args),
  nextRequestRateLimitIdentifiers: jest.fn().mockReturnValue(['ip:203.0.113.10']),
}));

jest.mock('@/lib/auth/keycloak-tenant-discovery', () => ({
  discoverTenantFromKeycloakUsers: (...args: unknown[]) =>
    mockDiscoverTenantFromKeycloakUsers(...args),
}));

import { NextRequest } from 'next/server';
import { POST } from './route';

describe('tenant discovery route', () => {
  beforeEach(() => {
    mockConsumeWebRateLimit.mockReset();
    mockDiscoverTenantFromKeycloakUsers.mockReset();
    mockDiscoverTenantFromKeycloakUsers.mockResolvedValue(null);
    mockConsumeWebRateLimit.mockResolvedValue({
      allowed: true,
      limit: 20,
      remaining: 19,
      resetMs: 60_000,
      failOpen: false,
    });
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,veyviz-prod-b';
    process.env.TENANT_DISCOVERY_CONFIG_JSON = JSON.stringify({
      tenants: [
        {
          realm: 'veyviz-prod',
          displayName: 'Veyviz Production',
          emails: ['admin@veyviz.com'],
          emailDomains: [],
        },
        {
          realm: 'veyviz-prod-b',
          displayName: 'Veyviz Production B',
          emails: ['admin-b@veyviz.com'],
          emailDomains: [],
        },
      ],
    });
  });

  it('discovers a single tenant for an allowed exact email match', async () => {
    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: ' Admin@VEYVIZ.com ' }),
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod',
        displayName: 'Veyviz Production',
      },
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mockDiscoverTenantFromKeycloakUsers).not.toHaveBeenCalled();
    expect(mockConsumeWebRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'auth',
        identifiers: ['ip:203.0.113.10', 'email:admin@veyviz.com'],
      }),
    );
  });

  it('returns no workspace for unknown email without falling back to the default tenant', async () => {
    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'unknown@veyviz.com' }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: 'none' });
    expect(mockDiscoverTenantFromKeycloakUsers).toHaveBeenCalledWith('unknown@veyviz.com', [
      { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
      { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
    ]);
  });

  it('falls back to internal Keycloak user discovery when static discovery misses', async () => {
    mockDiscoverTenantFromKeycloakUsers.mockResolvedValueOnce({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod-b',
        displayName: 'Veyviz Production B',
      },
    });

    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'karthikababu3050@gmail.com' }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod-b',
        displayName: 'Veyviz Production B',
      },
    });
    expect(mockDiscoverTenantFromKeycloakUsers).toHaveBeenCalledWith('karthikababu3050@gmail.com', [
      { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
      { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
    ]);
  });

  it('rejects malformed email before discovery', async () => {
    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'not-an-email' }),
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_email' });
  });

  it('returns 429 when auth discovery is rate limited', async () => {
    mockConsumeWebRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 7,
      limit: 20,
      remaining: 0,
      resetMs: 7_000,
      failOpen: false,
    });

    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'admin@veyviz.com' }),
      }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('7');
    await expect(response.json()).resolves.toEqual({ error: 'Too Many Requests' });
  });
});
