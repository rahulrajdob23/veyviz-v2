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
import { GET as readPlanFeatures } from './tenants/[id]/plan-features/route';
import { POST as composeModules } from './tenants/[id]/modules/route';

/**
 * The two doors owner decision D15's Plan & Features screen calls.
 *
 * The harness is the one `write-routes.spec.ts` established, deliberately unchanged: the same
 * mocked session pair, the same rejecting gateway stub for tests whose point is that the gateway is
 * never reached, the same realm handling.
 */

const OPERATOR_REALM = 'veyviz-product';
const TENANT_ID = '9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70';

const planFeatures = (overrides: Record<string, unknown> = {}) => ({
  tenantId: TENANT_ID,
  planId: 'business',
  planRevision: 2,
  planDisplayName: 'Business',
  lifecycleState: 'ACTIVE',
  moduleSet: ['analytics'],
  moduleRevision: 4,
  moduleAccessState: 'converged',
  baseTools: ['site-topology'],
  offers: [{ module: 'analytics', held: true }],
  unsellable: [
    {
      module: 'operations-ledger',
      decisionSpelling: 'operations-ledger',
      reason: 'no_capability_pack',
    },
  ],
  capabilities: ['analytics', 'site-topology'],
  capabilitySources: [
    { capability: 'analytics', origins: [{ kind: 'module' }] },
    { capability: 'site-topology', origins: [{ kind: 'base_tool' }] },
  ],
  ...overrides,
});

const jsonUpstream = (body: unknown, status = 200, contentType = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });

const neverCalled = () =>
  jest.fn().mockRejectedValue(new Error('the gateway must not be reached')) as jest.MockedFunction<
    typeof fetch
  >;

const readRequest = (id = TENANT_ID, query = '') =>
  new NextRequest(`https://hub.localtest.me/web-api/platform/tenants/${id}/plan-features${query}`);

const composeRequest = (body: unknown, id = TENANT_ID, headers: { origin?: string } = {}) =>
  new NextRequest(`https://hub.localtest.me/web-api/platform/tenants/${id}/modules`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      host: 'hub.localtest.me',
      origin: headers.origin ?? 'https://hub.localtest.me',
    },
    body: JSON.stringify(body),
  });

const context = (id = TENANT_ID) => ({ params: Promise.resolve({ id }) });

const customerRealmSession = () => {
  (readNextAuthToken as jest.Mock).mockResolvedValue({ sub: 'viewer-1', tenant: 'kgf-studio' });
  (requireRequestAuth as jest.Mock).mockResolvedValue({
    accessToken: 'session-token',
    tenant: 'kgf-studio',
    subject: 'viewer-1',
    roles: ['viewer'],
  });
};

