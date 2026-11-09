import { NextRequest, NextResponse } from 'next/server';
import { POST } from './route';
import { requireAccessToken } from '@/app/web-api/_shared';
import { guardMutationRequest } from '@/app/web-api/request-guards';

jest.mock('@/app/web-api/_shared', () => ({ requireAccessToken: jest.fn(async () => 'human-token'), proxyJsonResponse: (response: Response) => response }));
jest.mock('@/app/web-api/request-guards', () => ({ guardMutationRequest: jest.fn(async () => null) }));

function body(operation = 'offer') {
  const now = Math.floor(Date.now() / 1000) * 1000, id = '11111111-1111-4111-8111-111111111111';
  return {
    command: { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'reader', binding: { tenantId: 'tenant-a', connectorId: 'connector', agentId: 'agent', connectorBootId: id, cameraResourceId: 'canonical-camera', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, capabilityRevision: 1, sessionId: id, commandId: id, revision: 1, action: operation === 'session' ? 'pause' : 'open', from: 0, to: 60000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: now, expiresAt: now + 30000, leaseExpiresAt: now + 30000 },
    access: { ticket: 'historical-signed-ticket', expiresAt: now + 30000 }, route: 'direct', ...(operation === 'offer' ? { sdp: 'v=0\r\n' } : {}),
  };
}
const request = (input: unknown, signal?: AbortSignal) => new NextRequest('https://staging.veyviz.com/web-api/recordings/historical-transport/offer', { method: 'POST', body: JSON.stringify(input), signal });
const params = (operation: string) => ({ params: Promise.resolve({ operation }) });

describe('historical transport BFF', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn(async () => Response.json({ answer: { type: 'answer', sdp: 'v=0' }, route: 'direct' }));
    (requireAccessToken as jest.Mock).mockResolvedValue('human-token');
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
  });
  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

  it.each(['offer', 'session', 'ice'])('forwards %s through the historical-only path with the complete exact command and access', async operation => {
    const input = body(operation);
    await POST(request(input), params(operation));
    expect(global.fetch).toHaveBeenCalledWith(`http://signaling:5000/signaling/historical/${operation}`, expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store', headers: { authorization: 'Bearer human-token', 'content-type': 'application/json' }, body: JSON.stringify(input),
    }));
  });

  it('enforces mutation origin and human session authentication before forwarding', async () => {
    (guardMutationRequest as jest.Mock).mockResolvedValueOnce(NextResponse.json({}, { status: 403 }));
    expect((await POST(request(body()), params('offer'))).status).toBe(403);
    expect(requireAccessToken).not.toHaveBeenCalled();
    (requireAccessToken as jest.Mock).mockResolvedValueOnce(NextResponse.json({}, { status: 401 }));
    expect((await POST(request(body()), params('offer'))).status).toBe(401);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(['topic', 'url', 'password', 'tenantId', 'cameraId', 'ticket'])('rejects arbitrary top-level %s instead of stripping historical authority fields', async field => {
    expect((await POST(request({ ...body(), [field]: 'caller-value' }), params('offer'))).status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects Live grants, unsigned route alternatives and mismatched access expiry', async () => {
    const input = body();
    for (const changed of [
      { ...input, command: { ...input.command, ticketKind: 'viewer_peer' } },
      { ...input, route: 'cloud-live' },
      { ...input, access: { ...input.access, expiresAt: input.command.expiresAt + 1 } },
      { ...input, access: { ...input.access, expiresAt: new Date(input.command.expiresAt).toISOString() } },
    ]) expect((await POST(request(changed), params('offer'))).status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('keeps open offers separate from session controls and never accepts caller operation URLs', async () => {
    expect((await POST(request(body('session')), params('offer'))).status).toBe(400);
    expect((await POST(request(body()), params('session'))).status).toBe(400);
    expect((await POST(request(body()), params('https://attacker.example'))).status).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('permits an exact renewed command with SDP for an authenticated historical ICE restart', async () => {
    const input = body();
    input.command.action = 'renew';
    await POST(request(input), params('offer'));
    expect(global.fetch).toHaveBeenCalledWith('http://signaling:5000/signaling/historical/offer', expect.objectContaining({ body: JSON.stringify(input) }));
  });

  it('honors cancellation without returning upstream details or credentials', async () => {
    const controller = new AbortController();
    global.fetch = jest.fn(async () => { controller.abort(); throw new Error('private camera credential'); });
    const result = await POST(request(body(), controller.signal), params('offer'));
    expect(result.status).toBe(499);
    expect(await result.json()).toEqual({ error: 'Historical transport unavailable', classification: 'cancelled' });
  });
});
