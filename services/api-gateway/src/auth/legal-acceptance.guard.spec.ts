import type { ExecutionContext } from '@nestjs/common';
import { LegalAcceptanceGuard } from './legal-acceptance.guard';

function contextFor(req: Record<string, any>): ExecutionContext {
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
