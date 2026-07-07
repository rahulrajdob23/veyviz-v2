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
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { GET as getCaCertificate } from './ca-certificate/route';
import { GET as getRuntimeStatus } from './runtime-status/route';
import { GET } from './route';
import { POST as runCanary } from './[publisherId]/canary/route';
import { DELETE as deletePublisher } from './[publisherId]/route';
import { POST as rotatePassword } from './[publisherId]/rotate-password/route';

describe('redis-publishers web-api routes', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'session-token',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('proxies the collection route to the core API with session auth', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/redis-publishers'),
    );

    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe('https://api-gateway-core:3443/api/redis-publishers');
    expect(init.method).toBe('GET');
    expect(init.headers.get('authorization')).toBe('Bearer session-token');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ items: [] });
  });

  it('proxies CA certificate download using direct bearer auth when provided', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ filename: 'veyviz-redis-ca.crt', pem: 'pem', sha256: 'hash' }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await getCaCertificate(
      new NextRequest('https://hub.localtest.me/web-api/redis-publishers/ca-certificate', {
        headers: {
          authorization: 'Bearer direct-token',
        },
      }),
    );

    expect(requireRequestAuth).not.toHaveBeenCalled();
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe('https://api-gateway-core:3443/api/redis-publishers/ca-certificate');
    expect(init.headers.get('authorization')).toBe('Bearer direct-token');
    expect(response.status).toBe(200);
  });

  it('proxies Redis publisher runtime status and canary routes', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { ok: true } }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    await getRuntimeStatus(
      new NextRequest('https://hub.localtest.me/web-api/redis-publishers/runtime-status'),
    );
    await runCanary(
      new NextRequest('https://hub.localtest.me/web-api/redis-publishers/vendor-ai/canary', {
        method: 'POST',
      }),
    );

    expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toBe(
      'https://api-gateway-core:3443/api/redis-publishers/runtime-status',
    );
    expect(String((global.fetch as jest.Mock).mock.calls[1][0])).toBe(
      'https://api-gateway-core:3443/api/redis-publishers/vendor-ai/canary',
    );
  });

  it('proxies publisher password rotation with the publisher id and body', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ oneTimePassword: 'secret' }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await rotatePassword(
      new NextRequest(
        'https://hub.localtest.me/web-api/redis-publishers/vendor-ai/rotate-password',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: JSON.stringify({ reason: 'test' }),
        },
      ),
    );

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe(
      'https://api-gateway-core:3443/api/redis-publishers/vendor-ai/rotate-password',
    );
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ reason: 'test' }));
    expect(response.status).toBe(200);
  });

  it('proxies publisher delete with the publisher id', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { publisherId: 'vendor-ai' } }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await deletePublisher(
      new NextRequest('https://hub.localtest.me/web-api/redis-publishers/vendor-ai', {
        method: 'DELETE',
      }),
    );

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe('https://api-gateway-core:3443/api/redis-publishers/vendor-ai');
    expect(init.method).toBe('DELETE');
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
      new NextRequest('https://hub.localtest.me/web-api/redis-publishers'),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: 'Upstream Redis publisher request failed',
    });
  });
});
