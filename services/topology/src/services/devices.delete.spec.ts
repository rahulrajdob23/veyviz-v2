import { NotFoundException } from '@nestjs/common';
import { DevicesService } from './devices.service';

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value),
});

const leanExecResult = <T>(value: T) => ({
  lean: jest.fn().mockReturnValue(execResult(value)),
});

describe('DevicesService deleteDevice', () => {
  it('returns not found when the device does not exist', async () => {
    const deviceModel = {
      db: {
        startSession: jest.fn(),
      },
      exists: jest.fn().mockReturnValue(execResult(null)),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { record: jest.fn() } as never,
      {
        requestAclRefresh: jest.fn().mockResolvedValue(undefined),
        requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
      } as never,
    );

    await expect(
      service.deleteDevice('tenant-1', 'missing-device', 'admin'),
    ).rejects.toThrow(new NotFoundException('device not enrolled'));
  });

  it('deletes the device and associated records', async () => {
    const session = {
      withTransaction: jest.fn(async (fn: () => Promise<void>) => {
        await fn();
      }),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const deviceModel = {
      db: {
        startSession: jest.fn().mockResolvedValue(session),
      },
      exists: jest.fn().mockReturnValue(execResult({ _id: 'device-1' })),
      deleteOne: jest.fn().mockReturnValue(execResult({ deletedCount: 1 })),
    };
    const certModel = {
      find: jest.fn().mockReturnValue(
        leanExecResult([{ serial: 'serial-1' }, { serial: 'serial-2' }]),
      ),
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 2 })),
    };
    const bootstrapTokenModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 3 })),
    };
    const deviceAgentBindingModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 4 })),
    };
    const deviceCameraBindingModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 5 })),
    };
    const certRevocationModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 2 })),
    };
    const iamPrincipalBindingModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 1 })),
    };
    const iamRolePermissionModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 3 })),
    };
    const iamRoleModel = {
      deleteOne: jest.fn().mockReturnValue(execResult({ deletedCount: 1 })),
    };
    const audit = {
      record: jest.fn(),
    };
    const runtimeConfigRefresh = {
      requestAclRefresh: jest.fn().mockResolvedValue(undefined),
      requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      deviceAgentBindingModel as never,
      deviceCameraBindingModel as never,
      certModel as never,
      certRevocationModel as never,
      bootstrapTokenModel as never,
      {} as never,
      iamRoleModel as never,
      iamRolePermissionModel as never,
      iamPrincipalBindingModel as never,
      {} as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    const result = await service.deleteDevice('tenant-1', 'pi-device', 'admin');

    expect(certRevocationModel.deleteMany).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', serial: { $in: ['serial-1', 'serial-2'] } },
      { session },
    );
    expect(iamPrincipalBindingModel.deleteMany).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        $or: [
          { principalType: 'device', principalId: 'pi-device' },
          { roleId: 'device.runtime.pi-device' },
        ],
      },
      { session },
    );
    expect(result).toEqual({
      data: {
        deviceId: 'pi-device',
        deletedDevice: true,
        deletedCertificates: 2,
        deletedBootstrapTokens: 3,
        deletedAgentBindings: 4,
        deletedCameraBindings: 5,
        deletedCertificateRevocations: 2,
        deletedIamBindings: 1,
        deletedIamRolePermissions: 3,
        deletedIamRoles: 1,
      },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        actorId: 'admin',
        action: 'device.delete',
        decision: 'allow',
        context: expect.objectContaining({
          deviceId: 'pi-device',
          deletedDevice: true,
        }),
      }),
    );
    expect(runtimeConfigRefresh.requestAclRefresh).toHaveBeenCalledWith('device.delete');
    expect(runtimeConfigRefresh.requestAclRefreshAndWait).not.toHaveBeenCalled();
  });
});
