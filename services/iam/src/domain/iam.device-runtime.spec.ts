import { IamService } from './iam.service';

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

describe('IamService device runtime authority', () => {
  it('idempotently ensures the system role, exact permissions, and tenant-scoped device binding', async () => {
    const permissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const roleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const rolePermissionModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const bindingModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 0 })),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new IamService(
      permissionModel as never,
      roleModel as never,
      rolePermissionModel as never,
      bindingModel as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit as never,
    );

    const first = await service.reconcileDeviceRuntimeAccess({
      tenantId: 'tenant-a',
      deviceId: 'device-a',
      enabled: true,
      requestId: 'event-a',
    });
    const second = await service.reconcileDeviceRuntimeAccess({
      tenantId: 'tenant-a',
      deviceId: 'device-a',
      enabled: true,
      requestId: 'event-a',
    });

    expect(first).toEqual(second);
    expect(roleModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'device.runtime-publisher' },
      expect.objectContaining({
        $set: expect.objectContaining({ builtIn: true, status: 'active' }),
      }),
      { upsert: true },
    );
    expect(rolePermissionModel.updateOne).toHaveBeenCalledTimes(6);
    expect(bindingModel.updateOne).toHaveBeenCalledTimes(2);
    expect(bindingModel.updateOne.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalType: 'device',
        principalId: 'device-a',
        roleId: 'device.runtime-publisher',
        scope: 'global',
      }),
    );
    expect(bindingModel.updateOne.mock.calls[0][1].$setOnInsert.id).toEqual(
      bindingModel.updateOne.mock.calls[1][1].$setOnInsert.id,
    );
  });

  it('removes only the tenant device runtime binding when a device is disabled or deleted', async () => {
    const bindingModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 1 })),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new IamService(
      {} as never,
      {} as never,
      {} as never,
      bindingModel as never,
      { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
      audit as never,
    );

    await expect(
      service.reconcileDeviceRuntimeAccess({
        tenantId: 'tenant-a',
        deviceId: 'device-a',
        enabled: false,
      }),
    ).resolves.toEqual({
      data: {
        tenantId: 'tenant-a',
        deviceId: 'device-a',
        enabled: false,
        bindingId: null,
        deletedBindings: 1,
      },
    });
    expect(bindingModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalType: 'device',
      principalId: 'device-a',
      roleId: 'device.runtime-publisher',
    });
  });
});
