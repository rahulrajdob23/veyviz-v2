import {
  ExecutionContext,
  ForbiddenException,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { RequestUser } from '../../auth/types';
import {
  PlatformRealmGuard,
  isPlatformRoutePath,
  readPlatformOperatorRealm,
} from './platform-realm.guard';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

const OPERATOR_REALM = 'veyviz-staging';

/**
 * `path` is Express's parsed pathname — the only field the guard is allowed to classify on. The
 * absolute-form bypass exists precisely because `originalUrl` and `url` can disagree with it, so
 * these fakes carry it explicitly and `platform-realm.absolute-form.spec.ts` drives the real
 * Express parser over a raw socket to prove the fake matches reality.
 */
function context(
  path: unknown,
  user?: Partial<RequestUser>,
  method = 'GET',
): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({ path, method, user }),
    }),
  } as unknown as ExecutionContext;
}

describe('PlatformRealmGuard', () => {
  const guard = new PlatformRealmGuard();

  // THE INVERSE FENCE, and it was missing. `verifiableRealms()` in OidcGuard admits the operator
  // realm for EVERY bearer request, not only platform ones, so an operator token authenticated
  // against ordinary customer-facing controllers too — and some authenticated routes carry no role
  // or permission fence at all (`legal.controller.ts` `@Get('current')`). This guard already knows
  // both the path and the realm, so the refusal belongs here rather than in a second place.
  //
  // An operator is not a customer: they have no cameras, no alerts and no site. Every non-platform
  // route is therefore refused for them, rather than each controller being asked to remember.
  describe('an operator token is confined to the platform surface', () => {
    const operator = { tenantId: OPERATOR_REALM } as Partial<RequestUser>;

    beforeEach(() => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    });

    it('refuses an operator on non-platform routes, including unfenced ones', () => {
      // `/api/legal/current` is the measured example: authenticated, and carrying no role or
      // permission decorator, so nothing else in the chain would have stopped an operator.
      for (const path of [
        '/api/legal/current',
        '/api/cameras',
        '/api/alerts',
        '/api/recordings/exports',
        '/api/iam/bindings',
        '/api/platformish',
        '/api/platform-not-really/tenants',
      ]) {
        expect(() => guard.canActivate(context(path, operator))).toThrow(
          ForbiddenException,
        );
      }
    });

    it('still admits the operator on the platform surface', () => {
      for (const path of [
        '/api/platform',
        '/api/platform/tenants',
        '/api/platform/operations',
      ]) {
        expect(guard.canActivate(context(path, operator))).toBe(true);
      }
    });

    it('leaves customer traffic completely alone', () => {
      // The fence must not become a rule about everybody. A customer admin on a customer route is
      // the overwhelmingly common case and this guard must not touch it.
      const customer = { tenantId: 'kgf-studio' } as Partial<RequestUser>;
      for (const path of [
        '/api/legal/current',
        '/api/cameras',
        '/api/alerts',
      ]) {
        expect(guard.canActivate(context(path, customer))).toBe(true);
      }
      // Nor an unauthenticated or non-user principal: a device or service client has no tenantId
      // equal to the operator realm, and refusing it here would be a new outage, not a fix.
      expect(guard.canActivate(context('/api/cameras', undefined))).toBe(true);
      expect(
        guard.canActivate(context('/api/cameras', {} as Partial<RequestUser>)),
      ).toBe(true);
    });

    it('does not fence when no operator realm is configured', () => {
      delete process.env.PLATFORM_OPERATOR_REALM;
      // With the console off nobody is an operator, so this rule has no subject. The platform
      // surface is still refused outright by the check below it, which is the fail-closed half.
      expect(guard.canActivate(context('/api/cameras', operator))).toBe(true);
    });

    it('lets CORS preflight through, which carries no credential to judge', () => {
      expect(
        guard.canActivate(context('/api/cameras', operator, 'OPTIONS')),
      ).toBe(true);
    });
  });
  const original = process.env.PLATFORM_OPERATOR_REALM;

  beforeEach(() => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
  });

  afterAll(() => {
    if (original === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = original;
  });

  it('admits only the realm deployment configured as the operator realm', () => {
    expect(
      guard.canActivate(
        context('/api/platform/tenants', { tenantId: OPERATOR_REALM }),
      ),
    ).toBe(true);
  });

  it('refuses any other realm, even one that genuinely holds platform.tenants.view', () => {
    // The attack the guard exists for: the permission catalog is global, so a customer admin can
    // bind the key locally, and a `permissions` token claim is trusted with no IAM lookup. Neither
    // changes which realm issued the token, and OidcGuard has already pinned tenantId to that.
    expect(() =>
      guard.canActivate(
        context('/api/platform/tenants', {
          tenantId: 'kgf-studio',
          permissions: ['platform.tenants.view'],
          roles: ['admin'],
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it("refuses the governance tenant string itself — 'platform' is an RPC scope, not a realm", () => {
    // Guards against the regression this finding was raised for, in the opposite direction: the
    // fan-out scope must never be accepted as a sign-in realm.
    expect(() =>
      guard.canActivate(
        context('/api/platform/tenants', { tenantId: 'platform' }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('refuses everyone when PLATFORM_OPERATOR_REALM is unset or blank', () => {
    for (const unset of [undefined, '', '   ']) {
      if (unset === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
      else process.env.PLATFORM_OPERATOR_REALM = unset;

      // Including the realm that would otherwise be correct: no config means no console.
      expect(() =>
        guard.canActivate(
          context('/api/platform/tenants', { tenantId: OPERATOR_REALM }),
        ),
      ).toThrow(ForbiddenException);
    }
  });

  it('reads the realm at request time, so a re-pointed cell takes effect', () => {
    process.env.PLATFORM_OPERATOR_REALM = 'veyviz-product';

    expect(() =>
      guard.canActivate(
        context('/api/platform/tenants', { tenantId: OPERATOR_REALM }),
      ),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(
        context('/api/platform/tenants', { tenantId: 'veyviz-product' }),
      ),
    ).toBe(true);
  });

  it('matches the configured realm exactly, without case folding', () => {
    // Keycloak realm names are case-sensitive, so `Veyviz-Staging` is a different realm.
    expect(() =>
      guard.canActivate(
        context('/api/platform/tenants', { tenantId: 'Veyviz-Staging' }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('fails closed for an unauthenticated request', () => {
    expect(() => guard.canActivate(context('/api/platform/tenants'))).toThrow(
      ForbiddenException,
    );
    expect(() =>
      guard.canActivate(context('/api/platform/tenants', { tenantId: '' })),
    ).toThrow(ForbiddenException);
  });

  it('covers the whole area, including routes that do not exist yet and uppercase URLs', () => {
    for (const url of [
      '/api/platform',
      '/api/platform/tenants',
      '/api/platform/tenants/abc',
      '/api/platform/operations',
      '/api/platform/tenants?page=2',
      // Passed verbatim, NOT pre-lowercased: Express matches routes case-insensitively, so an
      // uppercase request reaches the guard as typed. Lowercasing the fixture here instead of
      // letting the guard do it made deleting the production `.toLowerCase()` invisible.
      '/API/PLATFORM/TENANTS',
      '/Api/Platform/Tenants?page=2',
    ]) {
      expect(() =>
        guard.canActivate(context(url, { tenantId: 'kgf-studio' })),
      ).toThrow(ForbiddenException);
    }
  });

  it('does not over-capture a path that merely starts with the same letters', () => {
    for (const url of [
      '/api/platformx',
      '/api/platformx?x=1',
      '/api/platform-admin',
      '/api/platforms/tenants',
      '/api/alerts',
      '/api/health',
      '/api/topology/cameras',
    ]) {
      expect(guard.canActivate(context(url, { tenantId: 'kgf-studio' }))).toBe(
        true,
      );
    }
  });

  it('fails closed when the path cannot be determined', () => {
    // "I could not classify this request" must never resolve to "let it through" — that is the
    // shape the absolute-form bypass took. Every one of these refuses, including for a caller who
    // would otherwise be admitted.
    for (const unusable of [undefined, null, 123, {}, ['/api/platform']]) {
      expect(() =>
        guard.canActivate(context(unusable, { tenantId: OPERATOR_REALM })),
      ).toThrow(ForbiddenException);
    }
  });

  it('classifies on the parsed path, never on an absolute-form originalUrl', () => {
    // The fake mirrors what Express actually produces for
    // `GET http://host/api/platform/tenants HTTP/1.1`, measured in the raw-socket spec: the
    // pathname is routed, while originalUrl and url keep the whole URI.
    const absoluteForm = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({
          path: '/api/platform/tenants',
          originalUrl: 'http://127.0.0.1:8080/api/platform/tenants',
          url: 'http://127.0.0.1:8080/api/platform/tenants',
          method: 'GET',
          user: { tenantId: 'kgf-studio' },
        }),
      }),
    } as unknown as ExecutionContext;

    expect(() => guard.canActivate(absoluteForm)).toThrow(ForbiddenException);
  });

  it('ignores non-HTTP execution contexts rather than refusing them', () => {
    // A ws or rpc context has no URL path, so a rule about URL paths does not apply to it.
    // Refusing there would break a future non-HTTP handler for no security gain.
    const wsContext = {
      getType: () => 'ws',
      switchToHttp: () => ({ getRequest: () => ({}) }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(wsContext)).toBe(true);
  });

  it('leaves case normalisation to the guard — the matcher is lowercase-only', () => {
    // This is what makes the uppercase case above a real regression test rather than a tautology:
    // the matcher does NOT match uppercase, so the only reason `/API/PLATFORM/TENANTS` is refused
    // is the guard's own `.toLowerCase()`. Delete that and the uppercase assertion goes red.
    expect(isPlatformRoutePath('/api/platform')).toBe(true);
    expect(isPlatformRoutePath('/api/platform/tenants')).toBe(true);
    expect(isPlatformRoutePath('/API/PLATFORM/TENANTS')).toBe(false);
    expect(isPlatformRoutePath('/Api/Platform/Tenants')).toBe(false);
    expect(isPlatformRoutePath('/api/platformx')).toBe(false);
  });

  it('lets CORS preflight through, which carries no session', () => {
    expect(
      guard.canActivate(context('/api/platform/tenants', undefined, 'OPTIONS')),
    ).toBe(true);
  });

  it('trims the configured realm but treats blank as unset', () => {
    expect(
      readPlatformOperatorRealm({ PLATFORM_OPERATOR_REALM: '  a  ' }),
    ).toBe('a');
    expect(
      readPlatformOperatorRealm({ PLATFORM_OPERATOR_REALM: '   ' }),
    ).toBeUndefined();
    expect(readPlatformOperatorRealm({})).toBeUndefined();
  });
});

describe('PlatformRealmGuard end to end', () => {
  const service = { listTenants: jest.fn() };
  const original = process.env.PLATFORM_OPERATOR_REALM;
  let app: INestApplication;
  let currentUser: Partial<RequestUser> | undefined;

  beforeEach(async () => {
    jest.clearAllMocks();
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    const moduleRef = await Test.createTestingModule({
      controllers: [PlatformTenantsController],
      providers: [
        { provide: PlatformTenantsService, useValue: service },
        { provide: APP_GUARD, useClass: PlatformRealmGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    // Stands in for OidcGuard, which has already verified the token and pinned tenantId to the
    // issuer realm by the time this guard runs.
    app.use(
      (
        req: { user?: Partial<RequestUser> },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = currentUser;
        next();
      },
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(() => {
    if (original === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = original;
  });

  it('answers 403 and never invokes the fan-out for a non-operator realm', async () => {
    currentUser = {
      tenantId: 'kgf-studio',
      permissions: ['platform.tenants.view'],
      roles: ['admin'],
    };

    await request(app.getHttpServer()).get('/api/platform/tenants').expect(403);

    // The point of the assertion: refusal happens before anything reaches services/tenancy, so a
    // customer realm never even causes a platform-scope RPC to be attempted.
    expect(service.listTenants).not.toHaveBeenCalled();
  });

  it('answers 403 and never invokes the fan-out when the realm is unconfigured', async () => {
    delete process.env.PLATFORM_OPERATOR_REALM;
    currentUser = { tenantId: OPERATOR_REALM, permissions: [], roles: [] };

    await request(app.getHttpServer()).get('/api/platform/tenants').expect(403);

    expect(service.listTenants).not.toHaveBeenCalled();
  });

  it('lets the configured operator realm through to the fan-out', async () => {
    currentUser = { tenantId: OPERATOR_REALM, permissions: [], roles: [] };
    service.listTenants.mockResolvedValue({ items: [] });

    await request(app.getHttpServer())
      .get('/api/platform/tenants')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({ items: [] });
      });

    expect(service.listTenants).toHaveBeenCalledTimes(1);
  });
});
