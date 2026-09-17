jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { GET } from './tenants/route';

const OPERATOR_REALM = 'veyviz-product';

const tenantRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'tnt-kgf',
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  lifecycleState: 'ACTIVE',
  planId: 'premium-shared',
  planRevision: 3,
  entitlementRevision: 3,
  dataRegion: 'asia-south1',
  isolationTier: 'shared',
  cellId: 'cell-asia-south1-a',
  desiredConfigurationRevision: 7,
  observedConfigurationRevision: 7,
  ...overrides,
});

const jsonUpstream = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const request = () => new NextRequest('https://hub.localtest.me/web-api/platform/tenants');

describe('platform tenant inventory BFF route', () => {
  const originalFetch = global.fetch;
  const originalRealm = process.env.PLATFORM_OPERATOR_REALM;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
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

  it('reads the inventory through the API gateway with the operator session', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(jsonUpstream({ items: [tenantRow()] })) as jest.MockedFunction<
      typeof fetch
    >;

    const response = await GET(request());

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(String(url)).toBe('https://api-gateway-core:3443/api/platform/tenants');
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBe('Bearer session-token');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ items: [tenantRow()] });
  });

  it('answers 404 to a customer-realm session without calling upstream', async () => {
    global.fetch = jest.fn() as jest.MockedFunction<typeof fetch>;
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'session-token',
      tenant: 'kgf-studio',
      subject: 'viewer-1',
      roles: ['viewer'],
    });

    const response = await GET(request());

    expect(response.status).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('answers 404 to everyone when no operator realm is configured', async () => {
    delete process.env.PLATFORM_OPERATOR_REALM;
    global.fetch = jest.fn() as jest.MockedFunction<typeof fetch>;

    const response = await GET(request());

    expect(response.status).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('relays an operator refusal as 403, because that operator already knows the console exists', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        jsonUpstream({ error: 'missing platform.tenants.view' }, 403),
      ) as jest.MockedFunction<typeof fetch>;

    const response = await GET(request());

    expect(response.status).toBe(403);
  });

  it('strips fields the operator inventory may not carry', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      jsonUpstream({
        items: [
          tenantRow({
            contactEmail: 'owner@kgf.example',
            alerts: [{ id: 'alert-1', plate: 'KA01AB1234' }],
            createdBy: 'operator-7',
          }),
        ],
      }),
    ) as jest.MockedFunction<typeof fetch>;

    const response = await GET(request());
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).not.toContain('owner@kgf.example');
    expect(body).not.toContain('KA01AB1234');
    expect(body).not.toContain('operator-7');
    expect(JSON.parse(body)).toEqual({ items: [tenantRow()] });
  });

  it('reports a failed read as a failure, never as an empty inventory', async () => {
    const failures: Array<[string, Response | Error]> = [
      ['network error', new Error('ECONNREFUSED')],
      ['gateway 500', jsonUpstream({ error: 'boom' }, 500)],
      [
        'sign-in page instead of the API',
        new Response('<html>login</html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ],
      ['unparseable body', new Response('not json', { status: 200 })],
      ['body that does not match the contract', jsonUpstream({ tenants: [] })],
      ['row missing a contract field', jsonUpstream({ items: [{ slug: 'kgf-studio' }] })],
      // 2xx that is not 200. `upstream.ok` accepted both, so an inventory the gateway had not
      // finished assembling arrived on screen as "no tenants on this cell".
      ['202 accepted, empty items', jsonUpstream({ items: [] }, 202)],
      ['206 partial content, empty items', jsonUpstream({ items: [] }, 206)],
      ['202 accepted, with rows', jsonUpstream({ items: [tenantRow()] }, 202)],
      ['204 no content', new Response(null, { status: 204 })],
    ];

    for (const [label, outcome] of failures) {
      global.fetch = jest
        .fn()
        .mockImplementation(() =>
          outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
        ) as jest.MockedFunction<typeof fetch>;

      const response = await GET(request());

      expect(`${label}:${response.status}`).toBe(`${label}:502`);
      await expect(response.json()).resolves.toEqual({
        error: 'Upstream platform inventory request failed',
      });
    }
  });

  it('refuses a token smuggled through the query string', async () => {
    global.fetch = jest.fn() as jest.MockedFunction<typeof fetch>;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/platform/tenants?access_token=leak'),
    );

    expect(response.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
