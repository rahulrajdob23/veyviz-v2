import { NextRequest, NextResponse } from 'next/server';
import { POST } from './route';
import { requireAccessToken } from '@/app/web-api/_shared';
import { guardMutationRequest } from '@/app/web-api/request-guards';

jest.mock('@/app/web-api/_shared', () => ({
  requireAccessToken: jest.fn(async () => 'user-token'),
  proxyJsonResponse: (response: Response) => response,
}));
jest.mock('@/app/web-api/request-guards', () => ({
  guardMutationRequest: jest.fn(async () => null),
}));

const target = {
  agentId: 'box',
  cameraId: 'cam-05',
  resourceId: 'box-cam-05',
  sessionId: 'uuid',
  ticket: 'signed-ticket',
};
const request = (body = { ...target, action: 'renew' }) =>
  new NextRequest('https://staging.veyviz.com/web-api/live/connector-transport/session', {
    method: 'POST',
    body: JSON.stringify(body),
  });

describe('connector signaling BFF boundary', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    global.fetch = jest.fn(async () => Response.json({ ok: true }));
    (requireAccessToken as jest.Mock).mockResolvedValue('user-token');
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('forwards only a fixed signaling operation with authenticated bearer', async () => {
    await POST(request(), { params: Promise.resolve({ operation: 'session' }) });
    expect(global.fetch).toHaveBeenCalledWith(
      'http://signaling:5000/signaling/peer-session',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ authorization: 'Bearer user-token' }),
      }),
    );
  });

  it('refuses unknown operations and unauthenticated requests before forwarding', async () => {
    expect(
      (
        await POST(request(), {
          params: Promise.resolve({ operation: 'https://attacker.example' }),
        })
      ).status,
    ).toBe(404);
    (requireAccessToken as jest.Mock).mockResolvedValue(NextResponse.json({}, { status: 401 }));
    expect(
      (await POST(request(), { params: Promise.resolve({ operation: 'session' }) })).status,
    ).toBe(401);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('honors mutation origin protection before reading credentials', async () => {
    (guardMutationRequest as jest.Mock).mockResolvedValue(NextResponse.json({}, { status: 403 }));
    expect(
      (await POST(request(), { params: Promise.resolve({ operation: 'session' }) })).status,
    ).toBe(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
