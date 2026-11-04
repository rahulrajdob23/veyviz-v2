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
import { DELETE, GET, PUT } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveTopologyApiBase } from '@/lib/server/upstream-policy';

describe('camera calibration web-api proxy route', () => {
  const originalFetch = global.fetch;
  const context = { params: Promise.resolve({ registryId: 'agent-1-camera-1' }) };

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      text: async () => JSON.stringify({ data: { draft: null, published: null } }),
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

  it('proxies calibration reads to the topology backend with session auth', async () => {
    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration',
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
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration',
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
      }),
    );
    expect(response.status).toBe(200);
  });

  it('forwards one exact revision and refuses malformed or repeated revisions before upstream', async () => {
    const base = 'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration';
    expect((await GET(new NextRequest(`${base}?version=2`), context)).status).toBe(200);
    expect(global.fetch).toHaveBeenCalledWith('https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration?version=2', expect.objectContaining({ cache: 'no-store' }));
    for (const query of ['version=0', 'version=01', 'version=1&version=2', 'version=9007199254740992'])
      expect((await GET(new NextRequest(`${base}?${query}`), context)).status).toBe(400);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('proxies calibration draft saves through mutation guards', async () => {
    const body = {
      schemaVersion: '1',
      frame: {
        streamVariant: 'sd',
        width: 800,
        height: 450,
        rotationDegrees: 0,
        mirrored: false,
        capturedAt: '2026-04-28T00:00:00.000Z',
      },
      entranceLines: [],
      perimeterPolygons: [],
      ignoreRegions: [],
      validationErrors: [],
    };

    const response = await PUT(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration',
        {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
      ),
      context,
    );

    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(200);
  });

  it('proxies calibration deletes only through the backend calibration route', async () => {
    const response = await DELETE(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/calibration',
        {
          method: 'DELETE',
        },
      ),
      context,
    );

    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/calibration',
      expect.objectContaining({
        method: 'DELETE',
      }),
    );
    expect(response.status).toBe(200);
  });
});
