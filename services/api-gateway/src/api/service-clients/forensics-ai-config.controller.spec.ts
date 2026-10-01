import 'reflect-metadata';
import {
  ForbiddenException,
  NotFoundException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { ForensicsAiConfigController } from './forensics-ai-config.controller';

describe('ForensicsAiConfigController', () => {
  it('requires a human admin with service identity configuration permission for every action', () => {
    for (const handler of ['getCurrent', 'revise', 'revoke'] as const) {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ForensicsAiConfigController.prototype[handler],
        ),
      ).toEqual(['topology.service_identity.configure']);
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          ForensicsAiConfigController.prototype[handler],
        ),
      ).toEqual(['admin']);
    }
  });

  it('checks the service-client owner response before forwarding any tenant-scoped config call', async () => {
    const getServiceClient = jest.fn().mockResolvedValue({
      data: { tenantId: 'tenant-a', clientId: 'worker-a' },
    });
    const getAiExecutionConfig = jest.fn().mockResolvedValue({ revision: 3 });
    const controller = new ForensicsAiConfigController(
      { getServiceClient } as never,
      { getAiExecutionConfig } as never,
    );

    await expect(
      controller.getCurrent('worker-a', 'tenant-a', {
        user: { sub: 'admin-a' },
      } as never),
    ).resolves.toEqual({ data: { revision: 3 } });
    expect(getServiceClient).toHaveBeenCalledWith('tenant-a', 'worker-a');
    expect(getAiExecutionConfig).toHaveBeenCalledWith('worker-a', 'tenant-a', {
      sub: 'admin-a',
    });
  });

  it.each([
    { tenantId: 'tenant-b', clientId: 'worker-a' },
    { tenantId: 'tenant-a', clientId: 'worker-b' },
    null,
  ])('hides missing or mismatched client ownership', async (data) => {
    const getServiceClient = jest.fn().mockResolvedValue({ data });
    const forensics = { getAiExecutionConfig: jest.fn() };
    const controller = new ForensicsAiConfigController(
      { getServiceClient } as never,
      forensics as never,
    );
    await expect(
      controller.getCurrent('worker-a', 'tenant-a', {
        user: { sub: 'admin-a' },
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(forensics.getAiExecutionConfig).not.toHaveBeenCalled();
  });

  it.each([
    ['operator', ['operator']],
    ['viewer', ['viewer']],
  ])(
    'denies a %s role even when it calls the protected config action',
    async (_name, roles) => {
      const context = makeGuardContext(
        ForensicsAiConfigController.prototype.getCurrent,
        {
          user: { sub: 'user-a', tenantId: 'tenant-a', roles, permissions: [] },
        },
      );
      expect(() =>
        new RolesGuard(new Reflector()).canActivate(context),
      ).toThrow(ForbiddenException);
    },
  );

  it('denies an admin without topology.service_identity.configure', async () => {
    const previousAdminBypass = process.env.IAM_ADMIN_PERMISSION_BYPASS;
    const previousAdminIamBootstrap = process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP;
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'false';
    const context = makeGuardContext(
      ForensicsAiConfigController.prototype.revise,
      {
        method: 'PUT',
        url: '/api/service-clients/worker-a/forensics-ai-config',
        path: '/api/service-clients/worker-a/forensics-ai-config',
        headers: {},
        user: {
          sub: 'admin-a',
          tenantId: 'tenant-a',
          roles: ['admin'],
          permissions: [],
          raw: {},
        },
        params: { clientId: 'worker-a' },
        body: {},
      },
    );
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const guard = new PermissionsGuard(new Reflector(), resolver as never);

    try {
      await expect(guard.canActivate(context)).rejects.toThrow(
        'insufficient permission',
      );
      expect(resolver.resolvePermissions).toHaveBeenCalledWith(
        'tenant-a',
        'user',
        'admin-a',
        undefined,
        expect.any(String),
      );
    } finally {
      if (previousAdminBypass === undefined)
        delete process.env.IAM_ADMIN_PERMISSION_BYPASS;
      else process.env.IAM_ADMIN_PERMISSION_BYPASS = previousAdminBypass;
      if (previousAdminIamBootstrap === undefined)
        delete process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP;
      else
        process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = previousAdminIamBootstrap;
    }
  });
});

function makeGuardContext(
  handler: (...args: never[]) => unknown,
  request: Record<string, unknown>,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => ForensicsAiConfigController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}
