jest.mock('@/lib/auth/live-client-auth', () => ({
  authorizeLiveClientRequest: jest.fn(),
}));

jest.mock('@/lib/stream-token', () => ({
  // Keep the real secret resolver: these specs set LIVE_STREAM_TOKEN_SECRET and only the
  // signature check needs stubbing.
  ...jest.requireActual('@/lib/stream-token'),
  verifyStreamToken: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { DELETE, POST } from './route';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';
import { verifyStreamToken } from '@/lib/stream-token';

describe('machine WHEP proxy route', () => {
  const originalFetch = global.fetch;
  const originalStreamSecret = process.env.LIVE_STREAM_TOKEN_SECRET;

  beforeEach(() => {
    process.env.LIVE_STREAM_TOKEN_SECRET = 'stream-secret';
    (verifyStreamToken as jest.Mock).mockReturnValue({
      sub: 'ai-service',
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

  it('rejects when the current bearer auth does not match the signed stream token', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'different-service',
      tenant: 'tenant-a',
      principalType: 'client',
      principalIds: ['different-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });

    const response = await POST(
      new NextRequest('https://hub.localtest.me/web-api/live/client/whep/agents/agent-1/camera-1', {
        method: 'POST',
        body: 'offer',
        headers: {
          authorization: 'Bearer machine-token',
          'content-type': 'application/sdp',
          'x-veyviz-stream-token': 'signed-token',
        },
      }),
      {
        params: Promise.resolve({ path: ['tenants', 'tenant-a', 'agents', 'agent-1', 'camera-1'] }),
      },
    );

    expect(response.status).toBe(403);
  });

  it('requests a WebRTC-scoped hd_ai ticket and rewrites the machine session location', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'ai-service',
      tenant: 'tenant-a',
      principalType: 'client',
      principalIds: ['ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            password: 'read-jwt',
            path: 'tenants/tenant-a/agents/agent-1/camera-1/hd_ai',
          },
        }),
      })
      .mockResolvedValueOnce({
        status: 201,
        headers: new Headers({
          location:
            '/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep/session-1?jwt=leaked-token&foo=bar',
        }),
        arrayBuffer: async () => Buffer.from('v=0'),
      }) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/whep/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep?foo=bar',
        {
          method: 'POST',
          body: 'offer',
          headers: {
            authorization: 'Bearer machine-token',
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

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/api/live/rtsp-access?agentId=agent-1&cameraId=camera-1&variant=hd_ai',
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
        '/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep?foo=bar&jwt=read-jwt',
      ),
      expect.objectContaining({
        method: 'POST',
      }),
    );
    expect(fetchMock.mock.calls[1]?.[0]).not.toContain('st=');
    expect(response.headers.get('location')).toBe(
      'https://hub.localtest.me/web-api/live/client/whep/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep/session-1?foo=bar',
    );
  });

  it('rejects user principals for hd_ai machine playback', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'ai-service',
      tenant: 'tenant-a',
      principalType: 'user',
      principalIds: ['ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    global.fetch = jest.fn() as jest.MockedFunction<typeof fetch>;

    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/whep/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep',
        {
          method: 'POST',
          body: 'offer',
          headers: {
            authorization: 'Bearer user-token',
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

    expect(response.status).toBe(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('allows expired stream-token cleanup grace and hides closed upstream sessions', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'ai-service',
      tenant: 'tenant-a',
      principalType: 'client',
      principalIds: ['ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            password: 'read-jwt',
            path: 'tenants/tenant-a/agents/agent-1/camera-1/hd_ai',
          },
        }),
      })
      .mockResolvedValueOnce({
        status: 404,
        headers: new Headers(),
        arrayBuffer: async () => Buffer.from('not found'),
      }) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await DELETE(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/whep/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep/session-1',
        {
          method: 'DELETE',
          headers: {
            authorization: 'Bearer machine-token',
            'x-veyviz-stream-token': 'signed-token',
          },
        },
      ),
      {
        params: Promise.resolve({
          path: [
            'tenants',
            'tenant-a',
            'agents',
            'agent-1',
            'camera-1',
            'hd_ai',
            'whep',
            'session-1',
          ],
        }),
      },
    );

    expect(verifyStreamToken).toHaveBeenCalledWith('signed-token', 'stream-secret', {
      expirationLeewaySec: 24 * 60 * 60,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        '/tenants/tenant-a/agents/agent-1/camera-1/hd_ai/whep/session-1?jwt=read-jwt',
      ),
      expect.objectContaining({
        method: 'DELETE',
      }),
    );
    expect(response.status).toBe(204);
  });
});
