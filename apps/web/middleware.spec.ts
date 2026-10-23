jest.mock('@/lib/auth/nextauth-token', () => ({
  readNextAuthToken: jest.fn(),
}));

import { AsyncLocalStorage } from 'node:async_hooks';
// Next's edge sandbox supplies this global before its modules load.
Object.assign(globalThis, { AsyncLocalStorage });

import { NextRequest } from 'next/server';
import { middleware } from './middleware';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { execFileSync } from 'node:child_process';

/**
 * A middleware loaded against a chosen NEXT_PUBLIC_ALLOW_REGISTRATION, with its own token mock.
 *
 * The flag is a module-level const, so the value at IMPORT is the only one that counts and the
 * top-level import above can never see the other configuration. Each isolated registry gets a fresh
 * `jest.mock` instance, so the mock has to come back from the same registry as the middleware.
 */
async function loadMiddleware(allowRegistration: boolean): Promise<{
  middleware: typeof middleware;
  readToken: jest.Mock;
}> {
  process.env.NEXT_PUBLIC_ALLOW_REGISTRATION = allowRegistration ? 'true' : 'false';
  jest.resetModules();
  return {
    middleware: (await import('./middleware')).middleware,
    readToken: (await import('@/lib/auth/nextauth-token'))
      .readNextAuthToken as unknown as jest.Mock,
  };
}

