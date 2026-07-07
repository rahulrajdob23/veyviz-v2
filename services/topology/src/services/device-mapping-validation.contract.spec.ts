import { BadRequestException } from '@nestjs/common';
import { DevicesService } from './devices.service';

type ChainableQuery<T> = {
  select: jest.Mock;
  sort: jest.Mock;
  limit: jest.Mock;
  lean: jest.Mock;
  exec: jest.Mock<Promise<T>, []>;
};

function mockQuery<T>(value: T) {
  const q: ChainableQuery<T> = {
    select: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
  return q;
}

function createService(overrides?: {
  deviceFindOneImpl?: (filter: Record<string, unknown>) => unknown;
  agentFindImpl?: (filter: Record<string, unknown>) => unknown[];
  siteFindImpl?: (filter: Record<string, unknown>) => unknown[];
  cameraFindImpl?: (filter: Record<string, unknown>) => unknown[];
  agentBindingFindImpl?: (filter: Record<string, unknown>) => unknown[];
  cameraBindingFindImpl?: (filter: Record<string, unknown>) => unknown[];
}) {
  const deviceModel = {
    exists: jest.fn().mockReturnValue(mockQuery({ _id: 'ok' })),
    findOne: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const row = overrides?.deviceFindOneImpl?.(filter) ?? { deviceId: 'known-device' };
      return mockQuery(row);
    }),
    db: { startSession: jest.fn() },
  };
  const agentModel = {
    find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.agentFindImpl?.(filter) ?? [];
      return mockQuery(rows);
    }),
  };
  const cameraModel = {
    find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.cameraFindImpl?.(filter) ?? [];
      return mockQuery(rows);
    }),
  };
  const siteModel = {
    find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.siteFindImpl?.(filter) ?? [];
      return mockQuery(rows);
    }),
  };
  const deviceAgentBindingModel = {
    updateOne: jest.fn().mockReturnValue(mockQuery({ acknowledged: true })),
    find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.agentBindingFindImpl?.(filter) ?? [];
      return mockQuery(rows);
    }),
    findOne: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.agentBindingFindImpl?.(filter) ?? [];
      return mockQuery(rows[0] ?? null);
    }),
    exists: jest.fn().mockReturnValue(mockQuery(null)),
  };
  const deviceCameraBindingModel = {
    updateOne: jest.fn().mockReturnValue(mockQuery({ acknowledged: true })),
    find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.cameraBindingFindImpl?.(filter) ?? [];
      return mockQuery(rows);
    }),
    findOne: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
      const rows = overrides?.cameraBindingFindImpl?.(filter) ?? [];
      return mockQuery(rows[0] ?? null);
    }),
  };
  const certModel = {};
  const certRevocationModel = {};
  const bootstrapTokenModel = {};
  const iamPermissionModel = {};
  const iamRoleModel = {};
  const iamRolePermissionModel = {};
  const iamPrincipalBindingModel = {};
  const deviceCa = {};
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const runtimeConfigRefresh = {
    requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
  };

  const service = new DevicesService(
    deviceModel as never,
    agentModel as never,
    cameraModel as never,
    siteModel as never,
    deviceAgentBindingModel as never,
    deviceCameraBindingModel as never,
    certModel as never,
    certRevocationModel as never,
    bootstrapTokenModel as never,
    iamPermissionModel as never,
    iamRoleModel as never,
    iamRolePermissionModel as never,
    iamPrincipalBindingModel as never,
    deviceCa as never,
    audit as never,
    runtimeConfigRefresh as never,
  );

  return {
    service,
    agentModel,
    cameraModel,
    siteModel,
    deviceAgentBindingModel,
    deviceCameraBindingModel,
  };
}

