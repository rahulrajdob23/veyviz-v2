jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/request-guards', () => ({
  guardMutationRequest: jest.fn().mockResolvedValue(null),
  hasForbiddenQueryParams: jest.fn().mockReturnValue(false),
}));

jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: jest.fn((_: Request, headers: Record<string, string>) => new Headers(headers)),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { GET as GETPrincipalOptions } from './principal-options/route';
import { requireRequestAuth } from '@/lib/auth/request-auth';

describe('service-clients web-api routes', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.resetAllMocks();
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'session-token',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('proxies the collection route with session auth and no-store semantics', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await GET(new NextRequest('https://hub.localtest.me/web-api/service-clients'));

    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [] });
  });

  it('proxies safe service-client principal options for Access Control selectors', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ clientId: 'kgf-ai-vendor' }] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await GETPrincipalOptions(
      new NextRequest('https://hub.localtest.me/web-api/service-clients/principal-options'),
    );

    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      new URL('https://api-gateway-core:3443/api/service-clients/principal-options'),
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [{ clientId: 'kgf-ai-vendor' }] });
  });

  it('accepts direct bearer auth for bootstrap-token issuance without session lookup', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ bootstrapToken: 'token' }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await POST(
      new NextRequest('https://hub.localtest.me/web-api/service-clients/bootstrap-token', {
        method: 'POST',
        headers: {
          authorization: 'Bearer direct-token',
        },
      }),
    );

    expect(requireRequestAuth).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('converts upstream HTML responses into JSON 502 errors', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('<html>login</html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/service-clients', {
        headers: {
          'accept-language': 'en',
        },
      }),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: 'Upstream service-client request failed',
    });
  });
});
