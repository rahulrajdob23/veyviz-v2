jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/lib/auth/nextauth-token', () => ({
  readNextAuthToken: jest.fn(),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { GET as listStaff, POST as inviteOperator } from './operators/route';

const OPERATOR_REALM = 'veyviz-operators';
const COLLEAGUE = 'colleague@veyviz.com';

const staffRow = (overrides: Record<string, unknown> = {}) => ({
  success: true,
  email: COLLEAGUE,
  status: 'pending',
  sentAt: '2026-08-18T09:00:00.000Z',
  expiresAt: '2026-08-19T09:00:00.000Z',
  linkMailed: true,
  adminBindingPending: false,
  ...overrides,
});

const jsonUpstream = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * A gateway stub for the tests whose whole point is that the gateway is never reached.
 *
 * It REJECTS rather than being a bare `jest.fn()`: an unstubbed mock resolves `undefined`, so a
 * route that wrongly called through would crash inside `_upstream.ts` and fail with a stack trace
 * instead of with its own assertion — which reads as "the BFF is broken" rather than "the guard is
 * gone". Same reasoning, same shape, as `write-routes.spec.ts`.
 */
const neverCalled = () =>
  jest.fn().mockRejectedValue(new Error('the gateway must not be reached')) as jest.MockedFunction<
    typeof fetch
  >;

const readRequest = () => new NextRequest('https://hub.localtest.me/web-api/platform/operators');

const inviteRequest = (body: unknown) =>
  new NextRequest('https://hub.localtest.me/web-api/platform/operators', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      host: 'hub.localtest.me',
      origin: 'https://hub.localtest.me',
    },
    body: JSON.stringify(body),
  });

const customerRealmSession = () => {
  // Both halves: the session COOKIE is classified before the CSRF guard because reading it changes
  // nothing, and the stored session is proved afterwards because proving it spends the caller's
  // rate limit and stamps their activity.
  (readNextAuthToken as jest.Mock).mockResolvedValue({ sub: 'viewer-1', tenant: 'kgf-studio' });
  (requireRequestAuth as jest.Mock).mockResolvedValue({
    accessToken: 'session-token',
    tenant: 'kgf-studio',
    subject: 'viewer-1',
    roles: ['admin'],
  });
};

