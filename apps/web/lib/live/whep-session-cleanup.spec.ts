import { createWhepSessionCleanup } from './whep-session-cleanup';

const origin = 'https://staging.veyviz.com';
const request = `${origin}/web-api/live/whep/tenants/t/agents/a/c/sd/whep`;
const location = `${request}/11111111-2222-4333-8444-555555555555`;
const created = () => new Response(null, { status: 201, headers: { location } });

describe('attempt-owned WHEP session cleanup', () => {
  it('deletes a successful POST arriving after cleanup already ran', async () => {
    const fetcher = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }));
    const oldAttempt = createWhepSessionCleanup(fetcher);
    oldAttempt.close();
    oldAttempt.capture(created(), request, 'old-token', origin);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(location, expect.objectContaining({
      method: 'DELETE', credentials: 'same-origin', headers: { 'x-veyviz-stream-token': 'old-token' },
    }));
  });

  it('closes a handle captured before a pending body/SDP step rejects, without touching the replacement', () => {
    const fetcher = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }));
    const oldAttempt = createWhepSessionCleanup(fetcher);
    const replacement = createWhepSessionCleanup(fetcher);
    oldAttempt.capture(created(), request, 'old-token', origin);
    const newerLocation = `${request}/99999999-2222-4333-8444-555555555555`;
    replacement.capture(new Response(null, { status: 201, headers: { location: newerLocation } }), request, 'new-token', origin);
    oldAttempt.close();
    oldAttempt.close();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe(location);
    replacement.close();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]?.[0]).toBe(newerLocation);
  });

  it('closes a malformed SDP response before the next POST attempt is retained', () => {
    const fetcher = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }));
    const attempt = createWhepSessionCleanup(fetcher);
    const discard = attempt.capture(created(), request, 'token', origin);
    discard();
    attempt.close();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
