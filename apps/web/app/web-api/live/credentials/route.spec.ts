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
 * THE PATH THE BROWSER ACTUALLY CALLS. `WebRTCPlayer.tsx` fetches `/web-api/live/credentials`, not
 * `/api/live/credentials` — a review caught the inventory naming the wrong one.
 *
 * The suspension check is inherited today because this route re-exports the guarded handler, and
 * that is precisely why it needs its own case: the inheritance is one `import` line, and a future
 * refactor that gives this route its own body would take the guard away with no test anywhere
 * noticing.
 *
 * WHAT THIS FILE DOES NOT PROVE, stated because an earlier version of this comment claimed it: the
 * credential expiry below is a bound on obtaining a NEW relay, NOT on media already flowing. A TURN
 * credential and a TURN allocation are separate objects with separate lifetimes, and refusing to
 * issue a new credential does not tear down an allocation that exists. See the media residual in
 * `operator-lifecycle-routes.md`: established media has no proven suspension bound.
 */
describe('the TURN credentials route the browser calls', () => {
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

  const request = () => new NextRequest('https://staging.veyviz.com/web-api/live/credentials');

  it('refuses a suspended customer, so their relay cannot be renewed', async () => {
    (isTenantSuspended as jest.Mock).mockResolvedValue(true);

    const response = await GET(request());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'tenant_suspended' });
  });

  it('serves an active customer a credential that expires', async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    const body = await response.json();
    // The credential expires, and this route is the only way to get a fresh one — so a suspended
    // customer cannot obtain a NEW relay. That is all this asserts; see the header.
    expect(typeof body.turnCredentialExpiresAt).toBe('number');
    expect(body.turnCredentialExpiresAt).toBeGreaterThan(Date.now() / 1000);
    expect(body.turnCredentialExpiresAt).toBeLessThanOrEqual(Date.now() / 1000 + 3600);
  });
});