describe('the staff BFF route', () => {
  const originalFetch = global.fetch;
  const originalRealm = process.env.PLATFORM_OPERATOR_REALM;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue({
      sub: 'operator-1',
      tenant: OPERATOR_REALM,
    });
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'session-token',
      tenant: OPERATOR_REALM,
      subject: 'operator-1',
      roles: ['admin'],
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalRealm === undefined) {
      delete process.env.PLATFORM_OPERATOR_REALM;
    } else {
      process.env.PLATFORM_OPERATOR_REALM = originalRealm;
    }
  });

  it('reads the staff list through the gateway with the operator session', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        jsonUpstream({ items: [staffRow()], truncated: false }),
      ) as jest.MockedFunction<typeof fetch>;

    const response = await listStaff(readRequest());

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe('https://api-gateway-core:3443/api/platform/operators');
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBe('Bearer session-token');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ items: [staffRow()], truncated: false });
  });

  /**
   * THE SECOND BOUNDARY ON THE READ. Upstream rows carry the Keycloak user id; relaying the payload
   * would make the discipline a property of whatever the gateway happens to send next.
   */
  it('drops the Keycloak user id rather than relaying it to the browser', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      jsonUpstream({
        items: [{ ...staffRow(), userId: 'kc-uuid-1' }],
        truncated: false,
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await listStaff(readRequest());

    const body = (await response.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items[0]).not.toHaveProperty('userId');
  });

  /**
   * A 428 IS A STEP, NOT A FAULT. With no branch of its own this read fell through to the catch-all
   * 502 — "the control plane could not be reached" for a gateway that answered precisely — and the
   * `redirectTo` that is the whole point of a 428 was discarded. The lifecycle routes already relay
   * it; this one did not.
   */
  it('carries a legal refusal on the READ through at 428, not as a 502', async () => {
    const payload = {
      code: 'LEGAL_ACCEPTANCE_REQUIRED',
      message: 'You must accept the current legal documents before using Veyviz.',
      redirectTo: '/legal/accept',
    };
    global.fetch = jest.fn().mockResolvedValue(jsonUpstream(payload, 428)) as jest.MockedFunction<
      typeof fetch
    >;

    const response = await listStaff(readRequest());

    expect(response.status).toBe(428);
    await expect(response.json()).resolves.toEqual(payload);
  });

  it('keeps a 428 that is NOT the legal gate a fault on the read', async () => {
    // Keyed on the LEGAL_ACCEPTANCE_REQUIRED shape rather than on the status, the way `callGateway`
    // classifies it — widened to "any 428" this route forwards an upstream body it has no contract
    // for, wearing the status that means "there is a step you can take".
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        jsonUpstream({ code: 'PRECONDITION_REQUIRED', message: 'upstream internal detail' }, 428),
      ) as jest.MockedFunction<typeof fetch>;

    const response = await listStaff(readRequest());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.not.toHaveProperty('message');
  });

  it('answers 404 to a customer-realm session without calling upstream', async () => {
    global.fetch = neverCalled();
    customerRealmSession();

    expect((await listStaff(readRequest())).status).toBe(404);
    expect((await inviteOperator(inviteRequest({ email: COLLEAGUE }))).status).toBe(404);
  });

  it('answers 404 to everyone when no operator realm is configured', async () => {
    delete process.env.PLATFORM_OPERATOR_REALM;
    global.fetch = neverCalled();

    expect((await listStaff(readRequest())).status).toBe(404);
  });

  /**
   * REFUSED, NOT HIDDEN. An operator looking at this screen already knows the console exists, so a
   * 404 would be a lie they can disprove. The screen turns this into the sentence that names the
   * permission they are missing.
   */
  it('relays a missing permission as 403', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        jsonUpstream({ error: 'missing platform.operators.view' }, 403),
      ) as jest.MockedFunction<typeof fetch>;

    expect((await listStaff(readRequest())).status).toBe(403);
  });

  /**
   * A FAILED READ IS NEVER AN EMPTY STAFF LIST. "Nobody works here" is the sentence this screen
   * would be most obviously wrong to show, and an unparseable upstream body is the shape that
   * produces it if the schema step is skipped.
   */
  it('answers 502 rather than an empty list when the read cannot be understood', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(jsonUpstream({ items: 'not-a-list' })) as jest.MockedFunction<
      typeof fetch
    >;

    const response = await listStaff(readRequest());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.not.toHaveProperty('items');
  });

  it('sends an invite as 202 and relays the expiry', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        jsonUpstream({ email: COLLEAGUE, expiresAt: '2026-08-19T09:00:00.000Z' }, 202),
      ) as jest.MockedFunction<typeof fetch>;

    const response = await inviteOperator(inviteRequest({ email: COLLEAGUE }));

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe('https://api-gateway-core:3443/api/platform/operators');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ email: COLLEAGUE });
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({
      email: COLLEAGUE,
      expiresAt: '2026-08-19T09:00:00.000Z',
    });
  });

  /**
   * THE ONE FIELD THIS ROUTE MUST NOT LET A CALLER STEER. The gateway pins the realm regardless —
   * that is the load-bearing half — but a browser that believed it named one is refused loudly
   * rather than quietly overridden.
   */
  it('refuses a body that names the realm, the tenant or the role, before any round trip', async () => {
    global.fetch = neverCalled();

    for (const extra of [{ tenantId: 'kgf-studio' }, { realm: 'kgf-studio' }, { role: 'admin' }]) {
      const response = await inviteOperator(inviteRequest({ email: COLLEAGUE, ...extra }));
      expect(response.status).toBe(400);
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON at all', async () => {
    global.fetch = neverCalled();

    const response = await inviteOperator(
      new NextRequest('https://hub.localtest.me/web-api/platform/operators', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'hub.localtest.me',
          origin: 'https://hub.localtest.me',
        },
        body: 'not json',
      }),
    );

    expect(response.status).toBe(400);
  });

  /**
   * The owner's refusal vocabulary is RELAYED rather than flattened: "already accepted" and "this
   * invitation was withdrawn" are different sentences and different next actions.
   */
  it('relays the owner’s own refusal reason at its own status', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        jsonUpstream({ detail: 'invitation_already_accepted' }, 409),
      ) as jest.MockedFunction<typeof fetch>;

    const response = await inviteOperator(inviteRequest({ email: COLLEAGUE }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ detail: 'invitation_already_accepted' });
  });

  /** A 404 on a write is a deployment fault, never something the operator typed. */
  it('turns an upstream 404 on the write into a fault rather than relaying it', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(jsonUpstream({ detail: 'nope' }, 404)) as jest.MockedFunction<
      typeof fetch
    >;

    expect((await inviteOperator(inviteRequest({ email: COLLEAGUE }))).status).toBe(502);
  });

  /**
   * AN ACCEPTANCE WITH NO EXPIRY IS NOT ONE THIS SCREEN CAN REPORT: the deadline is the only fact
   * the operator did not already know, and inventing one would invent a promise to a colleague.
   */
  it('refuses a 202 that carries no expiry', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(jsonUpstream({ email: COLLEAGUE }, 202)) as jest.MockedFunction<
      typeof fetch
    >;

    expect((await inviteOperator(inviteRequest({ email: COLLEAGUE }))).status).toBe(502);
  });
});
