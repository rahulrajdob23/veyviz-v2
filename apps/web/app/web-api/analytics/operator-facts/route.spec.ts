jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: jest.fn((_: Request, headers: Record<string, string>) => headers),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest, NextResponse } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { GET } from './route';

describe('operator facts web-api route', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    (requireRequestAuth as jest.Mock).mockResolvedValue({ accessToken: 'viewer-token' });
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ responseVersion: 'operator.site-facts.v1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as jest.MockedFunction<typeof fetch>;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('uses the signed-in token and sends only the selected site to the owner route', async () => {
    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/analytics/operator-facts?siteId=mall-one&timezone=UTC',
      ),
    );

    expect(response.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [target, options] = (global.fetch as jest.Mock).mock.calls[0] as [URL, RequestInit];
    expect(target.toString()).toBe(
      'https://api-gateway-core:3443/api/analytics/operator-facts?siteId=mall-one',
    );
    expect(options).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      headers: expect.objectContaining({ Authorization: 'Bearer viewer-token' }),
    });
  });

  it('returns the authentication response without contacting Analytics', async () => {
    (requireRequestAuth as jest.Mock).mockResolvedValue(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    );

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/analytics/operator-facts?siteId=mall-one'),
    );

    expect(response.status).toBe(401);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refuses a request with no selected site', async () => {
    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/analytics/operator-facts'),
    );

    expect(response.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