describe('web middleware', () => {
  beforeEach(() => {
    process.env.KEYCLOAK_REALM = 'demo';
    delete process.env.TENANT_DEFAULT_LOCALE;
    delete process.env.NEXT_PUBLIC_TENANT_DEFAULT_LOCALE;
    delete process.env.NEXT_PUBLIC_ALLOW_REGISTRATION;
    delete process.env.PLATFORM_OPERATOR_REALM;
    jest.resetAllMocks();
  });

  it('refuses declared oversized Web API uploads before auth or body consumption', async () => {
    const request = new NextRequest('https://app.example.test/web-api/watchlist', {
      method: 'POST', headers: { 'content-length': String(20 * 1024 * 1024 + 1) },
      body: '{}',
    });
    const response = await middleware(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({ error: 'REQUEST_BODY_TOO_LARGE' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(request.bodyUsed).toBe(false);
    expect(readNextAuthToken).not.toHaveBeenCalled();
  });

  it.each([undefined, '1'])(
    'counts streamed bytes when Content-Length is %s and cancels oversized bodies',
    async (declaredLength) => {
      const cancel = jest.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(20 * 1024 * 1024));
          controller.enqueue(new Uint8Array(1));
        },
        cancel,
      });
      const response = await middleware(new NextRequest(
        'https://app.example.test/web-api/topology/cameras/owned/calibration-frame/image',
        { method: 'POST', body, headers: declaredLength ? { 'content-length': declaredLength } : {} },
      ));
      expect(response.status).toBe(413);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(readNextAuthToken).not.toHaveBeenCalled();
    },
  );

  it('admits exactly 20 MiB without bypassing the existing session checks', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue({ tenant: 'demo', sessionHandle: 'owned-body-limit-session' });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(20 * 1024 * 1024));
        controller.close();
      },
    });
    const response = await middleware(new NextRequest(
      'https://app.example.test/web-api/watchlist', { method: 'POST', body },
    ));
    expect(readNextAuthToken).toHaveBeenCalledTimes(1);
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('lets machine live client routes reach their bearer-auth handlers', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/web-api/live/client/credentials'),
    );

    expect(readNextAuthToken).not.toHaveBeenCalled();
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('lets service-client admin routes reach the BFF without redirecting to login', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/web-api/service-clients/bootstrap-token'),
    );

    expect(readNextAuthToken).not.toHaveBeenCalled();
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('still redirects browser routes without a session to login', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const localeRedirect = await middleware(
      new NextRequest('https://app.example.test/live', {
        headers: {
          'accept-language': 'ar-SA,ar;q=0.9,en;q=0.8',
        },
      }),
    );

    expect(localeRedirect.status).toBe(307);
    expect(localeRedirect.headers.get('location')).toBe('https://app.example.test/en/live');

    const response = await middleware(new NextRequest('https://app.example.test/en/live'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/en/login?callbackUrl=%2Fen%2Flive');
    expect(new URL(response.headers.get('location') ?? '').searchParams.get('tenant')).toBeNull();
  });

  it('does not let a stale tenant cookie bypass workspace discovery', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/en/live', {
        headers: {
          cookie: 'vv_tenant=veyviz-prod-b',
        },
      }),
    );

    const redirect = new URL(response.headers.get('location') ?? '');
    expect(redirect.pathname).toBe('/en/login');
    expect(redirect.searchParams.get('tenant')).toBeNull();
    expect(response.cookies.get('vv_tenant')?.value).toBe('');
  });

  it.each([null, { tenant: 'demo', sessionHandle: 'expired-artifact-session', error: 'expired' }])(
    'preserves the artifact API callback during Arabic sign-in for token %p',
    async (token) => {
      (readNextAuthToken as jest.Mock).mockResolvedValue(token);
      const path = '/web-api/reports/owned-frozen-report/artifact?download=1';
      const response = await middleware(
        new NextRequest(`https://app.example.test${path}`, {
          headers: { cookie: 'NEXT_LOCALE=ar' },
        }),
      );
      const redirect = new URL(response.headers.get('location') ?? '');
      expect(response.status).toBe(307);
      expect(redirect.pathname).toBe('/ar/login');
      expect(redirect.searchParams.get('callbackUrl')).toBe(path);
      expect(response.headers.get('x-middleware-next')).toBeNull();
      if (token) expect(redirect.searchParams.get('error')).toBe('SessionError');
    },
  );

  it('carries the edge tenant header into the first login redirect', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/en/live', {
        headers: {
          'x-veyviz-tenant': 'veyviz-prod',
        },
      }),
    );

    const redirect = new URL(response.headers.get('location') ?? '');
    expect(redirect.pathname).toBe('/en/login');
    expect(redirect.searchParams.get('tenant')).toBe('veyviz-prod');
  });

  it('keeps English as the default route locale without an explicit user choice', async () => {
    process.env.TENANT_DEFAULT_LOCALE = 'ar';
    process.env.NEXT_PUBLIC_TENANT_DEFAULT_LOCALE = 'ar';
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/alerts', {
        headers: {
          'accept-language': 'ar-SA,ar;q=0.9,en;q=0.8',
        },
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://app.example.test/en/alerts');
  });

  it('publishes public legal document pages but keeps legal acceptance authenticated', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const localeRedirect = await middleware(
      new NextRequest('https://app.example.test/legal/docs?document=terms_and_conditions'),
    );

    expect(localeRedirect.status).toBe(307);
    expect(localeRedirect.headers.get('location')).toBe(
      'https://app.example.test/en/legal/docs?document=terms_and_conditions',
    );

    const publicDocs = await middleware(
      new NextRequest('https://app.example.test/en/legal/docs?document=terms_and_conditions'),
    );

    expect(publicDocs.headers.get('x-middleware-next')).toBe('1');

    const publicDocsApi = await middleware(
      new NextRequest('https://app.example.test/api/legal/public/current?locale=en'),
    );

    expect(publicDocsApi.headers.get('x-middleware-next')).toBe('1');

    const acceptance = await middleware(
      new NextRequest('https://app.example.test/en/legal/accept'),
    );

    expect(acceptance.status).toBe(307);
    expect(acceptance.headers.get('location')).toContain(
      '/en/login?callbackUrl=%2Fen%2Flegal%2Faccept',
    );
  });

  it('keeps a signed-in visitor off /register, with registration enabled or disabled', async () => {
    // BILL-001. `/register` renders chrome-free and `register-client.tsx` calls signIn(kc_action:
    // register) from a mount effect, so the browser leaves for Keycloak on arrival. The shell's
    // pay-only redirect cannot beat that: on a cold load `useSession()` is still 'loading', so both
    // `isAuthenticated` and `payOnly` are false and the chrome-free branch renders the screen. This
    // is the only layer that has the answer before anything renders, and the test is behavioural
    // rather than a source assertion for the same reason.
    //
    // BOTH configurations, because the guard's PLACEMENT is the half a single run cannot see:
    // ALLOW_REGISTRATION is read once at module load, and with it on `/register` is public and the
    // public branch RETURNS. A guard below that branch still passes every assertion here with
    // registration off — the escape reopens only in the configuration where signup exists at all.
    for (const allowRegistration of [false, true]) {
      const { middleware: subject, readToken } = await loadMiddleware(allowRegistration);
      const label = `allowRegistration=${allowRegistration}`;

      readToken.mockResolvedValue({ sessionHandle: 'session-handle-1', tenant: 'demo' });

      const localized = await subject(
        new NextRequest('https://app.example.test/en/register?tenant=demo'),
      );

      expect(`${label}:${localized.headers.get('location')}`).toBe(
        `${label}:https://app.example.test/en`,
      );

      // The unlocalized cold-load shape, which is what a link in an email carries.
      const unlocalized = await subject(
        new NextRequest('https://app.example.test/register?tenant=demo'),
      );

      expect(`${label}:${unlocalized.headers.get('location')}`).toBe(
        `${label}:https://app.example.test/en`,
      );

      // NEGATIVE CONTROL: a new signup has no session and must still reach signup. Without it this
      // test passes just as well with `/register` closed to everyone, which is not the fix.
      readToken.mockResolvedValue(null);

      const anonymous = await subject(
        new NextRequest('https://app.example.test/en/register?tenant=demo'),
      );

      expect(`${label}:${anonymous.headers.get('location') ?? 'continue'}`).toBe(
        allowRegistration
          ? `${label}:continue`
          : `${label}:https://app.example.test/en/login?callbackUrl=%2Fen%2Fregister%3Ftenant%3Ddemo`,
      );
    }
  });
});

