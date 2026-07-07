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

import { NextRequest } from 'next/server';
import { DELETE, PATCH } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';

describe('alert-types item web-api route', () => {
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

  it('routes custom alert deletes through the alerts upstream', async () => {
    const response = await DELETE(
      new NextRequest('https://hub.localtest.me/web-api/alert-types/custom_18', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: 'custom_18' }) },
    );

    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(withLocaleHeaders).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        Authorization: 'Bearer access-token',
        'Cache-Control': 'no-store',
      }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-alerts:3443/api/alert-types/custom_18',
      expect.objectContaining({
        method: 'DELETE',
      }),
    );
    expect(response.status).toBe(200);
  });

  it('routes alert type patches through the same item proxy', async () => {
    const response = await PATCH(
      new NextRequest('https://hub.localtest.me/web-api/alert-types/custom_18', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ label: 'Updated custom alert' }),
      }),
      { params: Promise.resolve({ id: 'custom_18' }) },
    );

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-alerts:3443/api/alert-types/custom_18',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ label: 'Updated custom alert' }),
      }),
    );
    expect(response.status).toBe(200);
  });
});
