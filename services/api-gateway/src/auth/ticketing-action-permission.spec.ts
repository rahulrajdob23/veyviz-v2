import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { PermissionsGuard } from './permissions.guard';
import type { PermissionsResolverService } from './permissions-resolver.service';
import type { RequestUser } from './types';

it('admits a staff action only for the canonical camera the actor can review', async () => {
  const permission = 'operations.events.review';
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue([permission]) } as unknown as Reflector;
  const resolver = {
    resolvePermissions: jest.fn<ReturnType<PermissionsResolverService['resolvePermissions']>,
      Parameters<PermissionsResolverService['resolvePermissions']>>(
      async (_tenant, _type, _id, scope) =>
        scope?.siteId === 'site-a' && scope.cameraId === 'camera-a' ? [permission] : [],
    ),
    hasAnyScopedPermission: jest.fn().mockResolvedValue(true),
    recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
  };
  const guard = new PermissionsGuard(reflector, resolver as unknown as PermissionsResolverService);
  const user: RequestUser = {
    sub: 'user-sub', principalType: 'user', tenantId: 'demo', roles: ['viewer'], permissions: [], raw: {},
  };
  const actionPath = '/api/ticketing/command-tower/v3/ticket-actions';
  const context = (registryId: string) => {
    const request = {
      user: { ...user }, method: 'POST', path: actionPath, url: actionPath, ip: '127.0.0.1',
      query: { siteId: 'site-a', registryId }, body: { cameraId: 'camera-a' },
    };
    return {
      getClass: () => PermissionsGuard,
      getHandler: () => PermissionsGuard,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  };

  await expect(guard.canActivate(context('camera-a'))).resolves.toBe(true);
  expect(resolver.resolvePermissions).toHaveBeenLastCalledWith('demo', 'user', 'user-sub',
    { siteId: 'site-a', cameraId: 'camera-a', sourceIp: '127.0.0.1' }, expect.any(String));
  await expect(guard.canActivate(context('other-camera'))).rejects.toBeInstanceOf(ForbiddenException);
  expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
});