describe('middleware redirects through the installed Next adapter', () => {
  const origin = 'http://127.0.0.1:54275';
  const environment = { ...process.env };
  let adapter: typeof import('next/dist/server/web/adapter').adapter;
  let skipNormalization: string;

  beforeAll(() => {
    adapter = require('next/dist/server/web/adapter').adapter;
    skipNormalization = execFileSync(process.execPath, [
      '-e', "import('./next.config.mjs').then(({default: config}) => process.stdout.write(String(config.skipMiddlewareUrlNormalize === true)))",
    ], { cwd: __dirname, encoding: 'utf8' }).trim();
  });

  beforeEach(() => {
    if (skipNormalization === 'true') process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE = 'true';
    else delete process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE;
    process.env.NEXTAUTH_URL = origin;
    delete process.env.PLATFORM_OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue({ tenant: 'demo', sessionHandle: 'session-1' });
  });

  afterAll(() => {
    for (const key of ['__NEXT_NO_MIDDLEWARE_URL_NORMALIZE', 'NEXTAUTH_URL', 'PLATFORM_OPERATOR_REALM']) {
      if (environment[key] === undefined) delete process.env[key];
      else process.env[key] = environment[key];
    }
  });

  const answer = async (path: string, headers: Record<string, string> = {}) => (
    await adapter({
      page: '/middleware', handler: middleware,
      request: {
        url: origin + path, method: 'GET', headers: { host: '127.0.0.1:54275', ...headers },
        nextConfig: {}, signal: new AbortController().signal,
      },
    })
  ).response;

  it('enables the supported adapter normalization switch in the actual Next config', () => {
    expect(skipNormalization).toBe('true');
  });

  it('preserves the cookie host and alert query across localization', async () => {
    const response = await answer('/alerts?alertId=retained-match');
    expect(response.headers.get('location')).toBe(origin + '/en/alerts?alertId=retained-match');
    expect((await answer('/en/alerts?alertId=retained-match')).headers.get('x-middleware-next')).toBe('1');

    // Negative control: the native adapter's default changes the cookie host.
    delete process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE;
    expect((await answer('/alerts?alertId=retained-match')).headers.get('location')).toBe(
      'http://localhost:54275/en/alerts?alertId=retained-match',
    );
  });

  it('retains login enforcement and callback queries for anonymous protected pages', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);
    expect((await answer('/alerts?alertId=retained-match')).headers.get('location')).toBe(
      origin + '/en/alerts?alertId=retained-match',
    );
    const response = await answer('/en/alerts?alertId=retained-match');
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin).toBe(origin);
    expect(location.pathname).toBe('/en/login');
    expect(location.searchParams.get('callbackUrl')).toBe('/en/alerts?alertId=retained-match');
    expect((await answer('/en/login')).headers.get('x-middleware-next')).toBe('1');
  });

  it('keeps unsupported raw data paths behind login after localization', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);
    const rawPath = '/_next/data/build/en/alerts.json?alertId=retained-match';
    const localized = new URL((await answer(rawPath)).headers.get('location') ?? '');
    expect(localized.origin).toBe(origin);
    expect(localized.pathname).toBe('/en/_next/data/build/en/alerts.json');
    const protectedResponse = await answer(localized.pathname + localized.search);
    expect(new URL(protectedResponse.headers.get('location') ?? '').pathname).toBe('/en/login');
    expect(protectedResponse.headers.get('x-middleware-next')).toBeNull();
    const dataResponse = await answer(rawPath, { 'x-nextjs-data': '1' });
    expect(dataResponse.headers.get('x-middleware-next')).toBeNull();
    expect(dataResponse.headers.get('x-nextjs-redirect')).toBe(localized.pathname + localized.search);
    (readNextAuthToken as jest.Mock).mockResolvedValue({ tenant: 'demo', sessionHandle: 'session-1' });
    expect((await answer(localized.pathname + localized.search)).headers.get('x-middleware-next')).toBe('1');
  });

  it('refuses query tokens and keeps the configured origin over forwarded hosts', async () => {
    expect((await answer('/alerts?access_token=blocked')).status).toBe(400);
    expect((await answer('/alerts?alertId=retained-match', {
      'x-forwarded-host': 'untrusted.example', 'x-forwarded-proto': 'https',
    })).headers.get('location')).toBe(origin + '/en/alerts?alertId=retained-match');
  });
});

