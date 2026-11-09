import { ForbiddenException, RequestMethod, type ExecutionContext } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import { createHmac } from 'node:crypto';
import { of } from 'rxjs';
import { requireOperatorAssertion } from '../../../../tenancy/src/operator-assertion';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import type { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import { PlatformRealmGuard } from './platform-realm.guard';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantPurgeSchema } from './platform-tenants.dto';
import { PlatformTenantsService } from './platform-tenants.service';

const mockSend = jest.fn();
jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: () => ({ send: mockSend, close: jest.fn() }),
}));

const TARGET = '11111111-1111-4111-8111-111111111111';
const SECRET = 'purge-permission-test-signing-secret';
const PURGE = 'platform.tenants.purge';
const DELETE = 'platform.tenants.delete';
const BODY = { idempotencyKey: 'purge-approval-1', confirmSlug: 'acme-corp', reason: 'customer requested erasure' };
const OPERATOR: RequestUser = {
  sub: 'operator-b', principalType: 'user', tenantId: 'operators', roles: ['admin'],
  permissions: [DELETE], sid: 'operator-session', raw: { session_version: 1 },
};

function context(user: RequestUser = OPERATOR): ExecutionContext {
  return {
    getType: () => 'http',
    getClass: () => PlatformTenantsController,
    getHandler: () => PlatformTenantsController.prototype.purgeTenant,
    switchToHttp: () => ({ getRequest: () => ({
      method: 'POST', path: `/api/platform/tenants/${TARGET}/purge`, user, body: BODY,
    }) }),
  } as unknown as ExecutionContext;
}

describe('platform purge permission chain', () => {
  const envKeys = ['INTERNAL_SERVICE_TOKEN', 'PLATFORM_OPERATOR_REALM', 'IAM_ADMIN_PERMISSION_BYPASS', 'TENANCY_OPERATOR_ASSERTION_SECRET', 'TENANCY_OPERATOR_ASSERTION_SECRETS', 'TENANCY_OPERATOR_ASSERTION_ACTIVE_KID', 'TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC', 'TENANCY_OPERATOR_ASSERTION_CLOCK_SKEW_SEC'] as const;
  const previous = new Map(envKeys.map(key => [key, process.env[key]]));
  beforeEach(() => {
    jest.clearAllMocks();
    envKeys.forEach(key => delete process.env[key]);
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-internal-token';
    process.env.PLATFORM_OPERATOR_REALM = 'operators';
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'true';
    process.env.TENANCY_OPERATOR_ASSERTION_SECRET = SECRET;
    mockSend.mockReturnValue(of({ tenantId: TARGET, operationId: 'purge-operation', state: 'PENDING' }));
  });
  afterEach(() => {
    previous.forEach((value, key) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  it('reflects a separate purge permission on the actual POST handler and keeps delete unchanged', () => {
    const purge = PlatformTenantsController.prototype.purgeTenant;
    expect(Reflect.getMetadata(PATH_METADATA, purge)).toBe('tenants/:id/purge');
    expect(Reflect.getMetadata(METHOD_METADATA, purge)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, purge)).toBe(202);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, purge)).toEqual([PURGE]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, PlatformTenantsController.prototype.deleteTenant)).toEqual([DELETE]);
  });

  it('denies a delete-only operator despite admin bypass and admits a current explicit purge grant', async () => {
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([DELETE]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const guard = new PermissionsGuard(new Reflector(), resolver as unknown as PermissionsResolverService);
    expect(new PlatformRealmGuard().canActivate(context())).toBe(true);
    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    resolver.resolvePermissions.mockResolvedValue([PURGE]);
    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(() => new PlatformRealmGuard().canActivate(context({ ...OPERATOR, tenantId: 'customer-a', permissions: [PURGE] }))).toThrow(ForbiddenException);
  });

  it('mints and verifies a target-bound purge ticket carrying the session actor and all confirmations', async () => {
    const service = new PlatformTenantsService();
    const controller = new PlatformTenantsController(service);
    await expect(controller.purgeTenant({ id: TARGET }, BODY, { user: OPERATOR } as never)).resolves.toMatchObject({ operationId: 'purge-operation' });
    const [pattern, payload] = mockSend.mock.calls[0] as [{ cmd: string }, Record<string, unknown>];
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.purge' });
    expect(payload).toMatchObject({ ...BODY, tenantId: PLATFORM_TENANT_ID, id: TARGET });
    expect(Object.keys(payload).sort()).toEqual(['confirmSlug', 'id', 'idempotencyKey', 'internalToken', 'operatorAssertion', 'reason', 'tenantId']);
    const token = payload.operatorAssertion as string;
    const [header, encoded, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(claims).toMatchObject({ purpose: 'tenancy.tenant.purge', permission: PURGE, targetTenantId: TARGET, requestedBy: { sub: OPERATOR.sub, principalType: 'user', sid: OPERATOR.sid } });
    expect((claims.exp as number) - (claims.iat as number)).toBe(120);
    expect(signature).toBe(createHmac('sha256', SECRET).update(`${header}.${encoded}`).digest('base64url'));
    expect(requireOperatorAssertion({ operatorAssertion: token }, { command: pattern.cmd, permission: PURGE, targetTenantId: TARGET })).toEqual({ actorId: OPERATOR.sub });
    expect(() => requireOperatorAssertion({ operatorAssertion: token }, { command: 'tenancy.tenant.delete', permission: DELETE, targetTenantId: TARGET })).toThrow();
    await service.onModuleDestroy();
  });

  it('keeps offboarding tickets bound to delete and rejects them at physical purge admission', async () => {
    const service = new PlatformTenantsService();
    await service.deleteTenant(TARGET, BODY, OPERATOR);
    const [pattern, payload] = mockSend.mock.calls[0] as [{ cmd: string }, { operatorAssertion: string }];
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.delete' });
    expect(requireOperatorAssertion(payload, { command: pattern.cmd, permission: DELETE, targetTenantId: TARGET })).toEqual({ actorId: OPERATOR.sub });
    expect(() => requireOperatorAssertion(payload, { command: 'tenancy.tenant.purge', permission: PURGE, targetTenantId: TARGET })).toThrow();
    await service.onModuleDestroy();
  });

  it.each([
    { confirmSlug: '' }, { reason: '' }, { idempotencyKey: '' }, { actorId: 'forged-operator' },
  ])('retains the strict purge body requirements: %j', override => {
    expect(PlatformTenantPurgeSchema.safeParse({ ...BODY, ...override }).success).toBe(false);
  });
});
