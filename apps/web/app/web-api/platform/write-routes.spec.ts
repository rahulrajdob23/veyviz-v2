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
import { GET as listTenants, POST as createTenant } from './tenants/route';
import { POST as approveTenant } from './tenants/[id]/approve/route';
import { GET as readOperation } from './operations/[operationId]/route';

const OPERATOR_REALM = 'veyviz-product';
const TENANT_ID = '9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70';

const createBody = (overrides: Record<string, unknown> = {}) => ({
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  planId: 'starter',
  adminEmail: 'owner@kgf.example',
  dataRegion: 'asia-south1',
  idempotencyKey: '4f1d6f4c-0d0a-4f7a-8a2f-6f1b3c0f9d21',
  ...overrides,
});

const tenantRow = (overrides: Record<string, unknown> = {}) => ({
  id: TENANT_ID,
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  lifecycleState: 'PROVISIONING',
  planId: 'starter',
  planRevision: 1,
  entitlementRevision: 1,
  dataRegion: 'asia-south1',
  isolationTier: 'shared-cell',
  cellId: 'cell-asia-south1-a',
  desiredConfigurationRevision: 1,
  observedConfigurationRevision: 0,
  ...overrides,
});

const jsonUpstream = (body: unknown, status = 200, contentType = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });

/**
 * The gateway stub for a test whose whole point is that the gateway is never reached.
 *
 * It REJECTS rather than being a bare `jest.fn()`. An unstubbed mock resolves `undefined`, so a
 * route that wrongly called through crashed inside `_upstream.ts` and the test failed with a stack
 * trace instead of with its own assertion — which reads as "the BFF is broken" rather than "the
 * guard is gone". Rejecting makes the route answer 502 and the status assertion is what fails.
 */
const neverCalled = () =>
  jest.fn().mockRejectedValue(new Error('the gateway must not be reached')) as jest.MockedFunction<
    typeof fetch
  >;

