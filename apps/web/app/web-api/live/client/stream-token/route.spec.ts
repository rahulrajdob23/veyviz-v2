jest.mock('@/lib/auth/live-client-auth', () => ({
  authorizeLiveClientRequest: jest.fn(),
}));

import { NextRequest, NextResponse } from 'next/server';
import { GET } from './route';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';

describe('machine live stream token route', () => {
  const originalSecret = process.env.LIVE_STREAM_TOKEN_SECRET;

  beforeEach(() => {
    process.env.LIVE_STREAM_TOKEN_SECRET = 'stream-secret';
  });

  afterEach(() => {
    process.env.LIVE_STREAM_TOKEN_SECRET = originalSecret;
    jest.resetAllMocks();
  });

  it('rejects requests without a bearer token', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue(
      NextResponse.json(
        { error: 'Missing bearer token' },
        {
          status: 401,
        },
      ),
    );

    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/stream-token?agentId=agent-1&cameraId=camera-1',
      ),
    );

    expect(response.status).toBe(401);
  });

  it('issues a stream token for an authorized machine client', async () => {
    (authorizeLiveClientRequest as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      subject: 'ai-service',
      tenant: 'tenant-a',
      principalType: 'client',
      principalIds: ['ai-service'],
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });

    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/live/client/stream-token?agentId=agent-1&cameraId=camera-1',
        {
          headers: {
            authorization: 'Bearer token',
          },
        },
      ),
    );
    const payload = (await response.json()) as {
      token?: string;
      principalType?: string;
    };

    expect(authorizeLiveClientRequest).toHaveBeenCalledWith(expect.any(NextRequest), {
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
    expect(response.status).toBe(200);
    expect(payload.token).toEqual(expect.any(String));
    expect(payload.principalType).toBe('client');
  });
});
