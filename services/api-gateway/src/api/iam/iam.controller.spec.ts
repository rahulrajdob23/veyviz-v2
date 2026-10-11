import 'reflect-metadata';
import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import type { RequestUser } from '../../auth/types';
import { IamController } from './iam.controller';

type ResolverMock = Pick<
  PermissionsResolverService,
  | 'resolvePermissions'
  | 'resolveScopedPermissionsInAnyScope'
  | 'hasAnyScopedPermission'
  | 'recordPolicyDecision'
>;

function requestUser(overrides: Partial<RequestUser>): RequestUser {
  return {
    sub: 'user-1',
    tenantId: 'tenant-a',
    roles: [],
    permissions: [],
    raw: {},
    ...overrides,
  } as RequestUser;
}

function httpContext(user: RequestUser): ExecutionContext {
  const request = {
    user,
    url: '/api/iam/bindings/binding-1',
    method: 'DELETE',
    headers: {},
    params: { bindingId: 'binding-1' },
    query: {},
    body: {},
  };

  return {
    getClass: () => IamController,
    getHandler: () => IamController.prototype.deleteBinding,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

function createPermissionGuard() {
  const resolver: ResolverMock = {
    resolvePermissions: jest.fn().mockResolvedValue([]),
    resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
    hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
    recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
  };
  return {
    guard: new PermissionsGuard(
      new Reflector(),
      resolver as PermissionsResolverService,
    ),
    resolver,
  };
}

describe('IamController binding revoke route', () => {
  const originalAdminBypass = process.env.IAM_ADMIN_PERMISSION_BYPASS;
  const originalAdminBootstrap = process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP;

  beforeEach(() => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'false';
  });

  afterAll(() => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = originalAdminBypass;
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = originalAdminBootstrap;
  });

  it('requires the admin role and iam.bindings.revoke permission', () => {
    const handler = IamController.prototype.deleteBinding;

    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['admin']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
      'iam.bindings.revoke',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).not.toContain(
      'iam.bindings.read',
    );
  });

  it('rejects revoke permission without the admin role', () => {
    const rolesGuard = new RolesGuard(new Reflector());
    const context = httpContext(
      requestUser({
        roles: ['operator'],
        permissions: ['iam.bindings.revoke'],
      }),
    );

    expect(() => rolesGuard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('rejects admin role without revoke permission', async () => {
    const rolesGuard = new RolesGuard(new Reflector());
    const { guard } = createPermissionGuard();
    const context = httpContext(
      requestUser({
        roles: ['admin'],
        permissions: ['iam.bindings.read'],
      }),
    );

    expect(rolesGuard.canActivate(context)).toBe(true);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows admin role with revoke permission', async () => {
    const rolesGuard = new RolesGuard(new Reflector());
    const { guard } = createPermissionGuard();
    const context = httpContext(
      requestUser({
        roles: ['admin'],
        permissions: ['iam.bindings.revoke'],
      }),
    );

    expect(rolesGuard.canActivate(context)).toBe(true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});

describe('IamController current access', () => {
  it('exposes granted site-scoped LPR decisions without granting global or foreign access', async () => {
    const permission = 'lpr.visits.annotate';
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn().mockImplementation(
        async (tenantId: string, _type: string, principalId: string, requested: string[]) =>
          tenantId === 'tenant-a' && principalId === 'operator'
            ? requested.filter((key) => key === permission)
            : [],
      ),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new IamController({} as never, resolver as never);
    for (const [tenantId, principalId, expected] of [
      ['tenant-a', 'operator', [permission]],
      ['tenant-a', 'viewer', []],
      ['tenant-b', 'operator', []],
    ] as const) {
      const result = await controller.currentAccess(tenantId, {
        headers: {},
        user: requestUser({ sub: principalId, tenantId, principalIds: [principalId] }),
      } as never);
      expect(result.permissions).toEqual([]);
      expect(result.scopedPermissions).toEqual(expected);
    }
  });

  it('exposes site-scoped Analytics inventory reads only when IAM grants them, without promoting them to global access', async () => {
    const reads = ['camera.registry.read', 'topology.agents.read'];
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn().mockImplementation(
        async (tenantId: string, _type: string, _id: string, requested: string[]) =>
          tenantId === 'tenant-a' ? requested.filter((key) => reads.includes(key)) : [],
      ),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new IamController({} as never, resolver as never);
    const request = {
      headers: {},
      user: requestUser({ principalType: 'user', principalIds: ['user-1'] }),
    } as never;

    const allowed = await controller.currentAccess('tenant-a', request);
    expect(allowed.permissions).toEqual([]);
    expect(allowed.scopedPermissions).toEqual(reads);
    expect(allowed.scopedPermissions).not.toContain('camera.streams.read');
    expect(allowed.scopedPermissions).not.toContain('camera.registry.write');

    const denied = await controller.currentAccess('tenant-b', request);
    expect(denied.permissions).toEqual([]);
    expect(denied.scopedPermissions).toEqual([]);
  });

  it('reports the enabled dashboard statistics site separately from permissions', async () => {
    const previousEnabled = process.env.DASHBOARD_STATS_STREAM_ENABLED;
    const previousScope = process.env.DASHBOARD_STATS_TRIAL_SCOPE;
    process.env.DASHBOARD_STATS_STREAM_ENABLED = '1';
    process.env.DASHBOARD_STATS_TRIAL_SCOPE = 'demo:site-a';
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };

    try {
      const controller = new IamController({} as never, resolver as never);
      const result = await controller.currentAccess('demo', {
        id: 'req-1',
        headers: {},
        user: requestUser({
          sub: 'user-1',
          principalType: 'user',
          principalIds: ['user-1'],
        }),
      } as never);

      expect(result.permissions).toEqual([]);
      expect(result.runtimeCapabilities).toEqual({
        dashboardStatsSiteId: 'site-a',
      });
    } finally {
      if (previousEnabled === undefined)
        delete process.env.DASHBOARD_STATS_STREAM_ENABLED;
      else process.env.DASHBOARD_STATS_STREAM_ENABLED = previousEnabled;
      if (previousScope === undefined)
        delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      else process.env.DASHBOARD_STATS_TRIAL_SCOPE = previousScope;
    }
  });

  it('includes Operations Ledger permissions in scoped access checks for navigation', async () => {
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest
        .fn()
        .mockResolvedValue(['operations.ledger.read']),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new IamController({} as never, resolver as never);

    const result = await controller.currentAccess('demo', {
      id: 'req-1',
      headers: {},
      user: requestUser({
        sub: 'user-1',
        principalType: 'user',
        principalIds: ['user-1'],
      }),
    } as never);

    expect(resolver.resolveScopedPermissionsInAnyScope).toHaveBeenCalledWith(
      'demo',
      'user',
      'user-1',
      expect.arrayContaining([
        'operations.ledger.read',
        'operations.rules.read',
        'operations.context.read',
        'operations.camera_capability.read',
        'operations.reports.run',
      ]),
      undefined,
      'req-1',
    );
    expect(result.scopedPermissions).toEqual(['operations.ledger.read']);
  });

  it('rejects an unauthenticated request instead of returning an empty access document', async () => {
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn(),
      resolveScopedPermissionsInAnyScope: jest.fn(),
      hasAnyScopedPermission: jest.fn(),
      recordPolicyDecision: jest.fn(),
    };
    const controller = new IamController({} as never, resolver as never);

    // An empty-but-valid document is read downstream as "allowed nothing" and
    // silently hides every screen, which is why this must be an auth failure.
    await expect(
      controller.currentAccess('demo', {
        id: 'req-2',
        headers: {},
      } as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(resolver.resolvePermissions).not.toHaveBeenCalled();
  });
});

describe('IamController scoped UI permission summary', () => {
  it.each([
    ['topology.sites.read', 'topology.sites.write'],
    ['topology.ai_rule_criteria.read', 'topology.ai_rule_criteria.write'],
    ['lpr.policies.read', 'lpr.policies.write', 'lpr.purposes.read', 'lpr.purposes.write',
      'lpr.settings.configure', 'lpr.authorities.notify'],
    ['report.jobs.execute', 'report.summary.read', 'report.template_data.read', 'report.uploads.write'],
  ])('exposes only real scoped grants for %p without promoting them to global access', async (...grants: string[]) => {
    const resolveScopedPermissionsInAnyScope = jest.fn(async (
      _tenant: string, _type: string, _principal: string, keys: string[],
    ) => keys.filter(key => grants.includes(key)));
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope,
    };
    const controller = new IamController({} as never, resolver as never);
    const result = await controller.currentAccess('tenant-a', {
      id: 'scoped-ui-audit', user: requestUser({ sub: 'site-reader' }), headers: {},
    } as never);
    expect(resolveScopedPermissionsInAnyScope).toHaveBeenCalledWith(
      'tenant-a', 'user', 'site-reader', expect.arrayContaining(grants), undefined, 'scoped-ui-audit',
    );
    expect(result.scopedPermissions).toEqual([...grants].sort((a, b) => a.localeCompare(b)));
    expect(result.permissions).toEqual([]);
    expect(result.roles).toEqual([]);
  });

  it('does not advertise lookup candidates to a principal with no native grants', async () => {
    const controller = new IamController({} as never, {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
    } as never);
    const result = await controller.currentAccess('tenant-a', {
      user: requestUser({ sub: 'ungranted' }), headers: {},
    } as never);
    expect(result.permissions).toEqual([]);
    expect(result.scopedPermissions).toEqual([]);
  });
});

describe('IamController account session logout', () => {
  it('creates a sid/jti revocation when the current user logs out all sessions', async () => {
    const iamService = {
      logoutOwnSessions: jest.fn().mockResolvedValue({ success: true }),
      createRevocation: jest.fn().mockResolvedValue({ revoked: true }),
    };
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new IamController(
      iamService as never,
      resolver as never,
    );

    const result = await controller.logoutOwnSessions(
      'tenant-a',
      {
        user: requestUser({
          sub: 'user-1',
          sid: 'sid-1',
          jti: 'jti-1',
        }),
      } as never,
      { mode: 'all' },
    );

    expect(iamService.logoutOwnSessions).toHaveBeenCalledWith(
      'tenant-a',
      'user-1',
      'all',
      undefined,
    );
    expect(iamService.createRevocation).toHaveBeenCalledWith(
      'tenant-a',
      {
        sid: 'sid-1',
        jti: 'jti-1',
        reason: 'account_session_logout',
      },
      'user-1',
    );
    expect(result).toEqual({
      success: true,
      revocation: { revoked: true },
    });
  });
});
