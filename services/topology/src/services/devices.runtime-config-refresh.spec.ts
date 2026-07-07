import { DevicesService } from './devices.service';

const mockQuery = <T>(value: T) => {
  const q: any = {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
  return q;
};

describe('DevicesService runtime config refresh integration', () => {
  it('queues an ACL refresh after device enrollment', async () => {
    const device = { tenantId: 'demo', deviceId: 'rpi-studio' };
    const deviceModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(mockQuery(device)),
    };
    const iamPermissionModel = {
      updateOne: jest.fn().mockReturnValue(mockQuery({ acknowledged: true })),
    };
    const iamRoleModel = {
      updateOne: jest.fn().mockReturnValue(mockQuery({ acknowledged: true })),
    };
    const iamRolePermissionModel = {
      updateOne: jest.fn().mockReturnValue(mockQuery({ acknowledged: true })),
    };
    const iamPrincipalBindingModel = {
      exists: jest.fn().mockReturnValue(mockQuery(null)),
      create: jest.fn().mockResolvedValue({}),
    };
    const audit = {
      record: jest.fn().mockResolvedValue(undefined),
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
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      iamPermissionModel as never,
      iamRoleModel as never,
      iamRolePermissionModel as never,
      iamPrincipalBindingModel as never,
      {} as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    await service.enroll('demo', { deviceId: 'rpi-studio' }, 'admin');

    expect(runtimeConfigRefresh.requestAclRefresh).toHaveBeenCalledWith('device.enroll');
    expect(runtimeConfigRefresh.requestAclRefreshAndWait).not.toHaveBeenCalled();
  });

  it('queues an ACL refresh after camera mappings are added', async () => {
    const deviceModel = {
      exists: jest.fn().mockReturnValue(mockQuery({ _id: 'device-1' })),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(
        mockQuery([{ id: 'full_screen_cinemas_ground', siteId: 'full_screen_cinemas' }]),
      ),
    };
    const cameraModel = {
      find: jest.fn().mockImplementation(() =>
        mockQuery([
          {
            id: 'Gate-cam-01',
            cameraId: 'Gate-cam-01',
            agentId: 'full_screen_cinemas_ground',
            siteId: 'full_screen_cinemas',
          },
        ]),
      ),
    };
    const siteModel = {
      find: jest
        .fn()
        .mockReturnValue(mockQuery([{ id: 'full_screen_cinemas' }])),
    };
    const deviceAgentBindingModel = {
      find: jest.fn().mockReturnValue(mockQuery([])),
    };
    const deviceCameraBindingModel = {
      updateOne: jest.fn().mockReturnValue(mockQuery({ acknowledged: true })),
      find: jest.fn().mockReturnValue(mockQuery([])),
    };
    const audit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const runtimeConfigRefresh = {
      requestAclRefresh: jest.fn().mockResolvedValue(undefined),
      requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const service = new DevicesService(
      deviceModel as never,
      agentModel as never,
      cameraModel as never,
      siteModel as never,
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

    await service.addCameraMappings(
      'demo',
      'rpi-studio',
      {
        cameras: [
          {
            cameraId: 'Gate-cam-01',
            agentId: 'full_screen_cinemas_ground',
            siteId: 'full_screen_cinemas',
          },
        ],
      },
      'admin',
    );

    expect(runtimeConfigRefresh.requestAclRefresh).toHaveBeenCalledWith(
      'device.mapping.add_cameras',
    );
    expect(runtimeConfigRefresh.requestAclRefreshAndWait).not.toHaveBeenCalled();
  });
});
