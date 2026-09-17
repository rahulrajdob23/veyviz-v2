import type { ExecutionContext } from '@nestjs/common';
import { LegalAcceptanceGuard } from './legal-acceptance.guard';

function contextFor(req: Record<string, any>): ExecutionContext {
  // Express always populates `req.path` (`parseurl(req).pathname`), so a fixture carrying only
  // `url` is a shape the wire never produces. Derived here, once, so these cases exercise the
  // guard the way a real request reaches it.
  if (typeof req.path !== 'string') {
    req.path = new URL(req.url ?? '/', 'http://localhost').pathname;
  }
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as ExecutionContext;
}

describe('LegalAcceptanceGuard', () => {
  const legalService = {
    hasAcceptedAllRequiredDocuments: jest.fn(),
  };

  beforeEach(() => {
    legalService.hasAcceptedAllRequiredDocuments.mockReset();
  });

  it('allows legal, health, current session, and machine-principal requests before acceptance', async () => {
    const guard = new LegalAcceptanceGuard(legalService as any);
    const baseUser = {
      sub: 'user-1',
      principalType: 'user',
      tenantId: 'demo',
      roles: ['viewer'],
      permissions: [],
      raw: {},
    };

    await expect(
      guard.canActivate(
        contextFor({ method: 'GET', url: '/api/legal/me', user: baseUser }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/legal/public/current?locale=en',
          user: baseUser,
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor({ method: 'GET', url: '/api/healthz', user: undefined }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor({
          method: 'POST',
          url: '/api/iam/account/sessions/logout',
          user: baseUser,
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        contextFor({
          method: 'POST',
          url: '/api/lpr/recognitions',
          user: { ...baseUser, principalType: 'client' },
        }),
      ),
    ).resolves.toBe(true);
    expect(legalService.hasAcceptedAllRequiredDocuments).not.toHaveBeenCalled();
  });

  it('blocks a protected product API before acceptance with a redirect payload', async () => {
    legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
    const guard = new LegalAcceptanceGuard(legalService as any);

    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/dashboard/snapshot',
          id: 'req-1',
          user: {
            sub: 'user-1',
            principalType: 'user',
            tenantId: 'demo',
            roles: ['viewer'],
            permissions: [],
            raw: {},
          },
        }),
      ),
    ).rejects.toMatchObject({
      status: 428,
      response: {
        code: 'LEGAL_ACCEPTANCE_REQUIRED',
        redirectTo: '/legal/accept',
      },
    });
  });

  it('keeps legal admin and broader IAM APIs out of the pre-acceptance allowlist', async () => {
    legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
    const guard = new LegalAcceptanceGuard(legalService as any);
    const user = {
      sub: 'admin-1',
      principalType: 'user',
      tenantId: 'demo',
      roles: ['admin'],
      permissions: ['legal.acceptances.read', 'iam.permissions.read'],
      raw: {},
    };

    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/legal/admin/acceptances',
          user,
        }),
      ),
    ).rejects.toMatchObject({
      status: 428,
      response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
    });
    await expect(
      guard.canActivate(
        contextFor({ method: 'GET', url: '/api/iam/permissions', user }),
      ),
    ).rejects.toMatchObject({
      status: 428,
      response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
    });
    expect(legalService.hasAcceptedAllRequiredDocuments).toHaveBeenCalledTimes(
      2,
    );
  });

  it('allows only the exact mobile auth endpoints before legal acceptance', async () => {
    legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
    const guard = new LegalAcceptanceGuard(legalService as any);
    const user = {
      sub: 'user-1',
      principalType: 'user',
      tenantId: 'demo',
      roles: ['viewer'],
      permissions: [],
      raw: {},
    };

    for (const url of [
      '/api/mobile/v1/auth/config?tenantId=demo',
      '/api/mobile/v1/auth/login',
      '/api/mobile/v1/auth/refresh',
      '/api/mobile/v1/auth/logout',
    ]) {
      await expect(
        guard.canActivate(contextFor({ method: 'POST', url, user })),
      ).resolves.toBe(true);
    }

    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/mobile/v1/auth/future-endpoint',
          user,
        }),
      ),
    ).rejects.toMatchObject({
      status: 428,
      response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
    });
  });

  it('treats authenticated principals without an explicit type as human users', async () => {
    legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
    const guard = new LegalAcceptanceGuard(legalService as any);

    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/dashboard/snapshot',
          user: {
            sub: 'user-1',
            tenantId: 'demo',
            roles: ['viewer'],
            permissions: [],
            raw: {},
          },
        }),
      ),
    ).rejects.toMatchObject({
      status: 428,
      response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
    });
  });

  describe('platform operator realm exemption', () => {
    const OPERATOR_REALM = 'veyviz-operators';
    const originalRealm = process.env.PLATFORM_OPERATOR_REALM;

    afterEach(() => {
      if (originalRealm === undefined) {
        delete process.env.PLATFORM_OPERATOR_REALM;
      } else {
        process.env.PLATFORM_OPERATOR_REALM = originalRealm;
      }
    });

    const operator = (tenantId: string) => ({
      sub: 'operator-1',
      principalType: 'user' as const,
      tenantId,
      roles: ['admin'],
      permissions: ['platform.tenants.view'],
      raw: {},
    });

    it('exempts the configured platform operator realm from the customer legal gate', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
      const guard = new LegalAcceptanceGuard(legalService as any);

      await expect(
        guard.canActivate(
          contextFor({
            method: 'GET',
            url: '/api/platform/tenants',
            user: operator(OPERATOR_REALM),
          }),
        ),
      ).resolves.toBe(true);
      // Not merely "not refused": the acceptance record must never be CONSULTED for staff, because
      // a staff account has no customer terms to have accepted and a lookup that answered `true`
      // would mean somebody had written one.
      expect(
        legalService.hasAcceptedAllRequiredDocuments,
      ).not.toHaveBeenCalled();
    });

    it('gates a customer realm on the same route the operator realm is exempted on', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
      const guard = new LegalAcceptanceGuard(legalService as any);

      await expect(
        guard.canActivate(
          contextFor({
            method: 'GET',
            url: '/api/platform/tenants',
            user: operator('demo'),
          }),
        ),
      ).rejects.toMatchObject({
        status: 428,
        response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
      });
      expect(
        legalService.hasAcceptedAllRequiredDocuments,
      ).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['unset', undefined],
      ['empty', ''],
      ['whitespace', '   '],
    ])(
      'grants no exemption at all when the operator realm is %s',
      async (_label, value) => {
        if (value === undefined) {
          delete process.env.PLATFORM_OPERATOR_REALM;
        } else {
          process.env.PLATFORM_OPERATOR_REALM = value;
        }
        legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
        const guard = new LegalAcceptanceGuard(legalService as any);

        await expect(
          guard.canActivate(
            contextFor({
              method: 'GET',
              url: '/api/platform/tenants',
              user: operator(OPERATOR_REALM),
            }),
          ),
        ).rejects.toMatchObject({
          status: 428,
          response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
        });
        expect(
          legalService.hasAcceptedAllRequiredDocuments,
        ).toHaveBeenCalledTimes(1);
      },
    );

    it('matches the configured realm exactly, without case folding', async () => {
      // NOT cosmetic, and not merely mirroring `PlatformRealmGuard`. `isSafeRealmName` admits mixed
      // case, so a CUSTOMER realm may legally be called `Veyviz-Operators` on a cell configured
      // `veyviz-operators`. It verifies, it passes the inverse fence (exact `!==`, so no 403), and
      // it lands here. Fold the comparison and every user in that customer tenant is exempt from the
      // compliance gate across the whole customer API surface — with no console access to make the
      // anomaly visible. Both directions, because folding is symmetric.
      legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
      const guard = new LegalAcceptanceGuard(legalService as any);

      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      await expect(
        guard.canActivate(
          contextFor({
            method: 'GET',
            url: '/api/dashboard/snapshot',
            user: operator('Veyviz-Operators'),
          }),
        ),
      ).rejects.toMatchObject({
        status: 428,
        response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
      });

      process.env.PLATFORM_OPERATOR_REALM = 'Veyviz-Operators';
      await expect(
        guard.canActivate(
          contextFor({
            method: 'GET',
            url: '/api/dashboard/snapshot',
            user: operator(OPERATOR_REALM),
          }),
        ),
      ).rejects.toMatchObject({
        status: 428,
        response: { code: 'LEGAL_ACCEPTANCE_REQUIRED' },
      });

      expect(
        legalService.hasAcceptedAllRequiredDocuments,
      ).toHaveBeenCalledTimes(2);
    });

    it('reads the operator realm through the shared trimming reader, not process.env', async () => {
      // This used to call `readPlatformOperatorRealm()` directly and compare it to a literal, which
      // asserts a fact about the READER — it stayed green even if the guard stopped using it. Driven
      // through the guard instead: only a guard that goes via the trimming reader can match a padded
      // configuration against the realm a verified token actually carries.
      process.env.PLATFORM_OPERATOR_REALM = `  ${OPERATOR_REALM}  `;
      legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(false);
      const guard = new LegalAcceptanceGuard(legalService as any);

      await expect(
        guard.canActivate(
          contextFor({
            method: 'GET',
            url: '/api/platform/tenants',
            user: operator(OPERATOR_REALM),
          }),
        ),
      ).resolves.toBe(true);
      expect(
        legalService.hasAcceptedAllRequiredDocuments,
      ).not.toHaveBeenCalled();
    });
  });

  it('allows protected product APIs after acceptance', async () => {
    legalService.hasAcceptedAllRequiredDocuments.mockResolvedValue(true);
    const guard = new LegalAcceptanceGuard(legalService as any);

    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/dashboard/snapshot',
          user: {
            sub: 'user-1',
            principalType: 'user',
            tenantId: 'demo',
            roles: ['viewer'],
            permissions: [],
            raw: {},
          },
        }),
      ),
    ).resolves.toBe(true);
  });
});
