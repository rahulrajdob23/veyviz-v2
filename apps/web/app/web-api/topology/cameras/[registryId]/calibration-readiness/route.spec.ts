jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: jest.fn((_: Request, headers: Record<string, string>) => headers),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveTopologyApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { GET } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { resolveTopologyApiBase } from '@/lib/server/upstream-policy';

describe('camera calibration readiness web-api proxy route', () => {
  const originalFetch = global.fetch;
  const context = { params: Promise.resolve({ registryId: 'agent-1-camera-1' }) };

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      text: async () => JSON.stringify({ data: { latest: null } }),
      headers: {
        get: () => 'application/json',
      },
      status: 200,
    }) as jest.MockedFunction<typeof fetch>;

    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      tenant: 'tenant-a',
    });
    (withLocaleHeaders as jest.Mock).mockImplementation((_: Request, headers) => headers);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('proxies readiness reads to the topology backend with session auth', async () => {
    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration-readiness',
      ),
      context,
    );

    expect(resolveTopologyApiBase).toHaveBeenCalledTimes(1);
    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(withLocaleHeaders).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        Authorization: 'Bearer access-token',
        'Cache-Control': 'no-cache',
      }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration-readiness',
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
      }),
    );
    expect(response.status).toBe(200);
  });
});