/**
 * THE STAFF CONFINEMENT, DRIVEN THROUGH THE REAL MIDDLEWARE — because the version that was asserted as
 * source text broke the entire operator console and every test stayed green.
 *
 * The lane that added the confinement proved it by reading `middleware.ts` with regular expressions: that
 * `confineOperatorSession(` appears, that its argument is not `resolveTenant`, that the call sits after
 * the session checks. Every one of those fences still matches with the two lines that DO the redirect
 * deleted, and none of them can see that `config.matcher` matches `/web-api` — so the console's own data
 * calls were 307'd to an HTML page, `operator-client.ts` followed the redirect, and every screen reported
 * "could not be reached" without a request ever leaving the browser.
 *
 * These cases call `middleware()` and read what it answers. `PLATFORM_OPERATOR_REALM` is read at CALL
 * time (`platformOperatorRealm` takes `process.env` as a defaulted argument), so no module reload is
 * needed and each case can set it directly.
 */
describe('a staff session is confined to the console, and the console still works', () => {
  const OPERATOR_REALM = 'veyviz-operators';
  const operatorToken = { sessionHandle: 'operator-session-1', tenant: OPERATOR_REALM };
  const customerToken = { sessionHandle: 'customer-session-1', tenant: 'kgf-studio' };

  const answer = async (url: string, init?: ConstructorParameters<typeof NextRequest>[1]) => {
    const response = await middleware(new NextRequest(url, init));
    return {
      status: response.status,
      location: response.headers.get('location'),
      passedThrough: response.headers.get('x-middleware-next') === '1',
    };
  };

  it('sends a staff session asking for a customer PAGE to the console instead', async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue(operatorToken);

    // The owner's own journey: the logo pointed at `/`, the dashboard refused them.
    for (const path of ['/en', '/en/live', '/en/alerts', '/en/recordings']) {
      expect(`${path} -> ${(await answer(`https://app.example.test${path}`)).location}`).toBe(
        `${path} -> https://app.example.test/en/platform`,
      );
    }
  });

  it('LEAVES THE CONSOLE’S OWN API CALLS ALONE — the whole console depends on it', async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue(operatorToken);

    // `/web-api/platform/**` is the console's BFF. Its prefix is not `/platform`, so the console-area
    // predicate answers false for it and a confinement that did not exclude API paths redirected it.
    // A fetch that follows a redirect to HTML learns nothing true, which is why this is not cosmetic:
    // the Customers screen showed no rows and Approve reported an unknown outcome.
    const reads = await answer('https://app.example.test/web-api/platform/tenants');
    expect(`read passedThrough=${reads.passedThrough} location=${reads.location}`).toBe(
      'read passedThrough=true location=null',
    );

    const write = await answer(
      'https://app.example.test/web-api/platform/tenants/9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70/approve',
      { method: 'POST' },
    );
    expect(`write passedThrough=${write.passedThrough} location=${write.location}`).toBe(
      'write passedThrough=true location=null',
    );

    // The other API prefix, for the same reason. `shouldLocalizePath` covers both, and covering both is
    // the point of reusing it rather than adding a `/web-api` carve-out beside the two that exist.
    const api = await answer('https://app.example.test/api/platform/anything');
    expect(`api passedThrough=${api.passedThrough}`).toBe('api passedThrough=true');
  });

  it('leaves a staff session alone anywhere inside the console', async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue(operatorToken);

    for (const path of ['/en/platform', '/en/platform/tenants/abc']) {
      const result = await answer(`https://app.example.test${path}`);
      expect(`${path} passedThrough=${result.passedThrough}`).toBe(`${path} passedThrough=true`);
    }
  });

  it('never redirects a CUSTOMER session, which would be an outage', async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue(customerToken);

    for (const path of ['/en', '/en/live', '/en/alerts']) {
      const result = await answer(`https://app.example.test${path}`);
      expect(`${path} passedThrough=${result.passedThrough}`).toBe(`${path} passedThrough=true`);
    }
  });

  it('does nothing at all when the operator realm is unconfigured', async () => {
    // FAIL-OPEN, PINNED BEHAVIOURALLY. This runs in front of every request in the product, so a cell
    // that has not set the key must lose the redirect rather than strand a customer.
    (readNextAuthToken as jest.Mock).mockResolvedValue(operatorToken);

    for (const configured of [undefined, '', '   ']) {
      if (configured === undefined) {
        delete process.env.PLATFORM_OPERATOR_REALM;
      } else {
        process.env.PLATFORM_OPERATOR_REALM = configured;
      }
      const result = await answer('https://app.example.test/en/live');
      expect(`${JSON.stringify(configured)} passedThrough=${result.passedThrough}`).toBe(
        `${JSON.stringify(configured)} passedThrough=true`,
      );
    }
  });

  it('reads the realm from the SESSION TOKEN, never from a cookie or a header', async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;

    // Both are client-settable. A staff session that could confine itself by clearing one cookie would
    // walk out of its own confinement; a customer whom either could confine would lose the product.
    (readNextAuthToken as jest.Mock).mockResolvedValue(customerToken);
    const spoofedIn = await answer('https://app.example.test/en/live', {
      headers: { cookie: `vv_tenant=${OPERATOR_REALM}`, 'x-veyviz-tenant': OPERATOR_REALM },
    });
    expect(`spoofed-in passedThrough=${spoofedIn.passedThrough}`).toBe(
      'spoofed-in passedThrough=true',
    );

    (readNextAuthToken as jest.Mock).mockResolvedValue(operatorToken);
    const spoofedOut = await answer('https://app.example.test/en/live', {
      headers: { cookie: 'vv_tenant=kgf-studio', 'x-veyviz-tenant': 'kgf-studio' },
    });
    expect(`spoofed-out location=${spoofedOut.location}`).toBe(
      'spoofed-out location=https://app.example.test/en/platform',
    );
  });

  it('sends a staff session with a BROKEN token to sign-in, not to a console it cannot load', async () => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (readNextAuthToken as jest.Mock).mockResolvedValue({
      tenant: OPERATOR_REALM,
      error: 'expired',
    });

    const result = await answer('https://app.example.test/en/live');
    expect(new URL(result.location ?? '').pathname).toBe('/en/login');
    expect(new URL(result.location ?? '').searchParams.get('error')).toBe('SessionError');
  });
});