describe('Device mapping validation contract', () => {
  const originalTrustUserPropertyOnly = process.env.DEVICE_TRUST_USER_PROPERTY_ONLY;

  beforeEach(() => {
    process.env.DEVICE_TRUST_USER_PROPERTY_ONLY = 'false';
  });

  afterEach(() => {
    process.env.DEVICE_TRUST_USER_PROPERTY_ONLY = originalTrustUserPropertyOnly;
  });

  it('rejects unknown agentId in addAgentMappings', async () => {
    const { service, deviceAgentBindingModel } = createService({
      agentFindImpl: () => [{ id: 'known-agent' }],
    });

    await expect(
      service.addAgentMappings(
        'tenant-a',
        'device-1',
        { agentIds: ['known-agent', 'missing-agent'] },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(deviceAgentBindingModel.updateOne).not.toHaveBeenCalled();
  });

  it('rejects unknown cameraId in addCameraMappings', async () => {
    const { service, deviceCameraBindingModel } = createService({
      cameraFindImpl: () => [],
    });

    await expect(
      service.addCameraMappings(
        'tenant-a',
        'device-1',
        { cameras: [{ cameraId: 'cam-missing' }] },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(deviceCameraBindingModel.updateOne).not.toHaveBeenCalled();
  });

  it('rejects ambiguous camera alias without agentId', async () => {
    const { service, deviceCameraBindingModel } = createService({
      cameraFindImpl: (filter) => {
        if (filter?.agentId) return [{ id: 'a-cam-01', cameraId: 'cam-01' }];
        return [
          { id: 'floor-1-cam-01', cameraId: 'cam-01', agentId: 'floor-1' },
          { id: 'floor-2-cam-01', cameraId: 'cam-01', agentId: 'floor-2' },
        ];
      },
    });

    await expect(
      service.addCameraMappings(
        'tenant-a',
        'device-1',
        { cameras: [{ cameraId: 'cam-01' }] },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(deviceCameraBindingModel.updateOne).not.toHaveBeenCalled();
  });

  it('resolves missing deviceId from a unique camera mapping', async () => {
    const { service } = createService({
      cameraBindingFindImpl: () => [
        { deviceId: 'device-1', cameraId: 'cam-01', agentId: 'floor-1' },
      ],
    });

    const result = await service.evaluateLiveIngestMapping({
      tenantId: 'tenant-a',
      cameraId: 'cam-01',
      resolvedCameraId: 'cam-01',
      resolvedCameraAlias: 'cam-01',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: true,
      normalizedDeviceId: 'device-1',
      resolvedBy: 'camera_binding',
    });
  });

  it('rejects missing deviceId when mappings are ambiguous in enforce mode', async () => {
    const { service } = createService({
      cameraBindingFindImpl: () => [
        { deviceId: 'device-a', cameraId: 'cam-01', agentId: 'floor-1' },
        { deviceId: 'device-b', cameraId: 'cam-01', agentId: 'floor-1' },
      ],
    });

    const result = await service.evaluateLiveIngestMapping({
      tenantId: 'tenant-a',
      cameraId: 'cam-01',
      resolvedCameraId: 'cam-01',
      resolvedCameraAlias: 'cam-01',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'ambiguous_device_id',
      resolvedBy: 'none',
    });
  });

  it('uses user-property device identity when payload deviceId is absent', async () => {
    const { service } = createService({
      deviceFindOneImpl: () => ({ deviceId: 'device-uprop' }),
      cameraBindingFindImpl: () => [
        { deviceId: 'device-uprop', cameraId: 'cam-01', agentId: 'floor-1' },
      ],
    });

    const result = await service.evaluateLiveIngestMapping({
      tenantId: 'tenant-a',
      cameraId: 'cam-01',
      resolvedCameraId: 'cam-01',
      resolvedCameraAlias: 'cam-01',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      userPropertyDeviceId: 'device-uprop',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: true,
      normalizedDeviceId: 'device-uprop',
      resolvedBy: 'camera_binding',
    });
  });

  it('rejects payload and user-property device mismatch in enforce mode', async () => {
    const { service } = createService();

    const result = await service.evaluateLiveIngestMapping({
      tenantId: 'tenant-a',
      cameraId: 'cam-01',
      resolvedCameraId: 'cam-01',
      resolvedCameraAlias: 'cam-01',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      deviceId: 'payload-device',
      userPropertyDeviceId: 'userprop-device',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'payload_userprop_device_mismatch',
      normalizedDeviceId: 'userprop-device',
      resolvedBy: 'none',
    });
  });

  it('resolves missing heartbeat deviceId from a unique agent mapping', async () => {
    const { service } = createService({
      agentBindingFindImpl: () => [{ deviceId: 'device-1', agentId: 'floor-1' }],
    });

    const result = await service.evaluateHeartbeatIngestMapping({
      tenantId: 'tenant-a',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: true,
      normalizedDeviceId: 'device-1',
      resolvedBy: 'agent_binding',
    });
  });

  it('rejects heartbeat payload and user-property mismatch in enforce mode', async () => {
    const { service } = createService();

    const result = await service.evaluateHeartbeatIngestMapping({
      tenantId: 'tenant-a',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      deviceId: 'payload-device',
      userPropertyDeviceId: 'userprop-device',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'payload_userprop_device_mismatch',
      normalizedDeviceId: 'userprop-device',
      resolvedBy: 'none',
    });
  });

  it('denies live ingest payload-only deviceId when trust source is user-property only', async () => {
    process.env.DEVICE_TRUST_USER_PROPERTY_ONLY = 'true';
    const { service } = createService({
      cameraBindingFindImpl: () => [],
      agentBindingFindImpl: () => [],
    });

    const result = await service.evaluateLiveIngestMapping({
      tenantId: 'tenant-a',
      cameraId: 'cam-01',
      resolvedCameraId: 'cam-01',
      resolvedCameraAlias: 'cam-01',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      deviceId: 'payload-only-device',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'untrusted_payload_device_id',
      normalizedDeviceId: 'payload-only-device',
      resolvedBy: 'none',
    });
  });

  it('denies heartbeat payload-only deviceId when trust source is user-property only', async () => {
    process.env.DEVICE_TRUST_USER_PROPERTY_ONLY = 'true';
    const { service } = createService({
      agentBindingFindImpl: () => [],
    });

    const result = await service.evaluateHeartbeatIngestMapping({
      tenantId: 'tenant-a',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      deviceId: 'payload-only-device',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'untrusted_payload_device_id',
      normalizedDeviceId: 'payload-only-device',
      resolvedBy: 'none',
    });
  });

  it('denies live ingest payload-only deviceId before mapping inference', async () => {
    process.env.DEVICE_TRUST_USER_PROPERTY_ONLY = 'true';
    const { service } = createService({
      cameraBindingFindImpl: () => [{ deviceId: 'payload-only-device', agentId: 'floor-1' }],
      agentBindingFindImpl: () => [{ deviceId: 'payload-only-device', agentId: 'floor-1' }],
    });

    const result = await service.evaluateLiveIngestMapping({
      tenantId: 'tenant-a',
      cameraId: 'cam-01',
      resolvedCameraId: 'cam-01',
      resolvedCameraAlias: 'cam-01',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      deviceId: 'payload-only-device',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'untrusted_payload_device_id',
      normalizedDeviceId: 'payload-only-device',
      resolvedBy: 'none',
    });
  });

  it('denies heartbeat payload-only deviceId before mapping inference', async () => {
    process.env.DEVICE_TRUST_USER_PROPERTY_ONLY = 'true';
    const { service } = createService({
      agentBindingFindImpl: () => [{ deviceId: 'payload-only-device', agentId: 'floor-1' }],
    });

    const result = await service.evaluateHeartbeatIngestMapping({
      tenantId: 'tenant-a',
      agentId: 'floor-1',
      resolvedAgentId: 'floor-1',
      deviceId: 'payload-only-device',
      mode: 'enforce',
      deviceIdRequired: true,
    });

    expect(result).toEqual({
      allowed: false,
      reason: 'untrusted_payload_device_id',
      normalizedDeviceId: 'payload-only-device',
      resolvedBy: 'none',
    });
  });
});
