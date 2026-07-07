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
  resolveTopologyApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';

describe('camera calibration publish web-api proxy route', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      text: async () => JSON.stringify({ data: { status: 'published', calibrationVersion: 2 } }),
      headers: {
        get: () => 'application/json',
      },
      status: 200,
    }) as jest.MockedFunction<typeof fetch>;

    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      tenant: 'tenant-a',
    });
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
    (withLocaleHeaders as jest.Mock).mockImplementation((_: Request, headers) => headers);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('proxies publish requests to the topology backend', async () => {
    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration/publish',
        {
          method: 'POST',
        },
      ),
      { params: Promise.resolve({ registryId: 'agent-1-camera-1' }) },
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
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration/publish',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
      }),
    );
    expect(response.status).toBe(200);
  });
});
