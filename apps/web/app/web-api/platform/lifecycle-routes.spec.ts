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
import { GET as readTenant } from './tenants/[id]/route';
import { GET as readTenantOperations } from './tenants/[id]/operations/route';
import { POST as suspendTenant } from './tenants/[id]/suspend/route';
import { POST as reactivateTenant } from './tenants/[id]/reactivate/route';
import { POST as retryTenant } from './tenants/[id]/retry/route';
import { POST as deleteTenant } from './tenants/[id]/delete/route';

const OPERATOR_REALM = 'veyviz-product';
const TENANT_ID = '9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70';

const tenantRow = (overrides: Record<string, unknown> = {}) => ({
  id: TENANT_ID,
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  lifecycleState: 'ACTIVE',
  planId: 'starter',
  planRevision: 1,
  entitlementRevision: 1,
  dataRegion: 'asia-south1',
  isolationTier: 'shared-cell',
  cellId: 'cell-asia-south1-a',
  desiredConfigurationRevision: 1,
  observedConfigurationRevision: 1,
  ...overrides,
});

const jsonUpstream = (body: unknown, status = 200, contentType = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });

/**
 * The gateway stub for a test whose whole point is that the gateway is never reached.
 *
 * It REJECTS rather than being a bare `jest.fn()`: an unstubbed mock resolves `undefined`, so a
 * route that wrongly called through crashes inside `_upstream.ts` and the test fails with a stack
 * trace instead of with its own assertion.
 */
const neverCalled = () =>
  jest.fn().mockRejectedValue(new Error('the gateway must not be reached')) as jest.MockedFunction<
    typeof fetch
  >;

const context = (id = TENANT_ID) => ({ params: Promise.resolve({ id }) });

const getRequest = (path: string) =>
  new NextRequest(`https://hub.localtest.me/web-api/platform/${path}`);

