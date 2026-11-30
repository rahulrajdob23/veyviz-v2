jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/request-guards', () => ({
  guardMutationRequest: jest.fn(),
  hasForbiddenQueryParams: jest.fn().mockReturnValue(false),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveAlertsApiBase: jest.fn().mockReturnValue('https://alerts-gateway.example'),
  resolveCoreApiBase: jest.fn().mockReturnValue('https://core-gateway.example'),
  resolveTopologyApiBase: jest.fn().mockReturnValue('https://topology.example'),
}));

import { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { GET, POST, PUT } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';

describe('web-api catch-all routing', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
    });
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('routes /web-api/alerts requests to the alerts upstream and preserves passthrough behavior', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response('alerts-ok', {
        status: 202,
        headers: {
          'content-type': 'application/json',
          location: '/alerts/next',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/alerts/taxonomy?tenant=tenant-a', {
        headers: {
          'accept-language': 'fr',
        },
      }),
      { params: Promise.resolve({ path: ['alerts', 'taxonomy'] }) },
    );

    expect(requireRequestAuth).toHaveBeenCalledWith(expect.any(NextRequest));
    const [alertsUrl, alertsOptions] = fetchMock.mock.calls[0] ?? [];
    expect(alertsUrl).toBe('https://alerts-gateway.example/api/alerts/taxonomy?tenant=tenant-a');
    expect(alertsOptions).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
    });
    expect((alertsOptions?.headers as Headers).get('authorization')).toBe('Bearer access-token');
    expect((alertsOptions?.headers as Headers).get('Accept-Language')).not.toBeNull();
    expect((alertsOptions?.headers as Headers).get('x-request-id')).toBeTruthy();
    expect(response.status).toBe(202);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.get('location')).toBe('/alerts/next');
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(await response.text()).toBe('alerts-ok');
  });

  it('forwards browser cancellation to the SD viewing lease request', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('{}'));
    const browser = new AbortController();
    const request = new NextRequest('https://hub.localtest.me/web-api/live/sd-demand-leases', {
      method: 'POST',
      body: '{}',
      signal: browser.signal,
    });

    await POST(request, { params: Promise.resolve({ path: ['live', 'sd-demand-leases'] }) });

    expect(global.fetch).toHaveBeenCalledWith(
      'https://core-gateway.example/api/live/sd-demand-leases',
      expect.objectContaining({ signal: request.signal }),
    );
    browser.abort();
    expect(request.signal.aborted).toBe(true);
  });

  it('keeps non-alert paths on the core upstream', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(new Response('core-ok', { status: 200 })) as jest.MockedFunction<
      typeof fetch
    >;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/reports/summary', {
        headers: {
          'accept-language': 'en',
        },
      }),
      { params: Promise.resolve({ path: ['reports', 'summary'] }) },
    );

    const [coreUrl, coreOptions] = fetchMock.mock.calls[0] ?? [];
    expect(coreUrl).toBe('https://core-gateway.example/api/reports/summary');
    expect(coreOptions).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
    });
    expect((coreOptions?.headers as Headers).get('authorization')).toBe('Bearer access-token');
    expect((coreOptions?.headers as Headers).get('Accept-Language')).not.toBeNull();
    expect((coreOptions?.headers as Headers).get('x-request-id')).toBeTruthy();
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(await response.text()).toBe('core-ok');
  });

  it.each([
    ['recording-catalog'],
    ['recording-catalog', 'coverage'],
    ['recording-catalog', 'alerts', 'event-1'],
    ['recording-catalog', 'recordings', 'recording-1', 'events'],
  ].map(path => [path]))('routes catalog metadata path %j to the authenticated core owner facade', async (path: string[]) => {
    const fetchMock = jest.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    global.fetch = fetchMock;
    const response = await GET(
      new NextRequest(`https://hub.localtest.me/web-api/${path.join('/')}?from=0&to=42`),
      { params: Promise.resolve({ path }) },
    );
    const [url, options] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`https://core-gateway.example/api/${path.join('/')}?from=0&to=42`);
    expect((options.headers as Headers).get('authorization')).toBe('Bearer access-token');
    expect(options).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'manual' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('routes site people-count setup reads and saves to the topology service', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(
        new Response('{"data":{"status":"configured"}}', { status: 200 }),
      ) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    await GET(new NextRequest('https://hub.localtest.me/web-api/sites/site-a/operator-facts'), {
      params: Promise.resolve({ path: ['sites', 'site-a', 'operator-facts'] }),
    });
    await PUT(
      new NextRequest('https://hub.localtest.me/web-api/sites/site-a/operator-facts', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedConfigurationRevision: 0 }),
      }),
      { params: Promise.resolve({ path: ['sites', 'site-a', 'operator-facts'] }) },
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://topology.example/api/sites/site-a/operator-facts',
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://topology.example/api/sites/site-a/operator-facts',
    );
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'PUT' });
    expect((fetchMock.mock.calls[1]?.[1]?.headers as Headers).get('content-type')).toBe(
      'application/json',
    );
  });

  it('routes recording media proxy requests to the core upstream and preserves streaming headers', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response('media-bytes', {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-length': '11',
          'content-range': 'bytes 0-10/42',
          'accept-ranges': 'bytes',
          'content-disposition': 'inline; filename="recording.mp4"',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/media/recordings/recording-1/clip', {
        headers: {
          range: 'bytes=0-10',
        },
      }),
      { params: Promise.resolve({ path: ['media', 'recordings', 'recording-1', 'clip'] }) },
    );

    const [mediaUrl, mediaOptions] = fetchMock.mock.calls[0] ?? [];
    expect(mediaUrl).toBe('https://core-gateway.example/api/media/recordings/recording-1/clip');
    expect((mediaOptions?.headers as Headers).get('range')).toBe('bytes=0-10');
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-length')).toBe('11');
    expect(response.headers.get('content-range')).toBe('bytes 0-10/42');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('content-disposition')).toBe('inline; filename="recording.mp4"');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe('media-bytes');
  });

  it('routes alert media proxy requests to the alerts upstream', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(new Response('alert-image', { status: 200 })) as jest.MockedFunction<
      typeof fetch
    >;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/media/alerts/alert-1/snapshot'),
      { params: Promise.resolve({ path: ['media', 'alerts', 'alert-1', 'snapshot'] }) },
    );

    const [mediaUrl] = fetchMock.mock.calls[0] ?? [];
    expect(mediaUrl).toBe('https://alerts-gateway.example/api/media/alerts/alert-1/snapshot');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('alert-image');
  });

  it('blocks legacy recording signed-read URL requests without forwarding upstream', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'recording-1',
          signedUrl:
            'https://storage.googleapis.com/veyviz-private-media/tenant-a/cam-1/recording.mp4?X-Goog-Signature=secret',
          signedUrlExp: 1780000000,
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    ) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/recordings/recording-1/signed-url'),
      { params: Promise.resolve({ path: ['recordings', 'recording-1', 'signed-url'] }) },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(410);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const payload = await response.json();
    expect(payload).toEqual({
      error: 'RECORDING_SIGNED_READ_URL_DISABLED',
      mediaProxyPath: '/web-api/media/recordings/recording-1/clip',
    });
    expect(JSON.stringify(payload)).not.toContain('storage.googleapis.com');
    expect(JSON.stringify(payload)).not.toContain('signedUrl');
  });

  it('preserves forwarded client headers for upstream gateway rate limiting and audit', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(new Response('core-ok', { status: 200 })) as jest.MockedFunction<
      typeof fetch
    >;
    global.fetch = fetchMock;

    await GET(
      new NextRequest('https://hub.localtest.me/web-api/dashboard/snapshot', {
        headers: {
          'x-forwarded-for': '198.51.100.10, 203.0.113.20',
          'x-forwarded-host': 'hub.veyviz.com',
          'x-forwarded-proto': 'https',
        },
      }),
      { params: Promise.resolve({ path: ['dashboard', 'snapshot'] }) },
    );

    const [, coreOptions] = fetchMock.mock.calls[0] ?? [];
    const headers = coreOptions?.headers as Headers;
    expect(headers.get('x-forwarded-for')).toBe('198.51.100.10, 203.0.113.20');
    expect(headers.get('x-forwarded-host')).toBe('hub.veyviz.com');
    expect(headers.get('x-forwarded-proto')).toBe('https');
  });

  it('passes LEGAL_ACCEPTANCE_REQUIRED responses through without rewriting them', async () => {
    const payload = {
      code: 'LEGAL_ACCEPTANCE_REQUIRED',
      message: 'You must accept the current legal documents before using Veyviz.',
      redirectTo: '/legal/accept',
    };
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 428,
        headers: {
          'content-type': 'application/json',
        },
      }),
    ) as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/dashboard/snapshot'),
      { params: Promise.resolve({ path: ['dashboard', 'snapshot'] }) },
    );

    expect(response.status).toBe(428);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual(payload);
  });

  it('serves local E2E legal status without forwarding fake bearer tokens upstream', async () => {
    (requireRequestAuth as jest.Mock).mockResolvedValueOnce({
      accessToken: 'local-e2e-access-token-admin',
      authMode: 'local-e2e',
      roles: ['admin'],
      subject: 'e2e-admin',
      tenant: 'demo',
      token: {},
    });
    const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/legal/me', {
        headers: {
          'x-request-id': 'local-e2e-legal-status',
        },
      }),
      { params: Promise.resolve({ path: ['legal', 'me'] }) },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-request-id')).toBe('local-e2e-legal-status');
    await expect(response.json()).resolves.toMatchObject({
      productAccessAllowed: true,
      missingDocuments: [],
      currentRequiredDocuments: [],
    });
  });

  it('serves local E2E effective access without forwarding fake bearer tokens upstream', async () => {
    (requireRequestAuth as jest.Mock).mockResolvedValueOnce({
      accessToken: 'local-e2e-access-token-admin',
      authMode: 'local-e2e',
      roles: ['admin'],
      subject: 'e2e-admin',
      tenant: 'demo',
      token: {},
    });
    const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/iam/me', {
        headers: {
          'x-request-id': 'local-e2e-iam-me',
        },
      }),
      { params: Promise.resolve({ path: ['iam', 'me'] }) },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-request-id')).toBe('local-e2e-iam-me');
    await expect(response.json()).resolves.toMatchObject({
      principalType: 'user',
      principalIds: ['e2e-admin'],
      roles: ['admin'],
      permissions: expect.arrayContaining([
        'iam.permissions.read',
        'topology.service_identity.configure',
      ]),
      scopedPermissions: [],
    });
  });

  it('passes a BFF auth guard 429 response through before upstream forwarding', async () => {
    (requireRequestAuth as jest.Mock).mockResolvedValueOnce(
      NextResponse.json(
        { error: 'Too Many Requests' },
        { status: 429, headers: { 'Retry-After': '19' } },
      ),
    );
    const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
    global.fetch = fetchMock;

    const response = await GET(
      new NextRequest('https://hub.localtest.me/web-api/reports/summary', {
        headers: {
          'x-forwarded-for': '203.0.113.77',
          'user-agent': 'rate-limit-test',
        },
      }),
      { params: Promise.resolve({ path: ['reports', 'summary'] }) },
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('19');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
