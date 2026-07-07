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
  resolveCoreApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { GET } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';

describe('features web-api route', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => [
        {
          id: 'perimeter',
          name: 'Perimeter',
          color: '#ff0000',
          createdAt: '2026-04-28T00:00:00.000Z',
        },
      ],
      ok: true,
      status: 200,
    }) as jest.MockedFunction<typeof fetch>;

    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
    });
    (withLocaleHeaders as jest.Mock).mockImplementation((_: Request, headers) => headers);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('wraps topology feature arrays as items for drawing clients', async () => {
    const response = await GET(new NextRequest('https://hub.localtest.me/web-api/features'));
    const payload = await response.json();

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/features',
      expect.objectContaining({
        cache: 'no-store',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(payload).toEqual({
      items: [
        {
          id: 'perimeter',
          name: 'Perimeter',
          color: '#ff0000',
          createdAt: '2026-04-28T00:00:00.000Z',
        },
      ],
    });
  });
});
