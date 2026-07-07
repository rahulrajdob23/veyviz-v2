jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: jest.fn((_: Request, headers: Record<string, string>) => headers),
}));

jest.mock('@/app/web-api/request-guards', () => ({
  guardMutationRequest: jest.fn(),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveAlertsApiBase: jest.fn(() => 'https://api-gateway-alerts:3443'),
}));

import { NextRequest, NextResponse } from 'next/server';
import { GET, POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveAlertsApiBase } from '@/lib/server/upstream-policy';

describe('alert-types collection web-api route', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      text: async () => JSON.stringify({ ok: true }),
      headers: {
        get: () => 'application/json',
      },
      status: 200,
    }) as jest.MockedFunction<typeof fetch>;

    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
    });
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
    (withLocaleHeaders as jest.Mock).mockImplementation((_: Request, headers) => headers);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('routes GET through the alerts upstream with auth and locale headers intact', async () => {
    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/alert-types', {
        headers: {
          'accept-language': 'en',
        },
      }),
    );

    expect(resolveAlertsApiBase).toHaveBeenCalledTimes(1);
    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(withLocaleHeaders).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        Authorization: 'Bearer access-token',
        'Cache-Control': 'no-cache',
      }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-alerts:3443/api/alert-types',
      expect.objectContaining({
        cache: 'no-store',
      }),
    );
    expect(response.status).toBe(200);
  });

  it('routes POST through the alerts upstream after mutation guards', async () => {
    const response = await POST(
      new NextRequest('https://hub.localtest.me/web-api/alert-types', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ key: 'custom_alert', label: 'Custom Alert' }),
      }),
    );

    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(withLocaleHeaders).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        Authorization: 'Bearer access-token',
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-alerts:3443/api/alert-types',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ key: 'custom_alert', label: 'Custom Alert' }),
      }),
    );
    expect(response.status).toBe(200);
  });
});
