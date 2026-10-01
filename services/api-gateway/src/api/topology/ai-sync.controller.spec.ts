import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AiConfigurationAppliedRequestSchema } from '@veyviz/contracts';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AiSyncController } from './ai-sync.controller';

describe('AiSyncController', () => {
  it('routes reports with tenant and authenticated principal to the Gateway owner service', async () => {
    const aiSync = {
      getAssociation: jest.fn().mockResolvedValue({ associationVersion: 7 }),
      acknowledgeApplied: jest.fn().mockResolvedValue({ accepted: true }),
      reportReadiness: jest.fn().mockResolvedValue({ accepted: true }),
    };
    const controller = new AiSyncController(aiSync as never);
    const user = {
      sub: 'ai-client-a',
      tenantId: 'tenant-a',
      principalType: 'client' as const,
      authnMethod: 'service-client-mtls' as const,
      permissions: [
        'topology.sync.read',
        'topology.calibration_readiness.write',
      ],
      roles: [],
      raw: {},
    };
    const applied = { family: 'topology' } as never;
    const readiness = { association: { tenantId: 'tenant-a' } } as never;

    await expect(
      controller.getAssociation('tenant-a', { user } as never),
    ).resolves.toEqual({ associationVersion: 7 });
    await expect(
      controller.acknowledgeApplied('tenant-a', applied, { user } as never),
    ).resolves.toEqual({ accepted: true });
    await expect(
      controller.reportReadiness('tenant-a', readiness, { user } as never),
    ).resolves.toEqual({ accepted: true });

    expect(aiSync.acknowledgeApplied).toHaveBeenCalledWith(
      'tenant-a',
      user,
      applied,
    );
    expect(aiSync.getAssociation).toHaveBeenCalledWith('tenant-a', user);
    expect(aiSync.reportReadiness).toHaveBeenCalledWith(
      'tenant-a',
      user,
      readiness,
    );
  });

  it('rejects an invalid strict applied-configuration body', () => {
    const pipe = new ZodValidationPipe(AiConfigurationAppliedRequestSchema);
    const invalidBody = {
      tenantId: 'tenant-a',
      connectorAgentId: 'agent-a',
      serviceClientId: 'ai-client-a',
      associationVersion: 7,
      family: 'topology',
      revision: 'topology-r1',
      cursor: '1',
      status: 'applied',
      unexpected: true,
    };

    expect(() =>
      pipe.transform(invalidBody as never, { type: 'body' } as never),
    ).toThrow();
  });

  it('uses topology-sync and readiness permissions independently of AI job access', async () => {
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      recordPolicyDecision: jest.fn(),
    };
    const guard = new PermissionsGuard(new Reflector(), resolver as never);
    const canActivate = async (
      handler: (...args: never[]) => unknown,
      path: string,
      permissions: string[],
    ) => {
      const context = {
        getHandler: () => handler,
        getClass: () => AiSyncController,
        switchToHttp: () => ({
          getRequest: () => ({
            user: {
              sub: 'ai-client-a',
              tenantId: 'tenant-a',
              principalType: 'client',
              permissions,
              roles: [],
              raw: {},
            },
            path,
            url: path,
            method: 'POST',
            headers: {},
          }),
        }),
      };
      return guard.canActivate(context as never);
    };

    await expect(
      canActivate(
        AiSyncController.prototype.acknowledgeApplied,
        '/api/topology/ai-sync/applied',
        ['topology.sync.read'],
      ),
    ).resolves.toBe(true);
    await expect(
      canActivate(
        AiSyncController.prototype.getAssociation,
        '/api/topology/ai-sync/association',
        ['topology.sync.read'],
      ),
    ).resolves.toBe(true);
    await expect(
      canActivate(
        AiSyncController.prototype.reportReadiness,
        '/api/topology/ai-sync/readiness',
        ['topology.calibration_readiness.write'],
      ),
    ).resolves.toBe(true);
    await expect(
      canActivate(
        AiSyncController.prototype.getAssociation,
        '/api/topology/ai-sync/association',
        ['ai.jobs.execute'],
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      canActivate(
        AiSyncController.prototype.acknowledgeApplied,
        '/api/topology/ai-sync/applied',
        ['ai.jobs.execute'],
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      canActivate(
        AiSyncController.prototype.reportReadiness,
        '/api/topology/ai-sync/readiness',
        ['topology.sync.read'],
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolver.resolvePermissions).toHaveBeenCalled();
  });
});
