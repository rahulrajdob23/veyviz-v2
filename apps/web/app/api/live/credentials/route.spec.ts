jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/lib/auth/tenant-suspension', () => ({
  isTenantSuspended: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { GET } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { isTenantSuspended } from '@/lib/auth/tenant-suspension';

/**
 * The one media path the api-gateway is not downstream of.
 *
 * Every other web route proxies to the gateway and is refused there. This one mints TURN
 * credentials in the web process itself, so a suspended customer kept a working media path with
 * every other door shut — found by review, not by a test.
 */
describe('TURN credentials for a suspended customer', () => {
  beforeEach(() => {
    process.env.TURN_EXTERNAL_IP = '203.0.113.10';
    process.env.TURN_STATIC_AUTH_SECRET = 'turn-secret';
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      subject: 'user-1',
      tenant: 'acme',
      accessToken: 'access-token',
    });
    (isTenantSuspended as jest.Mock).mockResolvedValue(false);
  });

  afterEach(() => {
    delete process.env.TURN_EXTERNAL_IP;
    delete process.env.TURN_STATIC_AUTH_SECRET;
    jest.clearAllMocks();
  });

  const request = () => new NextRequest('https://staging.veyviz.com/api/live/credentials');

  it('refuses, and hands out no credential of any kind', async () => {
    (isTenantSuspended as jest.Mock).mockResolvedValue(true);

    const response = await GET(request());

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body).toMatchObject({ code: 'tenant_suspended' });
    // The whole point: no TURN username, no credential, nothing to reuse.
    expect(JSON.stringify(body)).not.toContain('turn');
    expect(JSON.stringify(body)).not.toContain('iceServers');
  });

  it('asks about the session token, not about anything the caller sent', async () => {
    await GET(request());
    expect(isTenantSuspended).toHaveBeenCalledWith('access-token');
  });

  it('still serves an active customer', async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Array.isArray(body.iceServers)).toBe(true);
  });

  it('serves when the suspension check cannot be answered', async () => {
    // `isTenantSuspended` is false-on-failure by construction; this pins that this route treats
    // that as "serve" rather than adding a refusal of its own on top.
    (isTenantSuspended as jest.Mock).mockResolvedValue(false);
    expect((await GET(request())).status).toBe(200);
  });
});