const postRequest = (body: unknown, path = 'tenants') =>
  new NextRequest(`https://hub.localtest.me/web-api/platform/${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      host: 'hub.localtest.me',
      origin: 'https://hub.localtest.me',
    },
    body: JSON.stringify(body),
  });

const approveContext = (id = TENANT_ID) => ({ params: Promise.resolve({ id }) });
const operationContext = (operationId = 'op-1') => ({ params: Promise.resolve({ operationId }) });

const operationRequest = (operationId = 'op-1') =>
  new NextRequest(`https://hub.localtest.me/web-api/platform/operations/${operationId}`);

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

describe('the operator console write path', () => {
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

  /**
   * Who you are is decided before what you sent is inspected.
   *
   * A malformed request answered 400 and a cross-site one answered 403 both tell a caller this
   * area is meant to be invisible to that the route is THERE — worth malforming, worth defending.
   * Neither grants access, and that is exactly why it was easy to leave in the wrong order: the
   * cost is a map of the console's surface handed to whoever asks for it.
   */
  describe('the area is hidden before the request is inspected', () => {
    it('answers 404 to a customer-realm caller who smuggled a token in the query string', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await readOperation(
        new NextRequest('https://hub.localtest.me/web-api/platform/operations/op-1?access_token=x'),
        operationContext(),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('answers 404 to a customer-realm caller whose inventory read named a forbidden parameter', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await listTenants(
        new NextRequest('https://hub.localtest.me/web-api/platform/tenants?id_token=x'),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('answers 404, not 403, to a customer-realm cross-site create', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await createTenant(
        new NextRequest('https://hub.localtest.me/web-api/platform/tenants', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            host: 'hub.localtest.me',
            origin: 'https://evil.example',
          },
          body: JSON.stringify(createBody()),
        }),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('answers 404, not 403, to a customer-realm cross-site approve', async () => {
      global.fetch = neverCalled();
      customerRealmSession();

      const response = await approveTenant(
        new NextRequest(`https://hub.localtest.me/web-api/platform/tenants/${TENANT_ID}/approve`, {
          method: 'POST',
          headers: { host: 'hub.localtest.me', origin: 'https://evil.example' },
        }),
        approveContext(),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('still refuses an OPERATOR cross-site mutation, which is what the CSRF guard is for', async () => {
      // Moving the realm check in front must not move the CSRF guard out of the way. This is the
      // caller it was written for: a real operator session driven from somebody else's page.
      global.fetch = neverCalled();

      const response = await approveTenant(
        new NextRequest(`https://hub.localtest.me/web-api/platform/tenants/${TENANT_ID}/approve`, {
          method: 'POST',
          headers: { host: 'hub.localtest.me', origin: 'https://evil.example' },
        }),
        approveContext(),
      );

      expect(response.status).toBe(403);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('spends nothing of an operator’s session on a cross-site create it is going to refuse', async () => {
      // The realm classification in front of the CSRF guard reads the session cookie and nothing
      // else. `requireRequestAuth` is the mutable half — it consumes the caller's rate-limit
      // capacity, it can refresh their stored credential and it stamps their session's activity —
      // so a request driven from somebody else's page must be refused before it ever runs.
      global.fetch = neverCalled();

      const response = await createTenant(
        new NextRequest('https://hub.localtest.me/web-api/platform/tenants', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            host: 'hub.localtest.me',
            origin: 'https://evil.example',
          },
          body: JSON.stringify(createBody()),
        }),
      );

      expect(response.status).toBe(403);
      expect(requireRequestAuth).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('spends nothing of an operator’s session on a cross-site approve it is going to refuse', async () => {
      global.fetch = neverCalled();

      const response = await approveTenant(
        new NextRequest(`https://hub.localtest.me/web-api/platform/tenants/${TENANT_ID}/approve`, {
          method: 'POST',
          headers: { host: 'hub.localtest.me', origin: 'https://evil.example' },
        }),
        approveContext(),
      );

      expect(response.status).toBe(403);
      expect(requireRequestAuth).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('still proves the STORED session’s realm, not just the cookie’s', async () => {
      // The two records can disagree. A cookie that says operator and a stored session that says
      // customer must still meet 404, or the second check would be decoration.
      global.fetch = neverCalled();
      (requireRequestAuth as jest.Mock).mockResolvedValue({
        accessToken: 'session-token',
        tenant: 'kgf-studio',
        subject: 'viewer-1',
        roles: ['viewer'],
      });

      const response = await createTenant(postRequest(createBody()));

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('still refuses an OPERATOR who smuggled a token through the query string', async () => {
      global.fetch = neverCalled();

      const response = await listTenants(
        new NextRequest('https://hub.localtest.me/web-api/platform/tenants?access_token=x'),
      );

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('create a customer', () => {
    it('posts the create through the API gateway with the operator session', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ tenantId: TENANT_ID, operationId: 'op-1', state: 'PENDING' }, 202),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await createTenant(postRequest(createBody()));

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(String(url)).toBe('https://api-gateway-core:3443/api/platform/tenants');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Bearer session-token');
      expect(JSON.parse(init.body)).toEqual(createBody());
      expect(response.status).toBe(202);
      await expect(response.json()).resolves.toEqual({
        tenantId: TENANT_ID,
        operationId: 'op-1',
        state: 'PENDING',
      });
    });

    it('answers 404 to a customer-realm session without calling upstream', async () => {
      global.fetch = neverCalled();
      (requireRequestAuth as jest.Mock).mockResolvedValue({
        accessToken: 'session-token',
        tenant: 'kgf-studio',
        subject: 'viewer-1',
        roles: ['viewer'],
      });

      const response = await createTenant(postRequest(createBody()));

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('answers 404 to everyone when no operator realm is configured', async () => {
      delete process.env.PLATFORM_OPERATOR_REALM;
      global.fetch = neverCalled();

      const response = await createTenant(postRequest(createBody()));

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('refuses a cross-site create before anything reaches the gateway', async () => {
      global.fetch = neverCalled();
      const request = new NextRequest('https://hub.localtest.me/web-api/platform/tenants', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'hub.localtest.me',
          origin: 'https://evil.example',
        },
        body: JSON.stringify(createBody()),
      });

      const response = await createTenant(request);

      expect(response.status).toBe(403);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('refuses a body that names the acting operator, never silently drops it', async () => {
      global.fetch = neverCalled();

      const response = await createTenant(postRequest(createBody({ actorId: 'operator-7' })));

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('refuses a create with no first administrator, which would strand the customer', async () => {
      global.fetch = neverCalled();
      const withoutAdmin: Record<string, unknown> = createBody();
      delete withoutAdmin.adminEmail;

      const response = await createTenant(postRequest(withoutAdmin));

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('relays the operator refusal as 403, because that operator already knows the console exists', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream(
            { detail: 'missing platform.tenants.create' },
            403,
            'application/problem+json',
          ),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await createTenant(postRequest(createBody()));

      expect(response.status).toBe(403);
      const body = await response.text();
      expect(body).not.toContain('platform.tenants.create');
    });

    it('relays the owner refusal an operator can act on, with its reason', async () => {
      for (const [status, detail] of [
        [400, "plan 'gold' is not defined in this deployment's plan catalogue"],
        [409, 'slug kgf-studio is already taken'],
      ] as const) {
        global.fetch = jest
          .fn()
          .mockResolvedValue(
            jsonUpstream({ detail }, status, 'application/problem+json'),
          ) as jest.MockedFunction<typeof fetch>;

        const response = await createTenant(postRequest(createBody()));

        expect(`${status}:${response.status}`).toBe(`${status}:${status}`);
        await expect(response.json()).resolves.toEqual({ detail });
      }
    });

    it('reports anything else as a failed write, never as a created customer', async () => {
      const failures: Array<[string, Response | Error]> = [
        ['network error', new Error('ECONNREFUSED')],
        ['gateway 500', jsonUpstream({ detail: 'boom' }, 500)],
        ['gateway 503', jsonUpstream({ detail: 'tenancy is unreachable' }, 503)],
        ['sign-in page instead of the API', new Response('<html>login</html>', { status: 202 })],
        ['unparseable body', new Response('not json', { status: 202 })],
        [
          '200 instead of the contract 202',
          jsonUpstream({ tenantId: TENANT_ID, operationId: 'op-1', state: 'PENDING' }),
        ],
        ['202 with no operation id', jsonUpstream({ tenantId: TENANT_ID, state: 'PENDING' }, 202)],
        [
          'upstream 404, which means the route is not deployed',
          jsonUpstream({ detail: 'no' }, 404),
        ],
      ];

      for (const [label, outcome] of failures) {
        global.fetch = jest
          .fn()
          .mockImplementation(() =>
            outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
          ) as jest.MockedFunction<typeof fetch>;

        const response = await createTenant(postRequest(createBody()));

        expect(`${label}:${response.status}`).toBe(`${label}:502`);
      }
    });

    it('never lets a 5xx detail about our own internals reach the browser', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ detail: 'ECONNREFUSED mongo-tenancy:27017' }, 500),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await createTenant(postRequest(createBody()));

      expect(await response.text()).not.toContain('mongo-tenancy');
    });
  });

  describe('approve a customer', () => {
    it('approves through the API gateway and answers the narrowed row', async () => {
      global.fetch = jest.fn().mockResolvedValue(
        jsonUpstream(
          tenantRow({
            createdBy: 'operator-7',
            approvedBy: 'operator-1',
            supportAccessPolicy: 'none',
            retentionPolicy: 'standard',
          }),
        ),
      ) as jest.MockedFunction<typeof fetch>;

      const response = await approveTenant(
        postRequest({}, `tenants/${TENANT_ID}/approve`),
        approveContext(),
      );

      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(String(url)).toBe(
        `https://api-gateway-core:3443/api/platform/tenants/${TENANT_ID}/approve`,
      );
      expect(init.method).toBe('POST');
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).not.toContain('operator-7');
      expect(body).not.toContain('retentionPolicy');
      expect(JSON.parse(body)).toEqual(tenantRow());
    });

    it('refuses a tenant id that is not a tenant id, before spending a round trip', async () => {
      global.fetch = neverCalled();

      for (const id of ['../../secrets', 'KGF-STUDIO', '', 'not-a-uuid']) {
        const response = await approveTenant(
          postRequest({}, 'tenants/x/approve'),
          approveContext(id),
        );
        expect(`${id}:${response.status}`).toBe(`${id}:400`);
      }
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('answers 404 to a customer-realm session without calling upstream', async () => {
      global.fetch = neverCalled();
      (requireRequestAuth as jest.Mock).mockResolvedValue({
        accessToken: 'session-token',
        tenant: 'kgf-studio',
        subject: 'viewer-1',
        roles: ['viewer'],
      });

      const response = await approveTenant(
        postRequest({}, `tenants/${TENANT_ID}/approve`),
        approveContext(),
      );

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('tells the operator the list is stale rather than hiding the console from them', async () => {
      // 404 on this area means "no such console for you". A tenant that has gone since the list
      // was read is a conflict with what the operator is looking at, not a vanished console.
      global.fetch = jest
        .fn()
        .mockResolvedValue(
          jsonUpstream({ detail: 'tenant not found' }, 404, 'application/problem+json'),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await approveTenant(
        postRequest({}, `tenants/${TENANT_ID}/approve`),
        approveContext(),
      );

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toEqual({ detail: 'tenant not found' });
    });

    it('relays an approval that is not legal from this state, with the reason', async () => {
      global.fetch = jest.fn().mockResolvedValue(
        jsonUpstream(
          {
            detail:
              'tenant cannot be approved from ACTIVE; approval is only legal in PENDING_APPROVAL',
          },
          409,
          'application/problem+json',
        ),
      ) as jest.MockedFunction<typeof fetch>;

      const response = await approveTenant(
        postRequest({}, `tenants/${TENANT_ID}/approve`),
        approveContext(),
      );

      expect(response.status).toBe(409);
      expect(await response.text()).toContain('PENDING_APPROVAL');
    });

    it('reports an approval that did not name an approver as a failed write', async () => {
      // The gateway asserts `approvedBy`; if it ever stops, an unapproved tenant must not arrive
      // here looking approved.
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream({ id: TENANT_ID })) as jest.MockedFunction<typeof fetch>;

      const response = await approveTenant(
        postRequest({}, `tenants/${TENANT_ID}/approve`),
        approveContext(),
      );

      expect(response.status).toBe(502);
    });
  });

  describe('read one provisioning operation', () => {
    const operationBody = (overrides: Record<string, unknown> = {}) => ({
      operationId: 'op-1',
      state: 'WAITING_CONFIGURATION',
      currentStep: 'reserve-placement',
      stepResults: [
        { step: 'validate-intent', state: 'SUCCEEDED', startedAt: '2026-08-13T00:00:00.000Z' },
        {
          step: 'reserve-placement',
          state: 'RUNNING',
          startedAt: '2026-08-13T00:00:01.000Z',
          detailSafe: 'this deployment has no cell identifier configured',
        },
      ],
      ...overrides,
    });

    it('reads the operation through the API gateway', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(jsonUpstream(operationBody())) as jest.MockedFunction<typeof fetch>;

      const response = await readOperation(operationRequest(), operationContext());

      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(String(url)).toBe('https://api-gateway-core:3443/api/platform/operations/op-1');
      expect(init.method).toBe('GET');
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.state).toBe('WAITING_CONFIGURATION');
      expect(body.stepResults[1].detailSafe).toBe(
        'this deployment has no cell identifier configured',
      );
    });

    it('strips the fields the console has no business relaying', async () => {
      global.fetch = jest.fn().mockResolvedValue(
        jsonUpstream(
          operationBody({
            actorId: 'operator-7',
            idempotencyKey: 'key-1',
            traceId: 'trace-1',
            evidenceRefs: ['gs://bucket/object'],
          }),
        ),
      ) as jest.MockedFunction<typeof fetch>;

      const response = await readOperation(operationRequest(), operationContext());
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).not.toContain('operator-7');
      expect(body).not.toContain('key-1');
      expect(body).not.toContain('trace-1');
      expect(body).not.toContain('gs://bucket');
    });

    it('answers 404 to a customer-realm session without calling upstream', async () => {
      global.fetch = neverCalled();
      (requireRequestAuth as jest.Mock).mockResolvedValue({
        accessToken: 'session-token',
        tenant: 'kgf-studio',
        subject: 'viewer-1',
        roles: ['viewer'],
      });

      const response = await readOperation(operationRequest(), operationContext());

      expect(response.status).toBe(404);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('refuses a token smuggled through the query string', async () => {
      global.fetch = neverCalled();

      const response = await readOperation(
        new NextRequest('https://hub.localtest.me/web-api/platform/operations/op-1?access_token=x'),
        operationContext(),
      );

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('reports a failed read as a failure, never as an operation with no timeline', async () => {
      const failures: Array<[string, Response | Error]> = [
        ['network error', new Error('ECONNREFUSED')],
        ['gateway 500', jsonUpstream({ detail: 'boom' }, 500)],
        ['unparseable body', new Response('not json', { status: 200 })],
        ['202 accepted', jsonUpstream(operationBody(), 202)],
        ['no step timeline', jsonUpstream({ operationId: 'op-1', state: 'RUNNING' })],
      ];

      for (const [label, outcome] of failures) {
        global.fetch = jest
          .fn()
          .mockImplementation(() =>
            outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
          ) as jest.MockedFunction<typeof fetch>;

        const response = await readOperation(operationRequest(), operationContext());

        expect(`${label}:${response.status}`).toBe(`${label}:502`);
      }
    });
  });
});
