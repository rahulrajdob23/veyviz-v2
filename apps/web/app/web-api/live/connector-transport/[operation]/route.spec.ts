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
const request = (body: Record<string, unknown> = { ...target, action: 'renew' }) =>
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
    jest.restoreAllMocks();
    jest.useRealTimers();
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

  it.each([[undefined, 10000], [10000, 10000], [10001, 10000], [4500, 4500], [1, 1]])(
    'keeps bounded duration %s in the BFF and waits beyond the signaling allowance', async (requested, allowed) => {
      jest.useFakeTimers();
      const timeout = jest.spyOn(AbortSignal, 'timeout');
      await POST(request({ ...target, sdp: 'v=0', ...(requested === undefined ? {} : { offerTimeoutMs: requested }) }), {
        params: Promise.resolve({ operation: 'offer' }),
      });
      const init = (global.fetch as jest.Mock).mock.calls[0][1] as RequestInit;
      expect(JSON.parse(String(init.body))).not.toHaveProperty('offerTimeoutMs');
      expect(timeout).toHaveBeenCalledWith(allowed + 750);
    },
  );

  it.each([0, -1, 1.5, '10000', null])('rejects malformed offer duration %s before forwarding', async (offerTimeoutMs) => {
    expect((await POST(request({ ...target, sdp: 'v=0', offerTimeoutMs }), {
      params: Promise.resolve({ operation: 'offer' }),
    })).status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('charges BFF authorization time to its own remaining duration', async () => {
    jest.useFakeTimers();
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    (requireAccessToken as jest.Mock).mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return 'user-token';
    });
    const pending = POST(request({ ...target, sdp: 'v=0', offerTimeoutMs: 9000 }), {
      params: Promise.resolve({ operation: 'offer' }),
    });
    await jest.advanceTimersByTimeAsync(2000);
    await pending;
    const init = (global.fetch as jest.Mock).mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).not.toHaveProperty('offerTimeoutMs');
    expect(timeout).toHaveBeenCalledWith(7750);
  });

  it('does not publish an offer whose budget expired during authorization', async () => {
    jest.useFakeTimers();
    (requireAccessToken as jest.Mock).mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return 'user-token';
    });
    const pending = POST(request({ ...target, sdp: 'v=0', offerTimeoutMs: 1000 }), {
      params: Promise.resolve({ operation: 'offer' }),
    });
    await jest.advanceTimersByTimeAsync(1000);
    expect((await pending).status).toBe(504);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('preserves the three-second renewal and close bounds', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    for (const action of ['renew', 'close']) {
      await POST(request({ ...target, action }), { params: Promise.resolve({ operation: 'session' }) });
    }
    expect(timeout.mock.calls).toEqual([[3000], [3000]]);
  });

  it.each([
    ['offer_timeout', 504],
    ['cancelled', 499],
    ['signaling_unavailable', 502],
  ])('classifies %s without exposing upstream errors', async (classification, status) => {
    const controller = new AbortController();
    const timeoutController = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal);
    global.fetch = jest.fn(async () => {
      if (classification === 'cancelled') controller.abort();
      if (classification === 'offer_timeout') timeoutController.abort();
      throw new Error('private upstream response');
    });
    const req = new NextRequest('https://staging.veyviz.com/web-api/live/connector-transport/offer', {
      method: 'POST', body: JSON.stringify({ ...target, sdp: 'v=0' }), signal: controller.signal,
    });
    const result = await POST(req, { params: Promise.resolve({ operation: 'offer' }) });
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual(expect.objectContaining({ classification }));
  });
});