describe('the Plan & Features doors', () => {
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
    if (originalRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = originalRealm;
  });

  describe('the area stays invisible to a customer-realm session', () => {
    it('answers 404 to a read, without reaching the gateway', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await readPlanFeatures(readRequest(), context());

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('answers 404 to a compose, without reaching the gateway', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await composeModules(
        composeRequest({ moduleSet: ['lnpr'], expectedModuleRevision: 4 }),
        context(),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    /**
     * THE REALM CHECK RUNS BEFORE THE CSRF CHECK, AND THE ORDER IS WHAT THIS PINS.
     *
     * `isHiddenFromPlatformArea` is redundant for ADMISSION — the operator check refuses a
     * customer-realm session anyway — so a reviewer asked what it uniquely buys. This: a
     * customer-realm session arriving from somebody else's page gets the same 404 as one arriving
     * normally. Reversed, it would get a 403, and the difference between 403 and 404 on this area is
     * a map of which routes exist.
     */
    it('answers 404, not 403, to a customer-realm session arriving cross-site', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await composeModules(
        composeRequest({ moduleSet: ['lnpr'], expectedModuleRevision: 4 }, TENANT_ID, {
          origin: 'https://evil.example',
        }),
        context(),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  /**
   * THE ORIGIN CHECK, WITH THE SAME ASSERTION ITS SIBLING ROUTE ALREADY CARRIES.
   *
   * Copied from `lifecycle-routes.spec.ts:626` deliberately rather than written afresh: a review
   * measured that deleting `guardMutationRequest(req)` from the compose route left the WHOLE web
   * suite green, and that spec file already records a previous review finding of this exact shape —
   * so it has been learned here once and the lesson had not reached the new route.
   */
  describe('the compose refuses a cross-site request', () => {
    it('answers 403 before it authenticates anybody', async () => {
      global.fetch = neverCalled();

      const response = await composeModules(
        composeRequest({ moduleSet: ['lnpr'], expectedModuleRevision: 4 }, TENANT_ID, {
          origin: 'https://evil.example',
        }),
        context(),
      );

      expect(response.status).toBe(403);
      // The mutable half of authentication must not have run: a request driven from somebody else's
      // page cannot spend an operator's rate limit or extend their session on its way to being
      // refused.
      expect(requireRequestAuth).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('the read', () => {
    it('relays the owner’s answer', async () => {
      global.fetch = jest.fn().mockResolvedValue(jsonUpstream(planFeatures()));

      const response = await readPlanFeatures(readRequest(), context());

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        planId: 'business',
        moduleRevision: 4,
        unsellable: [expect.objectContaining({ module: 'operations-ledger' })],
      });
    });

    it('answers 410, never 404, for an id that names nobody', async () => {
      // On this area a 404 is the realm refusal. Relaying it would tell an operator who mistyped an
      // id that the console had been taken away from them.
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream({ code: 'tenancy_tenant_not_found' }, 404));

      const response = await readPlanFeatures(readRequest(), context());

      expect(response.status).toBe(410);
    });

    it('answers 502 rather than an empty section when the payload cannot be parsed', async () => {
      // "This customer has no modules" and "we could not read this customer's modules" are
      // different sentences with different remedies, and only one of them is true here.
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream(planFeatures({ offers: [{ module: 42 }] })));

      const response = await readPlanFeatures(readRequest(), context());

      expect(response.status).toBe(502);
    });

    it('refuses a token smuggled into the query string', async () => {
      global.fetch = neverCalled();

      const response = await readPlanFeatures(readRequest(TENANT_ID, '?access_token=x'), context());

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('refuses a malformed id before spending a round trip', async () => {
      global.fetch = neverCalled();

      const response = await readPlanFeatures(readRequest('not-a-uuid'), context('not-a-uuid'));

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('the compose', () => {
    it('forwards the validated body, expectation and all', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream(planFeatures({ moduleSet: ['analytics', 'lnpr'], moduleRevision: 5 })),
        );

      const response = await composeModules(
        composeRequest({ moduleSet: ['analytics', 'lnpr'], expectedModuleRevision: 4 }),
        context(),
      );

      expect(response.status).toBe(200);
      const [, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(JSON.parse(init.body as string)).toEqual({
        moduleSet: ['analytics', 'lnpr'],
        expectedModuleRevision: 4,
      });
      await expect(response.json()).resolves.toMatchObject({ moduleRevision: 5 });
    });

    it('refuses a body with no expectation, and sends nothing', async () => {
      global.fetch = neverCalled();

      const response = await composeModules(composeRequest({ moduleSet: ['lnpr'] }), context());

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    /**
     * THE CONFLICT, RELAYED WITH ITS CODE.
     *
     * This is the one answer this route exists to carry faithfully: it is how the screen learns
     * another operator saved first, so it can re-read and show what changed instead of silently
     * overwriting it. A 409 collapsed into a 502 would read as "we broke" and the operator would
     * press Save again.
     */
    it('relays a 409 with the owner’s code', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream(
            { code: 'tenancy_module_revision_conflict', detail: 'the composition moved' },
            409,
          ),
        );

      const response = await composeModules(
        composeRequest({ moduleSet: ['lnpr'], expectedModuleRevision: 4 }),
        context(),
      );

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toEqual({
        code: 'tenancy_module_revision_conflict',
        detail: 'the composition moved',
      });
    });

    it('relays the refusal-by-name of a module this deployment cannot sell', async () => {
      global.fetch = jest.fn().mockResolvedValue(
        jsonUpstream(
          {
            code: 'tenancy_module_not_sellable',
            detail: 'this deployment cannot sell: operations-ledger',
          },
          400,
        ),
      );

      const response = await composeModules(
        composeRequest({ moduleSet: ['operations-ledger'], expectedModuleRevision: 4 }),
        context(),
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        code: 'tenancy_module_not_sellable',
      });
    });

    it('reports a coded 404 as a conflict, and an uncoded one as a fault', async () => {
      // A 404 WITH a `tenancy_*` code is the owner saying the customer is gone — a statement about a
      // customer, reported as a conflict because on this area a bare 404 means "no such console for
      // you". A 404 with NO code is Nest's unknown-route answer, which is a deployment fault.
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream({ code: 'tenancy_tenant_not_found' }, 404));
      const coded = await composeModules(
        composeRequest({ moduleSet: [], expectedModuleRevision: 4 }),
        context(),
      );
      expect(coded.status).toBe(409);

      global.fetch = jest.fn().mockResolvedValue(jsonUpstream({ message: 'Cannot POST' }, 404));
      const uncoded = await composeModules(
        composeRequest({ moduleSet: [], expectedModuleRevision: 4 }),
        context(),
      );
      expect(uncoded.status).toBe(502);
    });

    it('answers 502 rather than showing the operator their own ticks back as saved', async () => {
      global.fetch = jest.fn().mockResolvedValue(jsonUpstream({ ok: true }));

      const response = await composeModules(
        composeRequest({ moduleSet: ['lnpr'], expectedModuleRevision: 4 }),
        context(),
      );

      expect(response.status).toBe(502);
    });

    it('accepts an empty composition — selling a customer nothing extra is a real decision', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream(planFeatures({ moduleSet: [], moduleRevision: 5 })));

      const response = await composeModules(
        composeRequest({ moduleSet: [], expectedModuleRevision: 4 }),
        context(),
      );

      expect(response.status).toBe(200);
    });
  });
});
