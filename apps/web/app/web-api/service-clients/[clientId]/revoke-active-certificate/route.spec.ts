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
import { POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';

describe('service-clients revoke-active-certificate route', () => {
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

  it('passes through a backend 404 when no active certificate exists', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'No active certificate' }), {
        status: 404,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/service-clients/vendor-face-ai-prod/revoke-active-certificate',
        {
          method: 'POST',
        },
      ),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'No active certificate' });
  });
});
