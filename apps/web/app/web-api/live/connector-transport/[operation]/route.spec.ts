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
  variant: 'hd_source',
  route: 'p2p',
  policyRevision: 4,
};
const request = (body: unknown = { ...target, action: 'renew' }) =>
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
    const body = JSON.parse(String(jest.mocked(global.fetch).mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ ...target, action: 'renew' });
  });

  it('forwards an explicitly scoped SD TURN offer without changing its selected route', async () => {
    const scoped = { ...target, variant: 'sd', route: 'turn', sdp: 'v=0\r\n', meta: { iceServers: [] } };
    const response = await POST(request(scoped), { params: Promise.resolve({ operation: 'offer' }) });
    expect(response.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledWith('http://signaling:5000/signaling/offer', expect.objectContaining({
      body: JSON.stringify(scoped),
    }));
  });

  it.each(['agentId', 'cameraId', 'resourceId', 'sessionId', 'ticket', 'variant', 'route', 'policyRevision'])(
    'rejects a missing %s before forwarding', async (key) => {
      const body: Record<string, unknown> = { ...target, action: 'renew' };
      delete body[key];
      const response = await POST(request(body), { params: Promise.resolve({ operation: 'session' }) });
      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    { variant: 'hd_ai' }, { variant: ['sd'] }, { route: 'cloud' }, { route: ['p2p'] },
    { policyRevision: '4' }, { policyRevision: 0 }, { policyRevision: 1.5 }, { cameraId: 42 },
  ])('rejects malformed target fields before forwarding: %j', async (invalid) => {
    const response = await POST(request({ ...target, ...invalid, action: 'renew' }), {
      params: Promise.resolve({ operation: 'session' }),
    });
    expect(response.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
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
