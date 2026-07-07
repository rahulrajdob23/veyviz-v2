import { ServiceUnavailableException } from '@nestjs/common';
import { DevicesService } from './devices.service';

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value),
});

describe('DevicesService replaceMappings transaction safety', () => {
  it('fails closed when Mongo transactions are unavailable', async () => {
    const session = {
      withTransaction: jest
        .fn()
        .mockRejectedValue(
          new Error(
            'Transaction numbers are only allowed on a replica set member or mongos',
          ),
        ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const deviceModel = {
      db: {
        startSession: jest.fn().mockResolvedValue(session),
      },
      exists: jest.fn().mockReturnValue(execResult({ _id: 'device-1' })),
    };
    const deviceAgentBindingModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 0 })),
    };
    const deviceCameraBindingModel = {
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 0 })),
    };
    const audit = {
      record: jest.fn(),
    };
    const runtimeConfigRefresh = {
      requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      deviceAgentBindingModel as never,
      deviceCameraBindingModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    await expect(
      service.replaceMappings('tenant-1', 'pi-device', {}, 'admin'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(deviceAgentBindingModel.deleteMany).not.toHaveBeenCalled();
    expect(deviceCameraBindingModel.deleteMany).not.toHaveBeenCalled();
    expect(runtimeConfigRefresh.requestAclRefreshAndWait).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
