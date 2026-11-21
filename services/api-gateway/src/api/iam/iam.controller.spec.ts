import 'reflect-metadata';
import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from '../../auth/tenant-capability-access';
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
import { tenantState } from '../../auth/tenant-state';

beforeEach(() => {
  jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue([]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('authenticated tenant identity', () => {
  function controller() {
    return new IamController({} as never, {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
    } as never);
  }

  it('returns only the selected tenant display name, even for a multi-tenant actor', async () => {
    jest.mocked(tenantState.catalogDiscoveryTenants).mockResolvedValue([
      { realm: 'tenant-a', displayName: 'Customer A' },
      { realm: 'tenant-b', displayName: 'Customer B' },
    ]);
    const result = await controller().currentAccess('tenant-a', {
      headers: {}, user: requestUser({ tenantId: 'tenant-a' }),
    } as never);
    expect(result.tenant).toEqual({ realm: 'tenant-a', displayName: 'Customer A' });
    expect(result.permissions).toEqual([]);
  });

  it('retains the authenticated realm when the catalogue is missing or unavailable', async () => {
    const instance = controller();
    const req = { headers: {}, user: requestUser({ tenantId: 'tenant-a' }) } as never;
    expect((await instance.currentAccess('tenant-a', req)).tenant)
      .toEqual({ realm: 'tenant-a', displayName: 'tenant-a' });
    jest.mocked(tenantState.catalogDiscoveryTenants).mockRejectedValueOnce(new Error('unavailable'));
    expect((await instance.currentAccess('tenant-a', req)).tenant)
      .toEqual({ realm: 'tenant-a', displayName: 'tenant-a' });
  });
});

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
  it('publishes only surviving granular grants and never serializes a reverse alias', async () => {
    jest.mocked(tenantCapabilityAccess.current).mockResolvedValue({
      realm: 'tenant-a',
      moduleRevision: 2,
      capabilities: ['watchlist'],
    });
    const controller = new IamController({} as never, {
      resolvePermissions: jest.fn().mockResolvedValue(['watchlist.people.read', 'analytics.history.read']),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
    } as never);
    const result = await controller.currentAccess('tenant-a', {
      headers: {}, user: requestUser({ tenantId: 'tenant-a' }),
    } as never);
    expect(result.permissions).toEqual(['watchlist.people.read']);
  });

  it('still projects forward from a real authored legacy grant', async () => {
    jest.mocked(tenantCapabilityAccess.current).mockResolvedValue({
      realm: 'tenant-a',
      moduleRevision: 2,
      capabilities: ['watchlist'],
    });
    const controller = new IamController({} as never, {
      resolvePermissions: jest.fn().mockResolvedValue(['watchlist.view']),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
    } as never);
    const result = await controller.currentAccess('tenant-a', {
      headers: {}, user: requestUser({ tenantId: 'tenant-a' }),
    } as never);
    expect(result.permissions).toEqual(['watchlist.matches.read', 'watchlist.people.read', 'watchlist.view']);
  });

  it('hides SD ticket availability without the Live Video capability', async () => {
    jest.mocked(tenantCapabilityAccess.current).mockResolvedValue({
      realm: 'tenant-a',
      moduleRevision: 2,
      capabilities: ['analytics'],
    });
    const resolvePermissions = jest.fn().mockResolvedValue(['ws.tickets.execute']);
    const controller = new IamController({} as never, {
      resolvePermissions,
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue([]),
    } as never);
    const result = await controller.currentAccess('tenant-a', {
      headers: {}, user: requestUser({ tenantId: 'tenant-a' }),
    } as never, { cameraId: 'camera-a' });
    expect(result.runtimeCapabilities.sdTicket).toEqual({ cameraId: 'camera-a', allowed: false });
    expect(resolvePermissions).toHaveBeenCalledTimes(1);
  });

  it('does not restore removed modules or introduce sibling permissions across legacy expansion', async () => {
    jest.mocked(tenantCapabilityAccess.current).mockResolvedValue({
      realm: 'tenant-a',
      moduleRevision: 2,
      capabilities: ['analytics'],
    });
    const controller = new IamController({} as never, {
      resolvePermissions: jest.fn().mockResolvedValue(['analytics.perimeters.read']),
      resolveScopedPermissionsInAnyScope: jest.fn().mockResolvedValue(['lpr.visits.annotate']),
    } as never);
    const result = await controller.currentAccess('tenant-a', {
      headers: {}, user: requestUser({ tenantId: 'tenant-a' }),
    } as never);
    expect(result.permissions).toEqual(['analytics.perimeters.read']);
    expect(result.scopedPermissions).toEqual([]);
  });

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
        dashboardStatsAllAuthorizedSites: false,
      });
      delete process.env.DASHBOARD_STATS_TRIAL_SCOPE;
      const general = await controller.currentAccess('demo', {
        id: 'req-general', headers: {}, user: requestUser({ sub: 'user-1', principalType: 'user', principalIds: ['user-1'] }),
      } as never);
      expect(general.runtimeCapabilities).toEqual({ dashboardStatsSiteId: null, dashboardStatsAllAuthorizedSites: true });
      expect(general.permissions).toEqual([]);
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

  it('exposes camera-scoped Ledger review only in the bound tenant without globalizing it', async () => {
    const resolver: ResolverMock = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      resolveScopedPermissionsInAnyScope: jest.fn(async (tenantId: string, _type: string, principalId: string, requested: string[]) =>
        tenantId === 'tenant-a' && principalId === 'user-a' && requested.includes('operations.events.review')
          ? ['operations.events.review'] : []),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new IamController({} as never, resolver as never);
    const req = { id: 'req-scoped-review', headers: {}, user: requestUser({
      sub: 'user-a', principalType: 'user', principalIds: ['user-a'],
    }) } as never;
    const allowed = await controller.currentAccess('tenant-a', req);
    expect(allowed.permissions).not.toContain('operations.events.review');
    expect(allowed.scopedPermissions).toContain('operations.events.review');
    const foreign = await controller.currentAccess('tenant-b', req);
    expect(foreign.permissions).not.toContain('operations.events.review');
    expect(foreign.scopedPermissions).not.toContain('operations.events.review');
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


describe('IamController exact SD ticket admission', () => {
  const setup = () => {
    const { resolver } = createPermissionGuard();
    return { resolver, controller: new IamController({} as never, resolver as never) };
  };
  const req = (overrides: Partial<RequestUser> = {}) => ({
    id: 'request-sd', headers: {}, ip: '203.0.113.10', user: requestUser(overrides),
  } as never);
  it('keeps global current-access response unchanged without a camera query', async () => {
    const { controller, resolver } = setup();
    const result = await controller.currentAccess('tenant-a', req());
    expect(result.runtimeCapabilities).not.toHaveProperty('sdTicket');
    expect(resolver.resolvePermissions).toHaveBeenCalledTimes(1);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'user', 'user-1', undefined, 'request-sd');
  });
  it.each([
    { permissions: ['ws.tickets.execute'], allowed: true },
    { permissions: ['camera.streams.read'], allowed: false },
  ])('projects global token permission and read-only Viewer admission: %j', async ({ permissions, allowed }) => {
    const { controller } = setup();
    const result = await controller.currentAccess('tenant-a', req({ roles: ['viewer'], permissions }), { cameraId: 'camera-a' });
    expect(result.runtimeCapabilities.sdTicket).toEqual({ cameraId: 'camera-a', allowed });
  });
  it('admits camera-scoped A and denies B without promoting ticket permission to global or flat scope', async () => {
    const { controller, resolver } = setup();
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (_tenant, _type, _principal, context) =>
      context?.cameraId === 'camera-a' ? ['ws.tickets.execute'] : []);
    const a = await controller.currentAccess('tenant-a', req(), { cameraId: 'camera-a' });
    const b = await controller.currentAccess('tenant-a', req(), { cameraId: 'camera-b' });
    expect(a.runtimeCapabilities.sdTicket).toEqual({ cameraId: 'camera-a', allowed: true });
    expect(b.runtimeCapabilities.sdTicket).toEqual({ cameraId: 'camera-b', allowed: false });
    expect(a.permissions).not.toContain('ws.tickets.execute'); expect(a.scopedPermissions).not.toContain('ws.tickets.execute');
  });
  it('resolves each authenticated principal with auth source IP and request ID', async () => {
    const { controller, resolver } = setup();
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (_tenant, _type, principal, context) =>
      principal === 'group-1' && context?.cameraId === 'camera-a' ? ['ws.tickets.execute'] : []);
    const result = await controller.currentAccess('tenant-a', req({ principalIds: ['group-1', 'user-1', 'group-1'] }), { cameraId: 'camera-a' });
    expect(result.runtimeCapabilities.sdTicket?.allowed).toBe(true);
    for (const principal of ['user-1', 'group-1']) {
      expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'user', principal, { cameraId: 'camera-a', sourceIp: '203.0.113.10' }, 'request-sd');
    }
    expect(resolver.resolvePermissions).toHaveBeenCalledTimes(4);
  });
  it('does not trust spoofed forwarding over an untrusted auth source IP', async () => {
    const { controller, resolver } = setup();
    const request = { ...req() as object, headers: { 'x-forwarded-for': '198.51.100.2' }, ip: '203.0.113.10' } as never;
    const previous = process.env.API_TRUSTED_PROXY_CIDRS;
    delete process.env.API_TRUSTED_PROXY_CIDRS;
    try {
      await controller.currentAccess('tenant-a', request, { cameraId: 'camera-a' });
      expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'user', 'user-1', { cameraId: 'camera-a', sourceIp: '203.0.113.10' }, 'request-sd');
    } finally {
      if (previous === undefined) delete process.env.API_TRUSTED_PROXY_CIDRS;
      else process.env.API_TRUSTED_PROXY_CIDRS = previous;
    }
  });
  it('propagates an exact-camera resolver failure instead of returning false', async () => {
    const { controller, resolver } = setup();
    jest.mocked(resolver.resolvePermissions).mockImplementation(async (_tenant, _type, _principal, context) => {
      if (context?.cameraId) throw new Error('camera IAM unavailable');
      return [];
    });
    await expect(controller.currentAccess('tenant-a', req(), { cameraId: 'camera-a' })).rejects.toThrow('camera IAM unavailable');
  });
});

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
