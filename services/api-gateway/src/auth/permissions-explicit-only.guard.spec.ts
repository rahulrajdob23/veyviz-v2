import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from './tenant-capability-access';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRealmGuard } from '../api/platform/platform-realm.guard';
import { PermissionsGuard } from './permissions.guard';
import { PermissionsResolverService } from './permissions-resolver.service';
import type { RequestUser } from './types';

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({ send: jest.fn() })),
}));

const DELETE = 'recording.files.delete';
const PURGE = 'platform.tenants.purge';
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
type Request = {
  user: RequestUser;
  path: string;
  method: string;
  headers: Record<string, string>;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

function context(request: Request): ExecutionContext {
  return {
    getType: () => 'http',
    getClass: () => PermissionsGuard,
    getHandler: () => PermissionsGuard,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function request(overrides: Partial<Request> = {}, userOverrides: Partial<RequestUser> = {}): Request {
  return {
    path: '/api/recordings/recording-a',
    method: 'DELETE',
    headers: { 'x-request-id': REQUEST_ID },
    ...overrides,
    user: {
      sub: 'alice', tenantId: 'customer-a', principalType: 'user', roles: ['admin'],
      permissions: [], sid: 'session-a', raw: { session_version: 7 },
      ...userOverrides,
    },
  };
}

function harness(required: string[]) {
  const resolver = {
    resolvePermissions: jest.fn<ReturnType<PermissionsResolverService['resolvePermissions']>, Parameters<PermissionsResolverService['resolvePermissions']>>().mockResolvedValue([]),
    hasAnyScopedPermission: jest.fn<ReturnType<PermissionsResolverService['hasAnyScopedPermission']>, Parameters<PermissionsResolverService['hasAnyScopedPermission']>>().mockResolvedValue(false),
    recordPolicyDecision: jest.fn(async (_decision: unknown) => undefined),
  };
  const reflector = { getAllAndOverride: jest.fn(() => required) };
  return {
    guard: new PermissionsGuard(reflector as unknown as Reflector, resolver as unknown as PermissionsResolverService),
    resolver,
  };
}

describe('explicit-only PermissionsGuard authorization', () => {
  const envKeys = ['IAM_ADMIN_PERMISSION_BYPASS', 'IAM_ALLOW_ADMIN_IAM_BOOTSTRAP', 'IAM_ENABLE_PERMISSION_ALIASES', 'PLATFORM_OPERATOR_REALM'] as const;
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  beforeEach(() => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'true';
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'true';
    process.env.IAM_ENABLE_PERMISSION_ALIASES = 'true';
    process.env.PLATFORM_OPERATOR_REALM = 'operators';
  });
  afterEach(() => {
    envKeys.forEach(key => {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    });
  });

  it.each([DELETE, 'recording.delete', ' RECORDING.DELETE ', PURGE])('does not accept stale sensitive JWT %s or admin bypass', async tokenPermission => {
    const required = tokenPermission.trim().toLowerCase() === PURGE ? PURGE : DELETE;
    const h = harness([required]);
    const req = request(required === PURGE ? { path: '/api/platform/tenants/customer-a/purge', method: 'POST' } : {}, {
      tenantId: required === PURGE ? 'operators' : 'customer-a', permissions: [tokenPermission],
    });
    await expect(h.guard.canActivate(context(req))).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.resolver.resolvePermissions).toHaveBeenCalledWith(
      req.user.tenantId, 'user', 'alice', undefined, REQUEST_ID,
      expect.objectContaining({ operation: 'mutation', sessionId: 'session-a', sessionVersion: 7 }),
    );
    expect(h.resolver.recordPolicyDecision).toHaveBeenLastCalledWith(expect.objectContaining({ decision: 'deny', reason: 'missing_required_permission' }));
  });

  it.each([DELETE, PURGE])('reads the bound %s grant again after revocation', async permission => {
    const h = harness([permission]);
    const req = request(permission === PURGE ? { path: '/api/platform/tenants/customer-a/purge', method: 'POST' } : {}, {
      tenantId: permission === PURGE ? 'operators' : 'customer-a', permissions: [permission],
    });
    h.resolver.resolvePermissions.mockResolvedValueOnce([permission]).mockResolvedValueOnce([]);
    await expect(h.guard.canActivate(context(req))).resolves.toBe(true);
    await expect(h.guard.canActivate(context(req))).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.resolver.resolvePermissions).toHaveBeenCalledTimes(2);
    for (const call of h.resolver.resolvePermissions.mock.calls) {
      expect(call[5]).toEqual(expect.objectContaining({ operation: 'mutation' }));
    }
  });

  it('uses fresh owner scope for an opaque recording ID and rechecks after scoped revocation', async () => {
    const h = harness([DELETE]);
    const req = request();
    h.resolver.hasAnyScopedPermission.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(h.guard.canActivate(context(req))).resolves.toBe(true);
    await expect(h.guard.canActivate(context(req))).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.resolver.hasAnyScopedPermission).toHaveBeenLastCalledWith(
      'customer-a', 'user', 'alice', [DELETE], undefined, REQUEST_ID,
      expect.objectContaining({ operation: 'mutation' }),
    );
  });

  it('refuses a customer actor at the platform boundary even if a permission string is present', () => {
    const req = request({ path: '/api/platform/tenants/customer-a/purge', method: 'POST' }, { permissions: [PURGE] });
    expect(() => new PlatformRealmGuard().canActivate(context(req))).toThrow(ForbiddenException);
    const operatorReq = request({ path: req.path, method: 'POST' }, { tenantId: 'operators' });
    expect(new PlatformRealmGuard().canActivate(context(operatorReq))).toBe(true);
  });

  it.each([
    { required: 'iam.roles.write', body: { permissionIds: [DELETE] }, path: '/api/iam/roles/role-a', token: 'iam.roles.write' },
    { required: 'iam.roles.write', body: { permissionIds: ['recording.delete'] }, path: '/api/iam/roles/role-a', token: 'role.manage' },
    { required: 'iam.roles.write', body: { permissionIds: [PURGE] }, path: '/api/iam/roles/role-a', token: ' IAM.ROLES.WRITE ' },
    { required: 'iam.roles.write', body: { name: 'Existing sensitive role', status: 'active' }, path: '/api/iam/roles/role-a', token: 'iam.roles.write' },
    { required: 'iam.roles.write', body: { name: 'Rename only' }, path: '/api/iam/roles/role-a', token: 'role.manage' },
    { required: 'iam.bindings.grant', body: { roleId: 'role-a' }, path: '/api/iam/bindings', token: 'iam.bindings.grant' },
    { required: 'iam.bindings.grant', body: { roleId: 'role-a' }, path: '/api/iam/bindings', token: 'role.manage' },
  ])('requires current bound authority for $required with JWT $token', async ({ required, body, path, token }) => {
    const h = harness([required]);
    const req = request({ path, body, method: 'POST' }, { permissions: [token] });
    await expect(h.guard.canActivate(context(req))).rejects.toBeInstanceOf(ForbiddenException);
    h.resolver.resolvePermissions.mockResolvedValueOnce([required]);
    await expect(h.guard.canActivate(context(req))).resolves.toBe(true);
    await expect(h.guard.canActivate(context(req))).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.resolver.resolvePermissions).toHaveBeenCalledTimes(3);
    for (const call of h.resolver.resolvePermissions.mock.calls) {
      expect(call[5]).toEqual(expect.objectContaining({ operation: 'mutation' }));
    }
  });

  it('marks even a read-shaped sensitive check as a mutation to disable authorization caching', async () => {
    const h = harness([DELETE]);
    const req = request({ method: 'GET', path: '/api/recordings/delete-authority' });
    h.resolver.resolvePermissions.mockResolvedValueOnce([DELETE]);
    await expect(h.guard.canActivate(context(req))).resolves.toBe(true);
    expect(h.resolver.resolvePermissions.mock.calls[0][5]).toEqual(expect.objectContaining({ operation: 'mutation' }));
  });

  it('keeps the configured admin bypass for ordinary permissions', async () => {
    const h = harness(['recording.files.read']);
    await expect(h.guard.canActivate(context(request({ method: 'GET', path: '/api/recordings' })))).resolves.toBe(true);
    expect(h.resolver.resolvePermissions).not.toHaveBeenCalled();
    expect(h.resolver.recordPolicyDecision).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'admin_permission_bypass', decision: 'allow' }));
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
