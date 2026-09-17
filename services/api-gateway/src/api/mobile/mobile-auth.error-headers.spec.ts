import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { tenantState, type TenantStateVerdict } from '../../auth/tenant-state';
import { ProblemDetailsFilter } from '../../common/problem.filter';
import type { AppI18nService } from '../../i18n/app-i18n.service';
import { MobileAuthController } from './mobile-auth.controller';
import { MobileAuthService } from './mobile-auth.service';

/**
 * THE ORACLE THAT SURVIVED BEING CLOSED AT STATUS AND BODY, AND THE REASON IT SURVIVED.
 *
 * The refusal for a realm in the deletion chain and the refusal for a realm this cell has never
 * heard of are the same status and the same body. They were NOT the same response, because they are
 * thrown from opposite sides of one line in Nest's router: `router-execution-context` runs guards ->
 * setStatus -> setHeaders -> handler. `MobileAvailabilityGuard` refuses an unknown realm BEFORE
 * `@Header` is applied; `MobileAuthService` refuses the deletion chain AFTER. So one 404 carried
 * `Cache-Control: public, max-age=60` and the other carried nothing — one bit, one request, no
 * credential, and the closure that moved the refusal from the guard into the service is what
 * created it.
 *
 * DRIVEN THROUGH A REAL NEST APP AND ASSERTED ON THE RENDERED RESPONSE. Asserting the thrown
 * exception is exactly how this got through the first time: the exception objects were already
 * identical. Only the wire disagreed, so only the wire can settle it.
 */
