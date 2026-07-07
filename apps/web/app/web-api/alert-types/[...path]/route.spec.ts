jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: jest.fn((_: Request, headers: Record<string, string>) => headers),
}));

jest.mock('@/app/web-api/request-guards', () => ({
  guardMutationRequest: jest.fn(),
  hasForbiddenQueryParams: jest.fn().mockReturnValue(false),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveAlertsApiBase: jest.fn(() => 'https://api-gateway-alerts:3443'),
}));

import { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveAlertsApiBase } from '@/lib/server/upstream-policy';

describe('alert-types sub-route web-api proxy', () => {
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

  it('forwards load-defaults POST requests to the alerts upstream', async () => {
    const response = await POST(
      new NextRequest('https://hub.localtest.me/web-api/alert-types/load-defaults', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ category: 'suspicious' }),
      }),
      { params: Promise.resolve({ path: ['load-defaults'] }) },
    );

    expect(resolveAlertsApiBase).toHaveBeenCalledTimes(1);
    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(withLocaleHeaders).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        Authorization: 'Bearer access-token',
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
      }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-alerts:3443/api/alert-types/load-defaults',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        redirect: 'manual',
      }),
    );
    expect(response.status).toBe(200);
  });

  it('forwards taxonomy reads to the alerts upstream', async () => {
    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/alert-types/load-defaults', {
        headers: {
          'accept-language': 'en',
        },
      }),
      { params: Promise.resolve({ path: ['load-defaults'] }) },
    );

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-alerts:3443/api/alert-types/load-defaults',
      expect.objectContaining({
        method: 'GET',
      }),
    );
    expect(response.status).toBe(200);
  });
});