const postRequest = (path: string, body: unknown) =>
  new NextRequest(`https://hub.localtest.me/web-api/platform/${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      host: 'hub.localtest.me',
      origin: 'https://hub.localtest.me',
    },
    body: JSON.stringify(body),
  });

const actionBody = (overrides: Record<string, unknown> = {}) => ({
  reason: 'repeated abuse reports',
  idempotencyKey: '4f1d6f4c-0d0a-4f7a-8a2f-6f1b3c0f9d21',
  ...overrides,
});

const customerRealmSession = () => {
  // Both halves, because the two are read at different points on purpose: the session COOKIE is
  // classified before the CSRF guard because reading it changes nothing, and the stored session is
  // proved afterwards because proving it spends the caller's rate limit and stamps their activity.
  (readNextAuthToken as jest.Mock).mockResolvedValue({ sub: 'viewer-1', tenant: 'kgf-studio' });
  (requireRequestAuth as jest.Mock).mockResolvedValue({
    accessToken: 'session-token',
    tenant: 'kgf-studio',
    subject: 'viewer-1',
    roles: ['viewer'],
  });
};

describe('the operator console lifecycle routes', () => {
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

  describe('the whole area stays invisible to a customer-realm session', () => {
    it('answers 404 on every one of the four new routes, without reaching the gateway', async () => {
      /**
       * 403 would confirm that a cross-tenant console exists and that this session was merely not
       * good enough for it. 404 is the same answer an unknown route gives, which is the point —
       * and it has to be true on EVERY route, because one route that answers differently is a map.
       */
      for (const call of [
        () => readTenant(getRequest(`tenants/${TENANT_ID}`), context()),
        () => readTenantOperations(getRequest(`tenants/${TENANT_ID}/operations`), context()),
        () => suspendTenant(postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()), context()),
        () =>
          reactivateTenant(postRequest(`tenants/${TENANT_ID}/reactivate`, actionBody()), context()),
      ]) {
        global.fetch = neverCalled();
        customerRealmSession();
        const response = await call();
        expect(response.status).toBe(404);
      }
    });

    it('hides the area before it inspects what was sent', async () => {
      // A 400 for a malformed request is an answer only a route that EXISTS can give.
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, { nonsense: true }),
        context(),
      );

      expect(response.status).toBe(404);
    });

    it.each([
      ['suspend', suspendTenant],
      ['reactivate', reactivateTenant],
    ] as const)(
      'hides %s without spending the caller’s session on the way to refusing them',
      async (action, handler) => {
        /**
         * THE STATUS ALONE CANNOT PROVE THIS, and that is why the assertion is on the mock.
         *
         * `requirePlatformOperator` also answers 404 to a customer-realm session, so deleting the
         * cookie-only classification in front of it leaves every status in this file unchanged —
         * measured, not assumed: that mutation passed all 210 tests before this test existed.
         *
         * What it silently changes is that the MUTABLE half of authentication now runs first:
         * `requireRequestAuth` spends the caller's rate-limit budget, can refresh their stored
         * credential and stamps their session's activity. A request driven from somebody else's
         * page would then extend a real operator's session and eat their rate limit on its way to
         * being refused.
         */
        global.fetch = neverCalled();
        customerRealmSession();

        const response = await handler(
          postRequest(`tenants/${TENANT_ID}/${action}`, actionBody()),
          context(),
        );

        expect(response.status).toBe(404);
        expect(requireRequestAuth).not.toHaveBeenCalled();
      },
    );
  });

  describe('reading one customer', () => {
    it('re-projects the aggregate rather than relaying it', async () => {
      /**
       * `tenancy.tenant.get` answers with the WHOLE aggregate. `createdBy`, `approvedBy`,
       * `supportAccessPolicy` and `retentionPolicy` are outside what pack 02 WI-3 lets cross to a
       * browser, and the discipline has to be a property of this boundary rather than of whatever
       * the gateway happens to send today.
       */
      global.fetch = jest.fn().mockResolvedValue(
        jsonUpstream(
          tenantRow({
            createdBy: 'operator-1',
            approvedBy: 'operator-2',
            supportAccessPolicy: 'time-boxed',
            retentionPolicy: 'ninety-days',
          }),
        ),
      ) as jest.MockedFunction<typeof fetch>;

      const response = await readTenant(getRequest(`tenants/${TENANT_ID}`), context());
      const body = (await response.json()) as Record<string, unknown>;

      expect(response.status).toBe(200);
      expect(Object.keys(body).sort()).toEqual(Object.keys(tenantRow()).sort());
      for (const leaked of ['createdBy', 'approvedBy', 'supportAccessPolicy', 'retentionPolicy']) {
        expect(`${leaked}=${leaked in body}`).toBe(`${leaked}=false`);
      }
    });

    it('answers 410 rather than 404 for an id that names nobody', async () => {
      // On this area a 404 means "no such console for you". Relaying the owner's 404 would tell an
      // operator who mistyped an id that the console had been taken away from them.
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ detail: 'tenant not found' }, 404),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await readTenant(getRequest(`tenants/${TENANT_ID}`), context());

      expect(response.status).toBe(410);
    });

    it('refuses a malformed id without spending a round trip on it', async () => {
      global.fetch = neverCalled();

      const response = await readTenant(
        getRequest('tenants/not-a-tenant'),
        context('not-a-tenant'),
      );

      expect(response.status).toBe(400);
    });

    it('never turns a failed read into a customer', async () => {
      for (const upstream of [
        jsonUpstream({ error: 'boom' }, 500),
        jsonUpstream({ id: TENANT_ID }, 200),
        new Response('<html>sign in</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      ]) {
        global.fetch = jest.fn().mockResolvedValue(upstream) as jest.MockedFunction<typeof fetch>;
        const response = await readTenant(getRequest(`tenants/${TENANT_ID}`), context());
        expect(response.status).toBe(502);
      }
    });
  });

  describe('reading a customer’s setup records', () => {
    it('relays the timeline envelope when the upstream route answers', async () => {
      global.fetch = jest.fn().mockResolvedValue(
        jsonUpstream({
          items: [
            {
              operationId: 'op-1',
              state: 'WAITING_CONFIGURATION',
              stepResults: [
                {
                  step: 'reserve-placement',
                  state: 'RUNNING',
                  startedAt: '2026-08-13T04:05:00.000Z',
                  detailSafe: 'placement_cell_not_configured',
                },
              ],
              // Dropped by the projection: an operator has no business reading a storage
              // reference, and a machine key is never rendered to a human.
              actorId: 'operator-1',
              idempotencyKey: 'k-1',
              traceId: 't-1',
              evidenceRefs: ['gs://bucket/thing'],
            },
          ],
        }),
      ) as jest.MockedFunction<typeof fetch>;

      const response = await readTenantOperations(
        getRequest(`tenants/${TENANT_ID}/operations`),
        context(),
      );
      const body = (await response.json()) as { items: Array<Record<string, unknown>> };

      expect(response.status).toBe(200);
      expect(body.items).toHaveLength(1);
      for (const leaked of ['actorId', 'idempotencyKey', 'traceId', 'evidenceRefs']) {
        expect(`${leaked}=${leaked in body.items[0]}`).toBe(`${leaked}=false`);
      }
      expect(body.items[0].stepResults).toEqual([
        {
          step: 'reserve-placement',
          state: 'RUNNING',
          startedAt: '2026-08-13T04:05:00.000Z',
          detailSafe: 'placement_cell_not_configured',
        },
      ]);
    });

    it('answers 502 while the upstream route does not exist, never an empty timeline', async () => {
      /**
       * THIS IS TODAY'S STATE, not a hypothetical: the gateway route is being built by a parallel
       * lane, so it answers 404 for an unknown route. An empty `items` here would read as "this
       * customer's setup has done nothing", which is a different and false statement — the exact
       * RCA class 2 defect this area keeps closing.
       */
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream({ error: 'Not Found' }, 404)) as jest.MockedFunction<
        typeof fetch
      >;

      const response = await readTenantOperations(
        getRequest(`tenants/${TENANT_ID}/operations`),
        context(),
      );
      const body = (await response.json()) as Record<string, unknown>;

      expect(response.status).toBe(502);
      expect(body.items).toBeUndefined();
    });

    it('answers 502 for a body with no items array', async () => {
      global.fetch = jest.fn().mockResolvedValue(jsonUpstream({})) as jest.MockedFunction<
        typeof fetch
      >;

      const response = await readTenantOperations(
        getRequest(`tenants/${TENANT_ID}/operations`),
        context(),
      );

      expect(response.status).toBe(502);
    });
  });

  describe('suspending and reactivating', () => {
    const accepted = { tenantId: TENANT_ID, operationId: 'op-9', state: 'PENDING' };

    it.each([
      ['suspend', suspendTenant],
      ['reactivate', reactivateTenant],
    ] as const)('sends %s to its own upstream path and relays the 202', async (action, handler) => {
      const fetchMock = jest
        .fn()
        .mockResolvedValue(jsonUpstream(accepted, 202)) as jest.MockedFunction<typeof fetch>;
      global.fetch = fetchMock;

      const response = await handler(
        postRequest(`tenants/${TENANT_ID}/${action}`, actionBody()),
        context(),
      );

      expect(response.status).toBe(202);
      expect(await response.json()).toEqual(accepted);

      const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
      expect(String(url)).toBe(
        `https://api-gateway-core:3443/api/platform/tenants/${TENANT_ID}/${action}`,
      );
      expect(init.method).toBe('POST');
      // The operator's own session, never a machine identity.
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer session-token');
      expect(JSON.parse(String(init.body))).toEqual(actionBody());
      // AND A DEADLINE. `fetch` with no signal waits on the socket, so a gateway that accepts and
      // then goes silent suspended this handler, the browser's request behind it, and the console's
      // unknown-outcome copy with it — that copy is only reachable from a rejection.
      expect(`${action} has a deadline=${init.signal instanceof AbortSignal}`).toBe(
        `${action} has a deadline=true`,
      );
    });

    it('refuses a body that names anything the operator does not get to choose', async () => {
      // `.strict()` at the BFF, not merely in the browser: a caller that believed it set `actorId`
      // and was quietly overridden is the defect class this repo keeps paying for.
      global.fetch = neverCalled();

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody({ actorId: 'somebody-else' })),
        context(),
      );

      expect(response.status).toBe(400);
    });

    it('refuses a suspension with no reason, before it reaches the owner', async () => {
      global.fetch = neverCalled();

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, { idempotencyKey: 'k-1' }),
        context(),
      );

      expect(response.status).toBe(400);
    });

    it.each([
      ['suspend', suspendTenant],
      ['reactivate', reactivateTenant],
    ] as const)(
      'refuses a %s whose tenant id is not one, without building a path out of it',
      async (action, handler) => {
        /**
         * THE ONE GUARD NOTHING WAS WATCHING ON THESE TWO ROUTES. Approve has this test and the new
         * READ has it; deleting `TENANT_ID_PATTERN.test(tenantId)` from the shared write handler
         * left the whole suite green.
         *
         * What it stops is not a wasted round trip. The id is a caller-controlled PATH SEGMENT:
         * `new URL('/api/platform/tenants/' + '../../iam/users' + '/suspend', base)` NORMALISES to
         * `/api/iam/users/suspend`, so an unchecked id is a POST to an arbitrary gateway route
         * carrying the operator's bearer token.
         *
         * `neverCalled()` rather than a bare mock: a route that wrongly called through fails with
         * this test's own assertion rather than resolving `undefined` somewhere downstream.
         */
        global.fetch = neverCalled();

        const escaping = '../../iam/users';
        const response = await handler(
          postRequest(`tenants/${escaping}/${action}`, actionBody()),
          context(escaping),
        );

        expect(response.status).toBe(400);
      },
    );

    it('reports a CODE-LESS 404 as OUR fault, never as a customer who moved on', async () => {
      /**
       * A 404 with no owner code is Nest's unknown-route answer: the route is not deployed on
       * this gateway. Relaying it as anything about the customer sends the operator refreshing a
       * list that will never change. Create already makes this call the other way — "a create
       * cannot legitimately 404" — and the operations read beside it does too.
       */
      for (const route of [suspendTenant, reactivateTenant]) {
        // A fresh `Response` per pass: a body can only be read once, so a shared one turns the
        // second iteration into a stream error rather than an assertion.
        global.fetch = jest
          .fn()
          .mockResolvedValue(
            jsonUpstream({ detail: 'Cannot POST /api/platform/tenants/x/suspend' }, 404),
          ) as jest.MockedFunction<typeof fetch>;

        const response = await route(
          postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
          context(),
        );
        const body = JSON.stringify(await response.json());

        expect(response.status).toBe(502);
        // And the upstream's own sentence does not ride along: on this branch it names our routing
        // table, not anything the operator did.
        expect(`relayed=${body.includes('Cannot POST')}`).toBe('relayed=false');
      }
    });

    it('relays a 404 the owner ANSWERED — a tenancy code rides at 404, reaching its own sentence', async () => {
      /**
       * The owner relays two tenancy refusals at 404 WITH a code: `tenancy_tenant_not_found` (the
       * customer was removed in another tab) and `tenancy_operation_for_tenant_not_found` (retry
       * pressed on a customer with no operation record). Both are statements about the customer
       * that the console has sentences for — `refusalTenantNotFound` and `refusalNoOperation`.
       * Folding them into 502 read "the control plane could not be reached" for a request the
       * operator got exactly right, and left both shipped sentences unreachable.
       */
      // Each action's own valid body: retry refuses an idempotency key, delete accepts one.
      const cases: Array<[typeof retryTenant, string, Record<string, unknown>]> = [
        [
          retryTenant,
          'tenancy_operation_for_tenant_not_found',
          { reason: 'repeated abuse reports' },
        ],
        [deleteTenant, 'tenancy_tenant_not_found', actionBody()],
      ];
      for (const [route, code, body] of cases) {
        global.fetch = jest
          .fn()
          .mockResolvedValue(jsonUpstream({ detail: 'refused', code }, 404)) as jest.MockedFunction<
          typeof fetch
        >;

        const response = await route(postRequest(`tenants/${TENANT_ID}/retry`, body), context());
        const payload = (await response.json()) as { code?: string };

        expect(response.status).toBe(404);
        expect(payload.code).toBe(code);
      }
    });

    it('relays the owner’s own sentence on a refusal an operator can act on', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ detail: 'tenant is not ACTIVE' }, 409),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ detail: 'tenant is not ACTIVE' });
    });

    it('never relays a 5xx sentence, which can carry an internal host and port', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ detail: 'connect ECONNREFUSED tenancy-service:3001' }, 503),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );
      const body = JSON.stringify(await response.json());

      expect(response.status).toBe(502);
      expect(body.includes('tenancy-service')).toBe(false);
    });

    it('refuses an accepted answer that names no operation to follow', async () => {
      // An "accepted" with no operation id is not an acceptance: the console would have nothing to
      // follow, and the customer would sit in the list with no way to learn what happened.
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream({ tenantId: TENANT_ID }, 202)) as jest.MockedFunction<
        typeof fetch
      >;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );

      expect(response.status).toBe(502);
    });

    it('reads 202 EXACTLY, never `response.ok`', async () => {
      /**
       * A 200 here would mean the owner answered with something other than "accepted, an operation
       * is queued". Accepting it would show a suspension that has not been scheduled as one that
       * has — and `ok` spans 200-299, which is how that gets shipped.
       */
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ tenantId: TENANT_ID, operationId: 'op-9', state: 'X' }, 200),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );

      expect(response.status).toBe(502);
    });

    it('answers 403 to an operator who holds no such permission, not 404', async () => {
      // They already know the console exists. Hiding it from them would be theatre.
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream({ error: 'Forbidden' }, 403)) as jest.MockedFunction<
        typeof fetch
      >;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );

      expect(response.status).toBe(403);
    });

    it('carries a legal refusal through instead of reshaping it into a bare 403', async () => {
      // Defence in depth behind the gateway's own operator-realm exemption. If a 428 ever reaches
      // here it must arrive at the console intact — with the code and the redirect the console can
      // act on — rather than as a 403 that says "you are not allowed" or a 502 that says "we
      // broke". The generic passthrough already behaves this way and its test pins it
      // (`app/web-api/[...path]/route.spec.ts` — "passes LEGAL_ACCEPTANCE_REQUIRED responses
      // through without rewriting them"); this area had no equivalent.
      const payload = {
        code: 'LEGAL_ACCEPTANCE_REQUIRED',
        message: 'You must accept the current legal documents before using Veyviz.',
        redirectTo: '/legal/accept',
      };
      global.fetch = jest.fn().mockResolvedValue(jsonUpstream(payload, 428)) as jest.MockedFunction<
        typeof fetch
      >;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );

      expect(response.status).toBe(428);
      expect(await response.json()).toEqual(payload);
    });

    it('keeps a 428 that is NOT the legal gate a fault, rather than relaying its body', async () => {
      // The relay above is keyed on the LEGAL_ACCEPTANCE_REQUIRED shape, not on the status. Widen it
      // to "any 428" and this BFF forwards an upstream body it has no contract for straight to the
      // console — an internal sentence, with no `redirectTo` for the operator to act on, wearing the
      // status that means "there is a step you can take".
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ code: 'PRECONDITION_REQUIRED', message: 'upstream internal detail' }, 428),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await suspendTenant(
        postRequest(`tenants/${TENANT_ID}/suspend`, actionBody()),
        context(),
      );

      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain('upstream internal detail');
    });

    it('refuses a cross-site request before it authenticates anybody', async () => {
      global.fetch = neverCalled();

      const response = await suspendTenant(
        new NextRequest(`https://hub.localtest.me/web-api/platform/tenants/${TENANT_ID}/suspend`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            host: 'hub.localtest.me',
            origin: 'https://evil.example',
          },
          body: JSON.stringify(actionBody()),
        }),
        context(),
      );

      expect(response.status).toBe(403);
      // The mutable half of authentication must not have run: a request driven from somebody
      // else's page cannot spend an operator's rate limit or extend their session on its way to
      // being refused.
      expect(requireRequestAuth).not.toHaveBeenCalled();
    });
  });

  describe('the guards on the new reads', () => {
    it.each([
      [`tenants/${TENANT_ID}`, readTenant],
      [`tenants/${TENANT_ID}/operations`, readTenantOperations],
    ] as const)('refuses a query token on GET %s', async (routePath, handler) => {
      // Every sibling route in this area gates `hasForbiddenQueryParams`, and BOTH reads this lane
      // added carry the check with nothing watching it: deleting it from either left the whole
      // suite green. A token in a URL is a token in a proxy log and in a browser history.
      global.fetch = neverCalled();

      const response = await handler(getRequest(`${routePath}?access_token=leaked`), context());

      expect(response.status).toBe(400);
    });
  });
});
