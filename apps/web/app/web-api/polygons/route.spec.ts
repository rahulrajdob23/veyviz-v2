jest.mock('next-auth/jwt', () => ({
  getToken: jest.fn(),
}));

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
import { GET, PUT } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';

describe('legacy polygons web-api route', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => ({ data: [] }),
      ok: true,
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

  it('keeps legacy polygon reads on /api/polygons', async () => {
    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/polygons?cameraId=Gate-cam-02'),
    );

    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/polygons?cameraId=Gate-cam-02',
      expect.objectContaining({
        cache: 'no-store',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(response.status).toBe(200);
  });

  it('keeps legacy polygon writes on /api/polygons', async () => {
    const body = {
      cameraId: 'Gate-cam-02',
      rois: [{ id: 'legacy-roi-1', points: [] }],
    };

    const response = await PUT(
      new NextRequest('https://hub.localtest.me/web-api/polygons', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );

    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/polygons',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(200);
  });
});
