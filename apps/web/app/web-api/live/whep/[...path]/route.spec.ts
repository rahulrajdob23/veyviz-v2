jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/lib/stream-token', () => ({
  // Keep the real secret resolver: these specs set LIVE_STREAM_TOKEN_SECRET and only the
  // signature check needs stubbing.
  ...jest.requireActual('@/lib/stream-token'),
  verifyStreamToken: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { DELETE, POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { verifyStreamToken } from '@/lib/stream-token';

describe('WHEP proxy response headers', () => {
  const originalFetch = global.fetch;
  const originalStreamSecret = process.env.LIVE_STREAM_TOKEN_SECRET;

  beforeEach(() => {
    process.env.LIVE_STREAM_TOKEN_SECRET = 'stream-secret';
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      subject: 'user-1',
      tenant: 'tenant-a',
      accessToken: 'access-token',
    });
    (verifyStreamToken as jest.Mock).mockReturnValue({
      sub: 'user-1',
      tenant: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.LIVE_STREAM_TOKEN_SECRET = originalStreamSecret;
    jest.resetAllMocks();
  });

  it('requests a WebRTC-scoped human read ticket and adds a missing SDP content type', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            password: 'read-jwt',
            path: 'tenants/tenant-a/agents/agent-1/camera-1/sd',
          },
        }),
      })
      .mockResolvedValueOnce({
        status: 201,
        headers: new Headers({
          location:
            '/tenants/tenant-a/agents/agent-1/camera-1/sd/whep/session-1?jwt=leaked-token&foo=bar',
        }),
        arrayBuffer: async () => Buffer.from('v=0'),
      }) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/whep/tenants/tenant-a/agents/agent-1/camera-1/sd/whep?foo=bar',
        {
          method: 'POST',
          body: 'offer',
          headers: {
            'content-type': 'application/sdp',
            'x-veyviz-stream-token': 'signed-token',
          },
        },
      ),
      {
        params: Promise.resolve({
          path: ['tenants', 'tenant-a', 'agents', 'agent-1', 'camera-1', 'sd', 'whep'],
        }),
      },
    );

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/api/live/rtsp-access?agentId=agent-1&cameraId=camera-1&variant=sd',
    );
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('protocol')).toBe(
      'webrtc',
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        method: 'GET',
      }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        '/tenants/tenant-a/agents/agent-1/camera-1/sd/whep?foo=bar&jwt=read-jwt',
      ),
      expect.objectContaining({
        method: 'POST',
      }),
    );
    expect(fetchMock.mock.calls[1]?.[0]).not.toContain('st=');
    expect(response.headers.get('location')).toBe(
      'https://hub.localtest.me/web-api/live/whep/tenants/tenant-a/agents/agent-1/camera-1/sd/whep/session-1?foo=bar',
    );
    expect(response.headers.get('content-type')).toBe('application/sdp; charset=utf-8');
  });

  it('hides already-closed upstream WHEP cleanup failures after local auth passes', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            password: 'read-jwt',
            path: 'tenants/tenant-a/agents/agent-1/camera-1/sd',
          },
        }),
      })
      .mockResolvedValueOnce({
        status: 401,
        headers: new Headers(),
        arrayBuffer: async () => Buffer.from('unauthorized'),
      }) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await DELETE(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/whep/tenants/tenant-a/agents/agent-1/camera-1/sd/whep/session-1',
        {
          method: 'DELETE',
          headers: {
            'x-veyviz-stream-token': 'signed-token',
          },
        },
      ),
      {
        params: Promise.resolve({
          path: ['tenants', 'tenant-a', 'agents', 'agent-1', 'camera-1', 'sd', 'whep', 'session-1'],
        }),
      },
    );

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        '/tenants/tenant-a/agents/agent-1/camera-1/sd/whep/session-1?jwt=read-jwt',
      ),
      expect.objectContaining({
        method: 'DELETE',
      }),
    );
    expect(verifyStreamToken).toHaveBeenCalledWith('signed-token', 'stream-secret', {
      expirationLeewaySec: 24 * 60 * 60,
    });
    expect(response.status).toBe(204);
  });

  it('rejects hd_ai on the browser WHEP route', async () => {
    const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/whep/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep',
        {
          method: 'POST',
          body: 'offer',
          headers: {
            'content-type': 'application/sdp',
            'x-veyviz-stream-token': 'signed-token',
          },
        },
      ),
      {
        params: Promise.resolve({
          path: ['tenants', 'tenant-a', 'agents', 'agent-1', 'camera-1', 'hd_ai', 'whep'],
        }),
      },
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