describe('mobile auth doors emit one response, headers included', () => {
  const UNKNOWN_REALM = 'nosuch';
  const CATALOG_REALM = 'manga';
  const originalEnv = process.env;

  const stopAt = (state: string): TenantStateVerdict => ({
    decision: 'stop',
    lifecycleState: state as TenantStateVerdict['lifecycleState'],
    reason: state,
  });

  let app: INestApplication;
  let verdict: jest.SpyInstance;

  beforeEach(async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      MOBILE_API_V1_ENABLED: 'true',
      // Neither realm under test is named by the deploy, so the guard's admission is the catalog's
      // and both requests reach the same wall. `kgf` is here only to satisfy the discovery guard.
      MOBILE_API_V1_ALLOWED_TENANTS: 'kgf',
      KEYCLOAK_ALLOWED_TENANTS: 'kgf',
      KEYCLOAK_PUBLIC_BASE_URL: 'https://hub.veyviz.com/keycloak',
      MOBILE_OIDC_TOKEN_BASE_URL: 'https://id.veyviz.com/keycloak',
      MOBILE_OIDC_CLIENT_ID: 'hub-mobile',
      MOBILE_OIDC_REDIRECT_URIS: 'veyviz://auth/callback',
    };
    verdict = jest.spyOn(tenantState, 'verdictFor');
    // The catalog names the customer under test and does NOT name the unknown one — which is the
    // whole difference the caller is trying to measure.
    jest.spyOn(tenantState, 'catalogRealms').mockResolvedValue([CATALOG_REALM]);
    global.fetch = jest.fn() as unknown as typeof fetch;

    const moduleRef = await Test.createTestingModule({
      controllers: [MobileAuthController],
      providers: [
        {
          provide: MobileAuthService,
          // The REAL service. A stub would throw from the wrong side of `setHeaders` and the whole
          // measurement would be of the fixture. Its two collaborators are never reached on any
          // path here — every request is refused before a token is requested.
          useValue: new MobileAuthService({} as never, {} as never),
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    // The filter under test, wired the way `main.ts` wires it.
    app.useGlobalFilters(
      new ProblemDetailsFilter({
        localeFromRequest: () => 'en',
        t: (key: string) => key,
        formatZodIssues: () => [],
        translateMessage: (message: unknown) =>
          typeof message === 'string' ? message : undefined,
        formatValidationErrors: () => [],
      } as unknown as AppI18nService),
    );
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  const refreshBody = (tenantId: string) => ({
    tenantId,
    refreshToken: 'refresh-token-value',
    sessionId: 'session-1',
    deviceId: 'device-identifier-1234',
  });

  /**
   * `instance` is the request URL echoed back, so it carries the realm the CALLER already typed.
   * Dropped before comparing: keeping it would make the two bodies differ on the caller's own input
   * and prove nothing, and pinning it would forbid a field that discloses nothing.
   */
  const disclosure = (body: Record<string, unknown>) => {
    const { instance: _instance, ...rest } = body;
    return rest;
  };

  it.each(['DELETION_REQUESTED', 'FROZEN', 'PURGE_APPROVED', 'DELETED'])(
    '%s is indistinguishable from an unknown realm on GET config, header included',
    async (state) => {
      // The guard path — refused before `@Header('Cache-Control', 'public, max-age=60')` runs.
      verdict.mockResolvedValue(stopAt(state));
      const unknown = await request(app.getHttpServer()).get(
        `/api/mobile/v1/auth/config?tenantId=${UNKNOWN_REALM}`,
      );
      // The service path — refused after that same decorator has already been applied.
      const deleting = await request(app.getHttpServer()).get(
        `/api/mobile/v1/auth/config?tenantId=${CATALOG_REALM}`,
      );

      expect(unknown.status).toBe(404);
      expect(deleting.status).toBe(404);
      expect(disclosure(deleting.body)).toEqual(disclosure(unknown.body));
      // The bit that leaked. `public, max-age=60` here meant "this realm exists and is being
      // erased"; absent meant "never heard of it".
      expect(deleting.headers['cache-control']).toBe('no-store');
      expect(deleting.headers['cache-control']).toBe(
        unknown.headers['cache-control'],
      );
    },
  );

  it('is indistinguishable on the POST token door too', async () => {
    verdict.mockResolvedValue(stopAt('DELETION_REQUESTED'));

    const unknown = await request(app.getHttpServer())
      .post('/api/mobile/v1/auth/refresh')
      .send(refreshBody(UNKNOWN_REALM));
    const deleting = await request(app.getHttpServer())
      .post('/api/mobile/v1/auth/refresh')
      .send(refreshBody(CATALOG_REALM));

    expect(unknown.status).toBe(404);
    expect(deleting.status).toBe(404);
    expect(disclosure(deleting.body)).toEqual(disclosure(unknown.body));
    // The POST doors declare `no-store`, so this pair differed as no-store vs ABSENT rather than as
    // two values — still one bit, and still readable without a credential.
    expect(deleting.headers['cache-control']).toBe('no-store');
    expect(deleting.headers['cache-control']).toBe(
      unknown.headers['cache-control'],
    );
    // Refused before a token request could be built for a customer being erased.
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('leaves the suspension pair saying exactly what it said before', async () => {
    // The whole point of the exception: a suspended customer's app must still be able to draw its
    // sign-in screen and then be told, in words it can branch on, why sign-in fails.
    for (const state of ['SUSPENDING', 'SUSPENDED']) {
      verdict.mockResolvedValue(stopAt(state));

      const config = await request(app.getHttpServer()).get(
        `/api/mobile/v1/auth/config?tenantId=${CATALOG_REALM}`,
      );
      expect(config.status).toBe(200);
      expect(config.body.data).toMatchObject({ tenantId: CATALOG_REALM });
      // A SERVED response keeps its own caching policy — the normalisation is on errors only.
      expect(config.headers['cache-control']).toBe('public, max-age=60');

      const refresh = await request(app.getHttpServer())
        .post('/api/mobile/v1/auth/refresh')
        .send(refreshBody(CATALOG_REALM));
      expect(refresh.status).toBe(403);
      expect(refresh.body).toMatchObject({ code: 'tenant_suspended' });
    }
  });

  it('serves an active catalog customer, so the 404s above are not a broken app', async () => {
    // The control. Without it every assertion here is satisfied by a cell that refuses everything.
    verdict.mockResolvedValue({
      decision: 'serve',
      lifecycleState: 'ACTIVE',
      reason: 'ACTIVE',
    });

    const config = await request(app.getHttpServer()).get(
      `/api/mobile/v1/auth/config?tenantId=${CATALOG_REALM}`,
    );

    expect(config.status).toBe(200);
    expect(config.headers['cache-control']).toBe('public, max-age=60');
  });
});
