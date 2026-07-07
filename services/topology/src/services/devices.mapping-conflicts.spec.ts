import { BadRequestException } from '@nestjs/common';
import { DevicesService } from './devices.service';

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value),
});

const leanExecResult = <T>(value: T) => ({
  lean: jest.fn().mockReturnValue(execResult(value)),
});

const sortLeanExecResult = <T>(value: T) => ({
  sort: jest.fn().mockReturnValue(leanExecResult(value)),
});

describe('DevicesService camera ownership conflicts', () => {
  it('rejects addCameraMappings when another device already owns the camera', async () => {
    const deviceModel = {
      exists: jest.fn().mockReturnValue(execResult({ _id: 'device-1' })),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(
        leanExecResult([{ id: 'full_screen_cinemas_ground', siteId: 'full_screen_cinemas' }]),
      ),
    };
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        {
          limit: jest.fn().mockReturnValue(
            leanExecResult([
              {
                id: 'full_screen_cinemas_ground-cam-01',
                cameraId: 'cam-01',
                agentId: 'full_screen_cinemas_ground',
                siteId: 'full_screen_cinemas',
              },
            ]),
          ),
        },
      ),
    };
    const deviceCameraBindingModel = {
      find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
        if (filter?.deviceId && typeof filter.deviceId === 'object') {
          return sortLeanExecResult([
            {
              deviceId: 'veyviz-connector',
              cameraId: 'cam-01',
              agentId: 'veyviz_mall_floor3',
              siteId: 'veyviz-mall',
            },
          ]);
        }
        return sortLeanExecResult([]);
      }),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };

    const service = new DevicesService(
      deviceModel as never,
      agentModel as never,
      cameraModel as never,
      {} as never,
      {} as never,
      deviceCameraBindingModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { record: jest.fn() } as never,
      { requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(
      service.addCameraMappings(
        'tenant-1',
        'pi-device',
        {
          cameras: [
            {
              cameraId: 'cam-01',
              agentId: 'full_screen_cinemas_ground',
            },
          ],
        },
        'admin',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'camera ownership conflict: cam-01 -> veyviz-connector (agentId=veyviz_mall_floor3, siteId=veyviz-mall). Remove the existing mapping before assigning this camera to pi-device.',
      ),
    );
    expect(deviceCameraBindingModel.updateOne).not.toHaveBeenCalled();
  });

  it('rejects replaceMappings when another device already owns the camera', async () => {
    const deviceModel = {
      exists: jest.fn().mockReturnValue(execResult({ _id: 'device-1' })),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(
        leanExecResult([{ id: 'full_screen_cinemas_ground', siteId: 'full_screen_cinemas' }]),
      ),
    };
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        {
          limit: jest.fn().mockReturnValue(
            leanExecResult([
              {
                id: 'full_screen_cinemas_ground-cam-01',
                cameraId: 'cam-01',
                agentId: 'full_screen_cinemas_ground',
                siteId: 'full_screen_cinemas',
              },
            ]),
          ),
        },
      ),
    };
    const deviceCameraBindingModel = {
      find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
        if (filter?.deviceId && typeof filter.deviceId === 'object') {
          return sortLeanExecResult([
            {
              deviceId: 'veyviz-connector',
              cameraId: 'cam-01',
              agentId: 'veyviz_mall_floor3',
              siteId: 'veyviz-mall',
            },
          ]);
        }
        return sortLeanExecResult([]);
      }),
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 0 })),
      insertMany: jest.fn().mockResolvedValue([]),
    };

    const service = new DevicesService(
      deviceModel as never,
      agentModel as never,
      cameraModel as never,
      {} as never,
      { deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: 0 })) } as never,
      deviceCameraBindingModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { record: jest.fn() } as never,
      { requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(
      service.replaceMappings(
        'tenant-1',
        'pi-device',
        {
          cameras: [
            {
              cameraId: 'cam-01',
              agentId: 'full_screen_cinemas_ground',
            },
          ],
        },
        'admin',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(deviceCameraBindingModel.deleteMany).not.toHaveBeenCalled();
  });

  it('reports duplicate camera owners grouped by cameraId', async () => {
    const deviceCameraBindingModel = {
      find: jest.fn().mockReturnValue(
        sortLeanExecResult([
          {
            deviceId: 'pi-device',
            cameraId: 'cam-01',
            agentId: 'full_screen_cinemas_ground',
          },
          {
            deviceId: 'veyviz-connector',
            cameraId: 'cam-01',
            agentId: 'veyviz_mall_floor3',
            siteId: 'veyviz-mall',
          },
          {
            deviceId: 'qa-device',
            cameraId: 'cam-02',
            agentId: 'qa-floor',
          },
        ]),
      ),
    };
    const deviceModel = {
      find: jest.fn().mockReturnValue(
        leanExecResult([
          {
            deviceId: 'pi-device',
            status: 'active',
            lastSeen: new Date('2026-03-30T00:00:00.000Z'),
          },
          {
            deviceId: 'veyviz-connector',
            status: 'active',
            lastSeen: new Date('2026-03-29T00:00:00.000Z'),
          },
        ]),
      ),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      deviceCameraBindingModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { record: jest.fn() } as never,
      { requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(
      service.listCameraOwnershipConflicts('tenant-1'),
    ).resolves.toEqual({
      data: [
        {
          cameraId: 'cam-01',
          devices: [
            {
              deviceId: 'pi-device',
              agentId: 'full_screen_cinemas_ground',
              siteId: undefined,
              status: 'active',
              lastSeen: '2026-03-30T00:00:00.000Z',
            },
            {
              deviceId: 'veyviz-connector',
              agentId: 'veyviz_mall_floor3',
              siteId: 'veyviz-mall',
              status: 'active',
              lastSeen: '2026-03-29T00:00:00.000Z',
            },
          ],
        },
      ],
    });
  });
});
