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

describe('camera calibration frame image web-api proxy route', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('png-bytes', {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-length': '9',
          'x-calibration-frame-id': 'frame-1',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;

    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      tenant: 'tenant-a',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('proxies authorized image bytes without JSON wrapping', async () => {
    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration-frame/image?frameId=frame-1',
      ),
      { params: Promise.resolve({ registryId: 'agent-1-camera-1' }) },
    );

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration-frame/image?frameId=frame-1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(await response.text()).toBe('png-bytes');
  });
});
