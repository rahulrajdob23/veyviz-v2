jest.mock('@/lib/auth/live-client-auth', () => ({
  authorizeLiveClientRequest: jest.fn(),
}));

import { NextRequest, NextResponse } from 'next/server';
import { GET } from './route';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';

describe('machine RTSP access route', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('rejects requests without a bearer token', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue(
      NextResponse.json({ error: 'Missing bearer token' }, { status: 401 }),
    );

    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/rtsp-access?agentId=agent-1&cameraId=camera-1',
      ),
    );

    expect(response.status).toBe(401);
  });

  it('returns a scoped RTSP access ticket for an authorized machine client', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'ai-service',
      tenant: 'tenant-a',
      principalType: 'client',
      principalIds: ['ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          transport: 'rtsp',
          variant: 'hd_ai',
          rtspUrl: 'rtsp://hub.tailnet.ts.net:8554/tenants/tenant-a/agents/agent-1/camera-1/hd_ai',
          username: 'jwt',
          password: 'signed',
        },
      }),
    }) as jest.MockedFunction<typeof fetch>;

    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/rtsp-access?agentId=agent-1&cameraId=camera-1&variant=hd_ai',
        {
          headers: {
            authorization: 'Bearer token',
          },
        },
      ),
    );
    const payload = (await response.json()) as {
      data?: {
        variant?: string;
        rtspUrl?: string;
        username?: string;
        password?: string;
      };
    };

    expect(authorizeLiveClientRequest).toHaveBeenCalledWith(expect.any(NextRequest), {
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    expect(global.fetch).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(
      new URL(String((global.fetch as jest.Mock).mock.calls[0]?.[0])).searchParams.get('protocol'),
    ).toBe('rtsp');
    expect(response.status).toBe(200);
    expect(payload.data?.variant).toBe('hd_ai');
    expect(payload.data?.rtspUrl).toContain('/tenants/tenant-a/agents/agent-1/camera-1/hd_ai');
    expect(payload.data?.username).toBe('jwt');
    expect(payload.data?.password).toBe('signed');
  });
  it('allows the browser-safe sd_h264 stream variant', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'ai-service',
      tenant: 'tenant-a',
      principalType: 'client',
      principalIds: ['ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          transport: 'rtsp',
          variant: 'sd_h264',
          rtspUrl:
            'rtsp://hub.tailnet.ts.net:8554/tenants/tenant-a/agents/agent-1/camera-1/sd_h264',
          username: 'jwt',
          password: 'signed',
        },
      }),
    }) as jest.MockedFunction<typeof fetch>;

    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/rtsp-access?agentId=agent-1&cameraId=camera-1&variant=sd_h264',
        {
          headers: {
            authorization: 'Bearer token',
          },
        },
      ),
    );
    const payload = (await response.json()) as { data?: { variant?: string } };

    expect(response.status).toBe(200);
    expect(payload.data?.variant).toBe('sd_h264');
    expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain('variant=sd_h264');
  });
});
