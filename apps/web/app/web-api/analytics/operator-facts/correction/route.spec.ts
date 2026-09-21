jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: (_: Request, headers: Record<string, string>) => headers,
}));
jest.mock('@/app/web-api/request-guards', () => ({ guardMutationRequest: jest.fn() }));
jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: () => 'https://core.example',
}));
import { NextRequest, NextResponse } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { GET, POST } from './route';

describe('occupancy correction browser boundary', () => {
  const originalFetch = global.fetch;
  const input = {
    siteId: 'site-a',
    boundarySetId: 'site-boundaries',
    correctionId: 'verify-1',
    expectedRevision: 0,
    configurationVersion: 'a'.repeat(64),
    value: 12,
    effectiveAt: '2026-01-01T00:00:00.000Z',
    reason: 'Verified count',
    evidence: 'Inspection log',
  };
  const request = (body: unknown) =>
    new NextRequest('https://web.example/web-api/analytics/operator-facts/correction', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  beforeEach(() => {
    jest.clearAllMocks();
    (requireRequestAuth as jest.Mock).mockResolvedValue({ accessToken: 'session-token' });
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
    global.fetch = jest.fn().mockResolvedValue(Response.json({ ok: true }));
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });
  it('forwards validated correction and session token, refusing caller attribution', async () => {
    expect((await POST(request(input))).status).toBe(200);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://core.example/api/analytics/operator-facts/correction',
      expect.objectContaining({
        body: JSON.stringify(input),
        headers: expect.objectContaining({ Authorization: 'Bearer session-token' }),
      }),
    );
    expect((await POST(request({ ...input, actor: 'forged' }))).status).toBe(400);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it('stops rejected mutations and unauthenticated reads without upstream calls', async () => {
    (guardMutationRequest as jest.Mock).mockResolvedValue(NextResponse.json({}, { status: 403 }));
    expect((await POST(request(input))).status).toBe(403);
    (requireRequestAuth as jest.Mock).mockResolvedValue(NextResponse.json({}, { status: 401 }));
    expect(
      (
        await GET(
          new NextRequest(
            'https://web.example/web-api/analytics/operator-facts/correction?siteId=a&boundarySetId=b',
          ),
        )
      ).status,
    ).toBe(401);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
